const config = require('../config');
const { getPool, isPostgres } = require('../db/pool');
const {
  classifierService,
  VALID_CATEGORIES,
  TOPIC_CHANNEL_SLUGS,
  normalizeTitleKey,
  detectProviderFromApiKey
} = require('./classifier');
const { parseChannelHtml, parseTopicHtml } = require('./htmlParser');
const { isAllowedEksiUrl, parseTopicUrl } = require('../shared/selectors');
const { slugifyTr } = require('../../mock-eksi/data');
const {
  computeContentHash,
  hasEksiEditMarker,
  shouldReclassifyOnEdit
} = require('./revisionUtils');

// Eşzamanlı aynı başlık isteklerinin çifte AI çağrısı üretmesini önleyen uçuş kilidi
const inFlightTopicPromises = new Map();
const lastSnapshotGuard = new Map();
const mockUpgradeCooldownByTopic = new Map();
const MOCK_UPGRADE_COOLDOWN_MS = 120 * 1000; // Hata/429 sonrası aynı başlığı 2 dk tekrar zorlama

function hasRealAiAvailable(classifier, overrideApiKey = '') {
  if (String(overrideApiKey || '').trim().length > 0) return true;
  if (!classifier || typeof classifier.getStatus !== 'function') return false;
  const st = classifier.getStatus();
  return Boolean(st && st.activeProvider && st.activeProvider !== 'mock' && Number(st.cooldownRemainingMs || 0) === 0);
}

/**
 * Yalnızca `classifier_provider = 'mock'` olan satırları (gerçek AI müsaitken)
 * tek seferliğine gerçek karar motoruyla yükseltir.
 * Zaten gerçek motorla (gemini/jev/openai/claude/groq) incelenmiş satırlara ASLA dokunmaz.
 */
async function upgradeMockRowsForTopic(
  pool,
  topic,
  mockRows,
  {
    classifier = classifierService,
    overrideApiKey = '',
    overrideProvider = 'auto',
    overrideModel = '',
    overrideApiUrl = ''
  } = {}
) {
  if (!topic || !Array.isArray(mockRows) || mockRows.length === 0) return 0;
  if (!hasRealAiAvailable(classifier, overrideApiKey)) return 0;

  const hasUserKey = String(overrideApiKey || '').trim().length > 0;
  const cooldownKey = `topic:${topic.id}`;
  if (!hasUserKey) {
    const lastAttemptAt = mockUpgradeCooldownByTopic.get(cooldownKey) || 0;
    if (Date.now() - lastAttemptAt < MOCK_UPGRADE_COOLDOWN_MS) {
      return 0;
    }
  }

  const lockKey = `upgrade-mock:${topic.id}`;
  if (inFlightTopicPromises.has(lockKey)) {
    return inFlightTopicPromises.get(lockKey);
  }

  const task = (async () => {
    const maxBatch = Math.min(15, Number(config.safety?.maxEntriesPerClassifyCall) || 15);
    const targetRows = mockRows.slice(0, maxBatch);
    const payload = targetRows.map((r) => ({
      entryId: Number(r.entry_id),
      topicTitle: topic.title,
      content: r.content
    }));

    try {
      const decisionsMap = await classifier.classifyEntries(topic.title, payload, {
        strictExternal: true,
        overrideApiKey,
        overrideProvider,
        overrideModel,
        overrideApiUrl
      });

      let upgradedCount = 0;
      for (const item of payload) {
        const dec = decisionsMap.get(item.entryId);
        if (!dec || !dec.provider || dec.provider === 'mock') continue;
        await pool.query(
          `UPDATE entries
           SET category = ?,
               score = ?,
               prob_bilgi = ?,
               prob_mizah = ?,
               prob_ironi = ?,
               prob_yakinma = ?,
               classifier_provider = ?
           WHERE entry_id = ? AND classifier_provider = 'mock'`,
          [
            dec.category,
            dec.score,
            dec.probabilities.bilgi,
            dec.probabilities.mizah,
            dec.probabilities.ironi,
            dec.probabilities.yakinma,
            dec.provider,
            item.entryId
          ]
        );
        upgradedCount += 1;
      }

      if (upgradedCount > 0) {
        await recalculateTopicRatios(pool, topic.id);
      } else if (!hasUserKey) {
        mockUpgradeCooldownByTopic.set(cooldownKey, Date.now());
      }
      return upgradedCount;
    } catch (err) {
      if (!hasUserKey) {
        mockUpgradeCooldownByTopic.set(cooldownKey, Date.now());
      }
      console.warn(
        `[mert-sozluk-upgrade] Başlık #${topic.id} mock yükseltmesi ertelendi: ${err.message}`
      );
      return 0;
    }
  })().finally(() => {
    inFlightTopicPromises.delete(lockKey);
  });

  inFlightTopicPromises.set(lockKey, task);
  return task;
}

const LIVE_FEED_SLUGS = new Set(['gundem', 'debe', 'basiboslar']);
const TOPIC_CHANNEL_SET = new Set(TOPIC_CHANNEL_SLUGS);

async function saveTopicChannels(pool, internalTopicId, channelSlugs = [], source = 'eksi') {
  if (!internalTopicId || !Array.isArray(channelSlugs) || channelSlugs.length === 0) return [];
  const cleanSource = source === 'ai' ? 'ai' : 'eksi';
  const saved = [];

  const sql = isPostgres()
    ? `INSERT INTO topic_channels (topic_id, channel, source)
       VALUES (?, ?, ?)
       ON CONFLICT (topic_id, channel) DO UPDATE SET
         source = CASE WHEN EXCLUDED.source = 'eksi' THEN 'eksi' ELSE topic_channels.source END`
    : `INSERT INTO topic_channels (topic_id, channel, source)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         source = IF(VALUES(source) = 'eksi', 'eksi', source)`;

  for (const rawSlug of channelSlugs) {
    const slug = matchKnownChannelSlug(rawSlug);
    if (!slug) continue;
    // AI yalnızca 27 konu kanalına etiketleme yapar; gundem / debe / basiboslar ASLA AI ile atanmaz!
    if (cleanSource === 'ai' && !TOPIC_CHANNEL_SET.has(slug)) continue;
    await pool.query(sql, [internalTopicId, slug, cleanSource]);
    if (!saved.includes(slug)) saved.push(slug);
  }
  return saved;
}

function isLocalLoopbackUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

const CHANNEL_ALIASES = {
  gundem: 'gundem',
  debe: 'debe',
  'dunun-en-begenilen-entryleri': 'debe',
  basiboslar: 'basiboslar',
  basibos: 'basiboslar',
  programlama: 'teknoloji',
  eksisozluk: 'eksi-sozluk',
  'eksi-sozluk': 'eksi-sozluk'
};

function matchKnownChannelSlug(rawSlug) {
  let decoded = String(rawSlug || '').trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // ignore malformed URI sequence
  }
  const s = decoded
    .toLocaleLowerCase('tr-TR')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .trim();

  if (!s) return null;
  if (CHANNEL_ALIASES[s]) return CHANNEL_ALIASES[s];
  const pool = config.allChannels || config.channels || [];
  const valid = pool.find((c) => c.slug === s);
  return valid ? valid.slug : null;
}

function normalizeChannelSlug(rawSlug) {
  return matchKnownChannelSlug(rawSlug) || 'gundem';
}

function resolveTopicChannels(primaryRaw, listRaw = []) {
  const matched = [];
  const add = (val) => {
    const slug = matchKnownChannelSlug(val);
    if (slug && !matched.includes(slug)) {
      matched.push(slug);
    }
  };

  if (Array.isArray(listRaw)) {
    listRaw.forEach(add);
  }
  add(primaryRaw);

  if (matched.length === 0) {
    return {
      primaryChannel: 'gundem',
      channelList: ['gundem'],
      hasSpecificChannel: false
    };
  }

  const specific = matched.find((slug) => slug !== 'gundem');
  return {
    primaryChannel: specific || matched[0],
    channelList: matched,
    hasSpecificChannel: Boolean(specific)
  };
}

function buildSourceFilterSql(tableAlias = 't', baseUrl = config.eksiBaseUrl) {
  const prefix = tableAlias ? `${tableAlias}.` : '';
  if (!isLocalLoopbackUrl(baseUrl)) {
    return ` AND (${prefix}source_url NOT LIKE 'http://localhost:%' AND ${prefix}source_url NOT LIKE 'http://127.0.0.1:%')`;
  }
  if (!config.isTestEnv) {
    return ` AND (${prefix}source_url LIKE 'http://localhost:%' OR ${prefix}source_url LIKE 'http://127.0.0.1:%')`;
  }
  return '';
}

function formatTopicRow(row) {
  const infoRatio = Number(row.info_ratio || 0);
  const humorRatio = Number(row.humor_ratio || 0);
  const ironyRatio = Number(row.irony_ratio || 0);
  const complaintRatio = Number(row.complaint_ratio || 0);
  const isHighDensity = infoRatio >= config.highDensityThreshold;

  // Kanonik hedef URL her zaman aktif EKSI_BASE_URL veya kayıtlı source_url üzerinden sunulur
  const canonicalUrl = `${config.eksiBaseUrl}/${row.slug}--${row.eksi_topic_id}`;

  return {
    id: Number(row.id),
    eksiTopicId: Number(row.eksi_topic_id),
    slug: row.slug,
    title: row.title,
    channel: row.channel,
    sourceUrl: row.source_url || canonicalUrl,
    eksiUrl: canonicalUrl,
    entryCount: Number(row.entry_count || 0),
    infoRatio,
    humorRatio,
    ironyRatio,
    complaintRatio,
    isHighDensity
  };
}

function formatEntryRow(row) {
  const revisionCount = Number(row.revision_count || 0);
  return {
    id: Number(row.id),
    entryId: Number(row.entry_id),
    topicId: Number(row.topic_id),
    author: row.author,
    date: row.entry_date,
    content: row.content,
    contentHash: row.content_hash || '',
    permalink: row.permalink || `${config.eksiBaseUrl}/entry/${row.entry_id}`,
    eksiEntryUrl: `${config.eksiBaseUrl}/entry/${row.entry_id}`,
    category: row.category,
    score: Number(row.score),
    probabilities: {
      bilgi: Number(row.prob_bilgi),
      mizah: Number(row.prob_mizah),
      ironi: Number(row.prob_ironi),
      yakinma: Number(row.prob_yakinma)
    },
    provider: row.classifier_provider,
    revisionCount,
    isEdited: revisionCount > 0 || hasEksiEditMarker(row.entry_date)
  };
}

