const path = require('path');
const express = require('express');
const cors = require('cors');
const config = require('./config');
const { getDbDialect } = require('./db/pool');
const {
  classifierService,
  PROVIDER_CATALOG,
  BYOK_PROVIDERS
} = require('./services/classifier');
const { getRuntimeState, applyRuntimeSettings } = require('./services/runtimeSettings');
const {
  syncChannel,
  ingestFromExtension,
  ingestBatchFromExtension,
  saveFeedSnapshot,
  listTopicsWithMeta,
  listDebeEntries,
  getTopicEntries,
  getEntryRevisions,
  getSampleEntries,
  lookupEntryByQuery,
  searchTopics,
  lookupTopics,
  reclassifyTopic
} = require('./services/topicService');

function extractUserAiConfig(req) {
  const rawKey = String(req.get('x-user-ai-key') || req.get('x-user-gemini-key') || '').trim();
  const apiKey = /^[\x21-\x7E]{10,256}$/.test(rawKey) ? rawKey : '';

  const rawProvider = String(req.get('x-user-ai-provider') || '').toLowerCase().trim();
  const provider =
    rawProvider === 'auto' || BYOK_PROVIDERS.has(rawProvider) ? rawProvider : 'auto';

  const rawModel = String(req.get('x-user-ai-model') || '').trim();
  const model = /^[\x21-\x7E]{1,120}$/.test(rawModel) ? rawModel : '';

  const rawUrl = String(req.get('x-user-ai-url') || '').trim();
  const apiUrl = /^https?:\/\/[\x21-\x7E]{4,240}$/i.test(rawUrl) ? rawUrl : '';

  return {
    overrideApiKey: apiKey,
    overrideProvider: provider,
    overrideModel: model,
    overrideApiUrl: apiUrl
  };
}

function extractUserGeminiKey(req) {
  return extractUserAiConfig(req).overrideApiKey;
}

