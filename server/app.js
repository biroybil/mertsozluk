const path = require('path');
const express = require('express');
const cors = require('cors');
const config = require('./config');
const { classifierService } = require('./services/classifier');
const { getRuntimeState, applyRuntimeSettings } = require('./services/runtimeSettings');
const {
  syncChannel,
  ingestFromExtension,
  ingestBatchFromExtension,
  listTopics,
  getTopicEntries,
  getEntryRevisions,
  searchTopics,
  lookupTopics,
  reclassifyTopic
} = require('./services/topicService');

function createApp({ eksiBaseUrl, classifier = classifierService } = {}) {
  const app = express();
  const resolveEksiBaseUrl = () => eksiBaseUrl || config.eksiBaseUrl;

  // Chrome Eklentisi ve Private Network Access (PNA) uyumluluğu
  app.use((req, res, next) => {
    if (req.headers['access-control-request-private-network']) {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    next();
  });

  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  // Statik Web Arayüzü (Faz 3: public/)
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
      service: 'suzgec-api',
      preset: runtime.preset,
      eksiSource: runtime.eksiSource,
      eksiBaseUrl: resolveEksiBaseUrl(),
      highDensityThreshold: config.highDensityThreshold,
      channels: config.channels,
      classifier: runtime.classifier
    });
  });

  // Gerçek <-> Mock Canlı Çalışma Zamanı Ayarları
  app.get('/api/runtime-config', (_req, res) => {
    res.json(
      getRuntimeState({
        classifier,
        eksiBaseUrlOverride: eksiBaseUrl
      })
    );
  });

  app.post('/api/runtime-config', (req, res, next) => {
    try {
      const persist = req.body?.persist !== false;
      const updated = applyRuntimeSettings(req.body || {}, {
        classifier,
        persist
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/runtime-config/test-gemini', async (req, res, next) => {
    try {
      const result = await classifier.testGeminiConnection({
        apiKey: req.body?.geminiApiKey,
        model: req.body?.geminiModel
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/channels', (_req, res) => {
    res.json({ channels: config.channels });
  });

  // Kanal Senkronizasyonu (HTML ayrıştırma + önbellekli AI sınıflandırma)
  app.post('/api/sync/:channel', async (req, res, next) => {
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

  // Tüm 9 Kanalı Tek Seferde Senkronize Etme (#3 Cold Start)
  app.post('/api/sync-all', async (_req, res, next) => {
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

  // Pasif Chrome Eklentisi Tekil Başlık Besleme Ucu
  app.post('/api/ingest', async (req, res, next) => {
    try {
      const result = await ingestFromExtension(req.body, { classifier });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // Pasif Chrome Eklentisi Kanal Akışı Çoklu Başlık (.topic-item) Besleme Ucu (Tek Batch AI Çağrısı)
  app.post('/api/ingest-batch', async (req, res, next) => {
    try {
      const result = await ingestBatchFromExtension(req.body, { classifier });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // Ana Akış ve Kanal Başlıkları (Varsayılan minInfoRatio = 0.50)
  app.get('/api/topics', async (req, res, next) => {
    try {
      const channel = req.query.channel || 'gundem';
      const minInfoRatio =
        req.query.minInfoRatio !== undefined
          ? Number(req.query.minInfoRatio)
          : config.highDensityThreshold;
      const topics = await listTopics({
        channel,
        minInfoRatio,
        baseUrl: resolveEksiBaseUrl()
      });
      res.json({
        channel,
        minInfoRatio,
        count: topics.length,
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
        includeFiltered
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

  // Seçili Başlığı Aktif Karar Motoruyla Yeniden Sınıflandırma
  app.post('/api/topics/:id/reclassify', async (req, res, next) => {
    try {
      const result = await reclassifyTopic(req.params.id, { classifier });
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

module.exports = { createApp };
