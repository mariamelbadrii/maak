'use strict';
// ============================================================================
//  The access rule. Every read of clinical data by a clinic goes through here.
//
//  1. A clinic always reads the visits it wrote itself, in full.
//  2. A clinic holding an ACTIVE grant for a patient (redeemed by that clinic,
//     not revoked) also reads every other clinic's visit for that patient —
//     date, clinic, doctor and shareable_summary only — plus all prescriptions.
//  3. private_note never leaves the clinic that wrote it. The SQL selects it
//     only when visit.clinic_id = the requesting clinic; for any other row the
//     column is NULL in the result set itself. The interface filters nothing.
//  4. Codes: 6 characters, no O/0/I/1. One code admits exactly one clinic and
//     can be redeemed once, ever.
//
//  The requesting clinic always comes from the logged-in user's session,
//  never from the URL or the request body.
// ============================================================================

const crypto = require('crypto');
const { stamp } = require('./time');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no O, 0, I, 1
const CODE_LENGTH = 6;

const ACTIVE_GRANT = `
  EXISTS (SELECT 1 FROM access_grant g
          WHERE g.patient_id            = v.patient_id
            AND g.redeemed_by_clinic_id = @clinic
            AND g.revoked               = 0)`;

const KNOWS_PATIENT = `
  (   p.home_clinic_id = @clinic
   OR EXISTS (SELECT 1 FROM visit v        WHERE v.patient_id = p.patient_id AND v.clinic_id = @clinic)
   OR EXISTS (SELECT 1 FROM appointment a  WHERE a.patient_id = p.patient_id AND a.clinic_id = @clinic)
   OR EXISTS (SELECT 1 FROM access_grant g WHERE g.patient_id = p.patient_id
                                             AND g.redeemed_by_clinic_id = @clinic AND g.revoked = 0))`;

const normaliseCode = (raw) => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const isValidCode = (code) => code.length === CODE_LENGTH && [...code].every((ch) => CODE_ALPHABET.includes(ch));

function randomCode() {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return s;
}

async function activeGrantSince(db, clinicId, patientId) {
  const r = await db.get(`SELECT MIN(redeemed_at) AS since FROM access_grant
                          WHERE patient_id = @p AND redeemed_by_clinic_id = @c AND revoked = 0`, { p: patientId, c: clinicId });
  return r.since || null;
}

// A clinic "knows" a patient if it registered them, has seen or booked them,
// or holds an active grant. Anyone else is invisible to that clinic.
async function clinicCanSeePatient(db, clinicId, patientId) {
  return !!(await db.get(`SELECT 1 FROM patient p WHERE p.patient_id = @patient AND ${KNOWS_PATIENT}`,
    { clinic: clinicId, patient: patientId }));
}

async function visitsForClinic(db, clinicId, patientId) {
  const params = { clinic: clinicId, patient: patientId };
  const visits = await db.all(`
    SELECT v.visit_id,
           v.clinic_id,
           c.name                                                   AS clinic_name,
           d.name                                                   AS doctor_name,
           d.specialty                                              AS doctor_specialty,
           v.visit_date,
           CASE WHEN v.clinic_id = @clinic THEN v.complaint     END AS complaint,
           CASE WHEN v.clinic_id = @clinic THEN v.diagnosis     END AS diagnosis,
           CASE WHEN v.clinic_id = @clinic THEN v.private_note  END AS private_note,
           v.shareable_summary,
           CASE WHEN v.clinic_id = @clinic THEN v.follow_up_due END AS follow_up_due,
           (v.clinic_id <> @clinic)                                 AS shared
    FROM visit v
    JOIN clinic c ON c.clinic_id = v.clinic_id
    JOIN doctor d ON d.doctor_id = v.doctor_id
    WHERE v.patient_id = @patient
      AND (v.clinic_id = @clinic OR ${ACTIVE_GRANT})
    ORDER BY v.visit_date DESC, v.visit_id DESC
  `, params);
  const rx = await db.all(`
    SELECT r.prescription_id, r.visit_id, r.drug, r.dose, r.frequency, r.days
    FROM prescription r
    JOIN visit v ON v.visit_id = r.visit_id
    WHERE v.patient_id = @patient
      AND (v.clinic_id = @clinic OR ${ACTIVE_GRANT})
    ORDER BY r.prescription_id
  `, params);
  return attach(visits, rx);
}

// The patient's own view of their visits. The private note is not selected.
async function visitsForPatient(db, patientId) {
  const visits = await db.all(`
    SELECT v.visit_id, v.clinic_id, c.name AS clinic_name, c.phone AS clinic_phone,
           d.name AS doctor_name, d.specialty AS doctor_specialty,
           v.visit_date, v.diagnosis, v.shareable_summary, v.follow_up_due
    FROM visit v
    JOIN clinic c ON c.clinic_id = v.clinic_id
    JOIN doctor d ON d.doctor_id = v.doctor_id
    WHERE v.patient_id = @p
    ORDER BY v.visit_date DESC, v.visit_id DESC
  `, { p: patientId });
  const rx = await db.all(`
    SELECT r.prescription_id, r.visit_id, r.drug, r.dose, r.frequency, r.days
    FROM prescription r JOIN visit v ON v.visit_id = r.visit_id
    WHERE v.patient_id = @p ORDER BY r.prescription_id
  `, { p: patientId });
  return attach(visits, rx);
}

