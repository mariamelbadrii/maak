'use strict';
// End-to-end tests over real HTTP against an in-memory PostgreSQL (PGlite).
// Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');

require('../time');
const dbm = require('../db');
const { seed, STAFF_PASSWORD, PATIENT_PIN } = require('../seed');
const { createApp } = require('../server');
const { ymd, addDays } = require('../time');

const SENTINEL = 'PRIVATE-SENTINEL-7f3a9 patient mentioned family worries';
let db, server, base;

async function call(method, path, { token, body, basic } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  if (basic) headers.authorization = `Basic ${Buffer.from(basic).toString('base64')}`;
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, body: json, text };
}
const login = async (username) => (await call('POST', '/api/auth/login', { body: { username, password: STAFF_PASSWORD } })).body.token;
const loginPatient = async (phone, pin = PATIENT_PIN) => (await call('POST', '/api/auth/login', { body: { phone, pin } })).body.token;

test.before(async () => {
  db = await dbm.open({ dir: '' });
  await seed(db);
  server = createApp(db).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await db.close(); });

test('logins: wrong password refused, no token means 401, examiner cannot use the API', async () => {
  assert.equal((await call('POST', '/api/auth/login', { body: { username: 'nile.reception', password: 'nope' } })).status, 401);
  assert.equal((await call('GET', '/api/clinic/appointments')).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { body: { username: 'examiner', password: STAFF_PASSWORD } })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { body: { phone: '0122 509 3316', pin: '000000' } })).status, 401);
  const t = await loginPatient('01225093316');
  assert.ok(t, 'patient can sign in with phone digits only');
  assert.equal((await call('GET', '/api/clinic/patients?q=Ahm', { token: t })).status, 403, 'a patient cannot use clinic endpoints');
});

test('the five demo steps: private note never leaves the clinic; revoke removes access', async () => {
  const nileDesk = await login('nile.reception');
  const nileDoc = await login('nile.mona');
  const shamsDesk = await login('shams.reception');

  // 1. Front desk books Fatma with Dr. Mona tomorrow.
  const day = addDays(ymd(), 1);
  const booked = await call('POST', '/api/clinic/appointments', { token: nileDesk,
    body: { patient_id: 2, doctor_id: 1, starts_at: `${day} 11:00`, duration_min: 15, reason: 'Check-up' } });
  assert.equal(booked.status, 201, booked.text);

  // 2. Only a doctor writes a visit — and it is written as that doctor.
  const visit = { visit_date: ymd(), complaint: 'Headache', diagnosis: 'Tension headache', private_note: SENTINEL,
    shareable_summary: 'Tension-type headache. Advised rest.', prescriptions: [], follow_up_due: addDays(ymd(), 14) };
  assert.equal((await call('POST', '/api/clinic/patients/2/visits', { token: nileDesk, body: visit })).status, 403, 'assistant cannot write a visit');
  const saved = await call('POST', '/api/clinic/patients/2/visits', { token: nileDoc, body: { ...visit, doctor_id: 3 } });
  assert.equal(saved.status, 201, saved.text);
  const row = await db.get('SELECT doctor_id, clinic_id FROM visit WHERE visit_id = @v', { v: saved.body.visit_id });
  assert.deepEqual(row, { doctor_id: 1, clinic_id: 1 }, 'doctor_id comes from the session, not the request');

  // Before any code, Shams cannot see or even find Fatma.
  assert.equal((await call('GET', '/api/clinic/patients/2', { token: shamsDesk })).status, 403);
  assert.deepEqual((await call('GET', '/api/clinic/patients?q=Fatma', { token: shamsDesk })).body, []);

  // 3. Fatma signs in on her phone and generates a code.
  const fatma = await loginPatient('0122 509 3316');
  const rec = await call('GET', '/api/me/record', { token: fatma });
  assert.ok(!rec.text.includes(SENTINEL), 'the patient never sees the private note either');
  const code = (await call('POST', '/api/me/codes', { token: fatma })).body.code;
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/, 'no O, 0, I or 1');

  // 4. Shams redeems it and sees the summary — never the private note.
  const red = await call('POST', '/api/clinic/redeem', { token: shamsDesk, body: { code } });
  assert.equal(red.status, 200, red.text);
  const shared = await call('GET', '/api/clinic/patients/2', { token: shamsDesk });
  assert.equal(shared.status, 200);
  assert.ok(shared.text.includes('Tension-type headache. Advised rest.'), 'shareable summary is visible');
  assert.ok(!shared.text.includes(SENTINEL), 'PRIVATE NOTE LEAKED to another clinic');
  assert.ok(shared.body.visits.every((v) => v.private_note === null && v.complaint === null));
  // The same note is, of course, visible to the clinic that wrote it.
  assert.ok((await call('GET', '/api/clinic/patients/2', { token: nileDoc })).text.includes(SENTINEL));

  // Codes are single use, one clinic per code.
  assert.equal((await call('POST', '/api/clinic/redeem', { token: nileDesk, body: { code } })).body.code, 'already_used');

  // The patient sees who opened their record (NFR-4).
  const log = (await call('GET', '/api/me/access', { token: fatma })).body.log;
  assert.ok(log.some((l) => l.clinic_name.startsWith('Shams') && l.action === 'redeemed_code'));
  assert.ok(log.some((l) => l.clinic_name.startsWith('Shams') && l.action === 'opened_record'));

  // 5. Fatma revokes. Shams loses access immediately.
  const shamsId = red.body && (await db.get("SELECT clinic_id FROM clinic WHERE name LIKE 'Shams%'")).clinic_id;
  assert.equal((await call('POST', `/api/me/access/${shamsId}/revoke`, { token: fatma })).body.revoked, 1);
  assert.equal((await call('GET', '/api/clinic/patients/2', { token: shamsDesk })).status, 403);
  // Nile still has its own visits.
  assert.equal((await call('GET', '/api/clinic/patients/2', { token: nileDesk })).status, 200);
});

