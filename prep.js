import { initStageNav } from './stageNav.js';
import {
  loadBlocks,
  loadRole,
  savePartnerAudioReady,
  getActorTurnSetting,
  saveActorTurnSetting,
} from './flowState.js';
import { storePartnerAudio, clearPartnerClips, getPartnerAudio } from './audioDb.js';
import { suggestTimerSeconds } from './rehearsalSequence.js';

initStageNav('record');

const segmentsContainer = document.getElementById("segmentsContainer");
const actorRoleLabel = document.getElementById("actorRoleLabel");
const proceedBtn = document.getElementById("proceedBtn");
const progressLabel = document.getElementById("progressLabel");

// Map<segmentId, { blob: Blob, url: string, source: 'recorded' | 'uploaded' }>
const audioStore = new Map();

// Active MediaRecorder instance.
let activeRecorder = null;

/** Один микрофон на всю страницу подготовки (меньше запросов разрешений в Safari iOS). */
let prepMicStream = null;

async function ensurePrepMicStream() {
  if (prepMicStream?.getAudioTracks().some((t) => t.readyState === 'live')) {
    return prepMicStream;
  }
  prepMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  return prepMicStream;
}

function releasePrepMic() {
  if (!prepMicStream) return;
  prepMicStream.getTracks().forEach((t) => t.stop());
  prepMicStream = null;
}

window.addEventListener('pagehide', releasePrepMic);

function readSession() {
  const blocks = loadBlocks();
  const role = loadRole();
  return { blocks: Array.isArray(blocks) ? blocks : [], role };
}

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInlineAnnotations(text) {
  return escapeHtml(text).replace(
    /\[\[(.*?)\]\]/g,
    '<span class="inline-annotation">[$1]</span>'
  );
}

/**
 * Собираем экран подготовки в порядке сцены:
 * реплика актёра → партнёрский сегмент с записью → снова реплика актёра.
 * Ремарки пропускаем: их не произносят вслух.
 */
function buildPrepItems(blocks, actorRole) {
  const items = [];
  let currentPartnerLines = [];
  let partnerSegId = 0;

  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex];
    if (block.role === "annotation") continue;

    if (block.role === actorRole) {
      if (currentPartnerLines.length > 0) {
        items.push({
          type: "partner",
          id: partnerSegId,
          lines: [...currentPartnerLines],
        });
        partnerSegId += 1;
        currentPartnerLines = [];
      }
      items.push({ type: "actor", blockIndex, line: block });
    } else {
      currentPartnerLines.push(block);
    }
  }

  if (currentPartnerLines.length > 0) {
    items.push({
      type: "partner",
      id: partnerSegId,
      lines: [...currentPartnerLines],
    });
  }

  return items;
}

function countPartnerSegments(items) {
  return items.filter((item) => item.type === "partner").length;
}

function updateProgress(total) {
  const ready = audioStore.size;
  progressLabel.textContent = `Записано: ${ready} из ${total}`;
  proceedBtn.disabled = ready < total;
}

async function persistPartnerClip(segmentId, blob) {
  try {
    await storePartnerAudio(segmentId, blob);
  } catch (e) {
    console.error('Не удалось сохранить аудио сегмента в хранилище', segmentId, e);
  }
}

function setSegmentReady(segmentId, total) {
  const header = document.querySelector(`.segment[data-id="${segmentId}"] .segment-status`);
  if (header) {
    header.textContent = "Готово ✓";
    header.className = "segment-status ready";
  }
  updateProgress(total);
}

function storeAudio(segmentId, blob, source, total) {
  const prev = audioStore.get(segmentId);
  if (prev?.url) URL.revokeObjectURL(prev.url);
  const url = URL.createObjectURL(blob);
  audioStore.set(segmentId, { blob, url, source });
  void persistPartnerClip(segmentId, blob);
  setSegmentReady(segmentId, total);
  return url;
}

function renderAudioPlayer(segmentId, url, source, controlsEl, total) {
  const label = source === "uploaded" ? '<span class="file-name">Файл загружен</span>' : "";
  controlsEl.innerHTML = `
    <div class="audio-player">
      ${label}
      <audio controls src="${url}"></audio>
      <button class="btn btn-rerecord" data-rerecord="${segmentId}">Перезаписать</button>
    </div>
  `;
  controlsEl.querySelector("[data-rerecord]").addEventListener("click", () => {
    renderRecordControls(segmentId, controlsEl, total);
  });
}

