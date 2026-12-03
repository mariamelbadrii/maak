'use strict';
// Proves the access rule end to end, over HTTP, against the real server code:
//   README step 4 — a clinic redeeming a code reads the other clinic's shareable
//                   summary and prescriptions but NEVER its private_note.
//   README step 5 — after the patient revokes, that clinic loses the shared history.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');

const dbm = require('../db');
const { seed } = require('../seed');
const { createApp } = require('../server');
const access = require('../access');
const { ymd, addDays } = require('../time');

const NILE = 1, SHAMS = 2;
const PRIVATE = 'PRIVATE-SENTINEL zx81 — must never leave Nile';
const SUMMARY = 'Shareable summary: mild hypertension, started treatment.';

let server, base, db;

test.before(async () => {
  db = dbm.open(':memory:');
  seed(db);
  server = createApp(db).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

async function api(method, path, body) {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, text, json: text ? JSON.parse(text) : null };
}

test('the five demo steps: private note never crosses clinics; revoking removes access', async (t) => {
  // Step 1 — Nile books an appointment for a patient created in the booking dialog.
  const booked = await api('POST', `/api/clinic/${NILE}/appointments`, {
    new_patient: { name: 'Hoda Kamal هدى كمال', phone: '0100 555 1234', date_of_birth: '1984-05-05', sex: 'F' },
    doctor_id: 1, starts_at: `${ymd()} 13:00`, duration_min: 15, reason: 'Headaches',
  });
  assert.equal(booked.status, 201, booked.text);
  const pid = booked.json.patient_id;

  // Before any grant, Shams cannot even open this patient.
  assert.equal((await api('GET', `/api/clinic/${SHAMS}/patients/${pid}`)).status, 403);

  // Step 2 — Nile writes a visit with a private note, summary, prescription and 3-week follow-up.
  const due = addDays(ymd(), 21);
  const visit = await api('POST', `/api/clinic/${NILE}/patients/${pid}/visits`, {
    doctor_id: 1, appointment_id: booked.json.appointment_id,
    complaint: 'Headaches', diagnosis: 'Hypertension', private_note: PRIVATE, shareable_summary: SUMMARY,
    follow_up_due: due, prescriptions: [{ drug: 'Amlodipine', dose: '5 mg', frequency: 'Once daily', days: 30 }],
  });
  assert.equal(visit.status, 201, visit.text);

  // Nile itself reads its own private note.
  const own = await api('GET', `/api/clinic/${NILE}/patients/${pid}`);
  assert.equal(own.json.visits[0].private_note, PRIVATE);
  assert.equal(own.json.visits[0].follow_up_due, due);

  // Step 3 — the patient generates a code.
  const code = (await api('POST', `/api/patient/${pid}/codes`)).json.code;
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);

  // The patient's own view does not carry the private note either.
  const mine = await api('GET', `/api/patient/${pid}/record`);
  assert.ok(!mine.text.includes(PRIVATE), 'patient view leaked the private note');

  // Step 4 — Shams redeems it.
  const redeemed = await api('POST', `/api/clinic/${SHAMS}/redeem`, { code: code.toLowerCase().replace(/(...)/, '$1-') });
  assert.equal(redeemed.status, 200, redeemed.text);
  assert.equal(redeemed.json.patient_id, pid);

  const shams = await api('GET', `/api/clinic/${SHAMS}/patients/${pid}`);
  assert.equal(shams.status, 200);
  const shared = shams.json.visits.find((v) => v.clinic_id === NILE);
  assert.ok(shared, 'Shams should see the Nile visit');
  assert.equal(shared.shared, true);
  assert.equal(shared.shareable_summary, SUMMARY);
  assert.deepEqual(shared.prescriptions.map((r) => [r.drug, r.dose]), [['Amlodipine', '5 mg']]);
  assert.equal(shared.private_note, null);
  assert.ok(!shams.text.includes(PRIVATE), 'private note text appeared in the response to Shams');
  assert.ok(!shams.text.includes('PRIVATE-SENTINEL'), 'private note text appeared in the response to Shams');

  // The same code cannot be used again — not by Shams, not by Nile.
  assert.equal((await api('POST', `/api/clinic/${SHAMS}/redeem`, { code })).json.code, 'already_used');
  assert.equal((await api('POST', `/api/clinic/${NILE}/redeem`, { code })).json.code, 'already_used');

  // The patient sees who holds access.
  const acc = await api('GET', `/api/patient/${pid}/access`);
  assert.deepEqual(acc.json.clinics.map((c) => c.clinic_id), [SHAMS]);

  // Step 5 — the patient revokes.
  const rev = await api('POST', `/api/patient/${pid}/access/${SHAMS}/revoke`);
  assert.equal(rev.json.revoked, 1);
  const after = await api('GET', `/api/clinic/${SHAMS}/patients/${pid}`);
  assert.equal(after.status, 403, 'Shams has no visits of its own, so it loses the patient entirely');
  assert.ok(!after.text.includes(SUMMARY));
  assert.equal((await api('GET', `/api/patient/${pid}/access`)).json.clinics.length, 0);

  await t.test('a revoked code cannot be redeemed afterwards', async () => {
    assert.equal((await api('POST', `/api/clinic/${SHAMS}/redeem`, { code })).json.code, 'already_used');
  });
});