/**
 * Gelen entry listesini mevcut veritabanı önbelleğiyle karşılaştırır:
 * - SHA-256 özeti birebir aynıysa: 0 DB yazması, 0 AI çağrısı (Cache Hit)
 * - İçerik değişmiş ve fark <%15 ise: Eski sürümü entry_revisions'a arşivler, 0 AI çağrısıyla metni günceller
 * - İçerik değişmiş ve fark >=%15 ise veya yeni entry ise: Tek toplu AI çağrısıyla sınıflandırıp kaydeder
 */
async function processIncomingEntriesWithRevisions({
  pool,
  incomingEntries,
  defaultTopicTitle,
  classifier,
  overrideApiKey = '',
  overrideProvider = 'auto',
  overrideModel = '',
  overrideApiUrl = ''
}) {
  if (!incomingEntries || incomingEntries.length === 0) {
    return {
      newEntriesClassified: 0,
      cachedEntriesSkipped: 0,
      minorEditsUpdated: 0,
      significantEditsReclassified: 0
    };
  }

  const incomingIds = incomingEntries.map((e) => e.entryId);
  const [existingRows] = await pool.query(
    `SELECT id, entry_id, topic_id, entry_date, content, content_hash,
            category, score, prob_bilgi, prob_mizah, prob_ironi, prob_yakinma,
            classifier_provider, revision_count
     FROM entries
     WHERE entry_id IN (?)`,
    [incomingIds]
  );

  const existingById = new Map();
  for (const r of existingRows) {
    existingById.set(Number(r.entry_id), r);
  }

  const brandNewEntries = [];
  const minorEdits = [];
  const significantEdits = [];
  const mockUpgrades = [];
  let cachedEntriesSkipped = 0;
  const canUpgradeMock = hasRealAiAvailable(classifier, overrideApiKey);

  for (const item of incomingEntries) {
    const contentHash = computeContentHash(item.content);
    const enriched = { ...item, contentHash };
    const existing = existingById.get(item.entryId);

    if (!existing) {
      brandNewEntries.push(enriched);
      continue;
    }

    const prevHash = existing.content_hash || computeContentHash(existing.content);
    if (prevHash === contentHash) {
      // Yalnızca önceki analiz 'mock' yedeğine düştüyse ve şimdi gerçek AI müsaitse tek seferliğine yükselt
      if (existing.classifier_provider === 'mock' && canUpgradeMock) {
        mockUpgrades.push({ ...enriched, existing });
      } else {
        cachedEntriesSkipped += 1;
      }
      continue;
    }

    const { changeRatio, shouldReclassify } = shouldReclassifyOnEdit(
      existing.content,
      item.content
    );

    if (shouldReclassify) {
      significantEdits.push({
        ...enriched,
        existing,
        prevHash,
        changeRatio
      });
    } else {
      minorEdits.push({
        ...enriched,
        existing,
        prevHash,
        changeRatio
      });
    }
  }

  // 1) Küçük düzeltmeler (<%15 fark): SIFIR AI çağrısı ile geçmişe arşivle ve metni güncelle
  for (const edit of minorEdits) {
    const prev = edit.existing;
    const nextRevNo = Number(prev.revision_count || 0) + 1;
    await pool.query(
      `INSERT INTO entry_revisions (
         entry_id, topic_id, revision_no, previous_content, previous_content_hash,
         previous_entry_date, previous_category, previous_score,
         previous_prob_bilgi, previous_prob_mizah, previous_prob_ironi, previous_prob_yakinma,
         previous_provider, change_ratio, reclassified
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        edit.entryId,
        prev.topic_id,
        nextRevNo,
        prev.content,
        edit.prevHash,
        prev.entry_date || '',
        prev.category,
        prev.score,
        prev.prob_bilgi,
        prev.prob_mizah,
        prev.prob_ironi,
        prev.prob_yakinma,
        prev.classifier_provider,
        edit.changeRatio
      ]
    );

    await pool.query(
      `UPDATE entries
       SET content = ?,
           content_hash = ?,
           entry_date = ?,
           revision_count = ?
       WHERE entry_id = ?`,
      [
        edit.content,
        edit.contentHash,
        edit.date || prev.entry_date,
        nextRevNo,
        edit.entryId
      ]
    );
  }

  // 2) Yeni entry'ler + Anlamlı değişen (>=%15 fark) + varsa 'mock' yükseltmeleri: TEK BİR toplu AI çağrısı!
  const maxBatchLimit = Number(config.safety?.maxEntriesPerClassifyCall) || 30;
  const remainingUpgradeSlots = Math.max(
    0,
    maxBatchLimit - brandNewEntries.length - significantEdits.length
  );
  const boundedMockUpgrades = mockUpgrades.slice(0, remainingUpgradeSlots);
  cachedEntriesSkipped += mockUpgrades.length - boundedMockUpgrades.length;

  const needsAiBatch = [...brandNewEntries, ...significantEdits, ...boundedMockUpgrades];
  let mockEntriesUpgraded = 0;
  let byokWarning = '';
  let aiTopicChannelsByTitle = new Map();
  if (needsAiBatch.length > 0) {
    const fallbackTitle = defaultTopicTitle || needsAiBatch[0].topicTitle || 'Ekşi Başlığı';
    const decisionsMap = await classifier.classifyEntries(fallbackTitle, needsAiBatch, {
      overrideApiKey,
      overrideProvider,
      overrideModel,
      overrideApiUrl
    });
    if (decisionsMap && decisionsMap.byokFallbackError) {
      byokWarning = String(decisionsMap.byokFallbackError);
    }
    if (decisionsMap && decisionsMap.topicChannelsByTitle instanceof Map) {
      aiTopicChannelsByTitle = decisionsMap.topicChannelsByTitle;
    }

    if (brandNewEntries.length > 0) {
      const insertValues = brandNewEntries.map((entry) => {
        const dec = decisionsMap.get(entry.entryId);
        return [
          entry.entryId,
          entry.internalTopicId,
          entry.author,
          entry.date,
          entry.content,
          entry.contentHash,
          entry.permalink,
          dec.category,
          dec.score,
          dec.probabilities.bilgi,
          dec.probabilities.mizah,
          dec.probabilities.ironi,
          dec.probabilities.yakinma,
          dec.provider,
          0
        ];
      });

      const insertEntriesSql = isPostgres()
        ? `INSERT INTO entries (
             entry_id, topic_id, author, entry_date, content, content_hash, permalink,
             category, score, prob_bilgi, prob_mizah, prob_ironi, prob_yakinma,
             classifier_provider, revision_count
           ) VALUES ?
           ON CONFLICT (entry_id) DO NOTHING`
        : `INSERT IGNORE INTO entries (
             entry_id, topic_id, author, entry_date, content, content_hash, permalink,
             category, score, prob_bilgi, prob_mizah, prob_ironi, prob_yakinma,
             classifier_provider, revision_count
           ) VALUES ?`;

      await pool.query(insertEntriesSql, [insertValues]);
    }

    for (const edit of significantEdits) {
      const prev = edit.existing;
      const dec = decisionsMap.get(edit.entryId);
      const nextRevNo = Number(prev.revision_count || 0) + 1;

      await pool.query(
        `INSERT INTO entry_revisions (
           entry_id, topic_id, revision_no, previous_content, previous_content_hash,
           previous_entry_date, previous_category, previous_score,
           previous_prob_bilgi, previous_prob_mizah, previous_prob_ironi, previous_prob_yakinma,
           previous_provider, change_ratio, reclassified
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          edit.entryId,
          prev.topic_id,
          nextRevNo,
          prev.content,
          edit.prevHash,
          prev.entry_date || '',
          prev.category,
          prev.score,
          prev.prob_bilgi,
          prev.prob_mizah,
          prev.prob_ironi,
          prev.prob_yakinma,
          prev.classifier_provider,
          edit.changeRatio
        ]
      );

      await pool.query(
        `UPDATE entries
         SET content = ?,
             content_hash = ?,
             entry_date = ?,
             category = ?,
             score = ?,
             prob_bilgi = ?,
             prob_mizah = ?,
             prob_ironi = ?,
             prob_yakinma = ?,
             classifier_provider = ?,
             revision_count = ?
         WHERE entry_id = ?`,
        [
          edit.content,
          edit.contentHash,
          edit.date || prev.entry_date,
          dec.category,
          dec.score,
          dec.probabilities.bilgi,
          dec.probabilities.mizah,
          dec.probabilities.ironi,
          dec.probabilities.yakinma,
          dec.provider,
          nextRevNo,
          edit.entryId
        ]
      );
    }

    for (const upgrade of boundedMockUpgrades) {
      const dec = decisionsMap.get(upgrade.entryId);
      if (!dec || !dec.provider || dec.provider === 'mock') {
        cachedEntriesSkipped += 1;
        continue;
      }
      await pool.query(
        `UPDATE entries
         SET category = ?,
             score = ?,
             prob_bilgi = ?,
             prob_mizah = ?,
             prob_ironi = ?,
             prob_yakinma = ?,
             classifier_provider = ?
         WHERE entry_id = ? AND classifier_provider = 'mock'`,
        [
          dec.category,
          dec.score,
          dec.probabilities.bilgi,
          dec.probabilities.mizah,
          dec.probabilities.ironi,
          dec.probabilities.yakinma,
          dec.provider,
          upgrade.entryId
        ]
      );
      mockEntriesUpgraded += 1;
    }
  }

  return {
    newEntriesClassified: brandNewEntries.length,
    cachedEntriesSkipped,
    minorEditsUpdated: minorEdits.length,
    significantEditsReclassified: significantEdits.length,
    mockEntriesUpgraded,
    aiTopicChannelsByTitle,
    ...(byokWarning ? { byokWarning } : {})
  };
}

/**
 * Altındaki entry'lerin kategori oranlarından başlık ağırlığını matematiksel olarak hesaplar (Bölüm 3-A.5).
 * Ayrı AI çağrısı yapılmaz.
 */
