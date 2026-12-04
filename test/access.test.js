'use strict';
// End-to-end tests over real HTTP. Database: in-memory PostgreSQL (PGlite), or a real
// PostgreSQL when TEST_DATABASE_URL is set. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');

require('../time');
const dbm = require('../db');
const { seed, PASSWORD } = require('../seed');
const { createApp } = require('../server');
const { ymd, addDays } = require('../time');

const SENTINEL = 'PRIVATE-SENTINEL-7f3a9 family worries';
let db, server, base;

async function call(method, path, { token, body, basic } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  if (basic) headers.authorization = `Basic ${Buffer.from(basic).toString('base64')}`;
  if (process.env.TDEBUG) console.log('>', method, path);
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, body: json, text };
}
async function login(email, password = PASSWORD) {
  const r = await call('POST', '/api/auth/login', { body: { email, password } });
  assert.equal(r.status, 200, `${email}: ${r.text}`);
  return r.body.token;
}
const NADIA = 'nadia@nile-clinic.example', MONA = 'dr.mona@nile-clinic.example', SAMAR = 'samar@shams-cardio.example',
  HESHAM = 'dr.hesham@shams-cardio.example', FATMA = 'fatma.hassan@patient.example';

test.before(async () => {
  db = await dbm.open(process.env.TEST_DATABASE_URL ? { url: process.env.TEST_DATABASE_URL } : { dir: '' });
  await seed(db);
  server = createApp(db).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await db.close(); });

test('sign-in: wrong password, bad token, examiner and wrong app are refused; logout ends the session', async () => {
  assert.equal((await call('POST', '/api/auth/login', { body: { email: NADIA, password: 'nope' } })).status, 401);
  assert.equal((await call('GET', '/api/clinic/appointments')).status, 401);
  assert.equal((await call('GET', '/api/clinic/appointments', { token: 'f'.repeat(64) })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'examiner@maak.example', password: PASSWORD } })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: FATMA, password: PASSWORD, app: 'clinic' } })).status, 403);
  const wrong = await call('POST', '/api/auth/login', { body: { email: FATMA, password: PASSWORD, role: 'doctor' } });
  assert.equal(wrong.status, 403, '"sign in as doctor" with a patient account is refused');
  assert.equal(wrong.body.code, 'wrong_role');
  assert.equal((await call('POST', '/api/auth/login', { body: { email: MONA, password: PASSWORD, role: 'doctor' } })).status, 200);
  const t = await login(FATMA);
  assert.equal((await call('GET', '/api/clinic/patients?q=Ahm', { token: t })).status, 403, 'a patient cannot use clinic endpoints');
  assert.equal((await call('GET', '/api/auth/me', { token: t })).body.user.role, 'patient');
  await call('POST', '/api/auth/logout', { token: t });
  assert.equal((await call('GET', '/api/auth/me', { token: t })).status, 401);
});

test('change password: needs the current one, signs out other devices, old password stops working', async () => {
  const a = await login(SAMAR);
  const b = await login(SAMAR);
  assert.equal((await call('POST', '/api/auth/password', { body: { current: PASSWORD, next: 'x' } })).status, 401);
  assert.equal((await call('POST', '/api/auth/password', { token: a, body: { current: 'wrong-one', next: 'NewPass#2026' } })).body.code, 'bad_current');
  assert.equal((await call('POST', '/api/auth/password', { token: a, body: { current: PASSWORD, next: 'short' } })).body.code, 'weak_password');
  assert.equal((await call('POST', '/api/auth/password', { token: a, body: { current: PASSWORD, next: 'NewPass#2026' } })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: a })).status, 200, 'this device stays signed in');
  assert.equal((await call('GET', '/api/auth/me', { token: b })).status, 401, 'other devices are signed out');
  assert.equal((await call('POST', '/api/auth/login', { body: { email: SAMAR, password: PASSWORD } })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: SAMAR, password: 'NewPass#2026' } })).status, 200);
  await call('POST', '/api/auth/password', { token: a, body: { current: 'NewPass#2026', next: PASSWORD } });
});

