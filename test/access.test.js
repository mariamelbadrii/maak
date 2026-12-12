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
  const ok = await call('POST', `/api/me/requests/${req1.body.request_id}`, { token: pl, body: { approve: true, categories: ['visits', 'prescriptions', 'orders', 'results', 'profile'] } });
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

// ---------------------------------------------------------------- consent: the patient names what is shared
// One patient with something in every category at Nile: a summary, a prescription, an order with a result,
// an order still waiting, and a profile. Shams asks; the patient decides. Each test ends with access revoked.
const CONSENT = { summary: 'CONSENT-SUMMARY shared text', rx: 'CONSENT-RX take with food', result: 'CONSENT-RESULT Hb 13.2', waiting: 'CONSENT Lipid profile', allergy: 'CONSENT-ALLERGY sulfa' };
let consent;
async function consentPatient() {
  if (consent) return consent;
  const nadia = await login(NADIA), mona = await login(MONA);
  const reg = await call('POST', '/api/clinic/patients', { token: nadia, body: {
    name: 'Rana Consent', phone: '0100 000 7788', email: 'rana.consent@patient.example', sex: 'F', date_of_birth: '1988-03-14',
    profile: { allergies: CONSENT.allergy, chronic_conditions: 'Migraine' } } });
  assert.equal(reg.status, 201, reg.text);
  const pid = reg.body.patient.patient_id;
  const v = await call('POST', `/api/clinic/patients/${pid}/visits`, { token: mona, body: {
    complaint: 'Headache', diagnosis: 'Migraine', private_note: SENTINEL, shareable_summary: CONSENT.summary,
    prescriptions: [{ drug: 'Paracetamol', dose: '500 mg', route: 'Oral', frequency: 'Every 8 hours', duration: '3 days', instructions: CONSENT.rx }],
    orders: [{ type_code: 'lab', name: 'Complete blood count' }, { type_code: 'lab', name: CONSENT.waiting }], finalise: true } });
  assert.equal(v.status, 201, v.text);
  const orders = (await call('GET', `/api/clinic/visits/${v.body.visit_id}`, { token: mona })).body.orders;
  const cbc = orders.find((o) => o.name === 'Complete blood count');
  assert.equal((await call('PUT', `/api/orders/${cbc.order_id}/result`, { token: mona, body: { value: CONSENT.result } })).status, 200);
  consent = { pid, vid: v.body.visit_id, cbc: cbc.order_id, pt: await login('rana.consent@patient.example', reg.body.login.password) };
  return consent;
}
// Shams asks with a fresh code; returns the pending request id.
async function shamsAsks(c) {
  await db.run('DELETE FROM code_attempt');
  const code = (await call('POST', '/api/me/codes', { token: c.pt })).body.code;
  const r = await call('POST', '/api/clinic/access-requests', { token: await login(SAMAR), body: { code } });
  assert.equal(r.status, 201, r.text);
  return r.body.request_id;
}
const liveGrants = async (pid) => (await db.get('SELECT count(*)::int AS n FROM access_grant WHERE patient_id = @p AND clinic_id = 2 AND revoked_at IS NULL', { p: pid })).n;
// What Dr Hesham's own SQL returns for this patient, table by table (RLS, not the API).
async function heshamSql(c) {
  const out = {};
  await db.as(await uidOf(HESHAM), async (t) => {
    for (const [k, sql] of Object.entries({
      patient: 'SELECT * FROM patient WHERE patient_id = @p',
      visit: 'SELECT * FROM visit WHERE patient_id = @p',
      prescription: 'SELECT * FROM prescription WHERE visit_id = @v',
      clinic_order: 'SELECT * FROM clinic_order WHERE visit_id = @v',
      order_result: 'SELECT * FROM order_result WHERE order_id = @o',
      profile: 'SELECT * FROM patient_profile WHERE patient_id = @p',
      allergy: 'SELECT * FROM patient_allergy WHERE patient_id = @p',
    })) out[k] = (await t.all(sql, { p: c.pid, v: c.vid, o: c.cbc })).length;
  });
  return out;
}

test('consent 2: approving with no categories is refused, and no grant exists afterwards', async () => {
  const c = await consentPatient();
  const rid = await shamsAsks(c);
  for (const body of [{ approve: true }, { approve: true, categories: [] }, { approve: true, categories: ['everything', 'private_note'] }]) {
    const r = await call('POST', `/api/me/requests/${rid}`, { token: c.pt, body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.code, 'no_categories');
  }
  assert.equal(await liveGrants(c.pid), 0, 'no grant row');
  assert.equal((await db.get('SELECT status FROM access_request WHERE request_id = @r', { r: rid })).status, 'pending', 'the request is still waiting');
  // The old two-argument function, called by hand, cannot approve either.
  await db.as(await uidOf('rana.consent@patient.example'), async (t) =>
    assert.equal((await t.get('SELECT maak_decide_request(@r, true) AS r', { r: rid })).r, 'no_categories'));
  assert.equal(await liveGrants(c.pid), 0);
  assert.equal((await call('GET', `/api/clinic/patients/${c.pid}`, { token: await login(HESHAM) })).status, 403);
  // A grant inserted without a scope fails closed, and nobody can insert a new legacy_full one.
  assert.equal((await db.get('SELECT column_default FROM information_schema.columns WHERE table_name = @t AND column_name = @c', { t: 'access_grant', c: 'scope_mode' })).column_default, "'selected'::text");
  await assert.rejects(db.run(`INSERT INTO access_grant (patient_id, clinic_id, scope_mode) VALUES (@p, 2, 'legacy_full')`, { p: c.pid }), /legacy_full/);
  assert.equal((await call('POST', `/api/me/requests/${rid}`, { token: c.pt, body: { approve: false } })).body.result, 'rejected');
});

test('consent 1 + 5: a results-only grant returns results, and on the very first read nothing else', async () => {
  const c = await consentPatient();
  const hesham = await login(HESHAM);
  const rid = await shamsAsks(c);
  const ok = await call('POST', `/api/me/requests/${rid}`, { token: c.pt, body: { approve: true, categories: ['results'] } });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(ok.body.categories, ['results']);
  const g = await db.get('SELECT grant_id, scope_mode FROM access_grant WHERE patient_id = @p AND clinic_id = 2 AND revoked_at IS NULL', { p: c.pid });
  assert.equal(g.scope_mode, 'selected');
  assert.deepEqual((await db.all('SELECT category FROM grant_scope WHERE grant_id = @g', { g: g.grant_id })).map((r) => r.category), ['results']);

  // The first read after approval (consent 5): scope is already in force.
  const r = await call('GET', `/api/clinic/patients/${c.pid}`, { token: hesham });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.body.access.scope, ['results']);
  // Results: there.
  const shell = r.body.visits.find((v) => v.visit_id === c.vid);
  assert.ok(shell, 'the consultation the result came from is listed');
  assert.equal(shell.orders.length, 1, 'only the order that has a result');
  assert.equal(shell.orders[0].result_value, CONSENT.result);
  // Visit summaries: not there.
  assert.equal(shell.summary_withheld, true);
  assert.equal(shell.shareable_summary, null);
  assert.ok(!r.text.includes(CONSENT.summary), 'no visit summary anywhere in the response');
  // Prescriptions: not there.
  assert.equal(shell.prescriptions.length, 0);
  assert.ok(!r.text.includes(CONSENT.rx), 'no prescription anywhere in the response');
  // Profile: not there.
  assert.equal(r.body.profile, null);
  assert.ok(!r.text.includes(CONSENT.allergy), 'no allergy anywhere in the response');
  // Orders still waiting for a result (category 'orders'): not there.
  assert.ok(!r.text.includes(CONSENT.waiting), 'no order without a result');
  // The private note, never.
  assert.ok(!r.text.includes(SENTINEL));

  // The same through Dr Hesham's own SQL, one assertion per excluded category.
  const sql = await heshamSql(c);
  assert.equal(sql.visit, 0, 'SQL: no visit rows, so no summaries');
  assert.equal(sql.prescription, 0, 'SQL: no prescriptions');
  assert.equal(sql.profile, 0, 'SQL: no profile');
  assert.equal(sql.allergy, 0, 'SQL: no allergies');
  assert.equal(sql.clinic_order, 1, 'SQL: only the order that has a result');
  assert.equal(sql.order_result, 1, 'SQL: the result');
  assert.equal((await call('POST', '/api/me/access/2/revoke', { token: c.pt })).body.revoked, 1);
});

test('consent 5: approve one category, then at once ask for an excluded one and get nothing', async () => {
  const c = await consentPatient();
  const hesham = await login(HESHAM);
  const rid = await shamsAsks(c);
  assert.equal((await call('POST', `/api/me/requests/${rid}`, { token: c.pt, body: { approve: true, categories: ['prescriptions'] } })).status, 200);
  // Immediately: the excluded category, by SQL and by the record route.
  await db.as(await uidOf(HESHAM), async (t) => {
    assert.equal((await t.all('SELECT * FROM order_result WHERE order_id = @o', { o: c.cbc })).length, 0, 'results excluded');
    assert.equal((await t.all('SELECT * FROM clinic_order WHERE order_id = @o', { o: c.cbc })).length, 0, 'orders excluded');
  });
  const rec = await call('GET', `/api/clinic/patients/${c.pid}/record?types=lab`, { token: hesham });
  assert.ok(!rec.text.includes(CONSENT.result), 'results excluded from the record view');
  const r = await call('GET', `/api/clinic/patients/${c.pid}`, { token: hesham });
  const shell = r.body.visits.find((v) => v.visit_id === c.vid);
  assert.equal(shell.prescriptions.length, 1, 'the chosen category is there');
  assert.equal(shell.orders.length, 0);
  assert.ok(!r.text.includes(CONSENT.summary));
  assert.equal((await call('POST', '/api/me/access/2/revoke', { token: c.pt })).body.revoked, 1);
});

test('consent 3: scope_mode "selected" with no grant_scope rows returns nothing', async () => {
  const c = await consentPatient();
  const rid = await shamsAsks(c);
  assert.equal((await call('POST', `/api/me/requests/${rid}`, { token: c.pt, body: { approve: true, categories: ['visits'] } })).status, 200);
  const g = await db.get('SELECT grant_id FROM access_grant WHERE patient_id = @p AND clinic_id = 2 AND revoked_at IS NULL', { p: c.pid });
  await db.run('DELETE FROM grant_scope WHERE grant_id = @g', { g: g.grant_id });   // the save that "failed"
  assert.equal((await db.get('SELECT scope_mode FROM access_grant WHERE grant_id = @g', { g: g.grant_id })).scope_mode, 'selected');
  assert.equal((await call('GET', `/api/clinic/patients/${c.pid}`, { token: await login(HESHAM) })).status, 403, 'not even the name');
  const sql = await heshamSql(c);
  for (const [k, n] of Object.entries(sql)) assert.equal(n, 0, `SQL: no ${k}`);
  // The scope route refuses to write an empty set, so this state only comes from a fault, and it fails closed.
  const e = await call('PUT', `/api/me/grants/${g.grant_id}/scope`, { token: c.pt, body: { categories: [] } });
  assert.equal(e.body.code, 'no_categories');
  assert.equal((await call('POST', '/api/me/access/2/revoke', { token: c.pt })).body.revoked, 1);
});

