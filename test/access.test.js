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

  // The admin adds a doctor login; it works and belongs to the new clinic only.
  assert.equal((await call('POST', `/api/admin/clinics/${appr.body.clinic_id}/staff`, { token: admin, body: { role: 'doctor', name: 'Dr. Tarek Zaki', email: 'dr.tarek@canal-hospital.example' } })).body.code, 'missing_syndicate_no');
  const st = await call('POST', `/api/admin/clinics/${appr.body.clinic_id}/staff`, { token: admin, body: { role: 'doctor', name: 'Dr. Tarek Zaki', email: 'dr.tarek@canal-hospital.example', specialty: 'Orthopaedics', syndicate_no: 'DEMO-SYN-88001' } });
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
