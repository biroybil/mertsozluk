const fs = require('fs');
const path = require('path');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const { runMigrations } = require('../server/db/migrate');
const { getPool, closePool } = require('../server/db/pool');
const { createApp } = require('../server/app');
const { startMockEksiServer } = require('../mock-eksi/server');

const extSelectors = require('../extension/selectors');
const extContent = require('../extension/content');
const extBackground = require('../extension/background');

describe('FAZ 4 — V&V Kapısı 4: Pasif Chrome Eklentisi (Manifest V3) & Backend E2E Doğrulaması', () => {
  const extensionDir = path.resolve(__dirname, '..', 'extension');
  let mockEksi = null;
  let apiServer = null;
  let mockEksiUrl = '';
  let apiUrl = '';

  // Sahte chrome.storage + chrome.runtime mesaj köprüsü
  let mockStorageState = {};
  let bridgeCallLog = [];

  before(async () => {
    await runMigrations({ silent: true });
    const pool = getPool();
    await pool.query('DELETE FROM entries');
    await pool.query('DELETE FROM topic_channels');
    await pool.query('DELETE FROM topics');

    mockEksi = await startMockEksiServer(0);
    mockEksiUrl = `http://127.0.0.1:${mockEksi.port}`;

    const app = createApp({ eksiBaseUrl: mockEksiUrl });
    await new Promise((resolve) => {
      apiServer = app.listen(0, () => {
        apiUrl = `http://127.0.0.1:${apiServer.address().port}`;
        resolve();
      });
    });

    mockStorageState = {
      enabled: true,
      apiBaseUrl: apiUrl
    };

    global.chrome = {
      storage: {
        local: {
          async get(defaults) {
            return { ...defaults, ...mockStorageState };
          },
          async set(patch) {
            Object.assign(mockStorageState, patch);
          }
        }
      },
      runtime: {
        lastError: null,
        sendMessage(message, callback) {
          bridgeCallLog.push(message.type);
          extBackground
            .handleRuntimeMessage(message)
            .then((res) => callback(res))
            .catch((err) => callback({ ok: false, error: err.message }));
        }
      }
    };
  });

  after(async () => {
    delete global.chrome;
    if (apiServer) {
      await new Promise((r) => apiServer.close(r));
    }
    if (mockEksi?.server) {
      await new Promise((r) => mockEksi.server.close(r));
    }
    await closePool();
  });

  describe('Verification (Doğrulama — Manifest V3 Şeması ve Sıfır Dış Ağ İsteği Statik Taraması)', () => {
    it('manifest.json geçerli Manifest V3 şemasına ve minimum izin ilkesine tam uymalı', () => {
      const manifestPath = path.join(extensionDir, 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

      assert.equal(manifest.manifest_version, 3, 'Manifest V3 olmalı');
      assert.equal(manifest.background?.service_worker, 'background.js');
      assert.equal(manifest.action?.default_popup, 'popup.html');

      // Gerekli tüm dosyalar diskte mevcut olmalı
      for (const relFile of ['background.js', 'popup.html', 'popup.js', 'selectors.js', 'content.js', 'styles.css']) {
        assert.equal(
          fs.existsSync(path.join(extensionDir, relFile)),
          true,
          `extension/${relFile} dosyası mevcut olmalı`
        );
      }

      // Hem localhost:4000 hem eksisozluk.com üzerinde çalışmalı
      const cs = manifest.content_scripts?.[0];
      assert.ok(cs, 'content_scripts tanımlı olmalı');
      assert.ok(cs.matches.includes('https://eksisozluk.com/*'));
      assert.ok(cs.matches.includes('http://localhost:4000/*'));

      // host_permissions içinde eksisozluk.com veya localhost:4000 ASLA yer almamalı!
      for (const perm of manifest.host_permissions || []) {
        assert.ok(!perm.includes('eksisozluk.com'), 'Arka plan host izninde eksisozluk.com bulunmamalı');
        assert.ok(!perm.includes('4000'), 'Arka plan host izninde port 4000 bulunmamalı');
      }
    });

    it('Statik Kod Taraması: extension/ içinde eksisozluk.com veya localhost:4000 adresine giden tek bir fetch/XMLHttpRequest olmamalı', () => {
      const files = fs.readdirSync(extensionDir).filter((f) => f.endsWith('.js') || f.endsWith('.html'));
      assert.ok(files.length >= 5);

      for (const file of files) {
        const source = fs.readFileSync(path.join(extensionDir, file), 'utf8');

        // 1) Hiçbir dosyada XMLHttpRequest veya sendBeacon kullanılmamalı
        assert.equal(
          /XMLHttpRequest|sendBeacon/.test(source),
          false,
          `${file} içinde XMLHttpRequest veya sendBeacon bulunmamalı`
        );

        // 2) content.js, selectors.js ve popup.js içinde HİÇ fetch() çağrısı olmamalı (yalnızca mesaj köprüsü!)
        if (file !== 'background.js') {
          assert.equal(
            /\bfetch\s*\(/.test(source),
            false,
            `${file} içinde doğrudan fetch() çağrısı olmamalı`
          );
        }

        // 3) Hiçbir dosyada eksisozluk.com veya localhost:4000 adresine fetch atılmamalı
        assert.equal(
          /fetch\s*\([^)]*(eksisozluk\.com|localhost:4000)/i.test(source),
          false,
          `${file} içinde Ekşi sunucusuna fetch çağrısı olmamalı`
        );
      }

      // background.js güvenlik kilidi: eksisozluk.com ve localhost:4000 hedefini kesin olarak reddetmeli
      assert.equal(extBackground.isSafeLocalApiBase('https://eksisozluk.com'), false);
      assert.equal(extBackground.isSafeLocalApiBase('http://localhost:4000'), false);
      assert.equal(extBackground.isSafeLocalApiBase('http://localhost:3000'), true);
    });
  });

  describe('Validation (Geçerleme — Pasif DOM Okuma -> /api/ingest -> MySQL -> /api/topics/lookup Canlı Rozet)', () => {
    it('mock-eksi başlık HTML çıktısını pasif okuyup /api/ingest ile MySQL-e kaydetmeli ve sol sütuna canlı oran rozeti basmalı', async () => {
      bridgeCallLog = [];
      const pageUrl = `${mockEksiUrl}/kuantum-bilgisayarlarin-kriptografiye-etkisi--78202`;
      const htmlRes = await fetch(pageUrl);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();

      const dom = new JSDOM(html, { url: pageUrl });
      const { document } = dom.window;
      dom.window.SuzgecSelectors = extSelectors;

      // Eklentinin tam pasif döngüsünü çalıştır (DOM okuma -> background.js -> /api/ingest -> /api/feed-snapshot -> /api/topics/lookup -> rozet)
      const cycleResult = await extContent.runPassiveCycle(document, pageUrl);
      assert.equal(cycleResult.skipped, false);
      assert.deepEqual(bridgeCallLog, ['SUZGEC_INGEST', 'SUZGEC_FEED_SNAPSHOT', 'SUZGEC_LOOKUP']);

      // 1) MySQL'e gerçekten kaydedildiğini doğrula
      const pool = getPool();
      const [dbTopics] = await pool.query(`SELECT * FROM topics WHERE eksi_topic_id = 78202`);
      assert.equal(dbTopics.length, 1, 'Yeni okunan başlık MySQL topics tablosuna yazılmalı');
      assert.equal(Number(dbTopics[0].entry_count), 8);
      assert.ok(Number(dbTopics[0].info_ratio) >= 0.5);

      // 2) /api/topics/lookup ucunun anında oran döndüğünü doğrula
      const lookupRes = await fetch(`${apiUrl}/api/topics/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topicIds: [78202] })
      });
      const lookupJson = await lookupRes.json();
      assert.ok(lookupJson.results['78202']);
      assert.ok(lookupJson.results['78202'].infoRatio >= 0.5);

      // 3) Sol sütundaki linkin yanına canlı "%... Bilgi" rozetinin basıldığını doğrula
      const badge = document.querySelector('ul.topic-list li a .suzgec-ratio-badge[data-topic-id="78202"]');
      assert.ok(badge, 'Sol sütunda 78202 başlıklı linkin yanına rozet eklenmeli');
      assert.ok(badge.classList.contains('suzgec-ratio-badge--high'));
      assert.match(badge.textContent, /^%\d+ Bilgi$/);

      dom.window.close();
    });

    it('Kişisel sayfalarda (/mesaj, /biri/*) ve eklenti kapatıldığında (enabled=false) hiçbir veri okunmamalı', async () => {
      bridgeCallLog = [];
      const personalUrl = `${mockEksiUrl}/biri/kognitif_mimar`;
      const personalHtml = await (await fetch(personalUrl)).text();
      const personalDom = new JSDOM(personalHtml, { url: personalUrl });

      const blockedCycle = await extContent.runPassiveCycle(personalDom.window.document, personalUrl);
      assert.equal(blockedCycle.skipped, true);
      assert.equal(blockedCycle.reason, 'blocked_url');
      assert.deepEqual(bridgeCallLog, [], 'Kişisel sayfada arka plana 0 mesaj gönderilmeli');
      personalDom.window.close();

      // Popup üzerinden eklentiyi kapat (SUZGEC_SET_ENABLED = false)
      await extBackground.handleRuntimeMessage({ type: 'SUZGEC_SET_ENABLED', enabled: false });
      const disabledIngest = await extBackground.handleRuntimeMessage({
        type: 'SUZGEC_INGEST',
        payload: { url: 'https://eksisozluk.com/test--78101' }
      });
      assert.equal(disabledIngest.skipped, true, 'Eklenti kapalıyken ingest atlanmalı');

      // Tekrar aç ve durum kontrolünü doğrula
      await extBackground.handleRuntimeMessage({ type: 'SUZGEC_SET_ENABLED', enabled: true });
      const stateCheck = await extBackground.handleRuntimeMessage({ type: 'SUZGEC_GET_STATE' });
      assert.equal(stateCheck.connected, true);
      assert.equal(stateCheck.enabled, true);
    });
  });
});
