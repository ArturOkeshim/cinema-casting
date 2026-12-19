/** Общая логика разбора сцены для rehearsal.js и result.js */

export function extractSpeakable(text) {
  return text
    .replace(/\[\[.*?\]\]/g, '')
    .replace(/\[(?!\[).*?\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * См. rehearsal.js: подряд идущие реплики не актёра → один шаг partner;
 * реплика актёра → шаг actor.
 */
export function buildSequence(blocks, role) {
  const seq = [];
  let partnerLines = [];
  let partnerSegId = 0;

  // Обычный for, потому что нам нужен номер блока: по нему репетиция найдёт режим переключения.
  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex];
    if (block.role === 'annotation') continue;

    if (block.role === role) {
      if (partnerLines.length > 0) {
        seq.push({ type: 'partner', segId: partnerSegId++, lines: [...partnerLines] });
        partnerLines = [];
      }
      seq.push({ type: 'actor', line: block, blockIndex });
    } else {
      partnerLines.push(block);
    }
  }

  if (partnerLines.length > 0) {
    seq.push({ type: 'partner', segId: partnerSegId, lines: [...partnerLines] });
  }

  return seq;
}

/**
 * Прикидка времени на реплику: примерно 2 слова в секунду плюс короткая пауза.
 * Минимум 3 секунды, чтобы короткие реплики не обрывались сразу.
 */
export function suggestTimerSeconds(text) {
  const speakable = extractSpeakable(text);
  const words = speakable ? speakable.split(' ') : [];
  const wordCount = words.filter((word) => word.length > 0).length;
  const suggested = Math.ceil(wordCount / 2) + 1;
  return Math.max(3, suggested);
}
