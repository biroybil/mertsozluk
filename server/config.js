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
  { slug: 'gundem', name: 'Gündem', eksiPath: '/basliklar/gundem', group: 'special' },
  { slug: 'teknoloji', name: 'Teknoloji', eksiPath: '/basliklar/kanal/teknoloji', group: 'channel' },
  { slug: 'bilim', name: 'Bilim', eksiPath: '/basliklar/kanal/bilim', group: 'channel' },
  { slug: 'tarih', name: 'Tarih', eksiPath: '/basliklar/kanal/tarih', group: 'channel' },
  { slug: 'ekonomi', name: 'Ekonomi', eksiPath: '/basliklar/kanal/ekonomi', group: 'channel' },
  { slug: 'sinema', name: 'Sinema', eksiPath: '/basliklar/kanal/sinema', group: 'channel' },
  { slug: 'edebiyat', name: 'Edebiyat', eksiPath: '/basliklar/kanal/edebiyat', group: 'channel' },
  { slug: 'spor', name: 'Spor', eksiPath: '/basliklar/kanal/spor', group: 'channel' },
  { slug: 'saglik', name: 'Sağlık', eksiPath: '/basliklar/kanal/saglik', group: 'channel' }
];

const SPECIAL_FEEDS = [
  { slug: 'debe', name: 'Debe', eksiPath: '/debe', group: 'special' },
  { slug: 'basiboslar', name: 'Başıboşlar', eksiPath: '/basliklar/basiboslar', group: 'special' }
];

const EXTRA_CHANNELS = [
  { slug: 'haber', name: 'Haber', eksiPath: '/basliklar/kanal/haber', group: 'channel' },
  { slug: 'egitim', name: 'Eğitim', eksiPath: '/basliklar/kanal/egitim', group: 'channel' },
  { slug: 'muzik', name: 'Müzik', eksiPath: '/basliklar/kanal/muzik', group: 'channel' },
  { slug: 'spoiler', name: 'Spoiler', eksiPath: '/basliklar/kanal/spoiler', group: 'channel' },
  { slug: 'yasam', name: 'Yaşam', eksiPath: '/basliklar/kanal/yasam', group: 'channel' },
  { slug: 'iliskiler', name: 'İlişkiler', eksiPath: '/basliklar/kanal/iliskiler', group: 'channel' },
  { slug: 'siyaset', name: 'Siyaset', eksiPath: '/basliklar/kanal/siyaset', group: 'channel' },
  { slug: 'sanat', name: 'Sanat', eksiPath: '/basliklar/kanal/sanat', group: 'channel' },
  { slug: 'moda', name: 'Moda', eksiPath: '/basliklar/kanal/moda', group: 'channel' },
  { slug: 'otomotiv', name: 'Otomotiv', eksiPath: '/basliklar/kanal/otomotiv', group: 'channel' },
  { slug: 'magazin', name: 'Magazin', eksiPath: '/basliklar/kanal/magazin', group: 'channel' },
  { slug: 'eksi-sozluk', name: 'Ekşi Sözlük', eksiPath: '/basliklar/kanal/eksi-sozluk', group: 'channel' },
  { slug: 'motosiklet', name: 'Motosiklet', eksiPath: '/basliklar/kanal/motosiklet', group: 'channel' },
  { slug: 'oyun', name: 'Oyun', eksiPath: '/basliklar/kanal/oyun', group: 'channel' },
  { slug: 'anket', name: 'Anket', eksiPath: '/basliklar/kanal/anket', group: 'channel' },
  { slug: 'tv', name: 'TV', eksiPath: '/basliklar/kanal/tv', group: 'channel' },
  { slug: 'seyahat', name: 'Seyahat', eksiPath: '/basliklar/kanal/seyahat', group: 'channel' },
  { slug: 'havacilik', name: 'Havacılık', eksiPath: '/basliklar/kanal/havacilik', group: 'channel' },
  { slug: 'kripto', name: 'Kripto', eksiPath: '/basliklar/kanal/kripto', group: 'channel' }
];

const ALL_CHANNELS = [...CHANNELS, ...SPECIAL_FEEDS, ...EXTRA_CHANNELS];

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
  channels: CHANNELS,
  specialFeeds: SPECIAL_FEEDS,
  extraChannels: EXTRA_CHANNELS,
  allChannels: ALL_CHANNELS
};

module.exports = config;
