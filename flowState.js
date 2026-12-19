/** Единые ключи и чтение/запись сцены в localStorage (с fallback на sessionStorage). */

export const BLOCKS_KEY = 'cinemaCasting.roleBlocks';
export const ROLE_KEY = 'cinemaCasting.selectedRole';
export const SCRIPT_TEXT_KEY = 'cinemaCasting.scriptText';
export const REHEARSAL_CURSOR_KEY = 'cinemaCasting.rehearsalCursor';
export const PARTNER_AUDIO_READY_KEY = 'cinemaCasting.partnerAudioReady';
/** Настройки переключения реплик актёра: ключ — индекс блока в сцене. */
export const ACTOR_TURN_SETTINGS_KEY = 'cinemaCasting.actorTurnSettings';

export function loadScriptText() {
  return localStorage.getItem(SCRIPT_TEXT_KEY) ?? sessionStorage.getItem(SCRIPT_TEXT_KEY) ?? '';
}

export function saveScriptText(text) {
  const v = typeof text === 'string' ? text : '';
  try {
    localStorage.setItem(SCRIPT_TEXT_KEY, v);
    sessionStorage.setItem(SCRIPT_TEXT_KEY, v);
  } catch {
    sessionStorage.setItem(SCRIPT_TEXT_KEY, v);
  }
}

export function loadBlocks() {
  const raw =
    localStorage.getItem(BLOCKS_KEY) || sessionStorage.getItem(BLOCKS_KEY) || '[]';
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveBlocks(blocks) {
  const raw = JSON.stringify(blocks);
  try {
    localStorage.setItem(BLOCKS_KEY, raw);
    sessionStorage.setItem(BLOCKS_KEY, raw);
  } catch {
    sessionStorage.setItem(BLOCKS_KEY, raw);
  }
}

export function loadRole() {
  return localStorage.getItem(ROLE_KEY) || sessionStorage.getItem(ROLE_KEY) || '';
}

export function saveRole(role) {
  const v = typeof role === 'string' ? role : '';
  try {
    localStorage.setItem(ROLE_KEY, v);
    sessionStorage.setItem(ROLE_KEY, v);
  } catch {
    sessionStorage.setItem(ROLE_KEY, v);
  }
}

export function clearRehearsalCursor() {
  try {
    localStorage.removeItem(REHEARSAL_CURSOR_KEY);
    sessionStorage.removeItem(REHEARSAL_CURSOR_KEY);
  } catch {
    sessionStorage.removeItem(REHEARSAL_CURSOR_KEY);
  }
}

export function loadRehearsalCursor() {
  const raw =
    localStorage.getItem(REHEARSAL_CURSOR_KEY) ||
    sessionStorage.getItem(REHEARSAL_CURSOR_KEY);
  if (raw == null || raw === '') return 0;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function saveRehearsalCursor(idx) {
  const s = String(Math.max(0, idx));
  try {
    localStorage.setItem(REHEARSAL_CURSOR_KEY, s);
    sessionStorage.setItem(REHEARSAL_CURSOR_KEY, s);
  } catch {
    sessionStorage.setItem(REHEARSAL_CURSOR_KEY, s);
  }
}

export function loadPartnerAudioReady() {
  const raw =
    localStorage.getItem(PARTNER_AUDIO_READY_KEY) ||
    sessionStorage.getItem(PARTNER_AUDIO_READY_KEY) ||
    '';
  return raw === '1';
}

export function savePartnerAudioReady(isReady) {
  const v = isReady ? '1' : '0';
  try {
    localStorage.setItem(PARTNER_AUDIO_READY_KEY, v);
    sessionStorage.setItem(PARTNER_AUDIO_READY_KEY, v);
  } catch {
    sessionStorage.setItem(PARTNER_AUDIO_READY_KEY, v);
  }
}

export function loadActorTurnSettings() {
  const raw =
    localStorage.getItem(ACTOR_TURN_SETTINGS_KEY) ||
    sessionStorage.getItem(ACTOR_TURN_SETTINGS_KEY) ||
    '{}';
  try {
    const parsed = JSON.parse(raw);
    // Объект, а не массив: ключи — номера блоков сцены.
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveActorTurnSettings(settings) {
  const raw = JSON.stringify(settings && typeof settings === 'object' ? settings : {});
  try {
    localStorage.setItem(ACTOR_TURN_SETTINGS_KEY, raw);
    sessionStorage.setItem(ACTOR_TURN_SETTINGS_KEY, raw);
  } catch {
    sessionStorage.setItem(ACTOR_TURN_SETTINGS_KEY, raw);
  }
}

export function clearActorTurnSettings() {
  try {
    localStorage.removeItem(ACTOR_TURN_SETTINGS_KEY);
    sessionStorage.removeItem(ACTOR_TURN_SETTINGS_KEY);
  } catch {
    sessionStorage.removeItem(ACTOR_TURN_SETTINGS_KEY);
  }
}

/** Разрешённые режимы: иначе считаем, что стоит AI по умолчанию. */
export function normalizeActorTurnMode(mode) {
  if (mode === 'key' || mode === 'timer' || mode === 'ai') return mode;
  return 'ai';
}

/**
 * Настройка одной реплики актёра.
 * Если записи нет, возвращаем AI — так ведёт себя старое поведение репетиции.
 */
export function getActorTurnSetting(blockIndex) {
  const settings = loadActorTurnSettings();
  const saved = settings[String(blockIndex)];
  const mode = normalizeActorTurnMode(saved?.mode);
  const timerSeconds = Number(saved?.timerSeconds);
  return {
    mode,
    timerSeconds: Number.isFinite(timerSeconds) && timerSeconds > 0 ? timerSeconds : null,
  };
}

export function saveActorTurnSetting(blockIndex, setting) {
  const settings = loadActorTurnSettings();
  const mode = normalizeActorTurnMode(setting?.mode);
  const next = { mode };
  if (mode === 'timer') {
    const timerSeconds = Number(setting?.timerSeconds);
    if (Number.isFinite(timerSeconds) && timerSeconds > 0) {
      next.timerSeconds = timerSeconds;
    }
  }
  settings[String(blockIndex)] = next;
  saveActorTurnSettings(settings);
}

const ALL_FLOW_KEYS = [
  BLOCKS_KEY,
  ROLE_KEY,
  SCRIPT_TEXT_KEY,
  REHEARSAL_CURSOR_KEY,
  PARTNER_AUDIO_READY_KEY,
  ACTOR_TURN_SETTINGS_KEY,
];

/** Сценарий, блоки, роль, курсор репетиции — localStorage и sessionStorage. */
export function clearAllFlowState() {
  for (const key of ALL_FLOW_KEYS) {
    try {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    } catch {
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    }
  }
}
