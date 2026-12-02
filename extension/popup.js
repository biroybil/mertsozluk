(function () {
  'use strict';

  const toggleEl = document.getElementById('toggle-enabled');
  const apiUrlInput = document.getElementById('api-url-input');
  const saveApiUrlBtn = document.getElementById('save-api-url-btn');
  const resetLocalUrlBtn = document.getElementById('reset-local-url-btn');
  const apiUrlMsg = document.getElementById('api-url-msg');
  const extByokInput = document.getElementById('ext-byok-input');
  const extByokPill = document.getElementById('ext-byok-pill');
  const saveByokBtn = document.getElementById('save-byok-btn');
  const clearByokBtn = document.getElementById('clear-byok-btn');
  const modeCard = document.getElementById('mode-card');
  const connDot = document.getElementById('conn-dot');
  const connText = document.getElementById('conn-text');
  const engineInfo = document.getElementById('engine-info');
  const modeMockBtn = document.getElementById('popup-mode-mock');
  const modeRealBtn = document.getElementById('popup-mode-real');
  const modeHint = document.getElementById('mode-hint');
  const openReaderBtn = document.getElementById('open-reader-btn');

  let currentApiBaseUrl = 'https://mert-sozluk.onrender.com';

  function refreshPopupState() {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;

    chrome.runtime.sendMessage({ type: 'SUZGEC_GET_STATE' }, (res) => {
      if (chrome.runtime.lastError || !res) {
        connDot.className = 'status-dot offline';
        connText.textContent = 'Servis çalışanına ulaşılamadı';
        return;
      }

      toggleEl.checked = Boolean(res.enabled);
      currentApiBaseUrl = res.apiBaseUrl || 'https://mert-sozluk.onrender.com';
      if (document.activeElement !== apiUrlInput) {
        apiUrlInput.value = currentApiBaseUrl;
      }

      extByokPill.textContent = res.hasUserGeminiKey ? 'Kendi Anahtarın' : 'Sunucu API';
      extByokPill.classList.toggle('active', Boolean(res.hasUserGeminiKey));

      if (res.connected) {
        connDot.className = 'status-dot online';
        connText.textContent = 'Mert Sözlük Bağlı';
        const isProd = Boolean(res.apiStatus?.isProduction);
        modeCard.classList.toggle('hidden', isProd);

        const provider = res.hasUserGeminiKey
          ? 'gemini (BYOK)'
          : res.apiStatus?.classifier?.activeProvider || 'mock';
        const preset = res.apiStatus?.preset || (provider === 'mock' ? 'mock' : 'real');
        const eksiBase = res.apiStatus?.eksiBaseUrl || 'https://eksisozluk.com';

        modeMockBtn.classList.toggle('active', preset === 'mock');
        modeRealBtn.classList.toggle('active', preset === 'real' || preset === 'hybrid');
        modeHint.textContent = `Kaynak: ${eksiBase}`;
        engineInfo.textContent = `${currentApiBaseUrl} · Motor: ${provider.toUpperCase()}`;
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

  saveByokBtn.addEventListener('click', () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    const keyVal = extByokInput.value.trim();
    if (!keyVal || keyVal.length < 10) {
      apiUrlMsg.textContent = 'Geçerli bir Gemini API anahtarı girin.';
      return;
    }
    chrome.runtime.sendMessage({ type: 'SUZGEC_SAVE_SETTINGS', userGeminiKey: keyVal }, () => {
      extByokInput.value = '';
      apiUrlMsg.textContent = 'Kendi Gemini API anahtarınız kaydedildi (BYOK aktif).';
      refreshPopupState();
    });
  });

  clearByokBtn.addEventListener('click', () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    chrome.runtime.sendMessage({ type: 'SUZGEC_SAVE_SETTINGS', userGeminiKey: '' }, () => {
      extByokInput.value = '';
      apiUrlMsg.textContent = "Kişisel anahtar temizlendi; sunucu API'sine dönüldü.";
      refreshPopupState();
    });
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
