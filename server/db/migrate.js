const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../config');
const { computeContentHash } = require('../services/revisionUtils');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Veritabanını (utf8mb4_turkish_ci) ve schema.sql tablolarını idempotent olarak oluşturur.
 * Konteyner ilk kez ayağa kalkıyorsa hazır olana kadar kısa yeniden deneme (retry) uygular.
 */
async function runMigrations({ silent = false, maxRetries = 12, retryDelayMs = 2000 } = {}) {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const rawSql = fs.readFileSync(schemaPath, 'utf8');

  const dbName = config.db.database.replace(/[^a-zA-Z0-9_]/g, '');
  if (!dbName) {
    throw new Error('Geçersiz DB_NAME yapılandırması.');
  }

  let lastError = null;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    let conn = null;
    try {
      // 1) Önce veritabanı seçmeden bağlanıp CREATE DATABASE dene;
      //    kullanıcının global CREATE yetkisi yoksa doğrudan hedef veritabanına bağlan.
      try {
        conn = await mysql.createConnection({
          host: config.db.host,
          port: config.db.port,
          user: config.db.user,
          password: config.db.password,
          allowPublicKeyRetrieval: true,
          charset: 'utf8mb4'
        });
        await conn.query(
          `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_turkish_ci`
        );
        await conn.query(`USE \`${dbName}\``);
      } catch (dbInitErr) {
        if (conn) {
          await conn.end().catch(() => {});
          conn = null;
        }
        if (
          dbInitErr.code === 'ER_DBACCESS_DENIED_ERROR' ||
          dbInitErr.code === 'ER_SPECIFIC_ACCESS_DENIED_ERROR'
        ) {
          // Test veritabanı (örn. suzgec_ai_test) ilk kez oluşturuluyorsa root ile oluşturup uygulama kullanıcısına yetki ver
          if (config.db.rootPassword) {
            let rootConn = null;
            try {
              rootConn = await mysql.createConnection({
                host: config.db.host,
                port: config.db.port,
                user: 'root',
                password: config.db.rootPassword,
                allowPublicKeyRetrieval: true,
                charset: 'utf8mb4'
              });
              const safeUser = String(config.db.user || 'suzgec').replace(/[^a-zA-Z0-9_]/g, '');
              await rootConn.query(
                `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_turkish_ci`
              );
              await rootConn.query(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${safeUser}'@'%'`);
              await rootConn.query(`FLUSH PRIVILEGES`);
            } catch {
              // root erişimi kısıtlıysa doğrudan mevcut veritabanına bağlanmayı dene
            } finally {
              if (rootConn) await rootConn.end().catch(() => {});
            }
          }

          conn = await mysql.createConnection({
            host: config.db.host,
            port: config.db.port,
            user: config.db.user,
            password: config.db.password,
            database: dbName,
            allowPublicKeyRetrieval: true,
            charset: 'utf8mb4'
          });
        } else {
          throw dbInitErr;
        }
      }

      await conn.query(`ALTER DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_turkish_ci`).catch(() => {});
      await conn.query(`SET NAMES utf8mb4 COLLATE utf8mb4_turkish_ci`);

      const statements = rawSql
        .replace(/^\s*--.*$/gm, '')
        .split(/;\s*(?:\r?\n|$)/)
        .map((s) => s.trim())
        .filter(Boolean);

      for (const stmt of statements) {
        await conn.query(stmt);
      }

      // Mevcut veritabanlarında eksik olabilecek sürümleme sütunlarını kesintisiz (idempotent) ekle
      const [colRows] = await conn.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'entries'`,
        [dbName]
      );
      const existingCols = new Set(colRows.map((r) => r.COLUMN_NAME));

      if (!existingCols.has('content_hash')) {
        await conn.query(`ALTER TABLE entries ADD COLUMN content_hash CHAR(64) NOT NULL DEFAULT '' AFTER content`);
      }
      if (!existingCols.has('revision_count')) {
        await conn.query(
          `ALTER TABLE entries ADD COLUMN revision_count INT UNSIGNED NOT NULL DEFAULT 0 AFTER classifier_provider`
        );
      }
      if (!existingCols.has('updated_at')) {
        await conn.query(
          `ALTER TABLE entries ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at`
        );
      }

      // Önceden eklenmiş ama content_hash değeri boş olan kayıtları Node.js SHA-256 standardıyla doldur
      const [unhashedRows] = await conn.query(
        `SELECT id, content FROM entries WHERE content_hash = '' LIMIT 2000`
      );
      for (const row of unhashedRows) {
        const hash = computeContentHash(row.content);
        if (hash) {
          await conn.query(`UPDATE entries SET content_hash = ? WHERE id = ?`, [hash, row.id]);
        }
      }

      if (!silent) {
        console.log(`[migrate] '${dbName}' şeması başarıyla doğrulandı (${statements.length} tablo, utf8mb4_turkish_ci).`);
      }

      return { database: dbName, tablesApplied: statements.length };
    } catch (err) {
      lastError = err;
      const transient =
        err.code === 'ECONNREFUSED' ||
        err.code === 'PROTOCOL_CONNECTION_LOST' ||
        err.code === 'ETIMEDOUT' ||
        err.code === 'ER_SERVER_SHUTDOWN';
      if (!transient || attempt === maxRetries) {
        throw err;
      }
      if (!silent) {
        console.log(`[migrate] MySQL bekleniyor (${attempt}/${maxRetries})...`);
      }
      await sleep(retryDelayMs);
    } finally {
      if (conn) {
        await conn.end().catch(() => {});
      }
    }
  }

  throw lastError;
}

if (require.main === module) {
  runMigrations()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[migrate] Hata:', err.message);
      process.exit(1);
    });
}

module.exports = { runMigrations };
