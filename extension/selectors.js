/**
 * Süzgeç AI Chrome Eklentisi — Merkezi DOM Seçicileri ve Gizlilik Allowlist Filtresi (#6, #11)
 * Hem tarayıcı content_script ortamında hem de Node.js V&V test ortamında çalışır.
 */
(function (root) {
  'use strict';

  const SELECTORS = Object.freeze({
    topicListLinks: 'ul.topic-list li a',
    topicHeader: 'h1#title[data-id], h1#title',
    topicTitleSpan: 'h1#title span[itemprop="name"], h1#title a span, h1#title a',
    entryItem: 'ul#entry-item-list li[data-id]',
    entryContent: '.content',
    entryAuthor: 'a.entry-author',
    entryDate: 'a.entry-date',
    activeChannelNav: 'nav#sub-navigation a.active'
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
      lower === '/basliklar/gundem' ||
      lower.startsWith('/basliklar/kanal/') ||
      /^\/entry\/\d+\/?$/.test(lower) ||
      /^\/[a-z0-9-]+--\d+\/?$/.test(lower)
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

    const match = pathname.match(/^\/([a-z0-9-]+)--(\d+)\/?$/i);
    if (!match) return null;

    const eksiTopicId = Number(match[2]);
    if (!Number.isInteger(eksiTopicId) || eksiTopicId <= 0) return null;

    return {
      slug: match[1].toLowerCase(),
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
