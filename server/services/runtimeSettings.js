const fs = require('fs');
const path = require('path');
const config = require('../config');
const { classifierService } = require('./classifier');

const ENV_PATH = path.resolve(__dirname, '..', '..', '.env');

function maskSecret(secret) {
  const s = String(secret || '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}****`;
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

function isLocalMockUrl(url) {
  const u = String(url || '').toLowerCase();
  return u.includes('localhost:4000') || u.includes('127.0.0.1:4000');
}

function computePreset(activeProvider, eksiBaseUrl) {
  const isMockAi = activeProvider === 'mock';
  const isMockEksi = isLocalMockUrl(eksiBaseUrl);
  if (isMockAi && isMockEksi) return 'mock';
  if (!isMockAi && !isMockEksi) return 'real';
  return 'hybrid';
}

function persistEnvPatch(envMap) {
  let content = '';
  if (fs.existsSync(ENV_PATH)) {
    content = fs.readFileSync(ENV_PATH, 'utf8');
  }

  const lines = content ? content.split(/\r?\n/) : [];
  const touched = new Set();

  const updatedLines = lines.map((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (!match) return line;
    const key = match[1];
    if (Object.prototype.hasOwnProperty.call(envMap, key) && envMap[key] !== undefined) {
      touched.add(key);
      return `${key}=${envMap[key]}`;
    }
    return line;
  });

  for (const [key, val] of Object.entries(envMap)) {
    if (val !== undefined && !touched.has(key)) {
      updatedLines.push(`${key}=${val}`);
    }
  }

  fs.writeFileSync(ENV_PATH, updatedLines.join('\n').replace(/\n+$/, '\n'), 'utf8');
}

function getRuntimeState({ classifier = classifierService, eksiBaseUrlOverride } = {}) {
  const currentEksiUrl = eksiBaseUrlOverride || config.eksiBaseUrl;
  const clsStatus = classifier.getStatus();
  const eksiSource = isLocalMockUrl(currentEksiUrl) ? 'mock' : 'real';
  const preset = computePreset(clsStatus.activeProvider, currentEksiUrl);

  return {
    ok: true,
    preset, // 'mock' | 'real' | 'hybrid'
    eksiSource, // 'mock' | 'real'
    eksiBaseUrl: currentEksiUrl,
    mockEksiBaseUrl: config.mockEksiBaseUrl,
    realEksiBaseUrl: config.realEksiBaseUrl,
    classifier: {
      ...clsStatus,
      hasGeminiKey: Boolean(config.classifier.geminiApiKey),
      maskedGeminiKey: maskSecret(config.classifier.geminiApiKey),
      availableModels: config.classifier.availableGeminiModels
    }
  };
}

function applyRuntimeSettings(
  patch = {},
  { classifier = classifierService, persist = true } = {}
) {
  const envUpdates = {};

  // 1) API Anahtarı ve Model Güncellemesi (öncelikli uygulanır ki preset='real' hemen aktifleşebilsin)
  if (typeof patch.geminiApiKey === 'string') {
    const cleanKey = patch.geminiApiKey.trim();
    if (cleanKey !== '***KEEP***') {
      config.classifier.geminiApiKey = cleanKey;
      envUpdates.GEMINI_API_KEY = cleanKey;
    }
  }

  if (typeof patch.geminiModel === 'string' && patch.geminiModel.trim()) {
    config.classifier.geminiModel = patch.geminiModel.trim();
    envUpdates.GEMINI_MODEL = config.classifier.geminiModel;
  }

  if (typeof patch.realEksiBaseUrl === 'string' && patch.realEksiBaseUrl.trim()) {
    const cleanedReal = patch.realEksiBaseUrl.trim().replace(/\/+$/, '');
    if (/^https?:\/\//i.test(cleanedReal)) {
      config.realEksiBaseUrl = cleanedReal;
      envUpdates.REAL_EKSI_BASE_URL = cleanedReal;
    }
  }

  // 2) Tek Tık Ön-Ayar (preset: 'mock' | 'real')
  if (patch.preset === 'mock') {
    config.classifier.requestedProvider = 'mock';
    config.eksiBaseUrl = config.mockEksiBaseUrl;
    envUpdates.CLASSIFIER_PROVIDER = 'mock';
    envUpdates.EKSI_BASE_URL = config.mockEksiBaseUrl;
  } else if (patch.preset === 'real') {
    config.classifier.requestedProvider = 'gemini';
    config.eksiBaseUrl = config.realEksiBaseUrl;
    envUpdates.CLASSIFIER_PROVIDER = 'gemini';
    envUpdates.EKSI_BASE_URL = config.realEksiBaseUrl;
  }

  // 3) Bağımsız Alt Seçimler (İsteyen "Mock Ekşi + Gerçek Gemini AI" hibrit modda da çalıştırabilir)
  if (typeof patch.classifierProvider === 'string' && patch.classifierProvider.trim()) {
    const p = patch.classifierProvider.toLowerCase().trim();
    if (['mock', 'gemini', 'jev'].includes(p)) {
      config.classifier.requestedProvider = p;
      envUpdates.CLASSIFIER_PROVIDER = p;
    }
  }

  if (patch.eksiSource === 'mock') {
    config.eksiBaseUrl = config.mockEksiBaseUrl;
    envUpdates.EKSI_BASE_URL = config.mockEksiBaseUrl;
  } else if (patch.eksiSource === 'real') {
    config.eksiBaseUrl = config.realEksiBaseUrl;
    envUpdates.EKSI_BASE_URL = config.realEksiBaseUrl;
  }

  // 4) Karar Motorunu Anında Yeniden Yapılandır (Sunucu yeniden başlatması gerekmez)
  classifier.configure(config.classifier);

  if (persist && Object.keys(envUpdates).length > 0) {
    persistEnvPatch(envUpdates);
  }

  return getRuntimeState({ classifier });
}

module.exports = {
  maskSecret,
  isLocalMockUrl,
  getRuntimeState,
  applyRuntimeSettings
};
