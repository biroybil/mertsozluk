(function () {
  'use strict';

  const CATEGORY_LABELS = {
    bilgi: 'Bilgi',
    mizah: 'Mizah',
    ironi: 'İroni',
    yakinma: 'Yakınma'
  };

  const PROVIDER_LABELS = {
    gemini: 'Gemini AI',
    jev: 'Jev System-1',
    mock: 'Mock (Yerel)'
  };

  const state = {
    activeView: 'feed', // 'feed' | 'search' | 'reader'
    previousListView: 'feed',
    activeChannel: 'gundem',
    channels: [],
    eksiBaseUrl: 'http://localhost:4000',
    currentTopic: null,
    readerFilters: {
      categories: new Set(), // boş = Tümü
      mode: 'OR',
      minScore: 1,
      showFaded: false
    },
    lastSearchFull: null,
    runtime: null
  };

  const USER_GEMINI_KEY_STORAGE = 'mert_sozluk_user_gemini_key';

  function getUserGeminiKey() {
    try {
      return (window.localStorage && window.localStorage.getItem(USER_GEMINI_KEY_STORAGE)) || '';
    } catch {
      return '';
    }
  }

  function setUserGeminiKey(keyVal) {
    const clean = String(keyVal || '').trim();
    try {
      if (!window.localStorage) return;
      if (clean) {
        window.localStorage.setItem(USER_GEMINI_KEY_STORAGE, clean);
      } else {
        window.localStorage.removeItem(USER_GEMINI_KEY_STORAGE);
      }
    } catch {
      // ignore storage errors in private mode
    }
  }

  function buildUserKeyHeaders(extraHeaders = {}) {
    const headers = { ...extraHeaders };
    const userKey = getUserGeminiKey();
    if (userKey) {
      headers['X-User-Gemini-Key'] = userKey;
    }
    return headers;
  }

  function looksLikeEntryQuery(rawInput) {
    const s = String(rawInput || '').trim();
    return /^#\d{1,12}$/.test(s) || /\/entry\/\d{1,12}(?:[/?#]|$)/i.test(s);
  }

  let eksiPopup = null;
  let popupOpenedAt = 0;
  let dropdownTimer = null;
  let dropdownAbortCtrl = null;
  let lastDropdownQuery = '';
  let pendingEntryLookupQuery = '';

  // DOM Referansları
  const el = {
    brandHome: document.getElementById('brand-home'),
    searchWrapper: document.getElementById('search-wrapper'),
    searchForm: document.getElementById('search-form'),
    searchInput: document.getElementById('search-input'),
    searchDropdown: document.getElementById('search-dropdown'),
    openEntryLookupBtn: document.getElementById('open-entry-lookup-btn'),
    presetSwitchGroup: document.getElementById('preset-switch-group'),
    presetMockBtn: document.getElementById('preset-mock-btn'),
    presetRealBtn: document.getElementById('preset-real-btn'),
    classifierBadge: document.getElementById('classifier-badge'),
    classifierBadgeText: document.getElementById('classifier-badge-text'),
    syncChannelBtn: document.getElementById('sync-channel-btn'),
    channelList: document.getElementById('channel-list'),
    popupBanner: document.getElementById('popup-status-banner'),
    closePopupNowBtn: document.getElementById('close-popup-now-btn'),

    feedView: document.getElementById('feed-view'),
    feedTitle: document.getElementById('feed-title'),
    feedCount: document.getElementById('feed-count'),
    feedList: document.getElementById('feed-list'),

    searchView: document.getElementById('search-view'),
    searchBackBtn: document.getElementById('search-back-btn'),
    searchHeading: document.getElementById('search-heading'),
    searchSummary: document.getElementById('search-summary'),
    searchHighList: document.getElementById('search-high-list'),
    searchExternalFallback: document.getElementById('search-external-fallback'),
    searchLowSection: document.getElementById('search-low-section'),
    toggleLowDensityBtn: document.getElementById('toggle-low-density-btn'),
    searchLowList: document.getElementById('search-low-list'),

    readerView: document.getElementById('reader-view'),
    readerBackBtn: document.getElementById('reader-back-btn'),
    reclassifyTopicBtn: document.getElementById('reclassify-topic-btn'),
    openTopicEksiBtn: document.getElementById('open-topic-eksi-btn'),
    readerTopicTitle: document.getElementById('reader-topic-title'),
    readerTopicMeta: document.getElementById('reader-topic-meta'),
    categoryChips: document.getElementById('category-chips'),
    modeOrBtn: document.getElementById('mode-or-btn'),
    modeAndBtn: document.getElementById('mode-and-btn'),
    minScoreSlider: document.getElementById('min-score-slider'),
    minScoreValue: document.getElementById('min-score-value'),
    showFadedCheckbox: document.getElementById('show-faded-checkbox'),
    readerStatsBar: document.getElementById('reader-stats-bar'),
    readerEntriesList: document.getElementById('reader-entries-list'),

    entryLookupModal: document.getElementById('entry-lookup-modal'),
    closeEntryLookupBtn: document.getElementById('close-entry-lookup-btn'),
    entryLookupForm: document.getElementById('entry-lookup-form'),
    entryLookupInput: document.getElementById('entry-lookup-input'),
    entryLookupSubmitBtn: document.getElementById('entry-lookup-submit-btn'),
    entryLookupSamples: document.getElementById('entry-lookup-samples'),
    entryLookupResult: document.getElementById('entry-lookup-result'),

    runtimeModal: document.getElementById('runtime-modal'),
    runtimeModalSub: document.getElementById('runtime-modal-sub'),
    closeRuntimeModalBtn: document.getElementById('close-runtime-modal-btn'),
    byokGeminiKey: document.getElementById('byok-gemini-key'),
    byokStatusPill: document.getElementById('byok-status-pill'),
    byokTestBtn: document.getElementById('byok-test-btn'),
    byokSaveBtn: document.getElementById('byok-save-btn'),
    byokClearBtn: document.getElementById('byok-clear-btn'),
    serverRuntimeSection: document.getElementById('server-runtime-section'),
    serverRuntimeFooter: document.getElementById('server-runtime-footer'),
    rtClassifierSelect: document.getElementById('rt-classifier-select'),
    rtGeminiModel: document.getElementById('rt-gemini-model'),
    rtGeminiKey: document.getElementById('rt-gemini-key'),
    rtKeyStatus: document.getElementById('rt-key-status'),
    rtEksiSource: document.getElementById('rt-eksi-source'),
    rtRealEksiUrl: document.getElementById('rt-real-eksi-url'),
    rtFeedback: document.getElementById('rt-feedback'),
    rtTestGeminiBtn: document.getElementById('rt-test-gemini-btn'),
    rtSaveBtn: document.getElementById('rt-save-btn')
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pct(ratio) {
    return Math.round(Number(ratio || 0) * 100);
  }

  function formatRatioSummary(topic) {
    const parts = [
      { key: 'bilgi', label: 'Bilgi', val: pct(topic.infoRatio) },
      { key: 'mizah', label: 'Mizah', val: pct(topic.humorRatio) },
      { key: 'ironi', label: 'İroni', val: pct(topic.ironyRatio) },
      { key: 'yakinma', label: 'Yakınma', val: pct(topic.complaintRatio) }
    ].filter((p) => p.val > 0);

    if (parts.length === 0) return 'Bilgi %0';
    return parts.map((p) => `${p.label} %${p.val}`).join(' | ');
  }

  function renderStackedBar(probsOrRatios) {
    const b = pct(probsOrRatios.bilgi ?? probsOrRatios.infoRatio);
    const m = pct(probsOrRatios.mizah ?? probsOrRatios.humorRatio);
    const i = pct(probsOrRatios.ironi ?? probsOrRatios.ironyRatio);
    const y = Math.max(0, 100 - (b + m + i));

    return `
      <div class="ratio-bar" aria-hidden="true">
        <span class="ratio-seg-bilgi" style="width:${b}%"></span>
        <span class="ratio-seg-mizah" style="width:${m}%"></span>
        <span class="ratio-seg-ironi" style="width:${i}%"></span>
        <span class="ratio-seg-yakinma" style="width:${y}%"></span>
      </div>
    `;
  }

  // ==================== SENKRON WINDOW.OPEN ("eksiPencere") & FOCUS OTOMATİK KAPATMA ====================
  function updatePopupBanner() {
    const isOpen = Boolean(eksiPopup && !eksiPopup.closed);
    el.popupBanner.classList.toggle('hidden', !isOpen);
  }

  function openEksiPopup(targetUrl) {
    if (!targetUrl) return null;
    const width = 960;
    const height = 720;
    const availW = (window.screen && window.screen.availWidth) || window.innerWidth || 1440;
    const availH = (window.screen && window.screen.availHeight) || window.innerHeight || 900;
    const left = Math.max(0, Math.round((availW - width) / 2));
    const top = Math.max(0, Math.round((availH - height) / 2));
    const features = `width=${width},height=${height},left=${left},top=${top},popup=yes`;

    popupOpenedAt = Date.now();
    eksiPopup = window.open(targetUrl, 'eksiPencere', features);
    updatePopupBanner();
    return eksiPopup;
  }

  function closeEksiPopup() {
    if (eksiPopup && !eksiPopup.closed) {
      eksiPopup.close();
    }
    eksiPopup = null;
    updatePopupBanner();
  }

  function isMockSourceActive() {
    const base = String(state.eksiBaseUrl || '').toLowerCase();
    return !base || base.includes('localhost:4000') || base.includes('127.0.0.1:4000');
  }

  function buildRealChannelUrl(channelSlug) {
    const base = String(state.eksiBaseUrl || 'https://eksisozluk.com').replace(/\/+$/, '');
    if (!channelSlug || channelSlug === 'gundem') {
      return `${base}/basliklar/gundem`;
    }
    return `${base}/basliklar/kanal/${encodeURIComponent(channelSlug)}`;
  }

  function buildEksiSearchUrl(rawQuery) {
    const base = String(state.eksiBaseUrl || 'https://eksisozluk.com').replace(/\/+$/, '');
    return `${base}/?q=${encodeURIComponent(String(rawQuery || '').trim())}`;
  }

  function openEksiSearchAndAwaitFeed(rawQuery) {
    const cleanQ = String(rawQuery || '').trim();
    if (!cleanQ) return;
    hideDropdown();
    el.searchInput.value = cleanQ;
    openEksiPopup(buildEksiSearchUrl(cleanQ));
    runFullSearch(cleanQ);
  }

  window.addEventListener('focus', () => {
    if (Date.now() - popupOpenedAt < 80) return;
    const hadOpenPopup = Boolean(eksiPopup && !eksiPopup.closed);
    closeEksiPopup();
    if (hadOpenPopup) {
      // Eklentinin pasif besleme isteği arka planda tamamlandığında listeyi otomatik tazele
      setTimeout(() => {
        refreshCurrentViewData();
      }, 450);
    }
  });

  el.closePopupNowBtn.addEventListener('click', () => {
    closeEksiPopup();
  });

  // ==================== GÖRÜNÜM GEÇİŞLERİ ====================
  function setView(viewName) {
    state.activeView = viewName;
    el.feedView.classList.toggle('hidden', viewName !== 'feed');
    el.searchView.classList.toggle('hidden', viewName !== 'search');
    el.readerView.classList.toggle('hidden', viewName !== 'reader');
  }

  function hideDropdown() {
    el.searchDropdown.classList.add('hidden');
    el.searchDropdown.innerHTML = '';
  }

  function syncByokBadgeUI() {
    const hasUserKey = Boolean(getUserGeminiKey());
    if (el.byokStatusPill) {
      el.byokStatusPill.textContent = hasUserKey ? 'Kendi Anahtarın Aktif' : "Sunucu API'si Aktif";
      el.byokStatusPill.classList.toggle('active', hasUserKey);
    }
  }

  // ==================== DURUM, MOD ANAHTARI VE KANALLAR ====================
  function applyStatusToHeader(data) {
    state.eksiBaseUrl = data.eksiBaseUrl || state.eksiBaseUrl;
    const hasUserKey = Boolean(getUserGeminiKey());
    const activeProv = hasUserKey ? 'gemini' : data.classifier?.activeProvider || 'mock';
    const label = PROVIDER_LABELS[activeProv] || activeProv.toUpperCase();
    el.classifierBadge.setAttribute('data-provider', activeProv);
    el.classifierBadgeText.textContent = hasUserKey
      ? 'Karar Motoru: Gemini (BYOK)'
      : `Karar Motoru: ${label}`;

    if (el.presetSwitchGroup) {
      el.presetSwitchGroup.classList.toggle('hidden', Boolean(data.isProduction));
    }

    const preset = data.preset || (activeProv === 'mock' ? 'mock' : 'real');
    if (el.presetMockBtn && el.presetRealBtn) {
      el.presetMockBtn.classList.toggle('active', preset === 'mock');
      el.presetRealBtn.classList.toggle('active', preset === 'real');
      el.presetRealBtn.classList.toggle('hybrid-active', preset === 'hybrid');
      el.presetRealBtn.textContent = preset === 'hybrid' ? 'Hibrit' : 'Gerçek';
    }

    if (el.syncChannelBtn) {
      el.syncChannelBtn.textContent = isMockSourceActive()
        ? 'Kanalı Yenile'
        : "Ekşi'de Kanalı Aç & Besle ↗";
    }
    syncByokBadgeUI();
  }

  async function loadStatusAndChannels() {
    const res = await fetch('/api/status');
    if (!res.ok) throw new Error(`Durum alınamadı (${res.status})`);
    const data = await res.json();

    state.channels = data.channels || [];
    state.runtime = data;
    applyStatusToHeader(data);

    renderChannels();
  }

  function renderChannels() {
    el.channelList.innerHTML = '';
    state.channels.forEach((ch) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `channel-btn${ch.slug === state.activeChannel ? ' active' : ''}`;
      btn.dataset.channel = ch.slug;
      btn.textContent = `#${ch.name}`;
      btn.addEventListener('click', () => {
        selectChannel(ch.slug);
      });
      el.channelList.appendChild(btn);
    });
  }

  async function selectChannel(channelSlug) {
    state.activeChannel = channelSlug;
    state.previousListView = 'feed';
    renderChannels();
    hideDropdown();
    setView('feed');
    await loadChannelTopics(channelSlug);
  }

  // ==================== YÜKSEK YOĞUNLUKLU BAŞLIK KARTI ÜRETİCİ ====================
  function createHighDensityTopicCard(topic) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'topic-card';
    btn.dataset.eksiTopicId = String(topic.eksiTopicId);
    btn.dataset.highDensity = 'true';

    btn.innerHTML = `
      <div class="topic-card-top">
        <span class="topic-channel-tag">#${escapeHtml(topic.channel)}</span>
        <span>${topic.entryCount} entry</span>
      </div>
      <h2 class="topic-card-title">${escapeHtml(topic.title)}</h2>
      <div>
        <div class="ratio-summary-text">${escapeHtml(formatRatioSummary(topic))}</div>
        ${renderStackedBar(topic)}
      </div>
    `;

    // Yüksek yoğunluklu başlık -> Site içi temiz okuyucuyu açar
    btn.addEventListener('click', () => {
      state.previousListView = state.activeView === 'search' ? 'search' : 'feed';
      openReader(topic.eksiTopicId);
    });

    return btn;
  }

  async function loadChannelTopics(channelSlug) {
    const chObj = state.channels.find((c) => c.slug === channelSlug) || { name: channelSlug };
    el.feedTitle.textContent = `#${chObj.name.toLowerCase()}`;

    const res = await fetch(`/api/topics?channel=${encodeURIComponent(channelSlug)}&minInfoRatio=0.5`);
    if (!res.ok) throw new Error(`Başlıklar alınamadı (${res.status})`);
    const data = await res.json();

    const topics = data.topics || [];
    el.feedCount.textContent = `${topics.length} başlık`;
    el.feedList.innerHTML = '';

    if (topics.length === 0) {
      if (isMockSourceActive()) {
        el.feedList.innerHTML = `
          <div class="empty-state">
            Bu kanalda henüz geliştirici yoğunluğu %50 ve üzeri başlık bulunmuyor.
            Üstteki <strong>Kanalı Yenile</strong> düğmesiyle kaynak veriyi çekebilirsiniz.
          </div>
        `;
      } else {
        el.feedList.innerHTML = `
          <div class="empty-state">
            <p style="margin-top:0;margin-bottom:10px;">
              <strong>Gerçek Ekşi Modu aktif:</strong> Sahte (mock) veriler gizlendi. Cloudflare bot koruması ve sıfır arka plan kazıma kuralı gereği sunucu doğrudan <code>eksisozluk.com</code>'u taramaz; veriler tarayıcınızdaki <strong>Mert Sözlük Eklentisi</strong> üzerinden pasif olarak beslenir.
            </p>
            <button type="button" id="empty-open-eksi-channel-btn" class="btn-secondary">
              #${escapeHtml(chObj.name.toLowerCase())} Kanalını Ekşi'de Aç &amp; Otomatik Besle ↗
            </button>
          </div>
        `;
        const openChBtn = document.getElementById('empty-open-eksi-channel-btn');
        if (openChBtn) {
          openChBtn.addEventListener('click', () => {
            openEksiPopup(buildRealChannelUrl(channelSlug));
          });
        }
      }
      return;
    }

    topics.forEach((t) => {
      el.feedList.appendChild(createHighDensityTopicCard(t));
    });
  }

  // ==================== AKILLI ARAMA (ANLIK DROPDOWN + ENTER TAM EKRAN + AŞAĞI OK) ====================
  function createDropdownRow(topic, isHigh) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'dropdown-item';
    item.dataset.eksiTopicId = String(topic.eksiTopicId);
    item.dataset.density = isHigh ? 'high' : 'low';

    const metaText = isHigh
      ? `Bilgi %${pct(topic.infoRatio)}`
      : `Bilgi %${pct(topic.infoRatio)} ↗`;

    item.innerHTML = `
      <span class="dropdown-item-title">${escapeHtml(topic.title)}</span>
      <span class="dropdown-item-meta ${isHigh ? 'high' : 'low'}">${escapeHtml(metaText)}</span>
    `;

    item.addEventListener('click', (ev) => {
      ev.preventDefault();
      hideDropdown();
      if (isHigh) {
        state.previousListView = state.activeView === 'search' ? 'search' : 'feed';
        openReader(topic.eksiTopicId);
      } else {
        // Düşük yoğunluklu başlık: ASLA okuyucu açılmaz, doğrudan senkron window.open ("eksiPencere") açılır!
        openEksiPopup(topic.eksiUrl);
      }
    });

    return item;
  }

  async function runDropdownSearch(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q) {
      lastDropdownQuery = '';
      hideDropdown();
      return;
    }

    if (q === lastDropdownQuery && !el.searchDropdown.classList.contains('hidden')) {
      return;
    }
    lastDropdownQuery = q;

    if (dropdownAbortCtrl) {
      dropdownAbortCtrl.abort();
    }
    dropdownAbortCtrl = new AbortController();

    let res;
    try {
      res = await fetch(`/api/search?q=${encodeURIComponent(q)}&mode=dropdown`, {
        signal: dropdownAbortCtrl.signal
      });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      throw err;
    }
    if (!res.ok) return;
    const data = await res.json();

    el.searchDropdown.innerHTML = '';
    const hasAny = data.highDensity.length > 0 || data.lowDensity.length > 0;

    if (!hasAny) {
      const empty = document.createElement('div');
      empty.className = 'dropdown-notice';
      empty.textContent = `"${q}" Mert Sözlük havuzunda henüz bulunmuyor.`;
      el.searchDropdown.appendChild(empty);
      el.searchDropdown.appendChild(createDropdownExternalSearchBtn(q));
      el.searchDropdown.classList.remove('hidden');
      return;
    }

    if (data.emptyHighNotice) {
      const notice = document.createElement('div');
      notice.className = 'dropdown-notice';
      notice.textContent = data.emptyHighNotice;
      el.searchDropdown.appendChild(notice);
    }

    data.highDensity.forEach((t) => {
      el.searchDropdown.appendChild(createDropdownRow(t, true));
    });

    if (data.dividerLabel && data.lowDensity.length > 0) {
      const div = document.createElement('div');
      div.className = 'dropdown-divider';
      div.textContent = data.dividerLabel;
      el.searchDropdown.appendChild(div);
    }

    data.lowDensity.forEach((t) => {
      el.searchDropdown.appendChild(createDropdownRow(t, false));
    });

    // Durum B: <2 yüksek bilgi yoğunluklu sonuç varsa Ekşi Sözlük'te doğrudan arayıp besleme kısayolu sun
    if (data.highDensity.length < 2) {
      el.searchDropdown.appendChild(createDropdownExternalSearchBtn(q));
    }

    el.searchDropdown.classList.remove('hidden');
  }

  function createDropdownExternalSearchBtn(queryText) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dropdown-eksi-search-btn';
    btn.dataset.externalQuery = queryText;
    btn.innerHTML = `
      <span>Ekşi Sözlük'te <strong>"${escapeHtml(queryText)}"</strong> Ara &amp; Mert Sözlük'e Besle</span>
      <span>↗</span>
    `;
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      openEksiSearchAndAwaitFeed(queryText);
    });
    return btn;
  }

  async function runFullSearch(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q) return;

    hideDropdown();
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&mode=full`);
    if (!res.ok) return;
    const data = await res.json();
    state.lastSearchFull = data;

    setView('search');
    el.searchHeading.textContent = `"${data.query}" arama sonuçları`;
    el.searchHighList.innerHTML = '';
    el.searchLowList.innerHTML = '';

    if (data.highDensity.length >= 3) {
      el.searchSummary.textContent = `${data.highDensity.length} yüksek geliştirici yoğunluklu başlık bulundu (diğer türler gizlendi).`;
    } else if (data.highDensity.length > 0) {
      el.searchSummary.textContent = `${data.highDensity.length} yüksek geliştirici yoğunluklu başlık listelendi.`;
    } else {
      el.searchSummary.textContent = 'Yüksek geliştirici yoğunluklu başlık bulunamadı.';
    }

    data.highDensity.forEach((t) => {
      el.searchHighList.appendChild(createHighDensityTopicCard(t));
    });

    // Durum B: <2 yüksek yoğunluklu sonuç varsa Ekşi Sözlük'te doğrudan arayıp otomatik besleme kutusu göster
    if (el.searchExternalFallback) {
      if (data.highDensity.length < 2) {
        const totalLocal = data.highDensity.length + data.lowDensity.length;
        const helperCopy =
          totalLocal === 0
            ? `"${escapeHtml(data.query)}" henüz Mert Sözlük havuzuna girmemiş (daha önce ziyaret edilmemiş). Aşağıdaki düğmeyle başlığı Ekşi Sözlük'te açtığınız anda eklenti yorumları okuyup Mert Sözlük'e besler.`
            : `Aradığınız başlık henüz ziyaret edilmediyse doğrudan Ekşi Sözlük'te açıp Mert Sözlük'e otomatik besleyebilirsiniz.`;

        el.searchExternalFallback.innerHTML = `
          <div class="external-search-copy">${helperCopy}</div>
          <button type="button" class="btn btn-eksi external-search-cta">
            Ekşi Sözlük'te "${escapeHtml(data.query)}" Başlığını Aç &amp; Otomatik Besle ↗
          </button>
        `;
        const ctaBtn = el.searchExternalFallback.querySelector('.external-search-cta');
        if (ctaBtn) {
          ctaBtn.addEventListener('click', () => {
            openEksiPopup(buildEksiSearchUrl(data.query));
          });
        }
        el.searchExternalFallback.classList.remove('hidden');
      } else {
        el.searchExternalFallback.classList.add('hidden');
        el.searchExternalFallback.innerHTML = '';
      }
    }

    // Aşağı Ok Kuralı: >=3 yüksek sonuçta gizli; 0-2 yüksek sonuçta varsayılan olarak kapalı!
    if (data.showLowDensityToggle && data.lowDensity.length > 0) {
      el.searchLowSection.classList.remove('hidden');
      el.searchLowList.classList.add('hidden');
      el.toggleLowDensityBtn.setAttribute('aria-expanded', 'false');
      el.toggleLowDensityBtn.dataset.baseCount = String(data.lowDensity.length);
      el.toggleLowDensityBtn.textContent = data.toggleLabel;

      data.lowDensity.forEach((t) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'low-topic-item';
        row.dataset.eksiTopicId = String(t.eksiTopicId);
        row.dataset.density = 'low';
        row.innerHTML = `
          <div>
            <div class="low-topic-title">${escapeHtml(t.title)}</div>
            <div class="low-topic-sub">${escapeHtml(formatRatioSummary(t))} · ${t.entryCount} entry</div>
          </div>
          <span class="external-pill">Ekşi'de Aç ↗</span>
        `;
        // Düşük yoğunluklu başlık tıklaması: Okuyucu ASLA açılmaz, doğrudan senkron window.open!
        row.addEventListener('click', () => {
          openEksiPopup(t.eksiUrl);
        });
        el.searchLowList.appendChild(row);
      });
    } else {
      el.searchLowSection.classList.add('hidden');
      el.searchLowList.classList.add('hidden');
      el.toggleLowDensityBtn.setAttribute('aria-expanded', 'false');
      el.toggleLowDensityBtn.textContent = '';
    }
  }

  el.toggleLowDensityBtn.addEventListener('click', () => {
    const isHidden = el.searchLowList.classList.contains('hidden');
    const count = el.toggleLowDensityBtn.dataset.baseCount || '0';
    if (isHidden) {
      el.searchLowList.classList.remove('hidden');
      el.toggleLowDensityBtn.setAttribute('aria-expanded', 'true');
      el.toggleLowDensityBtn.textContent = `Diğer türlerden ${count} başlığı gizle ⌃`;
    } else {
      el.searchLowList.classList.add('hidden');
      el.toggleLowDensityBtn.setAttribute('aria-expanded', 'false');
      el.toggleLowDensityBtn.textContent = `Diğer türlerden ${count} başlığı göster ⌄`;
    }
  });

  el.searchInput.addEventListener('input', () => {
    clearTimeout(dropdownTimer);
    if (window.__SUZGEC_NO_DEBOUNCE) {
      runDropdownSearch(el.searchInput.value);
      return;
    }
    dropdownTimer = setTimeout(() => {
      runDropdownSearch(el.searchInput.value);
    }, 150);
  });

  el.searchForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    clearTimeout(dropdownTimer);
    const val = el.searchInput.value.trim();
    if (looksLikeEntryQuery(val)) {
      hideDropdown();
      openEntryLookupModal(val);
      return;
    }
    runFullSearch(val);
  });

  document.addEventListener('click', (ev) => {
    if (!el.searchWrapper.contains(ev.target)) {
      hideDropdown();
    }
  });

  // ==================== SİTE İÇİ TEMİZ OKUYUCU & ÇOKLU FİLTRELER ====================
  function syncFilterControlsUI() {
    const chips = el.categoryChips.querySelectorAll('.cat-chip');
    const selected = state.readerFilters.categories;
    chips.forEach((chip) => {
      const cat = chip.dataset.category;
      if (cat === 'ALL') {
        chip.classList.toggle('active', selected.size === 0);
      } else {
        chip.classList.toggle('active', selected.has(cat));
      }
    });

    el.modeOrBtn.classList.toggle('active', state.readerFilters.mode === 'OR');
    el.modeAndBtn.classList.toggle('active', state.readerFilters.mode === 'AND');
    el.minScoreSlider.value = String(state.readerFilters.minScore);
    el.minScoreValue.textContent = String(state.readerFilters.minScore);
    el.showFadedCheckbox.checked = state.readerFilters.showFaded;
  }

  async function openReader(eksiTopicId) {
    state.readerFilters.categories.clear();
    state.readerFilters.mode = 'OR';
    state.readerFilters.minScore = 1;
    state.readerFilters.showFaded = false;
    syncFilterControlsUI();
    setView('reader');
    await refreshReaderEntries(eksiTopicId);
  }

  async function refreshReaderEntries(topicIdOverride) {
    const targetId = topicIdOverride || state.currentTopic?.eksiTopicId;
    if (!targetId) return;

    const cats = Array.from(state.readerFilters.categories).join(',');
    const params = new URLSearchParams({
      categories: cats,
      mode: state.readerFilters.mode,
      minScore: String(state.readerFilters.minScore),
      includeFiltered: state.readerFilters.showFaded ? '1' : '0'
    });

    const res = await fetch(`/api/topics/${encodeURIComponent(targetId)}/entries?${params.toString()}`);
    if (!res.ok) return;
    const data = await res.json();

    state.currentTopic = data.topic;
    el.readerTopicTitle.textContent = data.topic.title;
    el.readerTopicMeta.innerHTML = `
      <span><strong>#${escapeHtml(data.topic.channel)}</strong></span>
      <span>·</span>
      <span>${escapeHtml(formatRatioSummary(data.topic))}</span>
      <span>·</span>
      <span>Toplam ${data.totalCount} entry</span>
    `;

    el.openTopicEksiBtn.dataset.eksiUrl = data.topic.eksiUrl;
    el.readerStatsBar.textContent = `${data.totalCount} yorumdan ${data.matchedCount} tanesi aktif filtrelere uyuyor.`;

    el.readerEntriesList.innerHTML = '';
    if (data.entries.length === 0) {
      el.readerEntriesList.innerHTML = `
        <div class="empty-state">
          Seçili filtrelere uyan yorum bulunamadı. Filtreyi gevşetebilir veya "Elenenleri soluk göster" seçeneğini açabilirsiniz.
        </div>
      `;
      return;
    }

    data.entries.forEach((entry) => {
      const article = document.createElement('article');
      article.className = `entry-card${entry.isFilteredOut ? ' is-faded' : ''}`;
      article.dataset.entryId = String(entry.entryId);

      const p = entry.probabilities;
      const catLabel = CATEGORY_LABELS[entry.category] || entry.category;
      const entryUrl = entry.eksiEntryUrl || entry.permalink;
      const revCount = Number(entry.revisionCount || 0);

      const revisionBadgeHtml =
        revCount > 0
          ? `<button type="button" class="rev-badge-btn" data-entry-id="${entry.entryId}" aria-expanded="false">
               Düzenlenmiş (${revCount} eski sürüm) ⌄
             </button>`
          : entry.isEdited
            ? '<span class="rev-static-pill" title="Mert Sözlük yakalamadan önce Ekşi Sözlük üzerinde düzeltilmiş">Düzeltilmiş (~)</span>'
            : '';

      article.innerHTML = `
        <div class="entry-head">
          <div class="entry-head-left">
            <span class="cat-badge ${escapeHtml(entry.category)}">${escapeHtml(catLabel)}</span>
            ${entry.isFilteredOut ? '<span class="score-pill">Filtre dışı</span>' : ''}
            ${revisionBadgeHtml}
          </div>
          <span class="score-pill">Katkı Puanı: ${entry.score}/10</span>
        </div>
        <div class="entry-content">${escapeHtml(entry.content)}</div>
        <div class="entry-revisions-panel hidden" data-loaded="0"></div>
        <div class="entry-probs">
          ${renderStackedBar(p)}
          <div class="entry-probs-legend">
            <span>Bilgi %${pct(p.bilgi)}</span>
            <span>Mizah %${pct(p.mizah)}</span>
            <span>İroni %${pct(p.ironi)}</span>
            <span>Yakınma %${pct(p.yakinma)}</span>
          </div>
        </div>
        <footer class="entry-footer">
          <div class="entry-author-meta">
            <span class="entry-author-name">@${escapeHtml(entry.author)}</span>
            <span>${escapeHtml(entry.date)}</span>
            <a href="${escapeHtml(entryUrl)}" class="entry-permalink">${escapeHtml(entryUrl)}</a>
          </div>
          <button type="button" class="btn-entry-action" data-entry-url="${escapeHtml(entryUrl)}">
            Yoruma Git / İşlem Yap ↗
          </button>
        </footer>
      `;

      const revBtn = article.querySelector('.rev-badge-btn');
      const revPanel = article.querySelector('.entry-revisions-panel');
      if (revBtn && revPanel) {
        revBtn.addEventListener('click', async () => {
          const isHidden = revPanel.classList.contains('hidden');
          if (!isHidden) {
            revPanel.classList.add('hidden');
            revBtn.setAttribute('aria-expanded', 'false');
            revBtn.textContent = `Düzenlenmiş (${revCount} eski sürüm) ⌄`;
            return;
          }

          revPanel.classList.remove('hidden');
          revBtn.setAttribute('aria-expanded', 'true');
          revBtn.textContent = `Eski sürümleri gizle (${revCount}) ⌃`;

          if (revPanel.dataset.loaded === '1') return;
          revPanel.innerHTML = '<div class="rev-loading">Eski sürümler yükleniyor...</div>';

          try {
            const revRes = await fetch(`/api/entries/${encodeURIComponent(entry.entryId)}/revisions`);
            const revData = await revRes.json();
            if (!revRes.ok || !revData.ok) {
              revPanel.innerHTML = '<div class="rev-loading">Geçmiş sürümler alınamadı.</div>';
              return;
            }
            const itemsHtml = (revData.revisions || [])
              .map((rev) => {
                const prevCatLabel = CATEGORY_LABELS[rev.previousCategory] || rev.previousCategory;
                const modeNote = rev.reclassified
                  ? '<span class="rev-tag rev-tag-ai">AI Yeniden Puanladı (>=%15 fark)</span>'
                  : '<span class="rev-tag rev-tag-zero">Küçük Düzeltme (0 AI Token)</span>';
                return `
                  <div class="rev-item">
                    <div class="rev-item-head">
                      <strong>Eski Sürüm #${rev.revisionNo}</strong>
                      <span>Değişim: %${pct(rev.changeRatio)}</span>
                      ${modeNote}
                    </div>
                    <div class="rev-decision-diff">
                      Önceki Karar: <strong>${escapeHtml(prevCatLabel)} (${rev.previousScore}/10)</strong>
                      &rarr; Güncel Karar: <strong>${escapeHtml(catLabel)} (${entry.score}/10)</strong>
                      ${rev.previousEntryDate ? ` · <span>${escapeHtml(rev.previousEntryDate)}</span>` : ''}
                    </div>
                    <div class="rev-old-content">${escapeHtml(rev.previousContent)}</div>
                  </div>
                `;
              })
              .join('');

            revPanel.innerHTML = `<div class="rev-list">${itemsHtml}</div>`;
            revPanel.dataset.loaded = '1';
          } catch {
            revPanel.innerHTML = '<div class="rev-loading">Bağlantı hatası oluştu.</div>';
          }
        });
      }

      const permalinkEl = article.querySelector('.entry-permalink');
      permalinkEl.addEventListener('click', (ev) => {
        ev.preventDefault();
        openEksiPopup(entryUrl);
      });

      const actionBtn = article.querySelector('.btn-entry-action');
      actionBtn.addEventListener('click', () => {
        openEksiPopup(entryUrl);
      });

      el.readerEntriesList.appendChild(article);
    });
  }

  // Okuyucu üst butonları ve filtre olayları
  el.openTopicEksiBtn.addEventListener('click', () => {
    const url = el.openTopicEksiBtn.dataset.eksiUrl || state.currentTopic?.eksiUrl;
    openEksiPopup(url);
  });

  el.readerBackBtn.addEventListener('click', () => {
    setView(state.previousListView || 'feed');
  });

  el.searchBackBtn.addEventListener('click', () => {
    el.searchInput.value = '';
    setView('feed');
  });

  el.brandHome.addEventListener('click', () => {
    el.searchInput.value = '';
    hideDropdown();
    selectChannel('gundem');
  });

  el.syncChannelBtn.addEventListener('click', async () => {
    if (!isMockSourceActive()) {
      // Gerçek Ekşi modunda senkron window.open ("eksiPencere") ile gerçek kanalı açar;
      // eklenti sayfadaki başlıkları pasif olarak Süzgeç AI'a besler ve sekme dönüşünde liste tazelenir.
      openEksiPopup(buildRealChannelUrl(state.activeChannel));
      await loadChannelTopics(state.activeChannel);
      return;
    }

    el.syncChannelBtn.disabled = true;
    const prevText = el.syncChannelBtn.textContent;
    el.syncChannelBtn.textContent = 'Yenileniyor...';
    try {
      await fetch(`/api/sync/${encodeURIComponent(state.activeChannel)}`, { method: 'POST' });
      await loadChannelTopics(state.activeChannel);
    } finally {
      el.syncChannelBtn.disabled = false;
      el.syncChannelBtn.textContent = prevText;
    }
  });

  el.categoryChips.addEventListener('click', (ev) => {
    const chip = ev.target.closest('.cat-chip');
    if (!chip) return;
    const cat = chip.dataset.category;
    if (cat === 'ALL') {
      state.readerFilters.categories.clear();
    } else {
      if (state.readerFilters.categories.has(cat)) {
        state.readerFilters.categories.delete(cat);
      } else {
        state.readerFilters.categories.add(cat);
      }
    }
    syncFilterControlsUI();
    refreshReaderEntries();
  });

  el.modeOrBtn.addEventListener('click', () => {
    state.readerFilters.mode = 'OR';
    syncFilterControlsUI();
    refreshReaderEntries();
  });

  el.modeAndBtn.addEventListener('click', () => {
    state.readerFilters.mode = 'AND';
    syncFilterControlsUI();
    refreshReaderEntries();
  });

  el.minScoreSlider.addEventListener('input', () => {
    state.readerFilters.minScore = Number(el.minScoreSlider.value);
    el.minScoreValue.textContent = String(state.readerFilters.minScore);
    refreshReaderEntries();
  });

  el.showFadedCheckbox.addEventListener('change', () => {
    state.readerFilters.showFaded = el.showFadedCheckbox.checked;
    refreshReaderEntries();
  });

  // ==================== ENTRY NO / LİNK İLE SYSTEM-1 KARAR SORGULAMA ====================
  function renderEntrySamples(samples) {
    if (!el.entryLookupSamples) return;
    if (!Array.isArray(samples) || samples.length === 0) {
      el.entryLookupSamples.classList.add('hidden');
      el.entryLookupSamples.innerHTML = '';
      return;
    }
    el.entryLookupSamples.innerHTML = '<span>Arşivden hızlı dene:</span>';
    samples.forEach((item) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'sample-entry-chip';
      chip.textContent = `#${item.entryId} (${CATEGORY_LABELS[item.category] || item.category} ${item.score}/10)`;
      chip.title = item.topicTitle || '';
      chip.addEventListener('click', () => {
        el.entryLookupInput.value = `#${item.entryId}`;
        runEntryLookup(`#${item.entryId}`);
      });
      el.entryLookupSamples.appendChild(chip);
    });
    el.entryLookupSamples.classList.remove('hidden');
  }

  async function loadEntrySamples() {
    try {
      const res = await fetch('/api/entries/samples?limit=4');
      if (!res.ok) return;
      const data = await res.json();
      renderEntrySamples(data.samples || []);
    } catch {
      // ignore
    }
  }

  async function runEntryLookup(rawQuery) {
    if (!el.entryLookupResult) return;
    const query = String(rawQuery || el.entryLookupInput?.value || '').trim();
    if (!query) return;

    el.entryLookupResult.classList.remove('hidden');
    el.entryLookupResult.innerHTML = '<div class="rev-loading">System-1 karar kaydı sorgulanıyor...</div>';

    try {
      const res = await fetch(`/api/entries/lookup?q=${encodeURIComponent(query)}`, {
        headers: buildUserKeyHeaders()
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        el.entryLookupResult.innerHTML = `<div class="rt-feedback err">${escapeHtml(data.error || 'Sorgulama başarısız oldu.')}</div>`;
        return;
      }

      if (data.found && data.entry) {
        pendingEntryLookupQuery = '';
        const entry = data.entry;
        const topic = data.topic;
        const p = entry.probabilities;
        const catLabel = CATEGORY_LABELS[entry.category] || entry.category;
        const sourceBadge =
          data.source === 'cache'
            ? `Önbellek (${data.latencyMs} ms)`
            : `Canlı System-1 (${data.latencyMs} ms)`;
        const passesFilter = entry.category === 'bilgi' || (topic && topic.isHighDensity);

        el.entryLookupResult.innerHTML = `
          <div class="lookup-card">
            <div class="lookup-meta-row">
              <div class="entry-head-left">
                <span class="cat-badge ${escapeHtml(entry.category)}">${escapeHtml(catLabel)}</span>
                <span class="score-pill">Katkı Puanı: ${entry.score}/10</span>
                <span class="score-pill">${escapeHtml(sourceBadge)}</span>
              </div>
              <span class="score-pill">${passesFilter ? 'Geliştirici / Okuyucuda Gösterilir' : 'Goygoy / Süzülür'}</span>
            </div>
            ${
              topic
                ? `<button type="button" id="lookup-open-topic-btn" class="lookup-topic-link">${escapeHtml(topic.title)} (Bilgi %${pct(topic.infoRatio)}) →</button>`
                : ''
            }
            <div class="entry-content">${escapeHtml(entry.content)}</div>
            <div class="entry-probs" style="margin-top:10px;">
              ${renderStackedBar(p)}
              <div class="entry-probs-legend">
                <span>Bilgi %${pct(p.bilgi)}</span>
                <span>Mizah %${pct(p.mizah)}</span>
                <span>İroni %${pct(p.ironi)}</span>
                <span>Yakınma %${pct(p.yakinma)}</span>
              </div>
            </div>
            <div class="entry-author-meta" style="margin-top:10px;">
              <span class="entry-author-name">@${escapeHtml(entry.author)}</span>
              <span>#${entry.entryId}</span>
              <span>${escapeHtml(entry.date)}</span>
              <span>Motor: ${escapeHtml(PROVIDER_LABELS[entry.provider] || entry.provider)}</span>
            </div>
          </div>
        `;

        const openTopicBtn = document.getElementById('lookup-open-topic-btn');
        if (openTopicBtn && topic) {
          openTopicBtn.addEventListener('click', () => {
            closeEntryLookupModal();
            if (topic.isHighDensity) {
              openReader(topic.eksiTopicId);
            } else {
              openEksiPopup(topic.eksiUrl);
            }
          });
        }
        return;
      }

      // Arşivde yok -> Cloudflare engeli / eklenti köprüsü
      pendingEntryLookupQuery = `#${data.entryId}`;
      if (Array.isArray(data.sampleEntries) && data.sampleEntries.length > 0) {
        renderEntrySamples(data.sampleEntries);
      }

      el.entryLookupResult.innerHTML = `
        <div class="lookup-bridge-box">
          <p>${escapeHtml(data.message)}</p>
          <button type="button" id="lookup-open-eksi-bridge-btn" class="btn btn-eksi">
            #${data.entryId} Entry'sini Ekşi'de Aç &amp; Mert Sözlük'e Besle ↗
          </button>
        </div>
      `;

      const bridgeBtn = document.getElementById('lookup-open-eksi-bridge-btn');
      if (bridgeBtn) {
        bridgeBtn.addEventListener('click', () => {
          openEksiPopup(data.eksiEntryUrl);
        });
      }
    } catch (err) {
      el.entryLookupResult.innerHTML = `<div class="rt-feedback err">Bağlantı hatası: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function openEntryLookupModal(prefillQuery = '') {
    if (!el.entryLookupModal) return;
    el.entryLookupModal.classList.remove('hidden');
    await loadEntrySamples();
    if (prefillQuery) {
      el.entryLookupInput.value = prefillQuery;
      await runEntryLookup(prefillQuery);
    } else {
      el.entryLookupInput.focus();
    }
  }

  function closeEntryLookupModal() {
    pendingEntryLookupQuery = '';
    if (el.entryLookupModal) {
      el.entryLookupModal.classList.add('hidden');
    }
  }

  if (el.openEntryLookupBtn) {
    el.openEntryLookupBtn.addEventListener('click', () => openEntryLookupModal());
  }
  if (el.closeEntryLookupBtn) {
    el.closeEntryLookupBtn.addEventListener('click', closeEntryLookupModal);
  }
  if (el.entryLookupModal) {
    el.entryLookupModal.addEventListener('click', (ev) => {
      if (ev.target === el.entryLookupModal) closeEntryLookupModal();
    });
  }
  if (el.entryLookupForm) {
    el.entryLookupForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      runEntryLookup(el.entryLookupInput.value);
    });
  }

  // ==================== CANLI GERÇEK <-> MOCK GEÇİŞİ & BYOK GEMINI AYARLARI ====================
  function showRtFeedback(message, isError = false) {
    if (!el.rtFeedback) return;
    el.rtFeedback.textContent = message;
    el.rtFeedback.className = `rt-feedback ${isError ? 'err' : 'ok'}`;
    el.rtFeedback.classList.remove('hidden');
  }

  async function openRuntimeModal(prefillMessage = '') {
    if (!el.runtimeModal) return;
    el.rtFeedback.classList.add('hidden');
    if (el.byokGeminiKey) {
      el.byokGeminiKey.value = getUserGeminiKey();
    }
    syncByokBadgeUI();

    const res = await fetch('/api/runtime-config');
    if (res.ok) {
      const rt = await res.json();
      state.runtime = rt;
      const isProd = Boolean(rt.isProduction);
      if (el.serverRuntimeSection) {
        el.serverRuntimeSection.classList.toggle('hidden', isProd);
      }
      if (el.serverRuntimeFooter) {
        el.serverRuntimeFooter.classList.toggle('hidden', isProd);
      }
      if (el.runtimeModalSub) {
        el.runtimeModalSub.textContent = isProd
          ? 'Canlı üretim ortamındasınız. Sunucu ayarları kilitlidir; isterseniz kendi Gemini API anahtarınızı (BYOK) güvenle ekleyebilirsiniz.'
          : 'Kendi API anahtarınızı tarayıcınızda kullanabilir veya yerel geliştirme/test ayarlarını anında değiştirebilirsiniz.';
      }

      el.rtClassifierSelect.value =
        rt.classifier?.activeProvider === 'gemini' ? 'gemini' : 'mock';
      if (rt.classifier?.model) {
        el.rtGeminiModel.value = rt.classifier.model;
      }
      el.rtGeminiKey.value = '';
      el.rtKeyStatus.textContent = rt.classifier?.hasGeminiKey
        ? `Kayıtlı sunucu anahtarı mevcut (${rt.classifier.maskedGeminiKey}). Değiştirmek istemiyorsanız boş bırakın.`
        : 'Henüz sunucu GEMINI_API_KEY tanımlanmadı.';
      el.rtEksiSource.value = rt.eksiSource || 'mock';
      el.rtRealEksiUrl.value = rt.realEksiBaseUrl || 'https://eksisozluk.com';
    }
    if (prefillMessage) {
      showRtFeedback(prefillMessage, false);
    }
    el.runtimeModal.classList.remove('hidden');
  }

  function closeRuntimeModal() {
    if (el.runtimeModal) {
      el.runtimeModal.classList.add('hidden');
    }
  }

  async function refreshCurrentViewData() {
    if (
      pendingEntryLookupQuery &&
      el.entryLookupModal &&
      !el.entryLookupModal.classList.contains('hidden')
    ) {
      await runEntryLookup(pendingEntryLookupQuery);
    }
    if (state.activeView === 'reader' && state.currentTopic?.eksiTopicId) {
      await refreshReaderEntries(state.currentTopic.eksiTopicId);
    } else if (state.activeView === 'search' && el.searchInput.value.trim()) {
      await runFullSearch(el.searchInput.value);
    } else {
      await loadChannelTopics(state.activeChannel);
    }
  }

  async function switchPresetQuick(targetPreset) {
    if (state.runtime?.isProduction) return;
    const rtRes = await fetch('/api/runtime-config');
    const currentRt = rtRes.ok ? await rtRes.json() : null;
    if (currentRt?.isProduction) return;

    if (targetPreset === 'real' && !currentRt?.classifier?.hasGeminiKey) {
      await openRuntimeModal(
        'Gerçek Gemini System-1 moduna geçmek için aşağıya Google AI Studio API anahtarınızı yapıştırıp kaydedin.'
      );
      el.rtClassifierSelect.value = 'gemini';
      el.rtEksiSource.value = 'real';
      el.rtGeminiKey.focus();
      return;
    }

    const res = await fetch('/api/runtime-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: targetPreset })
    });
    if (!res.ok) return;
    const updated = await res.json();
    state.runtime = updated;
    applyStatusToHeader(updated);
    await refreshCurrentViewData();
  }

  if (el.byokSaveBtn) {
    el.byokSaveBtn.addEventListener('click', () => {
      const val = (el.byokGeminiKey?.value || '').trim();
      if (!val || val.length < 10) {
        showRtFeedback('Lütfen geçerli bir Google AI Studio (Gemini) API anahtarı girin.', true);
        return;
      }
      setUserGeminiKey(val);
      if (state.runtime) applyStatusToHeader(state.runtime);
      syncByokBadgeUI();
      showRtFeedback(
        'Kendi Gemini API anahtarınız yalnızca bu tarayıcıya kaydedildi. Artık isteklerinizde kendi kotanız kullanılacak.',
        false
      );
    });
  }

  if (el.byokClearBtn) {
    el.byokClearBtn.addEventListener('click', () => {
      setUserGeminiKey('');
      if (el.byokGeminiKey) el.byokGeminiKey.value = '';
      if (state.runtime) applyStatusToHeader(state.runtime);
      syncByokBadgeUI();
      showRtFeedback("Kişisel anahtar temizlendi. Varsayılan sunucu API'sine dönüldü.", false);
    });
  }

  if (el.byokTestBtn) {
    el.byokTestBtn.addEventListener('click', async () => {
      const keyVal = (el.byokGeminiKey?.value || '').trim();
      if (!keyVal) {
        showRtFeedback('Test için önce kendi Gemini API anahtarınızı girin.', true);
        return;
      }
      el.byokTestBtn.disabled = true;
      const oldLabel = el.byokTestBtn.textContent;
      el.byokTestBtn.textContent = 'Test Ediliyor...';
      try {
        const res = await fetch('/api/runtime-config/test-gemini', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-User-Gemini-Key': keyVal
          },
          body: JSON.stringify({
            geminiModel: el.rtGeminiModel?.value || 'gemini-3.5-flash-lite'
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showRtFeedback(data.error || 'Anahtar testi başarısız oldu.', true);
          return;
        }
        const d = data.sampleDecision;
        showRtFeedback(
          `Anahtarınız çalışıyor (${data.modelUsed}, ${data.latencyMs} ms) — Örnek karar: ${d.category.toUpperCase()} (${d.score}/10, Bilgi %${pct(d.probabilities.bilgi)})`,
          false
        );
      } catch (err) {
        showRtFeedback(`Bağlantı hatası: ${err.message}`, true);
      } finally {
        el.byokTestBtn.disabled = false;
        el.byokTestBtn.textContent = oldLabel;
      }
    });
  }

  if (el.presetMockBtn) {
    el.presetMockBtn.addEventListener('click', () => switchPresetQuick('mock'));
  }
  if (el.presetRealBtn) {
    el.presetRealBtn.addEventListener('click', () => switchPresetQuick('real'));
  }
  if (el.classifierBadge) {
    el.classifierBadge.addEventListener('click', () => openRuntimeModal());
  }
  if (el.closeRuntimeModalBtn) {
    el.closeRuntimeModalBtn.addEventListener('click', closeRuntimeModal);
  }
  if (el.runtimeModal) {
    el.runtimeModal.addEventListener('click', (ev) => {
      if (ev.target === el.runtimeModal) closeRuntimeModal();
    });
  }

  if (el.rtTestGeminiBtn) {
    el.rtTestGeminiBtn.addEventListener('click', async () => {
      el.rtTestGeminiBtn.disabled = true;
      const oldText = el.rtTestGeminiBtn.textContent;
      el.rtTestGeminiBtn.textContent = 'Test Ediliyor...';
      try {
        const keyVal = el.rtGeminiKey.value.trim();
        const res = await fetch('/api/runtime-config/test-gemini', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            geminiApiKey: keyVal || undefined,
            geminiModel: el.rtGeminiModel.value
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showRtFeedback(data.error || 'Gemini bağlantı testi başarısız oldu.', true);
          return;
        }
        const d = data.sampleDecision;
        showRtFeedback(
          `Başarılı (${data.modelUsed}, ${data.latencyMs} ms) — Örnek çıktı: ${d.category.toUpperCase()} (${d.score}/10, Bilgi %${pct(d.probabilities.bilgi)})`,
          false
        );
      } catch (err) {
        showRtFeedback(`Bağlantı hatası: ${err.message}`, true);
      } finally {
        el.rtTestGeminiBtn.disabled = false;
        el.rtTestGeminiBtn.textContent = oldText;
      }
    });
  }

  if (el.rtSaveBtn) {
    el.rtSaveBtn.addEventListener('click', async () => {
      const typedKey = el.rtGeminiKey.value.trim();
      const payload = {
        classifierProvider: el.rtClassifierSelect.value,
        geminiModel: el.rtGeminiModel.value,
        geminiApiKey: typedKey ? typedKey : '***KEEP***',
        eksiSource: el.rtEksiSource.value,
        realEksiBaseUrl: el.rtRealEksiUrl.value.trim()
      };

      const res = await fetch('/api/runtime-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const updated = await res.json();
      if (!res.ok || !updated.ok) {
        showRtFeedback(updated.error || 'Ayarlar kaydedilemedi.', true);
        return;
      }

      if (payload.classifierProvider === 'gemini' && !updated.classifier?.hasGeminiKey) {
        showRtFeedback(
          'Gemini seçildi ancak anahtar girilmediği için geçici olarak yerel Mock motoru aktif kaldı.',
          true
        );
        applyStatusToHeader(updated);
        return;
      }

      state.runtime = updated;
      applyStatusToHeader(updated);
      closeRuntimeModal();
      await refreshCurrentViewData();
    });
  }

  if (el.reclassifyTopicBtn) {
    el.reclassifyTopicBtn.addEventListener('click', async () => {
      const targetId = state.currentTopic?.eksiTopicId;
      if (!targetId) return;
      el.reclassifyTopicBtn.disabled = true;
      const prevLabel = el.reclassifyTopicBtn.textContent;
      el.reclassifyTopicBtn.textContent = 'Analiz Ediliyor...';
      try {
        const res = await fetch(`/api/topics/${encodeURIComponent(targetId)}/reclassify`, {
          method: 'POST',
          headers: buildUserKeyHeaders()
        });
        if (res.ok) {
          await refreshReaderEntries(targetId);
        }
      } finally {
        el.reclassifyTopicBtn.disabled = false;
        el.reclassifyTopicBtn.textContent = prevLabel;
      }
    });
  }

  // Test ve hata ayıklama kancası
  const readyPromise = (async function init() {
    await loadStatusAndChannels();
    await loadChannelTopics('gundem');
  })();

  window.__suzgecApp = {
    ready: readyPromise,
    getState: () => state,
    getPopup: () => eksiPopup,
    openEksiPopup,
    closeEksiPopup,
    runDropdownSearch,
    runFullSearch,
    openReader,
    openEntryLookupModal,
    runEntryLookup,
    switchPresetQuick
  };
})();