async function recalculateTopicRatios(pool, internalTopicId) {
  const [rows] = await pool.query(
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN category = 'bilgi' THEN 1 ELSE 0 END) AS bilgi_cnt,
       SUM(CASE WHEN category = 'mizah' THEN 1 ELSE 0 END) AS mizah_cnt,
       SUM(CASE WHEN category = 'ironi' THEN 1 ELSE 0 END) AS ironi_cnt,
       SUM(CASE WHEN category = 'yakinma' THEN 1 ELSE 0 END) AS yakinma_cnt
     FROM entries
     WHERE topic_id = ?`,
    [internalTopicId]
  );

  const stats = rows[0] || {};
  const total = Number(stats.total || 0);

  let infoRatio = 0;
  let humorRatio = 0;
  let ironyRatio = 0;
  let complaintRatio = 0;

  if (total > 0) {
    infoRatio = Number((Number(stats.bilgi_cnt || 0) / total).toFixed(4));
    humorRatio = Number((Number(stats.mizah_cnt || 0) / total).toFixed(4));
    ironyRatio = Number((Number(stats.ironi_cnt || 0) / total).toFixed(4));
    // Yuvarlama farkını son dilimde dengele
    complaintRatio = Number(Math.max(0, 1 - (infoRatio + humorRatio + ironyRatio)).toFixed(4));
  }

  await pool.query(
    `UPDATE topics
     SET entry_count = ?,
         info_ratio = ?,
         humor_ratio = ?,
         irony_ratio = ?,
         complaint_ratio = ?
     WHERE id = ?`,
    [total, infoRatio, humorRatio, ironyRatio, complaintRatio, internalTopicId]
  );

  const [updated] = await pool.query(`SELECT * FROM topics WHERE id = ?`, [internalTopicId]);
  return updated[0] ? formatTopicRow(updated[0]) : null;
}

/**
 * Başlığı kaydeder, YALNIZCA MySQL önbelleğinde bulunmayan yeni entry'leri sınıflandırır ve oranları günceller.
 */
async function upsertTopicAndClassifyEntries({
  topic,
  entries,
  channel = 'gundem',
  channels = [],
  replaceChannels = false,
  enableAiChannelTagging = true,
  classifier = classifierService,
  overrideApiKey = '',
  overrideProvider = 'auto',
  overrideModel = '',
  overrideApiUrl = ''
}) {
  const pool = getPool();
  const resolved = resolveTopicChannels(channel, channels);
  const cleanChannel = resolved.primaryChannel;
  const eksiTopicId = Number(topic.eksiTopicId);
  const title = String(topic.title || '').trim();
  const slug = String(topic.slug || slugifyTr(title)).trim();
  const sourceUrl = String(topic.sourceUrl || `${config.eksiBaseUrl}/${slug}--${eksiTopicId}`).trim();

  if (!Number.isInteger(eksiTopicId) || eksiTopicId <= 0 || !title) {
    const err = new Error('Geçersiz başlık verisi (eksiTopicId ve title zorunludur).');
    err.statusCode = 400;
    throw err;
  }

  const upsertTopicSql = isPostgres()
    ? `INSERT INTO topics (eksi_topic_id, slug, title, channel, source_url)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (eksi_topic_id) DO UPDATE SET
         slug = EXCLUDED.slug,
         title = EXCLUDED.title,
         channel = CASE WHEN EXCLUDED.channel <> 'gundem' THEN EXCLUDED.channel ELSE topics.channel END,
         source_url = EXCLUDED.source_url,
         updated_at = NOW()`
    : `INSERT INTO topics (eksi_topic_id, slug, title, channel, source_url)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         slug = VALUES(slug),
         title = VALUES(title),
         channel = IF(VALUES(channel) <> 'gundem', VALUES(channel), channel),
         source_url = VALUES(source_url)`;

  await pool.query(upsertTopicSql, [eksiTopicId, slug, title, cleanChannel, sourceUrl]);

  const [topicRows] = await pool.query(`SELECT * FROM topics WHERE eksi_topic_id = ?`, [eksiTopicId]);
  const topicRow = topicRows[0];

  if (replaceChannels && resolved.hasSpecificChannel) {
    await pool.query(`DELETE FROM topic_channels WHERE topic_id = ?`, [topicRow.id]);
  }

  // Birikimli çoklu kanal kaydı (mevcut kanalları silmeden Ekşi kaynaklı kanalları ekler)
  await saveTopicChannels(pool, topicRow.id, resolved.channelList, 'eksi');

  // Gelen entry listesini tekilleştir ve doğrula
  const validEntriesMap = new Map();
  for (const raw of entries || []) {
    const entryId = Number(raw?.entryId);
    const content = String(raw?.content || '').trim();
    if (!Number.isInteger(entryId) || entryId <= 0 || !content) continue;
    if (!validEntriesMap.has(entryId)) {
      validEntriesMap.set(entryId, {
        entryId,
        author: String(raw.author || 'anonim').trim().slice(0, 128),
        date: String(raw.date || '').trim().slice(0, 64),
        content,
        permalink: String(raw.permalink || `${config.eksiBaseUrl}/entry/${entryId}`).trim().slice(0, 512)
      });
    }
  }

  const uniqueIncoming = Array.from(validEntriesMap.values()).map((e) => ({
    ...e,
    internalTopicId: topicRow.id,
    topicTitle: title
  }));

  const stats = await processIncomingEntriesWithRevisions({
    pool,
    incomingEntries: uniqueIncoming,
    defaultTopicTitle: title,
    classifier,
    overrideApiKey,
    overrideProvider,
    overrideModel,
    overrideApiUrl
  });

  // Hibrit Öneri C: Aynı AI çağrısından gelen 27 konu kanalını 0 ekstra istekle birikimli kaydet
  let aiChannelsApplied = [];
  if (enableAiChannelTagging && stats.aiTopicChannelsByTitle instanceof Map) {
    const aiChannels = stats.aiTopicChannelsByTitle.get(normalizeTitleKey(title)) || [];
    if (aiChannels.length > 0) {
      aiChannelsApplied = await saveTopicChannels(pool, topicRow.id, aiChannels, 'ai');
      if (topicRow.channel === 'gundem' && aiChannelsApplied.length > 0) {
        await pool.query(`UPDATE topics SET channel = ? WHERE id = ? AND channel = 'gundem'`, [
          aiChannelsApplied[0],
          topicRow.id
        ]);
      }
    }
  }

  const updatedTopic = await recalculateTopicRatios(pool, topicRow.id);
  return {
    topic: updatedTopic,
    aiChannels: aiChannelsApplied,
    newEntriesClassified: stats.newEntriesClassified,
    cachedEntriesSkipped: stats.cachedEntriesSkipped,
    minorEditsUpdated: stats.minorEditsUpdated,
    significantEditsReclassified: stats.significantEditsReclassified,
    ...(stats.byokWarning ? { byokWarning: stats.byokWarning } : {})
  };
}

/**
 * POST /api/sync/:channel — Hedef Ekşi sunucusundan kanalı ve başlıklarını HTML olarak çekip senkronize eder.
 */
async function syncChannel(channelSlug, { baseUrl = config.eksiBaseUrl, classifier = classifierService } = {}) {
  const slug = String(channelSlug || 'gundem').toLowerCase().trim();
  const validChannel = config.channels.find((c) => c.slug === slug);
  if (!validChannel) {
    const err = new Error(`Geçersiz kanal: '${slug}'`);
    err.statusCode = 400;
    throw err;
  }

  const cleanBase = String(baseUrl).replace(/\/+$/, '');

  // SIFIR IP ENGELİ & SONSUZ TARAMA KİLİDİ: Gerçek eksisozluk.com adresine arka planda toplu tarama ASLA yapılmaz!
  if (!isLocalLoopbackUrl(cleanBase)) {
    const err = new Error(
      'Güvenlik kilidi: Gerçek Ekşi Sözlük modunda arka planda toplu kanal taraması kapalıdır (Sıfır IP Engeli ilkesi). Başlıklar yalnızca tarayıcı eklentisiyle siz gezinirken pasif olarak beslenir.'
    );
    err.statusCode = 403;
    throw err;
  }

  const channelPath = slug === 'gundem' ? '/basliklar/gundem' : `/basliklar/kanal/${encodeURIComponent(slug)}`;
  const channelRes = await fetch(`${cleanBase}${channelPath}`, {
    signal: AbortSignal.timeout(8000)
  });
  if (!channelRes.ok) {
    const err = new Error(`Kanal sayfası alınamadı (${channelRes.status}): ${cleanBase}${channelPath}`);
    err.statusCode = 502;
    throw err;
  }

  const channelHtml = await channelRes.text();
  const discoveredTopics = parseChannelHtml(channelHtml, cleanBase);
  const boundedTopics = discoveredTopics.slice(0, config.safety.maxTopicsPerSync);

  // Mock/yerel senkronizasyon canlı akış (gundem/basiboslar) için eski snapshot kalıntılarını temizler
  if (LIVE_FEED_SLUGS.has(slug)) {
    await getPool().query('DELETE FROM feed_snapshots WHERE feed_slug = ?', [slug]);
  }

  let totalNewEntries = 0;
  let totalCachedEntries = 0;
  const syncedTopics = [];
  const beforeStats = classifier.getStats();

  for (const item of boundedTopics) {
    const topicUrl = `${cleanBase}/${encodeURIComponent(item.slug)}--${item.eksiTopicId}`;
    const topicRes = await fetch(topicUrl, {
      signal: AbortSignal.timeout(8000)
    });
    if (!topicRes.ok) continue;

    const topicHtml = await topicRes.text();
    const parsed = parseTopicHtml(topicHtml, topicUrl, cleanBase);
    const boundedEntries = parsed.entries.slice(0, config.safety.maxEntriesPerTopicSync);
    const result = await upsertTopicAndClassifyEntries({
      topic: parsed.topic,
      entries: boundedEntries,
      channel: slug,
      enableAiChannelTagging: false,
      classifier
    });

    totalNewEntries += result.newEntriesClassified;
    totalCachedEntries += result.cachedEntriesSkipped;
    syncedTopics.push(result.topic);
  }

  const afterStats = classifier.getStats();

  return {
    ok: true,
    channel: slug,
    topicsDiscovered: discoveredTopics.length,
    topicsSynced: syncedTopics.length,
    newEntriesClassified: totalNewEntries,
    cachedEntriesSkipped: totalCachedEntries,
    classifierBatchCallsUsed: afterStats.batchCalls - beforeStats.batchCalls,
    topics: syncedTopics
  };
}

/**
 * POST /api/ingest — Pasif Chrome eklentisinden okunan DOM verisini doğrular, sınırlar ve kaydeder.
 */
async function ingestFromExtension(
  payload,
  {
    classifier = classifierService,
    overrideApiKey = '',
    overrideProvider = 'auto',
    overrideModel = '',
    overrideApiUrl = ''
  } = {}
) {
  if (!payload || typeof payload !== 'object') {
    const err = new Error('Geçersiz ingest gövdesi.');
    err.statusCode = 400;
    throw err;
  }

  const pageUrl = String(payload.url || '').trim();
  if (!pageUrl || !isAllowedEksiUrl(pageUrl)) {
    const err = new Error('Gizlilik filtresi: Bu URL kabul edilmiyor.');
    err.statusCode = 403;
    throw err;
  }

  const parsedUrl = parseTopicUrl(pageUrl);
  const rawTopic = payload.topic || {};
  const eksiTopicId = Number(rawTopic.eksiTopicId || parsedUrl?.eksiTopicId || 0);
  const title = String(rawTopic.title || '').trim();
  const slug = String(rawTopic.slug || parsedUrl?.slug || (title ? slugifyTr(title) : '')).trim();
  const rawEntries = Array.isArray(payload.entries) ? payload.entries : [];
  const entries = rawEntries.slice(0, config.safety.maxIngestEntries);

  if (!eksiTopicId || !title || entries.length === 0) {
    const err = new Error('Ingest için geçerli eksiTopicId, title ve en az 1 entry zorunludur.');
    err.statusCode = 400;
    throw err;
  }

  // Aynı başlık şu anda işleniyorsa ikinci paralel çağrıyı bekle / tekrarlama
  const lockKey = `ingest:${eksiTopicId}`;
  if (inFlightTopicPromises.has(lockKey)) {
    return inFlightTopicPromises.get(lockKey);
  }

  let originBase = config.eksiBaseUrl;
  try {
    originBase = new URL(pageUrl).origin;
  } catch {
    // ignore
  }

  const rawChannels = Array.isArray(payload.channels) ? payload.channels : [];
  const resolved = resolveTopicChannels(payload.channel || 'gundem', rawChannels);
  const workPromise = upsertTopicAndClassifyEntries({
    topic: {
      eksiTopicId,
      slug,
      title,
      sourceUrl: `${originBase}/${slug}--${eksiTopicId}`
    },
    entries,
    channel: resolved.primaryChannel,
    channels: resolved.channelList,
    // Birikimli çoklu kanal: mevcut kanalları silmez; yalnızca yeni Ekşi/AI kanallarını ekler
    replaceChannels: false,
    enableAiChannelTagging: true,
    classifier,
    overrideApiKey,
    overrideProvider,
    overrideModel,
    overrideApiUrl
  })
    .then((result) => ({ ok: true, ...result }))
    .finally(() => {
      inFlightTopicPromises.delete(lockKey);
    });

  inFlightTopicPromises.set(lockKey, workPromise);
  return workPromise;
}

/**
 * POST /api/ingest-batch — Gerçek Ekşi kanal/gündem akış sayfasındaki (.topic-item) çoklu başlıkları
 * TEK BİR toplu Gemini çağrısıyla (1 RPM) sınıflandırıp kaydeder.
 */
async function ingestBatchFromExtension(
  payload,
  {
    classifier = classifierService,
    overrideApiKey = '',
    overrideProvider = 'auto',
    overrideModel = '',
    overrideApiUrl = ''
  } = {}
) {
  if (!payload || typeof payload !== 'object') {
    const err = new Error('Geçersiz ingest-batch gövdesi.');
    err.statusCode = 400;
    throw err;
  }

  const pageUrl = String(payload.url || '').trim();
  if (!pageUrl || !isAllowedEksiUrl(pageUrl)) {
    const err = new Error('Gizlilik filtresi: Bu URL kabul edilmiyor.');
    err.statusCode = 403;
    throw err;
  }

  const rawList = Array.isArray(payload.items)
    ? payload.items
    : Array.isArray(payload.topics)
      ? payload.topics
      : [];
  const rawItems = rawList.slice(0, 8);
  if (rawItems.length === 0) {
    return { ok: true, topicsProcessed: 0, newEntriesClassified: 0 };
  }

  let originBase = config.eksiBaseUrl;
  try {
    originBase = new URL(pageUrl).origin;
  } catch {
    // ignore
  }

  const pageChannels = Array.isArray(payload.channels) ? payload.channels : [];
  const pool = getPool();
  const preparedTopics = [];
  const candidateEntries = [];

  for (const item of rawItems) {
    const eksiTopicId = Number(item?.topic?.eksiTopicId || 0);
    const title = String(item?.topic?.title || '').trim();
    const slug = String(item?.topic?.slug || (title ? slugifyTr(title) : '')).trim();
    if (!eksiTopicId || !title) continue;

    const itemResolved = resolveTopicChannels(
      item.channel || payload.channel || 'gundem',
      [...(Array.isArray(item.channels) ? item.channels : []), ...pageChannels]
    );
    const itemPrimaryChannel = itemResolved.primaryChannel;

    const sourceUrl = `${originBase}/${slug}--${eksiTopicId}`;
    const upsertTopicSql = isPostgres()
      ? `INSERT INTO topics (eksi_topic_id, slug, title, channel, source_url)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (eksi_topic_id) DO UPDATE SET
           slug = EXCLUDED.slug,
           title = EXCLUDED.title,
           channel = CASE WHEN EXCLUDED.channel <> 'gundem' THEN EXCLUDED.channel ELSE topics.channel END,
           source_url = EXCLUDED.source_url,
           updated_at = NOW()`
      : `INSERT INTO topics (eksi_topic_id, slug, title, channel, source_url)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           slug = VALUES(slug),
           title = VALUES(title),
           channel = IF(VALUES(channel) <> 'gundem', VALUES(channel), channel),
           source_url = VALUES(source_url)`;

    await pool.query(upsertTopicSql, [eksiTopicId, slug, title, itemPrimaryChannel, sourceUrl]);

    const [tRows] = await pool.query(`SELECT * FROM topics WHERE eksi_topic_id = ?`, [eksiTopicId]);
    const topicRow = tRows[0];
    if (!topicRow) continue;

    await saveTopicChannels(pool, topicRow.id, itemResolved.channelList, 'eksi');

    preparedTopics.push(topicRow);

    for (const rawEntry of (item.entries || []).slice(0, 10)) {
      if (candidateEntries.length >= config.safety.maxIngestEntries) break;
      const entryId = Number(rawEntry?.entryId);
      const content = String(rawEntry?.content || '').trim();
      if (!Number.isInteger(entryId) || entryId <= 0 || !content) continue;
      candidateEntries.push({
        entryId,
        internalTopicId: topicRow.id,
        topicTitle: title,
        author: String(rawEntry.author || 'anonim').trim().slice(0, 128),
        date: String(rawEntry.date || '').trim().slice(0, 64),
        content,
        permalink: String(rawEntry.permalink || `${originBase}/entry/${entryId}`).trim().slice(0, 512)
      });
    }
  }

  const uniqueByEntryId = new Map();
  for (const ce of candidateEntries) {
    if (!uniqueByEntryId.has(ce.entryId)) uniqueByEntryId.set(ce.entryId, ce);
  }
  const allIncoming = Array.from(uniqueByEntryId.values());

  const stats = await processIncomingEntriesWithRevisions({
    pool,
    incomingEntries: allIncoming,
    defaultTopicTitle: allIncoming[0]?.topicTitle || 'Ekşi Başlığı',
    classifier,
    overrideApiKey,
    overrideProvider,
    overrideModel,
    overrideApiUrl
  });

  const updatedTopics = [];
  for (const tRow of preparedTopics) {
    if (stats.aiTopicChannelsByTitle instanceof Map) {
      const aiChannels = stats.aiTopicChannelsByTitle.get(normalizeTitleKey(tRow.title)) || [];
      if (aiChannels.length > 0) {
        const savedAi = await saveTopicChannels(pool, tRow.id, aiChannels, 'ai');
        if (tRow.channel === 'gundem' && savedAi.length > 0) {
          await pool.query(`UPDATE topics SET channel = ? WHERE id = ? AND channel = 'gundem'`, [
            savedAi[0],
            tRow.id
          ]);
        }
      }
    }
    const updated = await recalculateTopicRatios(pool, tRow.id);
    if (updated) updatedTopics.push(updated);
  }

  return {
    ok: true,
    topicsProcessed: updatedTopics.length,
    newEntriesClassified: stats.newEntriesClassified,
    cachedEntriesSkipped: stats.cachedEntriesSkipped,
    minorEditsUpdated: stats.minorEditsUpdated,
    significantEditsReclassified: stats.significantEditsReclassified,
    ...(stats.byokWarning ? { byokWarning: stats.byokWarning } : {}),
    topics: updatedTopics
  };
}

/**
 * POST /api/feed-snapshot — Pasif Chrome eklentisinin ekranda gördüğü Ekşi sol sütun listesini
 * (gündem, debe, başıboşlar veya 27 konu kanalı) tek hafif paketle anlık görüntü olarak kaydeder.
 * - gundem / debe / basiboslar: Son 1. sayfa görüntüsü eskisini atomik değiştirir (düşen başlıklar anında düşer).
 * - 27 konu kanalı: Mevcut başlıklar için birikimli olarak Ekşi kanal etiketini ('eksi') ekler, eskisini silmez.
 */
async function saveFeedSnapshot(payload) {
  if (!payload || typeof payload !== 'object') {
    const err = new Error('Geçersiz feed-snapshot gövdesi.');
    err.statusCode = 400;
    throw err;
  }

  const pageUrl = String(payload.url || '').trim();
  if (!pageUrl || !isAllowedEksiUrl(pageUrl)) {
    const err = new Error('Gizlilik filtresi: Bu URL kabul edilmiyor.');
    err.statusCode = 403;
    throw err;
  }

  const feedSlug = matchKnownChannelSlug(payload.feed || payload.channel || '');
  if (!feedSlug) {
    const err = new Error('Geçersiz akış/kanal adı.');
    err.statusCode = 400;
    throw err;
  }

  const pageNum = Math.max(1, Number(payload.page || 1) || 1);
  const rawItems = Array.isArray(payload.items) ? payload.items.slice(0, 80) : [];
  if (rawItems.length === 0) {
    return { ok: true, feed: feedSlug, savedCount: 0, linkedExistingTopics: 0, replaced: false };
  }

  const isDebe = feedSlug === 'debe';
  const normalizedItems = [];
  const seenKeys = new Set();

  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i] || {};
    const title = String(raw.title || '').replace(/\s+/g, ' ').trim().slice(0, 255);
    const href = String(raw.href || '').trim().slice(0, 512);

    if (isDebe) {
      const entryId =
        Number(raw.entryId) ||
        parseEntryIdFromInput(href) ||
        0;
      if (!Number.isInteger(entryId) || entryId <= 0) continue;
      const key = `e:${entryId}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      normalizedItems.push({
        rank: normalizedItems.length + 1,
        itemType: 'entry',
        eksiTopicId: Number(raw.eksiTopicId) || 0,
        entryId,
        title,
        href: href || `/entry/${entryId}`
      });
    } else {
      const parsedHref = href ? parseTopicUrl(href) : null;
      const eksiTopicId = Number(raw.eksiTopicId) || parsedHref?.eksiTopicId || 0;
      if (!Number.isInteger(eksiTopicId) || eksiTopicId <= 0) continue;
      const key = `t:${eksiTopicId}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      normalizedItems.push({
        rank: normalizedItems.length + 1,
        itemType: 'topic',
        eksiTopicId,
        entryId: 0,
        title,
        href: href || `/${parsedHref?.slug || 'baslik'}--${eksiTopicId}`
      });
    }
  }

  if (normalizedItems.length === 0) {
    return { ok: true, feed: feedSlug, savedCount: 0, linkedExistingTopics: 0, replaced: false };
  }

  const pool = getPool();
  let linkedExistingTopics = 0;

  // 27 konu kanalından birinin sol sütun listesi geldiyse, veritabanında zaten var olan başlıkları
  // birikimli olarak (eski kanalları silmeden!) bu kanala 'eksi' kaynağıyla bağla.
  if (TOPIC_CHANNEL_SET.has(feedSlug)) {
    const topicIds = normalizedItems.map((it) => it.eksiTopicId).filter((id) => id > 0);
    if (topicIds.length > 0) {
      const [existingTopics] = await pool.query(
        `SELECT id, channel FROM topics WHERE eksi_topic_id IN (?)`,
        [topicIds]
      );
      for (const tRow of existingTopics) {
        await saveTopicChannels(pool, tRow.id, [feedSlug], 'eksi');
        if (tRow.channel === 'gundem') {
          await pool.query(`UPDATE topics SET channel = ? WHERE id = ? AND channel = 'gundem'`, [
            feedSlug,
            tRow.id
          ]);
        }
        linkedExistingTopics += 1;
      }
    }
  }

  // Yalnızca 1. sayfa ana snapshot'ı günceller (2. sayfa listesi 1. sayfayı ezmez!)
  if (pageNum !== 1) {
    return {
      ok: true,
      feed: feedSlug,
      savedCount: 0,
      linkedExistingTopics,
      replaced: false,
      reason: 'non_first_page'
    };
  }

  // Kısa aralıkta birebir aynı listenin tekrar yazılmasını önle (test ortamında kapalı)
  const signature = normalizedItems.map((it) => (isDebe ? it.entryId : it.eksiTopicId)).join(',');
  const now = Date.now();
  const prevGuard = lastSnapshotGuard.get(feedSlug);
  if (
    !config.isTestEnv &&
    prevGuard &&
    prevGuard.signature === signature &&
    now - prevGuard.ts < 15000
  ) {
    return {
      ok: true,
      feed: feedSlug,
      savedCount: normalizedItems.length,
      linkedExistingTopics,
      replaced: false,
      reason: 'dedup_recent'
    };
  }

  // Yarım yüklenmiş DOM koruması: Son 10 dk içinde >=15 öğelik tam snapshot varsa,
  // çok küçük (<10 ve üçte birinden az) bir liste mevcut canlı listeyi ezmesin.
  const [existingSnapMeta] = await pool.query(
    `SELECT COUNT(*) AS cnt, MAX(captured_at) AS latest_ts FROM feed_snapshots WHERE feed_slug = ?`,
    [feedSlug]
  );
  const existingCnt = Number(existingSnapMeta[0]?.cnt || 0);
  const existingTs = existingSnapMeta[0]?.latest_ts
    ? new Date(existingSnapMeta[0].latest_ts).getTime()
    : 0;
  if (
    existingCnt >= 15 &&
    now - existingTs < 10 * 60 * 1000 &&
    normalizedItems.length < Math.min(10, Math.floor(existingCnt / 3))
  ) {
    return {
      ok: true,
      feed: feedSlug,
      savedCount: 0,
      linkedExistingTopics,
      replaced: false,
      reason: 'partial_list_ignored'
    };
  }

  await pool.query(`DELETE FROM feed_snapshots WHERE feed_slug = ?`, [feedSlug]);
  const insertValues = normalizedItems.map((it) => [
    feedSlug,
    it.rank,
    it.itemType,
    it.eksiTopicId,
    it.entryId,
    it.title,
    it.href
  ]);

  await pool.query(
    `INSERT INTO feed_snapshots (
       feed_slug, item_rank, item_type, eksi_topic_id, entry_id, title, href
     ) VALUES ?`,
    [insertValues]
  );

  lastSnapshotGuard.set(feedSlug, { signature, ts: now });

  return {
    ok: true,
    feed: feedSlug,
    savedCount: normalizedItems.length,
    linkedExistingTopics,
    replaced: true
  };
}

/**
 * GET /api/topics?channel=...&minInfoRatio=0.5 (Snapshot metaverisiyle birlikte)
 */
async function listTopicsWithMeta({
  channel = 'gundem',
  minInfoRatio = config.highDensityThreshold,
  baseUrl = config.eksiBaseUrl
} = {}) {
  const pool = getPool();
  const slug = String(channel || 'gundem').toLowerCase().trim();
  const minRatio = Number.isFinite(Number(minInfoRatio)) ? Number(minInfoRatio) : config.highDensityThreshold;
  const sourceClause = buildSourceFilterSql('t', baseUrl);

  if (slug === 'all' || slug === 'yogun') {
    const [rows] = await pool.query(
      `SELECT t.*
       FROM topics t
       WHERE t.entry_count > 0 AND t.info_ratio >= ?${sourceClause}
       ORDER BY t.info_ratio DESC, t.entry_count DESC, t.eksi_topic_id ASC`,
      [minRatio]
    );
    return {
      topics: rows.map(formatTopicRow),
      snapshot: { hasSnapshot: false, feed: slug }
    };
  }

  // Canlı akışlar (gündem, başıboşlar): Son feed_snapshots görüntüsü varsa YALNIZCA o listedeki başlıkları Ekşi sırasıyla döndür!
  if (slug === 'gundem' || slug === 'basiboslar') {
    const [snapStatsRows] = await pool.query(
      `SELECT COUNT(*) AS total_cnt, MAX(captured_at) AS captured_at
       FROM feed_snapshots
       WHERE feed_slug = ? AND item_type = 'topic'`,
      [slug]
    );
    const totalInFeed = Number(snapStatsRows[0]?.total_cnt || 0);
    if (totalInFeed > 0) {
      const [analyzedRows] = await pool.query(
        `SELECT COUNT(*) AS cnt
         FROM feed_snapshots fs
         INNER JOIN topics t ON t.eksi_topic_id = fs.eksi_topic_id
         WHERE fs.feed_slug = ? AND fs.item_type = 'topic' AND t.entry_count > 0${sourceClause}`,
        [slug]
      );
      const analyzedInFeed = Number(analyzedRows[0]?.cnt || 0);

      const [liveRows] = await pool.query(
        `SELECT t.*, fs.item_rank AS _feed_rank
         FROM feed_snapshots fs
         INNER JOIN topics t ON t.eksi_topic_id = fs.eksi_topic_id
         WHERE fs.feed_slug = ?
           AND fs.item_type = 'topic'
           AND t.entry_count > 0
           AND t.info_ratio >= ?${sourceClause}
         ORDER BY fs.item_rank ASC`,
        [slug, minRatio]
      );

      const topics = liveRows.map((row) => ({
        ...formatTopicRow(row),
        feedRank: Number(row._feed_rank || 0)
      }));

      return {
        topics,
        snapshot: {
          hasSnapshot: true,
          feed: slug,
          totalInFeed,
          analyzedInFeed,
          highDensityInFeed: topics.length,
          capturedAt: snapStatsRows[0]?.captured_at || null
        }
      };
    }
  }

  // 27 konu kanalı (veya snapshot henüz oluşmamışsa yerel mock yedeği):
  // Birikimli çoklu kanal tablosu (hem 'eksi' hem 'ai' kaynaklı etiketler)
  const [rows] = await pool.query(
    `SELECT DISTINCT t.*
     FROM topics t
     LEFT JOIN topic_channels tc ON tc.topic_id = t.id
     WHERE t.entry_count > 0
       AND (t.channel = ? OR tc.channel = ?)
       AND t.info_ratio >= ?${sourceClause}
     ORDER BY t.info_ratio DESC, t.entry_count DESC, t.eksi_topic_id ASC`,
    [slug, slug, minRatio]
  );

  const topics = rows.map(formatTopicRow);
  return {
    topics,
    snapshot: {
      hasSnapshot: false,
      feed: slug,
      totalInFeed: 0,
      analyzedInFeed: 0,
      highDensityInFeed: topics.length,
      capturedAt: null
    }
  };
}

async function listTopics(opts = {}) {
  const { topics } = await listTopicsWithMeta(opts);
  return topics;
}

/**
 * GET /api/debe?includeAll=0|1 — Ekşi DEBE canlı snapshot'ındaki tekil entry'leri Ekşi sırasıyla döner.
 * Varsayılan olarak bilgi yoğunluğu yüksek (category='bilgi' veya prob_bilgi>=0.5) DEBE entry'lerini listeler.
 */
async function listDebeEntries({ includeAll = false, baseUrl = config.eksiBaseUrl } = {}) {
  const pool = getPool();
  const cleanBase = String(baseUrl || config.eksiBaseUrl).replace(/\/+$/, '');
  const sourceClause = buildSourceFilterSql('t', cleanBase);

  const [snapRows] = await pool.query(
    `SELECT item_rank, entry_id, eksi_topic_id, title, href, captured_at
     FROM feed_snapshots
     WHERE feed_slug = 'debe' AND item_type = 'entry'
     ORDER BY item_rank ASC`
  );

  if (snapRows.length > 0) {
    const entryIds = snapRows.map((r) => Number(r.entry_id)).filter((id) => id > 0);
    const [matchedRows] =
      entryIds.length > 0
        ? await pool.query(
            `SELECT e.*, t.eksi_topic_id AS _eksi_topic_id, t.slug AS _topic_slug,
                    t.title AS _topic_title, t.channel AS _topic_channel,
                    t.source_url AS _topic_source_url, t.entry_count AS _topic_entry_count,
                    t.info_ratio AS _topic_info_ratio, t.humor_ratio AS _topic_humor_ratio,
                    t.irony_ratio AS _topic_irony_ratio, t.complaint_ratio AS _topic_complaint_ratio
             FROM entries e
             INNER JOIN topics t ON t.id = e.topic_id
             WHERE e.entry_id IN (?)${sourceClause}`,
            [entryIds]
          )
        : [[]];

    const byEntryId = new Map();
    for (const r of matchedRows) {
      byEntryId.set(Number(r.entry_id), r);
    }

    const allAnalyzed = [];
    const pendingItems = [];

    for (const snap of snapRows) {
      const eId = Number(snap.entry_id);
      const row = byEntryId.get(eId);
      if (!row) {
        if (pendingItems.length < 15) {
          pendingItems.push({
            rank: Number(snap.item_rank),
            entryId: eId,
            title: snap.title || `Entry #${eId}`,
            eksiEntryUrl: `${cleanBase}/entry/${eId}`
          });
        }
        continue;
      }

      const formattedEntry = formatEntryRow(row);
      const formattedTopic = formatTopicRow({
        id: row.topic_id,
        eksi_topic_id: row._eksi_topic_id,
        slug: row._topic_slug,
        title: row._topic_title,
        channel: row._topic_channel,
        source_url: row._topic_source_url,
        entry_count: row._topic_entry_count,
        info_ratio: row._topic_info_ratio,
        humor_ratio: row._topic_humor_ratio,
        irony_ratio: row._topic_irony_ratio,
        complaint_ratio: row._topic_complaint_ratio
      });

      const isHighInfo =
        formattedEntry.category === 'bilgi' || formattedEntry.probabilities.bilgi >= 0.5;

      allAnalyzed.push({
        ...formattedEntry,
        rank: Number(snap.item_rank),
        isHighInfo,
        topicTitle: formattedTopic.title,
        eksiTopicId: formattedTopic.eksiTopicId,
        topicChannel: formattedTopic.channel,
        topicInfoRatio: formattedTopic.infoRatio,
        topicIsHighDensity: formattedTopic.isHighDensity,
        topicEksiUrl: formattedTopic.eksiUrl
      });
    }

    const highInfoEntries = allAnalyzed.filter((e) => e.isHighInfo);
    return {
      ok: true,
      feed: 'debe',
      includeAll: Boolean(includeAll),
      snapshot: {
        hasSnapshot: true,
        feed: 'debe',
        totalInFeed: snapRows.length,
        analyzedInFeed: allAnalyzed.length,
        highInfoInFeed: highInfoEntries.length,
        capturedAt: snapRows[0]?.captured_at || null
      },
      entries: includeAll ? allAnalyzed : highInfoEntries,
      pendingItems
    };
  }

  // Henüz canlı DEBE snapshot'ı alınmamışsa, 'debe' olarak etiketlenmiş başlıklardaki entry'leri yedek olarak döndür
  const [fallbackRows] = await pool.query(
    `SELECT DISTINCT e.*, t.eksi_topic_id AS _eksi_topic_id, t.slug AS _topic_slug,
            t.title AS _topic_title, t.channel AS _topic_channel,
            t.source_url AS _topic_source_url, t.entry_count AS _topic_entry_count,
            t.info_ratio AS _topic_info_ratio, t.humor_ratio AS _topic_humor_ratio,
            t.irony_ratio AS _topic_irony_ratio, t.complaint_ratio AS _topic_complaint_ratio
     FROM entries e
     INNER JOIN topics t ON t.id = e.topic_id
     LEFT JOIN topic_channels tc ON tc.topic_id = t.id
     WHERE (t.channel = 'debe' OR tc.channel = 'debe')${sourceClause}
     ORDER BY e.score DESC, e.entry_id DESC
     LIMIT 50`
  );

  const fallbackAll = fallbackRows.map((row, idx) => {
    const formattedEntry = formatEntryRow(row);
    const formattedTopic = formatTopicRow({
      id: row.topic_id,
      eksi_topic_id: row._eksi_topic_id,
      slug: row._topic_slug,
      title: row._topic_title,
      channel: row._topic_channel,
      source_url: row._topic_source_url,
      entry_count: row._topic_entry_count,
      info_ratio: row._topic_info_ratio,
      humor_ratio: row._topic_humor_ratio,
      irony_ratio: row._topic_irony_ratio,
      complaint_ratio: row._topic_complaint_ratio
    });
    const isHighInfo =
      formattedEntry.category === 'bilgi' || formattedEntry.probabilities.bilgi >= 0.5;
    return {
      ...formattedEntry,
      rank: idx + 1,
      isHighInfo,
      topicTitle: formattedTopic.title,
      eksiTopicId: formattedTopic.eksiTopicId,
      topicChannel: formattedTopic.channel,
      topicInfoRatio: formattedTopic.infoRatio,
      topicIsHighDensity: formattedTopic.isHighDensity,
      topicEksiUrl: formattedTopic.eksiUrl
    };
  });

  const fallbackHigh = fallbackAll.filter((e) => e.isHighInfo);
  return {
    ok: true,
    feed: 'debe',
    includeAll: Boolean(includeAll),
    snapshot: {
      hasSnapshot: false,
      feed: 'debe',
      totalInFeed: 0,
      analyzedInFeed: fallbackAll.length,
      highInfoInFeed: fallbackHigh.length,
      capturedAt: null
    },
    entries: includeAll ? fallbackAll : fallbackHigh,
    pendingItems: []
  };
}

