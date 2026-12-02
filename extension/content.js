/**
 * Mert Sözlük — Pasif İçerik Betiği (SponsorBlock Modeli)
 * SIFIR ARKA PLAN İSTEĞİ & SONSUZ DÖNGÜ KORUMA KURALI:
 * 1) Hedef siteye (eksisozluk.com / localhost:4000) ASLA ağ isteği göndermez.
 * 2) Açık sayfadaki maksimum 25 entry'yi tek seferde (parmak izi kontrollü) besler.
 * 3) Sol sütunda maksimum 80 başlık kimliğini sorgular; kendi eklediği rozetlerin
 *    MutationObserver'ı tetiklemesini (sonsuz döngüyü) kesin olarak engeller.
 */
(function (root) {
  'use strict';

  const MAX_ENTRIES_PER_INGEST = 25;
  const MAX_TOPICS_PER_BATCH = 8;
  const MAX_LOOKUP_IDS = 80;
  const OBSERVER_DEBOUNCE_MS = 350;
  const OBSERVER_MIN_INTERVAL_MS = 1500;
  const MAX_OBSERVER_LOOKUPS_PER_PAGE = 20;

  // Her Document örneği için tekrarlı istek ve döngü koruma durumu
  const docStateMap = new WeakMap();

  function getDocState(doc) {
    let st = docStateMap.get(doc);
    if (!st) {
      st = {
        lastIngestSignature: '',
        lastLookupSignature: '',
        observerLookupCount: 0,
        lastObserverLookupAt: 0
      };
      docStateMap.set(doc, st);
    }
    return st;
  }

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

  // Aynı sayfada düzenlenmiş (editlenmiş) yorumları yakalamak için hafif 32-bit FNV-1a metin imzası
  function quickTextFingerprint(str) {
    const normalized = String(str || '').replace(/\s+/g, ' ').trim();
    let h = 0x811c9dc5;
    for (let i = 0; i < normalized.length; i += 1) {
      h ^= normalized.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  function detectChannel(doc, pageUrl) {
    const { SELECTORS } = getSelectorsLib();
    try {
      const pathname = new URL(pageUrl).pathname.toLowerCase();
      const urlChMatch = pathname.match(/^\/basliklar\/kanal\/([a-z0-9-]+)/i);
      if (urlChMatch) {
        return urlChMatch[1].toLowerCase();
      }
    } catch {
      // ignore relative URL parse errors
    }

    const activeNav = doc.querySelector(SELECTORS.activeChannelNav);
    let channel = (activeNav?.getAttribute('data-channel') || '').toLowerCase().trim();
    if (!channel && activeNav) {
      const navHref = activeNav.getAttribute('href') || '';
      const chMatch = navHref.match(/\/basliklar\/kanal\/([a-z0-9-]+)/i);
      if (chMatch) channel = chMatch[1].toLowerCase();
    }
    return channel || 'gundem';
  }

  function extractHeaderMeta(headerEl, fallbackUrl) {
    const { SELECTORS, parseTopicHref } = getSelectorsLib();
    if (!headerEl) return null;

    const anchorEl = headerEl.querySelector('a[href]');
    const anchorParsed = anchorEl ? parseTopicHref(anchorEl.getAttribute('href') || '') : null;
    const urlInfo = fallbackUrl ? parseTopicHref(fallbackUrl) : null;

    const eksiTopicId =
      Number(headerEl.getAttribute('data-id')) ||
      anchorParsed?.eksiTopicId ||
      urlInfo?.eksiTopicId ||
      0;

    const titleSpan = headerEl.querySelector('span[itemprop="name"], a span, a') ||
      headerEl.ownerDocument?.querySelector(SELECTORS.topicTitleSpan);
    const title = (
      headerEl.getAttribute('data-title') ||
      (titleSpan ? titleSpan.textContent : headerEl.textContent) ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();

    const slug = (
      headerEl.getAttribute('data-slug') ||
      anchorParsed?.slug ||
      urlInfo?.slug ||
      ''
    ).trim();

    if (!eksiTopicId || !title) {
      return null;
    }
    return { eksiTopicId, slug, title };
  }

  function extractEntriesWithin(scopeEl, origin, maxEntries) {
    const { SELECTORS } = getSelectorsLib();
    const entryNodes = scopeEl.querySelectorAll(SELECTORS.entryItem);
    const entries = [];

    for (let i = 0; i < entryNodes.length && entries.length < maxEntries; i += 1) {
      const li = entryNodes[i];
      const entryId = Number(li.getAttribute('data-id'));
      if (!Number.isInteger(entryId) || entryId <= 0) continue;

      const contentEl = li.querySelector(SELECTORS.entryContent);
      const content = (contentEl ? contentEl.textContent : '').trim();
      if (!content) continue;

      const authorEl = li.querySelector(SELECTORS.entryAuthor);
      const author = (
        (authorEl ? authorEl.textContent : '') ||
        li.getAttribute('data-author') ||
        'anonim'
      ).trim();

      const dateEl = li.querySelector(SELECTORS.entryDate);
      const date = (dateEl ? dateEl.textContent : '').trim();
      const rawHref = (dateEl && dateEl.getAttribute('href')) || `/entry/${entryId}`;
      const permalink = rawHref.startsWith('http')
        ? rawHref
        : `${origin}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;

      entries.push({
        entryId,
        author,
        date,
        content,
        permalink
      });
    }

    return entries;
  }

  /**
   * Görev 1A: Ekranda açık olan tekil başlığı ve görünür entry'leri (maksimum 25 adet) pasif olarak DOM'dan okur.
   */
  function extractTopicFromDom(doc, pageUrl) {
    const { SELECTORS, isAllowedPageUrl } = getSelectorsLib();
    if (!isAllowedPageUrl(pageUrl)) {
      return null;
    }

    const headerEl = doc.querySelector(SELECTORS.topicHeader);
    const topicMeta = extractHeaderMeta(headerEl, pageUrl);
    if (!topicMeta) return null;

    const channel = detectChannel(doc, pageUrl);
    const origin = resolveOrigin(pageUrl);
    const entries = extractEntriesWithin(doc, origin, MAX_ENTRIES_PER_INGEST);

    if (entries.length === 0) {
      return null;
    }

    return {
      url: pageUrl,
      channel,
      topic: topicMeta,
      entries
    };
  }

  /**
   * Görev 1B: Gerçek eksisozluk.com ana sayfa / gündem / kanal akışlarındaki çoklu `.topic-item` bloklarını
   * birbirine karıştırmadan (maks 8 başlık, toplam maks 25 entry) tek pakette okur.
   */
  function extractStreamBatchFromDom(doc, pageUrl) {
    const { SELECTORS, isAllowedPageUrl } = getSelectorsLib();
    if (!isAllowedPageUrl(pageUrl)) {
      return null;
    }

    const topicBlocks = doc.querySelectorAll('#topic .topic-item, .topic-item');
    if (!topicBlocks || topicBlocks.length === 0) {
      return null;
    }

    const channel = detectChannel(doc, pageUrl);
    const origin = resolveOrigin(pageUrl);
    const topics = [];
    let remainingBudget = MAX_ENTRIES_PER_INGEST;

    for (let i = 0; i < topicBlocks.length && topics.length < MAX_TOPICS_PER_BATCH && remainingBudget > 0; i += 1) {
      const block = topicBlocks[i];
      const headerEl = block.querySelector(SELECTORS.topicHeader);
      const topicMeta = extractHeaderMeta(headerEl, null);
      if (!topicMeta) continue;

      const entries = extractEntriesWithin(block, origin, remainingBudget);
      if (entries.length === 0) continue;

      remainingBudget -= entries.length;
      topics.push({
        topic: topicMeta,
        channel,
        entries
      });
    }

    if (topics.length === 0) {
      return null;
    }

    return {
      url: pageUrl,
      channel,
      topics
    };
  }

  /**
   * Görev 2A: Sol sütundaki (ul.topic-list li a) başlık linklerini ve sayısal topicId değerlerini (maks 80) toplar.
   */
  function extractSidebarTopicsFromDom(doc) {
    const { SELECTORS, parseTopicHref } = getSelectorsLib();
    const anchors = doc.querySelectorAll(SELECTORS.topicListLinks);
    const items = [];
    const topicIdsSet = new Set();

    for (let i = 0; i < anchors.length; i += 1) {
      const anchor = anchors[i];
      const href = anchor.getAttribute('href') || '';
      const parsed = parseTopicHref(href);
      if (!parsed) continue;

      if (topicIdsSet.size < MAX_LOOKUP_IDS || topicIdsSet.has(parsed.eksiTopicId)) {
        topicIdsSet.add(parsed.eksiTopicId);
        items.push({
          anchor,
          eksiTopicId: parsed.eksiTopicId,
          slug: parsed.slug
        });
      }
    }

    return {
      topicIds: Array.from(topicIdsSet),
      items
    };
  }

  /**
   * Görev 2B: Lookup sonucuna göre sol sütun linklerinin yanına renkli "%78 Bilgi" rozeti basar.
   * DOM Idempotent: Rozet metni ve sınıfı aynıysa DOM'a dokunmaz (MutationObserver tetiklenmez!).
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
      const nextClass = `suzgec-ratio-badge ${isHigh ? 'suzgec-ratio-badge--high' : 'suzgec-ratio-badge--low'}`;
      const nextText = `%${infoPct} Bilgi`;
      const nextTitle = `Mert Sözlük — Bilgi: %${infoPct} (${info.entryCount} analiz edilmiş entry)`;

      if (existing) {
        if (existing.className !== nextClass) existing.className = nextClass;
        if (existing.textContent !== nextText) existing.textContent = nextText;
        if (existing.title !== nextTitle) existing.title = nextTitle;
      } else {
        const badge = doc.createElement('span');
        badge.className = nextClass;
        badge.dataset.topicId = String(eksiTopicId);
        badge.textContent = nextText;
        badge.title = nextTitle;
        anchor.appendChild(badge);
      }
      injectedCount += 1;
    });

    return injectedCount;
  }

  function isSelfBadgeMutation(mutation) {
    const target = mutation.target;
    if (
      target &&
      target.nodeType === 1 &&
      (target.classList?.contains('suzgec-ratio-badge') ||
        (typeof target.closest === 'function' && target.closest('.suzgec-ratio-badge')))
    ) {
      return true;
    }

    const changedNodes = [
      ...Array.from(mutation.addedNodes || []),
      ...Array.from(mutation.removedNodes || [])
    ];
    if (changedNodes.length === 0) return true;

    return changedNodes.every((n) => {
      if (n.nodeType === 1 && n.classList?.contains('suzgec-ratio-badge')) {
        return true;
      }
      const parentEl = n.parentElement;
      if (parentEl && parentEl.classList?.contains('suzgec-ratio-badge')) {
        return true;
      }
      return false;
    });
  }

  function hasTopicLinkAdded(mutations) {
    for (const m of mutations) {
      if (isSelfBadgeMutation(m)) continue;
      for (const node of Array.from(m.addedNodes || [])) {
        if (node.nodeType !== 1) continue;
        const tag = (node.tagName || '').toUpperCase();
        if (
          tag === 'LI' ||
          tag === 'A' ||
          tag === 'UL' ||
          (typeof node.querySelector === 'function' && node.querySelector('a'))
        ) {
          return true;
        }
      }
    }
    return false;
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

    const docState = getDocState(doc);
    let ingestedChanged = false;

    // 1A) Gündem / Kanal akışı gibi çoklu `.topic-item` sayfasıysa hepsini tek toplu pakette gönder
    const streamBatch = extractStreamBatchFromDom(doc, pageUrl);
    if (streamBatch && streamBatch.topics.length > 0) {
      const batchSig = `BATCH:${streamBatch.topics
        .map(
          (t) =>
            `${t.topic.eksiTopicId}[${t.entries
              .map((e) => `${e.entryId}@${quickTextFingerprint(e.content)}`)
              .join(',')}]`
        )
        .join('|')}`;

      if (batchSig !== docState.lastIngestSignature) {
        const batchRes = await sendBridgeMessage({
          type: 'SUZGEC_INGEST_BATCH',
          payload: streamBatch
        });
        if (batchRes?.ok) {
          docState.lastIngestSignature = batchSig;
          ingestedChanged = true;
        }
      }
    } else {
      // 1B) Tekil başlık sayfasıysa ve parmak izi (entryId + metin özeti) değiştiyse gönder
      const topicPayload = extractTopicFromDom(doc, pageUrl);
      if (topicPayload) {
        const ingestSig = `${topicPayload.topic.eksiTopicId}:${topicPayload.entries
          .map((e) => `${e.entryId}@${quickTextFingerprint(e.content)}`)
          .join(',')}`;

        if (ingestSig !== docState.lastIngestSignature) {
          const ingestRes = await sendBridgeMessage({
            type: 'SUZGEC_INGEST',
            payload: topicPayload
          });
          if (ingestRes?.ok) {
            docState.lastIngestSignature = ingestSig;
            ingestedChanged = true;
          }
        }
      }
    }

    // 2) Sol menüdeki başlıklar için tek bir toplu oran sorgusu yap (aynı liste ise tekrarlama!)
    const sidebar = extractSidebarTopicsFromDom(doc);
    if (sidebar.topicIds.length > 0) {
      const lookupSig = sidebar.topicIds.slice().sort((a, b) => a - b).join(',');
      if (ingestedChanged || lookupSig !== docState.lastLookupSignature) {
        const lookupRes = await sendBridgeMessage({
          type: 'SUZGEC_LOOKUP',
          topicIds: sidebar.topicIds
        });
        if (lookupRes?.ok && lookupRes.data?.results) {
          docState.lastLookupSignature = lookupSig;
          renderSidebarBadges(doc, lookupRes.data.results);
        }
      }
    }

    return { skipped: false };
  }

  function attachSafeSidebarObserver(doc) {
    const { SELECTORS } = getSelectorsLib();
    const sidebarRoot = doc.querySelector(SELECTORS.sidebarRoot || '#partial-index, #index-section');
    if (!sidebarRoot || typeof MutationObserver === 'undefined') return null;

    const docState = getDocState(doc);
    let debounceTimer = null;

    const observer = new MutationObserver((mutations) => {
      if (docState.observerLookupCount >= MAX_OBSERVER_LOOKUPS_PER_PAGE) {
        observer.disconnect();
        return;
      }
      if (!hasTopicLinkAdded(mutations)) {
        return;
      }

      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(async () => {
        const now = Date.now();
        if (now - docState.lastObserverLookupAt < OBSERVER_MIN_INTERVAL_MS) {
          return;
        }

        const sidebar = extractSidebarTopicsFromDom(doc);
        if (sidebar.topicIds.length === 0) return;

        const lookupSig = sidebar.topicIds.slice().sort((a, b) => a - b).join(',');
        if (lookupSig === docState.lastLookupSignature) {
          return;
        }

        docState.lastObserverLookupAt = now;
        docState.observerLookupCount += 1;

        const lookupRes = await sendBridgeMessage({
          type: 'SUZGEC_LOOKUP',
          topicIds: sidebar.topicIds
        });
        if (lookupRes?.ok && lookupRes.data?.results) {
          docState.lastLookupSignature = lookupSig;
          renderSidebarBadges(doc, lookupRes.data.results);
        }
      }, OBSERVER_DEBOUNCE_MS);
    });

    observer.observe(sidebarRoot, { childList: true, subtree: true });
    return observer;
  }

  // Gerçek Ekşi Sözlük sol menü tıklamalarında (PJAX / #content-body değişimi) yalnızca yeni başlık ID'si gelirse çalışır
  function attachSafeTopicNavigationObserver(doc) {
    const contentRoot = doc.querySelector('#content-body, main');
    if (!contentRoot || typeof MutationObserver === 'undefined') return null;

    const { SELECTORS } = getSelectorsLib();
    const docState = getDocState(doc);
    let navCount = 0;
    let navTimer = null;
    let lastSeenTopicId = Number(doc.querySelector(SELECTORS.topicHeader)?.getAttribute('data-id') || 0);

    const observer = new MutationObserver(() => {
      if (navCount >= MAX_OBSERVER_LOOKUPS_PER_PAGE) {
        observer.disconnect();
        return;
      }
      const currentId = Number(doc.querySelector(SELECTORS.topicHeader)?.getAttribute('data-id') || 0);
      if (!currentId || currentId === lastSeenTopicId) return;

      lastSeenTopicId = currentId;
      clearTimeout(navTimer);
      navTimer = setTimeout(() => {
        navCount += 1;
        runPassiveCycle(doc, doc.location?.href || window.location.href);
      }, 600);
    });

    observer.observe(contentRoot, { childList: true, subtree: true });
    return observer;
  }

  // Tarayıcı ortamında otomatik başlatma
  if (typeof document !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
    runPassiveCycle(document, window.location.href);
    attachSafeSidebarObserver(document);
    attachSafeTopicNavigationObserver(document);
  }

  const exported = {
    MAX_ENTRIES_PER_INGEST,
    MAX_TOPICS_PER_BATCH,
    MAX_LOOKUP_IDS,
    MAX_OBSERVER_LOOKUPS_PER_PAGE,
    extractTopicFromDom,
    extractStreamBatchFromDom,
    extractSidebarTopicsFromDom,
    renderSidebarBadges,
    isSelfBadgeMutation,
    hasTopicLinkAdded,
    attachSafeSidebarObserver,
    runPassiveCycle
  };

  root.SuzgecContent = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
