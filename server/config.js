const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const CHANNELS = [
  { slug: 'gundem', name: 'Gündem' },
  { slug: 'teknoloji', name: 'Teknoloji' },
  { slug: 'bilim', name: 'Bilim' },
  { slug: 'tarih', name: 'Tarih' },
  { slug: 'ekonomi', name: 'Ekonomi' },
  { slug: 'sinema', name: 'Sinema' },
  { slug: 'edebiyat', name: 'Edebiyat' },
  { slug: 'spor', name: 'Spor' },
  { slug: 'saglik', name: 'Sağlık' }
];

const config = {
  port: Number(process.env.PORT || 3000),
  mockEksiPort: Number(process.env.MOCK_EKSI_PORT || 4000),
  eksiBaseUrl: (process.env.EKSI_BASE_URL || 'http://localhost:4000').replace(/\/+$/, ''),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'suzgec',
    password: process.env.DB_PASSWORD || 'suzgec_pass',
    database: process.env.DB_NAME || 'suzgec_ai'
  },
  classifier: {
    requestedProvider: (process.env.CLASSIFIER_PROVIDER || 'gemini').toLowerCase(),
    geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
    geminiModel: (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim(),
    jevApiKey: (process.env.JEV_API_KEY || '').trim(),
    jevApiUrl: (process.env.JEV_API_URL || 'https://api.jev.ai/v1/classify').trim()
  },
  highDensityThreshold: 0.50,
  channels: CHANNELS
};

module.exports = config;