/**
 * GET /api/topics/:id/entries?categories=...&mode=OR|AND&minScore=...&includeFiltered=...
 */
async function getTopicEntries(
  topicIdentifier,
  {
    categories = '',
    mode = 'OR',
    minScore = 1,
    includeFiltered = false,
    classifier = classifierService,
    overrideApiKey = '',
    overrideProvider = 'auto',
    overrideModel = '',
    overrideApiUrl = ''
  } = {}
) {
  const pool = getPool();
  const numericId = Number(topicIdentifier);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    const err = new Error('Geçersiz başlık kimliği.');
    err.statusCode = 400;
    throw err;
  }

  const [topicRows] = await pool.query(
    `SELECT * FROM topics WHERE id = ? OR eksi_topic_id = ? ORDER BY CASE WHEN eksi_topic_id = ? THEN 0 ELSE 1 END ASC LIMIT 1`,
    [numericId, numericId, numericId]
  );

  if (!topicRows[0]) {
    const err = new Error('Başlık bulunamadı.');
    err.statusCode = 404;
    throw err;
  }

  let topic = formatTopicRow(topicRows[0]);
  let [allEntryRows] = await pool.query(
    `SELECT * FROM entries WHERE topic_id = ? ORDER BY score DESC, entry_id ASC`,
    [topic.id]
  );

  // Başlık açıldığında yalnızca önceden 'mock' yedeğine düşmüş entry'ler varsa tek seferliğine gerçek AI'ya yükselt
  const mockRows = allEntryRows.filter((r) => r.classifier_provider === 'mock');
  if (mockRows.length > 0) {
    const upgraded = await upgradeMockRowsForTopic(pool, topic, mockRows, {
      classifier,
      overrideApiKey,
      overrideProvider,
      overrideModel,
      overrideApiUrl
    });
    if (upgraded > 0) {
      const [freshTopicRows] = await pool.query(`SELECT * FROM topics WHERE id = ? LIMIT 1`, [
        topic.id
      ]);
      if (freshTopicRows[0]) {
        topic = formatTopicRow(freshTopicRows[0]);
      }
      const [freshEntryRows] = await pool.query(
        `SELECT * FROM entries WHERE topic_id = ? ORDER BY score DESC, entry_id ASC`,
        [topic.id]
      );
      allEntryRows = freshEntryRows;
    }
  }

  const selectedCats = String(categories || '')
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .filter((c) => VALID_CATEGORIES.includes(c));

  const filterMode = String(mode || 'OR').toUpperCase() === 'AND' ? 'AND' : 'OR';
  const scoreFloor = Math.max(1, Math.min(10, Number(minScore) || 1));

  const formattedAll = allEntryRows.map((row) => {
    const entry = formatEntryRow(row);
    const passesScore = entry.score >= scoreFloor;

    let passesCategory = true;
    if (selectedCats.length === 1) {
      passesCategory = entry.category === selectedCats[0];
    } else if (selectedCats.length > 1) {
      if (filterMode === 'OR') {
        passesCategory = selectedCats.includes(entry.category);
      } else {
        // VE (AND) modu: Seçilen her kategoride anlamlı olasılık (>= 0.15) ve baskın kategorinin seçilenler içinde olması
        passesCategory =
          selectedCats.includes(entry.category) &&
          selectedCats.every((cat) => entry.probabilities[cat] >= 0.15);
      }
    }

    const matched = passesScore && passesCategory;
    return {
      ...entry,
      matched,
      isFilteredOut: !matched
    };
  });

  const matchedEntries = formattedAll.filter((e) => e.matched);

  return {
    topic,
    filters: {
      categories: selectedCats,
      mode: filterMode,
      minScore: scoreFloor,
      includeFiltered: Boolean(includeFiltered)
    },
    totalCount: formattedAll.length,
    matchedCount: matchedEntries.length,
    entries: includeFiltered ? formattedAll : matchedEntries
  };
}