test('seeded patient: Shams sees Nile summaries but no Nile private notes; after revoke only its own visit', async () => {
  const before = await api('GET', `/api/clinic/${SHAMS}/patients/1`);
  const nileVisits = before.json.visits.filter((v) => v.clinic_id === NILE);
  assert.equal(nileVisits.length, 3);
  for (const v of nileVisits) {
    assert.equal(v.private_note, null);
    assert.equal(v.diagnosis, null);
    assert.ok(v.shareable_summary);
  }
  for (const note of db.prepare('SELECT private_note FROM visit WHERE clinic_id = ?').all(NILE)) {
    assert.ok(!before.text.includes(note.private_note));
  }
  // Nile holds no grant, so it never sees the visit Shams wrote.
  const nile = await api('GET', `/api/clinic/${NILE}/patients/1`);
  assert.ok(nile.json.visits.every((v) => v.clinic_id === NILE));

  await api('POST', '/api/patient/1/access/2/revoke');
  const after = await api('GET', `/api/clinic/${SHAMS}/patients/1`);
  assert.equal(after.status, 200, 'Shams still knows Ahmed through its own visit');
  assert.deepEqual(after.json.visits.map((v) => v.clinic_id), [SHAMS]);
  assert.ok(after.json.visits[0].private_note, 'Shams still reads its own private note');
  assert.ok(after.json.visits.every((v) => v.prescriptions.every((r) => r.drug === 'Bisoprolol')));
});

test('query level: visitsForClinic never returns another clinic\'s private_note, even with a grant', () => {
  const g = access.issueCode(db, 2);
  assert.equal(access.redeemCode(db, SHAMS, g.code).ok, true);
  const rows = access.visitsForClinic(db, SHAMS, 2);
  assert.ok(rows.length > 0);
  for (const v of rows) if (v.clinic_id !== SHAMS) assert.equal(v.private_note, null);
});

test('codes use an unambiguous alphabet and one code admits exactly one clinic', () => {
  for (let i = 0; i < 500; i++) assert.doesNotMatch(access.randomCode(), /[O0I1]/);
  const g = access.issueCode(db, 3);
  assert.equal(access.redeemCode(db, SHAMS, g.code).ok, true);
  assert.deepEqual(access.redeemCode(db, NILE, g.code), { ok: false, reason: 'already_used' });
  assert.deepEqual(access.redeemCode(db, SHAMS, 'ABC'), { ok: false, reason: 'invalid' });
  // A cancelled, never-redeemed code is dead.
  const g2 = access.issueCode(db, 3);
  assert.equal(access.cancelCode(db, 3, g2.grant_id), 1);
  assert.deepEqual(access.redeemCode(db, SHAMS, g2.code), { ok: false, reason: 'revoked' });
});
