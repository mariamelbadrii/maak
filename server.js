'use strict';
// Ma'ak server: JSON API + static front ends.
//   /clinic/   desktop interface (front desk + doctor)
//   /patient/  phone-first installable PWA
//
// No real logins. The URL says who you are: /api/clinic/:clinicId/... or
// /api/patient/:patientId/... — a deliberate, stated prototype limitation.
// What a clinic may read is decided in access.js, in SQL.

const path = require('path');
const os = require('os');
const express = require('express');
const QRCode = require('qrcode');

const dbm = require('./db');
const { seed } = require('./seed');
const access = require('./access');
const { ymd, stamp, addDays } = require('./time');

const HAS_ARABIC = /[؀-ۿݐ-ݿ]/;
const STATUSES = ['booked', 'cancelled', 'completed', 'walk_in'];

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const bad = (msg, extra) => new HttpError(400, msg, extra);
const str = (v) => (v === undefined || v === null ? '' : String(v)).trim();
const opt = (v) => str(v) || null;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const isStamp = (s) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s);

function createApp(db) {
  const app = express();
  app.use(express.json({ limit: '200kb' }));

  // ---------------------------------------------------------------- helpers
  const getClinic = (id) => db.prepare('SELECT * FROM clinic WHERE clinic_id = ?').get(id);
  const getPatient = (id) => db.prepare('SELECT * FROM patient WHERE patient_id = ?').get(id);

  function clinicParam(req) {
    const c = getClinic(Number(req.params.clinicId));
    if (!c) throw new HttpError(404, 'Unknown clinic');
    return c;
  }
  function visiblePatient(clinic, patientId) {
    const p = getPatient(Number(patientId));
    if (!p || !access.clinicCanSeePatient(db, clinic.clinic_id, p.patient_id)) {
      throw new HttpError(403, 'This clinic has no access to that patient', { code: 'no_access' });
    }
    return p;
  }
  function doctorOf(clinic, doctorId) {
    const d = db.prepare('SELECT * FROM doctor WHERE doctor_id = ? AND clinic_id = ?').get(Number(doctorId), clinic.clinic_id);
    if (!d) throw bad('Choose a doctor from this clinic');
    return d;
  }

  function createPatient(clinic, body) {
    const name = str(body.name);
    const phone = str(body.phone);
    const dob = opt(body.date_of_birth);
    const sex = opt(body.sex);
    if (!name) throw bad('Name is required');
    if (!/\d{6,}/.test(phone.replace(/\D/g, ''))) throw bad('Phone number looks too short');
    if (dob && (!isDate(dob) || dob > ymd())) throw bad('Date of birth is not valid');
    if (sex && !['F', 'M'].includes(sex)) throw bad('Sex must be F or M');
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO patient (name, name_ar, phone, date_of_birth, sex, home_clinic_id) VALUES (?, ?, ?, ?, ?, ?)
    `).run(name, HAS_ARABIC.test(name) ? name : null, phone, dob, sex, clinic.clinic_id);
    return getPatient(lastInsertRowid);
  }

  function overlapping(clinic, doctorId, startsAt, duration, exceptId) {
    // Same day, same doctor, not cancelled, intervals intersect.
    const day = startsAt.slice(0, 10);
    const toMin = (s) => Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));
    const s1 = toMin(startsAt), e1 = s1 + duration;
    return db.prepare(`
      SELECT a.appointment_id, a.starts_at, a.duration_min, p.name
      FROM appointment a JOIN patient p ON p.patient_id = a.patient_id
      WHERE a.clinic_id = ? AND a.doctor_id = ? AND substr(a.starts_at, 1, 10) = ?
        AND a.status <> 'cancelled' AND a.appointment_id <> ?
    `).all(clinic.clinic_id, doctorId, day, exceptId || 0)
      .filter((a) => { const s2 = toMin(a.starts_at); return s1 < s2 + a.duration_min && s2 < e1; });
  }

  // ---------------------------------------------------------------- shared
  app.get('/api/clinics', (req, res) => {
    res.json(db.prepare('SELECT * FROM clinic ORDER BY clinic_id').all());
  });

  // Demo-only: the patient app's "you are" picker.
  app.get('/api/demo/patients', (req, res) => {
    res.json(db.prepare('SELECT patient_id, name, name_ar FROM patient ORDER BY name').all());
  });

  app.post('/api/demo/reset', (req, res) => {
    seed(db);
    res.json({ ok: true });
  });

  app.get('/api/connect', async (req, res) => {
    const port = req.socket.localPort;
    const urls = lanUrls(port).map((u) => u + '/patient/');
    const svg = urls[0] ? await QRCode.toString(urls[0], { type: 'svg', margin: 1, color: { dark: '#12403f', light: '#ffffff' } }) : null;
    res.json({ urls, svg, local: `http://localhost:${port}/patient/` });
  });

  // ---------------------------------------------------------------- clinic
  app.get('/api/clinic/:clinicId', (req, res) => {
    const c = clinicParam(req);
    c.doctors = db.prepare('SELECT * FROM doctor WHERE clinic_id = ? ORDER BY doctor_id').all(c.clinic_id);
    res.json(c);
  });

  // Day view
  app.get('/api/clinic/:clinicId/appointments', (req, res) => {
    const c = clinicParam(req);
    const date = isDate(str(req.query.date)) ? str(req.query.date) : ymd();
    res.json(db.prepare(`
      SELECT a.*, p.name AS patient_name, p.name_ar AS patient_name_ar, p.phone AS patient_phone
      FROM appointment a JOIN patient p ON p.patient_id = a.patient_id
      WHERE a.clinic_id = ? AND substr(a.starts_at, 1, 10) = ?
      ORDER BY a.starts_at, a.appointment_id
    `).all(c.clinic_id, date));
  });

  // Book (optionally creating the patient in the same request)
  app.post('/api/clinic/:clinicId/appointments', (req, res) => {
    const c = clinicParam(req);
    const b = req.body || {};
    const startsAt = str(b.starts_at);
    const duration = Number(b.duration_min) || 15;
    const status = b.status === 'walk_in' ? 'walk_in' : 'booked';
    if (!isStamp(startsAt)) throw bad('Choose a date and time');
    if (duration < 5 || duration > 240) throw bad('Duration must be between 5 and 240 minutes');
    const doc = doctorOf(c, b.doctor_id);
    if (!b.allow_overlap) {
      const clash = overlapping(c, doc.doctor_id, startsAt, duration);
      if (clash.length) throw new HttpError(409, `${doc.name} already has ${clash[0].name} at ${clash[0].starts_at.slice(11)}`, { code: 'overlap' });
    }
    const result = db.transaction(() => {
      const p = b.new_patient ? createPatient(c, b.new_patient) : visiblePatient(c, b.patient_id);
      const { lastInsertRowid } = db.prepare(`
        INSERT INTO appointment (patient_id, doctor_id, clinic_id, starts_at, duration_min, reason, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(p.patient_id, doc.doctor_id, c.clinic_id, startsAt, duration, opt(b.reason), status);
      return db.prepare('SELECT * FROM appointment WHERE appointment_id = ?').get(lastInsertRowid);
    })();
    res.status(201).json(result);
  });

  // Reschedule / cancel / change status
  app.patch('/api/clinic/:clinicId/appointments/:id', (req, res) => {
    const c = clinicParam(req);
    const a = db.prepare('SELECT * FROM appointment WHERE appointment_id = ? AND clinic_id = ?').get(Number(req.params.id), c.clinic_id);
    if (!a) throw new HttpError(404, 'Appointment not found');
    const b = req.body || {};
    const next = {
      starts_at: b.starts_at !== undefined ? str(b.starts_at) : a.starts_at,
      doctor_id: b.doctor_id !== undefined ? doctorOf(c, b.doctor_id).doctor_id : a.doctor_id,
      duration_min: b.duration_min !== undefined ? Number(b.duration_min) : a.duration_min,
      reason: b.reason !== undefined ? opt(b.reason) : a.reason,
      status: b.status !== undefined ? str(b.status) : a.status,
    };
    if (!isStamp(next.starts_at)) throw bad('Choose a date and time');
    if (!STATUSES.includes(next.status)) throw bad('Unknown status');
    if (!(next.duration_min >= 5 && next.duration_min <= 240)) throw bad('Duration must be between 5 and 240 minutes');
    if (next.status !== 'cancelled' && !b.allow_overlap) {
      const clash = overlapping(c, next.doctor_id, next.starts_at, next.duration_min, a.appointment_id);
      if (clash.length) throw new HttpError(409, `That doctor already has ${clash[0].name} at ${clash[0].starts_at.slice(11)}`, { code: 'overlap' });
    }
    db.prepare(`UPDATE appointment SET starts_at=@starts_at, doctor_id=@doctor_id, duration_min=@duration_min,
                reason=@reason, status=@status WHERE appointment_id=@id`).run({ ...next, id: a.appointment_id });
    res.json(db.prepare('SELECT * FROM appointment WHERE appointment_id = ?').get(a.appointment_id));
  });

  // Search: 3+ letters of a name (English or Arabic) or 3+ digits of a phone number.
  app.get('/api/clinic/:clinicId/patients', (req, res) => {
    const c = clinicParam(req);
    const q = str(req.query.q);
    const digits = q.replace(/\D/g, '');
    const isPhone = digits.length >= 3 && digits.length >= q.replace(/\s/g, '').length - 1;
    if (!isPhone && q.length < 3) return res.json([]);
    const rows = db.prepare(`
      SELECT p.*, (SELECT MAX(visit_date) FROM visit v WHERE v.patient_id = p.patient_id AND v.clinic_id = @clinic) AS last_visit
      FROM patient p
      WHERE (   p.home_clinic_id = @clinic
             OR EXISTS (SELECT 1 FROM visit v        WHERE v.patient_id = p.patient_id AND v.clinic_id = @clinic)
             OR EXISTS (SELECT 1 FROM appointment a  WHERE a.patient_id = p.patient_id AND a.clinic_id = @clinic)
             OR EXISTS (SELECT 1 FROM access_grant g WHERE g.patient_id = p.patient_id
                                                       AND g.redeemed_by_clinic_id = @clinic AND g.revoked = 0))
        AND ( ${isPhone ? "replace(replace(p.phone, ' ', ''), '-', '') LIKE @digits" : "(p.name LIKE @like OR p.name_ar LIKE @like)"} )
      ORDER BY p.name LIMIT 20
    `).all({ clinic: c.clinic_id, like: `%${q}%`, digits: `%${digits}%` });
    res.json(rows);
  });

  app.post('/api/clinic/:clinicId/patients', (req, res) => {
    const c = clinicParam(req);
    res.status(201).json(createPatient(c, req.body || {}));
  });

  app.get('/api/clinic/:clinicId/patients/:patientId', (req, res) => {
    const c = clinicParam(req);
    const p = visiblePatient(c, req.params.patientId);
    const grant = db.prepare(`SELECT MIN(redeemed_at) AS since FROM access_grant
                              WHERE patient_id = ? AND redeemed_by_clinic_id = ? AND revoked = 0`).get(p.patient_id, c.clinic_id);
    const appointments = db.prepare(`
      SELECT a.*, d.name AS doctor_name FROM appointment a JOIN doctor d ON d.doctor_id = a.doctor_id
      WHERE a.patient_id = ? AND a.clinic_id = ? AND a.starts_at >= ? AND a.status IN ('booked', 'walk_in')
      ORDER BY a.starts_at
    `).all(p.patient_id, c.clinic_id, `${ymd()} 00:00`);
    res.json({
      patient: { ...p, home_clinic_name: getClinic(p.home_clinic_id).name },
      access: { via_grant: !!grant.since, since: grant.since },
      visits: access.visitsForClinic(db, c.clinic_id, p.patient_id),
      appointments,
    });
  });

  // Write a visit (+ prescriptions). Optionally completes the appointment it came from.
  app.post('/api/clinic/:clinicId/patients/:patientId/visits', (req, res) => {
    const c = clinicParam(req);
    const p = visiblePatient(c, req.params.patientId);
    const b = req.body || {};
    const doc = doctorOf(c, b.doctor_id);
    const visitDate = isDate(str(b.visit_date)) ? str(b.visit_date) : ymd();
    const followUp = opt(b.follow_up_due);
    if (followUp && (!isDate(followUp) || followUp <= visitDate)) throw bad('Follow-up date must be after the visit');
    const lines = (Array.isArray(b.prescriptions) ? b.prescriptions : [])
      .map((r) => ({ drug: str(r.drug), dose: opt(r.dose), frequency: opt(r.frequency), days: r.days ? Number(r.days) : null }))
      .filter((r) => r.drug || r.dose || r.frequency || r.days);
    for (const r of lines) {
      if (!r.drug) throw bad('Each prescription line needs a drug name');
      if (r.days !== null && !(Number.isInteger(r.days) && r.days > 0)) throw bad(`Days for ${r.drug} must be a whole number`);
    }
    if (!str(b.complaint) && !str(b.diagnosis) && !str(b.shareable_summary) && !str(b.private_note)) {
      throw bad('The visit is empty');
    }

    const visitId = db.transaction(() => {
      const { lastInsertRowid } = db.prepare(`
        INSERT INTO visit (patient_id, clinic_id, doctor_id, visit_date, complaint, diagnosis, private_note, shareable_summary, follow_up_due)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(p.patient_id, c.clinic_id, doc.doctor_id, visitDate, opt(b.complaint), opt(b.diagnosis),
             opt(b.private_note), opt(b.shareable_summary), followUp);
      const ins = db.prepare('INSERT INTO prescription (visit_id, drug, dose, frequency, days) VALUES (?, ?, ?, ?, ?)');
      for (const r of lines) ins.run(lastInsertRowid, r.drug, r.dose, r.frequency, r.days);
      if (b.appointment_id) {
        db.prepare(`UPDATE appointment SET status = 'completed'
                    WHERE appointment_id = ? AND clinic_id = ? AND patient_id = ? AND status <> 'cancelled'`)
          .run(Number(b.appointment_id), c.clinic_id, p.patient_id);
      }
      return lastInsertRowid;
    })();
    res.status(201).json({ visit_id: Number(visitId) });
  });

  // Follow-up call list: due this week (today + 6 days) or overdue, not superseded by a
  // later visit at this clinic, and the patient has no future booking here.
  app.get('/api/clinic/:clinicId/followups', (req, res) => {
    const c = clinicParam(req);
    const today = ymd();
    res.json({
      today, week_end: addDays(today, 6),
      items: db.prepare(`
        SELECT v.visit_id, v.patient_id, p.name, p.name_ar, p.phone, v.follow_up_due, v.visit_date,
               COALESCE(v.diagnosis, v.complaint) AS reason, d.name AS doctor_name, fc.called_at
        FROM visit v
        JOIN patient p ON p.patient_id = v.patient_id
        JOIN doctor  d ON d.doctor_id  = v.doctor_id
        LEFT JOIN follow_up_call fc ON fc.visit_id = v.visit_id
        WHERE v.clinic_id = @clinic
          AND v.follow_up_due IS NOT NULL
          AND v.follow_up_due <= @weekEnd
          AND NOT EXISTS (SELECT 1 FROM visit v2
                          WHERE v2.patient_id = v.patient_id AND v2.clinic_id = v.clinic_id
                            AND (v2.visit_date > v.visit_date OR (v2.visit_date = v.visit_date AND v2.visit_id > v.visit_id)))
          AND NOT EXISTS (SELECT 1 FROM appointment a
                          WHERE a.patient_id = v.patient_id AND a.clinic_id = v.clinic_id
                            AND a.status = 'booked' AND a.starts_at >= @now)
        ORDER BY (fc.called_at IS NOT NULL), v.follow_up_due, p.name
      `).all({ clinic: c.clinic_id, weekEnd: addDays(today, 6), now: stamp() }),
    });
  });

  app.post('/api/clinic/:clinicId/followups/:visitId/called', (req, res) => {
    const c = clinicParam(req);
    const v = db.prepare('SELECT visit_id FROM visit WHERE visit_id = ? AND clinic_id = ?').get(Number(req.params.visitId), c.clinic_id);
    if (!v) throw new HttpError(404, 'Follow-up not found');
    if (req.body && req.body.called === false) db.prepare('DELETE FROM follow_up_call WHERE visit_id = ?').run(v.visit_id);
    else db.prepare('INSERT OR REPLACE INTO follow_up_call (visit_id, called_at) VALUES (?, ?)').run(v.visit_id, stamp());
    res.json({ ok: true });
  });

  app.post('/api/clinic/:clinicId/redeem', (req, res) => {
    const c = clinicParam(req);
    const r = access.redeemCode(db, c.clinic_id, req.body && req.body.code);
    if (!r.ok) {
      const msg = {
        invalid: 'Codes are 6 characters, letters and digits (no O, 0, I or 1).',
        not_found: 'No such code. Check it with the patient.',
        already_used: 'This code has already been used. Ask the patient for a new one.',
        revoked: 'The patient cancelled this code.',
      }[r.reason];
      throw new HttpError(r.reason === 'invalid' ? 400 : 409, msg, { code: r.reason });
    }
    const p = getPatient(r.grant.patient_id);
    res.json({ patient_id: p.patient_id, name: p.name, name_ar: p.name_ar });
  });

  // ---------------------------------------------------------------- patient
  function patientParam(req) {
    const p = getPatient(Number(req.params.patientId));
    if (!p) throw new HttpError(404, 'Unknown patient');
    return p;
  }

  app.get('/api/patient/:patientId/record', (req, res) => {
    const p = patientParam(req);
    const visits = access.visitsForPatient(db, p.patient_id);
    const now = stamp();
    const appointments = db.prepare(`
      SELECT a.appointment_id, a.starts_at, a.reason, a.status, a.clinic_id, c.name AS clinic_name, c.phone AS clinic_phone, d.name AS doctor_name
      FROM appointment a JOIN clinic c ON c.clinic_id = a.clinic_id JOIN doctor d ON d.doctor_id = a.doctor_id
      WHERE a.patient_id = ? AND a.status = 'booked' AND a.starts_at >= ? ORDER BY a.starts_at
    `).all(p.patient_id, now);
    // One follow-up per clinic: from that clinic's most recent visit.
    const latestByClinic = new Map();
    for (const v of visits) if (!latestByClinic.has(v.clinic_id)) latestByClinic.set(v.clinic_id, v);
    const followups = [...latestByClinic.values()]
      .filter((v) => v.follow_up_due)
      .map((v) => ({
        visit_id: v.visit_id, due: v.follow_up_due, clinic_id: v.clinic_id, clinic_name: v.clinic_name,
        clinic_phone: v.clinic_phone, doctor_name: v.doctor_name, reason: v.diagnosis, visit_date: v.visit_date,
        booked: appointments.find((a) => a.clinic_id === v.clinic_id && a.starts_at.slice(0, 10) > v.visit_date) || null,
      }))
      .sort((a, b) => a.due.localeCompare(b.due));
    res.json({ patient: p, today: ymd(), visits, appointments, followups });
  });

  app.get('/api/patient/:patientId/access', (req, res) => {
    const p = patientParam(req);
    res.json(access.accessForPatient(db, p.patient_id));
  });

  app.post('/api/patient/:patientId/codes', (req, res) => {
    const p = patientParam(req);
    res.status(201).json(access.issueCode(db, p.patient_id));
  });

  app.post('/api/patient/:patientId/codes/:grantId/cancel', (req, res) => {
    const p = patientParam(req);
    res.json({ cancelled: access.cancelCode(db, p.patient_id, Number(req.params.grantId)) });
  });

  app.post('/api/patient/:patientId/access/:clinicId/revoke', (req, res) => {
    const p = patientParam(req);
    res.json({ revoked: access.revokeClinic(db, p.patient_id, Number(req.params.clinicId)) });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // ---------------------------------------------------------------- static
  app.use('/vendor/plex', express.static(path.join(path.dirname(require.resolve('@fontsource/ibm-plex-sans-arabic/package.json')))));
  app.get('/patient/sw.js', (req, res, next) => { res.set('Service-Worker-Allowed', '/patient/'); next(); });
  app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
  app.get('/', (req, res) => res.redirect('/clinic/'));

  // ---------------------------------------------------------------- errors
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on the server' : err.message, ...(err.extra || {}) });
  });

  return app;
}

function lanUrls(port) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(`http://${ni.address}:${port}`);
    }
  }
  return out;
}

module.exports = { createApp };

if (require.main === module) {
  const db = dbm.open();
  if (dbm.isEmpty(db)) { seed(db); console.log('First run: loaded demo data.'); }
  const port = Number(process.env.PORT) || 3000;
  createApp(db).listen(port, '0.0.0.0', async () => {
    const lan = lanUrls(port);
    console.log('\n  Ma\'ak — معك\n');
    console.log(`  Clinic (laptop):   http://localhost:${port}/clinic/`);
    console.log(`  Patient (laptop):  http://localhost:${port}/patient/`);
    if (lan.length) {
      console.log(`  Patient (phone):   ${lan[0]}/patient/   (same Wi-Fi)`);
      for (const u of lan.slice(1)) console.log(`                     ${u}/patient/`);
      console.log('\n  Scan to open the patient app on a phone:\n');
      console.log(await QRCode.toString(`${lan[0]}/patient/`, { type: 'terminal', small: true }));
    } else {
      console.log('  No network found — everything still works on this laptop.\n');
    }
    console.log('  Ctrl+C to stop.\n');
  });
}
