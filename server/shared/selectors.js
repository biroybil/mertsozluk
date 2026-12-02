/**
 * Merkezi Ekşi Sözlük DOM Seçicileri, Gizlilik Filtresi (Allowlist) ve URL Yardımcıları
 * Hem backend htmlParser.js hem mock-eksi doğrulaması hem de Chrome eklentisi ile aynı kuralları paylaşır.
 */

const EKSI_SELECTORS = Object.freeze({
  topicListLinks: 'ul.topic-list li a',
  topicHeader: 'h1#title[data-id], h1#title',
  topicTitleSpan: 'h1#title span[itemprop="name"], h1#title a span, h1#title a',
  entryList: 'ul#entry-item-list',
  entryItem: 'ul#entry-item-list li[data-id]',
  entryContent: '.content',
  entryAuthor: 'a.entry-author',
  entryDate: 'a.entry-date'
});

const BLOCKED_PATH_PREFIXES = Object.freeze([
  '/mesaj',
  '/ayarlar',
  '/tercihler',
  '/biri/',
  '/giris',
  '/kayit',
  '/parola',
  '/takip',
  '/차',
  '/cop',
  '/modlog',
  '/iletisim'
]);

function isAllowedEksiUrl(urlOrPath) {
  if (!urlOrPath || typeof urlOrPath !== 'string') return false;
  let pathname = urlOrPath;
  try {
    if (urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://')) {
      pathname = new URL(urlOrPath).pathname;
    } else {
      pathname = urlOrPath.split('?')[0].split('#')[0];
    }
  } catch {
    return false;
  }

  const lower = pathname.toLowerCase();
  for (const blocked of BLOCKED_PATH_PREFIXES) {
    if (lower === blocked || lower.startsWith(blocked)) {
      return false;
    }
  }

  if (
    lower === '/' ||
    lower === '/debe' ||
    lower.startsWith('/debe/') ||
    lower === '/basiboslar' ||
    lower.startsWith('/basiboslar/') ||
    lower.startsWith('/basliklar/') ||
    /^\/entry\/\d+\/?$/.test(lower) ||
    /^\/[^/?#]+--\d+\/?$/.test(lower)
  ) {
    return true;
  }

  return false;
}

function parseTopicUrl(urlOrPath) {
  if (!urlOrPath || typeof urlOrPath !== 'string') return null;
  let pathname = urlOrPath;
  try {
    if (urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://')) {
      pathname = new URL(urlOrPath).pathname;
    } else {
      pathname = urlOrPath.split('?')[0].split('#')[0];
    }
  } catch {
    return null;
  }

  const lower = pathname.toLowerCase();
  for (const blocked of BLOCKED_PATH_PREFIXES) {
    if (lower === blocked || lower.startsWith(blocked)) {
      return null;
    }
  }

  const match = pathname.match(/^\/([^/?#]+)--(\d+)\/?$/i);
  if (!match) return null;

  const eksiTopicId = Number(match[2]);
  if (!Number.isInteger(eksiTopicId) || eksiTopicId <= 0) return null;

  return {
    slug: decodeURIComponent(match[1]).toLowerCase(),
    eksiTopicId
  };
}

module.exports = {
  EKSI_SELECTORS,
  BLOCKED_PATH_PREFIXES,
  isAllowedEksiUrl,
  parseTopicUrl
};
