'use strict';
// Database access. One interface over two engines:
//   * DATABASE_URL set  -> a real PostgreSQL server (production: Neon or Supabase, free plans)
//   * otherwise         -> PGlite, the same PostgreSQL compiled to WebAssembly, stored in ./data
//                          (laptop demo and tests — nothing to install)
//
// Queries use named parameters: `WHERE patient_id = @patient`, called with { patient: 3 }.
//
// db.as(userId, fn) runs fn inside one transaction as the restricted role maak_app, with
// maak.uid set to the signed-in user: PostgreSQL Row Level Security then decides what that
// user can read and change (see schema.sql). Every API request runs this way.

const fs = require('fs');
const path = require('path');

const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
const SCHEMA_VERSION = '4';
// Changes made after version 4 went live. They are additive and guarded, so they run on every start
// and never drop data: bumping SCHEMA_VERSION would erase what the instructor has typed in.
const ADDITIVE = `
ALTER TABLE clinic  ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE patient ADD COLUMN IF NOT EXISTS national_id TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'patient_national_id_check') THEN
    ALTER TABLE patient ADD CONSTRAINT patient_national_id_check CHECK (national_id ~ '^[0-9]{14}$');
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS patient_national_id ON patient (national_id);
`;

// Every table any version created; dropped when the schema version changes (demo data is re-seeded).
const ALL_TABLES = ['audit_event', 'password_reset', 'notification', 'grant_scope', 'appointment_change', 'doctor_block',
  'receipt', 'visit_charge', 'referral', 'visit_vitals', 'template_field', 'consult_template', 'order_attachment', 'order_result',
  'clinic_order', 'order_type', 'clinic_application', 'access_log', 'access_grant', 'access_request', 'code_attempt', 'access_code', 'follow_up',
  'follow_up_call', 'prescription', 'visit_private_note', 'visit_clinical', 'visit', 'appointment', 'user_session',
  'user_account', 'patient_profile', 'patient', 'doctor', 'clinic', 'maak_meta'];

const PREPARE = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'maak_app') THEN CREATE ROLE maak_app NOLOGIN; END IF;
  -- PostgreSQL 16+: a non-superuser (Render, Neon, Supabase) that creates a role is not allowed to
  -- SET ROLE to it unless granted WITH SET TRUE.
  IF current_setting('server_version_num')::int >= 160000 THEN
    IF NOT pg_has_role(current_user, 'maak_app', 'SET') THEN EXECUTE format('GRANT maak_app TO %I WITH SET TRUE', current_user); END IF;
  ELSIF NOT pg_has_role(current_user, 'maak_app', 'MEMBER') THEN EXECUTE format('GRANT maak_app TO %I', current_user); END IF;
END $$;
DROP TABLE IF EXISTS ${ALL_TABLES.join(', ')} CASCADE;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p
           WHERE p.proname LIKE 'maak\_%' AND p.pronamespace = 'public'::regnamespace LOOP
    EXECUTE 'DROP FUNCTION ' || r.sig || ' CASCADE';
  END LOOP;
END $$;
`;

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

function wrap(runQuery, runExec) {
  const api = {
    async exec(sql) { return runExec ? runExec(sql) : runQuery(sql, []); },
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

// Optional "run as this user" for the explorer: same role and setting the API uses.
const asUser = (uid) => (Number.isInteger(Number(uid)) && Number(uid) > 0
  ? `SET LOCAL ROLE maak_app; SELECT set_config('maak.uid', '${Number(uid)}', true);` : '');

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
      max: Number(process.env.DB_POOL_MAX) || (process.env.VERCEL ? 1 : 5),
    });
    db = wrap((t, v) => pool.query(t, v));
    db.engine = 'postgres';
    db.exec = (sql) => pool.query(sql);
    db.tx = async (fn, setup) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (setup) await client.query(setup);
        const out = await fn(wrap((t, v) => client.query(t, v), (sql) => client.query(sql)));
        await client.query('COMMIT');
        return out;
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
    };
    // Read-only query for the database explorer.
    db.readOnly = async (sql, uid) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN READ ONLY; SET LOCAL statement_timeout = '4s'; " + asUser(uid));
        const r = await client.query(sql);
        await client.query('ROLLBACK');
        return r;
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
    };
    db.close = () => pool.end();
  } else {
    if (process.env.RENDER) throw new Error('DATABASE_URL is not set. In Render: open the maak service → Environment → add DATABASE_URL (the Internal Database URL of a Render PostgreSQL database, or a Neon connection string), then Save and deploy. The built-in database needs more memory than a free instance has.');
    if (process.env.VERCEL) throw new Error('DATABASE_URL is not set. In Vercel: Settings → Environment Variables → add DATABASE_URL (the Neon or Supabase connection string), then redeploy.');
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
    db.tx = (fn, setup) => serial(() => lite.transaction(async (tx) => {
      if (setup) await tx.exec(setup);
      return fn(wrap((t, v) => tx.query(t, v), (sql) => tx.exec(sql)));
    }));
    db.readOnly = (sql, uid) => serial(() => lite.transaction(async (tx) => {
      await tx.exec('SET TRANSACTION READ ONLY; ' + asUser(uid));
      const r = await tx.query(sql);
      await tx.rollback();
      return r;
    }));
    db.close = () => lite.close();
  }
  // Run fn as the signed-in user, under Row Level Security.
  db.as = (userId, fn) => {
    const uid = Number(userId);
    if (!Number.isInteger(uid) || uid <= 0) throw new Error('db.as needs a user id');
    return db.tx(fn, `SET LOCAL ROLE maak_app; SELECT set_config('maak.uid', '${uid}', true); SET LOCAL statement_timeout = '8s';`);
  };
  await migrate(db);
  return db;
}

// Create the schema, or rebuild it when its version changed. Safe when two servers start at once.
async function migrate(db) {
  let current = null;
  try { current = (await db.get(`SELECT value FROM maak_meta WHERE key = 'schema_version'`))?.value || null; } catch { /* no schema yet */ }
  if (current === SCHEMA_VERSION) {
    await db.tx(async (t) => { await t.run('SELECT pg_advisory_xact_lock(724655)'); await t.exec(ADDITIVE); });
    return false;
  }
  await db.tx(async (t) => {
    await t.run('SELECT pg_advisory_xact_lock(724655)');
    let again = null;
    try {
      await t.run('SAVEPOINT probe');
      again = (await t.get(`SELECT value FROM maak_meta WHERE key = 'schema_version'`))?.value || null;
      await t.run('RELEASE SAVEPOINT probe');
    } catch { await t.run('ROLLBACK TO SAVEPOINT probe'); }
    if (again === SCHEMA_VERSION) return;
    await t.exec(PREPARE);
    await t.exec(SCHEMA);
    await t.exec(ADDITIVE);
    await t.run(`INSERT INTO maak_meta (key, value) VALUES ('schema_version', @v)`, { v: SCHEMA_VERSION });
  });
  return true;
}

async function isEmpty(db) {
  return (await db.get('SELECT COUNT(*)::int AS n FROM clinic')).n === 0;
}

module.exports = { open, isEmpty, compile, SCHEMA_VERSION };
