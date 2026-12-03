'use strict';
// ============================================================================
//  The access rule. Every read of clinical data by a clinic goes through here.
//
//  1. A clinic always reads visits it wrote itself, in full.
//  2. A clinic holding an ACTIVE grant for a patient (redeemed by that clinic,
//     not revoked) also reads every other clinic's visit for that patient —
//     but only the date, clinic, doctor and shareable_summary, plus all
//     prescriptions.
//  3. private_note never leaves the clinic that wrote it. The SQL below only
//     selects it when visit.clinic_id = the requesting clinic; for any other
//     row the column is NULL in the result set. The UI does not filter anything.
//  4. Codes: 6 characters from an alphabet without O/0/I/1. One code admits
//     exactly one clinic and can only be redeemed once, ever.
// ============================================================================

const crypto = require('crypto');
const { stamp } = require('./time');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no O, 0, I, 1
const CODE_LENGTH = 6;

// SQL fragment: "the requesting clinic @clinic holds an active grant for v.patient_id"
const ACTIVE_GRANT = `
  EXISTS (SELECT 1 FROM access_grant g
          WHERE g.patient_id            = v.patient_id
            AND g.redeemed_by_clinic_id = @clinic
            AND g.revoked               = 0)`;

function normaliseCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isValidCode(code) {
  return code.length === CODE_LENGTH && [...code].every((ch) => CODE_ALPHABET.includes(ch));
}

function randomCode() {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return s;
}

function hasActiveGrant(db, clinicId, patientId) {
  return !!db.prepare(`
    SELECT 1 FROM access_grant
    WHERE patient_id = ? AND redeemed_by_clinic_id = ? AND revoked = 0
  `).get(patientId, clinicId);
}

// A clinic "knows" a patient if it registered them, has seen or booked them,
// or holds an active grant. Anyone else is invisible to that clinic.
function clinicCanSeePatient(db, clinicId, patientId) {
  return !!db.prepare(`
    SELECT 1 FROM patient p
    WHERE p.patient_id = @patient
      AND (   p.home_clinic_id = @clinic
           OR EXISTS (SELECT 1 FROM visit v        WHERE v.patient_id = p.patient_id AND v.clinic_id = @clinic)
           OR EXISTS (SELECT 1 FROM appointment a  WHERE a.patient_id = p.patient_id AND a.clinic_id = @clinic)
           OR EXISTS (SELECT 1 FROM access_grant g WHERE g.patient_id = p.patient_id
                                                     AND g.redeemed_by_clinic_id = @clinic AND g.revoked = 0))
  `).get({ clinic: clinicId, patient: patientId });
}

// Visits a clinic may read for one patient, newest first.
function visitsForClinic(db, clinicId, patientId) {
  const visits = db.prepare(`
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
  `).all({ clinic: clinicId, patient: patientId });

  const rx = db.prepare(`
    SELECT r.prescription_id, r.visit_id, r.drug, r.dose, r.frequency, r.days
    FROM prescription r
    JOIN visit v ON v.visit_id = r.visit_id
    WHERE v.patient_id = @patient
      AND (v.clinic_id = @clinic OR ${ACTIVE_GRANT})
    ORDER BY r.prescription_id
  `).all({ clinic: clinicId, patient: patientId });

  return attachPrescriptions(visits, rx);
}

// The patient's own view of their visits. The private note is not selected.
function visitsForPatient(db, patientId) {
  const visits = db.prepare(`
    SELECT v.visit_id, v.clinic_id, c.name AS clinic_name, c.phone AS clinic_phone,
           d.name AS doctor_name, d.specialty AS doctor_specialty,
           v.visit_date, v.diagnosis, v.shareable_summary, v.follow_up_due
    FROM visit v
    JOIN clinic c ON c.clinic_id = v.clinic_id
    JOIN doctor d ON d.doctor_id = v.doctor_id
    WHERE v.patient_id = ?
    ORDER BY v.visit_date DESC, v.visit_id DESC
  `).all(patientId);
  const rx = db.prepare(`
    SELECT r.prescription_id, r.visit_id, r.drug, r.dose, r.frequency, r.days
    FROM prescription r JOIN visit v ON v.visit_id = r.visit_id
    WHERE v.patient_id = ? ORDER BY r.prescription_id
  `).all(patientId);
  return attachPrescriptions(visits, rx);
}