test('full journey: register → book → consult → patient sees → code → request → approve → share → revoke → denied', async () => {
  const nadia = await login(NADIA);
  const mona = await login(MONA);
  const samar = await login(SAMAR);
  const hesham = await login(HESHAM);

  // 1. Front desk registers a new patient with a login and a profile, then books.
  const reg = await call('POST', '/api/clinic/patients', { token: nadia, body: {
    name: 'Laila Test', phone: '0100 000 1234', email: 'laila.test@patient.example', sex: 'F', date_of_birth: '1990-05-01',
    profile: { allergies: 'Penicillin', chronic_conditions: 'Asthma' } } });
  assert.equal(reg.status, 201, reg.text);
  const pid = reg.body.patient.patient_id;
  assert.match(reg.body.patient.mrn, /^MK-\d{6}$/);
  assert.ok(reg.body.login.password);
  const day = addDays(ymd(), 1);
  const booked = await call('POST', '/api/clinic/appointments', { token: nadia, body: { patient_id: pid, doctor_id: 1, starts_at: `${day} 11:00`, duration_min: 15 } });
  assert.equal(booked.status, 201, booked.text);
  const clash = await call('POST', '/api/clinic/appointments', { token: nadia, body: { patient_id: 4, doctor_id: 1, starts_at: `${day} 11:10`, duration_min: 15 } });
  assert.equal(clash.status, 409, 'overlapping booking for the same doctor is refused');
  const other = await call('POST', '/api/clinic/appointments', { token: nadia, body: { patient_id: 4, doctor_id: 2, starts_at: `${day} 11:10`, duration_min: 15 } });
  assert.equal(other.status, 201, 'another doctor at the same time is fine');

  // Front desk cannot write or read consultations.
  assert.equal((await call('POST', `/api/clinic/patients/${pid}/visits`, { token: nadia, body: { diagnosis: 'x' } })).status, 403);
  const deskView = await call('GET', `/api/clinic/patients/${pid}`, { token: nadia });
  assert.equal(deskView.body.visits, null);
  assert.equal(deskView.body.profile.allergies, 'Penicillin');

  // 2. Doctor consults: draft, then finalise with prescriptions and a follow-up.
  const draft = await call('POST', `/api/clinic/patients/${pid}/visits`, { token: mona, body: {
    appointment_id: booked.body.appointment.appointment_id, complaint: 'Cough for a week', diagnosis: 'Acute bronchitis', private_note: SENTINEL } });
  assert.equal(draft.status, 201, draft.text);
  const vid = draft.body.visit_id;
  const pl = await login('laila.test@patient.example', reg.body.login.password);
  assert.equal((await call('GET', '/api/me/record', { token: pl })).body.visits.length, 0, 'a draft is not released to the patient');
  const fin = await call('PUT', `/api/clinic/visits/${vid}`, { token: mona, body: {
    complaint: 'Cough for a week', examination: 'Scattered wheeze', diagnosis: 'Acute bronchitis', treatment_plan: 'Fluids, inhaler',
    private_note: SENTINEL, shareable_summary: 'Acute bronchitis. Inhaler for 5 days.', follow_up_due: addDays(ymd(), 10), follow_up_reason: 'Recheck chest',
    prescriptions: [{ drug: 'Salbutamol inhaler', dose: '2 puffs', route: 'Inhaled', frequency: 'Every 6 hours', duration: '5 days', instructions: 'When short of breath' },
      { drug: 'Paracetamol', dose: '500 mg', route: 'Oral', frequency: 'Every 8 hours', duration: '3 days' }],
    finalise: true } });
  assert.equal(fin.status, 200, fin.text);
  assert.equal((await call('PUT', `/api/clinic/visits/${vid}`, { token: mona, body: { diagnosis: 'changed', shareable_summary: 's' } })).status, 409, 'final is locked');
  assert.equal((await call('GET', `/api/clinic/visits/${vid}/print`, { token: mona })).body.prescriptions.length, 2);

  // 3. Patient sees released info, prescriptions and reminder, never the private note.
  const rec = await call('GET', '/api/me/record', { token: pl });
  assert.equal(rec.body.visits.length, 1);
  assert.equal(rec.body.visits[0].prescriptions.length, 2);
  assert.equal(rec.body.reminders.length, 1);
  assert.ok(!rec.text.includes(SENTINEL), 'private note never reaches the patient');
  assert.equal((await call('GET', `/api/me/visits/${vid}/print`, { token: pl })).status, 200);

  // Shams cannot see her yet.
  assert.equal((await call('GET', `/api/clinic/patients/${pid}`, { token: hesham })).status, 403);
  assert.equal((await call('GET', '/api/clinic/patients?q=Laila', { token: samar })).body.length, 0);

  // 4. Patient generates a code; Shams requests; patient approves.
  const code = (await call('POST', '/api/me/codes', { token: pl })).body.code;
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  const req1 = await call('POST', '/api/clinic/access-requests', { token: samar, body: { code: code.toLowerCase() } });
  assert.equal(req1.status, 201, req1.text);
  assert.equal(req1.body.first_name, 'Laila');
  assert.equal((await call('POST', '/api/clinic/access-requests', { token: nadia, body: { code } })).status, 409, 'single use');
  assert.equal((await call('GET', `/api/clinic/patients/${pid}`, { token: hesham })).status, 403, 'a pending request gives no access');
  const acc = await call('GET', '/api/me/access', { token: pl });
  assert.equal(acc.body.requests.length, 1);
  const ok = await call('POST', `/api/me/requests/${req1.body.request_id}`, { token: pl, body: { approve: true } });
  assert.equal(ok.body.result, 'approved');

  // 5. Receiving doctor sees the summary and prescriptions, not the private note or clinical detail.
  const shared = await call('GET', `/api/clinic/patients/${pid}`, { token: hesham });
  assert.equal(shared.status, 200, shared.text);
  assert.equal(shared.body.visits.length, 1);
  assert.equal(shared.body.visits[0].shareable_summary, 'Acute bronchitis. Inhaler for 5 days.');
  assert.equal(shared.body.visits[0].prescriptions.length, 2);
  assert.equal(shared.body.visits[0].private_note, null);
  assert.equal(shared.body.visits[0].diagnosis, null);
  assert.ok(!shared.text.includes(SENTINEL));
  const own = await call('POST', `/api/clinic/patients/${pid}/visits`, { token: hesham, body: {
    diagnosis: 'Palpitations, benign', shareable_summary: 'ECG normal.', private_note: 'Shams note', finalise: true } });
  assert.equal(own.status, 201, own.text);
  const log = (await call('GET', '/api/me/access', { token: pl })).body.log;
  assert.ok(log.some((l) => l.action === 'viewed_shared_history' && l.by_name), 'the patient sees who viewed');

  // 6. Patient revokes; backend denies; Shams keeps only the record it wrote itself.
  assert.equal((await call('POST', '/api/me/access/2/revoke', { token: pl })).body.revoked, 1);
  const after = await call('GET', `/api/clinic/patients/${pid}`, { token: hesham });
  assert.equal(after.status, 200, 'Shams still knows the patient through its own visit');
  assert.deepEqual(after.body.visits.map((v) => v.clinic_id), [2], 'only the visit Shams wrote itself');
  assert.equal((await call('GET', `/api/clinic/visits/${vid}`, { token: hesham })).status, 404);

  // 7. Persistence: a fresh login sees the same data.
  const pl2 = await login('laila.test@patient.example', reg.body.login.password);
  assert.equal((await call('GET', '/api/me/record', { token: pl2 })).body.visits.length, 2);
});