function attach(visits, rx) {
  const byVisit = new Map(visits.map((v) => [v.visit_id, Object.assign(v, { shared: !!v.shared, prescriptions: [] })]));
  for (const r of rx) byVisit.get(r.visit_id)?.prescriptions.push(r);
  return visits;
}

// ---- codes -----------------------------------------------------------------

async function issueCode(db, patientId) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const r = await db.run(`
      INSERT INTO access_grant (patient_id, code, created_at) VALUES (@p, @code, @at)
      ON CONFLICT (code) DO NOTHING RETURNING *`, { p: patientId, code: randomCode(), at: stamp() });
    if (r.rows.length) return r.rows[0];
  }
  throw new Error('Could not generate a unique code');
}

// Returns { ok: true, grant } or { ok: false, reason }.
async function redeemCode(db, clinicId, rawCode) {
  const code = normaliseCode(rawCode);
  if (!isValidCode(code)) return { ok: false, reason: 'invalid' };
  // The WHERE clause is the guarantee: only an unredeemed, unrevoked code
  // changes, and only once, even if two clinics race.
  const r = await db.run(`
    UPDATE access_grant SET redeemed_by_clinic_id = @c, redeemed_at = @at
     WHERE code = @code AND redeemed_by_clinic_id IS NULL AND revoked = 0
    RETURNING *`, { c: clinicId, at: stamp(), code });
  if (r.rows.length) return { ok: true, grant: r.rows[0] };
  const grant = await db.get('SELECT * FROM access_grant WHERE code = @code', { code });
  if (!grant) return { ok: false, reason: 'not_found' };
  if (grant.redeemed_by_clinic_id !== null) return { ok: false, reason: 'already_used' };
  return { ok: false, reason: 'revoked' };
}

async function accessForPatient(db, patientId) {
  const p = { p: patientId };
  const clinics = await db.all(`
    SELECT c.clinic_id, c.name AS clinic_name, c.area, MIN(g.redeemed_at) AS granted_at
    FROM access_grant g JOIN clinic c ON c.clinic_id = g.redeemed_by_clinic_id
    WHERE g.patient_id = @p AND g.revoked = 0
    GROUP BY c.clinic_id, c.name, c.area ORDER BY granted_at`, p);
  const pending = await db.all(`
    SELECT grant_id, code, created_at FROM access_grant
    WHERE patient_id = @p AND redeemed_by_clinic_id IS NULL AND revoked = 0
    ORDER BY created_at DESC, grant_id DESC`, p);
  const history = await db.all(`
    SELECT g.grant_id, c.name AS clinic_name, g.redeemed_at
    FROM access_grant g JOIN clinic c ON c.clinic_id = g.redeemed_by_clinic_id
    WHERE g.patient_id = @p AND g.revoked = 1 ORDER BY g.redeemed_at DESC`, p);
  const log = await db.all(`
    SELECT l.accessed_at, l.action, c.name AS clinic_name, u.display_name AS by_name
    FROM access_log l JOIN clinic c ON c.clinic_id = l.clinic_id
    LEFT JOIN user_account u ON u.user_id = l.user_id
    WHERE l.patient_id = @p ORDER BY l.log_id DESC LIMIT 30`, p);
  return { clinics, pending, history, log };
}

async function revokeClinic(db, patientId, clinicId) {
  return (await db.run(`UPDATE access_grant SET revoked = 1
    WHERE patient_id = @p AND redeemed_by_clinic_id = @c AND revoked = 0`, { p: patientId, c: clinicId })).changes;
}

async function cancelCode(db, patientId, grantId) {
  return (await db.run(`UPDATE access_grant SET revoked = 1
    WHERE grant_id = @g AND patient_id = @p AND redeemed_by_clinic_id IS NULL AND revoked = 0`, { g: grantId, p: patientId })).changes;
}

async function logAccess(db, { patientId, clinicId, userId, action }) {
  await db.run(`INSERT INTO access_log (patient_id, clinic_id, user_id, accessed_at, action) VALUES (@p, @c, @u, @at, @a)`,
    { p: patientId, c: clinicId, u: userId || null, at: stamp(), a: action });
}

module.exports = {
  CODE_ALPHABET, CODE_LENGTH, KNOWS_PATIENT,
  normaliseCode, isValidCode, randomCode,
  activeGrantSince, clinicCanSeePatient, visitsForClinic, visitsForPatient,
  issueCode, redeemCode, accessForPatient, revokeClinic, cancelCode, logAccess,
};
