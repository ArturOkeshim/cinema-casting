/**
 * Экспорт / импорт пробы: ZIP (session.json + папка audio/) или старый одиночный JSON с base64.
 */

import JSZip from 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm';

import {
  BLOCKS_KEY,
  ROLE_KEY,
  SCRIPT_TEXT_KEY,
  REHEARSAL_CURSOR_KEY,
  PARTNER_AUDIO_READY_KEY,
  ACTOR_TURN_SETTINGS_KEY,
  saveScriptText,
  saveBlocks,
  saveRole,
  saveRehearsalCursor,
  savePartnerAudioReady,
  saveActorTurnSettings,
  clearAllFlowState,
} from './flowState.js';
import { getAllAudioClips, replaceAllAudioClips } from './audioDb.js';

const FORMAT_ID = 'cinema-casting-session';
/** v2 — ZIP с отдельными файлами; v1 — один JSON, audio в base64 */
const FORMAT_VERSION_ZIP = 2;
const FORMAT_VERSION_JSON_EMBED = 1;
const SKIP_SCRIPT_PERSIST_ONCE_KEY = 'cinemaCasting.skipScriptPersistOnce';

const FLOW_KEYS = [
  SCRIPT_TEXT_KEY,
  BLOCKS_KEY,
  ROLE_KEY,
  REHEARSAL_CURSOR_KEY,
  PARTNER_AUDIO_READY_KEY,
  ACTOR_TURN_SETTINGS_KEY,
];

function isMobileSafari() {
  const ua = navigator.userAgent || '';
  const isAppleMobile = /iPhone|iPad|iPod/i.test(ua);
  const isSafariEngine = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isAppleMobile && isSafariEngine;
}

function canShareFiles() {
  if (!navigator.share) return false;
  if (!navigator.canShare) return true;
  try {
    return navigator.canShare({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] });
  } catch {
    return false;
  }
}

async function tryShareFile(file) {
  if (!canShareFiles()) return false;
  await navigator.share({
    files: [file],
    title: 'Cinema Casting: архив пробы',
    text: 'Экспорт пробы',
  });
  return true;
}

function getStoredString(key) {
  return localStorage.getItem(key) ?? sessionStorage.getItem(key);
}

function extForBlob(blob) {
  const t = (blob.type || '').toLowerCase();
  if (t.includes('webm')) return '.webm';
  if (t.includes('mp4') || t.includes('m4a')) return '.m4a';
  if (t.includes('mpeg') || t.includes('mp3')) return '.mp3';
  if (t.includes('ogg')) return '.ogg';
  if (t.includes('wav')) return '.wav';
  return '.webm';
}

export const ACTIVE_REHEARSAL_ID_KEY = 'cc_active_rehearsal_id';

