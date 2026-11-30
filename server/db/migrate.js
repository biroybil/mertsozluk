const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../config');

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
          conn = await mysql.createConnection({
            host: config.db.host,
            port: config.db.port,
            user: config.db.user,
            password: config.db.password,
            database: dbName,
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
