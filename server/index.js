const config = require('./config');
const { runMigrations } = require('./db/migrate');
const { getPool } = require('./db/pool');
const { createApp } = require('./app');
const { ClassifierService } = require('./services/classifier');
const { syncChannel } = require('./services/topicService');

function isLoopbackHost(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

async function startServer(options = {}) {
  const port = options.port !== undefined ? options.port : config.port;
  const explicitEksiBaseUrl = options.eksiBaseUrl;
  const seedBaseUrl = explicitEksiBaseUrl || config.mockEksiBaseUrl;
  const autoSeedIfEmpty = options.autoSeedIfEmpty !== undefined ? options.autoSeedIfEmpty : true;

  await runMigrations();

  // #3 Soğuk Başlangıç: YALNIZCA geliştirme ortamında, veritabanı tamamen boşsa VE yerel loopback sunucu açıksa yerel sınıflandırıcıyla ilk havuzu doldurur
  if (!config.isProduction && autoSeedIfEmpty && isLoopbackHost(seedBaseUrl)) {
    try {
      const pool = getPool();
      const [rows] = await pool.query(`SELECT COUNT(*) AS cnt FROM topics`);
      if (Number(rows[0]?.cnt || 0) === 0) {
        const probe = await fetch(`${seedBaseUrl}/health`, {
          signal: AbortSignal.timeout(3000)
        }).catch(() => null);
        if (probe && probe.ok) {
          console.log('[mert-sozluk] Veritabanı boş, soğuk başlangıç için 9 kanal yerel motorla hazırlanıyor...');
          const seedMockClassifier = new ClassifierService({ requestedProvider: 'mock' });
          for (const ch of config.channels) {
            await syncChannel(ch.slug, { baseUrl: seedBaseUrl, classifier: seedMockClassifier });
          }
          console.log('[mert-sozluk] Soğuk başlangıç havuzu tamamlandı.');
        }
      }
    } catch (seedErr) {
      console.warn('[mert-sozluk] Otomatik soğuk başlangıç atlandı:', seedErr.message);
    }
  }

  const app = createApp({ eksiBaseUrl: explicitEksiBaseUrl });

  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      const actualPort = server.address().port;
      console.log(
        `[mert-sozluk] Sunucu çalışıyor: http://localhost:${actualPort} (db=${config.db.dialect}, env=${config.isProduction ? 'production' : 'development'})`
      );
      resolve({ app, server, port: actualPort });
    });
    server.on('error', reject);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[suzgec] Sunucu başlatma hatası:', err.message);
    process.exit(1);
  });
}

module.exports = { startServer };
