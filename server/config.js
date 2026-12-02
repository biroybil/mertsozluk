const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const isTestEnv =
  process.env.NODE_ENV === 'test' ||
  process.execArgv.some((arg) => arg === '--test' || arg.startsWith('--test-')) ||
  process.argv.some((arg) => arg === '--test' || arg.endsWith('.test.js'));

const isProduction =
  !isTestEnv &&
  (process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER) || Boolean(process.env.VERCEL));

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

const FREE_TIER_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash'
];

const mockPort = Number(process.env.MOCK_EKSI_PORT || 4000);
const defaultMockEksiUrl = `http://localhost:${mockPort}`;
const defaultRealEksiUrl = (process.env.REAL_EKSI_BASE_URL || 'https://eksisozluk.com').replace(/\/+$/, '');

// Otomatik testler her zaman yerel MySQL test veritabanında (suzgec_ai_test) koşar;
// üretimde veya DATABASE_URL=postgresql://... verildiğinde Supabase (PostgreSQL) aktif olur.
const rawDatabaseUrl = isTestEnv ? '' : (process.env.DATABASE_URL || '').trim();
const dbDialect = /^postgres(ql)?:\/\//i.test(rawDatabaseUrl) ? 'postgres' : 'mysql';

const config = {
  appName: 'Mert Sözlük',
  isTestEnv,
  isProduction,
  adminToken: isTestEnv ? '' : (process.env.ADMIN_TOKEN || '').trim(),
  port: Number(process.env.PORT || 3000),
  mockEksiPort: mockPort,
  mockEksiBaseUrl: defaultMockEksiUrl,
  realEksiBaseUrl: defaultRealEksiUrl,
  eksiBaseUrl: isTestEnv
    ? defaultMockEksiUrl
    : (process.env.EKSI_BASE_URL || (isProduction ? defaultRealEksiUrl : defaultMockEksiUrl)).replace(
        /\/+$/,
        ''
      ),
  db: {
    dialect: dbDialect,
    databaseUrl: rawDatabaseUrl,
    ssl: process.env.DB_SSL !== 'false',
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'suzgec',
    password: process.env.DB_PASSWORD || 'suzgec_pass',
    rootPassword: process.env.DB_ROOT_PASSWORD || 'suzgec_root_pass',
    // Otomatik testler gerçek kullanıcı veritabanına (suzgec_ai) ASLA dokunmaz; ayrı suzgec_ai_test kullanır
    database: isTestEnv
      ? process.env.TEST_DB_NAME || `${process.env.DB_NAME || 'suzgec_ai'}_test`
      : process.env.DB_NAME || 'suzgec_ai'
  },
  classifier: {
    // Otomatik test koşularında gerçek API kotasının asla harcanmaması için anahtar izole edilir
    requestedProvider: isTestEnv
      ? 'gemini'
      : (process.env.CLASSIFIER_PROVIDER || 'gemini').toLowerCase(),
    geminiApiKey: isTestEnv ? '' : (process.env.GEMINI_API_KEY || '').trim(),
    geminiModel: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
    availableGeminiModels: FREE_TIER_GEMINI_MODELS,
    jevApiKey: isTestEnv ? '' : (process.env.JEV_API_KEY || '').trim(),
    jevApiUrl: (process.env.JEV_API_URL || 'https://api.jev.ai/v1/classify').trim()
  },
  safety: {
    maxAiCallsPerMinute: Math.max(1, Number(process.env.MAX_AI_CALLS_PER_MINUTE || 12)),
    maxEntriesPerClassifyCall: Math.max(5, Number(process.env.MAX_ENTRIES_PER_CLASSIFY_CALL || 30)),
    aiTimeoutMs: Math.max(3000, Number(process.env.AI_TIMEOUT_MS || 15000)),
    cooldownOn429Ms: 60000,
    maxIngestEntries: 25,
    maxLookupTopicIds: 100,
    maxTopicsPerSync: 10,
    maxEntriesPerTopicSync: 20,
    rateLimitWindowMs: 60000,
    maxIngestRequestsPerIpPerMin: Math.max(5, Number(process.env.MAX_INGEST_PER_IP_PER_MIN || 30)),
    maxEntryLookupPerIpPerMin: Math.max(5, Number(process.env.MAX_LOOKUP_PER_IP_PER_MIN || 20))
  },
  highDensityThreshold: 0.50,
  channels: CHANNELS
};

module.exports = config;
