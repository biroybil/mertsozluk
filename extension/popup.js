(function () {
  'use strict';

  const toggleEl = document.getElementById('toggle-enabled');
  const connDot = document.getElementById('conn-dot');
  const connText = document.getElementById('conn-text');
  const engineInfo = document.getElementById('engine-info');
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
        engineInfo.textContent = `Aktif Karar Motoru: ${provider.toUpperCase()}`;
      } else {
        connDot.className = 'status-dot offline';
        connText.textContent = 'localhost:3000 Kapalı';
        engineInfo.textContent = 'Lütfen npm start ile sunucuyu başlatın.';
      }
    });
  }

  toggleEl.addEventListener('change', () => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    chrome.runtime.sendMessage(
      { type: 'SUZGEC_SET_ENABLED', enabled: toggleEl.checked },
      () => refreshPopupState()
    );
  });

  openReaderBtn.addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      chrome.tabs.create({ url: 'http://localhost:3000' });
    } else {
      window.open('http://localhost:3000', '_blank');
    }
  });

  refreshPopupState();
})();