export function getActiveRehearsalId() {
  const raw = String(window.localStorage.getItem(ACTIVE_REHEARSAL_ID_KEY) || '').trim();
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function setActiveRehearsalId(id) {
  const n = parseInt(String(id), 10);
  if (Number.isFinite(n) && n > 0) {
    window.localStorage.setItem(ACTIVE_REHEARSAL_ID_KEY, String(n));
    return;
  }
  window.localStorage.removeItem(ACTIVE_REHEARSAL_ID_KEY);
}

async function blobDurationSeconds(blob) {
  // LEARNING NOTE: we create a temporary Audio element to read metadata.duration.
  const url = URL.createObjectURL(blob);
  try {
    const audio = new Audio();
    audio.preload = 'metadata';
    const duration = await new Promise((resolve) => {
      const finish = (value) => {
        audio.removeEventListener('loadedmetadata', onMeta);
        audio.removeEventListener('error', onErr);
        resolve(value);
      };
      const onMeta = () => {
        const d = Number(audio.duration);
        finish(Number.isFinite(d) && d > 0 ? d : 0);
      };
      const onErr = () => finish(0);
      audio.addEventListener('loadedmetadata', onMeta);
      audio.addEventListener('error', onErr);
      audio.src = url;
    });
    return duration;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function readApiError(response) {
  try {
    const payload = await response.json();
    const detail = payload?.detail;
    if (typeof detail === 'string' && detail.trim()) return detail;
    if (detail && typeof detail === 'object' && detail.message) return String(detail.message);
  } catch {
    /* ignore */
  }
  return `Ошибка сервера: HTTP ${response.status}`;
}

/**
 * Upload current browser state (flow + any audio clips) to the backend.
 * If rehearsalId is set — update that row; otherwise create a new one.
 * Partial sessions are fine — we send whatever exists now.
 */
export async function uploadSessionToServer(apiBase, token, title = '', rehearsalId = null) {
  const flow = await buildFlowSnapshotObject();
  const clips = await getAllAudioClips();
  const durations = {};
  for (const { key, blob } of clips) {
    durations[key] = await blobDurationSeconds(blob);
  }

  const form = new FormData();
  form.append('session_json', JSON.stringify(flow));
  form.append('title', title || '');
  form.append('durations_json', JSON.stringify(durations));
  for (const { key, blob } of clips) {
    const fileName = `${key}${extForBlob(blob)}`;
    form.append('files', blob, fileName);
  }

  const activeId = rehearsalId || getActiveRehearsalId();
  const url = activeId ? `${apiBase}/rehearsals/${activeId}` : `${apiBase}/rehearsals`;
  const method = activeId ? 'PUT' : 'POST';

  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!response.ok) {
    throw new Error(await readApiError(response));
  }
  const data = await response.json();
  if (data?.id) setActiveRehearsalId(data.id);
  return data;
}

export async function deleteSessionOnServer(apiBase, token, rehearsalId) {
  const response = await fetch(`${apiBase}/rehearsals/${rehearsalId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(await readApiError(response));
  }
  if (getActiveRehearsalId() === Number(rehearsalId)) {
    setActiveRehearsalId(null);
  }
  return response.json();
}

/**
 * Download a saved rehearsal from the server into localStorage + IndexedDB.
 */
export async function loadSessionFromServer(apiBase, token, rehearsalId) {
  const detailResponse = await fetch(`${apiBase}/rehearsals/${rehearsalId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!detailResponse.ok) {
    throw new Error(await readApiError(detailResponse));
  }
  const detail = await detailResponse.json();
  const flow = detail?.session_json && typeof detail.session_json === 'object'
    ? detail.session_json
    : {};
  const audioMeta = Array.isArray(detail?.audio) ? detail.audio : [];
  const entries = [];
  for (const item of audioMeta) {
    const fileName = String(item?.file_name || '').trim();
    const clipKey = String(item?.clip_key || '').trim();
    if (!fileName || !clipKey) continue;
    const fileResponse = await fetch(
      `${apiBase}/rehearsals/${rehearsalId}/audio/${encodeURIComponent(fileName)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!fileResponse.ok) {
      console.warn('skip audio', fileName, fileResponse.status);
      continue;
    }
    const buf = await fileResponse.arrayBuffer();
    const mime = String(item?.mime_type || fileResponse.headers.get('content-type') || '');
    entries.push({ key: clipKey, blob: new Blob([buf], { type: mime }) });
  }
  await applySessionPayload(flow, entries);
  setActiveRehearsalId(rehearsalId);
  return flow;
}

function mimeFromFilename(name) {
  const low = name.toLowerCase();
  if (low.endsWith('.webm')) return 'audio/webm';
  if (low.endsWith('.m4a') || low.endsWith('.mp4')) return 'audio/mp4';
  if (low.endsWith('.mp3')) return 'audio/mpeg';
  if (low.endsWith('.ogg')) return 'audio/ogg';
  if (low.endsWith('.wav')) return 'audio/wav';
  return 'application/octet-stream';
}

function audioKeyFromFilename(baseName) {
  const withoutExt = baseName.replace(/\.[^.]+$/, '');
  return withoutExt;
}

function base64ToBlob(base64, mime) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime || 'application/octet-stream' });
}

function validateManifest(data) {
  if (!data || typeof data !== 'object') return 'Файл не содержит объект JSON.';
  if (data.format !== FORMAT_ID) return 'Неизвестный формат (ожидался бэкап Cinema Casting).';
  if (data.version !== FORMAT_VERSION_JSON_EMBED && data.version !== FORMAT_VERSION_ZIP) {
    return `Версия файла (${data.version}) не поддерживается.`;
  }
  if (!data.flow || typeof data.flow !== 'object') return 'В файле нет блока flow.';
  if (data.version === FORMAT_VERSION_JSON_EMBED) {
    if (!data.audio || typeof data.audio !== 'object') return 'В файле нет блока audio.';
  }
  return null;
}

function applyFlowFromBackup(flow) {
  let script = '';
  if (typeof flow[SCRIPT_TEXT_KEY] === 'string') script = flow[SCRIPT_TEXT_KEY];
  saveScriptText(script);

  if (typeof flow[BLOCKS_KEY] === 'string') {
    try {
      const parsed = JSON.parse(flow[BLOCKS_KEY]);
      if (Array.isArray(parsed)) saveBlocks(parsed);
      else saveBlocks([]);
    } catch {
      saveBlocks([]);
    }
  } else {
    saveBlocks([]);
  }

  if (typeof flow[ROLE_KEY] === 'string') saveRole(flow[ROLE_KEY]);
  else saveRole('');

  if (typeof flow[REHEARSAL_CURSOR_KEY] === 'string') {
    const n = parseInt(flow[REHEARSAL_CURSOR_KEY], 10);
    saveRehearsalCursor(Number.isFinite(n) && n >= 0 ? n : 0);
  } else {
    saveRehearsalCursor(0);
  }

  if (typeof flow[PARTNER_AUDIO_READY_KEY] === 'string') {
    savePartnerAudioReady(flow[PARTNER_AUDIO_READY_KEY] === '1' || flow[PARTNER_AUDIO_READY_KEY] === 'true');
  }

  if (typeof flow[ACTOR_TURN_SETTINGS_KEY] === 'string') {
    try {
      const parsed = JSON.parse(flow[ACTOR_TURN_SETTINGS_KEY]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        saveActorTurnSettings(parsed);
      } else {
        saveActorTurnSettings({});
      }
    } catch {
      saveActorTurnSettings({});
    }
  }
}

/**
 * Импорт вложенного audio из JSON v1 (base64).
 */
function audioEntriesFromEmbeddedV1(audioObj) {
  const entries = [];
  for (const [key, entry] of Object.entries(audioObj)) {
    if (!entry || typeof entry !== 'object') continue;
    const { mime, data: b64 } = entry;
    if (typeof b64 !== 'string') continue;
    try {
      entries.push({ key, blob: base64ToBlob(b64, typeof mime === 'string' ? mime : '') });
    } catch (e) {
      console.warn('sessionBackup: пропуск записи', key, e);
    }
  }
  return entries;
}

/**
 * Собрать объект flow для session.json.
 */
export async function buildFlowSnapshotObject() {
  const flow = {};
  for (const key of FLOW_KEYS) {
    const v = getStoredString(key);
    if (v !== null) flow[key] = v;
  }
  return flow;
}

/**
 * Полная замена данных из manifest + аудио.
 */
export async function applySessionPayload(flow, audioEntries) {
  clearAllFlowState();
  await replaceAllAudioClips([]);
  applyFlowFromBackup(flow);
  await replaceAllAudioClips(audioEntries);
}

/**
 * Импорт одиночного JSON (v1, audio внутри).
 */
export async function applyJsonBackupEmbedded(data) {
  const err = validateManifest(data);
  if (err) throw new Error(err);
  if (data.version !== FORMAT_VERSION_JSON_EMBED) {
    throw new Error('Этот JSON нужно открывать как часть ZIP (v2) или используйте файл .zip.');
  }
  const entries = audioEntriesFromEmbeddedV1(data.audio);
  await applySessionPayload(data.flow, entries);
  return data.flow;
}

/**
 * Импорт ZIP: session.json + audio/*
 */
export async function applyZipBackup(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const sessionEntry = zip.file('session.json');
  if (!sessionEntry) {
    throw new Error('В архиве нет session.json в корне.');
  }
  const text = await sessionEntry.async('string');
  const data = JSON.parse(text);
  const err = validateManifest(data);
  if (err) throw new Error(err);
  if (data.version !== FORMAT_VERSION_ZIP) {
    throw new Error('В ZIP ожидается версия 2 (отдельные аудиофайлы).');
  }

  const entries = [];
  const tasks = [];
  for (const [relativePath, file] of Object.entries(zip.files)) {
    if (file.dir) continue;
    const norm = relativePath.replace(/\\/g, '/');
    if (norm === 'session.json' || norm.toLowerCase().endsWith('/session.json')) continue;
    if (!norm.startsWith('audio/')) continue;
    const base = norm.slice('audio/'.length);
    if (!base || base.includes('/')) continue;
    tasks.push(
      (async () => {
        const buf = await file.async('arraybuffer');
        const key = audioKeyFromFilename(base);
        if (!/^(partner|actor)_\d+$/.test(key)) {
          console.warn('sessionBackup: нестандартное имя файла', base);
        }
        const blob = new Blob([buf], { type: mimeFromFilename(base) });
        entries.push({ key, blob });
      })()
    );
  }
  await Promise.all(tasks);

  await applySessionPayload(data.flow, entries);
  return data.flow;
}

/**
 * Скачать ZIP: session.json + audio/partner_0.webm …
 */
export async function downloadSessionBackupZip() {
  const flow = await buildFlowSnapshotObject();
  const clips = await getAllAudioClips();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const fileName = `cinema-casting-proba-${stamp}.zip`;

  const manifest = {
    format: FORMAT_ID,
    version: FORMAT_VERSION_ZIP,
    exportedAt: new Date().toISOString(),
    flow,
  };

  const zip = new JSZip();
  zip.file('session.json', JSON.stringify(manifest, null, 0));
  const folder = zip.folder('audio');
  for (const { key, blob } of clips) {
    folder.file(`${key}${extForBlob(blob)}`, blob);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  // На мобильных браузерах (особенно iOS Safari) a[download] с blob URL
  // может блокироваться, поэтому сначала пробуем системный share-sheet.
  try {
    const zipFile = new File([blob], fileName, { type: 'application/zip' });
    const shared = await tryShareFile(zipFile);
    if (shared) return;
  } catch (e) {
    // Отмена шеринга пользователем не должна прерывать fallback ниже.
    console.warn('sessionBackup: share fallback failed', e);
  }

  const url = URL.createObjectURL(blob);
  if (isMobileSafari()) {
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return;
  }

  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Выбор файла: .zip (v2) или .json (v1 с base64).
 */
export function pickAndImportSessionBackup(opts = {}) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/zip,.zip,application/json,.json';
  input.setAttribute('aria-label', 'Файл бэкапа пробы');
  input.style.position = 'fixed';
  input.style.left = '-9999px';
  input.style.width = '1px';
  input.style.height = '1px';
  document.body.appendChild(input);
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    input.remove();
    if (!file) return;
    try {
      const name = (file.name || '').toLowerCase();
      let importedFlow = null;
      if (name.endsWith('.zip')) {
        const buf = await file.arrayBuffer();
        importedFlow = await applyZipBackup(buf);
      } else if (name.endsWith('.json')) {
        const text = await file.text();
        const data = JSON.parse(text);
        importedFlow = await applyJsonBackupEmbedded(data);
      } else {
        throw new Error('Ожидается файл .zip или .json');
      }
      try {
        sessionStorage.setItem(SKIP_SCRIPT_PERSIST_ONCE_KEY, '1');
      } catch {
        /* ignore */
      }
      if (opts.onSuccess) opts.onSuccess(importedFlow);
      else window.location.reload();
    } catch (e) {
      const msg =
        e instanceof SyntaxError
          ? 'Файл не является корректным JSON.'
          : e instanceof Error
            ? e.message
            : String(e);
      if (opts.onError) opts.onError(msg);
      else window.alert(`Не удалось загрузить пробу: ${msg}`);
    }
  });
  input.click();
}
