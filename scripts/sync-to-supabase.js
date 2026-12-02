/**
 * Mert Sözlük — Yerel Docker MySQL (suzgec_ai) -> Supabase (PostgreSQL) Veri Aktarım Aracı
 * Kullanım:
 *   DATABASE_URL="postgresql://..." node scripts/sync-to-supabase.js
 * Yalnızca gerçek eksisozluk.com başlıklarını (veya --include-mock ile hepsini) Supabase'e idempotent aktarır.
 */
'use strict';

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const mysql = require('mysql2/promise');
const { Client: PgClient } = require('pg');
const fs = require('fs');
const { splitSqlStatements } = require('../server/db/migrate');

async function main() {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) {
    throw new Error('Aktarım için DATABASE_URL=postgresql://... (Supabase) ortam değişkeni zorunludur.');
  }

  const includeMock = process.argv.includes('--include-mock');

  const mysqlConn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'suzgec',
    password: process.env.DB_PASSWORD || 'suzgec_pass',
    database: process.env.DB_NAME || 'suzgec_ai',
    allowPublicKeyRetrieval: true,
    charset: 'utf8mb4',
    decimalNumbers: true
  });

  const pgClient = new PgClient({
    connectionString: databaseUrl,
    ssl: process.env.DB_SSL !== 'false' ? { rejectUnauthorized: false } : false
  });

  try {
    await pgClient.connect();

    // 1) Şemayı garantiye al
    const schemaSql = fs.readFileSync(
      path.resolve(__dirname, '..', 'server', 'db', 'schema.pg.sql'),
      'utf8'
    );
    for (const stmt of splitSqlStatements(schemaSql)) {
      await pgClient.query(stmt);
    }

    // 2) Yerel MySQL'den başlıkları çek
    const topicWhere = includeMock
      ? 'WHERE entry_count > 0'
      : "WHERE entry_count > 0 AND source_url NOT LIKE '%localhost:4000%' AND source_url NOT LIKE '%127.0.0.1:4000%'";
    const [topics] = await mysqlConn.query(`SELECT * FROM topics ${topicWhere} ORDER BY id ASC`);

    console.log(`[sync:supabase] ${topics.length} başlık Supabase'e aktarılıyor...`);
    const topicIdMap = new Map();

    for (const t of topics) {
      const res = await pgClient.query(
        `INSERT INTO topics (
           eksi_topic_id, slug, title, channel, source_url,
           entry_count, info_ratio, humor_ratio, irony_ratio, complaint_ratio
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (eksi_topic_id) DO UPDATE SET
           slug = EXCLUDED.slug,
           title = EXCLUDED.title,
           channel = EXCLUDED.channel,
           source_url = EXCLUDED.source_url,
           entry_count = EXCLUDED.entry_count,
           info_ratio = EXCLUDED.info_ratio,
           humor_ratio = EXCLUDED.humor_ratio,
           irony_ratio = EXCLUDED.irony_ratio,
           complaint_ratio = EXCLUDED.complaint_ratio,
           updated_at = NOW()
         RETURNING id`,
        [
          t.eksi_topic_id,
          t.slug,
          t.title,
          t.channel,
          t.source_url,
          t.entry_count,
          t.info_ratio,
          t.humor_ratio,
          t.irony_ratio,
          t.complaint_ratio
        ]
      );
      topicIdMap.set(Number(t.id), Number(res.rows[0].id));
    }

    const oldTopicIds = Array.from(topicIdMap.keys());
    if (oldTopicIds.length === 0) {
      console.log('[sync:supabase] Aktarılacak gerçek başlık bulunamadı.');
      return;
    }

    // 3) topic_channels aktar
    const [topicChannels] = await mysqlConn.query(
      `SELECT topic_id, channel FROM topic_channels WHERE topic_id IN (?)`,
      [oldTopicIds]
    );
    for (const tc of topicChannels) {
      const pgTopicId = topicIdMap.get(Number(tc.topic_id));
      if (!pgTopicId) continue;
      await pgClient.query(
        `INSERT INTO topic_channels (topic_id, channel) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [pgTopicId, tc.channel]
      );
    }

    // 4) entries aktar
    const [entries] = await mysqlConn.query(
      `SELECT * FROM entries WHERE topic_id IN (?) ORDER BY id ASC`,
      [oldTopicIds]
    );
    for (const e of entries) {
      const pgTopicId = topicIdMap.get(Number(e.topic_id));
      if (!pgTopicId) continue;
      await pgClient.query(
        `INSERT INTO entries (
           entry_id, topic_id, author, entry_date, content, content_hash, permalink,
           category, score, prob_bilgi, prob_mizah, prob_ironi, prob_yakinma,
           classifier_provider, revision_count
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         ON CONFLICT (entry_id) DO UPDATE SET
           content = EXCLUDED.content,
           content_hash = EXCLUDED.content_hash,
           entry_date = EXCLUDED.entry_date,
           category = EXCLUDED.category,
           score = EXCLUDED.score,
           prob_bilgi = EXCLUDED.prob_bilgi,
           prob_mizah = EXCLUDED.prob_mizah,
           prob_ironi = EXCLUDED.prob_ironi,
           prob_yakinma = EXCLUDED.prob_yakinma,
           classifier_provider = EXCLUDED.classifier_provider,
           revision_count = EXCLUDED.revision_count,
           updated_at = NOW()`,
        [
          e.entry_id,
          pgTopicId,
          e.author,
          e.entry_date,
          e.content,
          e.content_hash || '',
          e.permalink,
          e.category,
          e.score,
          e.prob_bilgi,
          e.prob_mizah,
          e.prob_ironi,
          e.prob_yakinma,
          e.classifier_provider,
          e.revision_count || 0
        ]
      );
    }

    // 5) entry_revisions aktar
    const entryIds = entries.map((e) => Number(e.entry_id));
    let revCount = 0;
    if (entryIds.length > 0) {
      const [revs] = await mysqlConn.query(
        `SELECT * FROM entry_revisions WHERE entry_id IN (?) ORDER BY id ASC`,
        [entryIds]
      );
      for (const r of revs) {
        const pgTopicId = topicIdMap.get(Number(r.topic_id)) || Number(r.topic_id);
        const existing = await pgClient.query(
          `SELECT id FROM entry_revisions WHERE entry_id = $1 AND revision_no = $2 LIMIT 1`,
          [r.entry_id, r.revision_no]
        );
        if (existing.rows.length > 0) continue;

        await pgClient.query(
          `INSERT INTO entry_revisions (
             entry_id, topic_id, revision_no, previous_content, previous_content_hash,
             previous_entry_date, previous_category, previous_score,
             previous_prob_bilgi, previous_prob_mizah, previous_prob_ironi, previous_prob_yakinma,
             previous_provider, change_ratio, reclassified
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            r.entry_id,
            pgTopicId,
            r.revision_no,
            r.previous_content,
            r.previous_content_hash || '',
            r.previous_entry_date || '',
            r.previous_category,
            r.previous_score,
            r.previous_prob_bilgi,
            r.previous_prob_mizah,
            r.previous_prob_ironi,
            r.previous_prob_yakinma,
            r.previous_provider,
            r.change_ratio,
            r.reclassified ? 1 : 0
          ]
        );
        revCount += 1;
      }
    }

    console.log(
      `[sync:supabase] Tamamlandı! ${topics.length} başlık, ${entries.length} entry, ${revCount} yeni revizyon aktarıldı.`
    );
  } finally {
    await mysqlConn.end().catch(() => {});
    await pgClient.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error('[sync:supabase] Hata:', err.message);
  process.exit(1);
});