test('direct database checks: Row Level Security holds even for hand-written SQL', async () => {
  const uid = async (email) => (await db.get('SELECT user_id FROM user_account WHERE email = @e', { e: email })).user_id;
  const fatma = await uid(FATMA), nadia = await uid(NADIA), hesham = await uid(HESHAM);
  await db.as(fatma, async (t) => {
    assert.equal((await t.all('SELECT * FROM patient')).length, 1);
    assert.equal((await t.all('SELECT * FROM visit_private_note')).length, 0);
    assert.deepEqual((await t.all('SELECT email FROM user_account')).map((u) => u.email), [FATMA], 'only her own account');
  });
  await db.as(nadia, async (t) => {
    assert.equal((await t.all('SELECT * FROM visit')).length, 0);
    assert.equal((await t.all('SELECT * FROM visit_clinical')).length, 0);
  });
  await assert.rejects(db.as(nadia, (t) => t.all('SELECT * FROM user_session')));
  await db.as(hesham, async (t) => {
    const notes = await t.all('SELECT v.clinic_id FROM visit_private_note n JOIN visit v USING (visit_id)');
    assert.ok(notes.every((n) => n.clinic_id === 2), 'no other clinic’s private notes');
    const ahmed = await t.all('SELECT clinic_id FROM visit WHERE patient_id = 1');
    assert.ok(ahmed.some((v) => v.clinic_id === 1), 'shared Nile visits visible through the grant');
  });
  await assert.rejects(db.as(hesham, (t) => t.run('INSERT INTO access_grant (patient_id, clinic_id) VALUES (2, 2)')), 'a clinic cannot forge a grant');
});

