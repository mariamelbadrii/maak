'use strict';
// Database access. One interface over two engines:
//   * DATABASE_URL set  -> a real PostgreSQL server (production: Render Postgres)
//   * otherwise         -> PGlite, the same PostgreSQL compiled to WebAssembly, stored in ./data
//                          (laptop demo and tests — nothing to install)
//
// Queries use named parameters: `WHERE patient_id = @patient`, called with { patient: 3 }.

const fs = require('fs');
const path = require('path');

const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

// '@name' -> '$n'. Repeated names reuse the same placeholder.
function compile(sql, params) {
  if (!params || Array.isArray(params)) return { text: sql, values: params || [] };
  const names = [];
  const text = sql.replace(/@([a-zA-Z_][a-zA-Z0-9_]*)/g, (_, n) => {
    if (!(n in params)) throw new Error(`Missing SQL parameter @${n}`);
    let i = names.indexOf(n);
    if (i === -1) { names.push(n); i = names.length - 1; }
    return `$${i + 1}`;
  });
  return { text, values: names.map((n) => (params[n] === undefined ? null : params[n])) };
}

function wrap(runQuery) {
  const api = {
    async all(sql, params) { const { text, values } = compile(sql, params); return (await runQuery(text, values)).rows; },
    async get(sql, params) { return (await api.all(sql, params))[0]; },
    async run(sql, params) {
      const { text, values } = compile(sql, params);
      const r = await runQuery(text, values);
      return { changes: r.rowCount ?? r.affectedRows ?? 0, rows: r.rows };
    },
  };
  return api;
}

async function open({ url = process.env.DATABASE_URL, dir } = {}) {
  let db;
  if (url) {
    const { Pool } = require('pg');
    // Hosted providers (Neon, Render, Supabase) put sslmode/channel_binding in the URL;
    // drop them and set TLS here so every provider's string works as pasted.
    // Accept the value however it was pasted: `psql 'postgresql://…'`, quotes, DATABASE_URL=…, spaces.
    const found = String(url).match(/postgres(?:ql)?:\/\/[^\s'"]+/);
    if (!found) throw new Error('DATABASE_URL does not contain a postgresql:// address. Paste the connection string from Neon.');
    const u = new URL(found[0]);
    for (const k of ['sslmode', 'channel_binding', 'sslrootcert']) u.searchParams.delete(k);
    const clean = u.toString();
    const pool = new Pool({
      connectionString: clean,
      ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
      max: 5,
    });
    db = wrap((t, v) => pool.query(t, v));
    db.engine = 'postgres';
    db.exec = (sql) => pool.query(sql);
    db.tx = async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(wrap((t, v) => client.query(t, v)));
        await client.query('COMMIT');
        return out;
      } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    };
    // Read-only query for the database explorer.
    db.readOnly = async (sql) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN READ ONLY; SET LOCAL statement_timeout = '4s'");
        const r = await client.query(sql);
        await client.query('ROLLBACK');
        return r;
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
    };
    db.close = () => pool.end();
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const location = dir === undefined ? path.join(__dirname, 'data', 'pgdata') : dir;
    if (location) fs.mkdirSync(location, { recursive: true });
    const lite = location ? new PGlite(location) : new PGlite();
    await lite.waitReady;
    let chain = Promise.resolve();       // PGlite is single-connection: serialise
    const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
    db = wrap((t, v) => serial(() => lite.query(t, v)));
    db.engine = 'pglite';
    db.exec = (sql) => serial(() => lite.exec(sql));
    db.tx = (fn) => serial(() => lite.transaction((tx) => fn(wrap((t, v) => tx.query(t, v)))));
    db.readOnly = (sql) => serial(() => lite.transaction(async (tx) => {
      await tx.exec('SET TRANSACTION READ ONLY');
      const r = await tx.query(sql);
      await tx.rollback();
      return r;
    }));
    db.close = () => lite.close();
  }
  await db.exec(SCHEMA);
  return db;
}

async function isEmpty(db) {
  return (await db.get('SELECT COUNT(*)::int AS n FROM clinic')).n === 0;
}

module.exports = { open, isEmpty, compile };