/**
 * Türkçe küçük harf dönüşümü (İ -> i, I -> ı uyumlu)
 */
function toLowerTr(str) {
  return String(str || '').toLocaleLowerCase('tr-TR');
}

/**
 * GET /api/search?q=...&mode=dropdown|full
 * MySQL FULLTEXT (MATCH(title) AGAINST(? IN BOOLEAN MODE)) + Türkçe kısa kelime/ek LIKE hibrit araması (#5)
 * ve Bölüm 3-C kesin arama eşiği kuralları.
 */
async function searchTopics({ q = '', mode = 'full', baseUrl = config.eksiBaseUrl } = {}) {
  const pool = getPool();
  const searchMode = String(mode || 'full').toLowerCase() === 'dropdown' ? 'dropdown' : 'full';
  const sourceClause = buildSourceFilterSql('', baseUrl);
  const cleaned = String(q || '')
    .replace(/[+\-><()~*"@]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return {
      query: '',
      mode: searchMode,
      layout: 'empty',
      highDensity: [],
      lowDensity: [],
      highDensityCount: 0,
      lowDensityCount: 0,
      showLowDensityToggle: false,
      lowDensityCollapsedByDefault: true,
      toggleLabel: null,
      dividerLabel: null,
      emptyHighNotice: null
    };
  }

  const tokens = toLowerTr(cleaned).split(' ').filter(Boolean);
  const mergedById = new Map();

  // 1) Birincil Arama: MySQL'de FULLTEXT IN BOOLEAN MODE; PostgreSQL'de ILIKE hibrit arama
  if (!isPostgres()) {
    const ftTokens = tokens.filter((t) => t.length >= 2).map((t) => `+${t}*`);
    if (ftTokens.length > 0) {
      const booleanExpr = ftTokens.join(' ');
      const [ftRows] = await pool.query(
        `SELECT *, MATCH(title) AGAINST(? IN BOOLEAN MODE) AS relevance
         FROM topics
         WHERE entry_count > 0
           AND MATCH(title) AGAINST(? IN BOOLEAN MODE)${sourceClause}
         ORDER BY info_ratio DESC, relevance DESC, entry_count DESC`,
        [booleanExpr, booleanExpr]
      );
      for (const row of ftRows) {
        mergedById.set(Number(row.id), row);
      }
    }
  }

  // 2) Hibrit Yedek (#5) & PostgreSQL Birincil Arama: Türkçe kısa kelime/ek uyumlu LIKE / ILIKE
  const likeOp = isPostgres() ? 'ILIKE' : 'LIKE';
  const likeClauses = tokens.map(() => `title ${likeOp} ?`);
  const likeParams = tokens.map((t) => `%${t}%`);
  const [likeRows] = await pool.query(
    `SELECT *
     FROM topics
     WHERE entry_count > 0 AND (${likeClauses.join(' AND ')})${sourceClause}
     ORDER BY info_ratio DESC, entry_count DESC`,
    likeParams
  );

  for (const row of likeRows) {
    const id = Number(row.id);
    if (mergedById.has(id)) continue;

    // 2 harfli kısa kelimelerde ("ai" -> "faiz" yanlış eşleşmesini önlemek için) kelime başı sınırı uygula
    const titleWords = toLowerTr(row.title).split(/\s+/);
    const shortTokensValid = tokens.every((tok) => {
      if (tok.length <= 2) {
        return titleWords.some((w) => w === tok || w.startsWith(tok));
      }
      return true;
    });

    if (shortTokensValid) {
      mergedById.set(id, row);
    }
  }

  const allMatched = Array.from(mergedById.values())
    .map(formatTopicRow)
    .sort((a, b) => b.infoRatio - a.infoRatio || b.entryCount - a.entryCount || a.eksiTopicId - b.eksiTopicId);

  const highMatches = allMatched.filter((t) => t.isHighDensity);
  const lowMatches = allMatched.filter((t) => !t.isHighDensity);

  // ==================== MOD 1: DROPDOWN (Yazarken Anlık Öneri — Maks 6 Sonuç) ====================
  if (searchMode === 'dropdown') {
    if (highMatches.length >= 2) {
      return {
        query: cleaned,
        mode: 'dropdown',
        layout: 'high_only',
        highDensity: highMatches.slice(0, 6),
        lowDensity: [],
        highDensityCount: highMatches.length,
        lowDensityCount: 0,
        showLowDensityToggle: false,
        lowDensityCollapsedByDefault: false,
        toggleLabel: null,
        dividerLabel: null,
        emptyHighNotice: null
      };
    }

    if (highMatches.length === 1) {
      const lowSlice = lowMatches.slice(0, 4);
      return {
        query: cleaned,
        mode: 'dropdown',
        layout: 'single_high_with_others',
        highDensity: highMatches.slice(0, 1),
        lowDensity: lowSlice,
        highDensityCount: 1,
        lowDensityCount: lowSlice.length,
        showLowDensityToggle: false,
        lowDensityCollapsedByDefault: false,
        toggleLabel: null,
        dividerLabel: lowSlice.length > 0 ? 'Diğer türlerden ilgili başlıklar' : null,
        emptyHighNotice: null
      };
    }

    // highMatches.length === 0
    const fallbackLow = lowMatches.slice(0, 6);
    return {
      query: cleaned,
      mode: 'dropdown',
      layout: 'fallback_low_only',
      highDensity: [],
      lowDensity: fallbackLow,
      highDensityCount: 0,
      lowDensityCount: fallbackLow.length,
      showLowDensityToggle: false,
      lowDensityCollapsedByDefault: false,
      toggleLabel: null,
      dividerLabel: null,
      emptyHighNotice: 'Geliştirici yoğunluklu başlık bulunamadı, genel başlıklar gösteriliyor'
    };
  }

  // ==================== MOD 2: FULL (`Enter` Tuşu Tam Arama Sonuçları Ekranı) ====================
  if (highMatches.length >= 3) {
    // 3 veya daha fazla (> 2) yüksek yoğunluklu sonuç varsa: düşük yoğunluklular HİÇ gösterilmez!
    return {
      query: cleaned,
      mode: 'full',
      layout: 'full_high_only',
      highDensity: highMatches,
      lowDensity: [],
      highDensityCount: highMatches.length,
      lowDensityCount: 0,
      showLowDensityToggle: false,
      lowDensityCollapsedByDefault: true,
      toggleLabel: null,
      dividerLabel: null,
      emptyHighNotice: null
    };
  }

  // 0, 1 veya 2 yüksek yoğunluklu sonuç varsa: varsayılan kapalı aşağı ok düğmesiyle düşük yoğunluklular sunulur
  const hasLow = lowMatches.length > 0;
  return {
    query: cleaned,
    mode: 'full',
    layout: 'full_with_collapsible_others',
    highDensity: highMatches,
    lowDensity: lowMatches,
    highDensityCount: highMatches.length,
    lowDensityCount: lowMatches.length,
    showLowDensityToggle: hasLow,
    lowDensityCollapsedByDefault: true,
    toggleLabel: hasLow ? `Diğer türlerden ${lowMatches.length} başlığı göster ⌄` : null,
    dividerLabel: null,
    emptyHighNotice: null
  };
}

