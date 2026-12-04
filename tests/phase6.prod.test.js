const fs = require('fs');
const path = require('path');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const config = require('../server/config');
const { runMigrations, splitSqlStatements } = require('../server/db/migrate');
const { getPool, closePool, preparePgQuery } = require('../server/db/pool');
const { createApp } = require('../server/app');
const { ClassifierService } = require('../server/services/classifier');
const { parseEntryIdFromInput } = require('../server/services/topicService');
const { startMockEksiServer } = require('../mock-eksi/server');

const extSelectors = require('../extension/selectors');
const extContent = require('../extension/content');
const extBackground = require('../extension/background');

describe('FAZ 6 — Mert Sözlük Üretim Güvenliği, Supabase (PG) Adaptörü, BYOK, Entry Lookup & Eklenti Bulut Köprüsü', () => {
  let mockEksi = null;
  let mockEksiUrl = '';
  let prodServer = null;
  let prodApiUrl = '';
  const capturedOverrideKeys = [];

  before(async () => {
    await runMigrations({ silent: true });
    const pool = getPool();
    await pool.query('DELETE FROM feed_snapshots');
    await pool.query('DELETE FROM entry_revisions');
    await pool.query('DELETE FROM entries');
    await pool.query('DELETE FROM topic_channels');
    await pool.query('DELETE FROM topics');

    mockEksi = await startMockEksiServer(0);
    mockEksiUrl = `http://127.0.0.1:${mockEksi.port}`;

    // BYOK overrideApiKey akışını gerçek dış API harcamadan doğrulamak için sarmalayıcı
    const testClassifier = new ClassifierService({ requestedProvider: 'mock' });
    const origClassify = testClassifier.classifyEntries.bind(testClassifier);
    testClassifier.classifyEntries = async (topicTitle, entries, opts = {}) => {
      if (opts.overrideApiKey) {
        capturedOverrideKeys.push(opts.overrideApiKey);
      }
      return origClassify(topicTitle, entries, { ...opts, overrideApiKey: '' });
    };

    const app = createApp({
      eksiBaseUrl: mockEksiUrl,
      classifier: testClassifier,
      isProduction: true,
      adminToken: 'super-secret-admin-token',
      enableRateLimit: true,
      rateLimitOverrides: {
        ingestPerMin: 2,
        lookupPerMin: 10
      }
    });

    await new Promise((resolve) => {
      prodServer = app.listen(0, () => {
        prodApiUrl = `http://127.0.0.1:${prodServer.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await getPool().query('DELETE FROM feed_snapshots').catch(() => {});
    if (prodServer) await new Promise((r) => prodServer.close(r));
    if (mockEksi?.server) await new Promise((r) => mockEksi.server.close(r));
    await closePool();
  });

  it('Supabase PostgreSQL adaptörü (?, IN(?), VALUES ?, literal ?) ve schema.pg.sql eksiksiz olmalı', () => {
    const q1 = preparePgQuery(
      `SELECT * FROM entries WHERE entry_id IN (?) AND content != 'neden?' AND score >= ?`,
      [[101, 102, 103], 7]
    );
    assert.equal(
      q1.text,
      `SELECT * FROM entries WHERE entry_id IN ($1, $2, $3) AND content != 'neden?' AND score >= $4`
    );
    assert.deepEqual(q1.values, [101, 102, 103, 7]);

    const q2 = preparePgQuery(`INSERT INTO entries (entry_id, content) VALUES ? ON CONFLICT DO NOTHING`, [
      [
        [1, 'a'],
        [2, 'b']
      ]
    ]);
    assert.equal(
      q2.text,
      `INSERT INTO entries (entry_id, content) VALUES ($1, $2), ($3, $4) ON CONFLICT DO NOTHING`
    );
    assert.deepEqual(q2.values, [1, 'a', 2, 'b']);

    const pgSchemaPath = path.resolve(__dirname, '..', 'server', 'db', 'schema.pg.sql');
    const stmts = splitSqlStatements(fs.readFileSync(pgSchemaPath, 'utf8'));
    assert.ok(stmts.length >= 8, 'schema.pg.sql tablo ve indeks ifadelerini içermeli');
    const raw = fs.readFileSync(pgSchemaPath, 'utf8');
    for (const tbl of ['topics', 'topic_channels', 'entries', 'entry_revisions']) {
      assert.ok(raw.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `${tbl} tablosu schema.pg.sql içinde olmalı`);
    }
  });

  it('Üretim modunda (isProduction=true) /api/runtime-config ve /api/sync anonim isteklere 403 vermeli, admin token ile açılmalı', async () => {
    const statusRes = await fetch(`${prodApiUrl}/api/status`);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.appName, 'Mert Sözlük');
    assert.equal(statusJson.isProduction, true);
    assert.equal(statusJson.supportsUserApiKey, true);

    const blockedRt = await fetch(`${prodApiUrl}/api/runtime-config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'mock' })
    });
    assert.equal(blockedRt.status, 403);

    const blockedSync = await fetch(`${prodApiUrl}/api/sync/gundem`, { method: 'POST' });
    assert.equal(blockedSync.status, 403);

    const blockedTestKey = await fetch(`${prodApiUrl}/api/runtime-config/test-gemini`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(blockedTestKey.status, 403);

    const allowedRt = await fetch(`${prodApiUrl}/api/runtime-config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': 'super-secret-admin-token'
      },
      body: JSON.stringify({ persist: false })
    });
    assert.equal(allowedRt.status, 200);
  });

  it('IP Rate Limiter 3. anonim ingest isteğini 429 ile durdurmalı; kendi BYOK anahtarını (X-User-Gemini-Key) gönderen kullanıcı sızdırmadan geçmeli', async () => {
    const payloadFor = (n) => ({
      url: `${mockEksiUrl}/mert-sozluk-test--9900${n}`,
      channel: 'teknoloji',
      topic: { eksiTopicId: 99000 + n, slug: `mert-sozluk-test`, title: `mert sözlük test ${n}` },
      entries: [
        {
          entryId: 880000 + n,
          author: 'mimar',
          date: '02.12.2026 19:00',
          content:
            'B-Tree indeksler ve deterministik sınıflandırma mimarisi sayesinde milisaniyede güvenilir karar verilir.',
          permalink: `${mockEksiUrl}/entry/${880000 + n}`
        }
      ]
    });

    // 1. ve 2. anonim istek geçer
    const r1 = await fetch(`${prodApiUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadFor(1))
    });
    assert.equal(r1.status, 200);

    const r2 = await fetch(`${prodApiUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadFor(2))
    });
    assert.equal(r2.status, 200);

    // 3. anonim istek IP rate limitine (2/dk) takılır -> 429
    const r3 = await fetch(`${prodApiUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadFor(3))
    });
    assert.equal(r3.status, 429);
    assert.ok(r3.headers.get('retry-after'), '429 yanıtında Retry-After header olmalı');

    // Kendi BYOK anahtarıyla gelen istek sunucu kotasını tüketmediği için geçer ve anahtar asla global config'e yazılmaz
    const fakeUserKey = 'AIzaSyTestUserScopedKey999999';
    const rByok = await fetch(`${prodApiUrl}/api/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Gemini-Key': fakeUserKey
      },
      body: JSON.stringify(payloadFor(4))
    });
    assert.equal(rByok.status, 200);
    assert.ok(capturedOverrideKeys.includes(fakeUserKey), 'BYOK anahtarı request-scoped iletilmeli');
    assert.notEqual(
      config.classifier.geminiApiKey,
      fakeUserKey,
      'Kullanıcı API anahtarı sunucu global config içine ASLA yazılmamalı'
    );
  });

  it('Entry No / Link sorgulama (/api/entries/lookup) arşivdekini <100ms döner, olmayan için eklenti köprüsü + örnekler sunar, serbest metni reddeder', async () => {
    assert.equal(parseEntryIdFromInput('#174829102'), 174829102);
    assert.equal(parseEntryIdFromInput('174829102'), 174829102);
    assert.equal(parseEntryIdFromInput('https://eksisozluk.com/entry/174829102'), 174829102);
    assert.equal(parseEntryIdFromInput('/entry/174829102?a=nice'), 174829102);
    assert.equal(parseEntryIdFromInput('serbest metin entry yapistirma'), null);

    // Serbest metin 400 ile reddedilmeli (yeni entry eklenmez!)
    const badRes = await fetch(
      `${prodApiUrl}/api/entries/lookup?q=${encodeURIComponent('buraya kendi entry metnimi yaziyorum')}`
    );
    assert.equal(badRes.status, 400);

    // Az önce kaydedilen #880001 arşivden önbellek hızıyla dönmeli
    const hitRes = await fetch(`${prodApiUrl}/api/entries/lookup?q=%23880001`);
    assert.equal(hitRes.status, 200);
    const hitJson = await hitRes.json();
    assert.equal(hitJson.found, true);
    assert.equal(hitJson.source, 'cache');
    assert.equal(hitJson.entry.entryId, 880001);
    assert.ok(hitJson.topic && hitJson.topic.eksiTopicId === 99001);

    // Olmayan bir entry ID için şeffaf Cloudflare/eklenti köprüsü yanıtı ve sampleEntries dönmeli
    const missRes = await fetch(
      `${prodApiUrl}/api/entries/lookup?q=${encodeURIComponent('https://eksisozluk.com/entry/999888777')}`
    );
    assert.equal(missRes.status, 200);
    const missJson = await missRes.json();
    assert.equal(missJson.found, false);
    assert.equal(missJson.entryId, 999888777);
    assert.equal(missJson.needsExtensionBridge, true);
    assert.ok(missJson.eksiEntryUrl.endsWith('/entry/999888777'));
    assert.ok(Array.isArray(missJson.sampleEntries) && missJson.sampleEntries.length > 0);
  });

  it('Chrome Eklentisi Render HTTPS adresini ve tekil /entry/<id> sayfasını desteklerken Ekşi/4000 adreslerini reddetmeli', () => {
    assert.equal(extBackground.isSafeLocalApiBase('https://mert-sozluk.onrender.com'), true);
    assert.equal(extBackground.isSafeLocalApiBase('http://localhost:3000'), true);
    assert.equal(extBackground.isSafeLocalApiBase('https://eksisozluk.com'), false);
    assert.equal(extBackground.isSafeLocalApiBase('https://beta.eksisozluk.com'), false);
    assert.equal(extBackground.isSafeLocalApiBase('http://localhost:4000'), false);

    // Tekil /entry/<id> DOM çıkarım doğrulaması
    const singleEntryHtml = `
      <!doctype html><html><body>
        <h1 id="title" data-id="777123" data-slug="yapay-zeka-mimarisi" data-title="yapay zeka mimarisi">
          <a href="/yapay-zeka-mimarisi--777123"><span itemprop="name">yapay zeka mimarisi</span></a>
        </h1>
        <ul id="entry-item-list">
          <li data-id="555444333" data-author="sistem_muhendisi">
            <div class="content">System-1 sınıflandırıcı sabit aday havuzundan olasılık seçerek milisaniyede karar verir.</div>
            <footer><a class="entry-date" href="/entry/555444333">02.12.2026 18:10</a><a class="entry-author">sistem_muhendisi</a></footer>
          </li>
        </ul>
      </body></html>
    `;
    const entryUrl = 'https://eksisozluk.com/entry/555444333';
    assert.equal(extSelectors.isAllowedPageUrl(entryUrl), true);

    const dom = new JSDOM(singleEntryHtml, { url: entryUrl });
    dom.window.SuzgecSelectors = extSelectors;
    const extracted = extContent.extractTopicFromDom(dom.window.document, entryUrl);
    assert.ok(extracted, 'Tekil /entry/<id> sayfasından başlık ve entry çıkarılmalı');
    assert.equal(extracted.topic.eksiTopicId, 777123);
    assert.equal(extracted.entries.length, 1);
    assert.equal(extracted.entries[0].entryId, 555444333);
    dom.window.close();
  });

  it('Kanal düzeltmesi: #hidden-channels menüsü yok sayılmalı, gerçek #topic-channels çoklu kanalları #yoğun ve ilgili kanallarda görünmeli', async () => {
    // Gerçek Ekşi DOM yapısı: üstte #hidden-channels (ilk link #teknoloji), içeride başlığın kendi kanalı #spor + #bilim
    const realEksiTopicHtml = `
      <!doctype html><html><body>
        <header>
          <ul id="hidden-channels">
            <li><a href="/basliklar/kanal/teknoloji">#teknoloji</a></li>
            <li><a href="/basliklar/kanal/ekonomi">#ekonomi</a></li>
          </ul>
        </header>
        <main>
          <h1 id="title" data-id="991234" data-slug="spor-fizyolojisi" data-title="spor fizyolojisi">
            <a href="/spor-fizyolojisi--991234"><span itemprop="name">spor fizyolojisi</span></a>
          </h1>
          <section id="topic-channels">
            <ul>
              <li><a href="/basliklar/kanal/spor">#spor</a></li>
              <li><a href="/basliklar/kanal/sa%C4%9Fl%C4%B1k">#sağlık</a></li>
            </ul>
          </section>
          <ul id="entry-item-list">
            <li data-id="99123401" data-author="fizyolog">
              <div class="content">Temel prensip olarak laktat eşiği ve aerobik kapasite optimizasyonu ölçülebilir parametrelerle akademik yayınlar ışığında planlanır.</div>
              <footer><a class="entry-date" href="/entry/99123401">02.12.2026 20:15</a><a class="entry-author">fizyolog</a></footer>
            </li>
          </ul>
        </main>
      </body></html>
    `;

    const topicUrl = `${mockEksiUrl}/spor-fizyolojisi--991234`;
    const dom = new JSDOM(realEksiTopicHtml, { url: topicUrl });
    dom.window.SuzgecSelectors = extSelectors;
    const extracted = extContent.extractTopicFromDom(dom.window.document, topicUrl);
    dom.window.close();

    assert.ok(extracted);
    assert.equal(extracted.channel, 'spor', '#hidden-channels içindeki teknoloji yerine gerçek #spor seçilmeli');
    assert.deepEqual(extracted.channels, ['spor', 'saglik'], 'Çoklu kanallar Türkçe normalizasyonla çıkarılmalı');

    // Birikimli çoklu kanal: başlık önce #ekonomi ile gelse bile sonra #spor + #saglik eklenince hepsi korunmalı!
    const fakeKey = 'AIzaSyChannelCorrectionTestKey123';
    const firstIngest = await fetch(`${prodApiUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Gemini-Key': fakeKey },
      body: JSON.stringify({ ...extracted, channel: 'ekonomi', channels: ['ekonomi'] })
    });
    assert.equal(firstIngest.status, 200);

    const secondIngest = await fetch(`${prodApiUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Gemini-Key': fakeKey },
      body: JSON.stringify(extracted)
    });
    assert.equal(secondIngest.status, 200);

    // #spor, #saglik, #ekonomi ve #yogun görünümlerinin hepsinde görünmeli (birikimli çoklu kanal!)
    const sporList = await (await fetch(`${prodApiUrl}/api/topics?channel=spor&minInfoRatio=0.5`)).json();
    const saglikList = await (await fetch(`${prodApiUrl}/api/topics?channel=saglik&minInfoRatio=0.5`)).json();
    const ekonomiList = await (await fetch(`${prodApiUrl}/api/topics?channel=ekonomi&minInfoRatio=0.5`)).json();
    const yogunList = await (await fetch(`${prodApiUrl}/api/topics?channel=yogun&minInfoRatio=0.5`)).json();

    assert.ok(sporList.topics.some((t) => t.eksiTopicId === 991234), '#spor kanalında görünmeli');
    assert.ok(saglikList.topics.some((t) => t.eksiTopicId === 991234), '#saglik kanalında görünmeli');
    assert.ok(ekonomiList.topics.some((t) => t.eksiTopicId === 991234), 'Önceki #ekonomi kanalı silinmeden korunmalı');
    assert.ok(yogunList.topics.some((t) => t.eksiTopicId === 991234), '#yoğun sayfasında görünmeli');
  });

  it('BYOK Sertleştirme: geçersiz ASCII dışı anahtar reddedilmeli ve bozuk BYOK anahtarında sunucu gerçek adaptörü öncelikli yedek olmalı', async () => {
    assert.equal(extBackground.isValidAsciiApiKey('AIzaSyValidKey1234567890'), true);
    assert.equal(extBackground.isValidAsciiApiKey('anahtarım: AIzaSy123'), false);
    assert.equal(extBackground.isValidAsciiApiKey('kisa'), false);

    // Sunucu tarafında çalışan gerçek bir adaptör varken bozuk kullanıcı anahtarı geldiğinde 'mock' yerine sunucu adaptörüne düşmeli
    const svc = new ClassifierService({ requestedProvider: 'mock' });
    let serverFallbackCalled = false;
    svc.adapter = {
      name: 'gemini',
      model: 'gemini-3.5-flash-lite',
      async classifyBatch(_title, entries) {
        serverFallbackCalled = true;
        const m = new Map();
        for (const e of entries) {
          m.set(Number(e.entryId), {
            category: 'bilgi',
            score: 8,
            probabilities: { bilgi: 0.85, mizah: 0.05, ironi: 0.05, yakinma: 0.05 },
            provider: 'gemini'
          });
        }
        return m;
      }
    };

    const origFetch = global.fetch;
    global.fetch = async () => ({
      ok: false,
      status: 400,
      async text() {
        return 'API key not valid. key=SECRET_USER_KEY_XYZ';
      }
    });

    try {
      const resMap = await svc.classifyEntries(
        'test başlığı',
        [{ entryId: 12345, content: 'Teknik analiz içeriği.' }],
        { overrideApiKey: 'AIzaSyBrokenUserKey12345' }
      );
      assert.equal(serverFallbackCalled, true, 'Bozuk BYOK anahtarında mock yerine sunucu Gemini adaptörü devreye girmeli');
      assert.equal(resMap.get(12345).provider, 'gemini');
      assert.ok(resMap.byokFallbackError, 'Eklentiye iletilmek üzere byokFallbackError üretilmeli');
      assert.equal(resMap.byokFallbackError.includes('AIzaSyBrokenUserKey12345'), false, 'Anahtar uyarı metnine sızmamalı');
    } finally {
      global.fetch = origFetch;
    }
  });

  it('Gerçek Ekşi kanal takibi: #topic-channels yokken #partial-index h2, referrer, debe/başıboşlar ve tüm 30 kanal eksiksiz çalışmalı', async () => {
    // 1) /api/status tam 9 ana + 2 özel akış (debe, başıboşlar) + 19 ekstra kanal = 30 öğe dönmeli
    const stRes = await fetch(`${prodApiUrl}/api/status`);
    assert.equal(stRes.status, 200);
    const stData = await stRes.json();
    assert.equal(stData.channels.length, 9);
    assert.equal(stData.specialFeeds.length, 2);
    assert.equal(stData.extraChannels.length, 19);
    assert.equal(stData.allChannels.length, 30);
    const slugs = new Set(stData.allChannels.map((c) => c.slug));
    for (const expected of ['gundem', 'debe', 'basiboslar', 'teknoloji', 'otomotiv', 'kripto', 'havacilik', 'eksi-sozluk', 'iliskiler']) {
      assert.ok(slugs.has(expected), `allChannels içinde ${expected} bulunmalı`);
    }

    // 2) /debe ve /basliklar/basiboslar allowlist'ten geçmeli
    assert.equal(extSelectors.isAllowedPageUrl('https://eksisozluk.com/debe'), true);
    assert.equal(extSelectors.isAllowedPageUrl('https://eksisozluk.com/basliklar/basiboslar'), true);

    // 3) Gerçek Ekşi (girişsiz): #topic-channels YOK, ama sol sütun başlığı (#partial-index h2) "#teknoloji"
    const noTopicChannelsHtml = `
      <!doctype html><html><body>
        <nav id="partial-index">
          <h2>#teknoloji <a class="refresh">↻</a></h2>
          <ul class="topic-list"><li><a href="/samsung-galaxy-s23-ultra--6871263">samsung galaxy s23 ultra</a></li></ul>
        </nav>
        <main>
          <h1 id="title" data-id="6871263" data-slug="samsung-galaxy-s23-ultra" data-title="samsung galaxy s23 ultra">
            <a href="/samsung-galaxy-s23-ultra--6871263"><span itemprop="name">samsung galaxy s23 ultra</span></a>
          </h1>
          <ul id="entry-item-list">
            <li data-id="687126301" data-author="donanimci">
              <div class="content">Snapdragon 8 Gen 2 mimarisi ve 200 MP sensör optik sabitleme performansı teknik ölçümlere göre batarya verimliliğini belirgin şekilde artırır.</div>
              <footer><a class="entry-date" href="/entry/687126301">02.12.2026 21:00</a><a class="entry-author">donanimci</a></footer>
            </li>
          </ul>
        </main>
      </body></html>
    `;
    const techTopicUrl = `${mockEksiUrl}/samsung-galaxy-s23-ultra--6871263`;
    const domSidebar = new JSDOM(noTopicChannelsHtml, { url: techTopicUrl });
    domSidebar.window.SuzgecSelectors = extSelectors;
    const extractedSidebar = extContent.extractTopicFromDom(domSidebar.window.document, techTopicUrl);
    domSidebar.window.close();
    assert.ok(extractedSidebar);
    assert.equal(extractedSidebar.channel, 'teknoloji', 'Sol sütundaki #teknoloji başlığı kanalı doğru tespit etmeli');

    // 4) Girişsiz Ekşi'de sol sütun varsayılan "gündem"e dönse bile document.referrer /basliklar/kanal/otomotiv veya /debe ise onu korumalı!
    const referrerResetHtml = `
      <!doctype html><html><body>
        <nav id="partial-index"><h2>gündem</h2></nav>
        <main>
          <h1 id="title" data-id="778899" data-slug="elektrikli-arac-batarya-omru" data-title="elektrikli araç batarya ömrü">
            <a href="/elektrikli-arac-batarya-omru--778899"><span itemprop="name">elektrikli araç batarya ömrü</span></a>
          </h1>
          <ul id="entry-item-list">
            <li data-id="77889901" data-author="muhendis">
              <div class="content">LFP batarya kimyası döngü ömrü ve termal kararlılık açısından NMC hücrelere göre farklı şarj eğrileri ve kapasite koruma oranları sunar.</div>
              <footer><a class="entry-date" href="/entry/77889901">02.12.2026 21:15</a><a class="entry-author">muhendis</a></footer>
            </li>
          </ul>
        </main>
      </body></html>
    `;
    const autoTopicUrl = `${mockEksiUrl}/elektrikli-arac-batarya-omru--778899`;
    const domRef = new JSDOM(referrerResetHtml, {
      url: autoTopicUrl,
      referrer: `${mockEksiUrl}/basliklar/kanal/otomotiv`
    });
    domRef.window.SuzgecSelectors = extSelectors;
    const extractedRef = extContent.extractTopicFromDom(domRef.window.document, autoTopicUrl);
    domRef.window.close();
    assert.ok(extractedRef);
    assert.equal(extractedRef.channel, 'otomotiv', 'document.referrer içindeki /basliklar/kanal/otomotiv varsayılan gündem sol sütunundan öncelikli olmalı');

    // 5) DEBE referrer doğrulaması
    const domDebe = new JSDOM(referrerResetHtml, {
      url: autoTopicUrl,
      referrer: `${mockEksiUrl}/debe`
    });
    domDebe.window.SuzgecSelectors = extSelectors;
    const extractedDebe = extContent.extractTopicFromDom(domDebe.window.document, autoTopicUrl);
    domDebe.window.close();
    assert.equal(extractedDebe.channel, 'debe', 'DEBE sayfasından açılan başlık debe akışına atanmalı');

    // 6) Backend ingest + AI otomatik 27 kanal etiketleme (0 ekstra istek!)
    const fakeKey = 'AIzaSyRealChannelFixTestKey123';
    const firstGundem = await fetch(`${prodApiUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Gemini-Key': fakeKey },
      body: JSON.stringify({ ...extractedSidebar, channel: 'gundem', channels: ['gundem'] })
    });
    assert.equal(firstGundem.status, 200);
    const firstGundemJson = await firstGundem.json();
    assert.ok(
      Array.isArray(firstGundemJson.aiChannels) && firstGundemJson.aiChannels.includes('teknoloji'),
      'Gündemden gelen Samsung başlığı 0 ekstra istekle AI tarafından #teknoloji etiketlenmeli'
    );

    const autoIngest = await fetch(`${prodApiUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Gemini-Key': fakeKey },
      body: JSON.stringify(extractedRef)
    });
    assert.equal(autoIngest.status, 200);

    const techFeed = await (await fetch(`${prodApiUrl}/api/topics?channel=teknoloji&minInfoRatio=0.5`)).json();
    const otomotivFeed = await (await fetch(`${prodApiUrl}/api/topics?channel=otomotiv&minInfoRatio=0.5`)).json();
    const yogunFeed = await (await fetch(`${prodApiUrl}/api/topics?channel=yogun&minInfoRatio=0.5`)).json();

    assert.ok(techFeed.topics.some((t) => t.eksiTopicId === 6871263), 'samsung galaxy s23 ultra #teknoloji kanalında görünmeli');
    assert.ok(otomotivFeed.topics.some((t) => t.eksiTopicId === 778899), 'Yeni #otomotiv kanalı başlığı kendi kanalında görünmeli');
    assert.ok(yogunFeed.topics.some((t) => t.eksiTopicId === 6871263), '#yoğun sayfası tüm kanalları göstermeli');
    assert.ok(yogunFeed.topics.some((t) => t.eksiTopicId === 778899), '#yoğun sayfası #otomotiv başlığını da göstermeli');
  });

  it('Hibrit Mimari: Canlı Gündem snapshot düşme, Sayfa-2 koruma, kanal snapshot birikimi ve DEBE entry akışı (/api/debe) eksiksiz çalışmalı', async () => {
    // 1) A kişisi Ekşi Gündem (sayfa 1) açar: 6871263 (#1) ve 778899 (#2) gündemdedir
    const gundemDom1Html = `
      <!doctype html><html><body>
        <nav id="partial-index">
          <h2>gündem</h2>
          <ul class="topic-list">
            <li><a href="/samsung-galaxy-s23-ultra--6871263">samsung galaxy s23 ultra <small>120</small></a></li>
            <li><a href="/elektrikli-arac-batarya-omru--778899">elektrikli araç batarya ömrü <small>85</small></a></li>
          </ul>
        </nav>
      </body></html>
    `;
    const gundemUrl = `${mockEksiUrl}/basliklar/gundem`;
    const domG1 = new JSDOM(gundemDom1Html, { url: gundemUrl });
    domG1.window.SuzgecSelectors = extSelectors;
    const snapG1 = extContent.extractFeedSnapshotFromDom(domG1.window.document, gundemUrl);
    domG1.window.close();

    assert.ok(snapG1);
    assert.equal(snapG1.feed, 'gundem');
    assert.equal(snapG1.page, 1);
    assert.equal(snapG1.items.length, 2);
    assert.equal(snapG1.items[0].title, 'samsung galaxy s23 ultra');

    const resSnap1 = await fetch(`${prodApiUrl}/api/feed-snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapG1)
    });
    assert.equal(resSnap1.status, 200);

    const gundem1 = await (await fetch(`${prodApiUrl}/api/topics?channel=gundem&minInfoRatio=0.5`)).json();
    assert.equal(gundem1.snapshot.hasSnapshot, true);
    assert.equal(gundem1.snapshot.totalInFeed, 2);
    assert.deepEqual(
      gundem1.topics.map((t) => t.eksiTopicId),
      [6871263, 778899],
      'Canlı gündem Ekşi sırasıyla gelmeli'
    );

    // 2) Sayfa 2 (?p=2) snapshot'ı 1. sayfadaki canlı gündemi EZMEMELİ!
    const resPage2 = await fetch(`${prodApiUrl}/api/feed-snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: `${gundemUrl}?p=2`,
        feed: 'gundem',
        page: 2,
        items: [{ rank: 1, itemType: 'topic', eksiTopicId: 991234, title: 'spor fizyolojisi', href: '/spor-fizyolojisi--991234' }]
      })
    });
    assert.equal(resPage2.status, 200);
    const page2Json = await resPage2.json();
    assert.equal(page2Json.replaced, false, 'Sayfa 2 ana gündem snapshotını ezmemeli');

    // 3) 5 dk sonra B kişisi Ekşi Gündem'e girer: 6871263 gündemden DÜŞMÜŞ, yerine 991234 gelmiştir!
    const resSnap2 = await fetch(`${prodApiUrl}/api/feed-snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: gundemUrl,
        feed: 'gundem',
        page: 1,
        items: [
          { rank: 1, itemType: 'topic', eksiTopicId: 991234, title: 'spor fizyolojisi', href: '/spor-fizyolojisi--991234' },
          { rank: 2, itemType: 'topic', eksiTopicId: 778899, title: 'elektrikli araç batarya ömrü', href: '/elektrikli-arac-batarya-omru--778899' }
        ]
      })
    });
    assert.equal(resSnap2.status, 200);

    const gundem2 = await (await fetch(`${prodApiUrl}/api/topics?channel=gundem&minInfoRatio=0.5`)).json();
    assert.deepEqual(
      gundem2.topics.map((t) => t.eksiTopicId),
      [991234, 778899],
      'Gündemden düşen 6871263 anında #gündem sekmesinden kalkmalı'
    );

    // Düşen 6871263 hâlâ #yoğun ve #teknoloji kanallarında durmaya devam etmeli!
    const yogunAfter = await (await fetch(`${prodApiUrl}/api/topics?channel=yogun&minInfoRatio=0.5`)).json();
    const techAfter = await (await fetch(`${prodApiUrl}/api/topics?channel=teknoloji&minInfoRatio=0.5`)).json();
    assert.ok(yogunAfter.topics.some((t) => t.eksiTopicId === 6871263), 'Düşen başlık #yoğun arşivinde kalmalı');
    assert.ok(techAfter.topics.some((t) => t.eksiTopicId === 6871263), 'Düşen başlık #teknoloji kanalında kalmalı');

    // 4) Bir kullanıcı #ekonomi sol sütununu açınca 778899 otomatik #ekonomi kanalına da eklenmeli (eski #otomotiv silinmeden!)
    const resEkonSnap = await fetch(`${prodApiUrl}/api/feed-snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: `${mockEksiUrl}/basliklar/kanal/ekonomi`,
        feed: 'ekonomi',
        page: 1,
        items: [
          { rank: 1, itemType: 'topic', eksiTopicId: 778899, title: 'elektrikli araç batarya ömrü', href: '/elektrikli-arac-batarya-omru--778899' }
        ]
      })
    });
    assert.equal(resEkonSnap.status, 200);
    const ekonFeed = await (await fetch(`${prodApiUrl}/api/topics?channel=ekonomi&minInfoRatio=0.5`)).json();
    const autoFeedStill = await (await fetch(`${prodApiUrl}/api/topics?channel=otomotiv&minInfoRatio=0.5`)).json();
    assert.ok(ekonFeed.topics.some((t) => t.eksiTopicId === 778899), 'Kanal snapshotı 778899 başlığını #ekonomi kanalına da bağlamalı');
    assert.ok(autoFeedStill.topics.some((t) => t.eksiTopicId === 778899), 'Eski #otomotiv kanalı silinmeden korunmalı');

    // 5) DEBE sol sütun snapshot'ı -> /api/debe doğrudan entry'leri (yüksek bilgi + bekleyen DEBE öğeleri) Ekşi sırasıyla dönmeli!
    const debeHtml = `
      <!doctype html><html><body>
        <nav id="partial-index">
          <h2>dünün en beğenilen entry'leri</h2>
          <ul class="topic-list">
            <li><a href="/entry/687126301">samsung galaxy s23 ultra</a></li>
            <li><a href="/entry/77889901">elektrikli araç batarya ömrü</a></li>
            <li><a href="/entry/999000111">henuz incelenmemis debe basligi</a></li>
          </ul>
        </nav>
      </body></html>
    `;
    const debeUrl = `${mockEksiUrl}/debe`;
    const domDebeSnap = new JSDOM(debeHtml, { url: debeUrl });
    domDebeSnap.window.SuzgecSelectors = extSelectors;
    const debeSnap = extContent.extractFeedSnapshotFromDom(domDebeSnap.window.document, debeUrl);
    domDebeSnap.window.close();

    assert.ok(debeSnap);
    assert.equal(debeSnap.feed, 'debe');
    assert.equal(debeSnap.items.length, 3);
    assert.equal(debeSnap.items[0].itemType, 'entry');
    assert.equal(debeSnap.items[0].entryId, 687126301);

    const resDebeSnap = await fetch(`${prodApiUrl}/api/feed-snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(debeSnap)
    });
    assert.equal(resDebeSnap.status, 200);

    const debeRes = await (await fetch(`${prodApiUrl}/api/debe`)).json();
    assert.equal(debeRes.ok, true);
    assert.equal(debeRes.snapshot.hasSnapshot, true);
    assert.equal(debeRes.snapshot.totalInFeed, 3);
    assert.equal(debeRes.snapshot.analyzedInFeed, 2);
    assert.deepEqual(
      debeRes.entries.map((e) => e.entryId),
      [687126301, 77889901],
      'DEBE başlık yerine doğrudan yüksek bilgi puanlı entryleri Ekşi DEBE sırasıyla dönmeli'
    );
    assert.equal(debeRes.entries[0].rank, 1);
    assert.equal(debeRes.entries[1].rank, 2);
    assert.equal(debeRes.pendingItems.length, 1);
    assert.equal(debeRes.pendingItems[0].entryId, 999000111);
  });

  it('Çoklu Sağlayıcı BYOK (Gemini/Jev/OpenAI/Claude/Groq), Doğal Jev System-1, SSRF Koruması, Dinamik Motor Adı ve Alt Şerit', async () => {
    const http = require('http');
    const {
      detectProviderFromApiKey,
      isSafeExternalAiUrl,
      OpenAICompatibleClassifierAdapter,
      AnthropicClassifierAdapter
    } = require('../server/services/classifier');

    // 1) Anahtardan otomatik sağlayıcı algılama
    assert.equal(detectProviderFromApiKey('AIzaSyDemoKey123456789'), 'gemini');
    assert.equal(detectProviderFromApiKey('sk-ant-api03-DemoKey12345'), 'claude');
    assert.equal(detectProviderFromApiKey('gsk_DemoGroqKey123456789'), 'groq');
    assert.equal(detectProviderFromApiKey('sk-proj-DemoOpenAiKey12345'), 'openai');
    assert.equal(detectProviderFromApiKey('jev_DemoSystem1Key12345'), 'jev');
    assert.equal(detectProviderFromApiKey('custom-opaque-key-12345', 'jev'), 'jev');

    // 2) SSRF URL koruması
    assert.equal(isSafeExternalAiUrl('https://api.jev.ai/v1/classify', { allowLocalhost: false }), true);
    assert.equal(isSafeExternalAiUrl('http://169.254.169.254/latest/meta-data', { allowLocalhost: false }), false);
    assert.equal(isSafeExternalAiUrl('https://10.0.0.5/v1', { allowLocalhost: false }), false);
    assert.equal(isSafeExternalAiUrl('https://eksisozluk.com/api', { allowLocalhost: true }), false);

    // 3) OpenAI / Groq / Claude otomatik System-1 istek gövdeleri
    const openaiAdapter = new OpenAICompatibleClassifierAdapter({
      providerName: 'openai',
      apiKey: 'sk-test-1234567890'
    });
    const oaiBody = openaiAdapter.buildRequestBody('test başlık', [{ entryId: 1, content: 'test' }]);
    assert.equal(oaiBody.temperature, 0);
    assert.equal(oaiBody.response_format?.type, 'json_object');

    const openaiReasoning = new OpenAICompatibleClassifierAdapter({
      providerName: 'openai',
      apiKey: 'sk-test-1234567890',
      model: 'gpt-5-mini'
    });
    const oaiReasonBody = openaiReasoning.buildRequestBody('test başlık', [{ entryId: 1, content: 'test' }]);
    assert.equal(oaiReasonBody.reasoning_effort, 'minimal');
    assert.equal(oaiReasonBody.temperature, undefined);

    const claudeAdapter = new AnthropicClassifierAdapter({ apiKey: 'sk-ant-test-1234567890' });
    const claudeBody = claudeAdapter.buildRequestBody('test başlık', [{ entryId: 1, content: 'test' }]);
    assert.equal(claudeBody.temperature, 0);
    assert.equal(claudeBody.tool_choice?.name, 'submit_classification');

    // 4) Doğal Jev System-1 E2E testi (düşünme kısma ayarı OLMADAN sadece choice/score/topicChannels şeması!)
    let receivedJevBody = null;
    const mockJevServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        receivedJevBody = JSON.parse(raw || '{}');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            decisions: [
              {
                entryId: 1,
                choice: 'bilgi',
                score: 9,
                probabilities: { bilgi: 0.91, mizah: 0.03, ironi: 0.03, yakinma: 0.03 }
              }
            ],
            topicChannels: [{ topicTitle: 'veritabanı indeksleme mimarisi', channels: ['teknoloji'] }]
          })
        );
      });
    });

    await new Promise((resolve) => mockJevServer.listen(0, '127.0.0.1', resolve));
    const mockJevUrl = `http://127.0.0.1:${mockJevServer.address().port}/v1/classify`;
    try {
      const realClassifier = new ClassifierService({ requestedProvider: 'mock' });
      const testRes = await realClassifier.testUserApiConnection({
        apiKey: 'jev_test_secret_123456',
        provider: 'auto',
        apiUrl: mockJevUrl,
        isUserScoped: true
      });
      assert.equal(testRes.ok, true);
      assert.equal(testRes.provider, 'jev');
      assert.equal(testRes.providerLabel, 'Jev AI (System-1)');
      assert.equal(testRes.nativeSystem1, true);
      assert.equal(testRes.thinkingConfig, null, 'Jev doğal System-1 olduğu için thinkingConfig göndermemeli');
      assert.equal(testRes.sampleDecision.provider, 'jev');
      assert.equal(testRes.sampleDecision.category, 'bilgi');
      assert.equal(receivedJevBody.mode, 'system-1');
      assert.deepEqual(receivedJevBody.schema.choice, ['bilgi', 'mizah', 'ironi', 'yakinma']);
      assert.ok(Array.isArray(receivedJevBody.schema.topicChannels.choices));
      assert.equal(receivedJevBody.thinkingConfig, undefined);
    } finally {
      await new Promise((r) => mockJevServer.close(r));
    }

    // 5) Ortalanmış kanal barı + sayfanın en sağında Tüm Kanallar + kutu alt sağda DEBE/Başıboşlar doğrulaması
    const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const domHtml = new JSDOM(indexHtml);
    const channelNav = domHtml.window.document.querySelector('#channel-nav');
    const mainRow = domHtml.window.document.querySelector('.channel-bar-inner');
    const popoverFooter = domHtml.window.document.querySelector('#all-channels-popover .all-channels-popover-footer');
    assert.ok(mainRow.querySelector('#yogun-channel-btn'), '#yoğun ortalanmış kanal satırında olmalı');
    assert.ok(mainRow.querySelector('#channel-list'), 'Hızlı kanallar ortalanmış kanal satırında olmalı');
    assert.equal(mainRow.querySelector('#all-channels-toggle-btn'), null, 'Tüm Kanallar ortalanmış satırdan ayrı olarak sayfanın en sağında olmalı');
    assert.ok(channelNav.querySelector(':scope > #all-channels-toggle-btn'), 'Tüm Kanallar #channel-nav sağ kenarında olmalı');
    assert.equal(mainRow.querySelector('#special-feeds-list'), null, 'DEBE/Başıboşlar üst satırda değil açılır kutuda olmalı');
    assert.ok(popoverFooter.querySelector('[data-channel="debe"]'), 'DEBE Tüm Kanallar kutusu en alt sağda olmalı');
    assert.ok(popoverFooter.querySelector('[data-channel="basiboslar"]'), 'Başıboşlar Tüm Kanallar kutusu en alt sağda olmalı');
    assert.ok(domHtml.window.document.querySelector('.topbar-inner #install-ext-btn'), 'Eklentiyi Kur kutusu logo ile arama arasında yer almalı');
    const ghVisualLink = domHtml.window.document.querySelector('#install-ext-visual-link');
    assert.ok(ghVisualLink && ghVisualLink.getAttribute('href').includes('github.com/biroybil/mertsozluk/releases/latest'));
    domHtml.window.close();

    // 6) web-bridge.js güvenlik doğrulaması: anahtarı sayfaya sızdırmadan yalnızca motor adını aktarmalı
    const bridgeCode = fs.readFileSync(path.join(__dirname, '..', 'extension', 'web-bridge.js'), 'utf8');
    assert.equal(/\bfetch\s*\(|XMLHttpRequest|sendBeacon/.test(bridgeCode), false);
    assert.equal(extBackground.detectProviderFromKey('sk-ant-1234567890'), 'claude');
    assert.equal(extBackground.getProviderLabel('jev'), 'Jev AI (System-1)');
  });
});