test('consent 4: a legacy_full grant (made before scope_mode) still returns the whole record', async () => {
  const c = await consentPatient();
  // A row as the migration left it: the trigger only stops NEW legacy_full grants, so set it after.
  const g = await db.get(`INSERT INTO access_grant (patient_id, clinic_id, scope_mode) VALUES (@p, 2, 'all') RETURNING grant_id`, { p: c.pid });
  await db.run(`UPDATE access_grant SET scope_mode = 'legacy_full' WHERE grant_id = @g`, { g: g.grant_id });
  const r = await call('GET', `/api/clinic/patients/${c.pid}`, { token: await login(HESHAM) });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.body.access.scope, ['visits', 'prescriptions', 'orders', 'results', 'profile']);
  const v = r.body.visits.find((x) => x.visit_id === c.vid);
  assert.equal(v.shareable_summary, CONSENT.summary);
  assert.equal(v.prescriptions.length, 1);
  assert.equal(v.orders.length, 2);
  assert.ok(v.orders.some((o) => o.result_value === CONSENT.result));
  assert.ok(r.body.profile, 'profile shared');
  assert.ok(!r.text.includes(SENTINEL), 'never the private note');
  const acc = (await call('GET', '/api/me/access', { token: c.pt })).body.clinics.find((x) => x.clinic_id === 2);
  assert.equal(acc.scope_mode, 'legacy_full');
  assert.equal((await call('POST', '/api/me/access/2/revoke', { token: c.pt })).body.revoked, 1);
});

test('consent 6: revoking a scoped grant leaves the clinic only what it wrote itself', async () => {
  const c = await consentPatient();
  const hesham = await login(HESHAM);
  const rid = await shamsAsks(c);
  assert.equal((await call('POST', `/api/me/requests/${rid}`, { token: c.pt, body: { approve: true, categories: ['visits', 'results'] } })).status, 200);
  const own = await call('POST', `/api/clinic/patients/${c.pid}/visits`, { token: hesham, body: {
    diagnosis: 'Palpitations', shareable_summary: 'CONSENT-SHAMS own summary', private_note: 'Shams note', finalise: true } });
  assert.equal(own.status, 201, own.text);
  const before = await call('GET', `/api/clinic/patients/${c.pid}`, { token: hesham });
  assert.ok(before.text.includes(CONSENT.summary) && before.text.includes(CONSENT.result), 'scoped share in force');
  assert.equal((await call('POST', '/api/me/access/2/revoke', { token: c.pt })).body.revoked, 1);
  const after = await call('GET', `/api/clinic/patients/${c.pid}`, { token: hesham });
  assert.equal(after.status, 200, 'Shams still knows the patient through its own visit');
  assert.deepEqual(after.body.visits.map((v) => v.clinic_id), [2], 'only the visit Shams wrote');
  assert.equal(after.body.visits[0].shareable_summary, 'CONSENT-SHAMS own summary');
  assert.ok(!after.text.includes(CONSENT.summary) && !after.text.includes(CONSENT.result) && !after.text.includes(CONSENT.rx));
  assert.equal(after.body.profile, null);
  const sql = await heshamSql(c);
  assert.equal(sql.visit, 1, 'SQL: its own visit only');
  assert.equal(sql.clinic_order + sql.order_result + sql.prescription + sql.profile + sql.allergy, 0, 'SQL: nothing from Nile');
});

// ---------------------------------------------------------------- every account resets its own password
// The instructor's rule: the doctor's password is reset by the doctor, the front desk's by the front desk, the
// patient's by the patient, and any of them can go back to an administrator. Nobody resets anybody else's.
// Found by review of Figure 2.8: a clinic with results-only consent got a patient's new password in plaintext.
const RANA = 'rana.consent@patient.example', AMR = 'dr.amr@rawda-hospital.example', KARIM = 'dr.karim@nile-clinic.example', ADMIN = 'admin@maak.example';
const hashOf = async (email) => (await db.get('SELECT password_hash FROM user_account WHERE email = @e', { e: email })).password_hash;
function refusedCleanly(r, status, why) {
  assert.equal(r.status, status, `${why}: ${r.text}`);
  assert.ok(!/"password"/.test(r.text), `${why}: no password in a refused response`);
  assert.ok(!/token=|"token"/.test(r.text), `${why}: no reset link in a refused response`);
  assert.ok(!r.text.includes(RANA), `${why}: no email in a refused response`);
}

test('password 1 + 2: no clinic, not even the home clinic, resets a patient’s password', async () => {
  const c = await consentPatient();
  const amr = await login(AMR), samar = await login(SAMAR), nadia = await login(NADIA);
  const before = await hashOf(RANA);

  // 1. Rawda holds results-only consent: refused, before and after it writes a consultation of its own.
  await db.run('DELETE FROM code_attempt');
  const code = (await call('POST', '/api/me/codes', { token: c.pt })).body.code;
  const rq = await call('POST', '/api/clinic/access-requests', { token: amr, body: { code } });
  assert.equal((await call('POST', `/api/me/requests/${rq.body.request_id}`, { token: c.pt, body: { approve: true, categories: ['results'] } })).status, 200);
  const r1 = await call('POST', `/api/clinic/patients/${c.pid}/login`, { token: amr, body: {} });
  refusedCleanly(r1, 403, 'results-only consent');
  assert.equal(r1.body.code, 'not_home_clinic');
  assert.equal((await call('POST', `/api/clinic/patients/${c.pid}/visits`, { token: amr, body: { diagnosis: 'x', shareable_summary: 'y', finalise: true } })).status, 201);
  refusedCleanly(await call('POST', `/api/clinic/patients/${c.pid}/login`, { token: amr, body: { email: 'attacker@example.com' } }), 403, 'results-only consent plus its own visit');
  // A wide grant is no better.
  const rid = await shamsAsks(c);
  assert.equal((await call('POST', `/api/me/requests/${rid}`, { token: c.pt, body: { approve: true, categories: ['visits', 'prescriptions', 'orders', 'results', 'profile'] } })).status, 200);
  refusedCleanly(await call('POST', `/api/clinic/patients/${c.pid}/login`, { token: samar, body: {} }), 403, 'full consent');

  // 2. The home clinic: its doctor is refused (403), and so are its front desk and its administrator, because
  // the patient already has a login (409). Nobody resets another account's password.
  const k = await call('POST', `/api/clinic/patients/${c.pid}/login`, { token: await login(KARIM), body: {} });
  refusedCleanly(k, 403, 'home-clinic doctor');
  const desk = await call('POST', `/api/clinic/patients/${c.pid}/login`, { token: nadia, body: {} });
  refusedCleanly(desk, 409, 'home-clinic front desk, patient has a login');
  assert.equal(desk.body.code, 'has_login');
  refusedCleanly(await call('POST', `/api/clinic/patients/${c.pid}/login`, { token: await login(MONA), body: {} }), 409, 'home-clinic administrator');
  await db.as(await uidOf(NADIA), async (t) =>
    assert.equal((await t.get('SELECT maak_issue_patient_login(@p, @e, @h, @n) AS r', { p: c.pid, e: RANA, h: 'x', n: 'x' })).r, 'has_login', 'and not by SQL'));
  assert.equal(await hashOf(RANA), before, 'the patient’s password is untouched');
  const page = (await call('GET', `/api/clinic/patients/${c.pid}`, { token: nadia })).body;
  assert.equal(page.has_login, true, 'the record says the patient has a login, so no reset control is offered');

  // Contact details: only the home clinic edits them, so a visiting clinic cannot redirect recovery either.
  for (const [who, tok] of [['Rawda', amr], ['Shams', samar]]) {
    assert.equal((await call('PATCH', `/api/clinic/patients/${c.pid}`, { token: tok, body: { email: 'attacker@example.com' } })).status, 403, who);
  }
  assert.equal((await db.get('SELECT email FROM patient WHERE patient_id = @p', { p: c.pid })).email, RANA);

  // Staff too: a clinic administrator no longer sets a colleague's password.
  const nadiaBefore = await hashOf(NADIA);
  const s = await call('POST', `/api/clinic/staff/${await uidOf(NADIA)}/password`, { token: await login(MONA) });
  assert.equal(s.status, 403);
  assert.equal(s.body.code, 'own_password');
  assert.ok(!/"password"/.test(s.text));
  assert.equal(await hashOf(NADIA), nadiaBefore);
  const nadiaId = await uidOf(NADIA);
  await db.as(await uidOf(MONA), async (t) => assert.equal((await t.get('SELECT maak_reset_staff_password(@u, @h) AS r', { u: nadiaId, h: 'x' })).r, 'forbidden'));
  for (const kk of [2, 3]) await call('POST', `/api/me/access/${kk}/revoke`, { token: c.pt });
});

test('password 3: the home front desk creates a FIRST login, and only a first one', async () => {
  const nadia = await login(NADIA);
  const reg = await call('POST', '/api/clinic/patients', { token: nadia, body: { name: 'Omar Firstlogin', phone: '0100 000 4455', sex: 'M', date_of_birth: '1995-07-07' } });
  assert.equal(reg.status, 201, reg.text);
  const pid = reg.body.patient.patient_id;
  assert.equal(reg.body.login, null, 'no email, no login yet');
  assert.equal((await call('GET', `/api/clinic/patients/${pid}`, { token: nadia })).body.has_login, false);
  assert.equal((await call('POST', `/api/clinic/patients/${pid}/login`, { token: await login(KARIM), body: { email: 'omar.first@patient.example' } })).status, 403, 'a home-clinic doctor does not issue logins');
  const first = await call('POST', `/api/clinic/patients/${pid}/login`, { token: nadia, body: { email: 'omar.first@patient.example' } });
  assert.equal(first.status, 200, first.text);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'omar.first@patient.example', password: first.body.password } })).status, 200);
  const again = await call('POST', `/api/clinic/patients/${pid}/login`, { token: nadia, body: { email: 'omar.first@patient.example' } });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'has_login');
  assert.ok(!/"password"/.test(again.text), 'a second call returns no password');
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'omar.first@patient.example', password: first.body.password } })).status, 200, 'the first password still works');
});

