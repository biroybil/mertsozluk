/**
 * Mert Sözlük — Manifest V3 Service Worker Köprüsü (#9)
 * YALNIZCA Mert Sözlük Backend API'sine (yerel localhost:3000 veya canlı Render HTTPS sunucusu) istek iletir.
 * Hedef kaynaklara (eksisozluk.com / localhost:4000) ASLA arka plan isteği göndermez.
 */
'use strict';

const DEFAULT_API_BASE = 'https://mert-sozluk.onrender.com';

function isSafeLocalApiBase(baseUrl) {
  try {
    const parsed = new URL(baseUrl);
    const host = parsed.hostname.toLowerCase();

    // Hedef Ekşi alan adlarına veya mock-eksi (:4000) sunucusuna ASLA bağlanılamaz
    if (host === 'eksisozluk.com' || host.endsWith('.eksisozluk.com')) {
      return false;
    }
    if (parsed.port === '4000') {
      return false;
    }

    // Yerel geliştirme sunucusu
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (host === 'localhost' || host === '127.0.0.1')
    ) {
      return true;
    }

    // Canlı bulut Mert Sözlük sunucusu (yalnızca HTTPS)
    if (parsed.protocol === 'https:' && host.includes('.')) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

function isValidAsciiApiKey(rawKey) {
  const clean = String(rawKey || '').trim();
  return /^[\x21-\x7E]{10,256}$/.test(clean);
}

async function getSettings() {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return {
      enabled: true,
      apiBaseUrl: DEFAULT_API_BASE,
      userGeminiKey: '',
      lastByokError: ''
    };
  }
  const stored = await chrome.storage.local.get({
    enabled: true,
    apiBaseUrl: DEFAULT_API_BASE,
    userGeminiKey: '',
    lastByokError: ''
  });
  const safeBase = isSafeLocalApiBase(stored.apiBaseUrl)
    ? stored.apiBaseUrl.replace(/\/+$/, '')
    : DEFAULT_API_BASE;
  const rawKey = String(stored.userGeminiKey || '').trim();
  return {
    enabled: Boolean(stored.enabled),
    apiBaseUrl: safeBase,
    userGeminiKey: isValidAsciiApiKey(rawKey) ? rawKey : '',
    lastByokError: String(stored.lastByokError || '').trim()
  };
}

async function saveLastByokError(errText) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ lastByokError: String(errText || '').trim() });
  }
}

async function callSuzgecApi(apiBaseUrl, endpointPath, options = {}) {
  if (!isSafeLocalApiBase(apiBaseUrl)) {
    throw new Error('Güvenlik kuralı: Yalnızca geçerli Mert Sözlük API sunucusuna bağlanılabilir.');
  }
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  if (options.userGeminiKey && isValidAsciiApiKey(options.userGeminiKey)) {
    headers['X-User-Gemini-Key'] = options.userGeminiKey.trim();
  }

  const response = await fetch(`${apiBaseUrl}${endpointPath}`, {
    method: options.method || 'GET',
    headers,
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
        hasUserGeminiKey: Boolean(settings.userGeminiKey),
        lastByokError: settings.lastByokError,
        connected: true,
        apiStatus
      };
    } catch (err) {
      return {
        ok: true,
        enabled: settings.enabled,
        apiBaseUrl: settings.apiBaseUrl,
        hasUserGeminiKey: Boolean(settings.userGeminiKey),
        lastByokError: settings.lastByokError,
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

  if (type === 'SUZGEC_SAVE_SETTINGS') {
    const patch = {};
    if (typeof message.apiBaseUrl === 'string' && message.apiBaseUrl.trim()) {
      const cleaned = message.apiBaseUrl.trim().replace(/\/+$/, '');
      if (!isSafeLocalApiBase(cleaned)) {
        return {
          ok: false,
          error: 'Geçersiz sunucu adresi. http://localhost:3000 veya https://... (Render) girin.'
        };
      }
      patch.apiBaseUrl = cleaned;
    }
    if (typeof message.userGeminiKey === 'string') {
      const cleanKey = message.userGeminiKey.trim();
      if (cleanKey && !isValidAsciiApiKey(cleanKey)) {
        return {
          ok: false,
          error: 'Geçersiz anahtar biçimi. Boşluk veya Türkçe karakter içermeyen Gemini API anahtarı girin.'
        };
      }
      patch.userGeminiKey = cleanKey;
      patch.lastByokError = '';
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set(patch);
    }
    const refreshed = await getSettings();
    return {
      ok: true,
      apiBaseUrl: refreshed.apiBaseUrl,
      hasUserGeminiKey: Boolean(refreshed.userGeminiKey)
    };
  }

  if (type === 'SUZGEC_TEST_BYOK') {
    const candidateKey =
      typeof message.userGeminiKey === 'string' && message.userGeminiKey.trim()
        ? message.userGeminiKey.trim()
        : settings.userGeminiKey;

    if (!candidateKey) {
      return { ok: false, error: 'Test için önce bir Gemini API anahtarı girin veya kaydedin.' };
    }
    if (!isValidAsciiApiKey(candidateKey)) {
      return {
        ok: false,
        error: 'Geçersiz anahtar biçimi. Boşluk veya Türkçe karakter içermeyen bir anahtar girin.'
      };
    }

    try {
      const result = await callSuzgecApi(settings.apiBaseUrl, '/api/runtime-config/test-gemini', {
        method: 'POST',
        body: {},
        userGeminiKey: candidateKey
      });
      await saveLastByokError('');
      return { ok: true, data: result };
    } catch (err) {
      await saveLastByokError(err.message);
      return { ok: false, error: err.message };
    }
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
      body: message.payload,
      userGeminiKey: settings.userGeminiKey
    });
    if (settings.userGeminiKey) {
      await saveLastByokError(result.byokWarning || '');
    }
    return { ok: true, data: result };
  }

  if (type === 'SUZGEC_INGEST_BATCH') {
    const result = await callSuzgecApi(settings.apiBaseUrl, '/api/ingest-batch', {
      method: 'POST',
      body: message.payload,
      userGeminiKey: settings.userGeminiKey
    });
    if (settings.userGeminiKey) {
      await saveLastByokError(result.byokWarning || '');
    }
    return { ok: true, data: result };
  }

  if (type === 'SUZGEC_FEED_SNAPSHOT') {
    const result = await callSuzgecApi(settings.apiBaseUrl, '/api/feed-snapshot', {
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
    isValidAsciiApiKey,
    handleRuntimeMessage
  };
}
