'use strict';
// Ma'ak server: REST API + the two front ends + a read-only database explorer.
//
//   /            landing page with links to everything
//   /clinic/     clinic app (front desk + doctor), desktop-first
//   /patient/    patient app, mobile-first installable PWA
//   /api         back end (JSON); /api lists every endpoint
//   /db          database explorer (examiner login, read-only)
//
// Every signed-in request runs in ONE database transaction as the restricted role maak_app
// with the user's id set (db.as). Row Level Security in schema.sql decides what is visible.
// The checks in this file are a second line; the database is the first.

require('./time'); // sets clinic time zone before anything reads the clock
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');

const dbm = require('./db');
const { seed, STAFF, PATIENTS, PASSWORD } = require('./seed');
const { topUpSeason } = require('./seed-season');
const { loadReference, allergyMatches, ingredientList } = require('./reference-clinical');
const auth = require('./auth');
const explorer = require('./explorer');
const { ymd, stamp, addDays } = require('./time');

const HAS_ARABIC = /[؀-ۿݐ-ݿ]/;
const CANCEL_REASONS = ['Patient request', 'Patient did not attend', 'Doctor unavailable', 'Rescheduled', 'Clinic closed', 'Other'];
const ROUTES = ['Oral', 'Sublingual', 'Inhaled', 'Topical', 'Eye drops', 'Ear drops', 'Nasal', 'Rectal', 'Subcutaneous', 'Intramuscular', 'Intravenous', 'Other'];
const FU_STATUSES = ['open', 'no_answer', 'reached', 'declined', 'rebooked'];
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_MINUTES = 10;
const SHARE_CATEGORIES = ['visits', 'prescriptions', 'orders', 'results', 'profile'];  // what a patient can share with a clinic
const REPO_URL = 'https://github.com/mariamelbadrii/maak';

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const bad = (msg, ar, code) => new HttpError(400, msg, { ar, code });
const notFound = (en, ar) => new HttpError(404, en, { code: 'not_found', ar });
const str = (v, max = 4000) => (v === undefined || v === null ? '' : String(v)).trim().slice(0, max);
const opt = (v, max) => str(v, max) || null;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isStamp = (s) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s);
const toMin = (s) => Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));
const id = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const tsLocal = (col) => `to_char(${col} AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')`;

function newCode() {
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return s;
}