test('password 4: the patient resets their own password: single use, expires, every other session ends', async () => {
  const c = await consentPatient();
  const other = await login(RANA, (await (async () => { // a known password first, through the same flow
    const f = await call('POST', '/api/auth/forgot', { body: { email: RANA } });
    await call('POST', '/api/auth/reset', { body: { token: f.body.demo_link.split('#token=')[1], password: 'Rana#First2026' } });
    return 'Rana#First2026';
  })()));
  const f = await call('POST', '/api/auth/forgot', { body: { email: RANA } });
  assert.equal(f.status, 200);
  const token = f.body.demo_link.split('#token=')[1];
  assert.equal((await call('POST', '/api/auth/reset', { body: { token, password: 'Rana#New2026' } })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: other })).status, 401, 'every other session ends');
  assert.equal((await call('POST', '/api/auth/reset', { body: { token, password: 'Rana#Again2026' } })).body.code, 'bad_token', 'single use');
  const f2 = await call('POST', '/api/auth/forgot', { body: { email: RANA } });
  const t2 = f2.body.demo_link.split('#token=')[1];
  await db.run(`UPDATE password_reset SET expires_at = now() - interval '1 minute' WHERE user_id = (SELECT user_id FROM user_account WHERE email = @e) AND used_at IS NULL`, { e: RANA });
  assert.equal((await call('POST', '/api/auth/reset', { body: { token: t2, password: 'Rana#Late2026' } })).body.code, 'bad_token', 'expired');
  assert.equal((await call('POST', '/api/auth/login', { body: { email: RANA, password: 'Rana#New2026' } })).status, 200);
  c.pt = await login(RANA, 'Rana#New2026');
});

test('password 5: an administrator authorises a reset; the token goes to the account holder and no password to anyone', async () => {
  const c = await consentPatient();
  const admin = (await call('POST', '/api/auth/login', { body: { email: ADMIN, password: PASSWORD, role: 'admin' } })).body.token;
  const mona = await login(MONA), hesham = await login(HESHAM);

  // A patient who cannot use their email asks. The token stays with them and does nothing yet.
  const esc = await call('POST', '/api/auth/escalate', { body: { email: RANA } });
  assert.equal(esc.status, 200, esc.text);
  assert.match(esc.body.reference, /^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/);
  assert.equal((await call('POST', '/api/auth/reset', { body: { token: esc.body.token, password: 'Rana#Early2026' } })).body.code, 'awaiting_approval');
  assert.equal((await call('POST', '/api/auth/escalate/status', { body: { token: esc.body.token } })).body.status, 'waiting');
  // Patients go to the platform administrator, not to a clinic administrator.
  assert.ok(!(await call('GET', '/api/clinic/resets', { token: mona })).body.some((r) => r.email === RANA));
  const list = await call('GET', '/api/admin/resets', { token: admin });
  const mine = list.body.find((r) => r.email === RANA);
  assert.ok(mine, 'the platform administrator sees the request');
  assert.ok(!list.text.includes(esc.body.token) && !list.text.includes(esc.body.reference) && !/token|reference|hash/.test(list.text), 'the list holds no token or reference');
  assert.equal((await call('POST', `/api/clinic/resets/${mine.reset_id}/approve`, { token: mona, body: { reference: esc.body.reference } })).status, 404, 'a clinic administrator cannot approve a patient');
  assert.equal((await call('POST', `/api/admin/resets/${mine.reset_id}/approve`, { token: admin, body: { reference: 'AAA-AAA' } })).body.code, 'bad_reference', 'the approver must have the person’s reference');
  const ok = await call('POST', `/api/admin/resets/${mine.reset_id}/approve`, { token: admin, body: { reference: esc.body.reference.toLowerCase().replace('-', ' ') } });
  assert.equal(ok.status, 200, ok.text);
  assert.ok(!/password|token/i.test(ok.text), 'the approval response carries no password and no link');
  assert.equal((await call('POST', '/api/auth/escalate/status', { body: { token: esc.body.token } })).body.status, 'approved');
  assert.equal((await call('POST', '/api/auth/reset', { body: { token: esc.body.token, password: 'Rana#Help2026' } })).status, 200, 'the account holder sets it');
  assert.equal((await call('POST', '/api/auth/login', { body: { email: RANA, password: 'Rana#Help2026' } })).status, 200);
  assert.equal((await call('POST', '/api/auth/escalate/status', { body: { token: esc.body.token } })).body.status, 'expired', 'used once');
  c.pt = await login(RANA, 'Rana#Help2026');

  // A doctor goes to their own clinic's administrator; another clinic's administrator and the platform cannot.
  const ke = (await call('POST', '/api/auth/escalate', { body: { email: KARIM } })).body;
  const kr = (await call('GET', '/api/clinic/resets', { token: mona })).body.find((r) => r.email === KARIM);
  assert.ok(kr, 'Nile’s administrator sees Dr Karim');
  assert.ok(!(await call('GET', '/api/admin/resets', { token: admin })).body.some((r) => r.email === KARIM), 'not the platform');
  assert.ok(!(await call('GET', '/api/clinic/resets', { token: hesham })).body.some((r) => r.email === KARIM), 'not Shams');
  assert.equal((await call('POST', `/api/clinic/resets/${kr.reset_id}/approve`, { token: hesham, body: { reference: ke.reference } })).status, 404);
  assert.equal((await call('POST', `/api/clinic/resets/${kr.reset_id}/approve`, { token: await login(NADIA), body: { reference: ke.reference } })).status, 403, 'the front desk does not approve');
  const ka = await call('POST', `/api/clinic/resets/${kr.reset_id}/approve`, { token: mona, body: { reference: ke.reference } });
  assert.equal(ka.status, 200, ka.text);
  assert.ok(!/password|token/i.test(ka.text));
  assert.equal((await call('POST', '/api/auth/reset', { body: { token: ke.token, password: PASSWORD } })).status, 200);

  // A clinic administrator goes to the platform, never approves their own.
  const me = (await call('POST', '/api/auth/escalate', { body: { email: MONA } })).body;
  assert.ok(!(await call('GET', '/api/clinic/resets', { token: await login(MONA) })).body.some((r) => r.email === MONA));
  assert.ok((await call('GET', '/api/admin/resets', { token: admin })).body.some((r) => r.email === MONA));
  assert.ok(me.reference);
  // An unknown email gets the same kind of answer, and nobody ever sees it.
  const ghost = await call('POST', '/api/auth/escalate', { body: { email: 'nobody@example.com' } });
  assert.equal(ghost.status, 200);
  assert.ok(ghost.body.reference && ghost.body.token);
  assert.ok(!(await call('GET', '/api/admin/resets', { token: admin })).text.includes('nobody@example.com'));
  await db.run('DELETE FROM password_reset WHERE via_admin AND used_at IS NULL');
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

test('joining: a hospital applies, only the platform admin can approve after three checks, then its staff can work', async () => {
  const form = {
    facility_name: 'Canal Specialist Hospital', facility_type: 'hospital', city: 'Ismailia', address: '9 Sultan Hussein St.', phone: '064 391 2200',
    moh_licence_no: 'DEMO-MOH-7710', syndicate_reg_no: 'DEMO-SYNF-0991', director_name: 'Dr. Laila Mansour', director_syndicate_no: 'DEMO-SYN-77120',
    director_specialty: 'General Surgery', contact_is_director: false, contact_name: 'Amr Fawzy', contact_email: 'amr@canal-hospital.example',
    contact_phone: '0100 111 2233', agree: true,
  };
  assert.equal((await call('POST', '/api/join', { body: { ...form, moh_licence_no: '' } })).body.code, 'missing_moh_licence_no');
  assert.equal((await call('POST', '/api/join', { body: { ...form, contact_email: NADIA } })).body.code, 'email_taken');
  const ap = await call('POST', '/api/join', { body: form });
  assert.equal(ap.status, 201, ap.text);
  assert.match(ap.body.ref, /^J-[A-Z0-9]{6}$/);
  assert.equal((await call('POST', '/api/join', { body: form })).body.code, 'already_pending');
  // Applying creates no account.
  assert.equal((await call('POST', '/api/auth/login', { body: { email: form.contact_email, password: PASSWORD } })).status, 401);
  // Status needs the reference AND the email.
  assert.equal((await call('POST', '/api/join/status', { body: { ref: ap.body.ref, email: 'someone@else.example' } })).status, 404);
  assert.equal((await call('POST', '/api/join/status', { body: { ref: ap.body.ref.toLowerCase(), email: form.contact_email } })).body.status, 'pending');

  // Clinic staff, patients and the examiner cannot see or decide applications.
  for (const who of [NADIA, MONA, FATMA]) assert.equal((await call('GET', '/api/admin/applications', { token: await login(who) })).status, 403);
  const mona = await login(MONA);
  const sql = await call('GET', '/api/clinic/patients?q=a', { token: mona });
  assert.equal(sql.status, 200);
  // The admin cannot sign in through the patient/clinic sign-in, and clinic staff cannot sign in as admin.
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'admin@maak.example', password: PASSWORD, role: 'doctor' } })).body.code, 'wrong_role');
  assert.equal((await call('POST', '/api/auth/login', { body: { email: MONA, password: PASSWORD, role: 'admin' } })).body.code, 'wrong_role');
  const admin = (await call('POST', '/api/auth/login', { body: { email: 'admin@maak.example', password: PASSWORD, role: 'admin' } })).body.token;
  assert.equal((await call('GET', '/api/clinic/patients?q=a', { token: admin })).status, 403, 'the platform admin cannot read patient records');

  const list = (await call('GET', '/api/admin/applications', { token: admin })).body;
  const mine = list.find((a) => a.ref === ap.body.ref);
  assert.equal(list[0].status, 'pending');
  const ok = { checked_licence: true, checked_syndicate: true, checked_director: true };
  assert.equal((await call('POST', `/api/admin/applications/${mine.application_id}/approve`, { token: admin, body: { ...ok, checked_director: false } })).body.code, 'checks');
  const appr = await call('POST', `/api/admin/applications/${mine.application_id}/approve`, { token: admin, body: ok });
  assert.equal(appr.status, 200, appr.text);
  assert.equal(appr.body.login.role, 'assistant');
  assert.equal((await call('POST', `/api/admin/applications/${mine.application_id}/approve`, { token: admin, body: ok })).body.code, 'decided');
  assert.equal((await call('POST', '/api/join/status', { body: { ref: ap.body.ref, email: form.contact_email } })).body.status, 'approved');

  // The new front desk signs in, sees its own (empty) clinic and its medical director, and registers a patient.
  const amr = await login(form.contact_email, appr.body.login.password);
  const me = (await call('GET', '/api/auth/me', { token: amr })).body;
  assert.equal(me.clinic.name, 'Canal Specialist Hospital');
  assert.deepEqual(me.clinic.doctors.map((d) => d.name), ['Dr. Laila Mansour']);
  assert.equal((await call('GET', '/api/clinic/patients?q=Fatma', { token: amr })).body.length, 0, 'a new clinic sees no other clinic\'s patients');

  // The applicant (front desk here, not a doctor) is the clinic's administrator and adds the doctor
  // login. The platform admin cannot create clinic logins at all: a password it saw would be a way in.
  assert.equal(me.clinic_admin, true);
  assert.equal((await call('POST', `/api/admin/clinics/${appr.body.clinic_id}/staff`, { token: admin, body: { role: 'doctor', name: 'X', email: 'x@canal-hospital.example' } })).status, 404);
  assert.equal((await call('POST', '/api/clinic/staff', { token: amr, body: { role: 'doctor', name: 'Dr. Tarek Zaki', email: 'dr.tarek@canal-hospital.example' } })).body.code, 'missing_syndicate');
  const st = await call('POST', '/api/clinic/staff', { token: amr, body: { role: 'doctor', name: 'Dr. Tarek Zaki', email: 'dr.tarek@canal-hospital.example', syndicate_no: 'DEMO-SYN-88001' } });
  assert.equal(st.status, 201, st.text);
  const tarek = await login('dr.tarek@canal-hospital.example', st.body.login.password);
  assert.equal((await call('GET', '/api/auth/me', { token: tarek })).body.clinic.clinic_id, appr.body.clinic_id);
  const clinics = (await call('GET', '/api/admin/clinics', { token: admin })).body;
  assert.equal(clinics.find((c) => c.clinic_id === appr.body.clinic_id).staff.length, 2);

  // Rejecting needs a reason, and the applicant sees it.
  const ap2 = await call('POST', '/api/join', { body: { ...form, contact_email: 'x@other-hospital.example' } });
  const id2 = (await call('GET', '/api/admin/applications', { token: admin })).body.find((a) => a.ref === ap2.body.ref).application_id;
  assert.equal((await call('POST', `/api/admin/applications/${id2}/reject`, { token: admin, body: { note: '' } })).body.code, 'missing_note');
  assert.equal((await call('POST', `/api/admin/applications/${id2}/reject`, { token: admin, body: { note: 'Licence number not found.' } })).status, 200);
  assert.equal((await call('POST', '/api/join/status', { body: { ref: ap2.body.ref, email: 'x@other-hospital.example' } })).body.decision_note, 'Licence number not found.');
});