function createIpRateLimiter({
  maxPerMinute = 30,
  windowMs = 60000,
  bypassWithUserKey = true,
  enabled = true
} = {}) {
  const buckets = new Map();

  return (req, res, next) => {
    if (!enabled) return next();
    if (bypassWithUserKey && extractUserGeminiKey(req)) {
      return next();
    }

    const now = Date.now();
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const prev = buckets.get(ip) || [];
    const fresh = prev.filter((ts) => now - ts < windowMs);

    if (fresh.length >= maxPerMinute) {
      const retrySec = Math.max(1, Math.ceil((windowMs - (now - fresh[0])) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({
        ok: false,
        error: `Çok fazla istek gönderildi. ${retrySec} saniye sonra tekrar deneyin veya kendi Gemini API anahtarınızı ekleyin.`
      });
    }

    fresh.push(now);
    buckets.set(ip, fresh);

    if (buckets.size > 2000) {
      for (const [k, list] of buckets.entries()) {
        if (!list.length || now - list[list.length - 1] >= windowMs) {
          buckets.delete(k);
        }
      }
    }

    return next();
  };
}

function createApp({
  eksiBaseUrl,
  classifier = classifierService,
  isProduction = config.isProduction,
  adminToken = config.adminToken,
  enableRateLimit = !config.isTestEnv,
  rateLimitOverrides = {}
} = {}) {
  const app = express();
  app.set('trust proxy', 1);

  const resolveEksiBaseUrl = () => eksiBaseUrl || config.eksiBaseUrl;

  const isAdminAuthorized = (req) => {
    if (!isProduction) return true;
    const expected = String(adminToken || '').trim();
    if (!expected) return false;
    const provided = String(req.get('x-admin-token') || '').trim();
    return provided.length > 0 && provided === expected;
  };

  const requireAdminInProduction = (req, res, next) => {
    if (isAdminAuthorized(req)) return next();
    return res.status(403).json({
      ok: false,
      error:
        'Bu yönetim işlemi canlı üretim ortamında kilitlidir. Kendi Gemini API anahtarınızı tarayıcınızdan (BYOK) güvenle kullanabilirsiniz.'
    });
  };

  const ingestLimiter = createIpRateLimiter({
    maxPerMinute:
      rateLimitOverrides.ingestPerMin || config.safety.maxIngestRequestsPerIpPerMin,
    windowMs: config.safety.rateLimitWindowMs,
    bypassWithUserKey: true,
    enabled: enableRateLimit
  });

  const lookupLimiter = createIpRateLimiter({
    maxPerMinute:
      rateLimitOverrides.lookupPerMin || config.safety.maxEntryLookupPerIpPerMin,
    windowMs: config.safety.rateLimitWindowMs,
    bypassWithUserKey: true,
    enabled: enableRateLimit
  });

  // Chrome Eklentisi ve Private Network Access (PNA) uyumluluğu
  app.use((req, res, next) => {
    if (req.headers['access-control-request-private-network']) {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    next();
  });

  app.use(
    cors({
      origin: true,
      allowedHeaders: [
        'Content-Type',
        'X-User-Gemini-Key',
        'X-User-Ai-Key',
        'X-User-Ai-Provider',
        'X-User-Ai-Model',
        'X-User-Ai-Url',
        'X-Admin-Token'
      ]
    })
  );
  app.use(express.json({ limit: '2mb' }));

  // Statik Web Arayüzü (public/)
  const publicDir = path.join(__dirname, '..', 'public');
  app.get('/favicon.ico', (_req, res) => res.status(204).end());
  app.use(express.static(publicDir));

  // Sistem & Karar Motoru Durumu
  app.get('/api/status', (_req, res) => {
    const runtime = getRuntimeState({
      classifier,
      eksiBaseUrlOverride: eksiBaseUrl
    });
    res.json({
      ok: true,
      appName: config.appName,
      service: 'mert-sozluk-api',
      isProduction: Boolean(isProduction),
      dbDialect: getDbDialect(),
      supportsUserApiKey: true,
      supportedProviders: Object.values(PROVIDER_CATALOG),
      preset: runtime.preset,
      eksiSource: runtime.eksiSource,
      eksiBaseUrl: resolveEksiBaseUrl(),
      highDensityThreshold: config.highDensityThreshold,
      channels: config.channels,
      specialFeeds: config.specialFeeds,
      extraChannels: config.extraChannels,
      allChannels: config.allChannels,
      classifier: runtime.classifier
    });
  });

  // Gerçek <-> Mock Canlı Çalışma Zamanı Ayarları (üretimde salt okunur / admin korumalı)
  app.get('/api/runtime-config', (_req, res) => {
    const state = getRuntimeState({
      classifier,
      eksiBaseUrlOverride: eksiBaseUrl
    });
    res.json({
      ...state,
      appName: config.appName,
      isProduction: Boolean(isProduction),
      dbDialect: getDbDialect(),
      supportsUserApiKey: true,
      canEditServerConfig: !isProduction
    });
  });

  app.post('/api/runtime-config', requireAdminInProduction, (req, res, next) => {
    try {
      const persist = !isProduction && req.body?.persist !== false;
      const updated = applyRuntimeSettings(req.body || {}, {
        classifier,
        persist
      });
      res.json({
        ...updated,
        isProduction: Boolean(isProduction),
        canEditServerConfig: !isProduction
      });
    } catch (err) {
      next(err);
    }
  });

  const handleUserAiTest = async (req, res, next) => {
    try {
      const userAi = extractUserAiConfig(req);
      const bodyKey =
        typeof req.body?.apiKey === 'string'
          ? req.body.apiKey.trim()
          : typeof req.body?.geminiApiKey === 'string'
            ? req.body.geminiApiKey.trim()
            : '';
      const explicitKey = userAi.overrideApiKey || bodyKey;

      if (isProduction && !explicitKey && !isAdminAuthorized(req)) {
        return res.status(403).json({
          ok: false,
          error:
            'Canlı ortamda sunucu anahtarı doğrudan test edilemez; kendi AI API anahtarınızı girerek test edebilirsiniz.'
        });
      }

      const provider =
        (userAi.overrideProvider && userAi.overrideProvider !== 'auto'
          ? userAi.overrideProvider
          : String(req.body?.provider || userAi.overrideProvider || 'auto').trim()) || 'auto';
      const model = userAi.overrideModel || req.body?.model || req.body?.geminiModel || '';
      const apiUrl = userAi.overrideApiUrl || req.body?.apiUrl || '';

      const result = await classifier.testUserApiConnection({
        apiKey: explicitKey,
        provider,
        model,
        apiUrl,
        isUserScoped: Boolean(explicitKey)
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  };

  app.post('/api/runtime-config/test-gemini', lookupLimiter, handleUserAiTest);
  app.post('/api/byok/test', lookupLimiter, handleUserAiTest);

  app.get('/api/channels', (_req, res) => {
    res.json({
      channels: config.channels,
      specialFeeds: config.specialFeeds,
      extraChannels: config.extraChannels,
      allChannels: config.allChannels
    });
  });

  // Kanal Senkronizasyonu (Sadece yerel test/mock modunda veya admin izniyle)
  app.post('/api/sync/:channel', requireAdminInProduction, async (req, res, next) => {
    try {
      const result = await syncChannel(req.params.channel, {
        baseUrl: resolveEksiBaseUrl(),
        classifier
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Tüm 9 Kanalı Tek Seferde Senkronize Etme (#3 Cold Start — üretimde kilitli)
  app.post('/api/sync-all', requireAdminInProduction, async (_req, res, next) => {
    try {
      const currentBase = resolveEksiBaseUrl();
      let totalTopics = 0;
      let totalNewEntries = 0;
      let totalCached = 0;
      const perChannel = [];

      for (const ch of config.channels) {
        const resChannel = await syncChannel(ch.slug, {
          baseUrl: currentBase,
          classifier
        });
        totalTopics += resChannel.topicsSynced;
        totalNewEntries += resChannel.newEntriesClassified;
        totalCached += resChannel.cachedEntriesSkipped;
        perChannel.push({
          channel: ch.slug,
          topicsSynced: resChannel.topicsSynced,
          newEntriesClassified: resChannel.newEntriesClassified,
          cachedEntriesSkipped: resChannel.cachedEntriesSkipped
        });
      }

      res.json({
        ok: true,
        totalTopics,
        totalNewEntries,
        totalCached,
        channels: perChannel
      });
    } catch (err) {
      next(err);
    }
  });

  // Pasif Chrome Eklentisi Tekil Başlık / Tekil Entry Besleme Ucu (Çoklu Sağlayıcı BYOK destekli)
  app.post('/api/ingest', ingestLimiter, async (req, res, next) => {
    try {
      const result = await ingestFromExtension(req.body, {
        classifier,
        ...extractUserAiConfig(req)
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // Pasif Chrome Eklentisi Kanal Akışı Çoklu Başlık (.topic-item) Besleme Ucu (Tek Batch AI Çağrısı, Çoklu Sağlayıcı BYOK destekli)
  app.post('/api/ingest-batch', ingestLimiter, async (req, res, next) => {
    try {
      const result = await ingestBatchFromExtension(req.body, {
        classifier,
        ...extractUserAiConfig(req)
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // Pasif Chrome Eklentisi Sol Sütun Anlık Görüntüsü (gündem, debe, başıboşlar ve 27 kanal) — 0 AI maliyeti
  app.post('/api/feed-snapshot', async (req, res, next) => {
    try {
      const result = await saveFeedSnapshot(req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // DEBE: Dünün En Beğenilen Entry'leri (Canlı DEBE snapshot'ındaki yüksek bilgi puanlı entry listesi)
  app.get('/api/debe', async (req, res, next) => {
    try {
      const includeAll =
        req.query.includeAll === '1' || req.query.includeAll === 'true';
      const result = await listDebeEntries({
        includeAll,
        baseUrl: resolveEksiBaseUrl()
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Ana Akış ve Kanal Başlıkları (Varsayılan minInfoRatio = 0.50; canlı akışlarda snapshot metaverisiyle)
  app.get('/api/topics', async (req, res, next) => {
    try {
      const channel = req.query.channel || 'gundem';
      const minInfoRatio =
        req.query.minInfoRatio !== undefined
          ? Number(req.query.minInfoRatio)
          : config.highDensityThreshold;
      const { topics, snapshot } = await listTopicsWithMeta({
        channel,
        minInfoRatio,
        baseUrl: resolveEksiBaseUrl()
      });
      res.json({
        channel,
        minInfoRatio,
        count: topics.length,
        snapshot,
        topics
      });
    } catch (err) {
      next(err);
    }
  });

  // Okuyucu: Başlığın Sınıflandırılmış Entry Listesi ve Çoklu Filtreler
  app.get('/api/topics/:id/entries', async (req, res, next) => {
    try {
      const includeFiltered =
        req.query.includeFiltered === '1' || req.query.includeFiltered === 'true';
      const result = await getTopicEntries(req.params.id, {
        categories: req.query.categories || '',
        mode: req.query.mode || 'OR',
        minScore: req.query.minScore || 1,
        includeFiltered,
        classifier,
        ...extractUserAiConfig(req)
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Entry No veya Ekşi Entry Linki ile Anlık System-1 Karar Sorgulama (Yeni entry ekleme formu YOK!)
  app.get('/api/entries/samples', async (req, res, next) => {
    try {
      const samples = await getSampleEntries({
        baseUrl: resolveEksiBaseUrl(),
        limit: req.query.limit || 4
      });
      res.json({ ok: true, samples });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/entries/lookup', lookupLimiter, async (req, res, next) => {
    try {
      const result = await lookupEntryByQuery(req.query.q || '', {
        baseUrl: resolveEksiBaseUrl(),
        classifier,
        ...extractUserAiConfig(req)
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Okuyucu: Düzenlenmiş Yorumun Geçmiş Sürümleri ve AI Karar Farkı
  app.get('/api/entries/:entryId/revisions', async (req, res, next) => {
    try {
      const result = await getEntryRevisions(req.params.entryId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Seçili Başlığı Aktif Karar Motoruyla Yeniden Sınıflandırma (BYOK ile herkese, sunucu anahtarıyla rate-limitli)
  app.post('/api/topics/:id/reclassify', lookupLimiter, async (req, res, next) => {
    try {
      const userAi = extractUserAiConfig(req);
      if (isProduction && !userAi.overrideApiKey && !isAdminAuthorized(req)) {
        return res.status(403).json({
          ok: false,
          error:
            'Canlı ortamda toplu yeniden sınıflandırma için kendi AI API anahtarınızı ekleyin.'
        });
      }
      const result = await reclassifyTopic(req.params.id, {
        classifier,
        ...userAi
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Akıllı Arama (mode = dropdown | full)
  app.get('/api/search', async (req, res, next) => {
    try {
      const result = await searchTopics({
        q: req.query.q || '',
        mode: req.query.mode || 'full',
        baseUrl: resolveEksiBaseUrl()
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Chrome Eklentisi Sol Sütun Toplu Oran Sorgusu (#11)
  app.post('/api/topics/lookup', async (req, res, next) => {
    try {
      const result = await lookupTopics({
        topicIds: req.body?.topicIds,
        urls: req.body?.urls
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Bilinmeyen /api/* rotaları için JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API ucu bulunamadı.' });
  });

  // Merkezi hata yakalayıcı
  app.use((err, _req, res, _next) => {
    const status = err.statusCode || 500;
    res.status(status).json({
      ok: false,
      error: err.message || 'Sunucu hatası oluştu.'
    });
  });

  return app;
}

module.exports = { createApp, extractUserGeminiKey, createIpRateLimiter };