async function startRecording(segmentId, controlsEl, total) {
  if (activeRecorder && activeRecorder.state !== "inactive") {
    alert("Сначала нажми «Стоп» в сегменте, где идёт запись.");
    return;
  }

  let stream;
  try {
    stream = await ensurePrepMicStream();
  } catch {
    alert("Нет доступа к микрофону. Разреши доступ и попробуй снова.");
    return;
  }

  const mimeType = MediaRecorder.isTypeSupported("audio/webm")
    ? "audio/webm"
    : "audio/mp4";
  let recorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType });
  } catch {
    recorder = new MediaRecorder(stream);
  }
  activeRecorder = recorder;
  const chunks = [];

  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  recorder.onstop = () => {
    activeRecorder = null;
    const blob = new Blob(chunks, { type: "audio/webm" });
    const url = storeAudio(segmentId, blob, "recorded", total);
    renderAudioPlayer(segmentId, url, "recorded", controlsEl, total);
  };

  recorder.start();

  const recordBtn = controlsEl.querySelector("[data-record]");
  if (recordBtn) {
    recordBtn.textContent = "● Запись...";
    recordBtn.classList.add("recording");
    recordBtn.disabled = true;
  }

  const stopBtn = document.createElement("button");
  stopBtn.className = "btn btn-stop";
  stopBtn.textContent = "Стоп";
  stopBtn.addEventListener("click", () => recorder.stop());
  controlsEl.appendChild(stopBtn);
}

function renderRecordControls(segmentId, controlsEl, total) {
  controlsEl.innerHTML = `
    <button class="btn btn-record" data-record="${segmentId}">🎙 Записать</button>
    <label class="upload-label">
      Загрузить файл
      <input class="upload-input" type="file" accept="audio/*" data-upload="${segmentId}">
    </label>
  `;

  controlsEl.querySelector("[data-record]").addEventListener("click", () => {
    startRecording(segmentId, controlsEl, total);
  });

  controlsEl.querySelector("[data-upload]").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const url = storeAudio(segmentId, file, "uploaded", total);
    renderAudioPlayer(segmentId, url, "uploaded", controlsEl, total);
  });
}

function clampTimerSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 3;
  return Math.min(180, Math.max(1, Math.round(n)));
}

function renderActorTurnSettings(item) {
  const saved = getActorTurnSetting(item.blockIndex);
  const suggestedSeconds = suggestTimerSeconds(item.line.text);
  const timerSeconds = saved.timerSeconds ?? suggestedSeconds;
  const timerHidden = saved.mode === "timer" ? "" : "hidden";

  return `
    <div class="actor-turn-settings" data-block-index="${item.blockIndex}">
      <p class="actor-turn-label">Как переключать эту реплику</p>
      <div class="mode-options">
        <label class="mode-option ${saved.mode === "ai" ? "is-selected" : ""}">
          <input type="radio" name="turn-mode-${item.blockIndex}" value="ai" ${saved.mode === "ai" ? "checked" : ""}>
          AI
        </label>
        <label class="mode-option ${saved.mode === "key" ? "is-selected" : ""}">
          <input type="radio" name="turn-mode-${item.blockIndex}" value="key" ${saved.mode === "key" ? "checked" : ""}>
          По нажатию
        </label>
        <label class="mode-option ${saved.mode === "timer" ? "is-selected" : ""}">
          <input type="radio" name="turn-mode-${item.blockIndex}" value="timer" ${saved.mode === "timer" ? "checked" : ""}>
          Таймер
        </label>
      </div>
      <label class="timer-seconds" ${timerHidden}>
        Секунд на реплику
        <input type="number" min="1" max="180" step="1" value="${timerSeconds}" data-timer-input="${item.blockIndex}">
      </label>
    </div>
  `;
}

function bindActorTurnSettings(container) {
  const settingsBlocks = container.querySelectorAll(".actor-turn-settings");
  settingsBlocks.forEach((settingsEl) => {
    const blockIndex = Number(settingsEl.dataset.blockIndex);
    const timerWrap = settingsEl.querySelector(".timer-seconds");
    const timerInput = settingsEl.querySelector("[data-timer-input]");

    settingsEl.querySelectorAll('input[type="radio"]').forEach((radio) => {
      radio.addEventListener("change", () => {
        if (!radio.checked) return;
        settingsEl.querySelectorAll(".mode-option").forEach((option) => {
          const optionRadio = option.querySelector("input");
          option.classList.toggle("is-selected", Boolean(optionRadio?.checked));
        });
        const mode = radio.value;
        if (mode === "timer") {
          timerWrap.hidden = false;
          // Если актёр ещё не задавал время, подставляем прикидку по длине реплики.
          if (!timerInput.value) {
            timerInput.value = String(suggestTimerSecondsFromDom(settingsEl));
          }
          saveActorTurnSetting(blockIndex, {
            mode: "timer",
            timerSeconds: clampTimerSeconds(timerInput.value),
          });
          timerInput.value = String(clampTimerSeconds(timerInput.value));
          return;
        }

        timerWrap.hidden = true;
        saveActorTurnSetting(blockIndex, { mode });
      });
    });

    timerInput.addEventListener("change", () => {
      const seconds = clampTimerSeconds(timerInput.value);
      timerInput.value = String(seconds);
      saveActorTurnSetting(blockIndex, { mode: "timer", timerSeconds: seconds });
    });
  });
}

