const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const cheerio = require('cheerio');

const config = require('../server/config');
const { runMigrations } = require('../server/db/migrate');
const { getPool, closePool } = require('../server/db/pool');
const { EKSI_SELECTORS, isAllowedEksiUrl, parseTopicUrl } = require('../server/shared/selectors');
const { CHANNELS, TOPICS } = require('../mock-eksi/data');
const { startMockEksiServer } = require('../mock-eksi/server');

describe('FAZ 1 — V&V Kapısı 1: MySQL Şeması & Gerçekçi Mock Ekşi Sunucusu', () => {
  let mockServerInstance = null;
  let baseUrl = '';

  before(async () => {
    await runMigrations({ silent: true });
    mockServerInstance = await startMockEksiServer(0); // Çakışmasız dinamik test portu
    baseUrl = `http://127.0.0.1:${mockServerInstance.port}`;
  });

  after(async () => {
    if (mockServerInstance?.server) {
      await new Promise((resolve) => mockServerInstance.server.close(resolve));
    }
    await closePool();
  });

  describe('Verification (Doğrulama — Şema, Karakter Seti ve Rotalar)', () => {
    it('MySQL bağlantısı, tablolar ve utf8mb4_turkish_ci karşılaştırma ayarı doğrulanmalı', async () => {
      const pool = getPool();
      const [tables] = await pool.query(
        `SELECT TABLE_NAME, TABLE_COLLATION
         FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN ('topics', 'topic_channels', 'entries')`,
        [config.db.database]
      );

      assert.equal(tables.length, 3, 'topics, topic_channels ve entries tabloları mevcut olmalı');
      for (const row of tables) {
        assert.equal(
          row.TABLE_COLLATION,
          'utf8mb4_turkish_ci',
          `${row.TABLE_NAME} tablosu utf8mb4_turkish_ci olmalı`
        );
      }
    });

    it('topics tablosunda title alanı üzerinde FULLTEXT indeksi (ft_topics_title) bulunmalı ve Türkçe sorgu çalışmalı', async () => {
      const pool = getPool();
      const [indexes] = await pool.query(
        `SELECT INDEX_NAME, INDEX_TYPE, COLUMN_NAME
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'topics' AND INDEX_NAME = 'ft_topics_title'`,
        [config.db.database]
      );

      assert.equal(indexes.length, 1, 'ft_topics_title indeksi mevcut olmalı');
      assert.equal(indexes[0].INDEX_TYPE, 'FULLTEXT');
      assert.equal(indexes[0].COLUMN_NAME, 'title');

      // Geçici Türkçe karakterli kayıt ile FULLTEXT doğrulaması
      const testEksiId = 999991;
      await pool.query(`DELETE FROM topics WHERE eksi_topic_id = ?`, [testEksiId]);
      await pool.query(
        `INSERT INTO topics (eksi_topic_id, slug, title, channel, source_url, entry_count, info_ratio)
         VALUES (?, ?, ?, 'teknoloji', ?, 7, 0.8500)`,
        [testEksiId, 'cagdas-yazilim-muhendisligi-ilkeleri', 'çağdaş yazılım mühendisliği ilkeleri', 'http://localhost:4000/cagdas--999991']
      );

      const [matched] = await pool.query(
        `SELECT eksi_topic_id, title FROM topics WHERE MATCH(title) AGAINST(? IN BOOLEAN MODE) AND eksi_topic_id = ?`,
        ['+mühendisliği*', testEksiId]
      );
      assert.equal(matched.length, 1, 'Türkçe karakterli FULLTEXT BOOLEAN MODE sorgusu eşleşmeli');

      await pool.query(`DELETE FROM topics WHERE eksi_topic_id = ?`, [testEksiId]);
    });

    it('mock-eksi tüm 9 kanal rotasında, başlık rotasında ve tekil entry rotasında geçerli HTML dönmeli', async () => {
      const gundemRes = await fetch(`${baseUrl}/basliklar/gundem`);
      assert.equal(gundemRes.status, 200);
      assert.match(gundemRes.headers.get('content-type') || '', /text\/html/i);

      for (const ch of CHANNELS) {
        const route = ch.slug === 'gundem' ? '/basliklar/gundem' : `/basliklar/kanal/${ch.slug}`;
        const res = await fetch(`${baseUrl}${route}`);
        assert.equal(res.status, 200, `${route} rotası 200 dönmeli`);
        const html = await res.text();
        const $ = cheerio.load(html);
        assert.ok($(EKSI_SELECTORS.topicListLinks).length >= 5, `${ch.slug} kanalında en az 5 başlık linki bulunmalı`);
      }

      const sampleTopic = TOPICS[0];
      const topicRes = await fetch(`${baseUrl}/${sampleTopic.slug}--${sampleTopic.eksiTopicId}`);
      assert.equal(topicRes.status, 200);

      const sampleEntry = sampleTopic.entries[0];
      const entryRes = await fetch(`${baseUrl}/entry/${sampleEntry.entryId}`);
      assert.equal(entryRes.status, 200);
    });
  });

  describe('Validation (Geçerleme — İş Kuralları, DOM Seçicileri ve Arama Veri Seti)', () => {
    it('9 kanal, en az 36 başlık ve her başlıkta 6–12 gerçekçi Türkçe entry bulunmalı', () => {
      assert.equal(CHANNELS.length, 9, 'Tam 9 Ekşi kanalı bulunmalı');
      assert.ok(TOPICS.length >= 36, `En az 36 başlık olmalı (mevcut: ${TOPICS.length})`);

      const expectedSlugs = ['gundem', 'teknoloji', 'bilim', 'tarih', 'ekonomi', 'sinema', 'edebiyat', 'spor', 'saglik'];
      assert.deepEqual(
        CHANNELS.map((c) => c.slug),
        expectedSlugs
      );

      for (const topic of TOPICS) {
        assert.ok(
          topic.entries.length >= 6 && topic.entries.length <= 12,
          `'${topic.title}' başlığında 6-12 entry olmalı (mevcut: ${topic.entries.length})`
        );
      }
    });

    it('0, 1, 2 ve 3+ yüksek yoğunluklu arama senaryolarını ve 2 harfli kısa kelimeleri içeren başlıklar doğrulanmalı', () => {
      const countByKeyword = (kw) => {
        const lower = kw.toLowerCase();
        const matches = TOPICS.filter((t) =>
          t.title.toLowerCase().split(/\s+/).some((w) => w.includes(lower))
        );
        const high = matches.filter((t) => t.expectedProfile === 'high').length;
        const low = matches.filter((t) => t.expectedProfile === 'low').length;
        return { total: matches.length, high, low };
      };

      // 3+ yüksek yoğunluklu senaryo: "mimari"
      const mimari = countByKeyword('mimari');
      assert.ok(mimari.high >= 3, `'mimari' aramasında >=3 yüksek yoğunluklu başlık olmalı (bulunan: ${mimari.high})`);
      assert.ok(mimari.low >= 1, `'mimari' aramasında gizlenecek düşük yoğunluklu başlıklar da bulunmalı`);

      // Tam 2 yüksek yoğunluklu senaryo: "kuantum"
      const kuantum = countByKeyword('kuantum');
      assert.equal(kuantum.high, 2, `'kuantum' aramasında tam 2 yüksek yoğunluklu başlık olmalı`);
      assert.ok(kuantum.low >= 2, `'kuantum' aramasında en az 2 düşük yoğunluklu başlık olmalı`);

      // Tam 1 yüksek yoğunluklu senaryo: "enflasyon"
      const enflasyon = countByKeyword('enflasyon');
      assert.equal(enflasyon.high, 1, `'enflasyon' aramasında tam 1 yüksek yoğunluklu başlık olmalı`);
      assert.ok(enflasyon.low >= 3, `'enflasyon' aramasında en az 3 düşük yoğunluklu başlık olmalı`);

      // 0 yüksek yoğunluklu senaryo: "trafik"
      const trafik = countByKeyword('trafik');
      assert.equal(trafik.high, 0, `'trafik' aramasında 0 yüksek yoğunluklu başlık olmalı`);
      assert.ok(trafik.low >= 3, `'trafik' aramasında en az 3 düşük yoğunluklu başlık olmalı`);

      // 2 harfli kısa kelime hibrit arama senaryosu (#5): "ai" ve "js"
      const aiExact = TOPICS.filter((t) => /\bai\b/i.test(t.title));
      const jsExact = TOPICS.filter((t) => /\bjs\b/i.test(t.title));
      assert.ok(aiExact.length >= 1, `'ai' kısa kelimesini içeren en az 1 başlık bulunmalı`);
      assert.ok(jsExact.length >= 1, `'js' kısa kelimesini içeren en az 1 başlık bulunmalı`);
    });

    it('Başlık sayfası HTML çıktısı gerçek Ekşi Sözlük DOM seçicileriyle birebir eşleşmeli', async () => {
      const target = TOPICS.find((t) => t.eksiTopicId === 78101);
      const res = await fetch(`${baseUrl}/${target.slug}--${target.eksiTopicId}`);
      const html = await res.text();
      const $ = cheerio.load(html);

      // Sol menü başlık listesi
      const sidebarLinks = $(EKSI_SELECTORS.topicListLinks);
      assert.ok(sidebarLinks.length >= 5, 'ul.topic-list li a seçicisi sol sütun başlıklarını bulmalı');

      // Başlık h1#title[data-id]
      const header = $('h1#title[data-id]');
      assert.equal(header.length, 1, 'h1#title[data-id] bulunmalı');
      assert.equal(Number(header.attr('data-id')), target.eksiTopicId);
      assert.equal(header.attr('data-title'), target.title);

      // Entry listesi ve alt seçiciler
      const entryItems = $(EKSI_SELECTORS.entryItem);
      assert.equal(entryItems.length, target.entries.length, 'ul#entry-item-list li[data-id] tüm entryleri dönmeli');

      entryItems.each((i, el) => {
        const $el = $(el);
        assert.equal(Number($el.attr('data-id')), target.entries[i].entryId);
        assert.ok($el.find(EKSI_SELECTORS.entryContent).text().trim().length > 20, '.content dolu olmalı');
        assert.equal($el.find(EKSI_SELECTORS.entryAuthor).text().trim(), target.entries[i].author);
        assert.equal($el.find(EKSI_SELECTORS.entryDate).text().trim(), target.entries[i].date);
        assert.equal($el.find(EKSI_SELECTORS.entryDate).attr('href'), `/entry/${target.entries[i].entryId}`);
      });

      // Kopya/ipucu sızıntısı olmamalı
      assert.ok(!html.includes('expectedProfile'), 'HTML çıktısında iç test profili sızmamalı');
      assert.ok(!html.includes('expectedCategory'), 'HTML çıktısında iç kategori etiketi sızmamalı');
    });

    it('Gizlilik filtresi (#6) ve alan adından bağımsız topic_id ayrıştırıcısı (#11) doğru çalışmalı', () => {
      assert.equal(isAllowedEksiUrl('https://eksisozluk.com/mikroservis-mimari-tasarim-kaliplari--78101?a=popular'), true);
      assert.equal(isAllowedEksiUrl('http://localhost:4000/basliklar/kanal/teknoloji'), true);
      assert.equal(isAllowedEksiUrl('https://eksisozluk.com/mesaj'), false);
      assert.equal(isAllowedEksiUrl('https://eksisozluk.com/biri/kognitif-mimar'), false);
      assert.equal(isAllowedEksiUrl('http://localhost:4000/ayarlar/tercihler'), false);

      const p1 = parseTopicUrl('http://localhost:4000/mikroservis-mimari-tasarim-kaliplari--78101');
      const p2 = parseTopicUrl('https://eksisozluk.com/mikroservis-mimari-tasarim-kaliplari--78101?a=nice');
      assert.deepEqual(p1, { slug: 'mikroservis-mimari-tasarim-kaliplari', eksiTopicId: 78101 });
      assert.equal(p1.eksiTopicId, p2.eksiTopicId, 'Her iki alan adında aynı eksiTopicId üretilmeli');
    });
  });
});