function createApp(db, { demo = process.env.DEMO_ACCOUNTS !== '0' } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true); // behind Vercel / Render: use the public https host for links and QR codes
  app.use(express.json({ limit: '200kb' }));
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' });
    if (req.path.startsWith('/api')) res.set('Cache-Control', 'no-store');
    next();
  });

  // ---------------------------------------------------------------- routing with RLS
  const INDEX = []; // for the /api index page
  // who: 'public' | 'signed in' | array of roles.
  // A handler gets (req, t) where t runs SQL as the signed-in user under Row Level Security.
  function route(method, p, who, desc, handler) {
    const label = Array.isArray(who) ? who.map((w) => (w === 'assistant' ? 'front desk' : w)).join(', ') : who;
    INDEX.push({ method: method.toUpperCase(), path: p, who: label, desc });
    app[method](p, async (req, res) => {
      let out;
      if (who === 'public') out = await handler(req, db);
      else if (who === 'admin') {
        // Platform admin work crosses clinics by nature (creating a clinic and its first accounts), so it
        // runs with the server's own rights, in one transaction, only after the account's role is checked.
        if (!req.user) throw new HttpError(401, 'Please sign in', { code: 'auth', ar: 'يرجى تسجيل الدخول' });
        if (req.user.role !== 'admin') throw new HttpError(403, 'Only the Ma\'ak platform admin can do this', { code: 'role', ar: 'هذه العملية لمسؤول منصة معك فقط' });
        out = await db.tx((t) => handler(req, t));
      } else {
        if (!req.user) throw new HttpError(401, 'Please sign in', { code: 'auth', ar: 'يرجى تسجيل الدخول' });
        if (Array.isArray(who) && !who.includes(req.user.role)) {
          throw new HttpError(403, 'Your account cannot do this', { code: 'role', ar: 'حسابك لا يملك هذه الصلاحية' });
        }
        out = await db.as(req.user.user_id, (t) => handler(req, t));
      }
      // A handler may RETURN an HttpError: the transaction commits (e.g. a failed code attempt is
      // recorded for rate limiting) and the error is sent after.
      if (out instanceof HttpError) throw out;
      if (out && out.__binary) {
        // Images: the verified type only, never sniffed by the browser, never cached.
        res.set({ 'Content-Type': out.__binary.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
          'Content-Disposition': 'inline', 'Content-Security-Policy': "default-src 'none'; sandbox" });
        return res.send(out.__binary.bytes);
      }
      if (out && out.__status) res.status(out.__status).json(out.body);
      else res.json(out === undefined ? { ok: true } : out);
    });
  }
  const created = (body) => ({ __status: 201, body });
  const STAFF_ROLES = ['assistant', 'doctor'];

  // Image uploads only: raw bytes up to 3 MB on this one path, so the global JSON limit stays tight
  // and nothing is base64-inflated.
  // Route names used in the project brief, mapped onto the routes that implement them.
  app.use((req, res, next) => {
    if (req.method === 'POST' && req.path === '/api/me/password') req.url = '/api/auth/password';
    else if (req.method === 'PATCH' && /^\/api\/appointments\/\d+\/move$/.test(req.path)) req.url = req.url.replace(/^\/api\/appointments\/(\d+)\/move/, '/api/clinic/appointments/$1');
    else if (req.method === 'GET' && req.path === '/api/me/record.pdf') return res.redirect(302, '/patient/record.html');
    next();
  });
  app.use('/api/orders/:id/media', express.raw({ type: ['image/jpeg', 'image/png'], limit: '3mb' }));

  app.use('/api', async (req, res, next) => {
    const h = req.get('authorization') || '';
    req.token = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
    req.user = await auth.userForToken(db, req.token);
    next();
  });

  // ---------------------------------------------------------------- helpers (all run as the user)
  async function patientOr403(t, pid) {
    const p = await t.get('SELECT * FROM patient WHERE patient_id = @p', { p: id(pid) });
    if (!p) throw new HttpError(403, 'This clinic has no access to that patient', { code: 'no_access', ar: 'لا تملك هذه العيادة صلاحية الوصول إلى هذا المريض' });
    return p;
  }
  // Who may issue a patient's app login: the home clinic's front desk or clinic administrator, while the
  // patient's relationship with that clinic is live. Checked again inside maak_issue_patient_login.
  async function accountKeeper(t, p) {
    const r = await t.get(`SELECT maak_home(@p) AS home, (maak_role() = 'assistant' OR maak_is_clinic_admin()) AS desk`, { p: p.patient_id });
    return { home: !!r.home, may: !!(r.home && r.desk) };
  }
  async function assertAccountKeeper(t, p) {
    const k = await accountKeeper(t, p);
    if (!k.home) {
      throw new HttpError(403, 'Only the clinic that registered this patient can issue their app login',
        { code: 'not_home_clinic', ar: 'العيادة التي سجّلت المريض وحدها يمكنها إصدار بيانات دخوله' });
    }
    if (!k.may) {
      throw new HttpError(403, 'The front desk or the clinic administrator issues the patient’s app login',
        { code: 'not_desk', ar: 'يصدر الاستقبال أو مدير العيادة بيانات دخول المريض' });
    }
  }
  async function doctorOf(t, clinicId, doctorId) {
    const d = await t.get('SELECT * FROM doctor WHERE doctor_id = @d AND clinic_id = @c', { d: id(doctorId), c: clinicId });
    if (!d) throw bad('Choose a doctor from this clinic', 'اختر طبيبًا من هذه العيادة');
    return d;
  }
  // US-1.1: a doctor cannot be double-booked. The advisory lock makes two simultaneous
  // bookings for the same doctor wait for each other, so the check below cannot race.
  // ?mine=1 from a doctor narrows a clinic list to that doctor; 0 means the whole clinic.
  const mineDoc = (req) => (req.query.mine === '1' && req.user.role === 'doctor' ? req.user.doctor_id : 0);

  async function assertFree(t, doctor, startsAt, duration, exceptId) {
    await t.run('SELECT pg_advisory_xact_lock(91, @d)', { d: doctor.doctor_id });
    const s1 = toMin(startsAt), e1 = s1 + duration;
    const rows = await t.all(`
      SELECT a.appointment_id, a.starts_at, a.duration_min, p.name FROM appointment a LEFT JOIN patient p ON p.patient_id = a.patient_id
      WHERE a.doctor_id = @d AND substr(a.starts_at, 1, 10) = @day AND a.status IN ('booked', 'checked_in')
        AND a.appointment_id <> @x`, { d: doctor.doctor_id, day: startsAt.slice(0, 10), x: exceptId || 0 });
    const hit = rows.find((a) => { const s2 = toMin(a.starts_at); return s1 < s2 + a.duration_min && s2 < e1; });
    if (hit) {
      throw new HttpError(409, `That time is taken: ${doctor.name} has ${hit.name || 'a patient'} at ${hit.starts_at.slice(11)}`,
        { code: 'taken', ar: `هذا الموعد محجوز: لدى ${doctor.name_ar || doctor.name} مريض في ${hit.starts_at.slice(11)}` });
    }
  }
  const latinDigits = (v) => String(v || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  function readPatientFields(b) {
    const name = str(b.name, 120);
    const phone = str(b.phone, 30);
    const email = str(b.email, 160).toLowerCase() || null;
    const dob = opt(b.date_of_birth, 10);
    const sex = opt(b.sex, 1);
    if (name.length < 2) throw bad('Enter the patient’s full name', 'أدخل الاسم الكامل للمريض');
    if (phone.replace(/\D/g, '').length < 8) throw bad('Enter a phone number with at least 8 digits', 'أدخل رقم هاتف من 8 أرقام على الأقل');
    if (email && !auth.EMAIL.test(email)) throw bad('That email address is not valid', 'البريد الإلكتروني غير صحيح');
    if (dob && (!isDate(dob) || dob > ymd())) throw bad('Date of birth is not valid', 'تاريخ الميلاد غير صحيح');
    if (sex && !['F', 'M'].includes(sex)) throw bad('Sex must be female or male', 'اختر أنثى أو ذكر');
    const nameAr = opt(b.name_ar, 120) || (HAS_ARABIC.test(name) ? name : null);
    // The national number is optional: a patient without one must still be registered.
    const nid = latinDigits(str(b.national_id, 40)).replace(/[\s-]/g, '') || null;
    if (nid && !/^[0-9]{14}$/.test(nid)) throw bad('The national ID has 14 digits', 'الرقم القومي 14 رقمًا');
    return { name, name_ar: nameAr, phone, email, dob, sex, nid };
  }
  // Allergy status: 'recorded' (named below), 'none' (asked, none), 'unknown' (not asked yet).
  const ALLERGY = ['unknown', 'none', 'recorded'];
  async function saveProfile(t, pid, b, who, role) {
    const a = opt(b.allergies, 1000);
    let st = ALLERGY.includes(b.allergy_status) ? b.allergy_status : (a ? 'recorded' : 'unknown');
    const coded = (await t.get('SELECT COUNT(*)::int AS n FROM patient_allergy WHERE patient_id = @p', { p: pid })).n;
    if (st === 'recorded' && !a && !coded) throw bad('Name the allergy, or choose “No known allergies”', 'اكتب نوع الحساسية، أو اختر «لا حساسية معروفة»');
    if (st !== 'recorded' && coded) throw bad('Remove the listed allergies first, then choose this', 'احذف الحساسيات المسجلة أولًا ثم اختر هذا');
    const f = { st, a: st === 'recorded' ? a : null, c: opt(b.chronic_conditions, 1000), m: opt(b.current_medications, 2000), h: opt(b.medical_history, 4000) };
    // The front desk may record allergies and nothing else; the database function enforces it.
    if (role === 'assistant') {
      const ok = (await t.get('SELECT maak_desk_set_allergies(@p, @st, @a, @at, @by) AS ok', { p: pid, st: f.st, a: f.a, at: stamp(), by: who })).ok;
      if (!ok) throw new HttpError(403, 'Not allowed', { code: 'no_access', ar: 'غير مسموح' });
      return;
    }
    await t.run(`INSERT INTO patient_profile (patient_id, allergy_status, allergies, chronic_conditions, current_medications, medical_history, updated_at, updated_by)
                 VALUES (@p, @st, @a, @c, @m, @h, @at, @by)
                 ON CONFLICT (patient_id) DO UPDATE SET allergy_status = EXCLUDED.allergy_status, allergies = EXCLUDED.allergies, chronic_conditions = EXCLUDED.chronic_conditions,
                   current_medications = EXCLUDED.current_medications, medical_history = EXCLUDED.medical_history,
                   updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`, { p: pid, ...f, at: stamp(), by: who });
  }
  // The profile as I may see it: doctors and the patient read the row; the front desk gets allergies
  // only, from maak_profile_allergies(). Row Level Security decides which of the two answers.
  const profileFor = async (t, pid) => {
    const prof = (await t.get('SELECT * FROM patient_profile WHERE patient_id = @p', { p: pid }))
      || (await t.get('SELECT *, true AS allergies_only FROM maak_profile_allergies(@p)', { p: pid })) || null;
    if (prof) prof.coded = await codedFor(t, pid, !prof.allergies_only);
    return prof;
  };
  // The coded entries (round three §3). Row Level Security decides again: the front desk's queries on
  // conditions and medicines return nothing, and they are sent as null so the screen says "not shown"
  // rather than "none".
  async function codedFor(t, pid, clinical) {
    const allergies = await t.all(`SELECT pa.id, pa.allergen_id, pa.free_text, pa.reaction, pa.severity, pa.recorded_at,
                                          ar.label, ar.label_ar, ar.kind
                                   FROM patient_allergy pa LEFT JOIN allergen_ref ar ON ar.allergen_id = pa.allergen_id
                                   WHERE pa.patient_id = @p
                                   ORDER BY CASE pa.severity WHEN 'severe' THEN 0 WHEN 'moderate' THEN 1 ELSE 2 END, pa.id`, { p: pid });
    if (!clinical) return { allergies, conditions: null, medications: null };
    const conditions = await t.all(`SELECT pc.id, pc.condition_id, pc.free_text, pc.since, pc.active, cr.icd10, cr.label, cr.label_ar
                                    FROM patient_condition pc LEFT JOIN condition_ref cr ON cr.condition_id = pc.condition_id
                                    WHERE pc.patient_id = @p ORDER BY pc.active DESC, pc.id`, { p: pid });
    const medications = await t.all(`SELECT pm.id, pm.drug_id, pm.free_text, pm.dose, pm.frequency, pm.started_on, pm.active,
                                            dr.trade_name, dr.ingredients, dr.drug_class
                                     FROM patient_medication pm LEFT JOIN drug_ref dr ON dr.drug_id = pm.drug_id
                                     WHERE pm.patient_id = @p ORDER BY pm.active DESC, pm.id`, { p: pid });
    return { allergies, conditions, medications };
  }
  async function issueLogin(t, patient, email) {
    const password = auth.newPassword();
    const r = await t.get('SELECT maak_issue_patient_login(@p, @e, @h, @n) AS r',
      { p: patient.patient_id, e: email, h: auth.hashPassword(password), n: patient.name });
    if (r.r === 'email_taken') throw new HttpError(409, 'Another account already uses that email', { code: 'email_taken', ar: 'هذا البريد مستخدم لحساب آخر' });
    if (r.r === 'has_login') {
      throw new HttpError(409, 'This patient already has an app login. Only the patient resets it: “Forgot password?” on the sign-in page, or ask Ma’ak support.',
        { code: 'has_login', ar: 'للمريض حساب بالفعل. المريض وحده يعيد ضبطه: "نسيت كلمة المرور؟" في صفحة الدخول، أو يطلب من دعم معك.' });
    }
    if (r.r !== 'ok') throw new HttpError(403, 'Not allowed', { code: 'no_access' });
    return { email, password };
  }

  // Visits as the current user may see them. RLS removes what they may not see.
  async function visitsFor(t, where, params, shellsFor = null) {
    const visits = await t.all(`
      SELECT v.*, c.name AS clinic_name, c.name_ar AS clinic_name_ar, c.phone AS clinic_phone, c.area AS clinic_area, c.address AS clinic_address, c.lat AS clinic_lat, c.lng AS clinic_lng,
             d.name AS doctor_name, d.name_ar AS doctor_name_ar, coalesce(sp.label, d.specialty) AS doctor_specialty, sp.label_ar AS doctor_specialty_ar, d.specialty_id AS doctor_specialty_id,
             vc.complaint, vc.examination, vc.diagnosis, vc.treatment_plan, pn.note AS private_note,
             (vc.visit_id IS NOT NULL) AS has_clinical
      FROM visit v JOIN clinic c ON c.clinic_id = v.clinic_id JOIN doctor d ON d.doctor_id = v.doctor_id LEFT JOIN specialty sp ON sp.specialty_id = d.specialty_id
      LEFT JOIN visit_clinical vc ON vc.visit_id = v.visit_id
      LEFT JOIN visit_private_note pn ON pn.visit_id = v.visit_id
      WHERE ${where} ORDER BY v.visit_date DESC, v.visit_id DESC`, params);
    // A clinic shared prescriptions, orders or results but not consultations: each item still says which
    // consultation it came from (date, clinic, doctor). The summary stays withheld.
    let shells = [];
    if (shellsFor) {
      const seen = new Set(visits.map((v) => v.visit_id));
      shells = (await t.all(`
        SELECT x.visit_id, @p::int AS patient_id, x.clinic_id, x.doctor_id, x.visit_date, 'final' AS status, NULL AS shareable_summary,
               c.name AS clinic_name, c.name_ar AS clinic_name_ar, c.phone AS clinic_phone, c.area AS clinic_area, c.address AS clinic_address, c.lat AS clinic_lat, c.lng AS clinic_lng,
               d.name AS doctor_name, d.name_ar AS doctor_name_ar, coalesce(sp.label, d.specialty) AS doctor_specialty, sp.label_ar AS doctor_specialty_ar, d.specialty_id AS doctor_specialty_id,
               false AS has_clinical, true AS summary_withheld
        FROM maak_shared_visit_context(@p) x JOIN clinic c ON c.clinic_id = x.clinic_id JOIN doctor d ON d.doctor_id = x.doctor_id
        LEFT JOIN specialty sp ON sp.specialty_id = d.specialty_id`, { p: shellsFor })).filter((v) => !seen.has(v.visit_id));
      visits.push(...shells);
      visits.sort((a, b) => (b.visit_date || '').localeCompare(a.visit_date || '') || b.visit_id - a.visit_id);
    }
    if (!visits.length) return visits;
    const ids = { ids: `{${visits.map((v) => v.visit_id).join(',')}}` };
    const rx = await t.all(`SELECT * FROM prescription WHERE visit_id = ANY(@ids::int[]) ORDER BY prescription_id`, ids);
    // Orders, results and images: each table's own RLS decides (a scoped share may show orders but not results).
    const orders = await t.all(`
      SELECT o.*, ot.label AS type_label, ot.label_ar AS type_label_ar, ot.sort AS type_sort,
             r.value AS result_value, r.report AS result_report, r.abnormal AS result_abnormal, r.recorded_on AS result_on,
             (r.order_id IS NOT NULL) AS has_result
      FROM clinic_order o JOIN order_type ot ON ot.code = o.type_code LEFT JOIN order_result r ON r.order_id = o.order_id
      WHERE o.visit_id = ANY(@ids::int[]) ORDER BY ot.sort, o.order_id`, ids);
    const media = orders.length ? await t.all(`
      SELECT attachment_id, order_id, content_type, byte_size, caption, source, ${tsLocal('uploaded_at')} AS uploaded_at
      FROM order_attachment WHERE order_id = ANY(@o::int[]) ORDER BY attachment_id`, { o: `{${orders.map((o) => o.order_id).join(',')}}` }) : [];
    for (const o of orders) o.media = media.filter((m) => m.order_id === o.order_id);
    const vitals = await t.all('SELECT * FROM visit_vitals WHERE visit_id = ANY(@ids::int[])', ids);
    const refs = await t.all(`SELECT r.*, s.label AS specialty, s.label_ar AS specialty_ar FROM referral r JOIN specialty s ON s.specialty_id = r.to_specialty_id
                              WHERE r.visit_id = ANY(@ids::int[]) ORDER BY r.referral_id`, ids);
    for (const v of visits) {
      v.prescriptions = rx.filter((r) => r.visit_id === v.visit_id);
      v.orders = orders.filter((o) => o.visit_id === v.visit_id);
      v.vitals = vitals.find((x) => x.visit_id === v.visit_id) || null;
      v.referrals = refs.filter((r) => r.visit_id === v.visit_id);
    }
    // A shell with nothing the clinic may see is not shown at all.
    return shells.length ? visits.filter((v) => !v.summary_withheld || v.prescriptions.length || v.orders.length) : visits;
  }

  // ================================================================ PUBLIC
  route('get', '/api/health', 'public', 'Liveness check and database engine.', async (req, d) => {
    await d.get('SELECT 1 AS ok');
    return { ok: true, engine: d.engine, schema: dbm.SCHEMA_VERSION, time: stamp() };
  });

  route('get', '/api/demo-accounts', 'public', 'The fictional demo accounts, shown on the sign-in pages.', async () => {
    if (!demo) return { staff: [], patients: [] };
    const clinicName = (c) => (c === 1 ? 'Nile Family Clinic' : c === 2 ? 'Shams Cardiology Centre' : '');
    return {
      password: PASSWORD,
      staff: STAFF.filter((s) => s[1] !== 'examiner').map(([email, role, name, clinic]) => ({ email, role, display_name: name, clinic_name: clinicName(clinic) })),
      patients: PATIENTS.map(([, name, ar, , email]) => ({ email, name, name_ar: ar })),
    };
  });

  route('post', '/api/auth/login', 'public', 'Sign in with {email, password}. Returns a bearer token.', async (req) => {
    const b = req.body || {};
    const user = await auth.login(db, b.email, b.password);
    if (!user || user.role === 'examiner') {
      throw new HttpError(401, 'The email or password is not correct', { code: 'bad_login', ar: 'البريد الإلكتروني أو كلمة المرور غير صحيحة' });
    }
    // "Sign in as": the chosen role must match the account's role in the database.
    if (b.role && b.role !== user.role) {
      if (user.role === 'admin') {
        throw new HttpError(403, 'This is the platform admin account. Sign in on the admin page: /admin/', { code: 'wrong_role', ar: 'هذا حساب مسؤول المنصة. سجّل الدخول من صفحة الإدارة: ‎/admin/' });
      }
      if (b.role === 'admin') {
        throw new HttpError(403, 'This is not a platform admin account. Use the sign-in page: /signin/', { code: 'wrong_role', ar: 'هذا ليس حساب مسؤول المنصة. استخدم صفحة تسجيل الدخول: ‎/signin/' });
      }
      const as = { assistant: ['a front-desk', 'استقبال'], doctor: ['a doctor', 'طبيب'], patient: ['a patient', 'مريض'] }[user.role];
      throw new HttpError(403, `This is ${as[0]} account. Choose "${user.role === 'assistant' ? 'Front desk' : user.role === 'doctor' ? 'Doctor' : 'Patient'}" above and sign in again.`,
        { code: 'wrong_role', ar: `هذا حساب ${as[1]}. اختر النوع الصحيح بالأعلى ثم سجّل الدخول.` });
    }
    if (b.app === 'patient' && user.role !== 'patient') {
      throw new HttpError(403, 'This is a clinic account. Use the clinic app.', { code: 'wrong_app', ar: 'هذا حساب عيادة. استخدم تطبيق العيادة.' });
    }
    if (b.app === 'clinic' && user.role === 'patient') {
      throw new HttpError(403, 'This is a patient account. Use the patient app.', { code: 'wrong_app', ar: 'هذا حساب مريض. استخدم تطبيق المريض.' });
    }
    const token = await auth.createSession(db, user.user_id);
    return { token, user: { role: user.role, display_name: user.display_name } };
  });

  route('post', '/api/auth/password', 'public', 'Change your own password: {current, next}. Signs out your other devices.', async (req) => {
    if (!req.user) throw new HttpError(401, 'Please sign in', { code: 'auth', ar: 'يرجى تسجيل الدخول' });
    const b = req.body || {};
    const next = String(b.next || '');
    if (next.length < 8 || next.length > 200) {
      throw new HttpError(400, 'The new password needs at least 8 characters', { code: 'weak_password', ar: 'كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف' });
    }
    if (!(await auth.login(db, req.user.email, b.current))) {
      throw new HttpError(400, 'Your current password is not correct', { code: 'bad_current', ar: 'كلمة المرور الحالية غير صحيحة' });
    }
    await auth.setPassword(db, req.user.user_id, next, req.token);
  });

  route('post', '/api/auth/logout', 'public', 'End this session (the bearer token stops working).', async (req) => {
    await auth.endSession(db, req.token);
  });

  route('get', '/api/auth/me', 'signed in', 'Who am I: my account, and my clinic (with its doctors) or my patient record header.', async (req, t) => {
    const out = { user: req.user };
    if (req.user.clinic_id) {
      out.clinic = await t.get('SELECT * FROM clinic WHERE clinic_id = @c', { c: req.user.clinic_id });
      out.clinic.doctors = await t.all('SELECT * FROM doctor WHERE clinic_id = @c ORDER BY doctor_id', { c: req.user.clinic_id });
    }
    if (req.user.patient_id) out.patient = await t.get('SELECT * FROM patient WHERE patient_id = @p', { p: req.user.patient_id });
    out.lists = { cancel_reasons: CANCEL_REASONS, routes: ROUTES,
      specialties: await t.all('SELECT specialty_id, code, label, label_ar FROM specialty ORDER BY label'),
      order_types: await t.all('SELECT * FROM order_type ORDER BY sort') };
    // Clinic administrator: a flag beside the role (round four §2). It opens the business screens only.
    if (req.user.clinic_id) out.clinic_admin = out.owner = (await t.get('SELECT maak_is_clinic_admin() AS o')).o;
    out.unread = (await t.get('SELECT count(*)::int AS n FROM notification WHERE read_at IS NULL')).n;
    return out;
  });


  // ================================================================ JOINING — a clinic or hospital applies; the platform verifies
  // Nothing here creates an account. Accounts exist only after a platform admin has checked the
  // facility's Ministry of Health licence, its Medical Syndicate registration and its medical director.
  const FACILITY_TYPES = ['clinic', 'polyclinic', 'centre', 'hospital'];
  const newRef = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = 'J-'; for (let i = 0; i < 6; i++) s += A[crypto.randomInt(A.length)]; return s; };
  const need = (b, k, en, ar, max = 200) => { const v = str(b[k], max); if (!v) throw bad(`Please fill in: ${en}`, `يرجى إدخال: ${ar}`, `missing_${k}`); return v; };
  const emailOf = (v) => { const e = str(v, 200).toLowerCase(); if (!auth.EMAIL.test(e)) throw bad('Please enter a valid email address', 'يرجى إدخال بريد إلكتروني صحيح', 'bad_email'); return e; };
  const emailTaken = async (t, e) => !!(await t.get('SELECT 1 FROM user_account WHERE email = @e', { e }));

  route('post', '/api/join', 'public', 'A clinic or hospital applies to join Ma\'ak. Creates an application (not an account) and returns its reference.', async (req, d) => {
    const b = req.body || {};
    const type = str(b.facility_type);
    if (!FACILITY_TYPES.includes(type)) throw bad('Choose the type of facility', 'اختر نوع المنشأة', 'missing_facility_type');
    const app = {
      facility_name: need(b, 'facility_name', 'facility name', 'اسم المنشأة'), facility_name_ar: opt(b.facility_name_ar, 200), facility_type: type,
      city: need(b, 'city', 'city', 'المدينة', 100), address: need(b, 'address', 'address', 'العنوان', 300), phone: need(b, 'phone', 'facility phone', 'هاتف المنشأة', 40),
      moh_licence_no: need(b, 'moh_licence_no', 'Ministry of Health licence number', 'رقم ترخيص وزارة الصحة', 60),
      syndicate_reg_no: need(b, 'syndicate_reg_no', 'Medical Syndicate registration number', 'رقم القيد بنقابة الأطباء', 60),
      director_name: need(b, 'director_name', 'medical director', 'المدير الطبي'), director_name_ar: opt(b.director_name_ar, 200),
      director_syndicate_no: need(b, 'director_syndicate_no', 'medical director\'s syndicate number', 'رقم عضوية المدير الطبي بالنقابة', 60),
      director_specialty: opt(b.director_specialty, 100), specialty_id: id(b.specialty_id) || null,
      contact_is_director: b.contact_is_director === true || b.contact_is_director === 'yes',
      contact_email: emailOf(b.contact_email), contact_phone: need(b, 'contact_phone', 'contact phone', 'هاتف المسؤول', 40),
    };
    app.contact_name = app.contact_is_director ? app.director_name : need(b, 'contact_name', 'contact person', 'الشخص المسؤول');
    if (b.agree !== true && b.agree !== 'yes') throw bad('Please confirm that the information is correct and that you may act for this facility', 'يرجى تأكيد صحة البيانات وأنك مخوّل بالتقديم عن المنشأة', 'missing_agree');
    return d.tx(async (t) => {
      if (await emailTaken(t, app.contact_email)) throw new HttpError(409, 'This email already has a Ma\'ak account. Use another email for the new facility.', { code: 'email_taken', ar: 'هذا البريد له حساب في معك بالفعل. استخدم بريدًا آخر للمنشأة الجديدة.' });
      if (await t.get(`SELECT 1 FROM clinic_application WHERE contact_email = @e AND status = 'pending'`, { e: app.contact_email })) {
        throw new HttpError(409, 'An application with this email is already waiting for review.', { code: 'already_pending', ar: 'يوجد طلب بهذا البريد قيد المراجعة بالفعل.' });
      }
      if ((await t.get(`SELECT count(*)::int AS n FROM clinic_application WHERE status = 'pending'`)).n >= 100) {
        throw new HttpError(503, 'Too many applications are waiting. Please try again later.', { code: 'queue_full', ar: 'يوجد عدد كبير من الطلبات قيد المراجعة. حاول لاحقًا.' });
      }
      if (app.specialty_id && !(await t.get('SELECT 1 FROM specialty WHERE specialty_id = @s', { s: app.specialty_id }))) app.specialty_id = null;
      const ref = newRef();
      const cols = Object.keys(app);
      await t.run(`INSERT INTO clinic_application (ref, ${cols.join(', ')}) VALUES (@ref, ${cols.map((c) => `@${c}`).join(', ')})`, { ref, ...app });
      return created({ ref, status: 'pending' });
    });
  });

  route('post', '/api/join/status', 'public', 'Check an application: {ref, email}. Both must match.', async (req, d) => {
    const b = req.body || {};
    const a = await d.get(`SELECT ref, facility_name, status, submitted_at, decided_at, decision_note FROM clinic_application
                           WHERE ref = @r AND contact_email = @e`, { r: str(b.ref, 20).toUpperCase(), e: str(b.email, 200).toLowerCase() });
    if (!a) throw new HttpError(404, 'No application matches this reference and email.', { code: 'not_found', ar: 'لا يوجد طلب بهذا الرقم المرجعي وهذا البريد.' });
    return a;
  });

  // ================================================================ PLATFORM ADMIN
  route('get', '/api/admin/applications', 'admin', 'All applications to join, waiting ones first.', async (req, t) =>
    t.all(`SELECT a.*, c.name AS clinic_name FROM clinic_application a LEFT JOIN clinic c ON c.clinic_id = a.clinic_id
           ORDER BY (a.status = 'pending') DESC, a.submitted_at DESC`));

  route('post', '/api/admin/applications/:id/approve', 'admin', 'Approve after the three checks: creates the clinic, its medical director and the first login (password shown once).', async (req, t) => {
    const b = req.body || {};
    const a = await t.get('SELECT * FROM clinic_application WHERE application_id = @id FOR UPDATE', { id: Number(req.params.id) || 0 });
    if (!a) throw new HttpError(404, 'Application not found', { code: 'not_found', ar: 'الطلب غير موجود' });
    if (a.status !== 'pending') throw new HttpError(409, 'This application has already been decided', { code: 'decided', ar: 'تم البت في هذا الطلب بالفعل' });
    if (!(b.checked_licence === true && b.checked_syndicate === true && b.checked_director === true)) {
      throw bad('Tick all three checks before approving', 'ضع علامة على عمليات التحقق الثلاث قبل الموافقة', 'checks');
    }
    if (await emailTaken(t, a.contact_email)) throw new HttpError(409, 'The contact email already has an account', { code: 'email_taken', ar: 'بريد المسؤول له حساب بالفعل' });
    const clinic = await t.get(`INSERT INTO clinic (name, name_ar, area, phone, facility_type, moh_licence_no, specialty_id)
                                VALUES (@n, @na, @area, @p, @ty, @lic, @sp) RETURNING clinic_id, name`,
    { n: a.facility_name, na: a.facility_name_ar, area: `${a.address}, ${a.city}`, p: a.phone, ty: a.facility_type, lic: a.moh_licence_no, sp: a.specialty_id });
    const doc = await t.get(`INSERT INTO doctor (clinic_id, name, name_ar, specialty, specialty_id, syndicate_no) VALUES (@c, @n, @na, @s, @sp, @sy) RETURNING doctor_id`,
      { c: clinic.clinic_id, n: a.director_name, na: a.director_name_ar, s: a.director_specialty, sp: a.specialty_id, sy: a.director_syndicate_no });
    const password = auth.newPassword();
    const role = a.contact_is_director ? 'doctor' : 'assistant';
    // US-7.4: whoever applied owns the clinic's account and can add their own colleagues.
    await t.run(`INSERT INTO user_account (email, password_hash, role, display_name, clinic_id, doctor_id, clinic_owner, is_clinic_admin)
                 VALUES (@e, @h, @r, @n, @c, @d, true, true)`,
    { e: a.contact_email, h: auth.hashPassword(password), r: role, n: a.contact_name, c: clinic.clinic_id, d: role === 'doctor' ? doc.doctor_id : null });
    await t.run(`UPDATE clinic_application SET status = 'approved', checked_licence = true, checked_syndicate = true, checked_director = true,
                 decided_at = now(), decided_by = @by, decision_note = @note, clinic_id = @c WHERE application_id = @id`,
    { by: req.user.display_name, note: opt(b.note, 500), c: clinic.clinic_id, id: a.application_id });
    return { clinic_id: clinic.clinic_id, clinic_name: clinic.name, login: { email: a.contact_email, password, role, name: a.contact_name } };
  });

  route('post', '/api/admin/applications/:id/reject', 'admin', 'Turn an application down with a reason the applicant will see.', async (req, t) => {
    const note = str((req.body || {}).note, 500);
    if (note.length < 5) throw bad('Write the reason the applicant will see', 'اكتب السبب الذي سيراه مقدم الطلب', 'missing_note');
    const r = await t.run(`UPDATE clinic_application SET status = 'rejected', decided_at = now(), decided_by = @by, decision_note = @note
                           WHERE application_id = @id AND status = 'pending'`, { by: req.user.display_name, note, id: Number(req.params.id) || 0 });
    if (!r.changes) throw new HttpError(409, 'This application is not waiting for a decision', { code: 'decided', ar: 'هذا الطلب ليس قيد المراجعة' });
  });

  route('get', '/api/admin/clinics', 'admin', 'Every clinic on Ma\'ak with its staff.', async (req, t) => {
    const clinics = await t.all(`SELECT c.*, (SELECT count(*)::int FROM patient p WHERE p.home_clinic_id = c.clinic_id) AS patients
                                 FROM clinic c ORDER BY c.clinic_id`);
    const staff = await t.all(`SELECT u.user_id, u.email, u.role, u.display_name, u.clinic_id, d.specialty, d.syndicate_no
                               FROM user_account u LEFT JOIN doctor d ON d.doctor_id = u.doctor_id
                               WHERE u.role IN ('assistant', 'doctor') ORDER BY u.role DESC, u.user_id`);
    const doctors = await t.all(`SELECT d.* FROM doctor d WHERE NOT EXISTS (SELECT 1 FROM user_account u WHERE u.doctor_id = d.doctor_id) ORDER BY d.doctor_id`);
    return clinics.map((c) => ({ ...c, staff: staff.filter((s) => s.clinic_id === c.clinic_id), doctors_without_login: doctors.filter((d) => d.clinic_id === c.clinic_id) }));
  });

  // There is deliberately no route for the platform admin to create a clinic's logins: a password it
  // saw once would be a way into patient records. Each clinic's administrator adds its own staff.
  route('get', '/api/clinic/appointments', STAFF_ROLES, 'Daily schedule of my clinic on ?date=YYYY-MM-DD (cancelled ones included).', async (req, t) => {
    const date = isDate(str(req.query.date)) ? str(req.query.date) : ymd();
    return t.all(`
      SELECT a.*, p.name AS patient_name, p.name_ar AS patient_name_ar, p.phone AS patient_phone, p.mrn,
             d.name AS doctor_name, d.name_ar AS doctor_name_ar
      FROM appointment a JOIN patient p ON p.patient_id = a.patient_id JOIN doctor d ON d.doctor_id = a.doctor_id
      WHERE a.clinic_id = @c AND substr(a.starts_at, 1, 10) = @date
      ORDER BY a.starts_at, a.appointment_id`, { c: req.user.clinic_id, date });
  });

  route('post', '/api/clinic/appointments', STAFF_ROLES, 'Book an appointment or add a walk-in ({walk_in:true}). Accepts patient_id, or new_patient {name, phone, …}.', async (req, t) => {
    const c = req.user.clinic_id;
    const b = req.body || {};
    const walkIn = b.walk_in === true;
    const duration = Number(b.duration_min) || 15;
    let startsAt = str(b.starts_at);
    if (walkIn && !startsAt) startsAt = stamp();
    if (!isStamp(startsAt)) throw bad('Choose a date and time', 'اختر التاريخ والوقت');
    if (duration < 5 || duration > 240) throw bad('Duration must be between 5 and 240 minutes', 'المدة بين 5 و240 دقيقة');
    if (!walkIn && startsAt < `${ymd()} 00:00`) throw bad('That date has passed', 'هذا التاريخ قد مضى');
    const doc = await doctorOf(t, c, b.doctor_id);
    // Walk-ins join the queue now; they are not held to a free slot.
    if (!walkIn) await assertFree(t, doc, startsAt, duration);
    let patient, login = null;
    if (b.new_patient) {
      const f = readPatientFields(b.new_patient);
      patient = await t.get(`INSERT INTO patient (name, name_ar, phone, email, date_of_birth, sex, national_id, home_clinic_id, created_at)
                             VALUES (@name, @name_ar, @phone, @email, @dob, @sex, @nid, @c, @at) RETURNING *`, { ...f, c, at: stamp() });
      if (f.email) login = await issueLogin(t, patient, f.email);
    } else {
      patient = await patientOr403(t, b.patient_id);
    }
    const appointment = await t.get(`
      INSERT INTO appointment (patient_id, doctor_id, clinic_id, starts_at, duration_min, reason, status, is_walk_in, checked_in_at, created_by)
      VALUES (@p, @d, @c, @s, @dur, @reason, @status, @walk, @cin, @by) RETURNING *`,
    { p: patient.patient_id, d: doc.doctor_id, c, s: startsAt, dur: duration, reason: opt(b.reason, 200),
      status: walkIn ? 'checked_in' : 'booked', walk: walkIn, cin: walkIn ? stamp() : null, by: req.user.display_name });
    return created({ appointment, patient, login });
  });

  route('patch', '/api/clinic/appointments/:id', STAFF_ROLES, 'Reschedule: change doctor, date, time, duration or reason.', async (req, t) => {
    const a = await t.get('SELECT * FROM appointment WHERE appointment_id = @id', { id: id(req.params.id) });
    if (!a) throw new HttpError(404, 'Appointment not found', { ar: 'الموعد غير موجود' });
    if (!['booked', 'checked_in'].includes(a.status)) throw bad('Only an open appointment can be changed', 'لا يمكن تعديل إلا الموعد المفتوح');
    const b = req.body || {};
    const next = {
      starts_at: b.starts_at !== undefined ? str(b.starts_at) : a.starts_at,
      doctor_id: b.doctor_id !== undefined ? id(b.doctor_id) : a.doctor_id,
      duration_min: b.duration_min !== undefined ? Number(b.duration_min) : a.duration_min,
      reason: b.reason !== undefined ? opt(b.reason, 200) : a.reason,
    };
    if (!isStamp(next.starts_at)) throw bad('Choose a date and time', 'اختر التاريخ والوقت');
    if (!(next.duration_min >= 5 && next.duration_min <= 240)) throw bad('Duration must be between 5 and 240 minutes', 'المدة بين 5 و240 دقيقة');
    const doc = await doctorOf(t, req.user.clinic_id, next.doctor_id);
    if (!a.is_walk_in) await assertFree(t, doc, next.starts_at, next.duration_min, a.appointment_id);
    if (next.starts_at !== a.starts_at || next.doctor_id !== a.doctor_id) { // US-1.4: keep the history of moves
      await t.run(`INSERT INTO appointment_change (appointment_id, from_starts_at, to_starts_at, from_doctor_id, to_doctor_id, reason, changed_by)
                   VALUES (@a, @fs, @ts, @fd, @td, @r, @u)`,
      { a: a.appointment_id, fs: a.starts_at, ts: next.starts_at, fd: a.doctor_id, td: next.doctor_id, r: opt(b.change_reason, 200), u: req.user.user_id });
    }
    return t.get(`UPDATE appointment SET starts_at = @starts_at, doctor_id = @doctor_id, duration_min = @duration_min, reason = @reason
                  WHERE appointment_id = @id RETURNING *`, { ...next, id: a.appointment_id });
  });

  route('post', '/api/clinic/appointments/:id/status', STAFF_ROLES,
    'Move an appointment along: {action: check_in | complete | no_show | cancel (with cancel_reason) | restore}.', async (req, t) => {
      const a = await t.get('SELECT * FROM appointment WHERE appointment_id = @id', { id: id(req.params.id) });
      if (!a) throw new HttpError(404, 'Appointment not found', { ar: 'الموعد غير موجود' });
      const b = req.body || {};
      const allowed = {
        check_in: ['booked'], complete: ['booked', 'checked_in'], no_show: ['booked'],
        cancel: ['booked', 'checked_in'], restore: ['cancelled', 'no_show'],
      }[b.action];
      if (!allowed) throw bad('Unknown action', 'إجراء غير معروف');
      if (!allowed.includes(a.status)) throw bad(`An appointment that is ${a.status.replace('_', ' ')} cannot be changed that way`, 'لا يمكن تغيير حالة هذا الموعد بهذه الطريقة');
      const now = stamp();
      const set = { status: a.status, checked_in_at: a.checked_in_at, completed_at: a.completed_at, cancel_reason: null, cancelled_by: null, cancelled_at: null };
      if (b.action === 'check_in') Object.assign(set, { status: 'checked_in', checked_in_at: now });
      if (b.action === 'complete') Object.assign(set, { status: 'completed', completed_at: now });
      if (b.action === 'no_show') set.status = 'no_show';
      if (b.action === 'cancel') {
        if (!CANCEL_REASONS.includes(str(b.cancel_reason))) throw bad('Choose a reason for cancelling', 'اختر سبب الإلغاء');
        Object.assign(set, { status: 'cancelled', cancel_reason: str(b.cancel_reason), cancelled_by: req.user.display_name, cancelled_at: now });
      }
      if (b.action === 'restore') {
        const doc = await doctorOf(t, req.user.clinic_id, a.doctor_id);
        await assertFree(t, doc, a.starts_at, a.duration_min, a.appointment_id);
        Object.assign(set, { status: 'booked', checked_in_at: null, completed_at: null });
      }
      return t.get(`UPDATE appointment SET status = @status, checked_in_at = @checked_in_at, completed_at = @completed_at,
                      cancel_reason = @cancel_reason, cancelled_by = @cancelled_by, cancelled_at = @cancelled_at
                    WHERE appointment_id = @id RETURNING *`, { ...set, id: a.appointment_id });
    });

  route('get', '/api/clinic/queue', STAFF_ROLES, 'Today’s waiting queue: checked-in patients in arrival order, then those still expected.', async (req, t) => {
    const rows = await t.all(`
      SELECT a.*, p.name AS patient_name, p.name_ar AS patient_name_ar, p.mrn, d.name AS doctor_name, d.name_ar AS doctor_name_ar
      FROM appointment a JOIN patient p ON p.patient_id = a.patient_id JOIN doctor d ON d.doctor_id = a.doctor_id
      WHERE a.clinic_id = @c AND substr(a.starts_at, 1, 10) = @today AND a.status IN ('booked', 'checked_in', 'completed')
      ORDER BY a.checked_in_at NULLS LAST, a.starts_at`, { c: req.user.clinic_id, today: ymd() });
    return {
      now: stamp(),
      waiting: rows.filter((r) => r.status === 'checked_in'),
      expected: rows.filter((r) => r.status === 'booked').sort((x, y) => x.starts_at.localeCompare(y.starts_at)),
      done: rows.filter((r) => r.status === 'completed'),
    };
  });

  // ================================================================ CLINIC — patients
  route('get', '/api/clinic/patients', STAFF_ROLES, 'Search ?q= by name (Arabic or English), phone, record number (MK-…) or 14-digit national ID. Only patients my clinic may see.', async (req, t) => {
    const q = latinDigits(str(req.query.q, 80));
    const digits = q.replace(/\D/g, '');
    // A doctor's own list: patients they have seen or have booked, most recent first.
    if (req.query.mine === '1' && req.user.role === 'doctor' && !q) {
      return t.all(`
        SELECT p.patient_id, p.mrn, p.name, p.name_ar, p.phone, p.date_of_birth, p.sex, p.national_id, x.last_seen, x.next_at, maak_granted(p.patient_id) AS via_grant
        FROM patient p JOIN (
          SELECT patient_id, max(substr(starts_at, 1, 10)) FILTER (WHERE status IN ('completed', 'checked_in')) AS last_seen,
                 min(starts_at) FILTER (WHERE status = 'booked' AND starts_at >= @now) AS next_at
          FROM appointment WHERE clinic_id = @c AND doctor_id = @doc GROUP BY patient_id
        ) x ON x.patient_id = p.patient_id
        ORDER BY coalesce(x.next_at, '0') DESC, x.last_seen DESC NULLS LAST LIMIT 60`,
      { c: req.user.clinic_id, doc: req.user.doctor_id, now: `${ymd()} 00:00` });
    }
    if (q.length < 2 && digits.length < 3) return [];
    return t.all(`
      SELECT p.patient_id, p.mrn, p.name, p.name_ar, p.phone, p.date_of_birth, p.sex, p.national_id,
             (SELECT max(substr(a.starts_at, 1, 10)) FROM appointment a WHERE a.patient_id = p.patient_id AND a.clinic_id = @c
                AND a.status IN ('completed', 'checked_in')) AS last_seen,
             maak_granted(p.patient_id) AS via_grant
      FROM patient p
      WHERE p.name ILIKE @like OR coalesce(p.name_ar, '') ILIKE @like OR upper(p.mrn) = upper(@q)
         OR (length(@digits) >= 3 AND regexp_replace(p.phone, '\\D', '', 'g') LIKE @dlike)
         OR (length(@digits) = 14 AND p.national_id = @digits)
      ORDER BY p.name LIMIT 25`, { c: req.user.clinic_id, q, like: `%${q}%`, digits, dlike: `%${digits}%` });
  });

  route('post', '/api/clinic/patients', STAFF_ROLES, 'Register a patient: demographics, optional clinical profile, optional email for a patient-app login (password shown once).', async (req, t) => {
    const b = req.body || {};
    const f = readPatientFields(b);
    const patient = await t.get(`INSERT INTO patient (name, name_ar, phone, email, date_of_birth, sex, national_id, home_clinic_id, created_at)
                                 VALUES (@name, @name_ar, @phone, @email, @dob, @sex, @nid, @c, @at) RETURNING *`, { ...f, c: req.user.clinic_id, at: stamp() });
    if (b.profile) await saveProfile(t, patient.patient_id, b.profile, req.user.display_name, req.user.role);
    const login = f.email ? await issueLogin(t, patient, f.email) : null;
    return created({ patient, login });
  });

  route('get', '/api/clinic/patients/:id', STAFF_ROLES,
    'A patient’s record as I may see it. Doctors also get consultations; front desk does not. Logged for the patient unless ?poll=1.', async (req, t) => {
      const p = await patientOr403(t, req.params.id);
      const c = req.user.clinic_id;
      const rel = await t.get(`SELECT maak_knows(@p) AS knows, maak_granted(@p) AS granted,
                                 (SELECT ${tsLocal('granted_at')} FROM access_grant WHERE patient_id = @p AND clinic_id = @c AND revoked_at IS NULL) AS since,
                                 ARRAY(SELECT x FROM unnest(@cats::text[]) WITH ORDINALITY AS u(x, n) WHERE maak_granted(@p, x) ORDER BY n) AS scope`,
      { p: p.patient_id, c, cats: `{${SHARE_CATEGORIES.join(',')}}` });
      const hc = await t.get('SELECT name, name_ar FROM clinic WHERE clinic_id = @h', { h: p.home_clinic_id });
      p.home_clinic_name = hc?.name; p.home_clinic_name_ar = hc?.name_ar;
      const profile = await profileFor(t, p.patient_id);
      const visits = req.user.role === 'doctor' ? await visitsFor(t, 'v.patient_id = @p', { p: p.patient_id }, p.patient_id) : null;
      if (visits) for (const v of visits) v.shared = v.clinic_id !== c;
      const appointments = await t.all(`
        SELECT a.*, d.name AS doctor_name, d.name_ar AS doctor_name_ar FROM appointment a JOIN doctor d ON d.doctor_id = a.doctor_id
        WHERE a.patient_id = @p AND a.clinic_id = @c ORDER BY a.starts_at DESC LIMIT 20`, { p: p.patient_id, c });
      const followUps = await t.all(`SELECT f.*, d.name AS doctor_name FROM follow_up f JOIN doctor d ON d.doctor_id = f.doctor_id
                                     WHERE f.patient_id = @p ORDER BY f.due_date DESC`, { p: p.patient_id });
      const hasLogin = !!(await t.get('SELECT maak_patient_has_login(@p) AS x', { p: p.patient_id })).x;
      if (req.query.poll !== '1') {
        await t.run(`INSERT INTO access_log (patient_id, clinic_id, user_id, action) VALUES (@p, @c, @u, @a)`,
          { p: p.patient_id, c, u: req.user.user_id, a: !rel.knows && rel.granted ? 'viewed_shared_history' : 'opened_record' });
      }
      const keeper = await accountKeeper(t, p);
      return { patient: p, profile: profile || null, may_issue_login: keeper.may, access: { home: keeper.home, own: rel.knows, via_grant: rel.granted, since: rel.since, scope: rel.granted ? rel.scope : [] }, visits, appointments, follow_ups: followUps, has_login: hasLogin };
    });

  route('patch', '/api/clinic/patients/:id', STAFF_ROLES, 'Update demographics of a patient my clinic registered (and the patient has not revoked).', async (req, t) => {
    const p = await patientOr403(t, req.params.id);
    if (!(await t.get('SELECT maak_home(@p) AS h', { p: p.patient_id })).h) {
      throw new HttpError(403, 'Only the clinic that registered this patient can change their details', { code: 'not_home_clinic', ar: 'العيادة التي سجّلت المريض وحدها يمكنها تعديل بياناته' });
    }
    const f = readPatientFields({ ...p, ...(req.body || {}) });
    const r = await t.get(`UPDATE patient SET name = @name, name_ar = @name_ar, phone = @phone, email = @email, date_of_birth = @dob, sex = @sex, national_id = @nid
                           WHERE patient_id = @p RETURNING *`, { ...f, p: p.patient_id });
    if (!r) throw new HttpError(403, 'Only a clinic with its own relationship to the patient can edit their details', { code: 'no_access', ar: 'لا يمكن التعديل إلا للعيادة المسجّل لديها المريض' });
    return r;
  });

  route('put', '/api/clinic/patients/:id/profile', STAFF_ROLES, 'Save the profile: allergy status and allergies; doctors also conditions, medications and history (the front desk records allergies only).', async (req, t) => {
    const p = await patientOr403(t, req.params.id);
    if (!(await t.get('SELECT maak_knows(@p) AS k', { p: p.patient_id })).k) {
      throw new HttpError(403, 'A clinic with shared access can read the profile but not change it', { code: 'no_access', ar: 'العيادة ذات الوصول المشترك تقرأ الملف ولا تعدّله' });
    }
    await saveProfile(t, p.patient_id, req.body || {}, req.user.display_name, req.user.role);
    return profileFor(t, p.patient_id);
  });

  // ---------------------------------------------------------------- coded clinical profile (round three §3)
  // Type-ahead over the reference lists. Prefix search (LIKE 'q%') on an indexed lower-case key; Arabic
  // input searches the Arabic labels (for drugs, the transliterated trade name: a search alias only).
  const likeSafe = (q) => q.replace(/[%_\\]/g, '');
  const qOf = (req) => likeSafe(str(req.query.q, 60).toLowerCase().replace(/\s+/g, ' ').trim());
  route('get', '/api/ref/drugs', STAFF_ROLES, 'Search the Egyptian Drug Authority register (CC0 copy) by trade name, active ingredient or Arabic alias: ?q= (2+ letters). Up to 20.', async (req, t) => {
    const q = qOf(req);
    if (q.length < 2) return [];
    if (HAS_ARABIC.test(q)) {
      return t.all(`SELECT drug_id, trade_name, trade_name_ar, ingredients, drug_class, route FROM drug_ref WHERE trade_name_ar LIKE @q
                    ORDER BY length(trade_name) LIMIT 20`, { q: `${q}%` });
    }
    return t.all(`SELECT drug_id, trade_name, trade_name_ar, ingredients, drug_class, route FROM (
                    SELECT *, 0 AS rank FROM drug_ref WHERE search_key LIKE @q
                    UNION ALL
                    SELECT *, 1 AS rank FROM drug_ref WHERE ingredient_key LIKE @qi AND search_key NOT LIKE @q) x
                  ORDER BY rank, (ingredients IS NULL), length(trade_name), trade_name LIMIT 20`, { q: `${q}%`, qi: `%|${q}%` });
  });
  route('get', '/api/ref/conditions', STAFF_ROLES, 'Search the conditions list (ICD-10 coded, about 220 entries): ?q= matches anywhere in the label (English or Arabic) or the start of the code.', async (req, t) => {
    const q = qOf(req);
    if (!q) return [];
    return t.all(`SELECT condition_id, icd10, label, label_ar FROM condition_ref
                  WHERE search_key LIKE @w OR lower(icd10) LIKE @q OR label_ar LIKE @w
                  ORDER BY (search_key LIKE @q) DESC, length(label) LIMIT 20`, { q: `${q}%`, w: `%${q}%` });
  });
  route('get', '/api/ref/allergens', STAFF_ROLES, 'Search the allergen list (drug classes first, then drugs, foods, environment): ?q= matches the label or a member drug ("aspirin" finds NSAIDs and Salicylates). Empty q lists the drug classes.', async (req, t) => {
    const q = qOf(req);
    const order = `ORDER BY CASE kind WHEN 'drug_class' THEN 0 WHEN 'drug' THEN 1 WHEN 'food' THEN 2 WHEN 'environment' THEN 3 ELSE 4 END, label`;
    if (!q) return t.all(`SELECT allergen_id, kind, label, label_ar FROM allergen_ref WHERE kind = 'drug_class' ${order}`);
    return t.all(`SELECT allergen_id, kind, label, label_ar FROM allergen_ref
                  WHERE search_key LIKE @w OR label_ar LIKE @w OR ingredient_terms LIKE @w ${order} LIMIT 20`, { w: `%${q}%` });
  });

  // Add, change or remove one coded entry. Who may write is the database's decision (the shared rules in
  // schema-additive.sql): allergies, any staff member who may see them; conditions and medicines, doctors.
  // A clinic that only reads the record through a grant cannot write: Row Level Security refuses.
  const CODED = {
    allergies: { table: 'patient_allergy', ref: 'allergen_id', refTable: 'allergen_ref', roles: STAFF_ROLES,
      fields: (b) => ({ reaction: opt(b.reaction, 200), severity: ['mild', 'moderate', 'severe'].includes(b.severity) ? b.severity : null }) },
    conditions: { table: 'patient_condition', ref: 'condition_id', refTable: 'condition_ref', roles: ['doctor'],
      fields: (b) => ({ since: opt(b.since, 40) }) },
    medications: { table: 'patient_medication', ref: 'drug_id', refTable: 'drug_ref', roles: ['doctor'],
      fields: (b) => ({ dose: opt(b.dose, 60), frequency: opt(b.frequency, 80), started_on: opt(b.started_on, 40) }) },
  };
  for (const [kind, c] of Object.entries(CODED)) {
    route('post', `/api/clinic/patients/:id/${kind}`, c.roles, `Add a coded ${kind.replace(/s$/, '')}: {${c.ref}} from the list, or {free_text} when it is not on the list.`, async (req, t) => {
      const p = await patientOr403(t, req.params.id);
      const b = req.body || {};
      const ref = id(b[c.ref]) || null;
      const free = ref ? null : opt(b.free_text, 200);
      if (!ref && !free) throw bad('Choose from the list, or type it in', 'اختر من القائمة أو اكتبه');
      if (ref && !(await t.get(`SELECT 1 AS x FROM ${c.refTable} WHERE ${c.ref} = @r`, { r: ref }))) throw bad('That item is not on the list', 'هذا العنصر غير موجود في القائمة');
      const f = c.fields(b);
      const cols = Object.keys(f);
      const row = await t.get(`INSERT INTO ${c.table} (patient_id, ${c.ref}, free_text${cols.map((k) => `, ${k}`).join('')})
                               VALUES (@p, @ref, @free${cols.map((k) => `, @${k}`).join('')}) RETURNING id`, { p: p.patient_id, ref, free, ...f });
      if (kind === 'allergies') {
        // A named allergy means the status is "recorded". The desk goes through its own function.
        const cur = await profileFor(t, p.patient_id);
        if (!cur || cur.allergy_status !== 'recorded') {
          if (req.user.role === 'assistant') {
            await t.get('SELECT maak_desk_set_allergies(@p, @st, @a, @at, @by) AS ok', { p: p.patient_id, st: 'recorded', a: cur ? cur.allergies : null, at: stamp(), by: req.user.display_name });
          } else {
            await t.run(`INSERT INTO patient_profile (patient_id, allergy_status, updated_at, updated_by) VALUES (@p, 'recorded', @at, @by)
                         ON CONFLICT (patient_id) DO UPDATE SET allergy_status = 'recorded', updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
            { p: p.patient_id, at: stamp(), by: req.user.display_name });
          }
        }
      } else {
        await t.run(`INSERT INTO patient_profile (patient_id, updated_at, updated_by) VALUES (@p, @at, @by)
                     ON CONFLICT (patient_id) DO UPDATE SET updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
        { p: p.patient_id, at: stamp(), by: req.user.display_name });
      }
      return { id: row.id, profile: await profileFor(t, p.patient_id) };
    });
    if (kind !== 'allergies') {
      route('put', `/api/clinic/patients/:id/${kind}/:item`, c.roles, `Mark a ${kind.replace(/s$/, '')} active or past: {active}.`, async (req, t) => {
        const p = await patientOr403(t, req.params.id);
        const r = await t.run(`UPDATE ${c.table} SET active = @a WHERE id = @i AND patient_id = @p`, { a: req.body && req.body.active === true, i: id(req.params.item), p: p.patient_id });
        if (!r.changes) throw notFound('Not found', 'غير موجود');
        return profileFor(t, p.patient_id);
      });
    }
    route('delete', `/api/clinic/patients/:id/${kind}/:item`, c.roles, `Remove a ${kind.replace(/s$/, '')} entered by mistake.`, async (req, t) => {
      const p = await patientOr403(t, req.params.id);
      const r = await t.run(`DELETE FROM ${c.table} WHERE id = @i AND patient_id = @p`, { i: id(req.params.item), p: p.patient_id });
      if (!r.changes) throw notFound('Not found', 'غير موجود');
      return profileFor(t, p.patient_id);
    });
  }

  route('post', '/api/clinic/patients/:id/login', STAFF_ROLES,
    'Create the patient’s FIRST app login. Returns a password, shown once. Only the front desk or clinic administrator of the clinic that registered the patient, while the patient has not revoked it; refused (409 has_login) once a login exists — nobody resets another account’s password.', async (req, t) => {
    const p = await patientOr403(t, req.params.id);
    // Seeing a patient is not owning their account. A clinic with a grant, an appointment or a visit of
    // its own may read what it is allowed to read; only the home clinic issues credentials.
    await assertAccountKeeper(t, p);
    const email = str((req.body && req.body.email) || p.email, 160).toLowerCase();
    if (!auth.EMAIL.test(email)) throw bad('Enter the patient’s email address first', 'أدخل البريد الإلكتروني للمريض أولًا');
    if (email !== p.email) await t.run('UPDATE patient SET email = @e WHERE patient_id = @p', { e: email, p: p.patient_id });
    return issueLogin(t, p, email);
  });

  // ================================================================ CLINIC — consultations (doctors)
  function readVisit(b) {
    const v = {
      visit_date: str(b.visit_date) || ymd(),
      complaint: opt(b.complaint), examination: opt(b.examination), diagnosis: opt(b.diagnosis),
      treatment_plan: opt(b.treatment_plan), private_note: opt(b.private_note), shareable_summary: opt(b.shareable_summary),
      follow_up_due: opt(b.follow_up_due, 10), follow_up_reason: opt(b.follow_up_reason, 200),
    };
    if (!isDate(v.visit_date) || v.visit_date > ymd()) throw bad('The visit date cannot be in the future', 'لا يمكن أن يكون تاريخ الزيارة في المستقبل');
    if (v.follow_up_due && (!isDate(v.follow_up_due) || v.follow_up_due <= v.visit_date)) {
      throw bad('The follow-up date must be after the visit', 'يجب أن يكون موعد المتابعة بعد الزيارة');
    }
    const rx = (Array.isArray(b.prescriptions) ? b.prescriptions : []).map((r) => ({
      drug: str(r.drug, 120), drug_id: id(r.drug_id) || null, dose: opt(r.dose, 60), route: opt(r.route, 40), frequency: opt(r.frequency, 80),
      duration: opt(r.duration, 60), instructions: opt(r.instructions, 300), safety_override: opt(r.safety_override, 300),
    })).filter((r) => r.drug || r.dose || r.frequency || r.duration || r.instructions);
    // Orders (tests, imaging, ECG, echo, operations) are sent with the visit like prescriptions;
    // results and images are filed against each saved order separately.
    const orders = (Array.isArray(b.orders) ? b.orders : []).map((o) => ({
      order_id: id(o.order_id) || null, type_code: str(o.type_code, 20), name: str(o.name, 160), body_site: opt(o.body_site, 80),
      urgent: o.urgent === true, instructions: opt(o.instructions, 300), performed_on: opt(o.performed_on, 10),
    })).filter((o) => o.name || o.order_id);
    if (orders.length > 30) throw bad('Up to 30 orders per visit', 'حتى 30 طلبًا لكل زيارة');
    for (const o of orders) {
      if (!o.name) throw bad('Each order needs a name', 'كل طلب يحتاج اسمًا');
      if (o.performed_on && (!isDate(o.performed_on) || o.performed_on > ymd())) throw bad('The operation date is not valid', 'تاريخ العملية غير صحيح');
    }
    const num = (x, lo, hi) => { if (x === undefined || x === null || x === '') return null; const n = Number(x); if (!Number.isFinite(n) || n < lo || n > hi) throw bad('A vital sign is out of range', 'إحدى العلامات الحيوية خارج المدى'); return n; };
    const vb = b.vitals || {};
    const vitals = { height_cm: num(vb.height_cm, 30, 250), weight_kg: num(vb.weight_kg, 1, 400), bp_systolic: num(vb.bp_systolic, 50, 300),
      bp_diastolic: num(vb.bp_diastolic, 20, 200), pulse: num(vb.pulse, 20, 250), temp_c: num(vb.temp_c, 30, 45) };
    const hasVitals = Object.values(vitals).some((x) => x !== null);
    const referral = b.referral && id(b.referral.to_specialty_id)
      ? { to_specialty_id: id(b.referral.to_specialty_id), reason: str(b.referral.reason, 1000) } : null;
    if (referral && referral.reason.length < 5) throw bad('Write the reason for the referral', 'اكتب سبب التحويل');
    for (const r of rx) if (!r.drug) throw bad('Each prescription line needs a medicine name', 'كل سطر في الوصفة يحتاج اسم الدواء');
    if (rx.length > 20) throw bad('Up to 20 medicines per visit', 'حتى 20 دواء لكل زيارة');
    if (![v.complaint, v.examination, v.diagnosis, v.treatment_plan, v.private_note, v.shareable_summary].some(Boolean) && !rx.length && !orders.length) {
      throw bad('The consultation is empty', 'الاستشارة فارغة');
    }
    const finalise = b.finalise === true;
    if (finalise && (!v.diagnosis || !v.shareable_summary)) {
      throw bad('To finalise, write a diagnosis and a shareable summary', 'لإنهاء الاستشارة اكتب التشخيص والملخص القابل للمشاركة');
    }
    for (const r of rx) if (finalise && !r.dose) throw bad(`Write the dose for ${r.drug} before finalising`, `اكتب جرعة ${r.drug} قبل الإنهاء`);
    const chargeKind = ['first', 'follow_up'].includes(b.charge_kind) ? b.charge_kind : null;
    return { v, rx, finalise, orders, vitals: hasVitals ? vitals : null, referral, chargeKind };
  }

  // US-3.5, US-3.6. Two checks, and the warning says which one fired:
  //  - coded allergies (round three §3): the medicine is looked up in the Egyptian Drug Authority
  //    register, its ingredients split on "+", and each allergy matched by drug class text or by
  //    ingredient. A penicillin-class allergy catches Augmentin; a string match would not. This is a
  //    class and ingredient match against the national register, NOT a licensed interaction database.
  //  - allergies typed before structured entry, and medicines prescribed in the last 90 days on any
  //    visit this doctor may see: the older word match, kept so nothing recorded earlier is ignored.
  // A flagged line needs the doctor's reason, which is stored with the prescription.
  const STOP = new Set(['known', 'drug', 'drugs', 'allergy', 'allergies', 'none', 'rash', 'contact', 'dermatitis', 'reaction', 'severe', 'mild']);
  const words = (s) => String(s || '').toLowerCase().split(/[^a-z\u0600-\u06ff]+/).filter((w) => w.length >= 4 && !STOP.has(w));
  const drugKey = (s) => words(s)[0] || '';
  // The register entry for a prescription line: the one picked, else the best prefix match on the first
  // word typed ("Augmentin 1 g" -> AUGMENTIN ...). null when the name is not in the register.
  async function registerEntry(t, r) {
    if (r.drug_id) { const d = await t.get('SELECT * FROM drug_ref WHERE drug_id = @d', { d: r.drug_id }); if (d) return d; }
    const w = String(r.drug || '').toLowerCase().trim().split(/\s+/)[0] || '';
    if (w.length < 4) return null;
    return (await t.get(`SELECT * FROM drug_ref WHERE search_key LIKE @q ORDER BY (ingredients IS NULL), length(trade_name) LIMIT 1`, { q: `${w.replace(/[%_\\]/g, '')}%` }))
      || (await t.get(`SELECT * FROM drug_ref WHERE ingredient_key LIKE @q ORDER BY length(ingredients), length(trade_name) LIMIT 1`, { q: `%|${w.replace(/[%_\\]/g, '')}%` })) || null;
  }
  const SEV = { severe: ['severe', 'شديدة'], moderate: ['moderate', 'متوسطة'], mild: ['mild', 'خفيفة'] };
  async function drugWarnings(t, patientId, rx, visitId) {
    const coded = await t.all(`SELECT pa.*, ar.label, ar.label_ar, ar.kind, ar.drug_class, ar.ingredient_terms
                               FROM patient_allergy pa LEFT JOIN allergen_ref ar ON ar.allergen_id = pa.allergen_id WHERE pa.patient_id = @p`, { p: patientId });
    const onMeds = await t.all(`SELECT pm.free_text, dr.trade_name, dr.ingredients FROM patient_medication pm LEFT JOIN drug_ref dr ON dr.drug_id = pm.drug_id
                                WHERE pm.patient_id = @p AND pm.active`, { p: patientId });
    const entries = [];
    for (const r of rx) entries.push(await registerEntry(t, r));
    const prof = await t.get('SELECT allergies FROM patient_profile WHERE patient_id = @p', { p: patientId });
    const allergyWords = words(prof && prof.allergies);
    const recent = await t.all(`
      SELECT p.drug, v.visit_date, c.name AS clinic_name FROM prescription p JOIN visit v ON v.visit_id = p.visit_id JOIN clinic c ON c.clinic_id = v.clinic_id
      WHERE v.patient_id = @p AND v.status = 'final' AND v.visit_id <> @v AND v.visit_date >= @since`,
    { p: patientId, v: visitId || 0, since: addDays(ymd(), -90) });
    const out = [];
    rx.forEach((r0, i) => {
      const reg = entries[i];
      // A line picked from the register needs no typed name: the register's trade name stands in.
      const r = r0.drug || !reg ? r0 : { ...r0, drug: reg.trade_name };
      const k = drugKey(r.drug);
      if (!k) return;
      for (const m of allergyMatches(reg, r.drug, coded)) {
        const why = m.why === 'class' ? [`same class: ${m.matched}`, `نفس الفئة: ${m.matched}`]
          : m.why === 'ingredient' ? [`contains ${m.matched}`, `يحتوي على ${m.matched}`] : [`matches “${m.matched}”`, `يطابق «${m.matched}»`];
        const sev = m.severity ? SEV[m.severity] : null;
        out.push({ index: i, drug: r.drug, kind: 'allergy', coded: true, severity: m.severity || null, why: m.why,
          detail: `${m.label}${sev ? ` (${sev[0]}${m.reaction ? `, ${m.reaction}` : ''})` : m.reaction ? ` (${m.reaction})` : ''} — ${why[0]}`,
          detail_ar: `${m.label_ar}${sev ? ` (${sev[1]}${m.reaction ? `، ${m.reaction}` : ''})` : m.reaction ? ` (${m.reaction})` : ''} — ${why[1]}`,
          register: reg ? { trade_name: reg.trade_name, ingredients: reg.ingredients, drug_class: reg.drug_class } : null });
      }
      const hit = allergyWords.find((a) => a.includes(k) || k.includes(a) || (a.length >= 5 && k.length >= 5 && a.slice(0, 5) === k.slice(0, 5)));
      if (hit && !out.some((x) => x.index === i && x.kind === 'allergy')) {
        out.push({ index: i, drug: r.drug, kind: 'allergy', coded: false, detail: `${prof.allergies} (recorded before structured entry)`, detail_ar: `${prof.allergies} (مسجلة قبل الإدخال المنظم)` });
      }
      // Already taking it: an active medicine on the profile with a shared ingredient.
      const mine = reg ? ingredientList(reg.ingredients) : [];
      const taking = onMeds.find((m) => (mine.length && ingredientList(m.ingredients).some((x) => mine.includes(x))) || drugKey(m.free_text || m.trade_name) === k);
      if (taking) out.push({ index: i, drug: r.drug, kind: 'duplicate', detail: `Already taking ${taking.trade_name || taking.free_text}`, detail_ar: `يتناول بالفعل ${taking.trade_name || taking.free_text}` });
      const dup = recent.find((x) => drugKey(x.drug) === k);
      if (dup) out.push({ index: i, drug: r.drug, kind: 'duplicate', detail: `${dup.drug} — ${dup.clinic_name}, ${dup.visit_date}` });
      if (rx.some((o, j) => j < i && drugKey(o.drug) === k)) out.push({ index: i, drug: r.drug, kind: 'duplicate', detail: 'Listed twice on this prescription' });
    });
    return out;
  }
  async function assertDrugSafety(t, patientId, rx, visitId) {
    const w = (await drugWarnings(t, patientId, rx, visitId)).filter((x) => !rx[x.index].safety_override);
    if (w.length) {
      throw new HttpError(409, `Check before prescribing: ${w.map((x) => `${x.drug} (${x.kind === 'allergy' ? 'allergy' : 'already prescribed'})`).join(', ')}. Give a reason to continue.`,
        { code: 'drug_warning', warnings: w, ar: `تحقق قبل الوصف: ${w.map((x) => `${x.drug} (${x.kind === 'allergy' ? 'حساسية' : 'موصوف بالفعل'})`).join('، ')}. اكتب السبب للمتابعة.` });
    }
  }
  async function writeVisitChildren(t, visitId, v, rx) {
    await t.run(`INSERT INTO visit_clinical (visit_id, complaint, examination, diagnosis, treatment_plan) VALUES (@id, @complaint, @examination, @diagnosis, @treatment_plan)
                 ON CONFLICT (visit_id) DO UPDATE SET complaint = EXCLUDED.complaint, examination = EXCLUDED.examination,
                   diagnosis = EXCLUDED.diagnosis, treatment_plan = EXCLUDED.treatment_plan`, { id: visitId, ...v });
    if (v.private_note) {
      await t.run(`INSERT INTO visit_private_note (visit_id, note) VALUES (@id, @n) ON CONFLICT (visit_id) DO UPDATE SET note = EXCLUDED.note`, { id: visitId, n: v.private_note });
    } else {
      await t.run('DELETE FROM visit_private_note WHERE visit_id = @id', { id: visitId });
    }
    await t.run('DELETE FROM prescription WHERE visit_id = @id', { id: visitId });
    for (const r of rx) {
      await t.run(`INSERT INTO prescription (visit_id, drug, drug_id, dose, route, frequency, duration, instructions, safety_override)
                   VALUES (@id, @drug, @drug_id, @dose, @route, @frequency, @duration, @instructions, @safety_override)`, { id: visitId, ...r, drug_id: r.drug_id || null });
    }
  }
  async function writeVisitExtras(t, visitId, { orders, vitals, referral }) {
    // Orders: keep the ones still listed (their results and images stay attached), add new, remove the rest.
    const types = Object.fromEntries((await t.all('SELECT code, needs_site FROM order_type')).map((x) => [x.code, x]));
    const existing = (await t.all('SELECT order_id FROM clinic_order WHERE visit_id = @v', { v: visitId })).map((x) => x.order_id);
    const keep = [];
    for (const o of orders) {
      const ty = types[o.type_code];
      if (!ty) throw bad('Choose the type of order', 'اختر نوع الطلب');
      if (ty.needs_site && !o.body_site) throw bad(`Write the body part for ${o.name}`, `اكتب الجزء المطلوب تصويره في ${o.name}`);
      const performed = o.type_code === 'operation' ? o.performed_on : null;
      if (o.order_id && existing.includes(o.order_id)) {
        keep.push(o.order_id);
        await t.run(`UPDATE clinic_order SET type_code = @type_code, name = @name, body_site = @body_site, urgent = @urgent,
                     instructions = @instructions, performed_on = @performed WHERE order_id = @order_id AND visit_id = @v`, { ...o, performed, v: visitId });
      } else {
        await t.run(`INSERT INTO clinic_order (visit_id, type_code, name, body_site, urgent, instructions, ordered_on, performed_on)
                     VALUES (@v, @type_code, @name, @body_site, @urgent, @instructions, @on, @performed)`, { ...o, performed, v: visitId, on: ymd() });
      }
    }
    const gone = existing.filter((x) => !keep.includes(x));
    if (gone.length) await t.run('DELETE FROM clinic_order WHERE order_id = ANY(@g::int[])', { g: `{${gone.join(',')}}` });
    if (vitals) {
      await t.run(`INSERT INTO visit_vitals (visit_id, height_cm, weight_kg, bp_systolic, bp_diastolic, pulse, temp_c, recorded_on)
                   VALUES (@v, @height_cm, @weight_kg, @bp_systolic, @bp_diastolic, @pulse, @temp_c, @on)
                   ON CONFLICT (visit_id) DO UPDATE SET height_cm = EXCLUDED.height_cm, weight_kg = EXCLUDED.weight_kg, bp_systolic = EXCLUDED.bp_systolic,
                     bp_diastolic = EXCLUDED.bp_diastolic, pulse = EXCLUDED.pulse, temp_c = EXCLUDED.temp_c`, { v: visitId, ...vitals, on: ymd() });
    }
    await t.run('DELETE FROM referral WHERE visit_id = @v', { v: visitId });
    if (referral) await t.run('INSERT INTO referral (visit_id, to_specialty_id, reason) VALUES (@v, @s, @r)', { v: visitId, s: referral.to_specialty_id, r: referral.reason });
  }
  async function finaliseVisit(t, req, visitId, v, appointmentId, patientId, chargeKind) {
    const now = stamp();
    await t.run(`UPDATE visit SET status = 'final', finalised_at = @now, updated_at = @now WHERE visit_id = @id`, { id: visitId, now });
    // US-8.1, US-8.3: the consultation fee, priced from the clinic's list. A visit within 30 days of an
    // earlier one at this clinic is a follow-up (إعادة) unless the doctor chose otherwise.
    const fees = await t.get('SELECT fee_first, fee_follow_up FROM clinic WHERE clinic_id = @c', { c: req.user.clinic_id });
    const prior = await t.get(`SELECT 1 AS x FROM visit WHERE patient_id = @p AND clinic_id = @c AND status = 'final' AND visit_id <> @v
                               AND visit_date >= @since`, { p: patientId, c: req.user.clinic_id, v: visitId, since: addDays(v.visit_date, -30) });
    const kind = chargeKind || (prior ? 'follow_up' : 'first');
    const amount = kind === 'follow_up' ? fees.fee_follow_up : fees.fee_first;
    if (amount !== null && amount !== undefined) {
      await t.run(`INSERT INTO visit_charge (visit_id, clinic_id, patient_id, visit_date, kind, amount) VALUES (@v, @c, @p, @d, @k, @a)
                   ON CONFLICT (visit_id) DO NOTHING`, { v: visitId, c: req.user.clinic_id, p: patientId, d: v.visit_date, k: kind, a: amount });
    }
    if (v.follow_up_due) {
      await t.run(`INSERT INTO follow_up (visit_id, patient_id, clinic_id, doctor_id, due_date, reason) VALUES (@v, @p, @c, @d, @due, @r)`,
        { v: visitId, p: patientId, c: req.user.clinic_id, d: req.user.doctor_id, due: v.follow_up_due, r: v.follow_up_reason || v.diagnosis });
    }
    if (appointmentId) {
      await t.run(`UPDATE appointment SET status = 'completed', completed_at = @now
                   WHERE appointment_id = @a AND patient_id = @p AND status IN ('booked', 'checked_in')`, { a: appointmentId, p: patientId, now });
    }
  }

  route('post', '/api/clinic/patients/:id/visits', ['doctor'],
    'Start a consultation: saved as a draft, or finalised at once with {finalise:true}. Written as the signed-in doctor.', async (req, t) => {
      const p = await patientOr403(t, req.params.id);
      const { v, rx, finalise, chargeKind, ...extras } = readVisit(req.body || {});
      await assertDrugSafety(t, p.patient_id, rx, null);
      const apptId = id(req.body && req.body.appointment_id) || null;
      const now = stamp();
      const row = await t.get(`
        INSERT INTO visit (patient_id, clinic_id, doctor_id, appointment_id, visit_date, status, shareable_summary, follow_up_due, follow_up_reason, created_at, updated_at)
        VALUES (@p, @c, @d, @a, @date, 'draft', @summary, @fu, @fur, @now, @now) RETURNING visit_id`,
      { p: p.patient_id, c: req.user.clinic_id, d: req.user.doctor_id, a: apptId, date: v.visit_date, summary: v.shareable_summary,
        fu: v.follow_up_due, fur: v.follow_up_reason, now });
      await writeVisitChildren(t, row.visit_id, v, rx);
      await writeVisitExtras(t, row.visit_id, extras);
      if (finalise) await finaliseVisit(t, req, row.visit_id, v, apptId, p.patient_id, chargeKind);
      return created({ visit_id: row.visit_id, status: finalise ? 'final' : 'draft' });
    });

  route('get', '/api/clinic/visits', ['doctor'], 'My consultations: drafts still open, then finalised ones from the last 60 days (?all=1: every doctor of my clinic).', async (req, t) =>
    t.all(`SELECT v.visit_id, v.patient_id, v.visit_date, v.status, v.updated_at, v.doctor_id, d.name AS doctor_name, d.name_ar AS doctor_name_ar,
                  p.name AS patient_name, p.name_ar AS patient_name_ar, p.mrn, vc.complaint, vc.diagnosis
           FROM visit v JOIN patient p ON p.patient_id = v.patient_id JOIN doctor d ON d.doctor_id = v.doctor_id
           LEFT JOIN visit_clinical vc ON vc.visit_id = v.visit_id
           WHERE v.clinic_id = @c AND (@doc = 0 OR v.doctor_id = @doc) AND (v.status = 'draft' OR v.visit_date >= @since)
           ORDER BY (v.status = 'draft') DESC, v.visit_date DESC, v.visit_id DESC LIMIT 80`,
    { c: req.user.clinic_id, doc: req.query.all === '1' ? 0 : req.user.doctor_id, since: addDays(ymd(), -60) }));

  route('get', '/api/clinic/visits/:id', ['doctor'], 'One consultation of my clinic, for editing or review.', async (req, t) => {
    const [v] = await visitsFor(t, 'v.visit_id = @id AND v.clinic_id = @c', { id: id(req.params.id), c: req.user.clinic_id });
    if (!v) throw new HttpError(404, 'Consultation not found', { ar: 'الاستشارة غير موجودة' });
    return v;
  });

  route('put', '/api/clinic/visits/:id', ['doctor'], 'Update my draft consultation; {finalise:true} locks it and releases it to the patient.', async (req, t) => {
    const cur = await t.get(`SELECT * FROM visit WHERE visit_id = @id AND clinic_id = @c`, { id: id(req.params.id), c: req.user.clinic_id });
    if (!cur) throw new HttpError(404, 'Consultation not found', { ar: 'الاستشارة غير موجودة' });
    if (cur.status !== 'draft') throw new HttpError(409, 'A finalised consultation cannot be changed', { code: 'final', ar: 'لا يمكن تعديل استشارة منتهية' });
    if (cur.doctor_id !== req.user.doctor_id) throw new HttpError(403, 'Only the doctor who started this draft can edit it', { code: 'role', ar: 'يعدّل المسودة الطبيب الذي بدأها فقط' });
    const { v, rx, finalise, chargeKind, ...extras } = readVisit(req.body || {});
    await assertDrugSafety(t, cur.patient_id, rx, cur.visit_id);
    const r = await t.run(`UPDATE visit SET visit_date = @date, shareable_summary = @summary, follow_up_due = @fu, follow_up_reason = @fur, updated_at = @now
                           WHERE visit_id = @id`, { id: cur.visit_id, date: v.visit_date, summary: v.shareable_summary, fu: v.follow_up_due, fur: v.follow_up_reason, now: stamp() });
    if (!r.changes) throw new HttpError(409, 'This consultation can no longer be changed', { code: 'final', ar: 'لم يعد ممكنًا تعديل هذه الاستشارة' });
    await writeVisitChildren(t, cur.visit_id, v, rx);
    await writeVisitExtras(t, cur.visit_id, extras);
    if (finalise) await finaliseVisit(t, req, cur.visit_id, v, cur.appointment_id, cur.patient_id, chargeKind);
    return { visit_id: cur.visit_id, status: finalise ? 'final' : 'draft' };
  });

  async function printable(t, where, params) {
    const [v] = await visitsFor(t, where, params);
    if (!v || v.status !== 'final') return null;
    const p = await t.get('SELECT name, name_ar, mrn, date_of_birth, sex FROM patient WHERE patient_id = @p', { p: v.patient_id });
    const c = await t.get('SELECT name, name_ar, area, phone FROM clinic WHERE clinic_id = @c', { c: v.clinic_id });
    return {
      visit_id: v.visit_id, visit_date: v.visit_date, diagnosis: v.diagnosis, follow_up_due: v.follow_up_due,
      patient: p, clinic: c, doctor: { name: v.doctor_name, name_ar: v.doctor_name_ar, specialty: v.doctor_specialty, specialty_ar: v.doctor_specialty_ar }, prescriptions: v.prescriptions,
      orders: v.orders.filter((o) => o.type_code !== 'operation')
        .map((o) => ({ type_code: o.type_code, type_label: o.type_label, type_label_ar: o.type_label_ar, name: o.name, body_site: o.body_site, urgent: o.urgent, instructions: o.instructions })),
    };
  }
  route('get', '/api/clinic/visits/:id/print', ['doctor'], 'A finalised consultation of my clinic, formatted for a printed prescription.', async (req, t) => {
    const out = await printable(t, 'v.visit_id = @id AND v.clinic_id = @c', { id: id(req.params.id), c: req.user.clinic_id });
    if (!out) throw new HttpError(404, 'Only a finalised consultation of this clinic can be printed', { ar: 'لا تُطبع إلا استشارة منتهية من هذه العيادة' });
    return out;
  });

  // ================================================================ CLINIC — follow-ups
  route('get', '/api/clinic/followups', STAFF_ROLES, 'Follow-up calls: due within 7 days or overdue, not yet resolved, and not already booked.', async (req, t) => {
    const today = ymd();
    const items = await t.all(`
      SELECT f.*, p.name, p.name_ar, p.phone, p.mrn, d.name AS doctor_name, d.name_ar AS doctor_name_ar
      FROM follow_up f JOIN patient p ON p.patient_id = f.patient_id JOIN doctor d ON d.doctor_id = f.doctor_id
      WHERE f.clinic_id = @c AND f.due_date <= @week AND f.status IN ('open', 'no_answer', 'reached') AND (@doc = 0 OR f.doctor_id = @doc)
        AND NOT EXISTS (SELECT 1 FROM appointment a WHERE a.patient_id = f.patient_id AND a.clinic_id = f.clinic_id
                        AND a.status IN ('booked', 'checked_in') AND a.starts_at >= @today)
      ORDER BY f.due_date, p.name`, { c: req.user.clinic_id, week: addDays(today, 6), today: `${today} 00:00`, doc: mineDoc(req) });
    const resolved = await t.all(`
      SELECT f.*, p.name, p.name_ar, p.mrn FROM follow_up f JOIN patient p ON p.patient_id = f.patient_id
      WHERE f.clinic_id = @c AND f.status IN ('declined', 'rebooked') AND f.contacted_at >= @since ORDER BY f.contacted_at DESC LIMIT 10`,
    { c: req.user.clinic_id, since: `${addDays(today, -7)} 00:00` });
    return { today, week_end: addDays(today, 6), items, resolved };
  });

  route('post', '/api/clinic/followups/:id/outcome', STAFF_ROLES, 'Record a contact outcome: {status: no_answer | reached | declined | open, note}.', async (req, t) => {
    const b = req.body || {};
    if (!['open', 'no_answer', 'reached', 'declined'].includes(b.status)) throw bad('Choose an outcome', 'اختر نتيجة الاتصال');
    const r = await t.get(`UPDATE follow_up SET status = @s, outcome_note = @n, contacted_at = @at, contacted_by = @by
                           WHERE follow_up_id = @id RETURNING *`,
    { s: b.status, n: opt(b.note, 500), at: b.status === 'open' ? null : stamp(), by: b.status === 'open' ? null : req.user.display_name, id: id(req.params.id) });
    if (!r) throw new HttpError(404, 'Follow-up not found', { ar: 'المتابعة غير موجودة' });
    return r;
  });

  route('post', '/api/clinic/followups/:id/rebook', STAFF_ROLES, 'Book the follow-up appointment: {doctor_id, starts_at, duration_min}. Marks the follow-up as rebooked.', async (req, t) => {
    const f = await t.get('SELECT * FROM follow_up WHERE follow_up_id = @id', { id: id(req.params.id) });
    if (!f) throw new HttpError(404, 'Follow-up not found', { ar: 'المتابعة غير موجودة' });
    const b = req.body || {};
    const startsAt = str(b.starts_at);
    const duration = Number(b.duration_min) || 15;
    if (!isStamp(startsAt) || startsAt < `${ymd()} 00:00`) throw bad('Choose a date and time from today on', 'اختر تاريخًا ووقتًا من اليوم فصاعدًا');
    const doc = await doctorOf(t, req.user.clinic_id, b.doctor_id || f.doctor_id);
    await assertFree(t, doc, startsAt, duration);
    const a = await t.get(`INSERT INTO appointment (patient_id, doctor_id, clinic_id, starts_at, duration_min, reason, created_by)
                           VALUES (@p, @d, @c, @s, @dur, @r, @by) RETURNING *`,
    { p: f.patient_id, d: doc.doctor_id, c: req.user.clinic_id, s: startsAt, dur: duration, r: `Follow-up: ${f.reason || ''}`.trim(), by: req.user.display_name });
    await t.run(`UPDATE follow_up SET status = 'rebooked', rebooked_appointment_id = @a, contacted_at = @at, contacted_by = @by WHERE follow_up_id = @id`,
      { a: a.appointment_id, at: stamp(), by: req.user.display_name, id: f.follow_up_id });
    return created({ appointment: a });
  });

  // ================================================================ CLINIC — sharing
  route('post', '/api/clinic/access-requests', STAFF_ROLES,
    'Submit a patient’s 6-character code. Creates a request the patient must approve. 5 wrong codes in 15 minutes locks this clinic out for a while.', async (req, t) => {
      const r = await t.get('SELECT * FROM maak_request_access(@code)', { code: str(req.body && req.body.code, 20) });
      const fail = {
        invalid: [400, 'Codes are 6 characters: letters and digits, without O, 0, I or 1.', 'الرمز 6 خانات: حروف وأرقام بدون O و0 وI و1.'],
        not_found: [404, 'No such code. Check it with the patient.', 'لا يوجد رمز كهذا. راجعه مع المريض.'],
        already_used: [409, 'This code has already been used. Ask the patient for a new one.', 'هذا الرمز استُخدم من قبل. اطلب من المريض رمزًا جديدًا.'],
        expired: [410, 'This code has expired (codes last 10 minutes). Ask the patient for a new one.', 'انتهت صلاحية الرمز (10 دقائق). اطلب رمزًا جديدًا.'],
        too_many_attempts: [429, 'Too many wrong codes from this clinic. Wait 15 minutes and try again.', 'محاولات خاطئة كثيرة من هذه العيادة. انتظر 15 دقيقة ثم حاول مجددًا.'],
        forbidden: [403, 'Your account cannot do this', 'حسابك لا يملك هذه الصلاحية'],
      }[r.result];
      if (fail) return new HttpError(fail[0], fail[1], { code: r.result, ar: fail[2] }); // returned, so the attempt is kept
      return created({ request_id: r.request_id, first_name: r.first_name, status: 'pending' });
    });

  route('get', '/api/clinic/access-requests', STAFF_ROLES, 'My clinic’s access requests and their status. The patient’s name appears once they approve.', async (req, t) => {
    return t.all(`
      SELECT r.request_id, r.status, ${tsLocal('r.requested_at')} AS requested_at, ${tsLocal('r.decided_at')} AS decided_at,
             r.patient_id, p.name AS patient_name, p.name_ar AS patient_name_ar, p.mrn, maak_staff_name(r.requested_by) AS requested_by,
             EXISTS (SELECT 1 FROM access_grant g WHERE g.request_id = r.request_id AND g.revoked_at IS NULL) AS active
      FROM access_request r LEFT JOIN patient p ON p.patient_id = r.patient_id
      WHERE r.clinic_id = @c ORDER BY r.requested_at DESC LIMIT 30`, { c: req.user.clinic_id });
  });

  route('get', '/api/clinic/connect', STAFF_ROLES, 'Address and QR code for opening the patient app on a phone.', async (req) => {
    const url = `${publicBase(req)}/patient/`;
    return { url, svg: await QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#11685E', light: '#ffffff' } }) };
  });

  // ================================================================ PATIENT
  route('get', '/api/me/record', ['patient'], 'My released record: profile, finalised consultations (never a private note), prescriptions, appointments, reminders.', async (req, t) => {
    const pid = req.user.patient_id;
    const patient = await t.get('SELECT * FROM patient WHERE patient_id = @p', { p: pid });
    const profile = await t.get('SELECT * FROM patient_profile WHERE patient_id = @p', { p: pid });
    if (profile) profile.coded = await codedFor(t, pid, true);
    const visits = await visitsFor(t, 'v.patient_id = @p', { p: pid });
    const appointments = await t.all(`
      SELECT a.appointment_id, a.starts_at, a.reason, a.status, c.name AS clinic_name, c.name_ar AS clinic_name_ar, c.phone AS clinic_phone, c.area AS clinic_area, c.address AS clinic_address, c.lat AS clinic_lat, c.lng AS clinic_lng,
             d.name AS doctor_name, d.name_ar AS doctor_name_ar
      FROM appointment a JOIN clinic c ON c.clinic_id = a.clinic_id JOIN doctor d ON d.doctor_id = a.doctor_id
      WHERE a.patient_id = @p AND a.status IN ('booked', 'checked_in') AND a.starts_at >= @today ORDER BY a.starts_at`, { p: pid, today: `${ymd()} 00:00` });
    const reminders = await t.all(`
      SELECT f.follow_up_id, f.due_date, f.reason, f.status, c.name AS clinic_name, c.name_ar AS clinic_name_ar, c.phone AS clinic_phone, c.area AS clinic_area, c.address AS clinic_address, c.lat AS clinic_lat, c.lng AS clinic_lng,
             d.name AS doctor_name, d.name_ar AS doctor_name_ar
      FROM follow_up f JOIN clinic c ON c.clinic_id = f.clinic_id JOIN doctor d ON d.doctor_id = f.doctor_id
      WHERE f.patient_id = @p AND f.status IN ('open', 'no_answer', 'reached')
        AND NOT EXISTS (SELECT 1 FROM appointment a WHERE a.patient_id = f.patient_id AND a.clinic_id = f.clinic_id
                        AND a.status = 'booked' AND a.starts_at >= @today)
      ORDER BY f.due_date`, { p: pid, today: `${ymd()} 00:00` });
    patient.home_clinic = await t.get('SELECT name, name_ar, area, address, phone, lat, lng FROM clinic WHERE clinic_id = @c', { c: patient.home_clinic_id });
    return { patient, profile: profile || null, today: ymd(), visits, appointments, reminders };
  });

  route('get', '/api/me/visits/:id/print', ['patient'], 'One of my finalised consultations, formatted as a printable prescription.', async (req, t) => {
    const out = await printable(t, 'v.visit_id = @id AND v.patient_id = @p', { id: id(req.params.id), p: req.user.patient_id });
    if (!out) throw new HttpError(404, 'Prescription not found', { ar: 'الوصفة غير موجودة' });
    return out;
  });

  route('get', '/api/me/access', ['patient'], 'My sharing: the active code, requests waiting for me, clinics with access, history and the access log.', async (req, t) => {
    const p = { p: req.user.patient_id };
    const code = await t.get(`
      SELECT code_id, code, ${tsLocal('expires_at')} AS expires_local, extract(epoch FROM expires_at - now())::int AS seconds_left
      FROM access_code WHERE patient_id = @p AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`, p);
    const requests = await t.all(`
      SELECT r.request_id, r.clinic_id, c.name AS clinic_name, c.name_ar AS clinic_name_ar, c.area, c.address, c.phone, c.lat, c.lng, maak_staff_name(r.requested_by) AS requested_by,
             ${tsLocal('r.requested_at')} AS requested_at
      FROM access_request r JOIN clinic c ON c.clinic_id = r.clinic_id
      WHERE r.patient_id = @p AND r.status = 'pending' ORDER BY r.requested_at`, p);
    const clinics = await t.all(`
      SELECT g.grant_id, g.clinic_id, c.name AS clinic_name, c.name_ar AS clinic_name_ar, c.area, c.address, c.phone, c.lat, c.lng, ${tsLocal('g.granted_at')} AS granted_at,
             coalesce((SELECT array_agg(s.category ORDER BY s.category) FROM grant_scope s WHERE s.grant_id = g.grant_id), '{}') AS scope,
             g.scope_mode
      FROM access_grant g JOIN clinic c ON c.clinic_id = g.clinic_id WHERE g.patient_id = @p AND g.revoked_at IS NULL ORDER BY g.granted_at`, p);
    const history = await t.all(`
      SELECT c.name AS clinic_name, c.name_ar AS clinic_name_ar, ${tsLocal('g.granted_at')} AS granted_at, ${tsLocal('g.revoked_at')} AS revoked_at
      FROM access_grant g JOIN clinic c ON c.clinic_id = g.clinic_id WHERE g.patient_id = @p AND g.revoked_at IS NOT NULL
      UNION ALL
      SELECT c.name, c.name_ar, ${tsLocal('r.requested_at')}, NULL FROM access_request r JOIN clinic c ON c.clinic_id = r.clinic_id
      WHERE r.patient_id = @p AND r.status = 'rejected' AND NOT EXISTS (SELECT 1 FROM access_grant g WHERE g.request_id = r.request_id)
      ORDER BY 3 DESC LIMIT 20`, p);
    const log = await t.all(`
      SELECT ${tsLocal('l.at')} AS at, l.action, c.name AS clinic_name, c.name_ar AS clinic_name_ar, maak_staff_name(l.user_id) AS by_name
      FROM access_log l JOIN clinic c ON c.clinic_id = l.clinic_id WHERE l.patient_id = @p ORDER BY l.at DESC LIMIT 40`, p);
    // The clinic that registered me reads my profile without a grant until I revoke it (round four §5).
    const home = await t.get(`SELECT c.clinic_id, c.name AS clinic_name, c.name_ar AS clinic_name_ar, c.area, c.address, c.phone, c.lat, c.lng,
                                     ${tsLocal('p.home_access_revoked_at')} AS revoked_at
                              FROM patient p JOIN clinic c ON c.clinic_id = p.home_clinic_id WHERE p.patient_id = @p`, p);
    return { code: code || null, requests, clinics, history, log, home: home || null };
  });

  route('post', '/api/me/codes', ['patient'], 'Generate a one-time access code (valid 10 minutes). Any earlier unused code is cancelled.', async (req, t) => {
    await t.run(`UPDATE access_code SET cancelled_at = now() WHERE patient_id = @p AND used_at IS NULL AND cancelled_at IS NULL`, { p: req.user.patient_id });
    for (let i = 0; i < 6; i++) {
      const code = newCode();
      const clash = await t.get('SELECT EXISTS (SELECT 1 FROM access_code WHERE code = @c) AS x', { c: code }); // RLS: only sees own codes
      if (clash.x) continue;
      try {
        await t.run('SAVEPOINT c');
        await t.run(`INSERT INTO access_code (patient_id, code, expires_at) VALUES (@p, @c, now() + make_interval(mins => @m))`,
          { p: req.user.patient_id, c: code, m: CODE_MINUTES });
        await t.run('RELEASE SAVEPOINT c');
        return created({ code, minutes: CODE_MINUTES });
      } catch (e) { await t.run('ROLLBACK TO SAVEPOINT c'); if (!/unique|duplicate/i.test(e.message)) throw e; }
    }
    throw new HttpError(503, 'Could not create a code. Try again.', { ar: 'تعذّر إنشاء رمز. حاول مجددًا.' });
  });

  route('post', '/api/me/codes/:id/cancel', ['patient'], 'Cancel my unused code.', async (req, t) => {
    const r = await t.run(`UPDATE access_code SET cancelled_at = now() WHERE code_id = @id AND patient_id = @p AND used_at IS NULL AND cancelled_at IS NULL`,
      { id: id(req.params.id), p: req.user.patient_id });
    return { cancelled: r.changes };
  });

  route('post', '/api/me/requests/:id', ['patient'],
    'Approve a clinic’s request for access, naming what it may see ({approve:true, categories:[visits, prescriptions, orders, results, profile]}, at least one), or reject it ({approve:false}).', async (req, t) => {
      const b = req.body || {};
      const approve = b.approve === true;
      const cats = [...new Set((Array.isArray(b.categories) ? b.categories : []).filter((c) => SHARE_CATEGORIES.includes(c)))];
      if (approve && !cats.length) {
        throw new HttpError(400, 'Choose at least one thing to share before approving.', { code: 'no_categories', ar: 'اختر شيئًا واحدًا على الأقل للمشاركة قبل الموافقة.' });
      }
      const r = await t.get('SELECT maak_decide_request(@id, @a, @c::text[]) AS r', { id: id(req.params.id), a: approve, c: `{${cats.join(',')}}` });
      if (r.r === 'not_found') throw new HttpError(404, 'Request not found', { ar: 'الطلب غير موجود' });
      if (r.r === 'already_decided') throw new HttpError(409, 'You already answered this request', { ar: 'لقد أجبت على هذا الطلب من قبل' });
      if (r.r === 'no_categories') throw new HttpError(400, 'Choose at least one thing to share before approving.', { code: 'no_categories', ar: 'اختر شيئًا واحدًا على الأقل للمشاركة قبل الموافقة.' });
      return { result: r.r, categories: approve ? SHARE_CATEGORIES.filter((c) => cats.includes(c)) : [] };
    });

  route('post', '/api/me/access/:clinicId/revoke', ['patient'], 'Revoke a clinic’s access. It keeps only the records it wrote itself.', async (req, t) => {
    const r = await t.get('SELECT maak_revoke(@c) AS n', { c: id(req.params.clinicId) });
    return { revoked: r.n };
  });

  require('./clinical')({ mineDoc, route, db, HttpError, bad, str, opt, id, isDate, ymd, addDays, created, STAFF_ROLES, auth, patientOr403, tsLocal, demo, assertFree, doctorOf,
    drugWarnings, staffName: async (t, u) => (u ? (await t.get('SELECT maak_staff_name(@u) AS n', { u })).n : null) });

  // ================================================================ API index (the "back end" link)
  app.get(['/api', '/api/'], (req, res) => res.type('html').send(apiIndex(INDEX, publicBase(req))));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // ================================================================ database explorer
  app.use('/db', explorer.router(db, { onReset: () => seed(db) }));

  // ================================================================ front ends
  app.get('/patient/sw.js', (req, res, next) => { res.set('Service-Worker-Allowed', '/patient/'); next(); });
  app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
  app.get('/', (req, res) => res.type('html').send(landing(publicBase(req))));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    let extra = err.extra || {};
    // A Row Level Security refusal from PostgreSQL is a permission error, not a crash.
    if (status === 500 && /row-level security|permission denied/i.test(err.message || '')) {
      status = 403; extra = { code: 'rls', ar: 'رفضت قاعدة البيانات هذه العملية لعدم وجود صلاحية' };
      err.message = 'The database refused this: your account has no permission for it';
    }
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on the server' : err.message, ...extra });
  });

  return app;
}

