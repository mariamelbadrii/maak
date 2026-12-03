'use strict';
// Ma'ak server: REST API + the two front ends + a read-only database explorer.
//
//   /            landing page with links to everything
//   /clinic/     clinic app (front desk + doctor), desktop
//   /patient/    patient app, installable PWA
//   /api         back end (JSON); /api lists every endpoint
//   /db          database explorer (examiner login, read-only)
//
// Who you are comes from your login session, never from the URL. What a clinic
// may read is decided in SQL, in access.js.

require('./time'); // sets clinic time zone before anything reads the clock
const path = require('path');
const os = require('os');
const express = require('express');
const QRCode = require('qrcode');

const dbm = require('./db');
const { seed, STAFF, PATIENTS, STAFF_PASSWORD, PATIENT_PIN } = require('./seed');
const access = require('./access');
const auth = require('./auth');
const explorer = require('./explorer');
const { ymd, stamp, addDays } = require('./time');

const HAS_ARABIC = /[؀-ۿݐ-ݿ]/;
const CANCEL_REASONS = ['Patient request', 'Patient did not attend', 'Doctor unavailable', 'Rescheduled', 'Clinic closed', 'Other'];
const REPO_URL = 'https://github.com/mariamelbadrii/maak';

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const bad = (msg, extra) => new HttpError(400, msg, extra);
const str = (v) => (v === undefined || v === null ? '' : String(v)).trim();
const opt = (v) => str(v) || null;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const isStamp = (s) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s);
const toMin = (s) => Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));

