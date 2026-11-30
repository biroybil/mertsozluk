/**
 * Süzgeç AI — Manifest V3 Service Worker Köprüsü (#9)
 * YALNIZCA yerel Süzgeç Backend API'sine (http://localhost:3000) istek iletir.
 * Mixed Content / Private Network Access (PNA) kısıtlarını tarayıcı standardına uygun çözer.
 */
'use strict';

const DEFAULT_API_BASE = 'http://localhost:3000';

function isSafeLocalApiBase(baseUrl) {
  try {
    const parsed = new URL(baseUrl);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      (parsed.port === '3000' || parsed.port !== '4000')
    );
  } catch {
    return false;
  }
}

async function getSettings() {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return { enabled: true, apiBaseUrl: DEFAULT_API_BASE };
  }
  const stored = await chrome.storage.local.get({
    enabled: true,
    apiBaseUrl: DEFAULT_API_BASE
  });
  const safeBase = isSafeLocalApiBase(stored.apiBaseUrl)
    ? stored.apiBaseUrl.replace(/\/+$/, '')
    : DEFAULT_API_BASE;
  return {
    enabled: Boolean(stored.enabled),
    apiBaseUrl: safeBase
  };
}

async function callSuzgecApi(apiBaseUrl, endpointPath, options = {}) {
  if (!isSafeLocalApiBase(apiBaseUrl)) {
    throw new Error('Güvenlik kuralı: Yalnızca yerel Süzgeç API sunucusuna bağlanılabilir.');
  }
  const response = await fetch(`${apiBaseUrl}${endpointPath}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `API yanıt kodu: ${response.status}`);
  }
  return data;
}

async function handleRuntimeMessage(message) {
  const settings = await getSettings();
  const type = message?.type;

  if (type === 'SUZGEC_GET_STATE') {
    try {
      const apiStatus = await callSuzgecApi(settings.apiBaseUrl, '/api/status');
      return {
        ok: true,
        enabled: settings.enabled,
        apiBaseUrl: settings.apiBaseUrl,
        connected: true,
        apiStatus
      };
    } catch (err) {
      return {
        ok: true,
        enabled: settings.enabled,
        apiBaseUrl: settings.apiBaseUrl,
        connected: false,
        error: err.message
      };
    }
  }

  if (type === 'SUZGEC_SET_ENABLED') {
    const nextEnabled = Boolean(message.enabled);
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({ enabled: nextEnabled });
    }
    return { ok: true, enabled: nextEnabled };
  }

  if (type === 'SUZGEC_SWITCH_PRESET') {
    const preset = message.preset === 'real' ? 'real' : 'mock';
    const result = await callSuzgecApi(settings.apiBaseUrl, '/api/runtime-config', {
      method: 'POST',
      body: { preset }
    });
    return { ok: true, data: result };
  }

  if (!settings.enabled) {
    return { ok: false, skipped: true, reason: 'Eklenti kullanıcı tarafından devre dışı bırakıldı.' };
  }

  if (type === 'SUZGEC_INGEST') {
    const result = await callSuzgecApi(settings.apiBaseUrl, '/api/ingest', {
      method: 'POST',
      body: message.payload
    });
    return { ok: true, data: result };
  }

  if (type === 'SUZGEC_INGEST_BATCH') {
    const result = await callSuzgecApi(settings.apiBaseUrl, '/api/ingest-batch', {
      method: 'POST',
      body: message.payload
    });
    return { ok: true, data: result };
  }

  if (type === 'SUZGEC_LOOKUP') {
    const result = await callSuzgecApi(settings.apiBaseUrl, '/api/topics/lookup', {
      method: 'POST',
      body: {
        topicIds: message.topicIds || [],
        urls: message.urls || []
      }
    });
    return { ok: true, data: result };
  }

  return { ok: false, error: 'Bilinmeyen mesaj tipi.' };
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    handleRuntimeMessage(message)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true; // Asenkron yanıt kanalı açık tutulur
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DEFAULT_API_BASE,
    isSafeLocalApiBase,
    handleRuntimeMessage
  };
}
