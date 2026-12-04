/**
 * Mert Sözlük — Web Sayfası Güvenli Motor Adı Köprüsü
 * Yalnızca Mert Sözlük web sayfalarında çalışır.
 * API anahtarının kendisini sayfaya ASLA iletmez; yalnızca aktif sağlayıcı adını ve modelini bildirir.
 * Sıfır ağ isteği yapar.
 */
(function () {
  'use strict';

  const PROVIDER_LABELS = {
    gemini: 'Google Gemini',
    jev: 'Jev AI (System-1)',
    openai: 'OpenAI',
    claude: 'Anthropic Claude',
    groq: 'Groq'
  };

  function detectProvider(rawKey, explicitProvider) {
    const chosen = String(explicitProvider || 'auto').toLowerCase().trim();
    if (chosen && chosen !== 'auto' && PROVIDER_LABELS[chosen]) {
      return chosen;
    }
    const key = String(rawKey || '').trim();
    if (/^sk-ant-/i.test(key)) return 'claude';
    if (/^gsk_/i.test(key)) return 'groq';
    if (/^sk-/i.test(key)) return 'openai';
    if (/^(AIza|AQ\.)/.test(key)) return 'gemini';
    if (/^jev[_-]/i.test(key)) return 'jev';
    return 'gemini';
  }

  function publishEngineMeta(stored) {
    const rawKey = String(stored?.userGeminiKey || '').trim();
    const hasKey = /^[\x21-\x7E]{10,256}$/.test(rawKey);
    const provider = hasKey ? detectProvider(rawKey, stored?.userAiProvider) : '';
    const payload = {
      type: 'MERT_SOZLUK_EXT_ENGINE',
      extensionInstalled: true,
      enabled: stored?.enabled !== false,
      hasByokKey: hasKey,
      provider,
      providerLabel: hasKey ? (PROVIDER_LABELS[provider] || provider.toUpperCase()) : '',
      model: hasKey ? String(stored?.userAiModel || '').trim() : ''
    };

    try {
      if (document?.documentElement) {
        document.documentElement.dataset.mertSozlukExtEngine = JSON.stringify(payload);
      }
      window.postMessage(payload, window.location.origin);
    } catch {
      // Sessizce geç
    }
  }

  function syncFromStorage() {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
    chrome.storage.local.get(
      {
        enabled: true,
        userGeminiKey: '',
        userAiProvider: 'auto',
        userAiModel: ''
      },
      (stored) => {
        if (chrome.runtime?.lastError) return;
        publishEngineMeta(stored || {});
      }
    );
  }

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((_changes, areaName) => {
      if (areaName === 'local') {
        syncFromStorage();
      }
    });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.data && event.data.type === 'MERT_SOZLUK_REQ_EXT_ENGINE') {
      syncFromStorage();
    }
  });

  syncFromStorage();
})();