function createApp(db, { demo = process.env.DEMO_ACCOUNTS !== '0' } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true); // behind Render / Hugging Face: use the public https host for links and QR codes
  app.use(express.json({ limit: '200kb' }));
  const ROUTES = []; // for the /api index page
  const route = (method, p, roleNote, desc, ...handlers) => {
    ROUTES.push({ method: method.toUpperCase(), path: p, role: roleNote, desc });
    app[method](p, ...handlers);
  };

  // ---------------------------------------------------------------- session
  app.use('/api', async (req, res, next) => {
    const h = req.get('authorization') || '';
    req.token = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
    req.user = await auth.userForToken(db, req.token);
    next();
  });
  const need = (...roles) => (req, res, next) => {
    if (!req.user) throw new HttpError(401, 'Please sign in', { code: 'auth' });
    if (!roles.includes(req.user.role)) throw new HttpError(403, 'This account cannot do that', { code: 'role' });
    next();
  };
  const staff = need('assistant', 'doctor');
  const patientOnly = need('patient');

  // ---------------------------------------------------------------- helpers
  const getClinic = (id) => db.get('SELECT * FROM clinic WHERE clinic_id = @id', { id });
  const getPatient = (id) => db.get('SELECT * FROM patient WHERE patient_id = @id', { id: Number(id) || 0 });

  async function visiblePatient(clinicId, patientId) {
    const p = await getPatient(patientId);
    if (!p || !(await access.clinicCanSeePatient(db, clinicId, p.patient_id))) {
      throw new HttpError(403, 'This clinic has no access to that patient', { code: 'no_access' });
    }
    return p;
  }
  async function doctorOf(clinicId, doctorId) {
    const d = await db.get('SELECT * FROM doctor WHERE doctor_id = @d AND clinic_id = @c', { d: Number(doctorId) || 0, c: clinicId });
    if (!d) throw bad('Choose a doctor from this clinic');
    return d;
  }
  async function createPatient(t, clinicId, body) {
    const name = str(body.name), phone = str(body.phone), dob = opt(body.date_of_birth), sex = opt(body.sex);
    if (!name) throw bad('Name is required');
    if (auth.digits(phone).length < 6) throw bad('Phone number looks too short');
    if (dob && (!isDate(dob) || dob > ymd())) throw bad('Date of birth is not valid');
    if (sex && !['F', 'M'].includes(sex)) throw bad('Sex must be F or M');
    const r = await t.run(`INSERT INTO patient (name, name_ar, phone, date_of_birth, sex, home_clinic_id)
                           VALUES (@name, @ar, @phone, @dob, @sex, @clinic) RETURNING *`,
    { name, ar: HAS_ARABIC.test(name) ? name : null, phone, dob, sex, clinic: clinicId });
    const patient = r.rows[0];
    const pin = await auth.issuePatientPin(t, patient);
    return { patient, pin };
  }
  // US-1.1: a slot that is taken cannot be booked again (cancelled ones free it).
  async function clash(t, clinicId, doctorId, startsAt, duration, exceptId) {
    const s1 = toMin(startsAt), e1 = s1 + duration;
    const rows = await t.all(`
      SELECT a.starts_at, a.duration_min, p.name FROM appointment a JOIN patient p ON p.patient_id = a.patient_id
      WHERE a.clinic_id = @c AND a.doctor_id = @d AND substr(a.starts_at, 1, 10) = @day
        AND a.status <> 'cancelled' AND a.appointment_id <> @x`,
    { c: clinicId, d: doctorId, day: startsAt.slice(0, 10), x: exceptId || 0 });
    return rows.find((a) => { const s2 = toMin(a.starts_at); return s1 < s2 + a.duration_min && s2 < e1; });
  }

  // ================================================================ PUBLIC
  route('get', '/api/health', 'public', 'Liveness check and database engine.', async (req, res) => {
    await db.get('SELECT 1 AS ok');
    res.json({ ok: true, engine: db.engine, time: stamp() });
  });

  route('get', '/api/demo-accounts', 'public', 'Demo logins shown on the sign-in pages.', async (req, res) => {
    if (!demo) return res.json({ staff: [], patients: [] });
    const clinics = await db.all('SELECT clinic_id, name FROM clinic');
    const cname = (id) => clinics.find((c) => c.clinic_id === id)?.name || '';
    const staffRows = await db.all(`SELECT username, role, display_name, clinic_id FROM user_account WHERE role IN ('assistant','doctor') ORDER BY clinic_id, role, username`);
    const pats = await db.all(`SELECT p.patient_id, p.name, p.name_ar, p.phone FROM patient p
                               JOIN user_account u ON u.patient_id = p.patient_id ORDER BY p.patient_id LIMIT 12`);
    res.json({
      password: STAFF_PASSWORD, pin: PATIENT_PIN,
      staff: staffRows.map((u) => ({ ...u, clinic_name: cname(u.clinic_id) })),
      patients: pats.filter((p) => p.patient_id <= PATIENTS.length),
    });
  });

  route('post', '/api/auth/login', 'public', 'Sign in. Staff: {username, password}. Patient: {phone, pin}. Returns a bearer token.', async (req, res) => {
    const b = req.body || {};
    const user = b.phone !== undefined ? await auth.loginPatient(db, b.phone, b.pin) : await auth.loginStaff(db, b.username, b.password);
    if (!user || user.role === 'examiner') {
      throw new HttpError(401, b.phone !== undefined ? 'Phone number or PIN is wrong' : 'Username or password is wrong', { code: 'bad_login' });
    }
    const token = await auth.createSession(db, user.user_id);
    res.json({ token, user: { role: user.role, display_name: user.display_name } });
  });

  route('post', '/api/auth/logout', 'signed in', 'End this session.', async (req, res) => {
    if (req.token) await db.run('DELETE FROM user_session WHERE token = @t', { t: req.token });
    res.json({ ok: true });
  });

  route('get', '/api/auth/me', 'signed in', 'Who am I: user, and my clinic (with doctors) or my patient record header.', async (req, res) => {
    if (!req.user) throw new HttpError(401, 'Please sign in', { code: 'auth' });
    const u = req.user;
    const out = { user: u };
    if (u.clinic_id) {
      out.clinic = await getClinic(u.clinic_id);
      out.clinic.doctors = await db.all('SELECT * FROM doctor WHERE clinic_id = @c ORDER BY doctor_id', { c: u.clinic_id });
    }
    if (u.patient_id) out.patient = await getPatient(u.patient_id);
    res.json(out);
  });

  // ================================================================ CLINIC
  route('get', '/api/clinic/appointments', 'clinic staff', 'Day view: appointments of my clinic on ?date=YYYY-MM-DD, cancelled ones included.', staff, async (req, res) => {
    const date = isDate(str(req.query.date)) ? str(req.query.date) : ymd();
    res.json(await db.all(`
      SELECT a.*, p.name AS patient_name, p.name_ar AS patient_name_ar, p.phone AS patient_phone
      FROM appointment a JOIN patient p ON p.patient_id = a.patient_id
      WHERE a.clinic_id = @c AND substr(a.starts_at, 1, 10) = @date
      ORDER BY a.starts_at, a.appointment_id`, { c: req.user.clinic_id, date }));
  });

  route('post', '/api/clinic/appointments', 'clinic staff', 'Book (or add a walk-in). Accepts patient_id, or new_patient {name, phone, date_of_birth, sex}.', staff, async (req, res) => {
    const c = req.user.clinic_id;
    const b = req.body || {};
    const startsAt = str(b.starts_at);
    const duration = Number(b.duration_min) || 15;
    const status = b.status === 'walk_in' ? 'walk_in' : 'booked';
    if (!isStamp(startsAt)) throw bad('Choose a date and time');
    if (duration < 5 || duration > 240) throw bad('Duration must be between 5 and 240 minutes');
    const doc = await doctorOf(c, b.doctor_id);
    const known = b.new_patient ? null : await visiblePatient(c, b.patient_id);
    const out = await db.tx(async (t) => {
      const taken = await clash(t, c, doc.doctor_id, startsAt, duration);
      if (taken) throw new HttpError(409, `That slot is taken: ${doc.name} has ${taken.name} at ${taken.starts_at.slice(11)}`, { code: 'taken' });
      let patient, pin = null;
      if (b.new_patient) ({ patient, pin } = await createPatient(t, c, b.new_patient));
      else patient = known;
      const r = await t.run(`INSERT INTO appointment (patient_id, doctor_id, clinic_id, starts_at, duration_min, reason, status)
                             VALUES (@p, @d, @c, @s, @dur, @reason, @status) RETURNING *`,
      { p: patient.patient_id, d: doc.doctor_id, c, s: startsAt, dur: duration, reason: opt(b.reason), status });
      return { appointment: r.rows[0], patient, pin };
    });
    res.status(201).json(out);
  });

  route('patch', '/api/clinic/appointments/:id', 'clinic staff', 'Reschedule, change status, or cancel (cancel needs cancel_reason).', staff, async (req, res) => {
    const c = req.user.clinic_id;
    const a = await db.get('SELECT * FROM appointment WHERE appointment_id = @id AND clinic_id = @c', { id: Number(req.params.id) || 0, c });
    if (!a) throw new HttpError(404, 'Appointment not found');
    const b = req.body || {};
    const next = {
      starts_at: b.starts_at !== undefined ? str(b.starts_at) : a.starts_at,
      doctor_id: b.doctor_id !== undefined ? (await doctorOf(c, b.doctor_id)).doctor_id : a.doctor_id,
      duration_min: b.duration_min !== undefined ? Number(b.duration_min) : a.duration_min,
      reason: b.reason !== undefined ? opt(b.reason) : a.reason,
      status: b.status !== undefined ? str(b.status) : a.status,
      cancel_reason: a.cancel_reason, cancelled_by: a.cancelled_by, cancelled_at: a.cancelled_at,
    };
    if (!isStamp(next.starts_at)) throw bad('Choose a date and time');
    if (!['booked', 'cancelled', 'completed', 'walk_in'].includes(next.status)) throw bad('Unknown status');
    if (!(next.duration_min >= 5 && next.duration_min <= 240)) throw bad('Duration must be between 5 and 240 minutes');
    if (next.status === 'cancelled' && a.status !== 'cancelled') {
      if (!CANCEL_REASONS.includes(str(b.cancel_reason))) throw bad('Choose a reason for cancelling');
      Object.assign(next, { cancel_reason: str(b.cancel_reason), cancelled_by: req.user.display_name, cancelled_at: stamp() });
    }
    if (next.status !== 'cancelled') Object.assign(next, { cancel_reason: null, cancelled_by: null, cancelled_at: null });
    const updated = await db.tx(async (t) => {
      if (next.status !== 'cancelled') {
        const taken = await clash(t, c, next.doctor_id, next.starts_at, next.duration_min, a.appointment_id);
        if (taken) throw new HttpError(409, `That slot is taken: ${taken.name} at ${taken.starts_at.slice(11)}`, { code: 'taken' });
      }
      return (await t.run(`UPDATE appointment SET starts_at=@starts_at, doctor_id=@doctor_id, duration_min=@duration_min, reason=@reason,
                           status=@status, cancel_reason=@cancel_reason, cancelled_by=@cancelled_by, cancelled_at=@cancelled_at
                           WHERE appointment_id=@id RETURNING *`, { ...next, id: a.appointment_id })).rows[0];
    });
    res.json(updated);
  });

  route('get', '/api/clinic/patients', 'clinic staff', 'Search ?q= — 3+ letters of a name (Arabic or English) or 3+ digits of a phone. Only patients my clinic knows.', staff, async (req, res) => {
    const q = str(req.query.q);
    const dg = auth.digits(q);
    const isPhone = dg.length >= 3 && dg.length >= q.replace(/\s/g, '').length - 1;
    if (!isPhone && q.length < 3) return res.json([]);
    res.json(await db.all(`
      SELECT p.*, (SELECT MAX(visit_date) FROM visit v WHERE v.patient_id = p.patient_id AND v.clinic_id = @clinic) AS last_visit
      FROM patient p
      WHERE ${access.KNOWS_PATIENT}
        AND ( ${isPhone ? "regexp_replace(p.phone, '\\D', '', 'g') LIKE @digits" : '(p.name ILIKE @like OR p.name_ar ILIKE @like)'} )
      ORDER BY p.name LIMIT 20`, { clinic: req.user.clinic_id, like: `%${q}%`, digits: `%${dg}%` }));
  });

  route('post', '/api/clinic/patients', 'clinic staff', 'Register a patient in four fields. Returns the patient and their app PIN (shown once).', staff, async (req, res) => {
    res.status(201).json(await db.tx((t) => createPatient(t, req.user.clinic_id, req.body || {})));
  });

  route('get', '/api/clinic/patients/:id', 'clinic staff', 'A patient’s record as my clinic may see it. Logged for the patient (NFR-4) unless ?poll=1.', staff, async (req, res) => {
    const c = req.user.clinic_id;
    const p = await visiblePatient(c, req.params.id);
    if (!req.query.poll) await access.logAccess(db, { patientId: p.patient_id, clinicId: c, userId: req.user.user_id, action: 'opened_record' });
    const appointments = await db.all(`
      SELECT a.*, d.name AS doctor_name FROM appointment a JOIN doctor d ON d.doctor_id = a.doctor_id
      WHERE a.patient_id = @p AND a.clinic_id = @c AND a.starts_at >= @from AND a.status IN ('booked', 'walk_in')
      ORDER BY a.starts_at`, { p: p.patient_id, c, from: `${ymd()} 00:00` });
    res.json({
      patient: { ...p, home_clinic_name: (await getClinic(p.home_clinic_id)).name },
      access: { via_grant: !!(await access.activeGrantSince(db, c, p.patient_id)), since: await access.activeGrantSince(db, c, p.patient_id) },
      visits: await access.visitsForClinic(db, c, p.patient_id),
      appointments,
    });
  });

  route('post', '/api/clinic/patients/:id/pin', 'clinic staff', 'Issue a new patient-app PIN (e.g. the patient forgot it).', staff, async (req, res) => {
    const p = await visiblePatient(req.user.clinic_id, req.params.id);
    res.json({ pin: await auth.issuePatientPin(db, p), phone: p.phone });
  });

  route('post', '/api/clinic/patients/:id/visits', 'doctor', 'Write a visit with prescription lines and an optional follow-up date.', need('doctor'), async (req, res) => {
    const c = req.user.clinic_id;
    const p = await visiblePatient(c, req.params.id);
    const b = req.body || {};
    const doc = await doctorOf(c, req.user.doctor_id); // a doctor writes their own visits
    const visitDate = isDate(str(b.visit_date)) ? str(b.visit_date) : ymd();
    if (visitDate > ymd()) throw bad('A visit cannot be in the future');
    const followUp = opt(b.follow_up_due);
    if (followUp && (!isDate(followUp) || followUp <= visitDate)) throw bad('Follow-up date must be after the visit');
    const lines = (Array.isArray(b.prescriptions) ? b.prescriptions : [])
      .map((r) => ({ drug: str(r.drug), dose: opt(r.dose), frequency: opt(r.frequency), days: str(r.days) ? Number(r.days) : null }))
      .filter((r) => r.drug || r.dose || r.frequency || r.days);
    for (const r of lines) {
      if (!r.drug) throw bad('Each prescription line needs a drug name');
      if (r.days !== null && !(Number.isInteger(r.days) && r.days > 0 && r.days <= 365)) throw bad(`Days for ${r.drug} must be a whole number from 1 to 365`);
    }
    if (![b.complaint, b.diagnosis, b.shareable_summary, b.private_note].some((x) => str(x))) throw bad('The visit is empty');

    const visitId = await db.tx(async (t) => {
      const v = (await t.run(`
        INSERT INTO visit (patient_id, clinic_id, doctor_id, visit_date, complaint, diagnosis, private_note, shareable_summary, follow_up_due)
        VALUES (@p, @c, @d, @date, @complaint, @diagnosis, @private_note, @summary, @fu) RETURNING visit_id`,
      { p: p.patient_id, c, d: doc.doctor_id, date: visitDate, complaint: opt(b.complaint), diagnosis: opt(b.diagnosis),
        private_note: opt(b.private_note), summary: opt(b.shareable_summary), fu: followUp })).rows[0].visit_id;
      for (const r of lines) {
        await t.run('INSERT INTO prescription (visit_id, drug, dose, frequency, days) VALUES (@v, @drug, @dose, @frequency, @days)', { v, ...r });
      }
      if (b.appointment_id) {
        await t.run(`UPDATE appointment SET status = 'completed'
                     WHERE appointment_id = @a AND clinic_id = @c AND patient_id = @p AND status <> 'cancelled'`,
        { a: Number(b.appointment_id) || 0, c, p: p.patient_id });
      }
      return v;
    });
    res.status(201).json({ visit_id: visitId });
  });

  route('get', '/api/clinic/visits/:id/print', 'clinic staff', 'One of my clinic’s visits, formatted for a printed prescription (US-3.3).', staff, async (req, res) => {
    const v = await db.get(`
      SELECT v.visit_id, v.visit_date, v.diagnosis, v.follow_up_due, p.name AS patient_name, p.name_ar AS patient_name_ar,
             p.date_of_birth, p.sex, p.phone AS patient_phone, d.name AS doctor_name, d.specialty, c.name AS clinic_name, c.area, c.phone AS clinic_phone
      FROM visit v JOIN patient p ON p.patient_id = v.patient_id JOIN doctor d ON d.doctor_id = v.doctor_id JOIN clinic c ON c.clinic_id = v.clinic_id
      WHERE v.visit_id = @id AND v.clinic_id = @c`, { id: Number(req.params.id) || 0, c: req.user.clinic_id });
    if (!v) throw new HttpError(404, 'Visit not found at this clinic');
    v.prescriptions = await db.all('SELECT drug, dose, frequency, days FROM prescription WHERE visit_id = @v ORDER BY prescription_id', { v: v.visit_id });
    res.json(v);
  });

  route('get', '/api/clinic/followups', 'clinic staff', 'Call list: due this week or overdue, not superseded, no future booking here (US-4.3).', staff, async (req, res) => {
    const today = ymd();
    res.json({
      today, week_end: addDays(today, 6),
      items: await db.all(`
        SELECT v.visit_id, v.patient_id, p.name, p.name_ar, p.phone, v.follow_up_due, v.visit_date,
               COALESCE(v.diagnosis, v.complaint) AS reason, d.name AS doctor_name, fc.called_at, fc.called_by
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
        ORDER BY (fc.called_at IS NOT NULL), v.follow_up_due, p.name`,
      { clinic: req.user.clinic_id, weekEnd: addDays(today, 6), now: stamp() }),
    });
  });

  route('post', '/api/clinic/followups/:visitId/called', 'clinic staff', 'Tick (or untick with {called:false}) a follow-up call.', staff, async (req, res) => {
    const v = await db.get('SELECT visit_id FROM visit WHERE visit_id = @v AND clinic_id = @c', { v: Number(req.params.visitId) || 0, c: req.user.clinic_id });
    if (!v) throw new HttpError(404, 'Follow-up not found');
    if (req.body && req.body.called === false) await db.run('DELETE FROM follow_up_call WHERE visit_id = @v', { v: v.visit_id });
    else {
      await db.run(`INSERT INTO follow_up_call (visit_id, called_at, called_by) VALUES (@v, @at, @by)
                    ON CONFLICT (visit_id) DO UPDATE SET called_at = EXCLUDED.called_at, called_by = EXCLUDED.called_by`,
      { v: v.visit_id, at: stamp(), by: req.user.display_name });
    }
    res.json({ ok: true });
  });

  route('post', '/api/clinic/redeem', 'clinic staff', 'Redeem a patient’s 6-character code for my clinic (US-5.2).', staff, async (req, res) => {
    const c = req.user.clinic_id;
    const r = await access.redeemCode(db, c, req.body && req.body.code);
    if (!r.ok) {
      const msg = {
        invalid: 'Codes are 6 characters, letters and digits (no O, 0, I or 1).',
        not_found: 'No such code. Check it with the patient.',
        already_used: 'This code has already been used. Ask the patient for a new one.',
        revoked: 'The patient cancelled this code.',
      }[r.reason];
      throw new HttpError(r.reason === 'invalid' ? 400 : 409, msg, { code: r.reason });
    }
    await access.logAccess(db, { patientId: r.grant.patient_id, clinicId: c, userId: req.user.user_id, action: 'redeemed_code' });
    const p = await getPatient(r.grant.patient_id);
    res.json({ patient_id: p.patient_id, name: p.name, name_ar: p.name_ar });
  });

  route('get', '/api/clinic/connect', 'clinic staff', 'Address and QR code for opening the patient app on a phone.', staff, async (req, res) => {
    const base = publicBase(req);
    const url = `${base}/patient/`;
    res.json({ url, svg: await QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#12403f', light: '#ffffff' } }) });
  });

  // ================================================================ PATIENT
  route('get', '/api/me/record', 'patient', 'My visits (never a private note), upcoming appointments and follow-ups.', patientOnly, async (req, res) => {
    const pid = req.user.patient_id;
    const p = await getPatient(pid);
    const visits = await access.visitsForPatient(db, pid);
    const appointments = await db.all(`
      SELECT a.appointment_id, a.starts_at, a.reason, a.status, a.clinic_id, c.name AS clinic_name, c.phone AS clinic_phone, d.name AS doctor_name
      FROM appointment a JOIN clinic c ON c.clinic_id = a.clinic_id JOIN doctor d ON d.doctor_id = a.doctor_id
      WHERE a.patient_id = @p AND a.status = 'booked' AND a.starts_at >= @now ORDER BY a.starts_at`, { p: pid, now: stamp() });
    const latest = new Map();
    for (const v of visits) if (!latest.has(v.clinic_id)) latest.set(v.clinic_id, v);
    const followups = [...latest.values()].filter((v) => v.follow_up_due).map((v) => ({
      visit_id: v.visit_id, due: v.follow_up_due, clinic_id: v.clinic_id, clinic_name: v.clinic_name, clinic_phone: v.clinic_phone,
      doctor_name: v.doctor_name, reason: v.diagnosis, visit_date: v.visit_date,
      booked: appointments.find((a) => a.clinic_id === v.clinic_id && a.starts_at.slice(0, 10) > v.visit_date) || null,
    })).sort((a, b) => a.due.localeCompare(b.due));
    res.json({ patient: p, today: ymd(), visits, appointments, followups });
  });

  route('get', '/api/me/access', 'patient', 'Clinics holding access, unused codes, revoked grants and the access log.', patientOnly, async (req, res) => {
    res.json(await access.accessForPatient(db, req.user.patient_id));
  });
  route('post', '/api/me/codes', 'patient', 'Generate a new one-time access code.', patientOnly, async (req, res) => {
    res.status(201).json(await access.issueCode(db, req.user.patient_id));
  });
  route('post', '/api/me/codes/:grantId/cancel', 'patient', 'Cancel a code nobody has used yet.', patientOnly, async (req, res) => {
    res.json({ cancelled: await access.cancelCode(db, req.user.patient_id, Number(req.params.grantId) || 0) });
  });
  route('post', '/api/me/access/:clinicId/revoke', 'patient', 'Revoke a clinic’s access. It keeps only the visits it wrote.', patientOnly, async (req, res) => {
    res.json({ revoked: await access.revokeClinic(db, req.user.patient_id, Number(req.params.clinicId) || 0) });
  });

  // ================================================================ API index (the "back end" link)
  app.get(['/api', '/api/'], (req, res) => res.type('html').send(apiIndex(ROUTES, publicBase(req))));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // ================================================================ database explorer
  app.use('/db', explorer.router(db, { onReset: () => seed(db) }));

  // ================================================================ front ends
  app.use('/vendor/plex', express.static(path.dirname(require.resolve('@fontsource/ibm-plex-sans-arabic/package.json')), { maxAge: '30d' }));
  app.get('/patient/sw.js', (req, res, next) => { res.set('Service-Worker-Allowed', '/patient/'); next(); });
  app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
  app.get('/', (req, res) => res.type('html').send(landing(publicBase(req))));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on the server' : err.message, ...(err.extra || {}) });
  });

  return app;
}

