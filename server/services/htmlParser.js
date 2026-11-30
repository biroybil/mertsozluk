const cheerio = require('cheerio');
const {
  EKSI_SELECTORS,
  isAllowedEksiUrl,
  parseTopicUrl
} = require('../shared/selectors');
const { slugifyTr } = require('../../mock-eksi/data');

function resolveUrl(href, baseUrl) {
  if (!href) return '';
  if (href.startsWith('http://') || href.startsWith('https://')) return href;
  const cleanBase = String(baseUrl || 'http://localhost:4000').replace(/\/+$/, '');
  return `${cleanBase}${href.startsWith('/') ? '' : '/'}${href}`;
}

/**
 * Kanal veya gündem sayfasındaki sol menü başlık listesini (ul.topic-list li a) ayrıştırır.
 * Hem mock-eksi (:4000) hem gerçek eksisozluk.com DOM yapısıyla uyumludur.
 */
function parseChannelHtml(html, baseUrl = 'http://localhost:4000') {
  const $ = cheerio.load(String(html || ''));
  const seen = new Set();
  const topics = [];

  $(EKSI_SELECTORS.topicListLinks).each((_idx, el) => {
    const $a = $(el);
    const rawHref = $a.attr('href') || '';
    const parsed = parseTopicUrl(rawHref);
    if (!parsed || seen.has(parsed.eksiTopicId)) return;

    const $clone = $a.clone();
    const countText = $clone.find('small').text().trim();
    $clone.find('small').remove();
    const title = $clone.text().replace(/\s+/g, ' ').trim();
    if (!title) return;

    seen.add(parsed.eksiTopicId);
    topics.push({
      eksiTopicId: parsed.eksiTopicId,
      slug: parsed.slug,
      title,
      entryCountHint: Number.parseInt(countText, 10) || null,
      url: resolveUrl(`/${parsed.slug}--${parsed.eksiTopicId}`, baseUrl)
    });
  });

  return topics;
}

/**
 * Başlık sayfasındaki (veya tekil entry sayfasındaki) başlık bilgisini ve entry listesini ayrıştırır.
 */
function parseTopicHtml(html, pageUrl, baseUrl = 'http://localhost:4000') {
  if (pageUrl && !isAllowedEksiUrl(pageUrl)) {
    const err = new Error(`Gizlilik filtresi nedeniyle bu URL işlenemez: ${pageUrl}`);
    err.statusCode = 403;
    throw err;
  }

  const $ = cheerio.load(String(html || ''));
  const $header = $('h1#title').first();
  const urlParsed = pageUrl ? parseTopicUrl(pageUrl) : null;

  const headerId = Number($header.attr('data-id')) || urlParsed?.eksiTopicId || 0;
  const headerTitle =
    ($header.attr('data-title') || '').trim() ||
    $header.find('span[itemprop="name"]').text().trim() ||
    $header.find('a').first().text().trim() ||
    $header.text().trim();

  const headerSlug =
    ($header.attr('data-slug') || '').trim() ||
    urlParsed?.slug ||
    (headerTitle ? slugifyTr(headerTitle) : '');

  if (!headerId || !headerTitle) {
    const err = new Error('Geçerli bir Ekşi Sözlük başlık DOM yapısı (h1#title[data-id]) bulunamadı.');
    err.statusCode = 400;
    throw err;
  }

  const originBase = (() => {
    try {
      if (pageUrl && (pageUrl.startsWith('http://') || pageUrl.startsWith('https://'))) {
        return new URL(pageUrl).origin;
      }
    } catch {
      // ignore
    }
    return String(baseUrl || 'http://localhost:4000').replace(/\/+$/, '');
  })();

  const entries = [];
  $(EKSI_SELECTORS.entryItem).each((_idx, el) => {
    const $li = $(el);
    const entryId = Number($li.attr('data-id'));
    if (!Number.isInteger(entryId) || entryId <= 0) return;

    const content = $li.find(EKSI_SELECTORS.entryContent).text().trim();
    if (!content) return;

    const author =
      $li.find(EKSI_SELECTORS.entryAuthor).first().text().trim() ||
      ($li.attr('data-author') || '').trim() ||
      'anonim';

    const $dateLink = $li.find(EKSI_SELECTORS.entryDate).first();
    const date = $dateLink.text().trim() || '';
    const permalinkHref = $dateLink.attr('href') || `/entry/${entryId}`;

    entries.push({
      entryId,
      author,
      date,
      content,
      permalink: resolveUrl(permalinkHref, originBase)
    });
  });

  const sidebarTopics = parseChannelHtml(html, originBase);

  return {
    topic: {
      eksiTopicId: headerId,
      slug: headerSlug,
      title: headerTitle,
      sourceUrl: `${originBase}/${headerSlug}--${headerId}`
    },
    entries,
    sidebarTopics
  };
}

module.exports = {
  resolveUrl,
  parseChannelHtml,
  parseTopicHtml
};
