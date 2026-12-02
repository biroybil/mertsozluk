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

  const SESSION_CHANNEL_KEY = 'mert_sozluk_active_channel';

  const KNOWN_CHANNELS = Object.freeze([
    'gundem',
    'debe',
    'basiboslar',
    'teknoloji',
    'bilim',
    'tarih',
    'ekonomi',
    'sinema',
    'edebiyat',
    'spor',
    'saglik',
    'haber',
    'egitim',
    'muzik',
    'spoiler',
    'yasam',
    'iliskiler',
    'siyaset',
    'sanat',
    'moda',
    'otomotiv',
    'magazin',
    'eksi-sozluk',
    'motosiklet',
    'oyun',
    'anket',
    'tv',
    'seyahat',
    'havacilik',
    'kripto'
  ]);

  const CHANNEL_SLUG_ALIASES = Object.freeze({
    'dunun-en-begenilen-entryleri': 'debe',
    basibos: 'basiboslar',
    eksisozluk: 'eksi-sozluk',
    programlama: 'teknoloji'
  });

  function normalizeChannelSlug(raw) {
    let text = String(raw || '').trim();
    try {
      text = decodeURIComponent(text);
    } catch {
      // ignore malformed URI sequence
    }
    const clean = text
      .toLocaleLowerCase('tr-TR')
      .replace(/ğ/g, 'g')
      .replace(/ü/g, 'u')
      .replace(/ş/g, 's')
      .replace(/ı/g, 'i')
      .replace(/ö/g, 'o')
      .replace(/ç/g, 'c')
      .replace(/^#+/, '')
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .trim();

    if (!clean) return '';
    return CHANNEL_SLUG_ALIASES[clean] || clean;
  }

  function matchKnownChannel(raw) {
    const slug = normalizeChannelSlug(raw);
    if (!slug) return '';
    if (KNOWN_CHANNELS.includes(slug)) return slug;
    return '';
  }

  function extractChannelFromUrl(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return '';
    let pathname = urlStr;
    try {
      if (urlStr.startsWith('http://') || urlStr.startsWith('https://')) {
        pathname = new URL(urlStr).pathname;
      } else {
        pathname = urlStr.split('?')[0].split('#')[0];
      }
    } catch {
      return '';
    }

    const kanalMatch = pathname.match(/^\/basliklar\/kanal\/([^/?#]+)/i);
    if (kanalMatch) {
      return normalizeChannelSlug(kanalMatch[1]);
    }
    if (/^\/debe(?:\/|$)/i.test(pathname) || /^\/basliklar\/debe(?:\/|$)/i.test(pathname)) {
      return 'debe';
    }
    if (
      /^\/basiboslar(?:\/|$)/i.test(pathname) ||
      /^\/basliklar\/basiboslar(?:\/|$)/i.test(pathname)
    ) {
      return 'basiboslar';
    }
    if (/^\/basliklar\/gundem(?:\/|$)/i.test(pathname)) {
      return 'gundem';
    }
    return '';
  }

  function extractChannelFromAnchor(anchorEl) {
    if (!anchorEl) return '';
    // #hidden-channels tüm Ekşi kanallarının genel açılır menüsüdür; başlığın kanalı değildir!
    if (
      typeof anchorEl.closest === 'function' &&
      anchorEl.closest('#hidden-channels, #top-navigation, #options-dropdown')
    ) {
      return '';
    }
    const dataCh = normalizeChannelSlug(anchorEl.getAttribute('data-channel'));
    if (dataCh) return dataCh;

    const href = anchorEl.getAttribute('href') || '';
    return extractChannelFromUrl(href);
  }

  function extractChannelFromSidebarHeading(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return '';
    const { SELECTORS } = getSelectorsLib();
    const sel =
      SELECTORS.sidebarHeading ||
      '#partial-index h2, #index-section h2, #partial-index > h2, #index-section > h2';
    const headingEl = doc.querySelector(sel);
    if (!headingEl) return '';

    // Yalnızca başlığın kendi metnini al (içindeki yenileme düğmesi, filtre ikonu, sayı vb. hariç)
    let rawText = '';
    if (headingEl.childNodes && headingEl.childNodes.length > 0) {
      const parts = [];
      for (let i = 0; i < headingEl.childNodes.length; i += 1) {
        const node = headingEl.childNodes[i];
        if (node.nodeType === 3) {
          parts.push(node.textContent || '');
        } else if (node.nodeType === 1) {
          const tag = (node.tagName || '').toUpperCase();
          if (tag === 'SPAN' || tag === 'A') {
            const cls = String(node.className || '').toLowerCase();
            if (!cls.includes('refresh') && !cls.includes('filter') && !cls.includes('icon')) {
              parts.push(node.textContent || '');
            }
          }
        }
      }
      rawText = parts.join(' ').trim();
    }
    if (!rawText) {
      rawText = String(headingEl.textContent || '').trim();
    }

    // "gündem (50)", "#teknoloji ↻", "dünün en beğenilen entry'leri" gibi metinleri temizle
    const cleanedLine = rawText
      .split('\n')[0]
      .replace(/\(\d+\)/g, '')
      .replace(/[↻⟳▾▼]/g, '')
      .trim();

    if (/d[uü]n[uü]n\s+en\s+be[gğ]enilen/i.test(cleanedLine)) {
      return 'debe';
    }
    return matchKnownChannel(cleanedLine);
  }

  const SESSION_TOPIC_CHANNELS_KEY = 'mert_sozluk_topic_channels';
  const REMEMBERED_CHANNEL_TTL_MS = 15 * 60 * 1000;

  function readSessionChannel(doc) {
    try {
      const win = doc?.defaultView || (typeof window !== 'undefined' ? window : null);
      if (!win || !win.sessionStorage) return '';
      return matchKnownChannel(win.sessionStorage.getItem(SESSION_CHANNEL_KEY) || '');
    } catch {
      return '';
    }
  }

  function writeSessionChannel(doc, slug) {
    try {
      const win = doc?.defaultView || (typeof window !== 'undefined' ? window : null);
      if (!win || !win.sessionStorage || !slug) return;
      win.sessionStorage.setItem(SESSION_CHANNEL_KEY, slug);
    } catch {
      // ignore storage errors
    }
  }

  function extractEntryIdFromUrl(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return 0;
    const m = urlStr.match(/\/entry\/(\d+)(?:[/?#]|$)/i);
    return m ? Number(m[1]) : 0;
  }

  function getTopicChannelMap(storage) {
    if (!storage) return {};
    try {
      const raw = storage.getItem(SESSION_TOPIC_CHANNELS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function rememberTopicChannel(doc, key, slug) {
    if (!key || !slug) return;
    const cleanSlug = matchKnownChannel(slug);
    if (!cleanSlug) return;
    const win = doc?.defaultView || (typeof window !== 'undefined' ? window : null);
    if (!win) return;
    const now = Date.now();
    const storages = [];
    try {
      if (win.sessionStorage) storages.push(win.sessionStorage);
    } catch {
      // ignore
    }
    try {
      if (win.localStorage) storages.push(win.localStorage);
    } catch {
      // ignore
    }

    storages.forEach((storage) => {
      try {
        const map = getTopicChannelMap(storage);
        map[String(key)] = { ch: cleanSlug, ts: now };
        const entries = Object.entries(map)
          .filter(([, v]) => v && typeof v === 'object' && now - Number(v.ts || 0) <= REMEMBERED_CHANNEL_TTL_MS)
          .sort((a, b) => Number(b[1].ts || 0) - Number(a[1].ts || 0))
          .slice(0, 40);
        storage.setItem(SESSION_TOPIC_CHANNELS_KEY, JSON.stringify(Object.fromEntries(entries)));
      } catch {
        // ignore quota/security errors
      }
    });
  }

  function readRememberedTopicChannel(doc, keys) {
    const win = doc?.defaultView || (typeof window !== 'undefined' ? window : null);
    if (!win || !Array.isArray(keys) || keys.length === 0) return '';
    const now = Date.now();
    const storages = [];
    try {
      if (win.sessionStorage) storages.push(win.sessionStorage);
    } catch {
      // ignore
    }
    try {
      if (win.localStorage) storages.push(win.localStorage);
    } catch {
      // ignore
    }

    for (let s = 0; s < storages.length; s += 1) {
      const map = getTopicChannelMap(storages[s]);
      for (let k = 0; k < keys.length; k += 1) {
        const key = keys[k];
        if (!key) continue;
        const item = map[String(key)];
        if (item && item.ch && now - Number(item.ts || 0) <= REMEMBERED_CHANNEL_TTL_MS) {
          const valid = matchKnownChannel(item.ch);
          if (valid) return valid;
        }
      }
    }
    return '';
  }

  function detectChannels(doc, pageUrl, scopeEl = null, topicIdHint = 0) {
    const { SELECTORS, parseTopicHref } = getSelectorsLib();
    const found = [];
    const addSlug = (raw) => {
      const slug = normalizeChannelSlug(raw);
      if (slug && !found.includes(slug)) {
        found.push(slug);
      }
    };

    const urlTopicId = parseTopicHref(pageUrl || '')?.eksiTopicId || 0;
    const effectiveTopicId = Number(topicIdHint || urlTopicId || 0);
    const urlEntryId = extractEntryIdFromUrl(pageUrl || '');
    const lookupKeys = [];
    if (effectiveTopicId > 0) lookupKeys.push(`t:${effectiveTopicId}`);
    if (urlEntryId > 0) lookupKeys.push(`e:${urlEntryId}`);

    // 1) Başlığın kendi kanal etiketleri (#topic-channels)
    const channelRoot = scopeEl || doc;
    if (channelRoot && typeof channelRoot.querySelectorAll === 'function') {
      const topicChSelector =
        SELECTORS.topicChannelLinks || '#topic-channels a[href*="/basliklar/kanal/"]';
      const topicChLinks = channelRoot.querySelectorAll(topicChSelector);
      for (let i = 0; i < topicChLinks.length; i += 1) {
        const slug = extractChannelFromAnchor(topicChLinks[i]);
        if (slug) addSlug(slug);
      }
    }

    // 2) Sayfa URL'si doğrudan bir kanal / özel akış sayfasıysa (/basliklar/kanal/<slug>, /debe, /basliklar/basiboslar)
    const urlSlug = extractChannelFromUrl(pageUrl);
    if (urlSlug) {
      addSlug(urlSlug);
      writeSessionChannel(doc, urlSlug);
    }

    // 3) Sol sütun başlığı (#partial-index h2 — gerçek eksisozluk.com'da aktif kanal burada yazar: "#teknoloji", "debe", "başıboşlar", "gündem")
    const sidebarSlug = extractChannelFromSidebarHeading(doc);
    if (sidebarSlug && sidebarSlug !== 'gundem') {
      addSlug(sidebarSlug);
      writeSessionChannel(doc, sidebarSlug);
    }

    // 4) Üst kanal navigasyonundaki aktif sekme (#hidden-channels kesinlikle hariç)
    if (doc && typeof doc.querySelector === 'function') {
      const activeNav = doc.querySelector(SELECTORS.activeChannelNav);
      const navSlug = extractChannelFromAnchor(activeNav);
      if (navSlug && navSlug !== 'gundem') {
        addSlug(navSlug);
        if (!urlSlug && !sidebarSlug) {
          writeSessionChannel(doc, navSlug);
        }
      }
    }

    // 5) Gerçek Ekşi'de kanal sayfasından başlığa tıklanınca URL başlık slug'ına döner ve
    //    giriş yapılmamışsa sol sütun varsayılan "gündem"e dönebilir:
    //    Bu durumda document.referrer ve tıklama hafızası varsayılan "gündem"den önceliklidir!
    const hasSpecificAlready = found.some((s) => s !== 'gundem');
    if (!hasSpecificAlready && urlSlug !== 'gundem') {
      const refSlug = extractChannelFromUrl(doc?.referrer || '');
      const rememberedSlug = readRememberedTopicChannel(doc, lookupKeys);

      if (refSlug && refSlug !== 'gundem') {
        addSlug(refSlug);
        writeSessionChannel(doc, refSlug);
      } else if (rememberedSlug && rememberedSlug !== 'gundem') {
        addSlug(rememberedSlug);
        writeSessionChannel(doc, rememberedSlug);
      } else if (sidebarSlug === 'gundem') {
        addSlug('gundem');
        writeSessionChannel(doc, 'gundem');
      } else if (!sidebarSlug) {
        const sessionSlug = readSessionChannel(doc);
        if (sessionSlug) {
          addSlug(sessionSlug);
        }
      }
    }

    if (found.length === 0) {
      return { channel: 'gundem', channels: ['gundem'] };
    }

    const specificChannel = found.find((slug) => slug !== 'gundem');
    const resolvedChannel = specificChannel || found[0];
    if (specificChannel && lookupKeys.length > 0) {
      lookupKeys.forEach((key) => rememberTopicChannel(doc, key, specificChannel));
    }

    return {
      channel: resolvedChannel,
      channels: found
    };
  }

  function detectChannel(doc, pageUrl) {
    return detectChannels(doc, pageUrl).channel;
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

    const detected = detectChannels(doc, pageUrl, null, topicMeta.eksiTopicId);
    const origin = resolveOrigin(pageUrl);
    const entries = extractEntriesWithin(doc, origin, MAX_ENTRIES_PER_INGEST);

    if (entries.length === 0) {
      return null;
    }

    return {
      url: pageUrl,
      channel: detected.channel,
      channels: detected.channels,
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

    const pageDetected = detectChannels(doc, pageUrl);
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

      const blockDetected = detectChannels(doc, pageUrl, block);
      const mergedChannels = Array.from(
        new Set([...blockDetected.channels, ...pageDetected.channels])
      );
      const itemChannel =
        mergedChannels.find((slug) => slug !== 'gundem') || mergedChannels[0] || 'gundem';

      remainingBudget -= entries.length;
      topics.push({
        topic: topicMeta,
        channel: itemChannel,
        channels: mergedChannels,
        entries
      });
    }

    if (topics.length === 0) {
      return null;
    }

    return {
      url: pageUrl,
      channel: pageDetected.channel,
      channels: pageDetected.channels,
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

  function extractCleanAnchorTitle(anchor) {
    if (!anchor) return '';
    const parts = [];
    if (anchor.childNodes && anchor.childNodes.length > 0) {
      for (let i = 0; i < anchor.childNodes.length; i += 1) {
        const node = anchor.childNodes[i];
        if (node.nodeType === 3) {
          parts.push(node.textContent || '');
        } else if (node.nodeType === 1) {
          const tag = (node.tagName || '').toUpperCase();
          if (tag === 'SMALL') continue;
          if (node.classList?.contains('suzgec-ratio-badge')) continue;
          parts.push(node.textContent || '');
        }
      }
    }
    const text = parts.join(' ').replace(/\s+/g, ' ').trim();
    return text || String(anchor.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function detectSidebarPageNumber(doc, pageUrl) {
    try {
      if (pageUrl) {
        const u = new URL(pageUrl);
        const p = Number(u.searchParams.get('p') || 0);
        if (Number.isInteger(p) && p > 1) return p;
      }
    } catch {
      // ignore
    }
    try {
      const selectEl = doc.querySelector('#partial-index .pager select, #index-section .pager select');
      if (selectEl && selectEl.value) {
        const p = Number(selectEl.value);
        if (Number.isInteger(p) && p > 1) return p;
      }
    } catch {
      // ignore
    }
    return 1;
  }

  /**
   * Görev 2C: Sol sütun anlık görüntüsü (gündem, debe, başıboşlar veya 27 konu kanalı).
   * Hedef siteye sıfır ekstra istek atarak ekranda zaten açık olan sol sütun listesini okur.
   */
  function extractFeedSnapshotFromDom(doc, pageUrl) {
    const { SELECTORS, isAllowedPageUrl, parseTopicHref } = getSelectorsLib();
    if (!isAllowedPageUrl(pageUrl)) return null;

    const urlSlug = extractChannelFromUrl(pageUrl);
    const sidebarSlug = extractChannelFromSidebarHeading(doc);
    // Sol sütunun kendi başlığı varsa sol sütundaki liste kesin olarak o akışa aittir;
    // yoksa yalnızca doğrudan bir akış/kanal sayfasındaysak URL'den çıkar.
    const feedSlug = sidebarSlug || urlSlug;
    if (!feedSlug) return null;

    const sidebarRoot = doc.querySelector(SELECTORS.sidebarRoot || '#partial-index, #index-section');
    const scope = sidebarRoot || doc;
    const anchors = scope.querySelectorAll(SELECTORS.topicListLinks);
    if (!anchors || anchors.length === 0) return null;

    const isDebe = feedSlug === 'debe';
    const items = [];
    const seen = new Set();

    for (let i = 0; i < anchors.length && items.length < MAX_LOOKUP_IDS; i += 1) {
      const anchor = anchors[i];
      const href = (anchor.getAttribute('href') || '').trim();
      if (!href) continue;

      if (isDebe) {
        const entryId = extractEntryIdFromUrl(href);
        if (!entryId || seen.has(`e:${entryId}`)) continue;
        seen.add(`e:${entryId}`);
        items.push({
          rank: items.length + 1,
          itemType: 'entry',
          entryId,
          eksiTopicId: 0,
          title: extractCleanAnchorTitle(anchor),
          href
        });
      } else {
        const parsed = parseTopicHref(href);
        if (!parsed || !parsed.eksiTopicId || seen.has(`t:${parsed.eksiTopicId}`)) continue;
        seen.add(`t:${parsed.eksiTopicId}`);
        items.push({
          rank: items.length + 1,
          itemType: 'topic',
          eksiTopicId: parsed.eksiTopicId,
          entryId: 0,
          title: extractCleanAnchorTitle(anchor),
          href
        });
      }
    }

    if (items.length === 0) return null;

    return {
      url: pageUrl,
      feed: feedSlug,
      page: detectSidebarPageNumber(doc, pageUrl),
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
      const batchSig = `BATCH:${streamBatch.channel}:${streamBatch.topics
        .map(
          (t) =>
            `${t.channel}@${t.topic.eksiTopicId}[${t.entries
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
          docState.lastDetectedChannel = streamBatch.channel;
          ingestedChanged = true;
        }
      }
    } else {
      // 1B) Tekil başlık sayfasıysa ve parmak izi (kanal + entryId + metin özeti) değiştiyse gönder
      const topicPayload = extractTopicFromDom(doc, pageUrl);
      if (topicPayload) {
        const ingestSig = `${topicPayload.channel}:${topicPayload.topic.eksiTopicId}:${topicPayload.entries
          .map((e) => `${e.entryId}@${quickTextFingerprint(e.content)}`)
          .join(',')}`;

        if (ingestSig !== docState.lastIngestSignature) {
          const ingestRes = await sendBridgeMessage({
            type: 'SUZGEC_INGEST',
            payload: topicPayload
          });
          if (ingestRes?.ok) {
            docState.lastIngestSignature = ingestSig;
            docState.lastDetectedChannel = topicPayload.channel;
            ingestedChanged = true;
          }
        }
      }
    }

    // 2) Sol sütun anlık görüntüsü (canlı gündem / debe / başıboşlar / 27 kanal sol listesi) — 0 AI maliyeti
    const feedSnapshot = extractFeedSnapshotFromDom(doc, pageUrl);
    if (feedSnapshot && feedSnapshot.items.length > 0) {
      const snapSig = `${feedSnapshot.feed}:p${feedSnapshot.page}:${feedSnapshot.items
        .map((it) => (it.itemType === 'entry' ? it.entryId : it.eksiTopicId))
        .join(',')}`;
      if (snapSig !== docState.lastSnapshotSignature) {
        const snapRes = await sendBridgeMessage({
          type: 'SUZGEC_FEED_SNAPSHOT',
          payload: feedSnapshot
        });
        if (snapRes?.ok) {
          docState.lastSnapshotSignature = snapSig;
        }
      }
    }

    // 3) Sol menüdeki başlıklar için tek bir toplu oran sorgusu yap (aynı liste ise tekrarlama!)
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

        // Sol sütun AJAX ile yenilendiyse (gündem yenile / kanal değişimi) anlık görüntüyü ve açık başlığı tazele
        const currentUrl = doc.location?.href || (typeof window !== 'undefined' ? window.location.href : '');
        const sidebarSlug = extractChannelFromSidebarHeading(doc);
        if (sidebarSlug && sidebarSlug !== docState.lastDetectedChannel && currentUrl) {
          writeSessionChannel(doc, sidebarSlug);
          await runPassiveCycle(doc, currentUrl);
        } else if (currentUrl) {
          const updatedSnap = extractFeedSnapshotFromDom(doc, currentUrl);
          if (updatedSnap && updatedSnap.items.length > 0) {
            const snapSig = `${updatedSnap.feed}:p${updatedSnap.page}:${updatedSnap.items
              .map((it) => (it.itemType === 'entry' ? it.entryId : it.eksiTopicId))
              .join(',')}`;
            if (snapSig !== docState.lastSnapshotSignature) {
              const snapRes = await sendBridgeMessage({
                type: 'SUZGEC_FEED_SNAPSHOT',
                payload: updatedSnap
              });
              if (snapRes?.ok) {
                docState.lastSnapshotSignature = snapSig;
              }
            }
          }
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

  // Pasif tıklama izleyici: Kullanıcı #teknoloji / debe / başıboşlar sol sütunundan bir başlığa tıkladığında
  // (yeni sekmede veya normal gezinmede) o başlığın kaynağını yerel olarak hatırlar — sıfır ağ isteği!
  function attachSafeChannelClickTracker(doc) {
    if (!doc || typeof doc.addEventListener !== 'function') return;
    const docState = getDocState(doc);
    if (docState.clickTrackerAttached) return;
    docState.clickTrackerAttached = true;

    const { SELECTORS, parseTopicHref } = getSelectorsLib();
    const handlePointerClick = (ev) => {
      const target = ev.target;
      if (!target || typeof target.closest !== 'function') return;
      const anchor = target.closest('a[href]');
      if (!anchor) return;
      if (anchor.closest('#hidden-channels, #top-navigation, #options-dropdown')) return;

      const href = anchor.getAttribute('href') || '';
      const parsedTopic = parseTopicHref(href);
      const parsedEntryId = extractEntryIdFromUrl(href);
      if (!parsedTopic && !parsedEntryId) return;

      const currentUrl =
        doc.location?.href || (typeof window !== 'undefined' ? window.location.href : '');
      const listChannel =
        extractChannelFromUrl(currentUrl) ||
        extractChannelFromSidebarHeading(doc) ||
        extractChannelFromAnchor(doc.querySelector(SELECTORS.activeChannelNav));

      if (!listChannel) return;
      if (parsedTopic?.eksiTopicId) {
        rememberTopicChannel(doc, `t:${parsedTopic.eksiTopicId}`, listChannel);
      }
      if (parsedEntryId > 0) {
        rememberTopicChannel(doc, `e:${parsedEntryId}`, listChannel);
      }
    };

    doc.addEventListener('click', handlePointerClick, true);
    doc.addEventListener('auxclick', handlePointerClick, true);
  }

  // Tarayıcı ortamında otomatik başlatma
  if (typeof document !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
    attachSafeChannelClickTracker(document);
    runPassiveCycle(document, window.location.href);
    attachSafeSidebarObserver(document);
    attachSafeTopicNavigationObserver(document);
  }

  const exported = {
    MAX_ENTRIES_PER_INGEST,
    MAX_TOPICS_PER_BATCH,
    MAX_LOOKUP_IDS,
    MAX_OBSERVER_LOOKUPS_PER_PAGE,
    detectChannels,
    extractTopicFromDom,
    extractStreamBatchFromDom,
    extractSidebarTopicsFromDom,
    extractFeedSnapshotFromDom,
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