/**
 * POST /api/topics/lookup — Eklentinin sol sütun rozetleri için alan adından bağımsız toplu oran sorgusu (#11)
 */
async function lookupTopics({ topicIds = [], urls = [] } = {}) {
  const pool = getPool();
  const idSet = new Set();

  if (Array.isArray(topicIds)) {
    for (const rawId of topicIds) {
      const n = Number(rawId);
      if (Number.isInteger(n) && n > 0) idSet.add(n);
    }
  }

  if (Array.isArray(urls)) {
    for (const u of urls) {
      const parsed = parseTopicUrl(String(u || ''));
      if (parsed?.eksiTopicId) idSet.add(parsed.eksiTopicId);
    }
  }

  const ids = Array.from(idSet).slice(0, config.safety.maxLookupTopicIds);
  if (ids.length === 0) {
    return { results: {} };
  }

  const [rows] = await pool.query(
    `SELECT * FROM topics WHERE eksi_topic_id IN (?) AND entry_count > 0`,
    [ids]
  );

  const results = {};
  for (const row of rows) {
    const formatted = formatTopicRow(row);
    results[String(formatted.eksiTopicId)] = {
      eksiTopicId: formatted.eksiTopicId,
      slug: formatted.slug,
      title: formatted.title,
      entryCount: formatted.entryCount,
      infoRatio: formatted.infoRatio,
      humorRatio: formatted.humorRatio,
      ironyRatio: formatted.ironyRatio,
      complaintRatio: formatted.complaintRatio,
      isHighDensity: formatted.isHighDensity
    };
  }

  return { results };
}

