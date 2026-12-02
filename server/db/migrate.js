const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { Client: PgClient } = require('pg');
const config = require('../config');
const { computeContentHash } = require('../services/revisionUtils');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function splitSqlStatements(rawSql) {
  return rawSql
    .replace(/^\s*--.*$/gm, '')
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function runPostgresMigrations({ silent = false, maxRetries = 6, retryDelayMs = 2000 } = {}) {
  const schemaPath = path.join(__dirname, 'schema.pg.sql');
  const rawSql = fs.readFileSync(schemaPath, 'utf8');
  const statements = splitSqlStatements(rawSql);

  let lastError = null;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const client = new PgClient({
      connectionString: config.db.databaseUrl,
      ssl: config.db.ssl ? { rejectUnauthorized: false } : false,
      connectionTimeoutMillis: 10000
    });

    try {
      await client.connect();
      for (const stmt of statements) {
        await client.query(stmt);
      }

      // Mevcut tablolarda eksik sürümleme sütunlarını idempotent ekle
      const colRes = await client.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'entries'`
      );
      const existingCols = new Set(colRes.rows.map((r) => r.column_name));

      if (!existingCols.has('content_hash')) {
        await client.query(`ALTER TABLE entries ADD COLUMN content_hash CHAR(64) NOT NULL DEFAULT ''`);
      }
      if (!existingCols.has('revision_count')) {
        await client.query(`ALTER TABLE entries ADD COLUMN revision_count INTEGER NOT NULL DEFAULT 0`);
      }
      if (!existingCols.has('updated_at')) {
        await client.query(`ALTER TABLE entries ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
      }

      const tcColRes = await client.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'topic_channels'`
      );
      const tcExistingCols = new Set(tcColRes.rows.map((r) => r.column_name));
      if (!tcExistingCols.has('source')) {
        await client.query(
          `ALTER TABLE topic_channels ADD COLUMN source VARCHAR(16) NOT NULL DEFAULT 'eksi'`
        );
      }

      // Boş content_hash değerlerini SHA-256 ile tamamla
      const unhashed = await client.query(
        `SELECT id, content FROM entries WHERE TRIM(content_hash) = '' LIMIT 2000`
      );
      for (const row of unhashed.rows) {
        const hash = computeContentHash(row.content);
        if (hash) {
          await client.query(`UPDATE entries SET content_hash = $1 WHERE id = $2`, [hash, row.id]);
        }
      }

      if (!silent) {
        console.log(
          `[migrate] Supabase / PostgreSQL şeması doğrulandı (${statements.length} DDL ifadesi).`
        );
      }

      return { database: 'supabase-postgres', dialect: 'postgres', tablesApplied: statements.length };
    } catch (err) {
      lastError = err;
      const transient =
        err.code === 'ECONNREFUSED' ||
        err.code === 'ETIMEDOUT' ||
        err.code === '57P03' ||
        /timeout/i.test(err.message || '');
      if (!transient || attempt === maxRetries) {
        throw err;
      }
      if (!silent) {
        console.log(`[migrate] Supabase PostgreSQL bekleniyor (${attempt}/${maxRetries})...`);
      }
      await sleep(retryDelayMs);
    } finally {
      await client.end().catch(() => {});
    }
  }

  throw lastError;
}

/**
 * Veritabanını (Supabase PostgreSQL veya yerel MySQL utf8mb4_turkish_ci) ve şema tablolarını idempotent oluşturur.
 */
async function runMigrations({ silent = false, maxRetries = 12, retryDelayMs = 2000 } = {}) {
  if (config.db.dialect === 'postgres') {
    return runPostgresMigrations({ silent, maxRetries: Math.min(maxRetries, 6), retryDelayMs });
  }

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

      const statements = splitSqlStatements(rawSql);

      for (const stmt of statements) {
        await conn.query(stmt);
      }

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

      const [tcColRows] = await conn.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'topic_channels'`,
        [dbName]
      );
      const tcExistingCols = new Set(tcColRows.map((r) => r.COLUMN_NAME));
      if (!tcExistingCols.has('source')) {
        await conn.query(
          `ALTER TABLE topic_channels ADD COLUMN source VARCHAR(16) NOT NULL DEFAULT 'eksi' AFTER channel`
        );
      }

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

      return { database: dbName, dialect: 'mysql', tablesApplied: statements.length };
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

module.exports = { runMigrations, splitSqlStatements };
