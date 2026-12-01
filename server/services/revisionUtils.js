const crypto = require('crypto');

const DEFAULT_RECLASSIFY_THRESHOLD = 0.15; // %15 anlamlı değişim eşiği

function normalizeEntryText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function computeContentHash(text) {
  const normalized = normalizeEntryText(text);
  if (!normalized) return '';
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function hasEksiEditMarker(dateStr) {
  return String(dateStr || '').includes('~');
}

function trigramDistanceRatio(a, b) {
  const padA = `  ${a} `;
  const padB = `  ${b} `;
  const counts = new Map();
  let totalA = 0;
  let totalB = 0;

  for (let i = 0; i <= padA.length - 3; i += 1) {
    const gram = padA.slice(i, i + 3);
    counts.set(gram, (counts.get(gram) || 0) + 1);
    totalA += 1;
  }

  let intersection = 0;
  for (let i = 0; i <= padB.length - 3; i += 1) {
    const gram = padB.slice(i, i + 3);
    totalB += 1;
    const rem = counts.get(gram) || 0;
    if (rem > 0) {
      intersection += 1;
      counts.set(gram, rem - 1);
    }
  }

  if (totalA + totalB === 0) return 0;
  const diceSimilarity = (2 * intersection) / (totalA + totalB);
  const lengthDiffRatio = Math.abs(a.length - b.length) / Math.max(a.length, b.length, 1);
  return Number(Math.min(1, Math.max(1 - diceSimilarity, lengthDiffRatio)).toFixed(4));
}

/**
 * Eski ve yeni entry metni arasındaki değişim oranını [0.0000 .. 1.0000] aralığında hesaplar.
 * <= 1200 karakter için ortak önek/sonek kırpmalı tam Levenshtein,
 * > 1200 karakter için O(N) karakter 3-gram (Dice) mesafesi kullanır.
 */
function computeChangeRatio(oldText, newText) {
  const a = normalizeEntryText(oldText).toLocaleLowerCase('tr-TR');
  const b = normalizeEntryText(newText).toLocaleLowerCase('tr-TR');

  if (a === b) return 0;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  if (a.length === 0 || b.length === 0) return 1;

  // Ortak önek ve sonekleri kırparak yalnızca değişen orta dilimi ölç
  let start = 0;
  const minLen = Math.min(a.length, b.length);
  while (start < minLen && a.charCodeAt(start) === b.charCodeAt(start)) {
    start += 1;
  }

  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a.charCodeAt(endA) === b.charCodeAt(endB)) {
    endA -= 1;
    endB -= 1;
  }

  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);

  if (midA.length === 0) {
    return Number(Math.min(1, midB.length / maxLen).toFixed(4));
  }
  if (midB.length === 0) {
    return Number(Math.min(1, midA.length / maxLen).toFixed(4));
  }

  if (Math.max(midA.length, midB.length) > 1200) {
    return trigramDistanceRatio(a, b);
  }

  // 2 satırlı bellek dostu O(min(N,M)) Levenshtein
  const shortStr = midA.length <= midB.length ? midA : midB;
  const longStr = midA.length <= midB.length ? midB : midA;
  const sLen = shortStr.length;
  const lLen = longStr.length;

  let prevRow = new Uint16Array(sLen + 1);
  let currRow = new Uint16Array(sLen + 1);
  for (let j = 0; j <= sLen; j += 1) {
    prevRow[j] = j;
  }

  for (let i = 1; i <= lLen; i += 1) {
    currRow[0] = i;
    const longChar = longStr.charCodeAt(i - 1);
    for (let j = 1; j <= sLen; j += 1) {
      const cost = longChar === shortStr.charCodeAt(j - 1) ? 0 : 1;
      const del = prevRow[j] + 1;
      const ins = currRow[j - 1] + 1;
      const sub = prevRow[j - 1] + cost;
      currRow[j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    const tmp = prevRow;
    prevRow = currRow;
    currRow = tmp;
  }

  const distance = prevRow[sLen];
  return Number(Math.min(1, distance / maxLen).toFixed(4));
}

function shouldReclassifyOnEdit(oldText, newText, threshold = DEFAULT_RECLASSIFY_THRESHOLD) {
  const changeRatio = computeChangeRatio(oldText, newText);
  return {
    changeRatio,
    shouldReclassify: changeRatio >= threshold
  };
}

module.exports = {
  DEFAULT_RECLASSIFY_THRESHOLD,
  normalizeEntryText,
  computeContentHash,
  hasEksiEditMarker,
  computeChangeRatio,
  shouldReclassifyOnEdit
};