function publicBase(req) {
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
  body{max-width:1000px;margin:0 auto;padding:40px 16px 80px} h1{font-size:30px;margin:18px 0 6px} h2{margin-top:36px}
  .lead{color:var(--ink-2);font-size:18px;max-width:720px} .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin:28px 0}
  .tile{display:block;padding:20px;text-decoration:none;color:inherit} .tile b{display:block;font-size:18px;color:var(--teal-ink);margin-bottom:4px}
  .tile:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
  .tile code,.mono{font-size:14px;color:var(--muted);word-break:break-all} .table-wrap{overflow-x:auto} table{width:100%;border-collapse:collapse;font-size:15px}
  th,td{text-align:start;padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top} th{font-size:13px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
  .m{font-weight:700;font-size:13px;padding:2px 8px;border-radius:6px;background:var(--teal-soft);color:var(--teal-ink)} .m.POST,.m.PUT{background:#fbf0dc;color:#6e4510} .m.PATCH{background:#eeeaf6;color:#4f3b85}
</style>`;

function landing(base) {
  const staffRows = STAFF.filter((s) => s[1] === 'assistant' || s[1] === 'doctor').map(([email, role, name, clinic]) =>
    `<tr><td>${esc(name)}</td><td>${role === 'assistant' ? 'Front desk' : 'Doctor'}</td><td>${clinic === 1 ? 'Nile Family Clinic' : 'Shams Cardiology Centre'}</td><td><code>${email}</code></td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Ma'ak — معك</title><meta name="description" content="Ma'ak: electronic medical record for small outpatient clinics, with a patient-controlled record that travels with the patient.">
  <link rel="icon" href="/patient/icons/icon-192.png">${PAGE_CSS}</head><body>
  <header><a class="brand" href="/"><span class="mark" aria-hidden="true">معك</span><span>Ma'ak</span></a></header>
  <main>
  <h1>An electronic medical record for small clinics, controlled by the patient</h1>
  <p class="lead">A functional web application with a PostgreSQL database, a REST back end with real sign-in, and two front ends in English and Arabic. Every link below is live.</p>
  <p style="margin-top:22px"><a class="btn primary big" href="/signin/">Sign in — patient, front desk or doctor</a></p>
  <nav class="tiles" aria-label="Parts of the application">
    <a class="card tile" href="/clinic/"><b>Clinic app →</b>Front desk and doctors: patients, records, consultations, prescriptions, schedule, queue, follow-ups, access requests.<br><code>${esc(base)}/clinic/</code></a>
    <a class="card tile" href="/patient/"><b>Patient app →</b>Mobile-first: my record and prescriptions, reminders, access codes, approve or revoke clinics.<br><code>${esc(base)}/patient/</code></a>
    <a class="card tile" href="/join/"><b>Join Ma'ak →</b>A clinic or hospital applies with its Ministry of Health licence and Medical Syndicate numbers. No account until it is verified.<br><code>${esc(base)}/join/</code></a>
    <a class="card tile" href="/admin/"><b>Platform admin →</b>The Ma'ak team checks licences, approves or turns down clinics, and adds staff accounts. Cannot open patient records.<br><code>${esc(base)}/admin/</code></a>
    <a class="card tile" href="/api"><b>Back end (API) →</b>Every endpoint, its method and who may call it.<br><code>${esc(base)}/api</code></a>
    <a class="card tile" href="/db"><b>Database →</b>Every table, key and row; run read-only SQL as any user to see Row Level Security at work.<br><code>${esc(base)}/db</code></a>
    <a class="card tile" href="${REPO_URL}"><b>Source code →</b>Schema with security policies, server, tests and documentation.<br><code>${REPO_URL}</code></a>
  </nav>
  <h2>Fictional demo accounts</h2>
  <p>Password for every account: <code>${PASSWORD}</code></p>
  <div class="table-wrap"><table class="card" style="margin-top:12px"><thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Clinic</th><th scope="col">Email</th></tr></thead><tbody>
  ${staffRows}
  <tr><td>Fatma Hassan (and 5 more patients)</td><td>Patient</td><td>—</td><td><code>fatma.hassan@patient.example</code></td></tr>
  <tr><td>Platform admin (sign in at <a href="/admin/">/admin/</a>)</td><td>Ma'ak team</td><td>—</td><td><code>admin@maak.example</code></td></tr>
  <tr><td>Database explorer</td><td>Examiner</td><td>—</td><td><code>examiner@maak.example</code></td></tr></tbody></table></div>
  <p class="muted small" style="margin-top:14px">All people, clinics and records are invented for demonstration.</p>
  </main></body></html>`;
}

function apiIndex(routes, base) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Ma'ak API</title><link rel="icon" href="/patient/icons/icon-192.png">${PAGE_CSS}</head><body>
  <header><a class="brand" href="/"><span class="mark" aria-hidden="true">معك</span><span>Ma'ak</span></a></header>
  <main>
  <h1>Back end — REST API</h1>
  <p class="lead">Node.js + Express over PostgreSQL. JSON in, JSON out. Sign in with <code>POST /api/auth/login</code> and send the token as
  <code>Authorization: Bearer &lt;token&gt;</code>. Your clinic, role and patient record come from the token, never from the request.
  Each request runs as the restricted database role <code>maak_app</code>, so PostgreSQL Row Level Security filters every query.</p>
  <p style="margin-top:12px">Try it now: <a href="/api/health">${esc(base)}/api/health</a></p>
  <div class="table-wrap"><table class="card" style="margin-top:20px"><thead><tr><th scope="col">Method</th><th scope="col">Path</th><th scope="col">Who</th><th scope="col">What it does</th></tr></thead><tbody>
  ${routes.map((r) => `<tr><td><span class="m ${r.method}">${r.method}</span></td><td class="mono">${esc(r.path)}</td><td>${esc(r.who)}</td><td>${esc(r.desc)}</td></tr>`).join('')}
  </tbody></table></div></main></body></html>`;
}

// Open the database once per process (also used by the Vercel function in api/index.js).
let ready = null;
function getApp() {
  if (!ready) {
    ready = (async () => {
      const db = await dbm.open();
      // Reference lists (drug register, conditions, allergens) load into empty tables only, so a running
      // site gets them on its next start without a reset and without touching anyone's data.
      const loaded = await loadReference(db);
      if (loaded.length) console.log(`Reference data loaded: ${loaded.join(', ')}.`);
      if (await dbm.isEmpty(db)) { await seed(db); console.log('First run: loaded demo data.'); }
      // December 2026 season data: added once to a running demo site, never by a reset (seed-season.js).
      // A failure here rolls back (one transaction) and is logged; the site still starts.
      try {
        const season = await topUpSeason(db);
        if (season) console.log(`Season top-up added: ${JSON.stringify(season)}.`);
      } catch (e) { console.error(`Season top-up skipped: ${e.message}`); }
      return createApp(db);
    })();
    ready.catch(() => { ready = null; });
  }
  return ready;
}

module.exports = { createApp, getApp };

if (require.main === module) {
  (async () => {
    // Open the port at once (hosts like Render wait for it); requests wait until the database is ready.
    const port = Number(process.env.PORT) || 3000;
    const starting = getApp();
    starting.catch((e) => { console.error(`\n  Ma'ak could not start: ${e.message}\n`); process.exit(1); });
    require('http').createServer((req, res) => {
      starting.then((app) => app(req, res), () => { res.statusCode = 503; res.end('Starting failed'); });
    }).listen(port, '0.0.0.0', async () => {
      await starting;
      const lan = lanUrls(port);
      console.log(`\n  Ma'ak — معك\n`);
      console.log(`  Open:   http://localhost:${port}/`);
      if (lan.length && !process.env.RENDER) {
        console.log(`  Phone:  ${lan[0]}/patient/   (same Wi-Fi)\n`);
        console.log(await QRCode.toString(`${lan[0]}/patient/`, { type: 'terminal', small: true }));
      }
      console.log('  Ctrl+C to stop.\n');
    });
  })().catch((e) => { console.error(e); process.exit(1); });
}
