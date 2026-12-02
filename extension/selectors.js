/**
 * Mert Sözlük Chrome Eklentisi — Merkezi DOM Seçicileri ve Gizlilik Allowlist Filtresi (#6, #11)
 * Hem gerçek eksisozluk.com DOM yapısında, hem mock-eksi sunucusunda hem de Node.js testlerinde çalışır.
 */
(function (root) {
  'use strict';

  const SELECTORS = Object.freeze({
    sidebarRoot: '#partial-index, #index-section',
    topicListLinks: 'ul.topic-list li a',
    topicHeader: 'h1[data-id], h1[id="title"]',
    topicTitleSpan:
      'h1[data-id] span[itemprop="name"], h1[id="title"] span[itemprop="name"], h1[id="title"] a span, h1[id="title"] a',
    entryItem: 'ul[id="entry-item-list"] li[data-id], ul.entry-item-list li[data-id]',
    entryContent: '.content',
    entryAuthor: 'a.entry-author',
    entryDate: 'a.entry-date',
    sidebarHeading:
      '#partial-index h2, #index-section h2, #partial-index > h2, #index-section > h2',
    topicChannelLinks:
      '#topic-channels a[href*="/basliklar/kanal/"], section#topic-channels a[href*="/basliklar/kanal/"], .topic-channels a[href*="/basliklar/kanal/"], #topic-channel-info a[href*="/basliklar/kanal/"]',
    activeChannelNav:
      'nav#sub-navigation li.active a, nav#sub-navigation a.active, #sub-navigation li.active a, #sub-navigation a.active'
  });

  const BLOCKED_PREFIXES = Object.freeze([
    '/mesaj',
    '/ayarlar',
    '/tercihler',
    '/biri/',
    '/giris',
    '/kayit',
    '/parola',
    '/takip',
    '/cop',
    '/modlog',
    '/iletisim'
  ]);

  function isAllowedPageUrl(urlOrPath) {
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
    for (const prefix of BLOCKED_PREFIXES) {
      if (lower === prefix || lower.startsWith(prefix)) {
        return false;
      }
    }

    return (
      lower === '/' ||
      lower === '/debe' ||
      lower.startsWith('/debe/') ||
      lower === '/basiboslar' ||
      lower.startsWith('/basiboslar/') ||
      lower.startsWith('/basliklar/') ||
      /^\/entry\/\d+\/?$/.test(lower) ||
      /^\/[^/?#]+--\d+\/?$/.test(lower)
    );
  }

  function parseTopicHref(href) {
    if (!href || typeof href !== 'string') return null;
    let pathname = href;
    try {
      if (href.startsWith('http://') || href.startsWith('https://')) {
        pathname = new URL(href).pathname;
      } else {
        pathname = href.split('?')[0].split('#')[0];
      }
    } catch {
      return null;
    }

    const lower = pathname.toLowerCase();
    for (const prefix of BLOCKED_PREFIXES) {
      if (lower === prefix || lower.startsWith(prefix)) {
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

  const exported = {
    SELECTORS,
    BLOCKED_PREFIXES,
    isAllowedPageUrl,
    parseTopicHref
  };

  root.SuzgecSelectors = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
