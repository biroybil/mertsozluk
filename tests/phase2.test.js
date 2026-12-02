const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { runMigrations } = require('../server/db/migrate');
const { getPool, closePool } = require('../server/db/pool');
const {
  ClassifierService,
  normalizeDecision
} = require('../server/services/classifier');
const { createApp } = require('../server/app');
const { startMockEksiServer } = require('../mock-eksi/server');
const { TOPICS } = require('../mock-eksi/data');

describe('FAZ 2 — V&V Kapısı 2: Karar Motoru & Backend API Entegrasyon Doğrulaması', () => {
  let mockEksi = null;
  let apiServer = null;
  let apiUrl = '';
  let mockEksiUrl = '';
  let testClassifier = null;

  before(async () => {
    await runMigrations({ silent: true });
    const pool = getPool();
    // Temiz ve deterministik entegrasyon testi başlangıcı
    await pool.query('DELETE FROM feed_snapshots');
    await pool.query('DELETE FROM entries');
    await pool.query('DELETE FROM topic_channels');
    await pool.query('DELETE FROM topics');

    mockEksi = await startMockEksiServer(0);
    mockEksiUrl = `http://127.0.0.1:${mockEksi.port}`;

    testClassifier = new ClassifierService({
      requestedProvider: 'gemini',
      geminiApiKey: '', // Anahtar yokken otomatik 'mock' yedeğine düşmeli
      jevApiKey: ''
    });

    const app = createApp({
      eksiBaseUrl: mockEksiUrl,
      classifier: testClassifier
    });

    await new Promise((resolve) => {
      apiServer = app.listen(0, () => {
        apiUrl = `http://127.0.0.1:${apiServer.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (apiServer) {
      await new Promise((r) => apiServer.close(r));
    }
    if (mockEksi?.server) {
      await new Promise((r) => mockEksi.server.close(r));
    }
    await closePool();
  });

  describe('Verification (Doğrulama — Strategy Deseni, Tüm API Uçları ve Önbellek Kanıtı)', () => {
    it('GET /api/status ve /api/channels uçları aktif karar motorunu ve 9 kanalı döndürmeli', async () => {
      const statusRes = await fetch(`${apiUrl}/api/status`);
      assert.equal(statusRes.status, 200);
      const statusBody = await statusRes.json();

      assert.equal(statusBody.ok, true);
      assert.equal(statusBody.classifier.requestedProvider, 'gemini');
      assert.equal(statusBody.classifier.activeProvider, 'mock');
      assert.equal(statusBody.classifier.isFallback, true);
      assert.equal(statusBody.channels.length, 9);

      const chRes = await fetch(`${apiUrl}/api/channels`);
      assert.equal(chRes.status, 200);
      const chBody = await chRes.json();
      assert.equal(chBody.channels.length, 9);
    });

    it('Strategy Pattern: Gemini, Jev ve normalizeDecision sözleşmesi kesin tipli çıktı üretmeli', () => {
      const geminiSvc = new ClassifierService({
        requestedProvider: 'gemini',
        geminiApiKey: 'test-gemini-key',
        geminiModel: 'gemini-2.5-flash'
      });
      assert.equal(geminiSvc.getStatus().activeProvider, 'gemini');
      assert.equal(geminiSvc.getStatus().isFallback, false);

      const jevSvc = new ClassifierService({
        requestedProvider: 'jev',
        jevApiKey: 'test-jev-key',
        jevApiUrl: 'https://api.jev.ai/v1/classify'
      });
      assert.equal(jevSvc.getStatus().activeProvider, 'jev');
      assert.equal(jevSvc.getStatus().isFallback, false);

      // Bozuk veya normalize edilmemiş olasılıklarda bile toplam 1.0 ve skor 1..10 olmalı
      const norm = normalizeDecision({
        category: 'bilgi',
        score: 42,
        probabilities: { bilgi: 7, mizah: 1, ironi: 1, yakinma: 1 }
      });
      assert.equal(norm.score, 10);
      const sum =
        norm.probabilities.bilgi +
        norm.probabilities.mizah +
        norm.probabilities.ironi +
        norm.probabilities.yakinma;
      assert.ok(Math.abs(sum - 1.0) < 1e-6, `Olasılık toplamı 1.0 olmalı (hesaplanan: ${sum})`);
    });

    it('POST /api/sync-all tüm 9 kanalı senkronize etmeli ve ikinci çağrıda SIFIR AI isteği yapmalı (Cache Hit Kanıtı)', async () => {
      testClassifier.resetStats();

      // 1. İlk senkronizasyon: Tüm başlık ve entryler sınıflandırılır
      const sync1Res = await fetch(`${apiUrl}/api/sync-all`, { method: 'POST' });
      assert.equal(sync1Res.status, 200);
      const sync1 = await sync1Res.json();

      assert.equal(sync1.ok, true);
      assert.equal(sync1.totalTopics, TOPICS.length);
      assert.ok(sync1.totalNewEntries >= 300, 'Tüm yeni entryler sınıflandırılmalı');
      assert.equal(sync1.totalCached, 0);

      const statsAfterFirst = testClassifier.getStats();
      assert.equal(statsAfterFirst.batchCalls, TOPICS.length, 'Başlık başına tek batch çağrısı (#4) yapılmalı');
      assert.equal(statsAfterFirst.entriesClassified, sync1.totalNewEntries);

      // 2. İkinci senkronizasyon: Aynı kanallar tekrar çekildiğinde AI çağrısı HİÇ artmamalı!
      const sync2Res = await fetch(`${apiUrl}/api/sync/teknoloji`, { method: 'POST' });
      assert.equal(sync2Res.status, 200);
      const sync2 = await sync2Res.json();

      assert.equal(sync2.newEntriesClassified, 0, 'Önbellekteki entryler yeniden sınıflandırılmamalı');
      assert.ok(sync2.cachedEntriesSkipped >= 30, 'Tüm entryler MySQL önbelleğinden karşılanmalı');
      assert.equal(sync2.classifierBatchCallsUsed, 0, 'İkinci senkronizasyonda 0 batch AI çağrısı yapılmalı');

      const statsAfterSecond = testClassifier.getStats();
      assert.equal(
        statsAfterSecond.batchCalls,
        statsAfterFirst.batchCalls,
        'Toplam AI batch sayacı değişmemeli'
      );
      assert.equal(
        statsAfterSecond.entriesClassified,
        statsAfterFirst.entriesClassified,
        'Toplam sınıflandırılan entry sayacı değişmemeli'
      );
    });

    it('POST /api/ingest pasif eklenti verisini kaydetmeli, tekrarda önbellekten dönmeli ve kişisel URLleri reddetmeli', async () => {
      // Kişisel sayfa reddi (#6 Gizlilik Filtresi)
      const blockedRes = await fetch(`${apiUrl}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: 'https://eksisozluk.com/mesaj',
          topic: { eksiTopicId: 88888, title: 'özel mesaj' },
          entries: [{ entryId: 999001, author: 'test', date: '01.01.2026', content: 'merhaba' }]
        })
      });
      assert.equal(blockedRes.status, 403, '/mesaj sayfası 403 ile reddedilmeli');

      // Geçerli yeni başlık beslemesi
      const beforeCalls = testClassifier.getStats().batchCalls;
      const ingestPayload = {
        url: 'https://eksisozluk.com/dagitik-sistemlerde-raft-mutabakati--89901',
        channel: 'teknoloji',
        topic: {
          eksiTopicId: 89901,
          slug: 'dagitik-sistemlerde-raft-mutabakati',
          title: 'dağıtık sistemlerde raft mutabakatı'
        },
        entries: [
          {
            entryId: 995001,
            author: 'sistem_programcisi',
            date: '30.11.2026 19:10',
            content: 'raft algoritmasında temel prensip, lider seçimi ve günlük çoğaltma aşamalarının ayrıştırılarak durum makinesi tutarlılığının ölçülebilir biçimde korunmasıdır.'
          },
          {
            entryId: 995002,
            author: 'dagitik_dugum',
            date: '30.11.2026 19:22',
            content: 'teknik literatürde paxos protokolüne kıyasla anlaşılabilirlik optimizasyonu sunar; çoğunluk (quorum) onayı olmadan kayıt kesinleşmez.'
          }
        ]
      };

      const ingest1 = await fetch(`${apiUrl}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ingestPayload)
      });
      assert.equal(ingest1.status, 200);
      const body1 = await ingest1.json();
      assert.equal(body1.newEntriesClassified, 2);
      assert.equal(body1.cachedEntriesSkipped, 0);
      assert.ok(body1.topic.infoRatio >= 0.5, 'Bilgilendirici entryler sonrası başlık yüksek yoğunluklu olmalı');
      assert.equal(testClassifier.getStats().batchCalls, beforeCalls + 1);

      // Aynı payload tekrar gönderildiğinde AI çağrısı yapılmamalı
      const ingest2 = await fetch(`${apiUrl}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ingestPayload)
      });
      const body2 = await ingest2.json();
      assert.equal(body2.newEntriesClassified, 0);
      assert.equal(body2.cachedEntriesSkipped, 2);
      assert.equal(testClassifier.getStats().batchCalls, beforeCalls + 1, 'Tekrar ingest işleminde AI çağrılmamalı');
    });

    it('GET /api/topics, GET /api/topics/:id/entries ve POST /api/topics/lookup uçları sözleşmeye tam uymalı', async () => {
      // Ana akış yalnızca >= 0.50 olanları döndürmeli
      const topicsRes = await fetch(`${apiUrl}/api/topics?channel=gundem&minInfoRatio=0.5`);
      assert.equal(topicsRes.status, 200);
      const topicsBody = await topicsRes.json();
      assert.ok(topicsBody.topics.length >= 3);
      for (const t of topicsBody.topics) {
        assert.ok(t.infoRatio >= 0.5, `Ana akışta infoRatio >= 0.5 olmalı (${t.title}: ${t.infoRatio})`);
      }

      // Okuyucu entry filtreleme (kategori + minScore + includeFiltered)
      const entriesRes = await fetch(
        `${apiUrl}/api/topics/78101/entries?categories=bilgi&mode=OR&minScore=7`
      );
      assert.equal(entriesRes.status, 200);
      const entriesBody = await entriesRes.json();
      assert.equal(entriesBody.topic.eksiTopicId, 78101);
      assert.ok(entriesBody.entries.length >= 5);
      for (const e of entriesBody.entries) {
        assert.equal(e.category, 'bilgi');
        assert.ok(e.score >= 7);
      }

      // includeFiltered=1 olduğunda elenenler isFilteredOut=true ile dönmeli
      const fadedRes = await fetch(
        `${apiUrl}/api/topics/78101/entries?categories=bilgi&mode=OR&minScore=7&includeFiltered=1`
      );
      const fadedBody = await fadedRes.json();
      assert.equal(fadedBody.entries.length, fadedBody.totalCount);
      assert.ok(fadedBody.entries.some((e) => e.isFilteredOut === true));

      // Toplu oran sorgusu (/api/topics/lookup) alan adından bağımsız (#11) çalışmalı
      const lookupRes = await fetch(`${apiUrl}/api/topics/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls: [
            'https://eksisozluk.com/mikroservis-mimari-tasarim-kaliplari--78101?a=popular',
            `${mockEksiUrl}/acik-ofis-mimari-sacmaligi-ve-gurultu-cilesi--78004`,
            'https://eksisozluk.com/henuz-hic-okunmamis-baslik--999999'
          ]
        })
      });
      assert.equal(lookupRes.status, 200);
      const lookupBody = await lookupRes.json();
      assert.ok(lookupBody.results['78101'].infoRatio >= 0.5);
      assert.ok(lookupBody.results['78004'].infoRatio < 0.5);
      assert.equal(lookupBody.results['999999'], undefined);
    });
  });

  describe('Validation (Geçerleme — 4 Arama Eşiği Senaryosu ve Olasılık Toplamı = 1.0)', () => {
    it('Senaryo 1 (>=3 Yüksek Sonuç — "mimari"): Full modda lowDensity tamamen boş olmalı, aşağı ok çıkmamalı', async () => {
      const fullRes = await fetch(`${apiUrl}/api/search?q=mimari&mode=full`);
      const full = await fullRes.json();

      assert.ok(full.highDensity.length >= 3, `En az 3 yüksek yoğunluklu sonuç dönmeli (dönen: ${full.highDensity.length})`);
      assert.deepEqual(full.lowDensity, [], '>=3 yüksek sonuçta lowDensity kesinlikle boş dizi olmalı');
      assert.equal(full.showLowDensityToggle, false, 'Aşağı ok düğmesi gösterilmemeli');

      const dropRes = await fetch(`${apiUrl}/api/search?q=mimari&mode=dropdown`);
      const drop = await dropRes.json();
      assert.ok(drop.highDensity.length >= 2 && drop.highDensity.length <= 6);
      assert.deepEqual(drop.lowDensity, [], 'Dropdown >=2 yüksek sonuçta düşük yoğunlukluları gizlemeli');
    });

    it('Senaryo 2 (1 ve 2 Yüksek Sonuç — "kuantum" & "enflasyon"): Dropdown ve Full ayrımı birebir uygulanmalı', async () => {
      // A) Tam 2 yüksek sonuç ("kuantum")
      const kuantumDrop = await (await fetch(`${apiUrl}/api/search?q=kuantum&mode=dropdown`)).json();
      assert.equal(kuantumDrop.highDensity.length, 2);
      assert.equal(kuantumDrop.lowDensity.length, 0, 'Dropdown modunda 2 yüksek sonuç varken düşükler gösterilmemeli');

      const kuantumFull = await (await fetch(`${apiUrl}/api/search?q=kuantum&mode=full`)).json();
      assert.equal(kuantumFull.highDensity.length, 2);
      assert.equal(kuantumFull.showLowDensityToggle, true, 'Full modda 2 yüksek sonuç varken aşağı ok gösterilmeli');
      assert.equal(kuantumFull.lowDensityCollapsedByDefault, true);
      assert.match(kuantumFull.toggleLabel, /^Diğer türlerden \d+ başlığı göster ⌄$/);
      assert.ok(kuantumFull.lowDensity.length >= 2);

      // B) Tam 1 yüksek sonuç ("enflasyon")
      const enfDrop = await (await fetch(`${apiUrl}/api/search?q=enflasyon&mode=dropdown`)).json();
      assert.equal(enfDrop.highDensity.length, 1);
      assert.equal(enfDrop.dividerLabel, 'Diğer türlerden ilgili başlıklar');
      assert.ok(enfDrop.lowDensity.length >= 3 && enfDrop.lowDensity.length <= 4);

      const enfFull = await (await fetch(`${apiUrl}/api/search?q=enflasyon&mode=full`)).json();
      assert.equal(enfFull.highDensity.length, 1);
      assert.equal(enfFull.showLowDensityToggle, true);
      assert.equal(enfFull.lowDensityCollapsedByDefault, true);
      assert.equal(enfFull.toggleLabel, `Diğer türlerden ${enfFull.lowDensity.length} başlığı göster ⌄`);
    });

    it('Senaryo 3 (0 Yüksek Sonuç — "trafik") ve Kısa Kelime Hibrit Arama ("ai", "js") doğrulanmalı', async () => {
      const trafikDrop = await (await fetch(`${apiUrl}/api/search?q=trafik&mode=dropdown`)).json();
      assert.equal(trafikDrop.highDensity.length, 0);
      assert.equal(
        trafikDrop.emptyHighNotice,
        'Geliştirici yoğunluklu başlık bulunamadı, genel başlıklar gösteriliyor'
      );
      assert.ok(trafikDrop.lowDensity.length >= 3);

      const trafikFull = await (await fetch(`${apiUrl}/api/search?q=trafik&mode=full`)).json();
      assert.equal(trafikFull.highDensity.length, 0);
      assert.equal(trafikFull.showLowDensityToggle, true);
      assert.equal(trafikFull.lowDensityCollapsedByDefault, true);
      assert.equal(trafikFull.toggleLabel, `Diğer türlerden ${trafikFull.lowDensity.length} başlığı göster ⌄`);

      // #5 Hibrit kısa kelime testi ("ai" -> "faiz" ile karışmamalı!)
      const aiSearch = await (await fetch(`${apiUrl}/api/search?q=ai&mode=full`)).json();
      assert.ok(aiSearch.highDensity.some((t) => t.title.includes('yerel ai modelleri')));
      assert.ok(!aiSearch.highDensity.some((t) => t.title.includes('faiz')));
    });

    it('Senaryo 4: Kayıtlı TÜM entrylerin 4 olasılık toplamı 1.0 ve tüm başlıkların kategori oranı toplamı 1.0 olmalı', async () => {
      const pool = getPool();
      const [entries] = await pool.query(
        `SELECT entry_id, score, prob_bilgi, prob_mizah, prob_ironi, prob_yakinma FROM entries`
      );
      assert.ok(entries.length >= 300, 'Veritabanında en az 300 sınıflandırılmış entry bulunmalı');

      for (const row of entries) {
        assert.ok(row.score >= 1 && row.score <= 10, `Entry #${row.entry_id} skoru 1..10 aralığında olmalı`);
        const sum =
          Number(row.prob_bilgi) +
          Number(row.prob_mizah) +
          Number(row.prob_ironi) +
          Number(row.prob_yakinma);
        assert.ok(
          Math.abs(sum - 1.0) < 1e-6,
          `Entry #${row.entry_id} olasılık toplamı 1.0 olmalı (hesaplanan: ${sum})`
        );
      }

      const [topics] = await pool.query(
        `SELECT eksi_topic_id, entry_count, info_ratio, humor_ratio, irony_ratio, complaint_ratio
         FROM topics WHERE entry_count > 0`
      );
      assert.ok(topics.length >= 49);
      for (const t of topics) {
        const tSum =
          Number(t.info_ratio) +
          Number(t.humor_ratio) +
          Number(t.irony_ratio) +
          Number(t.complaint_ratio);
        assert.ok(
          Math.abs(tSum - 1.0) < 1e-6,
          `Başlık #${t.eksi_topic_id} oran toplamı 1.0 olmalı (hesaplanan: ${tSum})`
        );
      }
    });
  });
});