function suggestTimerSecondsFromDom(settingsEl) {
  const textEl = settingsEl.closest(".segment")?.querySelector(".line-text");
  return suggestTimerSeconds(textEl?.textContent || "");
}

function renderPrepItems(items) {
  const partnerTotal = countPartnerSegments(items);

  if (items.length === 0) {
    segmentsContainer.innerHTML = `<div class="empty">В сцене нет реплик для выбранной роли.</div>`;
    proceedBtn.disabled = true;
    progressLabel.textContent = "";
    return;
  }

  if (partnerTotal === 0) {
    proceedBtn.disabled = false;
    progressLabel.textContent = "Партнёрских реплик нет — можно начинать.";
  } else {
    updateProgress(partnerTotal);
  }

  const html = items
    .map((item) => {
      if (item.type === "actor") {
        return `
          <div class="segment actor-line" data-block-index="${item.blockIndex}">
            <div class="lines">
              <div class="line-row">
                <span class="line-role">${escapeHtml(item.line.role)}</span>
                <span class="line-text">${renderInlineAnnotations(item.line.text)}</span>
              </div>
            </div>
            ${renderActorTurnSettings(item)}
          </div>
        `;
      }

      return `
        <div class="segment" data-id="${item.id}">
          <div class="segment-header">
            <span class="segment-number">Реплики партнёра</span>
            <span class="segment-status pending">Нужна запись</span>
          </div>
          <div class="lines">
            ${item.lines
              .map(
                (line) => `
              <div class="line-row">
                <span class="line-role">${escapeHtml(line.role)}</span>
                <span class="line-text">${renderInlineAnnotations(line.text)}</span>
              </div>
            `
              )
              .join("")}
          </div>
          <div class="controls" id="controls-${item.id}"></div>
        </div>
      `;
    })
    .join("");

  segmentsContainer.innerHTML = html;
  bindActorTurnSettings(segmentsContainer);

  for (const item of items) {
    if (item.type !== "partner") continue;
    const controlsEl = document.getElementById(`controls-${item.id}`);
    renderRecordControls(item.id, controlsEl, partnerTotal);
  }
}

async function hydratePartnerAudioFromDb(items) {
  const partnerTotal = countPartnerSegments(items);
  if (partnerTotal === 0) return;
  for (const item of items) {
    if (item.type !== "partner") continue;
    const blob = await getPartnerAudio(item.id);
    if (!blob || blob.size === 0) continue;
    const controlsEl = document.getElementById(`controls-${item.id}`);
    if (!controlsEl) continue;
    const url = storeAudio(item.id, blob, 'recorded', partnerTotal);
    renderAudioPlayer(item.id, url, 'recorded', controlsEl, partnerTotal);
  }
  updateProgress(partnerTotal);
}

const { blocks, role } = readSession();
let prepItems = [];

if (!role) {
  segmentsContainer.innerHTML = `<div class="empty">Роль не выбрана. <a href="./blocks.html" style="color:#f4f4f4">Вернись назад</a> и выбери роль.</div>`;
} else {
  actorRoleLabel.innerHTML = `<span class="actor-role">Ты читаешь за: ${escapeHtml(role)}</span>`;
  prepItems = buildPrepItems(blocks, role);
  renderPrepItems(prepItems);
  hydratePartnerAudioFromDb(prepItems).catch((e) => console.error(e));
}

proceedBtn.addEventListener('click', async () => {
  proceedBtn.disabled = true;
  progressLabel.textContent = 'Сохраняем аудио…';
  try {
    await clearPartnerClips();
    for (const [segmentId, { blob }] of audioStore) {
      await storePartnerAudio(segmentId, blob);
    }
    savePartnerAudioReady(true);
    window.location.href = './rehearsal.html';
  } catch (err) {
    console.error(err);
    progressLabel.textContent = 'Ошибка сохранения. Попробуйте снова.';
    updateProgress(countPartnerSegments(prepItems));
  }
});