// ============================================================ version 4: orders, results, images, scope, resets (brief §8)
const AHMED = 'ahmed.samir@patient.example';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.from('demo-image-bytes-for-tests')]);
async function upload(path, token, bytes, type = 'image/png') {
  const res = await fetch(base + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': type }, body: bytes });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, body: json, text };
}
async function getBytes(path, token) {
  const res = await fetch(base + path, { headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
}
const uidOf = async (email) => (await db.get('SELECT user_id FROM user_account WHERE email = @e', { e: email })).user_id;
async function regrantShams(ahmed, samar) {
  await db.run('DELETE FROM code_attempt'); // an earlier test deliberately locked Shams out of entering codes
  const code = (await call('POST', '/api/me/codes', { token: ahmed })).body.code;
  const r = await call('POST', '/api/clinic/access-requests', { token: samar, body: { code } });
  assert.equal(r.status, 201, r.text);
  assert.equal((await call('POST', `/api/me/requests/${r.body.request_id}`, { token: ahmed, body: { approve: true, categories: ['visits', 'prescriptions', 'orders', 'results', 'profile'] } })).body.result, 'approved');
}
let ORDER, MEDIA, NOTE_VISIT;

test('§8.1–8.3: a shared clinic sees orders, results and images but not the clinical note; revoking removes the bytes too', async () => {
  const mona = await login(MONA), hesham = await login(HESHAM), samar = await login(SAMAR), ahmed = await login(AHMED);
  const v = await call('POST', '/api/clinic/patients/1/visits', { token: mona, body: {
    complaint: 'Tired', diagnosis: 'SENTINEL-DX anaemia query', private_note: SENTINEL, shareable_summary: 'Blood test ordered.',
    orders: [{ type_code: 'lab', name: 'HbA1c' }, { type_code: 'imaging', name: 'Abdominal ultrasound' }], finalise: true } });
  assert.equal(v.status, 400, 'imaging needs a body part');
  const ok = await call('POST', '/api/clinic/patients/1/visits', { token: mona, body: {
    complaint: 'Tired', diagnosis: 'SENTINEL-DX anaemia query', private_note: SENTINEL, shareable_summary: 'Blood test ordered.',
    orders: [{ type_code: 'lab', name: 'HbA1c' }], vitals: { bp_systolic: 150, bp_diastolic: 95 }, finalise: true } });
  assert.equal(ok.status, 201, ok.text);
  NOTE_VISIT = ok.body.visit_id;
  const visit = (await call('GET', `/api/clinic/visits/${NOTE_VISIT}`, { token: mona })).body;
  ORDER = visit.orders[0].order_id;
  assert.equal((await call('PUT', `/api/orders/${ORDER}/result`, { token: mona, body: { value: 'HbA1c 6.1 %', abnormal: true } })).status, 200);
  assert.equal((await upload(`/api/orders/${ORDER}/media`, mona, Buffer.from('<svg>not an image</svg>'), 'image/png')).status, 415, 'magic bytes, not Content-Type');
  const up = await upload(`/api/orders/${ORDER}/media`, mona, PNG);
  assert.equal(up.status, 201, up.text);
  MEDIA = up.body.attachment_id;

  // 8.1 + 8.2: Shams (shared) sees the order, result and image, never the diagnosis or private note.
  const shared = await call('GET', '/api/clinic/patients/1', { token: hesham });
  assert.equal(shared.status, 200, shared.text);
  const sv = shared.body.visits.find((x) => x.visit_id === NOTE_VISIT);
  assert.ok(sv, 'the shared visit is listed');
  assert.equal(sv.orders[0].name, 'HbA1c');
  assert.equal(sv.orders[0].result_value, 'HbA1c 6.1 %');
  assert.equal(sv.orders[0].media.length, 1);
  assert.equal(sv.diagnosis, null);
  assert.ok(!shared.text.includes(SENTINEL) && !shared.text.includes('SENTINEL-DX'), 'clinical note never reaches the shared clinic');
  const rec = await call('GET', '/api/clinic/patients/1/record?types=lab', { token: hesham });
  assert.ok(rec.body.groups.every((g) => g.type_code === 'lab'), 'filter by type');
  assert.ok(rec.body.groups[0].orders.some((o) => o.order_id === ORDER && o.shared), 'Nile’s lab order appears for Shams');
  const img = await getBytes(`/api/media/${MEDIA}`, hesham);
  assert.equal(img.status, 200);
  assert.ok(img.bytes.equals(PNG));
  assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
  assert.match(img.headers.get('cache-control'), /private.*no-store|no-store.*private/);
  assert.equal((await getBytes(`/api/media/${MEDIA}`, '')).status, 401, 'no token, no image');

  // 8.3: Ahmed revokes Shams: orders, results, image bytes and the profile disappear for Shams.
  assert.equal((await call('POST', '/api/me/access/2/revoke', { token: ahmed })).body.revoked, 1);
  assert.equal((await getBytes(`/api/media/${MEDIA}`, hesham)).status, 404);
  const after = await call('GET', '/api/clinic/patients/1/record', { token: hesham });
  assert.ok(after.body.groups.every((g) => g.orders.every((o) => o.clinic_id === 2)), 'only Shams’ own orders remain');
  await db.as(await uidOf(HESHAM), async (t) => {
    assert.equal((await t.all('SELECT * FROM patient_profile WHERE patient_id = 1')).length, 0, 'a revoked clinic no longer sees allergies and medicines');
    assert.equal((await t.all('SELECT * FROM order_attachment WHERE order_id = @o', { o: ORDER })).length, 0);
  });
  await regrantShams(ahmed, samar);
  assert.equal((await getBytes(`/api/media/${MEDIA}`, hesham)).status, 200, 'a new code brings everything back');
});

test('§8.4: the front desk gets 403 or nothing from every order, result and media route', async () => {
  const nadia = await login(NADIA), samar = await login(SAMAR);
  for (const tk of [nadia, samar]) {
    assert.equal((await call('GET', '/api/clinic/patients/1/record', { token: tk })).status, 403);
    assert.equal((await call('POST', `/api/visits/${NOTE_VISIT}/orders`, { token: tk, body: { type_code: 'lab', name: 'X' } })).status, 403);
    assert.equal((await call('PATCH', `/api/orders/${ORDER}`, { token: tk, body: { name: 'X' } })).status, 403);
    assert.equal((await call('DELETE', `/api/orders/${ORDER}`, { token: tk })).status, 403);
    assert.equal((await call('PUT', `/api/orders/${ORDER}/result`, { token: tk, body: { value: 'x' } })).status, 403);
    assert.equal((await getBytes(`/api/media/${MEDIA}`, tk)).status, 404);
    const p = await call('GET', '/api/clinic/patients/1', { token: tk });
    assert.ok((p.body.visits || []).every((v) => !v.orders || v.orders.length === 0), 'no orders in the visit list');
    assert.ok(!p.text.includes('HbA1c 6.1'));
  }
  for (const email of [NADIA, SAMAR]) {
    await db.as(await uidOf(email), async (t) => {
      for (const tbl of ['clinic_order', 'order_result', 'order_attachment', 'visit_vitals', 'referral']) {
        assert.equal((await t.all(`SELECT * FROM ${tbl}`)).length, 0, `${email} reads no ${tbl}`);
      }
    });
  }
  // US-7.5: Nile's desk attaches a paper result to a Nile order without reading the visit.
  const desk = await call('GET', '/api/clinic/desk/orders', { token: nadia });
  assert.ok(desk.body.some((o) => o.order_id === ORDER));
  assert.ok(!JSON.stringify(desk.body).includes('SENTINEL'));
  assert.equal((await upload(`/api/orders/${ORDER}/media`, nadia, PNG)).status, 201);
  assert.equal((await upload(`/api/orders/${ORDER}/media`, samar, PNG)).status, 404, 'not another clinic’s order');
});

test('§8.5: attachment source cannot be forged in either direction; the patient can add and remove their own', async () => {
  const mona = await uidOf(MONA), ahmedId = await uidOf(AHMED);
  const ins = (src, by) => (t) => t.run(`INSERT INTO order_attachment (order_id, content_type, bytes, byte_size, source, uploaded_by)
                                        VALUES (@o, 'image/png', @b, @n, @s, @u)`, { o: ORDER, b: PNG, n: PNG.length, s: src, u: by });
  await assert.rejects(db.as(mona, ins('patient', mona)), 'a doctor cannot label an upload as the patient’s');
  await assert.rejects(db.as(ahmedId, ins('clinic', ahmedId)), 'a patient cannot label an upload as the clinic’s');
  const ahmed = await login(AHMED);
  const up = await upload(`/api/orders/${ORDER}/media`, ahmed, PNG);
  assert.equal(up.status, 201, up.text);
  assert.equal((await db.get('SELECT source FROM order_attachment WHERE attachment_id = @a', { a: up.body.attachment_id })).source, 'patient');
  assert.equal((await call('DELETE', `/api/media/${up.body.attachment_id}`, { token: ahmed })).status, 200);
  assert.equal((await call('DELETE', `/api/media/${MEDIA}`, { token: await login(FATMA) })).status, 404, 'not someone else’s');
});

test('§8.6: scope "visits" only hides prescriptions, orders, results and profile; all five is scope_mode "all"', async () => {
  const ahmed = await login(AHMED), hesham = await login(HESHAM);
  const shams = (await call('GET', '/api/me/access', { token: ahmed })).body.clinics.find((c) => c.clinic_id === 2);
  assert.equal(shams.scope_mode, 'all');
  const none = await call('PUT', `/api/me/grants/${shams.grant_id}/scope`, { token: ahmed, body: { categories: [] } });
  assert.equal(none.status, 400);
  assert.equal(none.body.code, 'no_categories');
  assert.match(none.body.error, /revoke/i, 'the refusal points at revoke');
  assert.equal((await call('PUT', `/api/me/grants/${shams.grant_id}/scope`, { token: ahmed, body: { categories: ['orders'] } })).status, 200, 'summaries are optional now');
  assert.equal((await call('PUT', `/api/me/grants/${shams.grant_id}/scope`, { token: ahmed, body: { categories: ['visits'] } })).status, 200);
  const p = await call('GET', '/api/clinic/patients/1', { token: hesham });
  const nile = p.body.visits.filter((v) => v.clinic_id === 1);
  assert.ok(nile.length > 0, 'visit summaries still shared');
  assert.ok(nile.every((v) => v.prescriptions.length === 0 && v.orders.length === 0), 'no prescriptions or orders');
  assert.equal((await getBytes(`/api/media/${MEDIA}`, hesham)).status, 404);
  await db.as(await uidOf(HESHAM), async (t) => assert.equal((await t.all('SELECT * FROM patient_profile WHERE patient_id = 1')).length, 0));
  const all = await call('PUT', `/api/me/grants/${shams.grant_id}/scope`, { token: ahmed, body: { categories: ['visits', 'prescriptions', 'orders', 'results', 'profile'] } });
  assert.equal(all.body.full, true);
  assert.equal(all.body.scope_mode, 'all');
  assert.equal((await db.get('SELECT count(*)::int AS n FROM grant_scope WHERE grant_id = @g', { g: shams.grant_id })).n, 0);
  assert.equal((await db.get('SELECT scope_mode FROM access_grant WHERE grant_id = @g', { g: shams.grant_id })).scope_mode, 'all');
  assert.equal((await getBytes(`/api/media/${MEDIA}`, hesham)).status, 200);
});

test('§8.7: a reset link works once, expires, and signs out every session; staff and admin accounts behave', async () => {
  const old = await login(AHMED);
  const f = await call('POST', '/api/auth/forgot', { body: { email: AHMED } });
  assert.equal(f.status, 200);
  const token = f.body.demo_link.split('#token=')[1];
  assert.ok(token.length > 30);
  assert.equal((await call('POST', '/api/auth/reset', { body: { token, password: 'short' } })).body.code, 'weak_password');
  assert.equal((await call('POST', '/api/auth/reset', { body: { token, password: 'Fresh#Pass2026' } })).status, 200);
  assert.equal((await call('POST', '/api/auth/reset', { body: { token, password: 'Again#Pass2026' } })).body.code, 'bad_token', 'single use');
  assert.equal((await call('GET', '/api/auth/me', { token: old })).status, 401, 'old sessions end');
  assert.equal((await call('POST', '/api/auth/login', { body: { email: AHMED, password: 'Fresh#Pass2026' } })).status, 200);
  const f2 = await call('POST', '/api/auth/forgot', { body: { email: AHMED } });
  const t2 = f2.body.demo_link.split('#token=')[1];
  await db.run(`UPDATE password_reset SET expires_at = now() - interval '1 minute' WHERE used_at IS NULL`);
  assert.equal((await call('POST', '/api/auth/reset', { body: { token: t2, password: 'Expired#2026x' } })).body.code, 'bad_token', 'expired');
  const f3 = await call('POST', '/api/auth/forgot', { body: { email: AHMED } });
  assert.equal((await call('POST', '/api/auth/reset', { body: { token: f3.body.demo_link.split('#token=')[1], password: PASSWORD } })).status, 200);
  const none = await call('POST', '/api/auth/forgot', { body: { email: 'nobody@nowhere.example' } });
  assert.equal(none.status, 200);
  assert.equal(none.body.demo_link, undefined, 'the same answer for unknown emails');
  assert.equal((await call('POST', '/api/auth/forgot', { body: { email: 'examiner@maak.example' } })).body.demo_link, undefined, 'no self-service reset for examiner/admin');
  await assert.rejects(db.as(await uidOf(AHMED), (t) => t.all('SELECT * FROM password_reset')), 'no one reads reset tokens through the app role');
});

test('fees, receipts, drug warnings, notifications, staff, rescheduling and the audit trail', async () => {
  const mona = await login(MONA), nadia = await login(NADIA), ahmed = await login(AHMED), hesham = await login(HESHAM);
  // A charge was created when the visit was finalised; the desk marks it paid and issues one receipt.
  const ch = (await call('GET', '/api/clinic/charges', { token: nadia })).body.find((c) => c.visit_id === NOTE_VISIT);
  assert.ok(ch, 'charge created at finalise');
  assert.equal((await call('POST', `/api/visits/${NOTE_VISIT}/receipt`, { token: nadia })).body.code, 'unpaid');
  assert.equal((await call('PUT', `/api/visits/${NOTE_VISIT}/charge`, { token: nadia, body: { paid: true } })).body.paid, true);
  const r1 = await call('POST', `/api/visits/${NOTE_VISIT}/receipt`, { token: nadia });
  assert.match(r1.body.number, /^R1-\d{4}-\d{4}$/);
  assert.equal((await call('POST', `/api/visits/${NOTE_VISIT}/receipt`, { token: nadia })).body.number, r1.body.number, 'one receipt per visit');
  assert.equal((await call('GET', `/api/receipts/${r1.body.receipt_id}`, { token: ahmed })).status, 200, 'the patient sees their receipt');
  assert.equal((await call('GET', `/api/receipts/${r1.body.receipt_id}`, { token: hesham })).status, 404, 'another clinic never sees fees');
  assert.ok((await call('GET', '/api/clinic/charges', { token: hesham })).body.every((c) => c.clinic_id === 2));
  assert.equal((await call('GET', '/api/clinic/reports/takings', { token: mona })).status, 200);
  assert.equal((await call('GET', '/api/clinic/reports/takings', { token: nadia })).status, 403);
  assert.ok((await call('GET', '/api/clinic/dashboard', { token: mona })).body.appointments);

  // US-3.5: an allergy match blocks until the doctor gives a reason.
  const reg = await call('POST', '/api/clinic/patients', { token: nadia, body: { name: 'Drug Check', phone: '0100 000 9999', profile: { allergies: 'Penicillin' } } });
  const pid = reg.body.patient.patient_id;
  const rx = [{ drug: 'Penicillin V 500 mg', dose: '1 tab', frequency: 'qid' }];
  const warn = await call('POST', `/api/clinic/patients/${pid}/visits`, { token: mona, body: { diagnosis: 'Tonsillitis', prescriptions: rx } });
  assert.equal(warn.status, 409);
  assert.equal(warn.body.code, 'drug_warning');
  assert.equal(warn.body.warnings[0].kind, 'allergy');
  rx[0].safety_override = 'Allergy history disputed; tested negative';
  assert.equal((await call('POST', `/api/clinic/patients/${pid}/visits`, { token: mona, body: { diagnosis: 'Tonsillitis', prescriptions: rx } })).status, 201);

  // US-4.4: a result filed on a final visit notifies the patient.
  const before = (await call('GET', '/api/me/notifications', { token: ahmed })).body.unread;
  await call('PUT', `/api/orders/${ORDER}/result`, { token: mona, body: { value: 'HbA1c 6.0 %' } });
  const n = (await call('GET', '/api/me/notifications', { token: ahmed })).body;
  assert.equal(n.unread, before + 1);
  await call('POST', '/api/me/notifications/read-all', { token: ahmed });
  assert.equal((await call('GET', '/api/me/notifications', { token: ahmed })).body.unread, 0);

  // US-7.4: the owner adds staff; the front desk cannot.
  assert.equal((await call('POST', '/api/clinic/staff', { token: nadia, body: { role: 'assistant', name: 'X Y', email: 'x@nile.example' } })).status, 403);
  const add = await call('POST', '/api/clinic/staff', { token: mona, body: { role: 'assistant', name: 'New Desk', email: 'new.desk@nile-clinic.example' } });
  assert.equal(add.status, 201, add.text);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'new.desk@nile-clinic.example', password: add.body.login.password } })).status, 200);
  assert.equal((await call('POST', '/api/clinic/staff', { token: hesham, body: { role: 'doctor', name: 'No Syn', email: 'nosyn@shams.example' } })).body.code, 'missing_syndicate');

  // US-1.4: moving an appointment keeps its history. (Blocked time, US-1.5, was removed in round four.)
  const day = addDays(ymd(), 20); // beyond the seeded bookings
  assert.equal((await call('GET', '/api/clinic/blocks', { token: nadia })).status, 404);
  const appt = await call('POST', '/api/clinic/appointments', { token: nadia, body: { patient_id: 1, doctor_id: 1, starts_at: `${day} 13:00`, duration_min: 15 } });
  const aid = appt.body.appointment.appointment_id;
  await call('PATCH', `/api/clinic/appointments/${aid}`, { token: nadia, body: { starts_at: `${day} 14:00`, change_reason: 'Patient asked' } });
  const hist = (await call('GET', `/api/clinic/appointments/${aid}/changes`, { token: nadia })).body;
  assert.equal(hist[0].from_starts_at, `${day} 13:00`);
  assert.equal(hist[0].reason, 'Patient asked');

  // US-7.6: edits are audited, the trail is append-only and only the admin reads it.
  assert.ok((await db.get(`SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'order_result'`)).n >= 2);
  await assert.rejects(db.run('DELETE FROM audit_event'), 'append-only');
  assert.equal((await call('GET', '/api/admin/audit', { token: mona })).status, 403);
  await assert.rejects(db.as(await uidOf(MONA), (t) => t.all('SELECT * FROM audit_event')));
});

