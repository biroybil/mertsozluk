const config = require('../server/config');
const { runMigrations } = require('../server/db/migrate');
const { closePool } = require('../server/db/pool');
const { startMockEksiServer } = require('../mock-eksi/server');
const { syncChannel } = require('../server/services/topicService');

async function runSeed() {
  await runMigrations();

  let tempMock = null;
  let baseUrl = config.eksiBaseUrl;

  const health = await fetch(`${baseUrl}/health`).catch(() => null);
  if (!health || !health.ok) {
    tempMock = await startMockEksiServer(0);
    baseUrl = `http://127.0.0.1:${tempMock.port}`;
  }

  let totalTopics = 0;
  let totalNew = 0;
  let totalCached = 0;

  for (const ch of config.channels) {
    const res = await syncChannel(ch.slug, { baseUrl });
    totalTopics += res.topicsSynced;
    totalNew += res.newEntriesClassified;
    totalCached += res.cachedEntriesSkipped;
    console.log(
      `[seed] #${ch.slug.padEnd(10)} -> ${res.topicsSynced} başlık | +${res.newEntriesClassified} yeni | ${res.cachedEntriesSkipped} önbellek`
    );
  }

  console.log(`[seed] Tamamlandı: ${totalTopics} başlık, ${totalNew} yeni sınıflandırma, ${totalCached} önbellek isabeti.`);

  if (tempMock?.server) {
    await new Promise((resolve) => tempMock.server.close(resolve));
  }
  await closePool();
}

if (require.main === module) {
  runSeed().catch((err) => {
    console.error('[seed] Hata:', err.message);
    process.exit(1);
  });
}

module.exports = { runSeed };