test('after revoke a clinic keeps only the visits it wrote itself', async () => {
  // Ahmed: seeded with a grant to Shams, and one visit Shams wrote itself.
  const shamsDesk = await login('shams.reception');
  const before = (await call('GET', '/api/clinic/patients/1', { token: shamsDesk })).body.visits;
  assert.ok(before.some((v) => v.shared), 'shared Nile visits visible while the grant is active');
  const ahmed = await loginPatient('0100 214 7781');
  const shamsId = (await db.get("SELECT clinic_id FROM clinic WHERE name LIKE 'Shams%'")).clinic_id;
  await call('POST', `/api/me/access/${shamsId}/revoke`, { token: ahmed });
  const after = await call('GET', '/api/clinic/patients/1', { token: shamsDesk });
  assert.equal(after.status, 200);
  assert.ok(after.body.visits.length > 0 && after.body.visits.every((v) => !v.shared && v.clinic_id === shamsId));
});

test('double booking is blocked; cancelling needs a reason and records who and when', async () => {
  const desk = await login('nile.reception');
  const day = addDays(ymd(), 3);
  const a = await call('POST', '/api/clinic/appointments', { token: desk,
    body: { patient_id: 3, doctor_id: 2, starts_at: `${day} 12:00`, duration_min: 30, reason: 'Review' } });
  assert.equal(a.status, 201, a.text);
  const clash = await call('POST', '/api/clinic/appointments', { token: desk,
    body: { patient_id: 4, doctor_id: 2, starts_at: `${day} 12:15`, duration_min: 15 } });
  assert.equal(clash.status, 409);
  assert.equal(clash.body.code, 'taken');

  const id = a.body.appointment.appointment_id;
  assert.equal((await call('PATCH', `/api/clinic/appointments/${id}`, { token: desk, body: { status: 'cancelled' } })).status, 400);
  const c = await call('PATCH', `/api/clinic/appointments/${id}`, { token: desk, body: { status: 'cancelled', cancel_reason: 'Patient request' } });
  assert.equal(c.status, 200, c.text);
  const row = await db.get('SELECT status, cancel_reason, cancelled_by, cancelled_at FROM appointment WHERE appointment_id = @id', { id });
  assert.equal(row.status, 'cancelled');
  assert.equal(row.cancel_reason, 'Patient request');
  assert.equal(row.cancelled_by, 'Nadia (front desk)');
  assert.ok(row.cancelled_at);
  // The freed slot can be booked again.
  assert.equal((await call('POST', '/api/clinic/appointments', { token: desk,
    body: { patient_id: 4, doctor_id: 2, starts_at: `${day} 12:15`, duration_min: 15 } })).status, 201);
});

test('registering a patient issues a PIN that signs them in', async () => {
  const desk = await login('shams.reception');
  const r = await call('POST', '/api/clinic/patients', { token: desk, body: { name: 'Hoda Kamal', phone: '0109 555 1234', sex: 'F' } });
  assert.equal(r.status, 201, r.text);
  assert.match(r.body.pin, /^\d{6}$/);
  const t = await loginPatient('01095551234', r.body.pin);
  assert.ok(t);
  assert.equal((await call('GET', '/api/me/record', { token: t })).body.patient.name, 'Hoda Kamal');
});

test('database explorer needs the examiner login and is read-only', async () => {
  assert.equal((await call('GET', '/db/api/schema')).status, 401);
  assert.equal((await call('GET', '/db/api/schema', { basic: 'nile.mona:' + STAFF_PASSWORD })).status, 401);
  const ex = 'examiner:' + STAFF_PASSWORD;
  const schema = await call('GET', '/db/api/schema', { basic: ex });
  assert.equal(schema.status, 200);
  const ok = await call('POST', '/db/api/query', { basic: ex, body: { sql: 'SELECT count(*) AS n FROM patient' } });
  assert.equal(ok.status, 200, ok.text);
  const del = await call('POST', '/db/api/query', { basic: ex, body: { sql: 'DELETE FROM visit' } });
  assert.notEqual(del.status, 200);
  assert.ok((await db.get('SELECT count(*)::int AS n FROM visit')).n > 0, 'nothing was deleted');
  assert.notEqual((await call('POST', '/db/api/query', { basic: ex, body: { sql: 'SELECT * FROM user_session' } })).status, 200);
});
