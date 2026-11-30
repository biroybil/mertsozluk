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

// Kişisel/özel sayfaları kesin olarak dışlayan gizlilik kara listesi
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

/**
 * Bir pathname veya tam URL'nin okunmasına izin verilip verilmediğini denetler (#6 Gizlilik Filtresi)
 * Yalnızca genel kanal listeleri, başlık sayfaları (/:slug--:id) ve tekil entry (/entry/:id) sayfaları izinlidir.
 */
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
    lower === '/basliklar/gundem' ||
    lower.startsWith('/basliklar/kanal/') ||
    /^\/entry\/\d+\/?$/.test(lower) ||
    /^\/[a-z0-9-]+--\d+\/?$/.test(lower)
  ) {
    return true;
  }

  return false;
}

/**
 * Alan adından bağımsız sayısal başlık kimliği çıkarımı (#11: localhost:4000 ve eksisozluk.com uyumu)
 * Örn: "https://eksisozluk.com/mikroservis-mimari--78001?a=popular" -> { slug: "mikroservis-mimari", eksiTopicId: 78001 }
 */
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

  const match = pathname.match(/^\/([a-z0-9-]+)--(\d+)\/?$/i);
  if (!match) return null;

  const eksiTopicId = Number(match[2]);
  if (!Number.isInteger(eksiTopicId) || eksiTopicId <= 0) return null;

  return {
    slug: match[1].toLowerCase(),
    eksiTopicId
  };
}

module.exports = {
  EKSI_SELECTORS,
  BLOCKED_PATH_PREFIXES,
  isAllowedEksiUrl,
  parseTopicUrl
};
