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

    // Önce yanlışlıkla 'teknoloji' olarak gelmiş gibi kaydet, sonra gerçek çıkarımla tekrar besle
    const fakeKey = 'AIzaSyChannelCorrectionTestKey123';
    const wrongIngest = await fetch(`${prodApiUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Gemini-Key': fakeKey },
      body: JSON.stringify({ ...extracted, channel: 'teknoloji', channels: ['teknoloji'] })
    });
    assert.equal(wrongIngest.status, 200);

    const correctedIngest = await fetch(`${prodApiUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Gemini-Key': fakeKey },
      body: JSON.stringify(extracted)
    });
    assert.equal(correctedIngest.status, 200);

    // #spor ve #saglik kanallarında ve #yogun görünümünde görünmeli; #teknoloji'den temizlenmiş olmalı!
    const sporList = await (await fetch(`${prodApiUrl}/api/topics?channel=spor&minInfoRatio=0.5`)).json();
    const saglikList = await (await fetch(`${prodApiUrl}/api/topics?channel=saglik&minInfoRatio=0.5`)).json();
    const yogunList = await (await fetch(`${prodApiUrl}/api/topics?channel=yogun&minInfoRatio=0.5`)).json();
    const tekList = await (await fetch(`${prodApiUrl}/api/topics?channel=teknoloji&minInfoRatio=0.5`)).json();

    assert.ok(sporList.topics.some((t) => t.eksiTopicId === 991234), '#spor kanalında görünmeli');
    assert.ok(saglikList.topics.some((t) => t.eksiTopicId === 991234), '#saglik kanalında görünmeli');
    assert.ok(yogunList.topics.some((t) => t.eksiTopicId === 991234), '#yoğun sayfasında görünmeli');
    assert.equal(
      tekList.topics.some((t) => t.eksiTopicId === 991234),
      false,
      'Eski yanlış #teknoloji kaydı temizlenmiş olmalı'
    );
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
});
