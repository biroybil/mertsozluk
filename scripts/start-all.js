const config = require('../server/config');
const { startMockEksiServer } = require('../mock-eksi/server');
const { startServer } = require('../server/index');
const { closePool } = require('../server/db/pool');

async function main() {
  const mockInstance = await startMockEksiServer(config.mockEksiPort);
  config.mockEksiBaseUrl = `http://localhost:${mockInstance.port}`;
  const apiInstance = await startServer({
    port: config.port,
    autoSeedIfEmpty: true
  });

  console.log('------------------------------------------------------------');
  console.log(`Mert Sözlük Web & API : http://localhost:${apiInstance.port}`);
  console.log(`Sahte Ekşi Sözlük     : http://localhost:${mockInstance.port}`);
  console.log('Durdurmak için Ctrl+C tuşlarına basın.');
  console.log('------------------------------------------------------------');

  const shutdown = async () => {
    console.log('\n[mert-sozluk] Sunucular kapatılıyor...');
    await new Promise((r) => apiInstance.server.close(r));
    await new Promise((r) => mockInstance.server.close(r));
    await closePool();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[start-all] Başlatma hatası:', err.message);
  process.exit(1);
});
