/**
 * Mert Sözlük — Manifest V3 Service Worker Köprüsü (#9)
 * YALNIZCA Mert Sözlük Backend API'sine (yerel localhost:3000 veya canlı Render HTTPS sunucusu) istek iletir.
 * Hedef kaynaklara (eksisozluk.com / localhost:4000) ASLA arka plan isteği göndermez.
 */
'use strict';

const DEFAULT_API_BASE = 'https://mert-sozluk.onrender.com';

const PROVIDER_LABELS = {
  gemini: 'Google Gemini',
  jev: 'Jev AI (System-1)',
  openai: 'OpenAI',
  claude: 'Anthropic Claude',
  groq: 'Groq',
  mock: 'Yerel Mock'
};

const ALLOWED_PROVIDERS = new Set(['auto', 'gemini', 'jev', 'openai', 'claude', 'groq']);

function detectProviderFromKey(rawKey, explicitProvider = 'auto') {
  const chosen = String(explicitProvider || 'auto').toLowerCase().trim();
  if (chosen && chosen !== 'auto' && ALLOWED_PROVIDERS.has(chosen)) {
    return chosen;
  }
  const key = String(rawKey || '').trim();
  if (!key) return 'gemini';
  if (/^sk-ant-/i.test(key)) return 'claude';
  if (/^gsk_/i.test(key)) return 'groq';
  if (/^sk-/i.test(key)) return 'openai';
  if (/^(AIza|AQ\.)/.test(key)) return 'gemini';
  if (/^jev[_-]/i.test(key)) return 'jev';
  return 'gemini';
}

function getProviderLabel(providerId) {
  const clean = String(providerId || 'gemini').toLowerCase().trim();
  return PROVIDER_LABELS[clean] || clean.toUpperCase();
}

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

function isSafeCustomAiUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return true;
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    if (host === 'eksisozluk.com' || host.endsWith('.eksisozluk.com')) return false;
    if (parsed.port === '4000') return false;
    if (parsed.protocol === 'https:' && host.includes('.')) return true;
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (host === 'localhost' || host === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function getSettings() {
  const defaults = {
    enabled: true,
    apiBaseUrl: DEFAULT_API_BASE,
    userGeminiKey: '',
    userAiProvider: 'auto',
    userAiModel: '',
    userAiUrl: '',
    lastByokError: ''
  };
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return {
      ...defaults,
      resolvedProvider: 'gemini',
      resolvedProviderLabel: getProviderLabel('gemini')
    };
  }
  const stored = await chrome.storage.local.get(defaults);
  const safeBase = isSafeLocalApiBase(stored.apiBaseUrl)
    ? stored.apiBaseUrl.replace(/\/+$/, '')
    : DEFAULT_API_BASE;
  const rawKey = String(stored.userGeminiKey || '').trim();
  const validKey = isValidAsciiApiKey(rawKey) ? rawKey : '';
  const rawProvider = String(stored.userAiProvider || 'auto').toLowerCase().trim();
  const userAiProvider = ALLOWED_PROVIDERS.has(rawProvider) ? rawProvider : 'auto';
  const userAiModel = /^[\x21-\x7E]{1,120}$/.test(String(stored.userAiModel || '').trim())
    ? String(stored.userAiModel || '').trim()
    : '';
  const rawAiUrl = String(stored.userAiUrl || '').trim();
  const userAiUrl = rawAiUrl && isSafeCustomAiUrl(rawAiUrl) ? rawAiUrl : '';
  const resolvedProvider = detectProviderFromKey(validKey, userAiProvider);

  return {
    enabled: Boolean(stored.enabled),
    apiBaseUrl: safeBase,
    userGeminiKey: validKey,
    userAiProvider,
    userAiModel,
    userAiUrl,
    resolvedProvider,
    resolvedProviderLabel: getProviderLabel(resolvedProvider),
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
  const key = String(options.userAiKey || options.userGeminiKey || '').trim();
  if (key && isValidAsciiApiKey(key)) {
    const provider = detectProviderFromKey(key, options.userAiProvider || 'auto');
    headers['X-User-Ai-Key'] = key;
    headers['X-User-Ai-Provider'] = provider;
    // Geriye uyumluluk: eski sunucu sürümleri için X-User-Gemini-Key de gönderilir
    headers['X-User-Gemini-Key'] = key;
    if (options.userAiModel && /^[\x21-\x7E]{1,120}$/.test(String(options.userAiModel).trim())) {
      headers['X-User-Ai-Model'] = String(options.userAiModel).trim();
    }
    if (options.userAiUrl && isSafeCustomAiUrl(options.userAiUrl)) {
      headers['X-User-Ai-Url'] = String(options.userAiUrl).trim();
    }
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
    const baseState = {
      ok: true,
      enabled: settings.enabled,
      apiBaseUrl: settings.apiBaseUrl,
      hasUserGeminiKey: Boolean(settings.userGeminiKey),
      userAiProvider: settings.userAiProvider,
      resolvedProvider: settings.resolvedProvider,
      resolvedProviderLabel: settings.resolvedProviderLabel,
      userAiModel: settings.userAiModel,
      userAiUrl: settings.userAiUrl,
      lastByokError: settings.lastByokError
    };
    try {
      const apiStatus = await callSuzgecApi(settings.apiBaseUrl, '/api/status');
      return {
        ...baseState,
        connected: true,
        apiStatus
      };
    } catch (err) {
      return {
        ...baseState,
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
    if (typeof message.userAiProvider === 'string') {
      const cleanProv = message.userAiProvider.toLowerCase().trim();
      if (!ALLOWED_PROVIDERS.has(cleanProv)) {
        return { ok: false, error: 'Desteklenmeyen yapay zeka sağlayıcısı.' };
      }
      patch.userAiProvider = cleanProv;
      patch.lastByokError = '';
    }
    if (typeof message.userAiModel === 'string') {
      const cleanModel = message.userAiModel.trim();
      if (cleanModel && !/^[\x21-\x7E]{1,120}$/.test(cleanModel)) {
        return { ok: false, error: 'Geçersiz model adı biçimi.' };
      }
      patch.userAiModel = cleanModel;
    }
    if (typeof message.userAiUrl === 'string') {
      const cleanAiUrl = message.userAiUrl.trim();
      if (cleanAiUrl && !isSafeCustomAiUrl(cleanAiUrl)) {
        return {
          ok: false,
          error: 'Geçersiz özel API URL adresi. Güvenli bir HTTPS adresi girin.'
        };
      }
      patch.userAiUrl = cleanAiUrl;
    }
    const incomingKey =
      typeof message.userAiKey === 'string'
        ? message.userAiKey
        : typeof message.userGeminiKey === 'string'
          ? message.userGeminiKey
          : null;
    if (incomingKey !== null) {
      const cleanKey = incomingKey.trim();
      if (cleanKey && !isValidAsciiApiKey(cleanKey)) {
        return {
          ok: false,
          error: 'Geçersiz anahtar biçimi. Boşluk veya Türkçe karakter içermeyen bir API anahtarı girin.'
        };
      }
      patch.userGeminiKey = cleanKey;
      patch.lastByokError = '';
      if (!cleanKey) {
        patch.userAiModel = '';
        patch.userAiUrl = '';
      }
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set(patch);
    }
    const refreshed = await getSettings();
    return {
      ok: true,
      apiBaseUrl: refreshed.apiBaseUrl,
      hasUserGeminiKey: Boolean(refreshed.userGeminiKey),
      userAiProvider: refreshed.userAiProvider,
      resolvedProvider: refreshed.resolvedProvider,
      resolvedProviderLabel: refreshed.resolvedProviderLabel,
      userAiModel: refreshed.userAiModel,
      userAiUrl: refreshed.userAiUrl
    };
  }

  if (type === 'SUZGEC_TEST_BYOK') {
    const candidateKey =
      typeof message.userAiKey === 'string' && message.userAiKey.trim()
        ? message.userAiKey.trim()
        : typeof message.userGeminiKey === 'string' && message.userGeminiKey.trim()
          ? message.userGeminiKey.trim()
          : settings.userGeminiKey;

    if (!candidateKey) {
      return { ok: false, error: 'Test için önce bir AI API anahtarı girin veya kaydedin.' };
    }
    if (!isValidAsciiApiKey(candidateKey)) {
      return {
        ok: false,
        error: 'Geçersiz anahtar biçimi. Boşluk veya Türkçe karakter içermeyen bir anahtar girin.'
      };
    }

    const candidateProvider =
      typeof message.userAiProvider === 'string' && ALLOWED_PROVIDERS.has(message.userAiProvider.trim())
        ? message.userAiProvider.trim()
        : settings.userAiProvider;
    const candidateModel =
      typeof message.userAiModel === 'string' ? message.userAiModel.trim() : settings.userAiModel;
    const candidateUrl =
      typeof message.userAiUrl === 'string' ? message.userAiUrl.trim() : settings.userAiUrl;

    if (candidateUrl && !isSafeCustomAiUrl(candidateUrl)) {
      return { ok: false, error: 'Geçersiz özel API URL adresi.' };
    }

    try {
      const result = await callSuzgecApi(settings.apiBaseUrl, '/api/byok/test', {
        method: 'POST',
        body: {
          provider: detectProviderFromKey(candidateKey, candidateProvider),
          model: candidateModel,
          apiUrl: candidateUrl
        },
        userAiKey: candidateKey,
        userAiProvider: candidateProvider,
        userAiModel: candidateModel,
        userAiUrl: candidateUrl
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
      userAiKey: settings.userGeminiKey,
      userAiProvider: settings.userAiProvider,
      userAiModel: settings.userAiModel,
      userAiUrl: settings.userAiUrl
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
      userAiKey: settings.userGeminiKey,
      userAiProvider: settings.userAiProvider,
      userAiModel: settings.userAiModel,
      userAiUrl: settings.userAiUrl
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
    PROVIDER_LABELS,
    detectProviderFromKey,
    getProviderLabel,
    isSafeLocalApiBase,
    isValidAsciiApiKey,
    isSafeCustomAiUrl,
    handleRuntimeMessage
  };
}
