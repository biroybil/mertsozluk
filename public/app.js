(function () {
  'use strict';

  const CATEGORY_LABELS = {
    bilgi: 'Bilgi',
    mizah: 'Mizah',
    ironi: 'İroni',
    yakinma: 'Yakınma'
  };

  const PROVIDER_LABELS = {
    gemini: 'Google Gemini',
    jev: 'Jev AI (System-1)',
    openai: 'OpenAI',
    claude: 'Anthropic Claude',
    groq: 'Groq',
    mock: 'Mock (Yerel)'
  };

  function getProviderDisplayName(providerId) {
    const clean = String(providerId || 'mock').toLowerCase().trim();
    return PROVIDER_LABELS[clean] || clean.toUpperCase();
  }

  const state = {
    activeView: 'feed', // 'feed' | 'search' | 'reader'
    previousListView: 'feed',
    activeChannel: 'gundem',
    channels: [],
    specialFeeds: [],
    extraChannels: [],
    allChannels: [],
    eksiBaseUrl: 'http://localhost:4000',
    currentTopic: null,
    readerFilters: {
      categories: new Set(), // boş = Tümü
      mode: 'OR',
      minScore: 1,
      showFaded: false
    },
    lastSearchFull: null,
    debeIncludeAll: false,
    runtime: null,
    extEngine: null
  };

  // Eski sürümden kalma web tarafı BYOK anahtarı varsa temizle (artık yalnızca Chrome eklentisinde tutulur)
  try {
    if (window.localStorage) {
      window.localStorage.removeItem('mert_sozluk_user_gemini_key');
    }
  } catch {
    // ignore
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
    installExtBtn: document.getElementById('install-ext-btn'),
    installExtModal: document.getElementById('install-ext-modal'),
    closeInstallExtBtn: document.getElementById('close-install-ext-btn'),
    closeInstallExtFootBtn: document.getElementById('close-install-ext-foot-btn'),
    copyChromeExtUrlBtn: document.getElementById('copy-chrome-ext-url-btn'),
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
    classifierGearIcon: document.getElementById('classifier-gear-icon'),
    syncChannelBtn: document.getElementById('sync-channel-btn'),
    yogunChannelBtn: document.getElementById('yogun-channel-btn'),
    channelList: document.getElementById('channel-list'),
    specialFeedsList: document.getElementById('special-feeds-list'),
    allChannelsToggleBtn: document.getElementById('all-channels-toggle-btn'),
    allChannelsPopover: document.getElementById('all-channels-popover'),
    closeAllChannelsBtn: document.getElementById('close-all-channels-btn'),
    allChannelsGrid: document.getElementById('all-channels-grid'),
    popupBanner: document.getElementById('popup-status-banner'),
    closePopupNowBtn: document.getElementById('close-popup-now-btn'),

    feedView: document.getElementById('feed-view'),
    feedTitle: document.getElementById('feed-title'),
    feedSubtitle: document.getElementById('feed-subtitle'),
    feedCount: document.getElementById('feed-count'),
    feedSnapshotBar: document.getElementById('feed-snapshot-bar'),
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
    connectorFilterGroup: document.getElementById('connector-filter-group'),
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
    extByokInfoBox: document.getElementById('ext-byok-info-box'),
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
    return !base || base.includes('localhost') || base.includes('127.0.0.1');
  }

  function buildRealChannelUrl(channelSlug) {
    const base = String(state.eksiBaseUrl || 'https://eksisozluk.com').replace(/\/+$/, '');
    if (!channelSlug || channelSlug === 'gundem' || channelSlug === 'yogun') {
      return `${base}/basliklar/gundem`;
    }
    const found = (state.allChannels || []).find((c) => c.slug === channelSlug);
    if (found && found.eksiPath) {
      return `${base}${encodeURI(found.eksiPath)}`;
    }
    if (channelSlug === 'debe') return `${base}/debe`;
    if (channelSlug === 'basiboslar') return `${base}/basliklar/basiboslar`;
    return `${base}/basliklar/kanal/${encodeURIComponent(channelSlug)}`;
  }

  function closeAllChannelsPopover() {
    if (el.allChannelsPopover) {
      el.allChannelsPopover.classList.add('hidden');
    }
    if (el.allChannelsToggleBtn) {
      el.allChannelsToggleBtn.setAttribute('aria-expanded', 'false');
    }
  }

  function toggleAllChannelsPopover() {
    if (!el.allChannelsPopover || !el.allChannelsToggleBtn) return;
    const isHidden = el.allChannelsPopover.classList.contains('hidden');
    el.allChannelsPopover.classList.toggle('hidden', !isHidden);
    el.allChannelsToggleBtn.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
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

  // ==================== DURUM, MOD ANAHTARI VE KANALLAR ====================
  function renderEngineBadge() {
    const serverProv = state.runtime?.classifier?.activeProvider || 'mock';
    const ext = state.extEngine;
    if (ext && ext.hasByokKey && ext.provider) {
      const extLabel = ext.providerLabel || getProviderDisplayName(ext.provider);
      el.classifierBadge.setAttribute('data-provider', ext.provider);
      el.classifierBadgeText.textContent = `Karar Motoru: ${extLabel} (Kendi API)`;
      el.classifierBadge.title = `Eklentideki kişisel API anahtarınız aktif (${extLabel}${ext.model ? ` · ${ext.model}` : ''})`;
      return;
    }

    const label = getProviderDisplayName(serverProv);
    el.classifierBadge.setAttribute('data-provider', serverProv);
    el.classifierBadgeText.textContent = `Karar Motoru: ${label}`;
    el.classifierBadge.title = `Sunucu Karar Motoru: ${label}`;
  }

  let installExtCheckTimer = null;

  function updateInstallExtButtonVisibility(allowReveal = false) {
    if (!el.installExtBtn) return;
    if (state.extEngine?.extensionInstalled) {
      if (installExtCheckTimer) {
        clearTimeout(installExtCheckTimer);
        installExtCheckTimer = null;
      }
      el.installExtBtn.classList.add('hidden');
      return;
    }
    if (allowReveal) {
      el.installExtBtn.classList.remove('hidden');
    }
  }

  function openInstallExtModal() {
    if (!el.installExtModal) return;
    el.installExtModal.classList.remove('hidden');
  }

  function closeInstallExtModal() {
    if (!el.installExtModal) return;
    el.installExtModal.classList.add('hidden');
  }

  function applyExtensionEnginePayload(payload) {
    if (!payload || payload.type !== 'MERT_SOZLUK_EXT_ENGINE') return;
    state.extEngine = {
      extensionInstalled: Boolean(payload.extensionInstalled),
      enabled: payload.enabled !== false,
      hasByokKey: Boolean(payload.hasByokKey),
      provider: String(payload.provider || '').toLowerCase().trim(),
      providerLabel: String(payload.providerLabel || '').trim(),
      model: String(payload.model || '').trim()
    };
    renderEngineBadge();
    updateInstallExtButtonVisibility(false);
  }

  function initExtensionEngineBridge() {
    try {
      const raw = document.documentElement?.dataset?.mertSozlukExtEngine;
      if (raw) {
        applyExtensionEnginePayload(JSON.parse(raw));
      }
    } catch {
      // ignore
    }

    window.addEventListener('message', (event) => {
      if (event.source !== window) return;
      if (event.data && event.data.type === 'MERT_SOZLUK_EXT_ENGINE') {
        applyExtensionEnginePayload(event.data);
      }
    });

    try {
      if (window.location?.origin && window.location.origin !== 'null') {
        window.postMessage({ type: 'MERT_SOZLUK_REQ_EXT_ENGINE' }, window.location.origin);
      }
    } catch {
      // ignore
    }

    // Eklenti 350ms içinde sinyal göndermezse kurulu değil demektir -> "Eklentiyi Kur" kutusunu göster
    if (!state.extEngine?.extensionInstalled) {
      installExtCheckTimer = setTimeout(() => {
        updateInstallExtButtonVisibility(true);
      }, 350);
    }
  }

  function applyStatusToHeader(data) {
    state.eksiBaseUrl = data.eksiBaseUrl || state.eksiBaseUrl;
    const isProd = Boolean(data.isProduction);
    const activeProv = data.classifier?.activeProvider || 'mock';
    renderEngineBadge();

    if (el.classifierGearIcon) {
      el.classifierGearIcon.classList.toggle('hidden', isProd);
    }
    if (el.presetSwitchGroup) {
      el.presetSwitchGroup.classList.toggle('hidden', isProd);
    }
    if (el.reclassifyTopicBtn) {
      el.reclassifyTopicBtn.classList.toggle('hidden', isProd);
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
  }

  async function loadStatusAndChannels() {
    const res = await fetch('/api/status');
    if (!res.ok) throw new Error(`Durum alınamadı (${res.status})`);
    const data = await res.json();

    state.channels = data.channels || [];
    state.specialFeeds = data.specialFeeds || [];
    state.extraChannels = data.extraChannels || [];
    state.allChannels = data.allChannels || state.channels;
    state.runtime = data;
    applyStatusToHeader(data);

    // Sayfa ilk açıldığında her zaman #gündem varsayılan olarak seçili gelir
    state.activeChannel = 'gundem';
    renderChannels();
  }

  function renderChannels() {
    if (el.yogunChannelBtn) {
      el.yogunChannelBtn.classList.toggle('active', state.activeChannel === 'yogun');
    }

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

    if (el.specialFeedsList) {
      el.specialFeedsList.querySelectorAll('.special-feed-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.channel === state.activeChannel);
      });
    }

    const allTopicChannels = (state.allChannels || []).filter((c) => c.group === 'channel');
    if (el.allChannelsGrid) {
      el.allChannelsGrid.innerHTML = '';
      allTopicChannels.forEach((ch) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `extra-channel-chip${ch.slug === state.activeChannel ? ' active' : ''}`;
        chip.dataset.channel = ch.slug;
        chip.textContent = `#${ch.name}`;
        chip.addEventListener('click', () => {
          closeAllChannelsPopover();
          selectChannel(ch.slug);
        });
        el.allChannelsGrid.appendChild(chip);
      });
    }

    if (el.allChannelsToggleBtn) {
      const activeExtra = (state.extraChannels || []).find((c) => c.slug === state.activeChannel);
      const activeSpecial = (state.specialFeeds || []).find((c) => c.slug === state.activeChannel);
      const activeInsidePopover = activeExtra || activeSpecial;
      el.allChannelsToggleBtn.classList.toggle('active', Boolean(activeInsidePopover));
      const totalCount = allTopicChannels.length;
      if (activeSpecial) {
        el.allChannelsToggleBtn.textContent = `${activeSpecial.name} ▾`;
      } else if (activeExtra) {
        el.allChannelsToggleBtn.textContent = `#${activeExtra.name} ▾`;
      } else {
        el.allChannelsToggleBtn.textContent =
          totalCount > 0 ? `Tüm Kanallar (${totalCount}) ▾` : 'Tüm Kanallar ▾';
      }
    }
  }

  async function selectChannel(channelSlug) {
    state.activeChannel = channelSlug;
    state.previousListView = 'feed';
    closeAllChannelsPopover();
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

    const rankTag = topic.feedRank ? `<span class="debe-rank-pill">#${topic.feedRank}</span> ` : '';
    btn.innerHTML = `
      <div class="topic-card-top">
        <span>${rankTag}<span class="topic-channel-tag">#${escapeHtml(topic.channel)}</span></span>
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

  function formatClockTime(isoOrDate) {
    if (!isoOrDate) return '';
    try {
      const d = new Date(isoOrDate);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function renderFeedSnapshotBar(channelSlug, snapshot) {
    if (!el.feedSnapshotBar) return;

    if (channelSlug === 'debe') {
      const snap = snapshot || {};
      const timeStr = formatClockTime(snap.capturedAt);
      const summaryText = snap.hasSnapshot
        ? `Canlı Ekşi DEBE${timeStr ? ` (${timeStr})` : ''}: <strong>${snap.totalInFeed}</strong> entry'den <strong>${snap.analyzedInFeed}</strong> tanesi incelendi · <strong>${snap.highInfoInFeed}</strong> yüksek bilgi puanlı.`
        : `Henüz canlı Ekşi DEBE listesi alınmadı (arşivde ${snap.analyzedInFeed || 0} DEBE entry'si var).`;

      el.feedSnapshotBar.innerHTML = `
        <div class="snapshot-bar-info">
          <span class="snapshot-live-dot" aria-hidden="true"></span>
          <span>${summaryText}</span>
        </div>
        <label class="snapshot-toggle-label">
          <input id="debe-include-all-checkbox" type="checkbox" ${state.debeIncludeAll ? 'checked' : ''} />
          Tüm incelenen DEBE entry'lerini göster
        </label>
      `;
      el.feedSnapshotBar.classList.remove('hidden');

      const toggleCb = document.getElementById('debe-include-all-checkbox');
      if (toggleCb) {
        toggleCb.addEventListener('change', () => {
          state.debeIncludeAll = toggleCb.checked;
          loadDebeEntries();
        });
      }
      return;
    }

    if ((channelSlug === 'gundem' || channelSlug === 'basiboslar') && snapshot?.hasSnapshot) {
      const feedLabel = channelSlug === 'gundem' ? 'Gündem' : 'Başıboşlar';
      const timeStr = formatClockTime(snapshot.capturedAt);
      el.feedSnapshotBar.innerHTML = `
        <div class="snapshot-bar-info">
          <span class="snapshot-live-dot" aria-hidden="true"></span>
          <span>
            Canlı Ekşi ${feedLabel}${timeStr ? ` (${timeStr})` : ''}:
            <strong>${snapshot.totalInFeed}</strong> başlıktan <strong>${snapshot.analyzedInFeed}</strong> tanesi incelendi ·
            <strong>${snapshot.highDensityInFeed}</strong> yüksek yoğunluklu başlık Ekşi sırasıyla listeleniyor.
          </span>
        </div>
      `;
      el.feedSnapshotBar.classList.remove('hidden');
      return;
    }

    el.feedSnapshotBar.classList.add('hidden');
    el.feedSnapshotBar.innerHTML = '';
  }

  function createDebeEntryCard(entry) {
    const article = document.createElement('article');
    article.className = 'entry-card';
    article.dataset.entryId = String(entry.entryId);
    article.dataset.debeRank = String(entry.rank || '');

    const p = entry.probabilities || { bilgi: 0, mizah: 0, ironi: 0, yakinma: 0 };
    const catLabel = CATEGORY_LABELS[entry.category] || entry.category;
    const entryUrl = entry.eksiEntryUrl || entry.permalink;

    article.innerHTML = `
      <div class="entry-head">
        <div class="entry-head-left">
          <span class="debe-rank-pill">DEBE #${entry.rank}</span>
          <span class="cat-badge ${escapeHtml(entry.category)}">${escapeHtml(catLabel)}</span>
          ${entry.topicChannel && entry.topicChannel !== 'debe' ? `<span class="topic-channel-tag">#${escapeHtml(entry.topicChannel)}</span>` : ''}
        </div>
        <span class="score-pill">Katkı Puanı: ${entry.score}/10</span>
      </div>
      <button type="button" class="debe-topic-btn">${escapeHtml(entry.topicTitle || `Entry #${entry.entryId}`)}</button>
      <div class="entry-content">${escapeHtml(entry.content)}</div>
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
          <span>#${entry.entryId}</span>
          <span>${escapeHtml(entry.date)}</span>
          ${entry.provider ? `<span class="entry-engine-tag">${escapeHtml(getProviderDisplayName(entry.provider))}</span>` : ''}
        </div>
        <button type="button" class="btn-entry-action" data-entry-url="${escapeHtml(entryUrl)}">
          Ekşi'de Entry'ye Git ↗
        </button>
      </footer>
    `;

    const topicBtn = article.querySelector('.debe-topic-btn');
    if (topicBtn) {
      topicBtn.addEventListener('click', () => {
        if (entry.topicIsHighDensity && entry.eksiTopicId) {
          state.previousListView = 'feed';
          openReader(entry.eksiTopicId);
        } else {
          openEksiPopup(entry.topicEksiUrl || entryUrl);
        }
      });
    }

    const actionBtn = article.querySelector('.btn-entry-action');
    if (actionBtn) {
      actionBtn.addEventListener('click', () => {
        openEksiPopup(entryUrl);
      });
    }

    return article;
  }

  async function loadDebeEntries() {
    el.feedTitle.textContent = '#debe';
    if (el.feedSubtitle) {
      el.feedSubtitle.innerHTML =
        "Dünün en beğenilen entry'leri (DEBE) içindeki <strong>bilgi yoğunluklu entry'ler</strong> Ekşi DEBE sırasıyla listelenir. Başlıklar yerine doğrudan DEBE entry'leri gösterilir.";
    }

    const res = await fetch(`/api/debe?includeAll=${state.debeIncludeAll ? '1' : '0'}`);
    if (!res.ok) throw new Error(`DEBE alınamadı (${res.status})`);
    const data = await res.json();

    const entries = data.entries || [];
    const pendingItems = data.pendingItems || [];
    renderFeedSnapshotBar('debe', data.snapshot);

    el.feedCount.textContent = `${entries.length} entry`;
    el.feedList.className = 'debe-entry-list';
    el.feedList.innerHTML = '';

    if (entries.length === 0) {
      const hasSnap = Boolean(data.snapshot?.hasSnapshot);
      const emptyBox = document.createElement('div');
      emptyBox.className = 'empty-state';
      emptyBox.innerHTML = `
        <p style="margin-top:0;margin-bottom:10px;">
          ${
            hasSnap
              ? `<strong>Canlı DEBE listesi alındı (${data.snapshot.totalInFeed} entry):</strong> Henüz bu listeden yüksek bilgi puanlı DEBE entry'si incelenmemiş. Aşağıdan herhangi bir DEBE entry'sine tıklayıp Ekşi'de açtığında eklenti anında süzüp buraya ekler.`
              : `<strong>Gerçek Ekşi DEBE akışı:</strong> Henüz günün DEBE listesi yakalanmadı. Ekşi DEBE sayfasını açtığında eklenti 50 entry'lik güncel listeyi anında tanır; açtığın entry'ler burada süzülerek görünür.`
          }
        </p>
        <button type="button" id="empty-open-eksi-debe-btn" class="btn-secondary">
          DEBE Sayfasını Ekşi'de Aç &amp; Otomatik Besle ↗
        </button>
      `;
      el.feedList.appendChild(emptyBox);
      const btn = emptyBox.querySelector('#empty-open-eksi-debe-btn');
      if (btn) {
        btn.addEventListener('click', () => openEksiPopup(buildRealChannelUrl('debe')));
      }
    } else {
      entries.forEach((entry) => {
        el.feedList.appendChild(createDebeEntryCard(entry));
      });
    }

    if (pendingItems.length > 0) {
      const pendingBox = document.createElement('div');
      pendingBox.className = 'debe-pending-box';
      pendingBox.innerHTML = `
        <p class="debe-pending-title">
          Henüz incelenmemiş DEBE entry'leri (${pendingItems.length} gösteriliyor — tıklayınca Ekşi'de açılır ve eklenti anında süzer):
        </p>
        <div class="debe-pending-list"></div>
      `;
      const listEl = pendingBox.querySelector('.debe-pending-list');
      pendingItems.forEach((item) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'debe-pending-chip';
        chip.textContent = `#${item.rank} · ${item.title} ↗`;
        chip.addEventListener('click', () => openEksiPopup(item.eksiEntryUrl));
        listEl.appendChild(chip);
      });
      el.feedList.appendChild(pendingBox);
    }
  }

  async function loadChannelTopics(channelSlug) {
    if (channelSlug === 'debe') {
      await loadDebeEntries();
      return;
    }

    const isYogun = channelSlug === 'yogun' || channelSlug === 'all';
    const chObj = isYogun
      ? { slug: 'yogun', name: 'yoğun' }
      : (state.allChannels || state.channels).find((c) => c.slug === channelSlug) || {
          name: channelSlug
        };
    el.feedTitle.textContent = `#${chObj.name.toLowerCase()}`;

    if (el.feedSubtitle) {
      if (isYogun) {
        el.feedSubtitle.innerHTML =
          "Tüm kanallardaki geliştirici / bilgilendirici yoğunluğu <strong>%50 ve üzeri</strong> olan başlıklar bir arada listelenir. Yeni entry eklenmez; yalnızca Ekşi Sözlük entry'leri süzülür.";
      } else if (channelSlug === 'gundem') {
        el.feedSubtitle.innerHTML =
          "Ekşi Sözlük'ün canlı gündem akışındaki bilgi yoğunluğu <strong>%50 ve üzeri</strong> başlıklar Ekşi sırasıyla listelenir; gündemden düşen başlıklar otomatik olarak buradan kalkar ve <strong>#yoğun</strong> arşivinde kalır.";
      } else if (channelSlug === 'basiboslar') {
        el.feedSubtitle.innerHTML =
          "Ekşi Sözlük'ün canlı başıboşlar akışındaki geliştirici / bilgilendirici yoğunluğu <strong>%50 ve üzeri</strong> olan başlıklar listelenir.";
      } else {
        el.feedSubtitle.innerHTML =
          "Bu kanalda geliştirici / bilgilendirici yoğunluğu <strong>%50 ve üzeri</strong> olan başlıklar listelenir (hem Ekşi kanal verisi hem AI konu sınıflandırması ile).";
      }
    }

    const res = await fetch(`/api/topics?channel=${encodeURIComponent(channelSlug)}&minInfoRatio=0.5`);
    if (!res.ok) throw new Error(`Başlıklar alınamadı (${res.status})`);
    const data = await res.json();

    renderFeedSnapshotBar(channelSlug, data.snapshot);

    const topics = data.topics || [];
    el.feedCount.textContent = `${topics.length} başlık`;
    el.feedList.className = 'topic-grid';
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
        const emptyLabel = isYogun
          ? 'Ekşi Gündemi'
          : channelSlug === 'basiboslar'
            ? 'Başıboşlar Sayfasını'
            : `#${escapeHtml(chObj.name.toLowerCase())} Kanalını`;
        const snapHint = data.snapshot?.hasSnapshot
          ? `Canlı listedeki <strong>${data.snapshot.totalInFeed}</strong> başlıktan <strong>${data.snapshot.analyzedInFeed}</strong> tanesi incelendi; henüz %50+ bilgi yoğunluklu başlık yok.`
          : `Bu görünümde henüz %50+ bilgi yoğunluklu başlık birikmemiş.`;
        el.feedList.innerHTML = `
          <div class="empty-state">
            <p style="margin-top:0;margin-bottom:10px;">
              <strong>Gerçek Ekşi Modu aktif:</strong> ${snapHint} Sıfır arka plan kazıma kuralı gereği sunucu doğrudan <code>eksisozluk.com</code>'u taramaz; veriler tarayıcınızdaki <strong>Mert Sözlük Eklentisi</strong> üzerinden siz gezinirken pasif olarak beslenir.
            </p>
            <button type="button" id="empty-open-eksi-channel-btn" class="btn-secondary">
              ${emptyLabel} Ekşi'de Aç &amp; Otomatik Besle ↗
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
    if (
      el.allChannelsPopover &&
      !el.allChannelsPopover.classList.contains('hidden') &&
      !el.allChannelsPopover.contains(ev.target) &&
      !(el.allChannelsToggleBtn && el.allChannelsToggleBtn.contains(ev.target))
    ) {
      closeAllChannelsPopover();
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

    const connectorEnabled = selected.size >= 2;
    if (el.connectorFilterGroup) {
      el.connectorFilterGroup.classList.toggle('is-inactive', !connectorEnabled);
      el.connectorFilterGroup.title = connectorEnabled
        ? 'Birden fazla kategori seçildiğinde birleştirme kuralını belirler'
        : '2 veya daha fazla kategori seçtiğinizde aktif olur';
    }
    el.modeOrBtn.disabled = !connectorEnabled;
    el.modeAndBtn.disabled = !connectorEnabled;
    el.modeOrBtn.title = connectorEnabled
      ? 'Seçilen kategorilerden herhangi biri baskın olan yorumları gösterir'
      : '2 veya daha fazla kategori seçtiğinizde aktif olur';
    el.modeAndBtn.title = connectorEnabled
      ? 'Seçilen tüm tonları aynı yorum içinde barındıran melez yorumları gösterir (her biri en az %15)'
      : '2 veya daha fazla kategori seçtiğinizde aktif olur';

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
    const isAndActive = state.readerFilters.categories.size >= 2 && state.readerFilters.mode === 'AND';
    el.readerStatsBar.textContent = isAndActive
      ? `${data.totalCount} yorumdan ${data.matchedCount} tanesi aktif filtrelere uyuyor · VE modu (her seçili ton ≥ %15).`
      : `${data.totalCount} yorumdan ${data.matchedCount} tanesi aktif filtrelere uyuyor.`;

    el.readerEntriesList.innerHTML = '';
    if (data.entries.length === 0) {
      if (isAndActive) {
        el.readerEntriesList.innerHTML = `
          <div class="empty-state">
            <div><strong>VE</strong> bağlacı, seçtiğiniz tüm tonları aynı yorum içinde (her biri en az %15) birlikte arar. Bu başlıkta bu melez tonda yorum bulunamadı.</div>
            <div class="empty-state-action">
              <button type="button" id="empty-switch-or-btn" class="btn btn-outline btn-sm">VEYA moduna geç</button>
            </div>
          </div>
        `;
        const switchBtn = document.getElementById('empty-switch-or-btn');
        if (switchBtn) {
          switchBtn.addEventListener('click', () => {
            state.readerFilters.mode = 'OR';
            syncFilterControlsUI();
            refreshReaderEntries();
          });
        }
      } else {
        el.readerEntriesList.innerHTML = `
          <div class="empty-state">
            Seçili filtrelere uyan yorum bulunamadı. Filtreyi gevşetebilir veya "Elenenleri soluk göster" seçeneğini açabilirsiniz.
          </div>
        `;
      }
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
            ${entry.provider ? `<span class="entry-engine-tag">${escapeHtml(getProviderDisplayName(entry.provider))}</span>` : ''}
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

  if (el.yogunChannelBtn) {
    el.yogunChannelBtn.addEventListener('click', () => {
      selectChannel('yogun');
    });
  }

  if (el.specialFeedsList) {
    el.specialFeedsList.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.special-feed-btn');
      if (!btn || !btn.dataset.channel) return;
      selectChannel(btn.dataset.channel);
    });
  }

  if (el.allChannelsToggleBtn) {
    el.allChannelsToggleBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleAllChannelsPopover();
    });
  }

  if (el.closeAllChannelsBtn) {
    el.closeAllChannelsBtn.addEventListener('click', closeAllChannelsPopover);
  }

  el.brandHome.addEventListener('click', () => {
    el.searchInput.value = '';
    hideDropdown();
    selectChannel('gundem');
  });

  if (el.installExtBtn) {
    el.installExtBtn.addEventListener('click', openInstallExtModal);
  }
  if (el.closeInstallExtBtn) {
    el.closeInstallExtBtn.addEventListener('click', closeInstallExtModal);
  }
  if (el.closeInstallExtFootBtn) {
    el.closeInstallExtFootBtn.addEventListener('click', closeInstallExtModal);
  }
  if (el.installExtModal) {
    el.installExtModal.addEventListener('click', (ev) => {
      if (ev.target === el.installExtModal) {
        closeInstallExtModal();
      }
    });
  }
  if (el.copyChromeExtUrlBtn) {
    el.copyChromeExtUrlBtn.addEventListener('click', async () => {
      const prev = el.copyChromeExtUrlBtn.textContent;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText('chrome://extensions');
        }
        el.copyChromeExtUrlBtn.textContent = 'Kopyalandı ✓';
        setTimeout(() => {
          el.copyChromeExtUrlBtn.textContent = prev;
        }, 1800);
      } catch {
        el.copyChromeExtUrlBtn.textContent = 'chrome://extensions';
      }
    });
  }

  el.syncChannelBtn.addEventListener('click', async () => {
    const isCoreMockChannel = state.channels.some((c) => c.slug === state.activeChannel);
    const targetSyncChannel = isCoreMockChannel ? state.activeChannel : 'gundem';
    if (!isMockSourceActive()) {
      // Gerçek Ekşi modunda senkron window.open ("eksiPencere") ile gerçek kanalı açar;
      // eklenti sayfadaki başlıkları pasif olarak Mert Sözlük'e besler ve sekme dönüşünde liste tazelenir.
      openEksiPopup(buildRealChannelUrl(state.activeChannel));
      await loadChannelTopics(state.activeChannel);
      return;
    }

    el.syncChannelBtn.disabled = true;
    const prevText = el.syncChannelBtn.textContent;
    el.syncChannelBtn.textContent = 'Yenileniyor...';
    try {
      await fetch(`/api/sync/${encodeURIComponent(targetSyncChannel)}`, { method: 'POST' });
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
    if (state.readerFilters.categories.size < 2) return;
    state.readerFilters.mode = 'OR';
    syncFilterControlsUI();
    refreshReaderEntries();
  });

  el.modeAndBtn.addEventListener('click', () => {
    if (state.readerFilters.categories.size < 2) return;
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
      const res = await fetch(`/api/entries/lookup?q=${encodeURIComponent(query)}`);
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

  // ==================== CANLI GERÇEK <-> MOCK GEÇİŞİ & KARAR MOTORU BİLGİSİ ====================
  function showRtFeedback(message, isError = false) {
    if (!el.rtFeedback) return;
    el.rtFeedback.textContent = message;
    el.rtFeedback.className = `rt-feedback ${isError ? 'err' : 'ok'}`;
    el.rtFeedback.classList.remove('hidden');
  }

  async function openRuntimeModal(prefillMessage = '') {
    if (!el.runtimeModal) return;
    el.rtFeedback.classList.add('hidden');

    const res = await fetch('/api/runtime-config');
    if (res.ok) {
      const rt = await res.json();
      state.runtime = rt;
      const isProd = Boolean(rt.isProduction);
      if (el.extByokInfoBox) {
        el.extByokInfoBox.classList.toggle('hidden', !isProd);
      }
      if (el.serverRuntimeSection) {
        el.serverRuntimeSection.classList.toggle('hidden', isProd);
      }
      if (el.serverRuntimeFooter) {
        el.serverRuntimeFooter.classList.toggle('hidden', isProd);
      }
      if (el.runtimeModalSub) {
        el.runtimeModalSub.textContent = isProd
          ? `Canlı üretim ortamı aktif (${rt.classifier?.model || 'gemini-3.5-flash-lite'}). Sunucu ayarları kilitlidir.`
          : 'Yerel geliştirme/test için karar motoru ve Ekşi kaynağını anında değiştirebilirsiniz.';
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
          method: 'POST'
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
    initExtensionEngineBridge();
    await loadStatusAndChannels();
    await loadChannelTopics(state.activeChannel);
  })();

  window.__suzgecApp = {
    ready: readyPromise,
    getState: () => state,
    getPopup: () => eksiPopup,
    selectChannel,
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