test('clinic administrator: a flag beside the role that opens business screens only, never clinical ones', async () => {
  const mona = await login(MONA), karim = await login('dr.karim@nile-clinic.example'), nadia = await login(NADIA);
  // Mona (doctor) holds the flag; Karim (doctor, same clinic) and Nadia (front desk) do not.
  assert.equal((await call('GET', '/api/auth/me', { token: mona })).body.clinic_admin, true);
  assert.equal((await call('GET', '/api/auth/me', { token: karim })).body.clinic_admin, false);
  assert.equal((await call('GET', '/api/auth/me', { token: karim })).body.user.role, 'doctor');
  // Reports and takings, fees, staff and the clinic profile: the administrator only.
  for (const path of ['/api/clinic/reports/takings', '/api/clinic/reports/seen', '/api/clinic/reports/missed']) {
    assert.equal((await call('GET', path, { token: mona })).status, 200, path);
    assert.equal((await call('GET', path, { token: karim })).status, 403, path);
    assert.equal((await call('GET', path, { token: nadia })).status, 403, path);
  }
  assert.equal((await call('PUT', '/api/clinic/settings', { token: karim, body: { fee_first: 1, fee_follow_up: 1 } })).status, 403);
  assert.equal((await call('POST', '/api/clinic/staff', { token: karim, body: { role: 'assistant', name: 'Nope Nope', email: 'nope@nile.example' } })).status, 403);
  assert.equal((await call('GET', '/api/clinic/settings', { token: karim })).body.staff.length, 0);
  const prof = { name: 'Nile Family Clinic', name_ar: 'عيادة النيل للأسرة', area: 'Maadi, Cairo', address: '21 Road 233, Degla', phone: '02 2358 4410', specialty_id: null, opens_at: '09:00', closes_at: '21:00' };
  assert.equal((await call('PUT', '/api/clinic/profile', { token: karim, body: prof })).status, 403);
  assert.equal((await call('PUT', '/api/clinic/profile', { token: mona, body: { ...prof, opens_at: '22:00' } })).status, 400);
  assert.equal((await call('PUT', '/api/clinic/profile', { token: mona, body: { ...prof, opens_at: '08:30' } })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: nadia })).body.clinic.opens_at, '08:30');
  await call('PUT', '/api/clinic/profile', { token: mona, body: prof });
  // Deactivating a login ends its sessions and stops it signing in; reactivating restores it.
  const add = await call('POST', '/api/clinic/staff', { token: mona, body: { role: 'assistant', name: 'Temp Desk', email: 'temp.desk@nile-clinic.example' } });
  const temp = await login('temp.desk@nile-clinic.example', add.body.login.password);
  const tempId = await uidOf('temp.desk@nile-clinic.example');
  assert.equal((await call('POST', `/api/clinic/staff/${tempId}/active`, { token: karim, body: { active: false } })).status, 403);
  assert.equal((await call('POST', `/api/clinic/staff/${await uidOf(MONA)}/active`, { token: mona, body: { active: false } })).status, 403, 'not one\'s own login');
  assert.equal((await call('POST', `/api/clinic/staff/${tempId}/active`, { token: mona, body: { active: false } })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: temp })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'temp.desk@nile-clinic.example', password: add.body.login.password } })).status, 401);
  assert.equal((await call('POST', `/api/clinic/staff/${tempId}/active`, { token: mona, body: { active: true } })).status, 200);
  await login('temp.desk@nile-clinic.example', add.body.login.password);
  // Another clinic's administrator cannot touch Nile's staff.
  const hesham = await login(HESHAM);
  assert.equal((await call('POST', `/api/clinic/staff/${tempId}/active`, { token: hesham, body: { active: false } })).status, 404);
  // The flag never widens clinical access: Mona-as-admin reads exactly what Karim-as-doctor reads,
  // and the front desk with the flag would still be the front desk (maak_is_staff is unchanged).
  const asMona = await call('GET', '/api/clinic/patients/5', { token: mona }), asKarim = await call('GET', '/api/clinic/patients/5', { token: karim });
  assert.equal(asMona.status, asKarim.status);
  assert.equal(JSON.stringify(asMona.body.visits), JSON.stringify(asKarim.body.visits));
  await db.run(`UPDATE user_account SET is_clinic_admin = true WHERE email = @e`, { e: NADIA });
  const deskAdmin = await login(NADIA);
  const r = await call('GET', '/api/clinic/patients/2', { token: deskAdmin });
  assert.equal(r.body.visits, null, 'a front desk administrator still sees no consultations');
  assert.equal(r.body.profile.chronic_conditions, undefined);
  await db.run(`UPDATE user_account SET is_clinic_admin = false WHERE email = @e`, { e: NADIA });
});