test('codes: wrong-code attempts lock the clinic out; expired codes are refused', async () => {
  const samar = await login(SAMAR);
  for (let i = 0; i < 5; i++) {
    assert.equal((await call('POST', '/api/clinic/access-requests', { token: samar, body: { code: 'ZZZZZ9' } })).status, 404);
  }
  assert.equal((await call('POST', '/api/clinic/access-requests', { token: samar, body: { code: 'ZZZZZ9' } })).status, 429);
  const nadia = await login(NADIA);
  const pt = await login(FATMA);
  const code = (await call('POST', '/api/me/codes', { token: pt })).body.code;
  await db.run(`UPDATE access_code SET expires_at = now() - interval '1 minute' WHERE code = @c`, { c: code });
  assert.equal((await call('POST', '/api/clinic/access-requests', { token: nadia, body: { code } })).status, 410);
});

test('appointments: cancel needs a reason, walk-ins join the queue, follow-ups can be rebooked', async () => {
  const nadia = await login(NADIA);
  const day = addDays(ymd(), 2);
  const a = (await call('POST', '/api/clinic/appointments', { token: nadia, body: { patient_id: 3, doctor_id: 2, starts_at: `${day} 15:00` } })).body.appointment;
  assert.equal((await call('POST', `/api/clinic/appointments/${a.appointment_id}/status`, { token: nadia, body: { action: 'cancel' } })).status, 400);
  const c = await call('POST', `/api/clinic/appointments/${a.appointment_id}/status`, { token: nadia, body: { action: 'cancel', cancel_reason: 'Patient request' } });
  assert.equal(c.body.cancelled_by, 'Nadia Kamel');
  assert.equal((await call('POST', '/api/clinic/appointments', { token: nadia, body: { patient_id: 4, doctor_id: 2, starts_at: `${day} 15:00` } })).status, 201, 'a freed slot can be booked again');
  const re = await call('PATCH', `/api/clinic/appointments/${a.appointment_id}`, { token: nadia, body: { starts_at: `${day} 16:00` } });
  assert.equal(re.status, 400, 'a cancelled appointment cannot be rescheduled');
  const w = await call('POST', '/api/clinic/appointments', { token: nadia, body: { patient_id: 6, doctor_id: 1, walk_in: true } });
  assert.equal(w.status, 201, w.text);
  const q = await call('GET', '/api/clinic/queue', { token: nadia });
  assert.ok(q.body.waiting.some((x) => x.appointment_id === w.body.appointment.appointment_id));
  const fu = await call('GET', '/api/clinic/followups', { token: nadia });
  assert.ok(fu.body.items.some((f) => f.due_date < ymd()), 'an overdue follow-up is listed');
  const item = fu.body.items[0];
  assert.equal((await call('POST', `/api/clinic/followups/${item.follow_up_id}/outcome`, { token: nadia, body: { status: 'no_answer' } })).body.status, 'no_answer');
  const rb = await call('POST', `/api/clinic/followups/${item.follow_up_id}/rebook`, { token: nadia, body: { starts_at: `${addDays(ymd(), 3)} 10:00` } });
  assert.equal(rb.status, 201, rb.text);
  const samar = await login(SAMAR);
  assert.equal((await call('POST', `/api/clinic/appointments/${a.appointment_id}/status`, { token: samar, body: { action: 'restore' } })).status, 404, 'another clinic cannot touch it');
});

test('database explorer: examiner only, read-only, no secrets; "run as" applies RLS', async () => {
  assert.equal((await call('GET', '/db/api/schema')).status, 401);
  const basic = `examiner@maak.example:${PASSWORD}`;
  assert.equal((await call('GET', '/db/api/schema', { basic: `${NADIA}:${PASSWORD}` })).status, 401);
  assert.equal((await call('GET', '/db/api/schema', { basic })).status, 200);
  const users = await call('GET', '/db/api/table/user_account', { basic });
  assert.ok(users.body.rows.every((r) => r.password_hash === '•••• hidden'));
  assert.equal((await call('POST', '/db/api/query', { basic, body: { sql: 'DELETE FROM clinic' } })).status, 400);
  assert.equal((await call('POST', '/db/api/query', { basic, body: { sql: 'SELECT token_hash FROM user_session' } })).status, 400);
  const hesham = (await db.get('SELECT user_id FROM user_account WHERE email = @e', { e: HESHAM })).user_id;
  const sql = 'SELECT count(*)::int AS n FROM visit_private_note';
  const all = await call('POST', '/db/api/query', { basic, body: { sql } });
  const asH = await call('POST', '/db/api/query', { basic, body: { sql, as_user: hesham } });
  assert.ok(asH.body.rows[0].n < all.body.rows[0].n, 'run-as sees fewer private notes');
});
