const mysql = require('mysql2/promise');
const { Pool: PgPool, types: pgTypes } = require('pg');
const config = require('../config');

// PostgreSQL NUMERIC (OID 1700) ve BIGINT (OID 20) değerlerini güvenli JavaScript Number'a dönüştür
pgTypes.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)));
pgTypes.setTypeParser(20, (val) => (val === null ? null : Number(val)));

let poolInstance = null;

function getDbDialect() {
  return config.db.dialect === 'postgres' ? 'postgres' : 'mysql';
}

function isPostgres() {
  return getDbDialect() === 'postgres';
}

/**
 * MySQL tarzı `?` yer tutucularını PostgreSQL `$1, $2, ...` biçimine dönüştürür.
 * - `IN (?)` için 1 boyutlu dizi genişletmesi: `IN ($1, $2, ...)`
 * - `VALUES ?` için 2 boyutlu toplu ekleme genişletmesi: `VALUES ($1, $2), ($3, $4)`
 * - Tek tırnaklı string sabitlerinin içindeki `?` karakterlerine dokunmaz.
 */
function preparePgQuery(sql, params = []) {
  const flatValues = [];
  let paramIndex = 0;
  let out = '';
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += sql[i + 1];
        i += 1;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote && ch === '?') {
      const value = params[paramIndex++];
      if (Array.isArray(value)) {
        if (value.length > 0 && Array.isArray(value[0])) {
          // 2D toplu INSERT VALUES ?
          const tupleSqls = value.map((row) => {
            const placeholders = row.map((cell) => {
              flatValues.push(cell);
              return `$${flatValues.length}`;
            });
            return `(${placeholders.join(', ')})`;
          });
          out += tupleSqls.join(', ');
        } else {
          // 1D IN (?)
          const placeholders = value.map((item) => {
            flatValues.push(item);
            return `$${flatValues.length}`;
          });
          out += placeholders.join(', ');
        }
      } else {
        flatValues.push(value);
        out += `$${flatValues.length}`;
      }
      continue;
    }

    out += ch;
  }

  return { text: out, values: flatValues };
}

function getPool() {
  if (!poolInstance) {
    if (isPostgres()) {
      const pgPool = new PgPool({
        connectionString: config.db.databaseUrl,
        ssl: config.db.ssl ? { rejectUnauthorized: false } : false,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000
      });

      poolInstance = {
        dialect: 'postgres',
        async query(sql, params = []) {
          const prepared = preparePgQuery(sql, params);
          const result = await pgPool.query(prepared.text, prepared.values);
          return [result.rows, result];
        },
        async end() {
          await pgPool.end();
        }
      };
    } else {
      const mysqlPool = mysql.createPool({
        host: config.db.host,
        port: config.db.port,
        user: config.db.user,
        password: config.db.password,
        database: config.db.database,
        allowPublicKeyRetrieval: true,
        charset: 'utf8mb4',
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        decimalNumbers: true
      });
      mysqlPool.dialect = 'mysql';
      poolInstance = mysqlPool;
    }
  }
  return poolInstance;
}

async function closePool() {
  if (poolInstance) {
    const current = poolInstance;
    poolInstance = null;
    await current.end();
  }
}

module.exports = {
  getDbDialect,
  isPostgres,
  preparePgQuery,
  getPool,
  closePool
};