test('national ID: optional, 14 digits when given, a search key, and never a way round the access rules', async () => {
  const nadia = await login('nadia@nile-clinic.example');
  const samar = await login('samar@shams-cardio.example');
  const bad = await call('POST', '/api/clinic/patients', { token: nadia, body: { name: 'Id Check', phone: '0100 000 7777', national_id: '123' } });
  assert.equal(bad.status, 400);
  const none = await call('POST', '/api/clinic/patients', { token: nadia, body: { name: 'No Id Patient', phone: '0100 000 7778' } });
  assert.equal(none.status, 201);
  assert.equal(none.body.patient.national_id, null);
  // Arabic-Indic digits and spaces are accepted and stored as plain digits.
  const ok = await call('POST', '/api/clinic/patients', { token: nadia, body: { name: 'Id Check', phone: '0100 000 7779', national_id: '٢٩٩ ٠١٠١ ٠١٠٣٣ ٢١' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.patient.national_id, '29901010103321');
  const found = await call('GET', '/api/clinic/patients?q=29901010103321', { token: nadia });
  assert.deepEqual(found.body.map((p) => p.patient_id), [ok.body.patient.patient_id]);
  // Another clinic, with no grant, finds nothing by the same number.
  const other = await call('GET', '/api/clinic/patients?q=29901010103321', { token: samar });
  assert.equal(other.status, 200);
  assert.equal(other.body.length, 0);
});

test('the front desk sees allergies and never conditions, medications or history, in any response or by SQL', async () => {
  const nadia = await login(NADIA), mona = await login(MONA);
  const CHRONIC = 'DESK-SENTINEL-chronic-31c', MEDS = 'DESK-SENTINEL-meds-31c', HIST = 'DESK-SENTINEL-history-31c';
  const reg = await call('POST', '/api/clinic/patients', { token: mona, body: { name: 'Profile Split', phone: '0100 000 6161',
    profile: { allergy_status: 'recorded', allergies: 'Penicillin — rash', chronic_conditions: CHRONIC, current_medications: MEDS, medical_history: HIST } } });
  assert.equal(reg.status, 201);
  const pid = reg.body.patient.patient_id;
  await call('POST', '/api/clinic/appointments', { token: nadia, body: { patient_id: pid, doctor_id: 1, walk_in: true, reason: 'Check' } });
  // Every screen the desk can open about this patient.
  const paths = [`/api/clinic/patients/${pid}`, `/api/clinic/patients?q=Profile`, `/api/clinic/appointments?date=${ymd()}`, '/api/clinic/queue',
    '/api/clinic/dashboard', '/api/clinic/followups', '/api/clinic/desk/orders', `/api/clinic/patients/${pid}/record`];
  for (const p of paths) {
    const r = await call('GET', p, { token: nadia });
    for (const s of [CHRONIC, MEDS, HIST]) assert.ok(!r.text.includes(s), `${p} leaked ${s} to the front desk`);
  }
  const rec = await call('GET', `/api/clinic/patients/${pid}`, { token: nadia });
  assert.equal(rec.body.profile.allergy_status, 'recorded');
  assert.equal(rec.body.profile.allergies, 'Penicillin — rash');
  assert.equal(rec.body.profile.chronic_conditions, undefined);
  // The doctor still sees everything.
  const doc = await call('GET', `/api/clinic/patients/${pid}`, { token: mona });
  assert.equal(doc.body.profile.chronic_conditions, CHRONIC);
  // Hand-written SQL as the desk: no row from the table at all.
  const nadiaUid = await uidOf(NADIA);
  const rows = await db.as(nadiaUid, (t) => t.all('SELECT * FROM patient_profile WHERE patient_id = @p', { p: pid }));
  assert.equal(rows.length, 0);
  // The desk can record allergies; anything else it sends is ignored, and it cannot wipe the doctor's fields.
  const put = await call('PUT', `/api/clinic/patients/${pid}/profile`, { token: nadia, body: { allergy_status: 'recorded', allergies: 'Penicillin; latex', chronic_conditions: 'overwritten' } });
  assert.equal(put.status, 200);
  const after = await call('GET', `/api/clinic/patients/${pid}`, { token: mona });
  assert.equal(after.body.profile.allergies, 'Penicillin; latex');
  assert.equal(after.body.profile.chronic_conditions, CHRONIC);
  // And it cannot write the table directly.
  await assert.rejects(db.as(nadiaUid, (t) => t.run(`UPDATE patient_profile SET medical_history = 'x' WHERE patient_id = @p RETURNING 1`, { p: pid })
    .then(async () => { const n = await t.get('SELECT count(*)::int AS n FROM patient_profile WHERE medical_history = @h', { h: 'x' }); if (n.n) throw new Error('desk wrote'); throw new Error('no-op'); })), /no-op|permission|policy/);
});

test('revoking the HOME clinic: its doctors lose allergies, conditions, medicines and history, and keep only their own visits', async () => {
  const ahmed = await login(AHMED), mona = await login(MONA), nadia = await login(NADIA);
  const P = { allergy_status: 'recorded', allergies: 'HOME-SENTINEL-allergy-8d2', chronic_conditions: 'HOME-SENTINEL-chronic-8d2',
    current_medications: 'HOME-SENTINEL-meds-8d2', medical_history: 'HOME-SENTINEL-history-8d2' };
  const before = await db.get('SELECT * FROM patient_profile WHERE patient_id = 1');
  // Nile is Ahmed's home clinic: before the revoke its doctor reads the profile, without any grant.
  assert.equal((await call('PUT', '/api/clinic/patients/1/profile', { token: mona, body: P })).status, 200);
  assert.equal((await call('GET', '/api/clinic/patients/1', { token: mona })).body.profile.chronic_conditions, P.chronic_conditions);
  // Nile never saw Shams' visit and still does not (the home clinic holds no grant).
  const shamsVisit = 'Holter: occasional ventricular ectopics';
  const ownVisit = 'Palpitations for 1 month. ECG in clinic';
  assert.ok(!(await call('GET', '/api/clinic/patients/1', { token: mona })).text.includes(shamsVisit));

  // Ahmed revokes his home clinic.
  const share = (await call('GET', '/api/me/access', { token: ahmed })).body;
  assert.equal(share.home.clinic_id, 1);
  assert.equal(share.home.revoked_at, null);
  assert.equal((await call('POST', '/api/me/access/1/revoke', { token: ahmed })).body.revoked, 1);
  assert.ok((await call('GET', '/api/me/access', { token: ahmed })).body.home.revoked_at);

  // Every screen the home clinic's doctor and desk can open: no allergy, condition, medicine or history.
  const paths = ['/api/clinic/patients/1', '/api/clinic/patients/1/record', '/api/clinic/patients?q=Ahmed', `/api/clinic/appointments?date=${ymd()}`,
    `/api/clinic/appointments?date=${addDays(ymd(), 3)}`, '/api/clinic/queue', '/api/clinic/dashboard', '/api/clinic/followups', '/api/clinic/orders', '/api/clinic/desk/orders'];
  for (const [who, tok] of [['doctor', mona], ['front desk', nadia]]) {
    for (const p of paths) {
      const r = await call('GET', p, { token: tok });
      for (const v of Object.values(P).filter((x) => x.startsWith('HOME-'))) assert.ok(!r.text.includes(v), `${who} ${p} still shows ${v} after the revoke`);
      assert.ok(!r.text.includes(shamsVisit), `${who} ${p} shows another clinic's visit`);
    }
  }
  const rec = await call('GET', '/api/clinic/patients/1', { token: mona });
  assert.equal(rec.status, 200);
  assert.equal(rec.body.profile, null);
  assert.ok(rec.text.includes(ownVisit), 'the home clinic keeps the visits it wrote');
  // By SQL, as the doctor and as the desk: nothing from the table, nothing from the allergy function.
  for (const email of [MONA, NADIA]) {
    const u = await uidOf(email);
    assert.equal((await db.as(u, (t) => t.all('SELECT * FROM patient_profile WHERE patient_id = 1'))).length, 0);
    assert.equal((await db.as(u, (t) => t.all('SELECT * FROM maak_profile_allergies(1)'))).length, 0);
  }
  // And it cannot write the profile back in.
  assert.equal((await call('PUT', '/api/clinic/patients/1/profile', { token: mona, body: P })).status, 403);
  assert.equal((await call('PUT', '/api/clinic/patients/1/profile', { token: nadia, body: { allergy_status: 'none' } })).status, 403);
  // Another clinic's revoke was unaffected: the patient still sees everything.
  assert.ok((await call('GET', '/api/me/record', { token: ahmed })).text.includes(P.chronic_conditions));

  // Sharing again is the ordinary code → request → approval, after which the profile is back.
  await db.run('DELETE FROM code_attempt');
  const code = (await call('POST', '/api/me/codes', { token: ahmed })).body.code;
  const req = await call('POST', '/api/clinic/access-requests', { token: nadia, body: { code } });
  assert.equal(req.status, 201, req.text);
  await call('POST', `/api/me/requests/${req.body.request_id}`, { token: ahmed, body: { approve: true, categories: ['visits', 'prescriptions', 'orders', 'results', 'profile'] } });
  assert.equal((await call('GET', '/api/clinic/patients/1', { token: mona })).body.profile.chronic_conditions, P.chronic_conditions);

  // Put the seed back for the tests after this one.
  await db.run('UPDATE access_grant SET revoked_at = now() WHERE patient_id = 1 AND clinic_id = 1 AND revoked_at IS NULL');
  await db.run('UPDATE patient SET home_access_revoked_at = NULL WHERE patient_id = 1');
  await db.run(`UPDATE patient_profile SET allergy_status = @s, allergies = @a, chronic_conditions = @c, current_medications = @m, medical_history = @h WHERE patient_id = 1`,
    { s: before.allergy_status, a: before.allergies, c: before.chronic_conditions, m: before.current_medications, h: before.medical_history });
});

test('allergy status: "none" and "unknown" are different, and "recorded" needs the allergy named', async () => {
  const mona = await login(MONA);
  const bad = await call('POST', '/api/clinic/patients', { token: mona, body: { name: 'Allergy Check', phone: '0100 000 6262', profile: { allergy_status: 'recorded' } } });
  assert.equal(bad.status, 400);
  const none = await call('POST', '/api/clinic/patients', { token: mona, body: { name: 'Allergy None', phone: '0100 000 6263', profile: { allergy_status: 'none', allergies: 'ignored' } } });
  const r1 = await call('GET', `/api/clinic/patients/${none.body.patient.patient_id}`, { token: mona });
  assert.equal(r1.body.profile.allergy_status, 'none');
  assert.equal(r1.body.profile.allergies, null);
  const unk = await call('POST', '/api/clinic/patients', { token: mona, body: { name: 'Allergy Unknown', phone: '0100 000 6264' } });
  const r2 = await call('GET', `/api/clinic/patients/${unk.body.patient.patient_id}`, { token: mona });
  assert.ok(!r2.body.profile || r2.body.profile.allergy_status === 'unknown');
  const seeded = await call('GET', '/api/clinic/patients/1', { token: mona });
  assert.equal(seeded.body.profile.allergy_status, 'none');
});

// ===================================================================== round three
test('R3 §3: structured allergies follow the allergy rule; conditions and medicines are doctor and patient only, also by SQL', async () => {
  const nadia = await login(NADIA), mona = await login(MONA);
  const desk = (await call('GET', '/api/clinic/patients/2', { token: nadia })).body.profile;
  assert.ok(desk.coded.allergies.some((a) => a.label === 'Penicillins'), 'the desk sees Fatma\'s coded allergy');
  assert.equal(desk.coded.conditions, null);
  assert.equal(desk.coded.medications, null);
  const doc = (await call('GET', '/api/clinic/patients/2', { token: mona })).body.profile;
  assert.ok(doc.coded.conditions.length && doc.coded.medications.length);
  const nadiaUid = await uidOf(NADIA);
  await db.as(nadiaUid, async (t) => {
    assert.ok((await t.all('SELECT * FROM patient_allergy WHERE patient_id = 2')).length >= 1);
    assert.equal((await t.all('SELECT * FROM patient_condition')).length, 0, 'the desk reads no condition rows');
    assert.equal((await t.all('SELECT * FROM patient_medication')).length, 0, 'the desk reads no medication rows');
  });
  // Shams has no grant for Fatma: nothing at all.
  await db.as(await uidOf(HESHAM), async (t) => {
    for (const tbl of ['patient_allergy', 'patient_condition', 'patient_medication']) assert.equal((await t.all(`SELECT * FROM ${tbl} WHERE patient_id = 2`)).length, 0, tbl);
  });
  // The desk may add an allergy but not a condition.
  assert.equal((await call('POST', '/api/clinic/patients/3/conditions', { token: nadia, body: { free_text: 'x' } })).status, 403);
  // The patient sees their own.
  const me = (await call('GET', '/api/me/record', { token: await login(FATMA) })).body.profile;
  assert.ok(me.coded.medications.length >= 1);
  // Old typed text is kept, not converted.
  assert.equal(doc.allergies, 'Sulfonamides — rash');
});

test('R3 §3.4: Augmentin is caught by class for a penicillin allergy (a combination product); the override is recorded', async () => {
  const mona = await login(MONA);
  const aug = (await call('GET', '/api/ref/drugs?q=augmentin', { token: mona })).body.find((d) => /CLAVULAN/i.test(d.ingredients || ''));
  assert.ok(aug, 'Augmentin is in the register');
  for (const pid of [2, 20]) {   // Fatma (moderate) and the background patient with a severe allergy
    const chk = (await call('GET', `/api/clinic/patients/${pid}/drug-check?drug_id=${aug.drug_id}`, { token: mona })).body;
    assert.ok(Array.isArray(chk), JSON.stringify(chk));
    const w = chk.find((x) => x.kind === 'allergy' && x.coded);
    assert.ok(w, `patient ${pid}: warned`);
    assert.equal(w.why, 'class');
    if (pid === 20) assert.equal(w.severity, 'severe');
  }
  const panadol = (await call('GET', '/api/ref/drugs?q=panadol', { token: mona })).body[0];
  assert.equal((await call('GET', `/api/clinic/patients/2/drug-check?drug_id=${panadol.drug_id}`, { token: mona })).body.filter((w) => w.kind === 'allergy' && w.coded).length, 0);
  const rx = [{ drug: aug.trade_name, drug_id: aug.drug_id, dose: '1 g', frequency: 'Twice daily', duration: '7 days' }];
  const blocked = await call('POST', '/api/clinic/patients/20/visits', { token: mona, body: { diagnosis: 'Sinusitis', prescriptions: rx } });
  assert.equal(blocked.status, 409);
  rx[0].safety_override = 'Test only: discussed with patient';
  const ok = await call('POST', '/api/clinic/patients/20/visits', { token: mona, body: { diagnosis: 'Sinusitis', prescriptions: rx } });
  assert.equal(ok.status, 201, ok.text);
  const row = await db.get('SELECT p.safety_override, p.drug_id FROM prescription p JOIN visit v USING (visit_id) WHERE v.patient_id = 20 AND p.drug_id = @d', { d: aug.drug_id });
  assert.equal(row.safety_override, 'Test only: discussed with patient');
});

test('R3 §5: specialty decides what is shown first, never what may be ordered; each doctor gets their own template', async () => {
  const tamer = await login('dr.tamer@nile-clinic.example'), hesham = await login(HESHAM), mona = await login(MONA);
  const derm = (await call('GET', '/api/ref/orders/suggested', { token: tamer })).body;
  assert.equal(derm.specialty.code, 'dermatology');
  assert.ok(derm.mine.some((c) => c.name === 'Patch test') && !derm.mine.some((c) => c.name === 'Echocardiogram'));
  assert.ok(derm.general.some((c) => c.name === 'Complete blood count (CBC)'));
  const card = (await call('GET', '/api/ref/orders/suggested', { token: hesham })).body;
  assert.ok(card.mine.some((c) => c.name === 'Echocardiogram') && card.mine.some((c) => /Holter/.test(c.name)));
  // Search covers the whole catalogue for everyone.
  assert.ok((await call('GET', '/api/ref/orders?q=echo', { token: tamer })).body.some((c) => c.name === 'Echocardiogram'));
  assert.ok((await call('GET', '/api/ref/orders?q=%D8%B1%D9%86%D9%8A%D9%86', { token: tamer })).body.length >= 2, 'Arabic search');
  // Templates.
  assert.equal((await call('GET', '/api/templates', { token: tamer })).body.name, 'Dermatology consultation');
  assert.equal((await call('GET', '/api/templates', { token: hesham })).body.name, 'Cardiology consultation');
  assert.equal((await call('GET', '/api/templates', { token: mona })).body.name, 'General consultation');
  // The front desk does not get the catalogue (an order is a doctor's act).
  assert.equal((await call('GET', '/api/ref/orders/suggested', { token: await login(NADIA) })).status, 403);
  await db.as(await uidOf(NADIA), async (t) => assert.ok((await t.all('SELECT * FROM order_catalogue')).length > 40, 'reference data is readable'));
});

test('R3 §4: the demo clinic has the cases the brief asks for', async () => {
  const n = async (sql) => (await db.get(sql)).n;
  assert.ok(await n('SELECT count(*)::int AS n FROM patient WHERE home_clinic_id = 1') >= 65);
  assert.equal(await n('SELECT count(*)::int AS n FROM doctor WHERE clinic_id = 1'), 7, 'five doctors, and from December a dentist and a neurologist');
  assert.ok(await n("SELECT count(*)::int AS n FROM user_account WHERE clinic_id = 1 AND role = 'assistant'") >= 2);
  assert.equal(await n("SELECT count(*)::int AS n FROM patient WHERE name = 'Mohamed Ali'"), 2);
  assert.ok(await n('SELECT count(*)::int AS n FROM (SELECT phone FROM patient GROUP BY phone HAVING count(*) > 1) x') >= 1);
  assert.ok(await n(`SELECT count(*)::int AS n FROM visit WHERE visit_date < '${addDays(ymd(), -50)}'`) > 20, 'eight weeks of visits');
  assert.ok(await n(`SELECT count(*)::int AS n FROM appointment WHERE status = 'no_show' AND starts_at >= '${addDays(ymd(), -6)}'`) >= 2);
  assert.ok(await n(`SELECT count(*)::int AS n FROM appointment WHERE is_walk_in AND starts_at LIKE '${ymd()}%'`) >= 2);
  assert.ok(await n("SELECT count(*)::int AS n FROM access_grant WHERE revoked_at IS NOT NULL") >= 1);
  assert.ok(await n(`SELECT count(*)::int AS n FROM follow_up WHERE due_date = '${ymd()}'`) >= 1);
  assert.ok(await n(`SELECT count(*)::int AS n FROM follow_up WHERE due_date < '${ymd()}' AND status IN ('open', 'no_answer')`) >= 1);
  assert.ok(await n("SELECT count(*)::int AS n FROM follow_up WHERE status = 'rebooked'") >= 1);
  assert.ok(await n('SELECT count(*)::int AS n FROM visit_charge WHERE NOT paid') >= 5);
});

// ================================================================ December 2026: preferences, specialty, location, season data
test('Dec 1: a doctor keeps their own preferences; colleagues read only the usual length; nobody writes another doctor’s', async () => {
  const mona = await login(MONA), karim = await login('dr.karim@nile-clinic.example'), nadia = await login(NADIA);
  const save = await call('PUT', '/api/clinic/me/preferences', { token: mona, body: { default_duration: 20, follow_up_days: 10, complaints: ['Fever', 'Fever', ' Cough '],
    diagnoses: ['URTI'], advice: ['Fluids'], medicines: [{ drug: 'Paracetamol', dose: '500 mg', frequency: 'Every 6 hours' }, { dose: 'no drug: dropped' }] } });
  assert.equal(save.status, 200, save.text);
  assert.deepEqual(save.body.complaints, ['Fever', 'Cough'], 'trimmed and without repeats');
  assert.equal(save.body.medicines.length, 1);
  const got = (await call('GET', '/api/clinic/me/preferences', { token: mona })).body;
  assert.equal(got.prefs.default_duration, 20);
  assert.ok(got.frequent.visits > 10 && got.frequent.complaints.length > 0 && got.frequent.medicines.length > 0, 'frequent entries are counted from her own visits');
  assert.equal((await call('PUT', '/api/clinic/me/preferences', { token: mona, body: { default_duration: 17 } })).status, 400, 'a length from the list only');
  // The front desk books with it, but cannot read or write anyone's lists.
  assert.equal((await call('GET', '/api/clinic/doctor-durations', { token: nadia })).body['1'], 20);
  assert.equal((await call('GET', '/api/clinic/me/preferences', { token: nadia })).status, 403);
  assert.equal((await call('PUT', '/api/clinic/me/preferences', { token: nadia, body: { default_duration: 30 } })).status, 403);
  // Karim's own preferences are separate; at the database he cannot change Mona's row or insert one for her.
  assert.equal((await call('GET', '/api/clinic/me/preferences', { token: karim })).body.prefs.default_duration, 15);
  const kid = await uidOf('dr.karim@nile-clinic.example');
  await db.as(kid, async (t) => {
    assert.equal((await t.run('UPDATE doctor_preference SET default_duration = 60 WHERE doctor_id = 1')).rowCount || 0, 0);
  });
  await assert.rejects(db.as(kid, (t) => t.run('INSERT INTO doctor_preference (doctor_id, default_duration) VALUES (8, 60)')), 'RLS refuses a row for another doctor');
  // Another clinic's front desk sees nothing of Nile's.
  const samar = await login(SAMAR);
  assert.equal((await call('GET', '/api/clinic/doctor-durations', { token: samar })).body['1'], undefined);
  assert.equal((await db.get('SELECT default_duration FROM doctor_preference WHERE doctor_id = 1')).default_duration, 20);
});

test('Dec 2: a specialty change shows everywhere at once', async () => {
  const karim = await login('dr.karim@nile-clinic.example');
  const neuro = (await db.get("SELECT specialty_id FROM specialty WHERE code = 'neurology'")).specialty_id;
  const im = (await db.get("SELECT specialty_id FROM specialty WHERE code = 'internal_medicine'")).specialty_id;
  const r = await call('PUT', '/api/clinic/me/specialty', { token: karim, body: { specialty_id: neuro } });
  assert.equal(r.status, 200); assert.equal(r.body.label, 'Neurology');
  const me = (await call('GET', '/api/auth/me', { token: karim })).body;
  assert.equal(me.clinic.doctors.find((d) => d.doctor_id === 2).specialty_id, neuro, 'the account (side bar) has it');
  assert.equal(me.clinic.doctors.find((d) => d.doctor_id === 2).specialty, 'Neurology', 'the old text column follows');
  assert.equal((await call('GET', '/api/templates', { token: karim })).body.name, 'Neurology consultation', 'his consultation template');
  assert.equal((await call('GET', '/api/ref/orders/suggested', { token: karim })).body.specialty.code, 'neurology', 'his order list');
  const clinics = (await call('GET', `/api/clinics?specialty=${neuro}`, { token: await login(FATMA) })).body;
  assert.ok(clinics.find((c) => c.clinic_id === 1).doctors.some((d) => d.name === 'Dr. Karim Adel' && d.specialty === 'Neurology'), 'patients find him under it');
  const rec = (await call('GET', '/api/me/record', { token: await login(FATMA) })).body;
  assert.ok(rec.visits.filter((v) => v.doctor_id === 2).every((v) => v.doctor_specialty === 'Neurology' && v.doctor_specialty_id === neuro), 'and the patient record labels');
  assert.equal((await call('PUT', '/api/clinic/me/specialty', { token: karim, body: { specialty_id: 99999 } })).status, 400);
  assert.equal((await call('PUT', '/api/clinic/me/specialty', { token: await login(NADIA), body: { specialty_id: neuro } })).status, 403);
  assert.equal((await call('PUT', '/api/clinic/me/specialty', { token: karim, body: { specialty_id: im } })).status, 200);
});

test('Dec 3: only the clinic administrator moves the clinic’s pin, and patients see it', async () => {
  const mona = await login(MONA);
  const before = await db.get('SELECT lat, lng FROM clinic WHERE clinic_id = 1');
  const r = await call('PUT', '/api/clinic/location', { token: mona, body: { lat: 29.9601234, lng: 31.2701234 } });
  assert.equal(r.status, 200, r.text);
  assert.equal(Number(r.body.lat), 29.960123);
  const seen = (await call('GET', '/api/clinics', { token: await login(FATMA) })).body.find((c) => c.clinic_id === 1);
  assert.equal(Number(seen.lat), 29.960123);
  for (const who of ['dr.karim@nile-clinic.example', NADIA]) {
    assert.equal((await call('PUT', '/api/clinic/location', { token: await login(who), body: { lat: 1, lng: 1 } })).status, 403, `${who} is not the administrator`);
  }
  assert.equal((await call('PUT', '/api/clinic/location', { token: mona, body: { lat: 95, lng: 31 } })).status, 400);
  assert.equal((await call('PUT', '/api/clinic/location', { token: mona, body: { lat: 30 } })).status, 400, 'both or neither');
  await call('PUT', '/api/clinic/location', { token: mona, body: { lat: Number(before.lat), lng: Number(before.lng) } });
});

test('Dec 4: the season top-up is additive, runs once, and never double-books', async () => {
  const { topUpSeason, MARK } = require('../seed-season');
  assert.ok(await db.get('SELECT 1 AS x FROM maak_meta WHERE key = @k', { k: MARK }), 'recorded as done');
  const before = await db.get(`SELECT count(*)::int AS n, md5(string_agg(a::text, '|' ORDER BY appointment_id)) AS h FROM appointment a`);
  assert.equal(await topUpSeason(db), null, 'a second start adds nothing');
  assert.deepEqual(await db.get(`SELECT count(*)::int AS n, md5(string_agg(a::text, '|' ORDER BY appointment_id)) AS h FROM appointment a`), before);
  // Nothing the top-up booked overlaps another appointment of the same doctor (walk-ins queue, so they are left out).
  const [lo, hi] = JSON.parse((await db.get('SELECT value FROM maak_meta WHERE key = @k', { k: MARK })).value).appointment_ids;
  assert.ok(hi - lo > 300, 'hundreds of appointments added');
  const clash = await db.get(`SELECT count(*)::int AS n FROM appointment a JOIN appointment b ON a.doctor_id = b.doctor_id AND a.appointment_id <> b.appointment_id
    WHERE b.appointment_id BETWEEN ${lo} AND ${hi} AND NOT a.is_walk_in AND NOT b.is_walk_in
      AND a.status <> 'cancelled' AND b.status <> 'cancelled' AND substr(a.starts_at, 1, 10) = substr(b.starts_at, 1, 10)
      AND a.starts_at::timestamp < b.starts_at::timestamp + make_interval(mins => b.duration_min)
      AND b.starts_at::timestamp < a.starts_at::timestamp + make_interval(mins => a.duration_min)`);
  assert.equal(clash.n, 0);
  // The new specialties have doctors with logins, templates and patients' visits.
  for (const [email, tpl] of [['dr.laila@nile-clinic.example', 'Dental consultation'], ['dr.mostafa@cairo-neuro.example', 'Neurology consultation'],
    ['dr.ingy@nefertari-skin.example', 'Dermatology consultation'], ['dr.ayman@rawda-hospital.example', 'Orthopaedic consultation']]) {
    const tok = await login(email);
    assert.equal((await call('GET', '/api/templates', { token: tok })).body.name, tpl, email);
  }
  const dec = await db.get(`SELECT count(*)::int AS n FROM visit WHERE visit_date >= '2026-12-01' AND visit_date < @t`, { t: ymd() });
  if (ymd() > '2026-12-05') assert.ok(dec.n > 50, 'December consultations');
  assert.ok((await db.get(`SELECT count(*)::int AS n FROM appointment WHERE status = 'booked' AND starts_at > @t`, { t: `${addDays(ymd(), 14)}` })).n > 50, 'bookings weeks ahead');
  // The new clinics' administrators are their solo doctors.
  assert.equal((await db.get("SELECT is_clinic_admin FROM user_account WHERE email = 'dr.nada@lotus-dental.example'")).is_clinic_admin, true);
});
