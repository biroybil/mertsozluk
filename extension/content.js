/**
 * Süzgeç AI — Pasif İçerik Betiği (SponsorBlock Modeli)
 * SIFIR ARKA PLAN İSTEĞİ KURALI: Hedef siteye hiçbir ağ isteği göndermez.
 * Yalnızca ekranda zaten yüklenmiş olan DOM elemanlarını okuyup Service Worker üzerinden
 * yerel Süzgeç API sunucusuna iletir ve sol sütun başlıklarının yanına canlı oran rozeti ekler.
 */
(function (root) {
  'use strict';

  function getSelectorsLib() {
    if (root.SuzgecSelectors) return root.SuzgecSelectors;
    if (typeof require === 'function') {
      return require('./selectors');
    }
    throw new Error('SuzgecSelectors bulunamadı.');
  }

  function resolveOrigin(pageUrl) {
    try {
      return new URL(pageUrl).origin;
    } catch {
      return '';
    }
  }

  /**
   * Görev 1: Ekranda açık olan başlığı ve görünür entry'leri pasif olarak DOM'dan okur.
   */
  function extractTopicFromDom(doc, pageUrl) {
    const { SELECTORS, isAllowedPageUrl, parseTopicHref } = getSelectorsLib();
    if (!isAllowedPageUrl(pageUrl)) {
      return null;
    }

    const headerEl = doc.querySelector(SELECTORS.topicHeader);
    if (!headerEl) return null;

    const urlInfo = parseTopicHref(pageUrl);
    const eksiTopicId = Number(headerEl.getAttribute('data-id')) || urlInfo?.eksiTopicId || 0;
    const titleSpan = doc.querySelector(SELECTORS.topicTitleSpan);
    const title = (
      headerEl.getAttribute('data-title') ||
      (titleSpan ? titleSpan.textContent : headerEl.textContent) ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    const slug = (headerEl.getAttribute('data-slug') || urlInfo?.slug || '').trim();
    if (!eksiTopicId || !title) {
      return null;
    }

    const activeNav = doc.querySelector(SELECTORS.activeChannelNav);
    const channel = (activeNav?.getAttribute('data-channel') || 'gundem').toLowerCase().trim();
    const origin = resolveOrigin(pageUrl);

    const entryNodes = doc.querySelectorAll(SELECTORS.entryItem);
    const entries = [];

    entryNodes.forEach((li) => {
      const entryId = Number(li.getAttribute('data-id'));
      if (!Number.isInteger(entryId) || entryId <= 0) return;

      const contentEl = li.querySelector(SELECTORS.entryContent);
      const content = (contentEl ? contentEl.textContent : '').trim();
      if (!content) return;

      const authorEl = li.querySelector(SELECTORS.entryAuthor);
      const author = (
        (authorEl ? authorEl.textContent : '') ||
        li.getAttribute('data-author') ||
        'anonim'
      ).trim();

      const dateEl = li.querySelector(SELECTORS.entryDate);
      const date = (dateEl ? dateEl.textContent : '').trim();
      const rawHref = (dateEl && dateEl.getAttribute('href')) || `/entry/${entryId}`;
      const permalink = rawHref.startsWith('http') ? rawHref : `${origin}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;

      entries.push({
        entryId,
        author,
        date,
        content,
        permalink
      });
    });

    if (entries.length === 0) {
      return null;
    }

    return {
      url: pageUrl,
      channel,
      topic: {
        eksiTopicId,
        slug,
        title
      },
      entries
    };
  }

  /**
   * Görev 2A: Sol sütundaki (ul.topic-list li a) başlık linklerini ve sayısal topicId değerlerini toplar.
   */
  function extractSidebarTopicsFromDom(doc) {
    const { SELECTORS, parseTopicHref } = getSelectorsLib();
    const anchors = doc.querySelectorAll(SELECTORS.topicListLinks);
    const items = [];
    const topicIdsSet = new Set();

    anchors.forEach((anchor) => {
      const href = anchor.getAttribute('href') || '';
      const parsed = parseTopicHref(href);
      if (!parsed) return;
      topicIdsSet.add(parsed.eksiTopicId);
      items.push({
        anchor,
        eksiTopicId: parsed.eksiTopicId,
        slug: parsed.slug
      });
    });

    return {
      topicIds: Array.from(topicIdsSet),
      items
    };
  }

  /**
   * Görev 2B: Lookup sonucuna göre sol sütun linklerinin yanına renkli "%78 Bilgi" rozeti basar.
   */
  function renderSidebarBadges(doc, lookupResults) {
    if (!lookupResults || typeof lookupResults !== 'object') return 0;
    const { items } = extractSidebarTopicsFromDom(doc);
    let injectedCount = 0;

    items.forEach(({ anchor, eksiTopicId }) => {
      const info = lookupResults[String(eksiTopicId)];
      const existing = anchor.querySelector('.suzgec-ratio-badge');
      if (!info) {
        if (existing) existing.remove();
        return;
      }

      const infoPct = Math.round(Number(info.infoRatio || 0) * 100);
      const isHigh = Number(info.infoRatio || 0) >= 0.5;

      const badge = existing || doc.createElement('span');
      badge.className = `suzgec-ratio-badge ${isHigh ? 'suzgec-ratio-badge--high' : 'suzgec-ratio-badge--low'}`;
      badge.dataset.topicId = String(eksiTopicId);
      badge.textContent = `%${infoPct} Bilgi`;
      badge.title = `Süzgeç AI — Bilgi: %${infoPct} (${info.entryCount} analiz edilmiş entry)`;

      if (!existing) {
        anchor.appendChild(badge);
      }
      injectedCount += 1;
    });

    return injectedCount;
  }

  function sendBridgeMessage(message) {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
        resolve({ ok: false, skipped: true });
        return;
      }
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { ok: false });
      });
    });
  }

  async function runPassiveCycle(doc, pageUrl) {
    const { isAllowedPageUrl } = getSelectorsLib();
    if (!isAllowedPageUrl(pageUrl)) {
      return { skipped: true, reason: 'blocked_url' };
    }

    // 1) Açık başlık varsa DOM verisini yerel Süzgeç API'sine gönder
    const topicPayload = extractTopicFromDom(doc, pageUrl);
    if (topicPayload) {
      await sendBridgeMessage({
        type: 'SUZGEC_INGEST',
        payload: topicPayload
      });
    }

    // 2) Sol menüdeki başlıklar için tek bir toplu oran sorgusu yap ve rozetleri bas
    const sidebar = extractSidebarTopicsFromDom(doc);
    if (sidebar.topicIds.length > 0) {
      const lookupRes = await sendBridgeMessage({
        type: 'SUZGEC_LOOKUP',
        topicIds: sidebar.topicIds
      });
      if (lookupRes?.ok && lookupRes.data?.results) {
        renderSidebarBadges(doc, lookupRes.data.results);
      }
    }

    return { skipped: false };
  }

  // Tarayıcı ortamında otomatik başlatma
  if (typeof document !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
    runPassiveCycle(document, window.location.href);

    // Sol sütun dinamik yenilenirse (gündem/kanal geçişi) tek toplu sorguyla rozetleri tazele
    const sidebarRoot = document.getElementById('index-section');
    if (sidebarRoot && typeof MutationObserver !== 'undefined') {
      let debounceTimer = null;
      const observer = new MutationObserver((mutations) => {
        const externalChange = mutations.some((m) =>
          Array.from(m.addedNodes).some(
            (n) => !(n.nodeType === 1 && n.classList?.contains('suzgec-ratio-badge'))
          )
        );
        if (!externalChange) return;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(async () => {
          const sidebar = extractSidebarTopicsFromDom(document);
          if (sidebar.topicIds.length > 0) {
            const lookupRes = await sendBridgeMessage({
              type: 'SUZGEC_LOOKUP',
              topicIds: sidebar.topicIds
            });
            if (lookupRes?.ok && lookupRes.data?.results) {
              renderSidebarBadges(document, lookupRes.data.results);
            }
          }
        }, 300);
      });
      observer.observe(sidebarRoot, { childList: true, subtree: true });
    }
  }

  const exported = {
    extractTopicFromDom,
    extractSidebarTopicsFromDom,
    renderSidebarBadges,
    runPassiveCycle
  };

  root.SuzgecContent = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