/**
 * POST /api/topics/:id/reclassify — Seçili başlığın önbellekteki entry'lerini aktif karar motoruyla yeniden sınıflandırır.
 */
async function reclassifyTopic(
  topicIdentifier,
  {
    classifier = classifierService,
    overrideApiKey = '',
    overrideProvider = 'auto',
    overrideModel = '',
    overrideApiUrl = ''
  } = {}
) {
  const pool = getPool();
  const numericId = Number(topicIdentifier);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    const err = new Error('Geçersiz başlık kimliği.');
    err.statusCode = 400;
    throw err;
  }

  const lockKey = `reclassify:${numericId}`;
  if (inFlightTopicPromises.has(lockKey)) {
    return inFlightTopicPromises.get(lockKey);
  }

  const task = (async () => {
    const [topicRows] = await pool.query(
      `SELECT * FROM topics WHERE id = ? OR eksi_topic_id = ? ORDER BY CASE WHEN eksi_topic_id = ? THEN 0 ELSE 1 END ASC LIMIT 1`,
      [numericId, numericId, numericId]
    );

    const topicRow = topicRows[0];
    if (!topicRow) {
      const err = new Error('Başlık bulunamadı.');
      err.statusCode = 404;
      throw err;
    }

    const [entryRows] = await pool.query(
      `SELECT entry_id, content FROM entries WHERE topic_id = ? ORDER BY entry_id ASC LIMIT ?`,
      [topicRow.id, config.safety.maxEntriesPerClassifyCall]
    );

    if (entryRows.length === 0) {
      return {
        ok: true,
        reclassifiedCount: 0,
        provider: classifier.getStatus().activeProvider,
        topic: formatTopicRow(topicRow)
      };
    }

    const entriesPayload = entryRows.map((r) => ({
      entryId: Number(r.entry_id),
      content: r.content
    }));

    const decisionsMap = await classifier.classifyEntries(topicRow.title, entriesPayload, {
      strictExternal: true,
      overrideApiKey,
      overrideProvider,
      overrideModel,
      overrideApiUrl
    });

    for (const row of entriesPayload) {
      const dec = decisionsMap.get(row.entryId);
      if (!dec) continue;
      await pool.query(
        `UPDATE entries
         SET category = ?,
             score = ?,
             prob_bilgi = ?,
             prob_mizah = ?,
             prob_ironi = ?,
             prob_yakinma = ?,
             classifier_provider = ?
         WHERE topic_id = ? AND entry_id = ?`,
        [
          dec.category,
          dec.score,
          dec.probabilities.bilgi,
          dec.probabilities.mizah,
          dec.probabilities.ironi,
          dec.probabilities.yakinma,
          dec.provider,
          topicRow.id,
          row.entryId
        ]
      );
    }

    const updatedTopic = await recalculateTopicRatios(pool, topicRow.id);
    return {
      ok: true,
      reclassifiedCount: entriesPayload.length,
      provider: overrideApiKey
        ? detectProviderFromApiKey(overrideApiKey, overrideProvider)
        : classifier.getStatus().activeProvider,
      topic: updatedTopic
    };
  })().finally(() => {
    inFlightTopicPromises.delete(lockKey);
  });

  inFlightTopicPromises.set(lockKey, task);
  return task;
}

/**
 * GET /api/entries/:entryId/revisions — Düzenlenmiş bir yorumun geçmiş sürümlerini ve AI puan farklarını döner.
 */
