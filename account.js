import { resolveApiBase } from './authApi.js';
import { initStageNav } from './stageNav.js';
import {
  loadSessionFromServer,
  deleteSessionOnServer,
  setActiveRehearsalId,
  getActiveRehearsalId,
} from './sessionBackup.js';
import {
  loadBlocks,
  loadRole,
  loadPartnerAudioReady,
  loadRehearsalCursor,
} from './flowState.js';
import { buildSequence } from './rehearsalSequence.js';

const AUTH_TOKEN_KEY = 'cc_auth_token';

const statusEl = document.getElementById('status');
const listEl = document.getElementById('list');
const limitsEl = document.getElementById('limits');

function getApiBase() {
  return resolveApiBase();
}

function getToken() {
  return window.localStorage.getItem(AUTH_TOKEN_KEY) || '';
}

function setStatus(message, kind = '') {
  if (!statusEl) return;
  if (!message) {
    statusEl.hidden = true;
    statusEl.textContent = '';
    statusEl.removeAttribute('data-kind');
    return;
  }
  statusEl.hidden = false;
  statusEl.textContent = message;
  if (kind) statusEl.setAttribute('data-kind', kind);
  else statusEl.removeAttribute('data-kind');
}

function formatWhen(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatSeconds(sec) {
  const n = Number(sec) || 0;
  const m = Math.floor(n / 60);
  const s = Math.round(n % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function renderLimits(limits) {
  if (!limitsEl) return;
  if (!limits) {
    limitsEl.hidden = true;
    limitsEl.textContent = '';
    return;
  }
  limitsEl.hidden = false;
  limitsEl.textContent =
    `Лимиты аккаунта: ${limits.used_rehearsals}/${limits.max_rehearsals} проб · ` +
    `аудио ${formatSeconds(limits.used_audio_seconds)} / ${formatSeconds(limits.max_audio_seconds)}`;
}

function hrefAfterLoad() {
  const blocks = loadBlocks();
  const role = loadRole();
  const hasBlocks = Array.isArray(blocks) && blocks.length > 0;
  const hasRole = Boolean(role && role.trim());
  const partnerReady = loadPartnerAudioReady();
  const sequence = hasBlocks && hasRole ? buildSequence(blocks, role) : [];
  const cursor = loadRehearsalCursor();
  const rehearsalDone = sequence.length > 0 && cursor >= sequence.length;

  if (!hasBlocks) return './index.html';
  if (!hasRole) return './blocks.html';
  if (!partnerReady) return './prep.html';
  if (!rehearsalDone) return './rehearsal.html';
  return './result.html';
}

async function openRehearsal(id, button) {
  const token = getToken();
  if (!token) {
    setStatus('Сначала войдите в аккаунт.', 'error');
    return;
  }
  button.disabled = true;
  setStatus('Загружаем пробу…');
  try {
    await loadSessionFromServer(getApiBase(), token, id);
    window.location.href = hrefAfterLoad();
  } catch (error) {
    console.error(error);
    setStatus(error instanceof Error ? error.message : 'Не удалось открыть пробу.', 'error');
    button.disabled = false;
  }
}

async function deleteRehearsal(id, button) {
  const ok = window.confirm('Удалить эту пробу с сервера? Файлы аудио тоже удалятся.');
  if (!ok) return;
  const token = getToken();
  if (!token) {
    setStatus('Сначала войдите в аккаунт.', 'error');
    return;
  }
  button.disabled = true;
  try {
    const result = await deleteSessionOnServer(getApiBase(), token, id);
    if (getActiveRehearsalId() === Number(id)) setActiveRehearsalId(null);
    renderLimits(result?.limits);
    setStatus('Проба удалена.');
    await loadList();
  } catch (error) {
    console.error(error);
    setStatus(error instanceof Error ? error.message : 'Не удалось удалить.', 'error');
    button.disabled = false;
  }
}

function renderItems(items) {
  listEl.innerHTML = '';
  if (!items.length) {
    listEl.innerHTML =
      '<div class="empty">Пока нет сохранённых проб. Пройдите сценарий (хотя бы частично) и нажмите «Сохранить пробу», будучи вошедшим в аккаунт.</div>';
    return;
  }
  const activeId = getActiveRehearsalId();
  for (const item of items) {
    const card = document.createElement('article');
    card.className = 'card';
    const text = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = item.title || `Проба #${item.id}`;
    if (activeId === item.id) title.textContent += ' · сейчас открыта';
    const meta = document.createElement('p');
    meta.className = 'meta';
    meta.textContent =
      `Обновлено: ${formatWhen(item.updated_at)} · ` +
      `аудио: ${item.audio_count ?? 0} · ${formatSeconds(item.audio_seconds)}`;
    text.appendChild(title);
    text.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'actions';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn';
    openBtn.textContent = 'Открыть';
    openBtn.addEventListener('click', () => openRehearsal(item.id, openBtn));

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn btn-danger';
    deleteBtn.textContent = 'Удалить';
    deleteBtn.addEventListener('click', () => deleteRehearsal(item.id, deleteBtn));

    actions.appendChild(openBtn);
    actions.appendChild(deleteBtn);
    card.appendChild(text);
    card.appendChild(actions);
    listEl.appendChild(card);
  }
}

async function loadList() {
  const token = getToken();
  if (!token) {
    listEl.innerHTML =
      '<div class="empty auth-needed">Чтобы видеть сохранённые пробы, <a href="./index.html">войдите</a> через кнопку в шапке.</div>';
    renderLimits(null);
    return;
  }
  setStatus('Загружаем список…');
  try {
    const response = await fetch(`${getApiBase()}/rehearsals`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (response.status === 401 || response.status === 403) {
      listEl.innerHTML =
        '<div class="empty auth-needed">Сессия устарела. Войдите снова через кнопку в шапке.</div>';
      setStatus('');
      renderLimits(null);
      return;
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    const items = Array.isArray(data?.items) ? data.items : [];
    renderLimits(data?.limits || null);
    setStatus(items.length ? `Найдено: ${items.length}` : '');
    renderItems(items);
  } catch (error) {
    console.error(error);
    setStatus('Не удалось загрузить список. Проверьте, что backend запущен.', 'error');
    listEl.innerHTML = '';
    renderLimits(null);
  }
}

function showLoggedOutCabinet() {
  renderLimits(null);
  setStatus('');
  if (listEl) {
    listEl.innerHTML =
      '<div class="empty auth-needed">Вы вышли из аккаунта. Чтобы снова видеть сохранённые пробы, нажмите «Войти» в шапке.</div>';
  }
}

initStageNav('account');
loadList();

window.addEventListener('cc-auth-change', (event) => {
  const authorized = Boolean(event.detail?.authorized);
  if (!authorized) {
    showLoggedOutCabinet();
    return;
  }
  loadList();
});