function attachPrescriptions(visits, rx) {
  const byVisit = new Map(visits.map((v) => [v.visit_id, Object.assign(v, { shared: !!v.shared, prescriptions: [] })]));
  for (const r of rx) byVisit.get(r.visit_id)?.prescriptions.push(r);
  return visits;
}

// ---- codes -----------------------------------------------------------------

function issueCode(db, patientId) {
  const insert = db.prepare(`INSERT INTO access_grant (patient_id, code, created_at) VALUES (?, ?, ?)`);
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = randomCode();
    try {
      const { lastInsertRowid } = insert.run(patientId, code, stamp());
      return db.prepare('SELECT * FROM access_grant WHERE grant_id = ?').get(lastInsertRowid);
    } catch (e) {
      if (!String(e.message).includes('UNIQUE')) throw e; // collision: try another code
    }
  }
  throw new Error('Could not generate a unique code');
}

// Returns { ok: true, grant } or { ok: false, reason }.
function redeemCode(db, clinicId, rawCode) {
  const code = normaliseCode(rawCode);
  if (!isValidCode(code)) return { ok: false, reason: 'invalid' };
  // The WHERE clause is the guarantee: only an unredeemed, unrevoked code
  // changes, and only once, even if two clinics race.
  const res = db.prepare(`
    UPDATE access_grant
       SET redeemed_by_clinic_id = ?, redeemed_at = ?
     WHERE code = ? AND redeemed_by_clinic_id IS NULL AND revoked = 0
  `).run(clinicId, stamp(), code);
  const grant = db.prepare('SELECT * FROM access_grant WHERE code = ?').get(code);
  if (res.changes === 1) return { ok: true, grant };
  if (!grant) return { ok: false, reason: 'not_found' };
  if (grant.redeemed_by_clinic_id !== null) return { ok: false, reason: 'already_used' };
  return { ok: false, reason: 'revoked' }; // cancelled by the patient before anyone used it
}

// Clinics holding access, one row per clinic, plus codes not yet used.
function accessForPatient(db, patientId) {
  const clinics = db.prepare(`
    SELECT c.clinic_id, c.name AS clinic_name, c.area,
           MIN(g.redeemed_at) AS granted_at, COUNT(*) AS grants
    FROM access_grant g JOIN clinic c ON c.clinic_id = g.redeemed_by_clinic_id
    WHERE g.patient_id = ? AND g.revoked = 0
    GROUP BY c.clinic_id ORDER BY granted_at
  `).all(patientId);
  const pending = db.prepare(`
    SELECT grant_id, code, created_at FROM access_grant
    WHERE patient_id = ? AND redeemed_by_clinic_id IS NULL AND revoked = 0
    ORDER BY created_at DESC, grant_id DESC
  `).all(patientId);
  const history = db.prepare(`
    SELECT g.grant_id, c.name AS clinic_name, g.redeemed_at, g.revoked
    FROM access_grant g JOIN clinic c ON c.clinic_id = g.redeemed_by_clinic_id
    WHERE g.patient_id = ? AND g.revoked = 1 ORDER BY g.redeemed_at DESC
  `).all(patientId);
  return { clinics, pending, history };
}

// Revokes every grant this patient gave this clinic.
function revokeClinic(db, patientId, clinicId) {
  return db.prepare(`
    UPDATE access_grant SET revoked = 1
    WHERE patient_id = ? AND redeemed_by_clinic_id = ? AND revoked = 0
  `).run(patientId, clinicId).changes;
}

// Cancels a code the patient generated that nobody has redeemed yet.
function cancelCode(db, patientId, grantId) {
  return db.prepare(`
    UPDATE access_grant SET revoked = 1
    WHERE grant_id = ? AND patient_id = ? AND redeemed_by_clinic_id IS NULL AND revoked = 0
  `).run(grantId, patientId).changes;
}

module.exports = {
  CODE_ALPHABET, CODE_LENGTH,
  normaliseCode, isValidCode, randomCode,
  hasActiveGrant, clinicCanSeePatient,
  visitsForClinic, visitsForPatient,
  issueCode, redeemCode, accessForPatient, revokeClinic, cancelCode,
};
