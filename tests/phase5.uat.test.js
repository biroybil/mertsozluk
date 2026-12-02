const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const { getPool, closePool } = require('../server/db/pool');
const { startServer } = require('../server/index');
const { buildSystem1ThinkingConfig, ClassifierService } = require('../server/services/classifier');
const { syncChannel } = require('../server/services/topicService');
const { startMockEksiServer } = require('../mock-eksi/server');
const extSelectors = require('../extension/selectors');
const extContent = require('../extension/content');
const extBackground = require('../extension/background');

describe('FAZ 5 — Kullanıcı Kabul Testi (E2E UAT): Tam Yaşam Döngüsü Doğrulaması', () => {
  let mockEksi = null;
  let suzgecServer = null;
  let mockEksiUrl = '';
  let apiUrl = '';

  before(async () => {
    const pool = getPool();
    await pool.query('DELETE FROM feed_snapshots').catch(() => {});
    await pool.query('DELETE FROM entries').catch(() => {});
    await pool.query('DELETE FROM topic_channels').catch(() => {});
    await pool.query('DELETE FROM topics').catch(() => {});

    mockEksi = await startMockEksiServer(0);
    mockEksiUrl = `http://127.0.0.1:${mockEksi.port}`;

    // Soğuk başlangıç (#3 autoSeedIfEmpty: true) dahil tam sunucu başlatma
    suzgecServer = await startServer({
      port: 0,
      eksiBaseUrl: mockEksiUrl,
      autoSeedIfEmpty: true
    });
    apiUrl = `http://127.0.0.1:${suzgecServer.port}`;

    global.chrome = {
      storage: {
        local: {
          async get(defaults) {
            return { ...defaults, enabled: true, apiBaseUrl: apiUrl };
          },
          async set() {}
        }
      },
      runtime: {
        lastError: null,
        sendMessage(message, cb) {
          extBackground
            .handleRuntimeMessage(message)
            .then((res) => cb(res))
            .catch((err) => cb({ ok: false, error: err.message }));
        }
      }
    };
  });

  after(async () => {
    delete global.chrome;
    if (suzgecServer?.server) {
      await new Promise((r) => suzgecServer.server.close(r));
    }
    if (mockEksi?.server) {
      await new Promise((r) => mockEksi.server.close(r));
    }
    await closePool();
  });

  it('UAT-1: Soğuk başlangıç sonrası 9 kanalın tamamı yüksek yoğunluklu kürasyon akışına hazır olmalı', async () => {
    const status = await (await fetch(`${apiUrl}/api/status`)).json();
    assert.equal(status.ok, true);
    assert.equal(status.channels.length, 9);

    for (const ch of status.channels) {
      const feed = await (await fetch(`${apiUrl}/api/topics?channel=${ch.slug}&minInfoRatio=0.5`)).json();
      assert.ok(feed.topics.length >= 3, `${ch.slug} kanalında en az 3 yüksek yoğunluklu başlık bulunmalı`);
      assert.ok(feed.topics.every((t) => t.infoRatio >= 0.5));
    }
  });

  it('UAT-2: Gerçek Ekşi DOM sayfasından pasif eklentiyle beslenen yeni Türkçe başlık anında Web Okuyucuda aranıp filtrelenebilmeli', async () => {
    const simulatedEksiUrl = 'https://eksisozluk.com/rust-odunc-alma-denetleyicisi-ve-bellek-guvenligi--91055';
    const simulatedEksiHtml = `
      <!DOCTYPE html>
      <html lang="tr">
      <body>
        <nav id="sub-navigation"><ul><li><a class="active" data-channel="teknoloji" href="/basliklar/kanal/teknoloji">#teknoloji</a></li></ul></nav>
        <aside id="index-section">
          <ul class="topic-list">
            <li><a href="/rust-odunc-alma-denetleyicisi-ve-bellek-guvenligi--91055">rust ödünç alma denetleyicisi ve bellek güvenliği <small>3</small></a></li>
          </ul>
        </aside>
        <main id="content-body">
          <h1 id="title" data-id="91055" data-title="rust ödünç alma denetleyicisi ve bellek güvenliği" data-slug="rust-odunc-alma-denetleyicisi-ve-bellek-guvenligi">
            <a href="/rust-odunc-alma-denetleyicisi-ve-bellek-guvenligi--91055"><span itemprop="name">rust ödünç alma denetleyicisi ve bellek güvenliği</span></a>
          </h1>
          <ul id="entry-item-list">
            <li data-id="980001" data-author="derleyici_notu">
              <div class="content">temel prensip olarak derleme zamanında sahiplik (ownership) ve yaşam süresi kurallarını doğrulayarak çöp toplayıcıya ihtiyaç duymadan bellek güvenliğini standartlaştırır.</div>
              <footer><a class="entry-date" href="/entry/980001">30.11.2026 21:00</a><a class="entry-author" href="/biri/derleyici-notu">derleyici_notu</a></footer>
            </li>
            <li data-id="980002" data-author="sistem_mimari">
              <div class="content">teknik literatürde veri yarışlarını (data race) tip sistemi düzeyinde engelleyen yaklaşımıyla eşzamanlı sistemlerde ölçülebilir kararlılık optimizasyonu sağlar.</div>
              <footer><a class="entry-date" href="/entry/980002">30.11.2026 21:05</a><a class="entry-author" href="/biri/sistem-mimari">sistem_mimari</a></footer>
            </li>
            <li data-id="980003" data-author="gece_kodcusu">
              <div class="content">ilk hafta derleyiciyle kavga ettirip ikinci hafta kahkaha attıran tatlı bir öğrenme eğrisine sahip eğlenceli geyik konusu ahaha.</div>
              <footer><a class="entry-date" href="/entry/980003">30.11.2026 21:12</a><a class="entry-author" href="/biri/gece-kodcusu">gece_kodcusu</a></footer>
            </li>
          </ul>
        </main>
      </body>
      </html>
    `;

    // 1) Eklenti yeni Ekşi sayfasını pasif olarak okur ve sol sütuna rozeti basar
    const eksiDom = new JSDOM(simulatedEksiHtml, { url: simulatedEksiUrl });
    eksiDom.window.SuzgecSelectors = extSelectors;
    await extContent.runPassiveCycle(eksiDom.window.document, simulatedEksiUrl);

    const sidebarBadge = eksiDom.window.document.querySelector('.suzgec-ratio-badge[data-topic-id="91055"]');
    assert.ok(sidebarBadge, 'Yeni beslenen başlığın yanına canlı oran rozeti basılmalı');
    assert.equal(sidebarBadge.textContent, '%67 Bilgi');
    eksiDom.window.close();

    // 2) Kullanıcı Süzgeç AI Web uygulamasında Türkçe karakterlerle ("ödünç alma") arama yapar
    const searchRes = await (await fetch(`${apiUrl}/api/search?q=${encodeURIComponent('ödünç alma')}&mode=full`)).json();
    assert.equal(searchRes.highDensity.length, 1);
    assert.equal(searchRes.highDensity[0].eksiTopicId, 91055);

    // 3) Okuyucu API'sinden "bilgi" filtreli yorumları çeker
    const readerData = await (
      await fetch(`${apiUrl}/api/topics/91055/entries?categories=bilgi&mode=OR&minScore=7`)
    ).json();
    assert.equal(readerData.totalCount, 3);
    assert.equal(readerData.matchedCount, 2);
    assert.ok(readerData.entries.every((e) => e.category === 'bilgi' && e.score >= 7));
  });

  it('UAT-3: Gemini System-1 thinkingConfig eşlemesi ve canlı Gerçek <-> Mock mod geçişi yeniden başlatmasız çalışmalı', async () => {
    assert.deepEqual(buildSystem1ThinkingConfig('gemini-3.5-flash-lite'), { thinkingLevel: 'MINIMAL' });
    assert.deepEqual(buildSystem1ThinkingConfig('gemini-3.1-flash-lite'), { thinkingLevel: 'MINIMAL' });
    assert.deepEqual(buildSystem1ThinkingConfig('gemini-2.5-flash-lite'), { thinkingBudget: 0 });

    const rtInitial = await (await fetch(`${apiUrl}/api/runtime-config`)).json();
    assert.equal(rtInitial.ok, true);

    // Geçici sahte anahtar ile Gerçek moda geçiş (persist: false -> .env kirletilmez)
    const switchReal = await (
      await fetch(`${apiUrl}/api/runtime-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          persist: false,
          preset: 'real',
          geminiApiKey: 'AIzaTestDummyKey123456',
          geminiModel: 'gemini-3.5-flash-lite'
        })
      })
    ).json();

    assert.equal(switchReal.preset, 'real');
    assert.equal(switchReal.eksiSource, 'real');
    assert.equal(switchReal.classifier.activeProvider, 'gemini');
    assert.equal(switchReal.classifier.model, 'gemini-3.5-flash-lite');

    // Tek tıkla tekrar Mock moduna geri dönüş
    const switchMock = await (
      await fetch(`${apiUrl}/api/runtime-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          persist: false,
          preset: 'mock',
          geminiApiKey: ''
        })
      })
    ).json();

    assert.equal(switchMock.preset, 'mock');
    assert.equal(switchMock.eksiSource, 'mock');
    assert.equal(switchMock.classifier.activeProvider, 'mock');

    // Aktif motorla başlığı yeniden sınıflandırma ucu çalışmalı
    const reclassRes = await (
      await fetch(`${apiUrl}/api/topics/91055/reclassify`, { method: 'POST' })
    ).json();
    assert.equal(reclassRes.ok, true);
    assert.equal(reclassRes.reclassifiedCount, 3);
  });

  it('UAT-4: Sonsuz döngü, rozet öz-tetikleme, gerçek Ekşi toplu tarama ve dakikalık AI kota devre kesici kalkanları doğrulamalı', async () => {
    // 1) Aynı sayfa üzerinde eklenti 2. kez çalıştırıldığında SIFIR tekrarlı köprü mesajı atmalı
    let callCount = 0;
    const prevChrome = global.chrome;
    global.chrome = {
      ...prevChrome,
      runtime: {
        lastError: null,
        sendMessage(msg, cb) {
          callCount += 1;
          prevChrome.runtime.sendMessage(msg, cb);
        }
      }
    };

    const html = `
      <!DOCTYPE html><html lang="tr"><body>
        <aside id="index-section"><ul class="topic-list"><li><a href="/test-baslik--91055">test başlık</a></li></ul></aside>
        <main><h1 id="title" data-id="91055" data-title="rust ödünç alma denetleyicisi ve bellek güvenliği"><span>rust</span></h1>
          <ul id="entry-item-list"><li data-id="980001"><div class="content">içerik</div></li></ul>
        </main>
      </body></html>`;
    const loopDom = new JSDOM(html, { url: 'https://eksisozluk.com/test-baslik--91055' });
    loopDom.window.SuzgecSelectors = extSelectors;

    await extContent.runPassiveCycle(loopDom.window.document, 'https://eksisozluk.com/test-baslik--91055');
    const firstPassCalls = callCount;
    assert.equal(firstPassCalls, 2, 'İlk geçişte tam 1 ingest + 1 lookup yapılmalı');

    await extContent.runPassiveCycle(loopDom.window.document, 'https://eksisozluk.com/test-baslik--91055');
    assert.equal(callCount, firstPassCalls, 'Aynı DOM üzerinde 2. geçişte SIFIR istek atılmalı');

    // 2) Rozet içine TextNode yazılması öz-tetikleme sayılmalı (sonsuz MutationObserver döngüsü önlenmeli)
    const badgeEl = loopDom.window.document.querySelector('.suzgec-ratio-badge');
    assert.ok(badgeEl);
    const fakeTextNode = loopDom.window.document.createTextNode('%70 Bilgi');
    badgeEl.appendChild(fakeTextNode);
    assert.equal(
      extContent.hasTopicLinkAdded([
        { target: badgeEl, addedNodes: [fakeTextNode], removedNodes: [] }
      ]),
      false,
      'Rozet metin güncellemeleri MutationObserver araması tetiklememeli'
    );

    loopDom.window.close();
    global.chrome = prevChrome;

    // 3) Gerçek eksisozluk.com adresine arka plan toplu kanal taraması kesin olarak reddedilmeli (403)
    await assert.rejects(
      () => syncChannel('gundem', { baseUrl: 'https://eksisozluk.com' }),
      (err) => err.statusCode === 403
    );

    // 4) Dakikalık AI istek tavanı (ör. dakikada maks 2 istek) 3. çağrıda devre kesiciyi açmalı
    const guardedSvc = new ClassifierService(
      { requestedProvider: 'gemini', geminiApiKey: 'dummy', geminiModel: 'gemini-3.5-flash-lite' },
      { maxAiCallsPerMinute: 2, maxEntriesPerClassifyCall: 10, cooldownOn429Ms: 5000 }
    );
    guardedSvc.checkAndConsumeExternalQuota();
    guardedSvc.checkAndConsumeExternalQuota();
    assert.throws(
      () => guardedSvc.checkAndConsumeExternalQuota(),
      (err) => err.code === 'AI_RATE_CAP_REACHED' && err.statusCode === 429
    );
  });

  it('UAT-5: Gerçek eksisozluk.com çoklu .topic-item kanal akışını tek toplu SUZGEC_INGEST_BATCH ile birbirine karıştırmadan beslemeli', async () => {
    const streamHtml = `
      <!DOCTYPE html><html lang="tr"><body>
        <aside id="partial-index">
          <ul class="topic-list">
            <li><a href="/linux-cekirdek-modulu-derleme-rehberi--92001">linux çekirdek modülü derleme rehberi</a></li>
            <li><a href="/postgresql-index-bakimi-ve-vacuum--92002">postgresql index bakımı ve vacuum</a></li>
          </ul>
        </aside>
        <div id="topic">
          <div class="topic-item">
            <h1 id="title" data-id="92001" data-title="linux çekirdek modülü derleme rehberi">
              <a href="/linux-cekirdek-modulu-derleme-rehberi--92001"><span>linux çekirdek modülü derleme rehberi</span></a>
            </h1>
            <ul id="entry-item-list">
              <li data-id="990101">
                <div class="content">Makefile içinde KDIR=/lib/modules/$(uname -r)/build tanımı ile modül teknik olarak derlenir ve insmod ile test edilir.</div>
                <footer><a class="entry-author">kerneldev</a><a class="entry-date" href="/entry/990101">30.11.2026</a></footer>
              </li>
            </ul>
          </div>
          <div class="topic-item">
            <h1 id="title" data-id="92002" data-title="postgresql index bakimi ve vacuum">
              <a href="/postgresql-index-bakimi-ve-vacuum--92002"><span>postgresql index bakimi ve vacuum</span></a>
            </h1>
            <ul id="entry-item-list">
              <li data-id="990201">
                <div class="content">B-tree indeks şişmesini önlemek için autovacuum_vacuum_scale_factor parametresi büyük tablolarda 0.02 seviyesine çekilmelidir.</div>
                <footer><a class="entry-author">dbadmin</a><a class="entry-date" href="/entry/990201">30.11.2026</a></footer>
              </li>
            </ul>
          </div>
        </div>
      </body></html>`;

    const streamUrl = 'https://eksisozluk.com/basliklar/kanal/teknoloji';
    const streamDom = new JSDOM(streamHtml, { url: streamUrl });
    streamDom.window.SuzgecSelectors = extSelectors;

    await extContent.runPassiveCycle(streamDom.window.document, streamUrl);

    const badges = streamDom.window.document.querySelectorAll('.suzgec-ratio-badge');
    assert.equal(badges.length, 2, 'Her iki kanal akışı başlığı da beslenip sol menüde rozetlenmeli');

    const t1 = await (await fetch(`${apiUrl}/api/topics/92001/entries`)).json();
    const t2 = await (await fetch(`${apiUrl}/api/topics/92002/entries`)).json();
    assert.equal(t1.topic.channel, 'teknoloji');
    assert.equal(t1.totalCount, 1);
    assert.equal(t2.topic.channel, 'teknoloji');
    assert.equal(t2.totalCount, 1);

    streamDom.window.close();
  });

  it('UAT-6: Yorum sürümleme (entry_revisions), <%15 küçük düzeltmede 0 AI maliyeti, >=%15 değişimde yeniden puanlama ve Okuyucu geçmiş paneli doğrulanmalı', async () => {
    const topicUrl = 'https://eksisozluk.com/docker-ag-yalitimi-ve-iptables-kurallari--93010';
    const v1Content =
      'Docker bridge ağında konteynerler arası yalıtım sağlamak için icc=false parametresi ve özel iptables DOCKER-USER zinciri teknik olarak yapılandırılmalıdır.';

    const getBatchCalls = async () => {
      const st = await (await fetch(`${apiUrl}/api/status`)).json();
      return st.classifier.stats.batchCalls;
    };

    const calls0 = await getBatchCalls();

    // 1) İlk besleme: 1 AI batch çağrısı harcar, bilgi olarak kaydedilir
    const r1 = await (
      await fetch(`${apiUrl}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: topicUrl,
          channel: 'teknoloji',
          topic: {
            eksiTopicId: 93010,
            slug: 'docker-ag-yalitimi-ve-iptables-kurallari',
            title: 'docker ağ yalıtımı ve iptables kuralları'
          },
          entries: [
            {
              entryId: 993001,
              author: 'netadmin',
              date: '01.12.2026 09:00',
              content: v1Content,
              permalink: 'https://eksisozluk.com/entry/993001'
            }
          ]
        })
      })
    ).json();

    const calls1 = await getBatchCalls();
    assert.equal(r1.newEntriesClassified, 1);
    assert.equal(calls1 - calls0, 1, 'İlk besleme 1 AI çağrısı yapmalı');
    assert.equal(r1.topic.infoRatio, 1, 'İlk sürüm %100 Bilgi olmalı');

    // 2) Birebir aynı metinle tekrar besleme: SHA-256 eşleşir -> 0 AI çağrısı, 0 revizyon!
    const rSame = await (
      await fetch(`${apiUrl}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: topicUrl,
          channel: 'teknoloji',
          topic: {
            eksiTopicId: 93010,
            slug: 'docker-ag-yalitimi-ve-iptables-kurallari',
            title: 'docker ağ yalıtımı ve iptables kuralları'
          },
          entries: [
            {
              entryId: 993001,
              author: 'netadmin',
              date: '01.12.2026 09:00',
              content: `  ${v1Content}  `,
              permalink: 'https://eksisozluk.com/entry/993001'
            }
          ]
        })
      })
    ).json();

    const calls2 = await getBatchCalls();
    assert.equal(rSame.cachedEntriesSkipped, 1);
    assert.equal(rSame.minorEditsUpdated, 0);
    assert.equal(rSame.significantEditsReclassified, 0);
    assert.equal(calls2 - calls1, 0, 'Aynı içerikte 0 AI çağrısı yapılmalı');

    // 3) Küçük imla düzeltmesi (<%15 fark): Eski sürüm arşivlenir ama 0 AI çağrısı harcanır!
    const v2MinorTypo = v1Content.replace('yapılandırılmalıdır.', 'yapılandırılır.');
    const rMinor = await (
      await fetch(`${apiUrl}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: topicUrl,
          channel: 'teknoloji',
          topic: {
            eksiTopicId: 93010,
            slug: 'docker-ag-yalitimi-ve-iptables-kurallari',
            title: 'docker ağ yalıtımı ve iptables kuralları'
          },
          entries: [
            {
              entryId: 993001,
              author: 'netadmin',
              date: '01.12.2026 09:00 ~ 09:12',
              content: v2MinorTypo,
              permalink: 'https://eksisozluk.com/entry/993001'
            }
          ]
        })
      })
    ).json();

    const calls3 = await getBatchCalls();
    assert.equal(rMinor.minorEditsUpdated, 1, 'Küçük düzeltme minorEditsUpdated olarak işlenmeli');
    assert.equal(rMinor.significantEditsReclassified, 0);
    assert.equal(calls3 - calls2, 0, 'Küçük imla düzeltmesinde SIFIR AI çağrısı harcanmalı');

    // 4) Büyük içerik değişimi / entry boşaltma (>=%15 fark): Eski hal arşivlenir ve yeniden puanlanır!
    const v3WipedToComplaint =
      'edit: silindi. sabahtan beri berbat ötesi kesintilerden bıktık usandık rezalet resmen mağdur ediliyoruz şikayetçiyim.';
    const rMajor = await (
      await fetch(`${apiUrl}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: topicUrl,
          channel: 'teknoloji',
          topic: {
            eksiTopicId: 93010,
            slug: 'docker-ag-yalitimi-ve-iptables-kurallari',
            title: 'docker ağ yalıtımı ve iptables kuralları'
          },
          entries: [
            {
              entryId: 993001,
              author: 'netadmin',
              date: '01.12.2026 09:00 ~ 09:40',
              content: v3WipedToComplaint,
              permalink: 'https://eksisozluk.com/entry/993001'
            }
          ]
        })
      })
    ).json();

    const calls4 = await getBatchCalls();
    assert.equal(rMajor.significantEditsReclassified, 1, '>=%15 değişimde yeniden sınıflandırılmalı');
    assert.equal(calls4 - calls3, 1, 'Anlamlı değişimde tam 1 AI çağrısı yapılmalı');
    assert.equal(rMajor.topic.infoRatio, 0, 'Entry yakınmaya dönüştüğü için başlık bilgi oranı 0 olmalı');

    // 5) GET /api/entries/993001/revisions her 2 eski sürümü de eksiksiz döndürmeli
    const revApi = await (await fetch(`${apiUrl}/api/entries/993001/revisions`)).json();
    assert.equal(revApi.ok, true);
    assert.equal(revApi.entry.revisionCount, 2);
    assert.equal(revApi.entry.category, 'yakinma');
    assert.equal(revApi.revisions.length, 2);
    assert.equal(revApi.revisions[0].revisionNo, 2);
    assert.equal(revApi.revisions[0].reclassified, true);
    assert.equal(revApi.revisions[0].previousCategory, 'bilgi');
    assert.equal(revApi.revisions[0].previousContent, v2MinorTypo);
    assert.equal(revApi.revisions[1].revisionNo, 1);
    assert.equal(revApi.revisions[1].reclassified, false);
    assert.equal(revApi.revisions[1].previousContent, v1Content);

    // 6) Web Okuyucu arayüzünde "Düzenlenmiş (2 eski sürüm)" rozeti ve açılır geçmiş paneli çalışmalı
    const rawHtml = await (await fetch(`${apiUrl}/`)).text();
    const appJsCode = await (await fetch(`${apiUrl}/app.js`)).text();
    const inlineHtml = rawHtml.replace('<script src="/app.js"></script>', '');

    const webDom = new JSDOM(inlineHtml, {
      url: `${apiUrl}/`,
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(win) {
        win.fetch = (input, init) => {
          const u = typeof input === 'string' && input.startsWith('/') ? `${apiUrl}${input}` : input;
          return fetch(u, init);
        };
      }
    });

    webDom.window.eval(appJsCode);
    await webDom.window.__suzgecApp.ready;
    await webDom.window.__suzgecApp.openReader(93010);

    const revBtn = webDom.window.document.querySelector('.rev-badge-btn');
    assert.ok(revBtn, 'Okuyucuda Düzenlenmiş rozeti görünmeli');
    assert.match(revBtn.textContent, /2 eski sürüm/);

    revBtn.click();
    await new Promise((r) => setTimeout(r, 80));

    const renderedRevs = webDom.window.document.querySelectorAll('.rev-item');
    assert.equal(renderedRevs.length, 2, 'Tıklanınca her iki geçmiş sürüm kutusu açılmalı');
    assert.match(webDom.window.document.querySelector('.entry-revisions-panel').textContent, /DOCKER-USER/);

    webDom.window.close();
  });

  it('UAT-7: Verimlilik ve gecikme bütçeleri (SHA-256 + %15 fark motoru + MySQL önbellekten şıp diye okuma)', async () => {
    const { performance } = require('node:perf_hooks');
    const { computeContentHash, shouldReclassifyOnEdit } = require('../server/services/revisionUtils');

    const sampleA =
      'PostgreSQL MVCC mimarisinde ölü satırların (dead tuples) temizlenmesi için autovacuum eşikleri tablo boyutuna göre ayarlanmalıdır.';
    const sampleB =
      'PostgreSQL MVCC mimarisinde ölü satırların (dead tuples) temizlenmesi için autovacuum eşikleri büyük tablo boyutuna göre ayarlanmalıdır.';

    const t0 = performance.now();
    for (let i = 0; i < 500; i += 1) {
      computeContentHash(sampleA);
      shouldReclassifyOnEdit(sampleA, sampleB);
    }
    const diffBenchMs = performance.now() - t0;
    assert.ok(diffBenchMs < 120, `500 adet SHA-256 + Levenshtein fark hesabı <120ms olmalı (ölçülen: ${diffBenchMs.toFixed(2)}ms)`);

    const callsBeforeReads = (await (await fetch(`${apiUrl}/api/status`)).json()).classifier.stats.batchCalls;

    const readStart = performance.now();
    const feedRes = await (await fetch(`${apiUrl}/api/topics?channel=teknoloji&minInfoRatio=0.5`)).json();
    const searchRes = await (await fetch(`${apiUrl}/api/search?q=mimari&mode=full`)).json();
    const readerRes = await (await fetch(`${apiUrl}/api/topics/78101/entries?categories=bilgi&minScore=5`)).json();
    const totalReadMs = performance.now() - readStart;

    const callsAfterReads = (await (await fetch(`${apiUrl}/api/status`)).json()).classifier.stats.batchCalls;

    assert.ok(feedRes.topics.length > 0);
    assert.ok(searchRes.highDensity.length >= 3);
    assert.ok(readerRes.entries.length > 0);
    assert.equal(callsAfterReads - callsBeforeReads, 0, 'Kanal, arama ve okuyucu sorguları SIFIR AI isteği harcamalı');
    assert.ok(totalReadMs < 150, `3 ardışık MySQL okuma/arama/filtreleme toplamı <150ms olmalı (ölçülen: ${totalReadMs.toFixed(2)}ms)`);
  });

  it('UAT-8: Test veritabanı yalıtımı (suzgec_ai_test) ve Durum B (Ekşi Sözlükte Ara & Otomatik Besle) doğrulanmalı', async () => {
    const config = require('../server/config');
    assert.equal(config.db.database, 'suzgec_ai_test', 'Test ortamı gerçek suzgec_ai veritabanından tamamen yalıtılmış olmalı');

    const rawHtml = await (await fetch(`${apiUrl}/`)).text();
    const appJsCode = await (await fetch(`${apiUrl}/app.js`)).text();
    const inlineHtml = rawHtml.replace('<script src="/app.js"></script>', '');

    let openedPopupUrl = null;
    let openedPopupName = null;

    const webDom = new JSDOM(inlineHtml, {
      url: `${apiUrl}/`,
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(win) {
        win.fetch = (input, init) => {
          const u = typeof input === 'string' && input.startsWith('/') ? `${apiUrl}${input}` : input;
          return fetch(u, init);
        };
        win.open = (targetUrl, targetName) => {
          openedPopupUrl = targetUrl;
          openedPopupName = targetName;
          return { closed: false, close() { this.closed = true; } };
        };
      }
    });

    webDom.window.eval(appJsCode);
    await webDom.window.__suzgecApp.ready;

    // 1) Henüz ziyaret edilmemiş bir başlık yazıldığında dropdown içinde Durum B kısayolu görünmeli
    await webDom.window.__suzgecApp.runDropdownSearch('kuantum kriptografi protokolleri');
    const dropExternalBtn = webDom.window.document.querySelector('.dropdown-eksi-search-btn');
    assert.ok(dropExternalBtn, 'Dropdown altında Ekşi Sözlükte Ara & Besle düğmesi görünmeli');

    // 2) Tıklandığında senkron window.open("eksiPencere") ile /?q=... adresini açmalı ve Tam Arama ekranına geçmeli
    dropExternalBtn.click();
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(openedPopupName, 'eksiPencere');
    assert.match(openedPopupUrl, /\/\?q=kuantum%20kriptografi%20protokolleri$/);

    const fullExternalBox = webDom.window.document.getElementById('search-external-fallback');
    assert.equal(fullExternalBox.classList.contains('hidden'), false, 'Tam arama ekranında da Durum B kutusu görünür olmalı');

    // 3) >=2 yüksek bilgi yoğunluklu sonuç olan aramada ("mimari") Durum B kutusu gizlenmeli
    await webDom.window.__suzgecApp.runFullSearch('mimari');
    assert.equal(fullExternalBox.classList.contains('hidden'), true, '>=2 yüksek yoğunluklu sonuçta dış arama kutusu gizlenmeli');

    webDom.window.close();
  });
});