function publicBase(req) {
  if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL.replace(/\/$/, '');
  const host = req.get('host') || 'localhost:3000';
  if (/^(localhost|127\.)/.test(host)) {
    const lan = lanUrls(host.split(':')[1] || 3000)[0];
    if (lan) return lan;
  }
  return `${req.protocol}://${host}`;
}

function lanUrls(port) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) if (ni.family === 'IPv4' && !ni.internal) out.push(`http://${ni.address}:${port}`);
  }
  return out;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAGE_CSS = `<link rel="stylesheet" href="/shared.css"><style>
  body{max-width:980px;margin:0 auto;padding:40px 24px 80px} h1{font-size:30px;margin:18px 0 6px}
  .lead{color:var(--ink-2);font-size:18px;max-width:720px} .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:16px;margin:28px 0}
  .tile{display:block;padding:20px;text-decoration:none;color:inherit} .tile b{display:block;font-size:18px;color:var(--teal-ink);margin-bottom:4px}
  .tile code,.mono{font-size:14px;color:var(--muted);word-break:break-all} table{width:100%;border-collapse:collapse;font-size:15px}
  th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top} th{font-size:13px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
  .m{font-weight:700;font-size:13px;padding:2px 8px;border-radius:6px;background:var(--teal-soft);color:var(--teal-ink)} .m.POST{background:#fbf0dc;color:#7a4c0c} .m.PATCH{background:#eeeaf6;color:#5b4592}
</style>`;

