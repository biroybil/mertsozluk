(function () {
  'use strict';

  const toggleEl = document.getElementById('toggle-enabled');
  const connDot = document.getElementById('conn-dot');
  const connText = document.getElementById('conn-text');
  const engineInfo = document.getElementById('engine-info');
  const modeMockBtn = document.getElementById('popup-mode-mock');
  const modeRealBtn = document.getElementById('popup-mode-real');
  const modeHint = document.getElementById('mode-hint');
  const openReaderBtn = document.getElementById('open-reader-btn');

  function refreshPopupState() {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;

    chrome.runtime.sendMessage({ type: 'SUZGEC_GET_STATE' }, (res) => {
      if (chrome.runtime.lastError || !res) {
        connDot.className = 'status-dot offline';
        connText.textContent = 'Servis çalışanına ulaşılamadı';
        return;
      }

      toggleEl.checked = Boolean(res.enabled);

      if (res.connected) {
        connDot.className = 'status-dot online';
        connText.textContent = 'localhost:3000 Bağlı';
        const provider = res.apiStatus?.classifier?.activeProvider || 'mock';
        const preset = res.apiStatus?.preset || (provider === 'mock' ? 'mock' : 'real');
        const eksiBase = res.apiStatus?.eksiBaseUrl || 'http://localhost:4000';

        modeMockBtn.classList.toggle('active', preset === 'mock');
        modeRealBtn.classList.toggle('active', preset === 'real' || preset === 'hybrid');
        modeHint.textContent = `Kaynak: ${eksiBase}`;
        engineInfo.textContent = `Aktif Karar Motoru: ${provider.toUpperCase()}`;
      } else {
        connDot.className = 'status-dot offline';
        connText.textContent = 'localhost:3000 Kapalı';
        modeHint.textContent = 'Sunucu bekleniyor...';
        engineInfo.textContent = 'Lütfen npm start ile sunucuyu başlatın.';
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

  modeMockBtn.addEventListener('click', () => requestPresetSwitch('mock'));
  modeRealBtn.addEventListener('click', () => requestPresetSwitch('real'));

  openReaderBtn.addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      chrome.tabs.create({ url: 'http://localhost:3000' });
    } else {
      window.open('http://localhost:3000', '_blank');
    }
  });

  refreshPopupState();
})();
