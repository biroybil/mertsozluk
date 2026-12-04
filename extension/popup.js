(function () {
  'use strict';

  const PROVIDER_LABELS = {
    gemini: 'Google Gemini',
    jev: 'Jev AI (System-1)',
    openai: 'OpenAI',
    claude: 'Anthropic Claude',
    groq: 'Groq',
    mock: 'Yerel Mock'
  };

  const DEFAULT_MODEL_HINTS = {
    auto: 'Model (opsiyonel — boşsa otomatik hızlı System-1 modeli)',
    gemini: 'Model (opsiyonel — varsayılan: gemini-3.5-flash-lite)',
    jev: 'Model (opsiyonel — Jev doğal System-1, ek ayar gerekmez)',
    openai: 'Model (opsiyonel — varsayılan: gpt-4o-mini)',
    claude: 'Model (opsiyonel — varsayılan: claude-3-5-haiku-latest)',
    groq: 'Model (opsiyonel — varsayılan: llama-3.1-8b-instant)'
  };

  const toggleEl = document.getElementById('toggle-enabled');
  const apiUrlInput = document.getElementById('api-url-input');
  const saveApiUrlBtn = document.getElementById('save-api-url-btn');
  const resetLocalUrlBtn = document.getElementById('reset-local-url-btn');
  const apiUrlMsg = document.getElementById('api-url-msg');
  const extByokProvider = document.getElementById('ext-byok-provider');
  const extByokInput = document.getElementById('ext-byok-input');
  const extByokModel = document.getElementById('ext-byok-model');
  const extByokUrl = document.getElementById('ext-byok-url');
  const extByokPill = document.getElementById('ext-byok-pill');
  const testByokBtn = document.getElementById('test-byok-btn');
  const saveByokBtn = document.getElementById('save-byok-btn');
  const clearByokBtn = document.getElementById('clear-byok-btn');
  const byokMsg = document.getElementById('byok-msg');
  const byokHint = document.getElementById('byok-hint');
  const modeCard = document.getElementById('mode-card');
  const connDot = document.getElementById('conn-dot');
  const connText = document.getElementById('conn-text');
  const engineInfo = document.getElementById('engine-info');
  const modeMockBtn = document.getElementById('popup-mode-mock');
  const modeRealBtn = document.getElementById('popup-mode-real');
  const modeHint = document.getElementById('mode-hint');
  const openReaderBtn = document.getElementById('open-reader-btn');

  let currentApiBaseUrl = 'https://mert-sozluk.onrender.com';
  let currentHasKey = false;

  function detectProviderFromInput(rawKey, explicitProvider) {
    const chosen = String(explicitProvider || 'auto').toLowerCase().trim();
    if (chosen && chosen !== 'auto') return chosen;
    const key = String(rawKey || '').trim();
    if (!key) return '';
    if (/^sk-ant-/i.test(key)) return 'claude';
    if (/^gsk_/i.test(key)) return 'groq';
    if (/^sk-/i.test(key)) return 'openai';
    if (/^(AIza|AQ\.)/.test(key)) return 'gemini';
    if (/^jev[_-]/i.test(key)) return 'jev';
    return 'gemini';
  }

  function setByokMessage(text, isError = false) {
    if (!byokMsg) return;
    byokMsg.textContent = text || '';
    byokMsg.className = `sub${text ? (isError ? ' msg-err' : ' msg-ok') : ''}`;
  }

  function updateProviderDynamicFields() {
    const selected = extByokProvider.value || 'auto';
    const detected = detectProviderFromInput(extByokInput.value, selected);
    const effective = selected !== 'auto' ? selected : detected || 'auto';

    extByokModel.placeholder = DEFAULT_MODEL_HINTS[effective] || DEFAULT_MODEL_HINTS.auto;
    extByokUrl.classList.toggle('hidden', effective !== 'jev');

    if (effective === 'jev') {
      byokHint.textContent =
        'Jev AI doğal System-1 motorudur; düşünme kısma ayarına gerek olmadan doğrudan seçim/puan şemasıyla çalışır.';
    } else if (detected && selected === 'auto' && extByokInput.value.trim().length >= 4) {
      byokHint.textContent = `Anahtardan algılanan motor: ${PROVIDER_LABELS[detected] || detected}. System-1 ayarları otomatik uygulanır.`;
    } else {
      byokHint.textContent =
        'Yalnızca tarayıcınızda saklanır. Gemini, Jev AI, OpenAI, Claude ve Groq için System-1 ayarları otomatik uygulanır.';
    }
  }

  function refreshPopupState() {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;

    chrome.runtime.sendMessage({ type: 'SUZGEC_GET_STATE' }, (res) => {
      if (chrome.runtime.lastError || !res) {
        connDot.className = 'status-dot offline';
        connText.textContent = 'Servis çalışanına ulaşılamadı';
        return;
      }

      toggleEl.checked = Boolean(res.enabled);
      currentHasKey = Boolean(res.hasUserGeminiKey);
      currentApiBaseUrl = res.apiBaseUrl || 'https://mert-sozluk.onrender.com';
      if (document.activeElement !== apiUrlInput) {
        apiUrlInput.value = currentApiBaseUrl;
      }
      if (document.activeElement !== extByokProvider) {
        extByokProvider.value = res.userAiProvider || 'auto';
      }
      if (document.activeElement !== extByokModel) {
        extByokModel.value = res.userAiModel || '';
      }
      if (document.activeElement !== extByokUrl) {
        extByokUrl.value = res.userAiUrl || '';
      }
      updateProviderDynamicFields();

      const activeLabel = res.resolvedProviderLabel || PROVIDER_LABELS[res.resolvedProvider] || 'BYOK';
      extByokPill.textContent = currentHasKey ? `${activeLabel}` : 'Sunucu API';
      extByokPill.classList.toggle('active', currentHasKey);

      if (currentHasKey && res.lastByokError && !byokMsg.textContent) {
        setByokMessage(res.lastByokError, true);
      }

      if (res.connected) {
        connDot.className = 'status-dot online';
        connText.textContent = 'Mert Sözlük Bağlı';
        const isProd = Boolean(res.apiStatus?.isProduction);
        modeCard.classList.toggle('hidden', isProd);

        const serverProv = res.apiStatus?.classifier?.activeProvider || 'mock';
        const serverLabel = PROVIDER_LABELS[serverProv] || serverProv.toUpperCase();
        const motorText = currentHasKey
          ? `${activeLabel}${res.userAiModel ? ` (${res.userAiModel})` : ''} [Kendi API]`
          : `${serverLabel} [Sunucu]`;

        const preset = res.apiStatus?.preset || (serverProv === 'mock' ? 'mock' : 'real');
        const eksiBase = res.apiStatus?.eksiBaseUrl || 'https://eksisozluk.com';

        modeMockBtn.classList.toggle('active', preset === 'mock');
        modeRealBtn.classList.toggle('active', preset === 'real' || preset === 'hybrid');
        modeHint.textContent = `Kaynak: ${eksiBase}`;
        engineInfo.textContent = `Aktif Motor: ${motorText}`;
      } else {
        connDot.className = 'status-dot offline';
        connText.textContent = 'Sunucuya Ulaşılamıyor';
        modeHint.textContent = 'Sunucu bekleniyor...';
        engineInfo.textContent = `${currentApiBaseUrl} (uyku modundaysa birkaç saniye bekleyin)`;
      }
    });
  }

  function requestPresetSwitch(preset) {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    chrome.runtime.sendMessage({ type: 'SUZGEC_SWITCH_PRESET', preset }, (res) => {
      if (preset === 'real' && res?.data && !res.data.classifier?.hasGeminiKey) {
        modeHint.textContent = 'GEMINI_API_KEY için Web Okuyucu ⚙ panelini açın.';
      }
      refreshPopupState();
    });
  }

  extByokProvider.addEventListener('change', updateProviderDynamicFields);
  extByokInput.addEventListener('input', updateProviderDynamicFields);

  toggleEl.addEventListener('change', () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    chrome.runtime.sendMessage(
      { type: 'SUZGEC_SET_ENABLED', enabled: toggleEl.checked },
      () => refreshPopupState()
    );
  });

  saveApiUrlBtn.addEventListener('click', () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    const raw = apiUrlInput.value.trim();
    chrome.runtime.sendMessage({ type: 'SUZGEC_SAVE_SETTINGS', apiBaseUrl: raw }, (res) => {
      if (!res?.ok) {
        apiUrlMsg.textContent = res?.error || 'Adres kaydedilemedi.';
        return;
      }
      apiUrlMsg.textContent = `Kaydedildi: ${res.apiBaseUrl}`;
      refreshPopupState();
    });
  });

  resetLocalUrlBtn.addEventListener('click', () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    chrome.runtime.sendMessage(
      { type: 'SUZGEC_SAVE_SETTINGS', apiBaseUrl: 'http://localhost:3000' },
      () => {
        apiUrlMsg.textContent = 'Yerel sunucuya (localhost:3000) dönüldü.';
        refreshPopupState();
      }
    );
  });

  testByokBtn.addEventListener('click', () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    const typedKey = extByokInput.value.trim();
    const chosenProvider = extByokProvider.value || 'auto';
    const typedModel = extByokModel.value.trim();
    const typedUrl = extByokUrl.value.trim();
    const previewProv = detectProviderFromInput(typedKey, chosenProvider) || 'gemini';

    testByokBtn.disabled = true;
    const prevLabel = testByokBtn.textContent;
    testByokBtn.textContent = 'Test...';
    setByokMessage(`${PROVIDER_LABELS[previewProv] || previewProv} ile test ediliyor...`, false);

    chrome.runtime.sendMessage(
      {
        type: 'SUZGEC_TEST_BYOK',
        userAiKey: typedKey,
        userAiProvider: chosenProvider,
        userAiModel: typedModel,
        userAiUrl: typedUrl
      },
      (res) => {
        testByokBtn.disabled = false;
        testByokBtn.textContent = prevLabel;
        if (!res?.ok) {
          setByokMessage(res?.error || 'Anahtar testi başarısız oldu.', true);
          return;
        }
        const d = res.data?.sampleDecision;
        const provLabel = res.data?.providerLabel || res.data?.provider || 'AI';
        const modelUsed = res.data?.modelUsed || '';
        const ms = res.data?.latencyMs ?? '?';
        setByokMessage(
          `Çalışıyor: ${provLabel}${modelUsed ? ` (${modelUsed})` : ''}, ${ms} ms${d ? `, ${d.category.toUpperCase()} ${d.score}/10` : ''}.`,
          false
        );
        refreshPopupState();
      }
    );
  });

  saveByokBtn.addEventListener('click', () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    const keyVal = extByokInput.value.trim();
    const payload = {
      type: 'SUZGEC_SAVE_SETTINGS',
      userAiProvider: extByokProvider.value || 'auto',
      userAiModel: extByokModel.value.trim(),
      userAiUrl: extByokUrl.value.trim()
    };

    if (keyVal) {
      if (keyVal.length < 10) {
        setByokMessage('Geçerli bir API anahtarı girin (en az 10 karakter).', true);
        return;
      }
      payload.userAiKey = keyVal;
    } else if (!currentHasKey) {
      setByokMessage('Kaydetmek için bir API anahtarı girin.', true);
      return;
    }

    chrome.runtime.sendMessage(payload, (res) => {
      if (!res?.ok) {
        setByokMessage(res?.error || 'Ayarlar kaydedilemedi.', true);
        return;
      }
      extByokInput.value = '';
      setByokMessage(
        `Kaydedildi — Aktif Motor: ${res.resolvedProviderLabel || res.resolvedProvider} (Kendi API).`,
        false
      );
      refreshPopupState();
    });
  });

  clearByokBtn.addEventListener('click', () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    chrome.runtime.sendMessage(
      {
        type: 'SUZGEC_SAVE_SETTINGS',
        userAiKey: '',
        userAiProvider: 'auto',
        userAiModel: '',
        userAiUrl: ''
      },
      () => {
        extByokInput.value = '';
        extByokModel.value = '';
        extByokUrl.value = '';
        extByokProvider.value = 'auto';
        updateProviderDynamicFields();
        setByokMessage("Kişisel anahtar temizlendi; sunucu API'sine dönüldü.", false);
        refreshPopupState();
      }
    );
  });

  modeMockBtn.addEventListener('click', () => requestPresetSwitch('mock'));
  modeRealBtn.addEventListener('click', () => requestPresetSwitch('real'));

  openReaderBtn.addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      chrome.tabs.create({ url: currentApiBaseUrl });
    } else {
      window.open(currentApiBaseUrl, '_blank');
    }
  });

  refreshPopupState();
})();
