const config = require('./config');
const { runMigrations } = require('./db/migrate');
const { getPool } = require('./db/pool');
const { createApp } = require('./app');
const { syncChannel } = require('./services/topicService');

async function startServer({
  port = config.port,
  eksiBaseUrl = config.eksiBaseUrl,
  autoSeedIfEmpty = true
} = {}) {
  await runMigrations();

  // #3 Soğuk Başlangıç (Cold Start): Veritabanı tamamen boşsa ve mock-eksi erişilebilirse ilk beslemeyi yap
  if (autoSeedIfEmpty) {
    try {
      const pool = getPool();
      const [rows] = await pool.query(`SELECT COUNT(*) AS cnt FROM topics`);
      if (Number(rows[0]?.cnt || 0) === 0) {
        const probe = await fetch(`${eksiBaseUrl}/health`).catch(() => null);
        if (probe && probe.ok) {
          console.log('[suzgec] Veritabanı boş, soğuk başlangıç için 9 kanal senkronize ediliyor...');
          for (const ch of config.channels) {
            await syncChannel(ch.slug, { baseUrl: eksiBaseUrl });
          }
          console.log('[suzgec] Soğuk başlangıç havuzu tamamlandı.');
        }
      }
    } catch (seedErr) {
      console.warn('[suzgec] Otomatik soğuk başlangıç atlandı:', seedErr.message);
    }
  }

  const app = createApp({ eksiBaseUrl });

  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      const actualPort = server.address().port;
      console.log(`[suzgec] Backend API ve Web Sunucusu çalışıyor: http://localhost:${actualPort}`);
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