function landing(base) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Ma'ak — معك</title><link rel="icon" href="/patient/icons/icon-192.png">${PAGE_CSS}</head><body>
  <a class="brand" href="/"><span class="mark">معك</span><span>Ma'ak</span></a>
  <h1>Clinic appointments and a patient record that travels with the patient</h1>
  <p class="lead">A working application: a PostgreSQL database, a REST back end with real logins, and two front ends. Every link below is live.</p>
  <div class="tiles">
    <a class="card tile" href="/clinic/"><b>Clinic app →</b>Front desk and doctor: day view, records, visit notes, follow-up calls, redeem a code.<br><code>${esc(base)}/clinic/</code></a>
    <a class="card tile" href="/patient/"><b>Patient app →</b>Phone-first, installable: my record, follow-ups, access codes, revoke.<br><code>${esc(base)}/patient/</code></a>
    <a class="card tile" href="/api"><b>Back end (API) →</b>Every endpoint, its method and who may call it.<br><code>${esc(base)}/api</code></a>
    <a class="card tile" href="/db"><b>Database →</b>Browse every table, its keys and rows, and run read-only SQL.<br><code>${esc(base)}/db</code></a>
    <a class="card tile" href="${REPO_URL}"><b>Source code →</b>Schema, server, access rule and tests on GitHub.<br><code>${REPO_URL}</code></a>
  </div>
  <h2>Demo logins</h2>
  <table class="card" style="margin-top:12px"><tr><th>Who</th><th>Sign in with</th></tr>
  ${STAFF.filter((s) => s[1] !== 'examiner').map(([u, role, name]) => `<tr><td>${esc(name)} <span class="muted">— ${role}, ${u.startsWith('nile') ? 'Nile Family Clinic' : 'Shams Cardiology Centre'}</span></td><td><code>${u}</code> / <code>${STAFF_PASSWORD}</code></td></tr>`).join('')}
  <tr><td>Any demo patient (e.g. Ahmed Samir)</td><td>phone <code>0100 214 7781</code> + PIN <code>${PATIENT_PIN}</code></td></tr>
  <tr><td>Database explorer</td><td><code>examiner</code> / <code>${STAFF_PASSWORD}</code></td></tr></table>
  <p class="muted small" style="margin-top:14px">New patients registered at a clinic get their own PIN, shown to the receptionist once.</p>
  </body></html>`;
}

function apiIndex(routes, base) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Ma'ak API</title><link rel="icon" href="/patient/icons/icon-192.png">${PAGE_CSS}</head><body>
  <a class="brand" href="/"><span class="mark">معك</span><span>Ma'ak</span></a>
  <h1>Back end — REST API</h1>
  <p class="lead">Node.js + Express over PostgreSQL. JSON in, JSON out. Sign in with <code>POST /api/auth/login</code> and send the token as
  <code>Authorization: Bearer &lt;token&gt;</code>. The clinic or patient you act as comes from the token — never from the URL.</p>
  <p style="margin-top:12px">Try it now: <a href="/api/health">${esc(base)}/api/health</a></p>
  <table class="card" style="margin-top:20px"><tr><th>Method</th><th>Path</th><th>Who</th><th>What it does</th></tr>
  ${routes.map((r) => `<tr><td><span class="m ${r.method}">${r.method}</span></td><td class="mono">${esc(r.path)}</td><td>${esc(r.role)}</td><td>${esc(r.desc)}</td></tr>`).join('')}
  </table></body></html>`;
}

module.exports = { createApp };

if (require.main === module) {
  (async () => {
    const db = await dbm.open();
    if (await dbm.isEmpty(db)) { await seed(db); console.log('First run: loaded demo data.'); }
    const port = Number(process.env.PORT) || 3000;
    createApp(db).listen(port, '0.0.0.0', async () => {
      const lan = lanUrls(port);
      console.log(`\n  Ma'ak — معك   (database: ${db.engine})\n`);
      console.log(`  Open:   http://localhost:${port}/`);
      if (!process.env.RENDER && lan.length) {
        console.log(`  Phone:  ${lan[0]}/patient/   (same Wi-Fi)\n`);
        console.log(await QRCode.toString(`${lan[0]}/patient/`, { type: 'terminal', small: true }));
      }
      console.log('  Ctrl+C to stop.\n');
    });
  })().catch((e) => { console.error(e); process.exit(1); });
}