async function getEntryRevisions(entryIdParam) {
  const pool = getPool();
  const numericEntryId = Number(entryIdParam);
  if (!Number.isInteger(numericEntryId) || numericEntryId <= 0) {
    const err = new Error('Geçersiz entry kimliği.');
    err.statusCode = 400;
    throw err;
  }

  const [entryRows] = await pool.query(`SELECT * FROM entries WHERE entry_id = ? LIMIT 1`, [
    numericEntryId
  ]);
  if (!entryRows[0]) {
    const err = new Error('Yorum bulunamadı.');
    err.statusCode = 404;
    throw err;
  }

  const [revRows] = await pool.query(
    `SELECT * FROM entry_revisions WHERE entry_id = ? ORDER BY revision_no DESC, id DESC`,
    [numericEntryId]
  );

  return {
    ok: true,
    entry: formatEntryRow(entryRows[0]),
    revisions: revRows.map((r) => ({
      id: Number(r.id),
      entryId: Number(r.entry_id),
      revisionNo: Number(r.revision_no),
      previousContent: r.previous_content,
      previousEntryDate: r.previous_entry_date,
      previousCategory: r.previous_category,
      previousScore: Number(r.previous_score),
      previousProbabilities: {
        bilgi: Number(r.previous_prob_bilgi),
        mizah: Number(r.previous_prob_mizah),
        ironi: Number(r.previous_prob_ironi),
        yakinma: Number(r.previous_prob_yakinma)
      },
      previousProvider: r.previous_provider,
      changeRatio: Number(r.change_ratio),
      reclassified: Boolean(r.reclassified),
      archivedAt: r.archived_at
    }))
  };
}

/**
 * `#174829102`, `174829102`, `https://eksisozluk.com/entry/174829102` veya `/entry/174829102`
 * biçimlerindeki girdilerden geçerli Ekşi Sözlük entry ID'sini ayıklar.
 */
function parseEntryIdFromInput(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return null;

  const directMatch = text.match(/^#?(\d{1,12})$/);
  if (directMatch) {
    const id = Number(directMatch[1]);
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  const pathMatch = text.match(/\/entry\/(\d{1,12})(?:[/?#]|$)/i);
  if (pathMatch) {
    const id = Number(pathMatch[1]);
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  return null;
}

/**
 * GET /api/entries/samples — Hızlı test için arşivdeki en nitelikli örnek entry numaralarını döner.
 */
async function getSampleEntries({ baseUrl = config.eksiBaseUrl, limit = 4 } = {}) {
  const pool = getPool();
  const sourceClause = buildSourceFilterSql('t', baseUrl);
  const safeLimit = Math.max(1, Math.min(8, Number(limit) || 4));

  const [rows] = await pool.query(
    `SELECT e.entry_id, e.category, e.score, e.author, t.title AS topic_title, t.eksi_topic_id
     FROM entries e
     JOIN topics t ON t.id = e.topic_id
     WHERE t.entry_count > 0${sourceClause}
     ORDER BY e.score DESC, e.entry_id DESC
     LIMIT ?`,
    [safeLimit]
  );

  return rows.map((r) => ({
    entryId: Number(r.entry_id),
    category: r.category,
    score: Number(r.score),
    author: r.author,
    topicTitle: r.topic_title,
    eksiTopicId: Number(r.eksi_topic_id)
  }));
}

/**
 * GET /api/entries/lookup?q=#123456 | https://eksisozluk.com/entry/123456
 * 1) Önce Mert Sözlük veritabanında arar (<20 ms).
 * 2) Bulunamazsa tek seferlik doğrudan okuma dener; Cloudflare engellerse eklenti köprüsü
 *    linkini (eksiEntryUrl) ve arşivden tıklanabilir örnek entry numaralarını döner.
 */
async function lookupEntryByQuery(
  rawQuery,
  {
    baseUrl = config.eksiBaseUrl,
    classifier = classifierService,
    overrideApiKey = '',
    overrideProvider = 'auto',
    overrideModel = '',
    overrideApiUrl = ''
  } = {}
) {
  const startedAt = Date.now();
  const entryId = parseEntryIdFromInput(rawQuery);
  if (!entryId) {
    const err = new Error(
      'Geçerli bir entry numarası (#174829102) veya Ekşi Sözlük entry linki (/entry/174829102) girin.'
    );
    err.statusCode = 400;
    throw err;
  }

  const pool = getPool();
  const [cachedRows] = await pool.query(
    `SELECT e.*, t.eksi_topic_id AS _eksi_topic_id, t.slug AS _topic_slug,
            t.title AS _topic_title, t.channel AS _topic_channel,
            t.source_url AS _topic_source_url, t.entry_count AS _topic_entry_count,
            t.info_ratio AS _topic_info_ratio, t.humor_ratio AS _topic_humor_ratio,
            t.irony_ratio AS _topic_irony_ratio, t.complaint_ratio AS _topic_complaint_ratio
     FROM entries e
     JOIN topics t ON t.id = e.topic_id
     WHERE e.entry_id = ?
     LIMIT 1`,
    [entryId]
  );

  if (cachedRows[0]) {
    let row = cachedRows[0];

    // Tekil entry sorgusunda da yalnızca 'mock' ise tek seferliğine gerçek AI'ya yükselt
    if (row.classifier_provider === 'mock') {
      const upgraded = await upgradeMockRowsForTopic(
        pool,
        { id: row.topic_id, title: row._topic_title },
        [row],
        {
          classifier,
          overrideApiKey,
          overrideProvider,
          overrideModel,
          overrideApiUrl
        }
      );
      if (upgraded > 0) {
        const [refetched] = await pool.query(
          `SELECT e.*, t.eksi_topic_id AS _eksi_topic_id, t.slug AS _topic_slug,
                  t.title AS _topic_title, t.channel AS _topic_channel,
                  t.source_url AS _topic_source_url, t.entry_count AS _topic_entry_count,
                  t.info_ratio AS _topic_info_ratio, t.humor_ratio AS _topic_humor_ratio,
                  t.irony_ratio AS _topic_irony_ratio, t.complaint_ratio AS _topic_complaint_ratio
           FROM entries e
           JOIN topics t ON t.id = e.topic_id
           WHERE e.entry_id = ?
           LIMIT 1`,
          [entryId]
        );
        if (refetched[0]) {
          row = refetched[0];
        }
      }
    }

    const [revRows] = await pool.query(
      `SELECT * FROM entry_revisions WHERE entry_id = ? ORDER BY revision_no DESC, id DESC`,
      [entryId]
    );
    const topic = formatTopicRow({
      id: row.topic_id,
      eksi_topic_id: row._eksi_topic_id,
      slug: row._topic_slug,
      title: row._topic_title,
      channel: row._topic_channel,
      source_url: row._topic_source_url,
      entry_count: row._topic_entry_count,
      info_ratio: row._topic_info_ratio,
      humor_ratio: row._topic_humor_ratio,
      irony_ratio: row._topic_irony_ratio,
      complaint_ratio: row._topic_complaint_ratio
    });

    return {
      ok: true,
      found: true,
      source: 'cache',
      latencyMs: Date.now() - startedAt,
      entry: formatEntryRow(row),
      topic,
      revisions: revRows.map((r) => ({
        revisionNo: Number(r.revision_no),
        previousContent: r.previous_content,
        previousCategory: r.previous_category,
        previousScore: Number(r.previous_score),
        changeRatio: Number(r.change_ratio),
        reclassified: Boolean(r.reclassified),
        archivedAt: r.archived_at
      }))
    };
  }

  const cleanBase = String(baseUrl || config.eksiBaseUrl).replace(/\/+$/, '');
  const eksiEntryUrl = `${cleanBase}/entry/${entryId}`;

  // Veritabanında yoksa tek seferlik hafif doğrudan okuma dene (mock-eksi'de veya Cloudflare açıksa hemen süzülür)
  try {
    const res = await fetch(eksiEntryUrl, {
      signal: AbortSignal.timeout(4500),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MertSozluk/1.0)',
        Accept: 'text/html,application/xhtml+xml'
      }
    });

    if (res.ok) {
      const html = await res.text();
      const parsed = parseTopicHtml(html, eksiEntryUrl, cleanBase);
      const targetEntry = parsed.entries.find((e) => e.entryId === entryId) || parsed.entries[0];
      if (targetEntry) {
        await upsertTopicAndClassifyEntries({
          topic: parsed.topic,
          entries: [targetEntry],
          channel: 'gundem',
          classifier,
          overrideApiKey,
          overrideProvider,
          overrideModel,
          overrideApiUrl
        });

        const [freshRows] = await pool.query(
          `SELECT e.*, t.eksi_topic_id AS _eksi_topic_id, t.slug AS _topic_slug,
                  t.title AS _topic_title, t.channel AS _topic_channel,
                  t.source_url AS _topic_source_url, t.entry_count AS _topic_entry_count,
                  t.info_ratio AS _topic_info_ratio, t.humor_ratio AS _topic_humor_ratio,
                  t.irony_ratio AS _topic_irony_ratio, t.complaint_ratio AS _topic_complaint_ratio
           FROM entries e
           JOIN topics t ON t.id = e.topic_id
           WHERE e.entry_id = ?
           LIMIT 1`,
          [entryId]
        );

        if (freshRows[0]) {
          const row = freshRows[0];
          return {
            ok: true,
            found: true,
            source: 'live',
            latencyMs: Date.now() - startedAt,
            entry: formatEntryRow(row),
            topic: formatTopicRow({
              id: row.topic_id,
              eksi_topic_id: row._eksi_topic_id,
              slug: row._topic_slug,
              title: row._topic_title,
              channel: row._topic_channel,
              source_url: row._topic_source_url,
              entry_count: row._topic_entry_count,
              info_ratio: row._topic_info_ratio,
              humor_ratio: row._topic_humor_ratio,
              irony_ratio: row._topic_irony_ratio,
              complaint_ratio: row._topic_complaint_ratio
            }),
            revisions: []
          };
        }
      }
    }
  } catch {
    // Cloudflare 403 / timeout -> eklenti köprüsü yolunu sun
  }

  const sampleEntries = await getSampleEntries({ baseUrl: cleanBase, limit: 4 });
  return {
    ok: true,
    found: false,
    entryId,
    latencyMs: Date.now() - startedAt,
    eksiEntryUrl,
    needsExtensionBridge: true,
    reason: 'cloudflare_or_not_archived',
    message:
      'Bu entry henüz Mert Sözlük arşivinde yok ve Ekşi Sözlük bot koruması (Cloudflare) doğrudan sunucu okumasını engelliyor. Eklentiniz kuruluysa aşağıdaki butonla Ekşi\'de açtığınız anda otomatik süzülüp buraya düşer.',
    sampleEntries
  };
}

module.exports = {
  formatTopicRow,
  formatEntryRow,
  parseEntryIdFromInput,
  recalculateTopicRatios,
  upsertTopicAndClassifyEntries,
  syncChannel,
  ingestFromExtension,
  ingestBatchFromExtension,
  saveFeedSnapshot,
  listTopics,
  listTopicsWithMeta,
  listDebeEntries,
  getTopicEntries,
  getEntryRevisions,
  getSampleEntries,
  lookupEntryByQuery,
  searchTopics,
  lookupTopics,
  reclassifyTopic
};
