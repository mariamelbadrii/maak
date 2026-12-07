'use strict';
// Fictional demonstration data. Every person, clinic, phone number and email here is invented.
// Dates are relative to "today", so the schedule and the call list are always live.
// Reset from the database explorer (/db) or with `npm run reset`.
//
// Clinical content is illustrative. The prescription doses below are common standard adult
// regimens and are the ONLY doses in the system — the app never suggests a dose; doctors type them.
//
// Accounts (password for all: Maak#2026)
//   Nile Family Clinic       nadia@nile-clinic.example (front desk)
//                            dr.mona@nile-clinic.example, dr.karim@nile-clinic.example (doctors)
//   Shams Cardiology Centre  samar@shams-cardio.example (front desk)
//                            dr.hesham@shams-cardio.example (doctor)
//   Patients                 e.g. fatma.hassan@patient.example, ahmed.samir@patient.example
//   Database explorer        examiner@maak.example (read-only, /db)

const { ymd, addDays, stamp } = require('./time');
const fs = require('fs');
const path = require('path');
const { hashPassword } = require('./auth');
const { SPECIALTIES, ORDER_TYPES, TEMPLATES } = require('./seed-reference');

// Synthetic images drawn by scripts/make-demo-media.js and committed (Render's disk is wiped on each deploy).
const media = (f) => fs.readFileSync(path.join(__dirname, 'seed', 'media', f));

const PASSWORD = 'Maak#2026';

const CLINICS = [
  // ..., specialty, fee first visit (كشف), fee follow-up (إعادة) in EGP
  [1, 'Nile Family Clinic', 'عيادة النيل للأسرة', 'Maadi, Cairo', '02 2358 4410', 'polyclinic', 'DEMO-MOH-0417', 'general_practice', 300, 150],
  [2, 'Shams Cardiology Centre', 'مركز شمس لأمراض القلب', 'Heliopolis, Cairo', '02 2417 9063', 'centre', 'DEMO-MOH-0932', 'cardiology', 500, 250],
];
const DOCTORS = [
  [1, 1, 'Dr. Mona Fathy', 'د. منى فتحي', 'Family Medicine', 'DEMO-SYN-20411'],
  [2, 1, 'Dr. Karim Adel', 'د. كريم عادل', 'Internal Medicine', 'DEMO-SYN-31876'],
  [3, 2, 'Dr. Hesham Nassar', 'د. هشام نصار', 'Cardiology', 'DEMO-SYN-15530'],
];
// id, name, Arabic name, phone, email, date of birth, sex, home clinic
// Street addresses are invented; the areas are real Cairo districts.
const ADDRESSES = { 1: '21 Road 233, Degla', 2: '7 El-Merghany Street' };
// Fictional 14-digit national numbers (century, birth date, governorate 01 = Cairo, serial, check digit).
// Youssef has none: a patient without a national ID must still be registered and found.
const NATIONAL_IDS = { 1: '26803140101235', 2: '27909020102484', 4: '29012080103361', 5: '25501300101972', 6: '28604170102519' };
const PATIENTS = [
  [1, 'Ahmed Samir', 'أحمد سمير', '0100 214 7781', 'ahmed.samir@patient.example', '1968-03-14', 'M', 1],
  [2, 'Fatma Hassan', 'فاطمة حسن', '0122 509 3316', 'fatma.hassan@patient.example', '1979-09-02', 'F', 1],
  [3, 'Youssef Ibrahim', 'يوسف إبراهيم', '0111 830 4529', 'youssef.ibrahim@patient.example', '1995-06-21', 'M', 1],
  [4, 'Nour El-Sayed', 'نور السيد', '0106 772 1904', 'nour.elsayed@patient.example', '1990-12-08', 'F', 1],
  [5, 'Mahmoud Abdel-Rahman', 'محمود عبد الرحمن', '0127 345 8860', 'mahmoud.abdelrahman@patient.example', '1955-01-30', 'M', 2],
  [6, 'Salma Mostafa', 'سلمى مصطفى', '0155 618 2047', 'salma.mostafa@patient.example', '1986-04-17', 'F', 1],
];
// email, role, display name, clinic, doctor
const STAFF = [
  ['nadia@nile-clinic.example', 'assistant', 'Nadia Kamel', 1, null],
  ['dr.mona@nile-clinic.example', 'doctor', 'Dr. Mona Fathy', 1, 1],
  ['dr.karim@nile-clinic.example', 'doctor', 'Dr. Karim Adel', 1, 2],
  ['samar@shams-cardio.example', 'assistant', 'Samar Fouad', 2, null],
  ['dr.hesham@shams-cardio.example', 'doctor', 'Dr. Hesham Nassar', 2, 3],
  ['examiner@maak.example', 'examiner', 'Examiner (read-only database)', null, null],
  ['admin@maak.example', 'admin', 'Ma\'ak platform admin', null, null],
];

const PROFILES = {
  1: ['No known drug allergies', 'Essential hypertension', 'Amlodipine 5 mg once daily; Bisoprolol 2.5 mg once daily', 'Smoker. Brother had a myocardial infarction last year.'],
  2: ['Sulfonamides — rash', 'Type 2 diabetes mellitus', 'Metformin 500 mg twice daily with meals', 'Two uncomplicated pregnancies.'],
  3: ['No known drug allergies', null, null, 'No significant past history.'],
  4: ['Latex — contact dermatitis', null, null, null],
  5: ['No known drug allergies', 'Stable angina (under investigation); raised cholesterol', 'Atorvastatin 20 mg once daily at night', 'Retired. Ex-smoker.'],
  6: ['No known drug allergies', 'Chronic lower back pain', 'Omeprazole 20 mg once daily before breakfast (short course)', null],
};

// rx: drug, dose, route, frequency, duration, instructions
function visits(d) {
  return [
    // Ahmed Samir: hypertension at Nile, referred to Shams (and gave Shams access)
    { id: 1, patient: 1, clinic: 1, doctor: 2, date: d(-140),
      complaint: 'Morning headaches for two weeks', examination: 'BP 158/96 and 156/94 (two readings). Pulse 78 regular. BMI 29.',
      diagnosis: 'Essential hypertension (new diagnosis)', plan: 'Start amlodipine. Reduce salt, walk daily. Review in 6 weeks.',
      private_note: 'Smokes ~10/day; asked us not to mention it in front of his son. Worried about medicine cost — prefers local generics.',
      summary: 'New diagnosis of essential hypertension. BP 158/96 on two readings. Started amlodipine. Lifestyle advice given.',
      rx: [['Amlodipine', '5 mg', 'Oral', 'Once daily', '30 days', null]] },
    { id: 2, patient: 1, clinic: 1, doctor: 2, date: d(-95),
      complaint: 'Hypertension review', examination: 'BP 134/84. No ankle swelling.',
      diagnosis: 'Essential hypertension — controlled', plan: 'Continue amlodipine. Review in 3 months.',
      private_note: 'Still smoking. Discussed quitting; not ready. Revisit next time.',
      summary: 'BP 134/84 on amlodipine 5 mg. Tolerating well. Continue.',
      rx: [['Amlodipine', '5 mg', 'Oral', 'Once daily', '90 days', null]] },
    { id: 3, patient: 1, clinic: 1, doctor: 2, date: d(-20),
      complaint: 'Intermittent palpitations, worse on stairs', examination: 'Pulse 84, irregular at times. BP 138/86. ECG: sinus rhythm, no acute changes.',
      diagnosis: 'Palpitations — for cardiology assessment', plan: 'Refer to cardiology. Continue amlodipine.',
      private_note: 'Anxious since his brother’s MI last year. Reassured. Family history may be driving symptoms.',
      summary: 'Palpitations for 1 month. ECG in clinic: sinus rhythm, no acute changes. Referred to cardiology. Remains on amlodipine 5 mg.',
      follow_up: [d(4), 'Review after cardiology assessment'], rx: [['Amlodipine', '5 mg', 'Oral', 'Once daily', '30 days', null]] },
    // Written by Shams. Nile holds no grant, so Nile never sees this one.
    { id: 4, patient: 1, clinic: 2, doctor: 3, date: d(-9),
      complaint: 'Palpitations (referred by Nile Family Clinic)', examination: 'Holter: occasional ventricular ectopics, no sustained arrhythmia. Echo: normal.',
      diagnosis: 'Benign ectopic beats', plan: 'Start bisoprolol for symptom control. Avoid excess caffeine.',
      private_note: 'Holter arranged privately via a colleague — not billed through the centre.',
      summary: 'Holter: occasional ventricular ectopics, no sustained arrhythmia. Echo normal. Started bisoprolol for symptom control.',
      rx: [['Bisoprolol', '2.5 mg', 'Oral', 'Once daily', '30 days', null]] },
    // Fatma Hassan: type 2 diabetes
    { id: 5, patient: 2, clinic: 1, doctor: 1, date: d(-110),
      complaint: 'Thirst and frequent urination', examination: 'Fasting glucose 168 mg/dL, HbA1c 7.6%. BMI 31.',
      diagnosis: 'Type 2 diabetes mellitus (new diagnosis)', plan: 'Start metformin. Diet advice for patient and family. HbA1c in 3 months.',
      private_note: 'Husband does the shopping; diet advice should go to both of them.',
      summary: 'New type 2 diabetes. Fasting glucose 168 mg/dL, HbA1c 7.6%. Started metformin. Diet advice given.',
      rx: [['Metformin', '500 mg', 'Oral', 'Twice daily', '90 days', 'With meals']] },
    { id: 6, patient: 2, clinic: 1, doctor: 1, date: d(-19),
      complaint: 'Diabetes review', examination: 'HbA1c 7.0%. Feet: sensation normal, pulses present.',
      diagnosis: 'Type 2 diabetes mellitus — improving', plan: 'Continue metformin. Repeat HbA1c in 3 months.',
      private_note: 'Admits skipping evening dose during busy weeks.',
      summary: 'HbA1c 7.0%. No hypoglycaemia. Continue metformin. Repeat HbA1c in 3 months.',
      follow_up: [d(-2), 'Diabetes review — HbA1c result'], rx: [['Metformin', '500 mg', 'Oral', 'Twice daily', '90 days', 'With meals']] },
    // Youssef Ibrahim: acute visit
    { id: 7, patient: 3, clinic: 1, doctor: 1, date: d(-8),
      complaint: 'Sore throat and fever for 3 days', examination: 'Temp 38.4 °C. Exudate on both tonsils. Tender neck nodes.',
      diagnosis: 'Acute tonsillitis', plan: 'Antibiotic course and paracetamol. Fluids and rest. Return if worse.',
      private_note: 'Needs a sick note for work — given 3 days.',
      summary: 'Acute tonsillitis, temp 38.4 °C, exudate on both tonsils. Antibiotic course and paracetamol.',
      follow_up: [d(-1), 'Check tonsillitis has settled'],
      rx: [['Amoxicillin', '500 mg', 'Oral', 'Three times daily', '7 days', 'Complete the course'],
        ['Paracetamol', '500 mg', 'Oral', 'Every 6 hours if needed', '5 days', 'For fever or pain']] },
    // Salma Mostafa: dyspepsia
    { id: 8, patient: 6, clinic: 1, doctor: 2, date: d(-16),
      complaint: 'Epigastric burning after meals', examination: 'Mild epigastric tenderness. No masses. No weight loss.',
      diagnosis: 'Dyspepsia', plan: 'Stop ibuprofen. Short proton-pump-inhibitor course. Review if not settled.',
      private_note: 'Taking ibuprofen most days for back pain — not on her list. Advised to stop.',
      summary: 'Dyspepsia, likely NSAID-related. Advised to stop ibuprofen. Short PPI course.',
      follow_up: [d(5), 'Dyspepsia review'], rx: [['Omeprazole', '20 mg', 'Oral', 'Once daily', '14 days', 'Before breakfast']] },
    // Mahmoud Abdel-Rahman: Shams' own patient
    { id: 9, patient: 5, clinic: 2, doctor: 3, date: d(-25),
      complaint: 'Chest tightness on exertion', examination: 'BP 142/88. Heart sounds normal. ECG: no acute changes. LDL raised.',
      diagnosis: 'Stable angina — under investigation', plan: 'Start atorvastatin. Stress test planned.',
      private_note: 'Declined stress test for now (cost). Daughter will pay next month.',
      summary: 'Exertional chest tightness. ECG: no acute changes. Lipids raised. Started atorvastatin; stress test planned.',
      follow_up: [d(3), 'Stress test result'], rx: [['Atorvastatin', '20 mg', 'Oral', 'Once daily', '30 days', 'At night']] },
  ];
}

async function seed(db) {
  const today = ymd();
  const d = (n) => addDays(today, n);
  const at = (n, hhmm) => `${d(n)} ${hhmm}`;
  const hash = hashPassword(PASSWORD);
  const now = stamp();

  await db.tx(async (t) => {
    await t.run(`TRUNCATE audit_event, password_reset, notification, grant_scope, appointment_change, doctor_block, receipt,
                 visit_charge, referral, visit_vitals, template_field, consult_template, order_attachment, order_result, clinic_order,
                 order_type, specialty, clinic_application, access_log, access_grant, access_request, code_attempt, access_code, follow_up, prescription,
                 visit_private_note, visit_clinical, visit, appointment, user_session, user_account, patient_profile,
                 patient, doctor, clinic RESTART IDENTITY CASCADE`);

    // Reference lists
    const spec = {};
    for (const [code, label, ar] of SPECIALTIES) {
      spec[code] = (await t.get('INSERT INTO specialty (code, label, label_ar) VALUES (@code, @label, @ar) RETURNING specialty_id', { code, label, ar })).specialty_id;
    }
    for (const [code, label, ar, site, sort] of ORDER_TYPES) {
      await t.run('INSERT INTO order_type (code, label, label_ar, needs_site, sort) VALUES (@code, @label, @ar, @site, @sort)', { code, label, ar, site, sort });
    }
    for (const tpl of TEMPLATES) {
      const tid = (await t.get('INSERT INTO consult_template (specialty_id, name, name_ar) VALUES (@s, @n, @a) RETURNING template_id',
        { s: tpl.specialty ? spec[tpl.specialty] : null, n: tpl.name, a: tpl.name_ar })).template_id;
      let sort = 0;
      for (const [target, label, ar, kind, options, optionsAr] of tpl.fields) {
        await t.run(`INSERT INTO template_field (template_id, target, label, label_ar, kind, options, options_ar, sort)
                     VALUES (@tid, @target, @label, @ar, @kind, @options, @optionsAr, @sort)`, { tid, target, label, ar, kind, options, optionsAr, sort: sort++ });
      }
    }

    for (const [id, name, ar, area, phone, type, licence, sp, f1, f2] of CLINICS) {
      await t.run(`INSERT INTO clinic (clinic_id, name, name_ar, area, phone, facility_type, moh_licence_no, joined_at, specialty_id, fee_first, fee_follow_up)
                   VALUES (@id, @name, @ar, @area, @phone, @type, @licence, now() - interval '200 days', @sp, @f1, @f2)`,
      { id, name, ar, area, phone, type, licence, sp: spec[sp], f1, f2 });
      await t.run('UPDATE clinic SET address = @a WHERE clinic_id = @id', { id, a: ADDRESSES[id] || null });
    }
    // The old free-text specialty is kept (nothing that reads it breaks) and backfilled into the controlled list.
    const fromText = (txt) => { const l = String(txt || '').toLowerCase(); if (!l) return null; const hit = SPECIALTIES.find(([, label]) => label.toLowerCase().includes(l) || l.includes(label.toLowerCase().split(' /')[0])); return hit ? spec[hit[0]] : null; };
    for (const [id, clinic, name, ar, specialty, syn] of DOCTORS) {
      await t.run(`INSERT INTO doctor (doctor_id, clinic_id, name, name_ar, specialty, syndicate_no, specialty_id)
                   VALUES (@id, @clinic, @name, @ar, @specialty, @syn, @sid)`, { id, clinic, name, ar, specialty, syn, sid: fromText(specialty) });
    }
    for (const [id, name, ar, phone, email, dob, sex, home] of PATIENTS) {
      await t.run(`INSERT INTO patient (patient_id, name, name_ar, phone, email, date_of_birth, sex, home_clinic_id, created_at)
                   VALUES (@id, @name, @ar, @phone, @email, @dob, @sex, @home, @c)`, { id, name, ar, phone, email, dob, sex, home, c: `${d(-200)} 10:00` });
      if (NATIONAL_IDS[id]) await t.run('UPDATE patient SET national_id = @n WHERE patient_id = @id', { id, n: NATIONAL_IDS[id] });
      const p = PROFILES[id];
      await t.run(`INSERT INTO patient_profile (patient_id, allergies, chronic_conditions, current_medications, medical_history, updated_at, updated_by)
                   VALUES (@id, @a, @c, @m, @h, @at, 'Seed data')`, { id, a: p[0], c: p[1], m: p[2], h: p[3], at: now });
    }

    const appts = [
      // patient, doctor, clinic, starts, minutes, reason, status, walk-in, checked in, cancel reason/by/at
      [6, 2, 1, at(0, '09:30'), 15, 'Dyspepsia review', 'completed', false, at(0, '09:24')],
      [2, 1, 1, at(0, '10:00'), 15, 'Diabetes review', 'cancelled', false, null, 'Patient request', 'Nadia Kamel', `${d(-1)} 16:40`],
      [4, 1, 1, at(0, '10:30'), 20, 'Skin rash', 'booked', false],
      [3, 1, 1, at(0, '11:15'), 15, 'Still has cough', 'checked_in', true, at(0, '11:02')],
      [5, 2, 1, at(0, '12:00'), 15, 'Second opinion — blood pressure', 'booked', false],
      [1, 2, 1, at(0, '18:30'), 15, 'Blood pressure check', 'cancelled', false, null, 'Rescheduled', 'Nadia Kamel', `${d(-2)} 11:05`],
      [1, 2, 1, at(3, '11:00'), 15, 'Hypertension review', 'booked', false],
      [5, 3, 2, at(0, '17:00'), 20, 'Angina follow-up', 'booked', false],
      [1, 3, 2, at(0, '17:30'), 15, 'Bisoprolol review', 'booked', false],
    ];
    // The past week's finished appointments, so "This week" and "patients seen" have something to show.
    // [days ago, doctor, clinic, how many]; patients 2-6 take turns.
    const WEEK = [[1, 1, 1, 3], [1, 2, 1, 2], [2, 1, 1, 2], [2, 2, 1, 1], [3, 1, 1, 4], [5, 1, 1, 1], [5, 2, 1, 3], [6, 1, 1, 2], [1, 3, 2, 2], [3, 3, 2, 1]];
    let turn = 0;
    for (const [ago, doctor, clinic, n] of WEEK) {
      for (let i = 0; i < n; i++) {
        const hh = String(10 + i).padStart(2, '0');
        appts.push([2 + (turn++ % 5), doctor, clinic, at(-ago, `${hh}:${doctor === 2 ? '30' : '00'}`), 15, 'Review', 'completed', false, at(-ago, `${hh}:${doctor === 2 ? '25' : '00'}`)]);
      }
    }
    for (const [patient, doctor, clinic, starts, dur, reason, status, walk, cin, cr, cb, ca] of appts) {
      await t.run(`INSERT INTO appointment (patient_id, doctor_id, clinic_id, starts_at, duration_min, reason, status, is_walk_in,
                                            checked_in_at, completed_at, cancel_reason, cancelled_by, cancelled_at, created_by)
                   VALUES (@patient, @doctor, @clinic, @starts, @dur, @reason, @status, @walk, @cin, @done, @cr, @cb, @ca, 'Seed data')`,
      { patient, doctor, clinic, starts, dur, reason, status, walk, cin: cin || null, done: status === 'completed' ? `${starts.slice(0, 10)} 09:41` : null,
        cr: cr || null, cb: cb || null, ca: ca || null });
    }

    for (const v of visits(d)) {
      await t.run(`INSERT INTO visit (visit_id, patient_id, clinic_id, doctor_id, visit_date, status, shareable_summary,
                                      follow_up_due, follow_up_reason, created_at, updated_at, finalised_at)
                   VALUES (@id, @patient, @clinic, @doctor, @date, 'final', @summary, @fu, @fur, @c, @c, @c)`,
      { id: v.id, patient: v.patient, clinic: v.clinic, doctor: v.doctor, date: v.date, summary: v.summary,
        fu: v.follow_up ? v.follow_up[0] : null, fur: v.follow_up ? v.follow_up[1] : null, c: `${v.date} 12:00` });
      await t.run(`INSERT INTO visit_clinical (visit_id, complaint, examination, diagnosis, treatment_plan) VALUES (@id, @c, @e, @dx, @p)`,
        { id: v.id, c: v.complaint, e: v.examination, dx: v.diagnosis, p: v.plan });
      await t.run('INSERT INTO visit_private_note (visit_id, note) VALUES (@id, @n)', { id: v.id, n: v.private_note });
      for (const [drug, dose, route, frequency, duration, instructions] of v.rx) {
        await t.run(`INSERT INTO prescription (visit_id, drug, dose, route, frequency, duration, instructions)
                     VALUES (@v, @drug, @dose, @route, @frequency, @duration, @instructions)`, { v: v.id, drug, dose, route, frequency, duration, instructions });
      }
      if (v.follow_up) {
        await t.run(`INSERT INTO follow_up (visit_id, patient_id, clinic_id, doctor_id, due_date, reason)
                     VALUES (@v, @p, @c, @d, @due, @r)`, { v: v.id, p: v.patient, c: v.clinic, d: v.doctor, due: v.follow_up[0], r: v.follow_up[1] });
      }
    }

    // The first doctor of each clinic owns its account: manages staff logins and fees (US-7.4).
    const OWNERS = ['dr.mona@nile-clinic.example', 'dr.hesham@shams-cardio.example'];
    for (const [email, role, name, clinic, doctor] of STAFF) {
      await t.run(`INSERT INTO user_account (email, password_hash, role, display_name, clinic_id, doctor_id, clinic_owner)
                   VALUES (@email, @hash, @role, @name, @clinic, @doctor, @owner)`, { email, hash, role, name, clinic, doctor, owner: OWNERS.includes(email) });
    }
    for (const [id, name, , , email] of PATIENTS) {
      await t.run(`INSERT INTO user_account (email, password_hash, role, display_name, patient_id)
                   VALUES (@email, @hash, 'patient', @name, @id)`, { email, hash, name, id });
    }

    // Ahmed gave Shams access 12 days ago: code -> request -> his approval -> grant.
    const samar = (await t.get(`SELECT user_id FROM user_account WHERE email = 'samar@shams-cardio.example'`)).user_id;
    const hesham = (await t.get(`SELECT user_id FROM user_account WHERE email = 'dr.hesham@shams-cardio.example'`)).user_id;
    const code = await t.get(`INSERT INTO access_code (patient_id, code, created_at, expires_at, used_at, used_by_clinic_id)
                 VALUES (1, 'HK7P3W', now() - interval '12 days 31 minutes', now() - interval '12 days 21 minutes',
                         now() - interval '12 days 29 minutes', 2) RETURNING code_id`);
    const req = await t.get(`INSERT INTO access_request (patient_id, clinic_id, code_id, requested_by, requested_at, status, decided_at)
                 VALUES (1, 2, @code, @u, now() - interval '12 days 29 minutes', 'approved', now() - interval '12 days 27 minutes')
                 RETURNING request_id`, { code: code.code_id, u: samar });
    await t.run(`INSERT INTO access_grant (patient_id, clinic_id, request_id, granted_at)
                 VALUES (1, 2, @r, now() - interval '12 days 27 minutes')`, { r: req.request_id });
    await t.run(`INSERT INTO access_log (patient_id, clinic_id, user_id, at, action) VALUES
                 (1, 2, @s, now() - interval '12 days 29 minutes', 'requested_access'),
                 (1, 2, @h, now() - interval '9 days 2 hours', 'opened_record')`, { s: samar, h: hesham });

    // Two clinics waiting to join: one pending review, one already turned down.
    await t.run(`INSERT INTO clinic_application (ref, facility_name, facility_name_ar, facility_type, city, address, phone,
                   moh_licence_no, syndicate_reg_no, director_name, director_name_ar, director_syndicate_no, director_specialty,
                   contact_is_director, contact_name, contact_email, contact_phone, submitted_at)
                 VALUES ('J-DLT4E7', 'Delta Eye Centre', 'مركز الدلتا للعيون', 'centre', 'Mansoura', '12 El-Gomhoreya St., Mansoura', '050 223 7781',
                   'DEMO-MOH-1188', 'DEMO-SYNF-0552', 'Dr. Rania Shaker', 'د. رانيا شاكر', 'DEMO-SYN-44102', 'Ophthalmology',
                   true, 'Dr. Rania Shaker', 'dr.rania@delta-eye.example', '0100 664 2219', now() - interval '1 day 3 hours')`);
    await t.run(`INSERT INTO clinic_application (ref, facility_name, facility_type, city, address, phone,
                   moh_licence_no, syndicate_reg_no, director_name, director_syndicate_no, contact_is_director, contact_name,
                   contact_email, contact_phone, submitted_at, status, decided_at, decided_by, decision_note)
                 VALUES ('J-QX92MB', 'Smile Dental Lounge', 'clinic', 'Giza', '4 Faisal St., Giza', '02 3381 0094',
                   'DEMO-MOH-?', 'DEMO-SYNF-0761', 'Dr. Omar Lotfy', 'DEMO-SYN-58813', false, 'Heba Saad',
                   'heba@smile-dental.example', '0111 902 4471', now() - interval '6 days', 'rejected', now() - interval '5 days',
                   'Ma''ak platform admin', 'The Ministry of Health licence number is incomplete. Please apply again with the full number from the licence certificate.')`);

    // ---------------------------------------------------------------- orders, results and images
    // Ahmed's tests sit on visits at BOTH clinics, so revoking Shams visibly removes Nile's orders from
    // Shams' view and leaves the ones Shams wrote itself.
    const uid = async (email) => (await t.get('SELECT user_id FROM user_account WHERE email = @e', { e: email })).user_id;
    const karim = await uid('dr.karim@nile-clinic.example');
    const CAPTION = 'Demo data — not a real patient';
    const orders = [
      // visit, type, name, site, urgent, instructions, ordered, performed, result [value, report, abnormal, recorded], image
      [3, 'lab', 'Complete blood count (CBC)', null, false, 'Fasting not needed', d(-20), null,
        ['Hb 12.6 g/dL (low); WBC 7.3; platelets 254', 'Mild normocytic anaemia. Otherwise normal.', true, d(-18), karim], 'cbc.jpg'],
      [3, 'lab', 'Thyroid function (TSH)', null, false, null, d(-20), null, ['TSH 1.9 mIU/L', null, false, d(-18), karim], null],
      [1, 'operation', 'Appendectomy', 'Abdomen', false, null, d(-3200), d(-3200),
        [null, 'Laparoscopic appendectomy at another hospital, uncomplicated. Reported by the patient; no records.', false, d(-140), karim], null],
      [4, 'ecg', '12-lead ECG', null, false, null, d(-9), null,
        ['Sinus rhythm 75/min, PR 160 ms, QRS 90 ms', 'Occasional ventricular ectopics on rhythm strip. No ischaemic changes.', false, d(-9), hesham], 'ecg.jpg'],
      [4, 'imaging', 'Chest X-ray (PA view)', 'Chest', false, null, d(-9), null,
        [null, 'Heart size normal (CTR 0.48). Lungs clear. No effusion. Impression: normal chest radiograph.', false, d(-8), hesham], 'cxr-report.jpg'],
      [4, 'echo', 'Transthoracic echocardiogram', null, false, null, d(-9), null,
        ['EF 60%', 'Normal left ventricular size and function. No significant valve disease.', false, d(-8), hesham], null],
      [9, 'lab', 'Lipid profile', null, true, 'Fasting 10 hours', d(-25), null,
        ['LDL 4.2 mmol/L (high); HDL 1.0; TG 1.9', null, true, d(-24), hesham], null],
      [9, 'imaging', 'Stress test (treadmill)', 'Chest', false, 'Patient to bring trainers', d(-25), null, null, null],
      [7, 'lab', 'Throat swab culture', null, false, null, d(-8), null, null, null],
    ];
    for (const [v, type, name, site, urgent, instr, ordered, performed, res, img] of orders) {
      const o = (await t.get(`INSERT INTO clinic_order (visit_id, type_code, name, body_site, urgent, instructions, ordered_on, performed_on)
                              VALUES (@v, @type, @name, @site, @urgent, @instr, @ordered, @performed) RETURNING order_id`,
      { v, type, name, site, urgent, instr, ordered, performed })).order_id;
      if (res) {
        await t.run(`INSERT INTO order_result (order_id, value, report, abnormal, recorded_on, recorded_by) VALUES (@o, @val, @rep, @ab, @on, @by)`,
          { o, val: res[0], rep: res[1], ab: res[2], on: res[3], by: res[4] });
      }
      if (img) {
        const bytes = media(img);
        await t.run(`INSERT INTO order_attachment (order_id, content_type, bytes, byte_size, caption, source, uploaded_at, uploaded_by)
                     VALUES (@o, 'image/jpeg', @b, @n, @cap, 'clinic', now() - interval '8 days', @by)`, { o, b: bytes, n: bytes.length, cap: CAPTION, by: res[4] });
      }
    }

    // Vital signs and a referral
    for (const [v, h, w, s, dia, pulse, temp, on] of [
      [1, 176, 89, 158, 96, 78, null, d(-140)], [2, 176, 88, 134, 84, 74, null, d(-95)], [3, 176, 87, 138, 86, 84, 36.8, d(-20)],
      [4, 176, 87, 132, 82, 72, null, d(-9)], [7, null, 71, 118, 76, 96, 38.4, d(-8)], [9, 170, 92, 142, 88, 80, null, d(-25)]]) {
      await t.run(`INSERT INTO visit_vitals (visit_id, height_cm, weight_kg, bp_systolic, bp_diastolic, pulse, temp_c, recorded_on)
                   VALUES (@v, @h, @w, @s, @dia, @pulse, @temp, @on)`, { v, h, w, s, dia, pulse, temp, on });
    }
    await t.run(`INSERT INTO referral (visit_id, to_specialty_id, reason, created_at) VALUES (3, @s, @r, now() - interval '20 days')`,
      { s: spec.cardiology, r: 'Palpitations for one month, worse on exertion. Brother had an MI last year. Please assess for arrhythmia.' });

    // Fees (كشف / إعادة): most paid, two still unpaid; one receipt already issued.
    for (const v of visits(d)) {
      const fees = CLINICS.find((c) => c[0] === v.clinic);
      const followUp = [2, 3, 6].includes(v.id);
      const paid = ![6, 9].includes(v.id);
      await t.run(`INSERT INTO visit_charge (visit_id, clinic_id, patient_id, visit_date, kind, amount, paid, paid_at)
                   VALUES (@v, @c, @p, @date, @kind, @amt, @paid, CASE WHEN @paid THEN (@date || ' 13:00')::timestamp END)`,
      { v: v.id, c: v.clinic, p: v.patient, date: v.date, kind: followUp ? 'follow_up' : 'first', amt: followUp ? fees[9] : fees[8], paid });
    }
    const nadia = await uid('nadia@nile-clinic.example');
    await t.run(`INSERT INTO receipt (visit_id, clinic_id, patient_id, number, amount, issued_at, issued_by)
                 VALUES (3, 1, 1, @n, 150, (@date || ' 13:05')::timestamp, @by)`, { n: `R1-${today.slice(0, 4)}-0001`, date: d(-20), by: nadia });

    // Dr. Karim is away tomorrow afternoon; Ahmed's review was moved once.
    await t.run(`INSERT INTO doctor_block (doctor_id, clinic_id, starts_at, ends_at, reason, created_by)
                 VALUES (2, 1, @s, @e, 'Conference', @by)`, { s: at(1, '13:00'), e: at(1, '18:00'), by: nadia });
    const moved = await t.get(`SELECT appointment_id FROM appointment WHERE patient_id = 1 AND clinic_id = 1 AND starts_at = @s`, { s: at(3, '11:00') });
    await t.run(`INSERT INTO appointment_change (appointment_id, from_starts_at, to_starts_at, from_doctor_id, to_doctor_id, reason, changed_at, changed_by)
                 VALUES (@a, @from, @to, 2, 2, 'Patient asked for a later day', now() - interval '2 days', @by)`,
    { a: moved.appointment_id, from: at(1, '16:00'), to: at(3, '11:00'), by: nadia });

    // Notifications were written by the triggers above (results, the access request). Give them
    // believable times and leave only the newest unread.
    await t.run(`UPDATE notification SET created_at = now() - interval '12 days 29 minutes', read_at = now() - interval '12 days' WHERE kind = 'access_request'`);
    await t.run(`UPDATE notification SET created_at = now() - interval '8 days', read_at = now() - interval '7 days' WHERE kind = 'result_ready'`);
    await t.run(`UPDATE notification SET read_at = NULL, created_at = now() - interval '3 hours'
                 WHERE notification_id = (SELECT max(notification_id) FROM notification WHERE kind = 'result_ready' AND title LIKE '%Chest%')`);
    await t.run(`INSERT INTO notification (user_id, kind, title, title_ar, body, body_ar, link, created_at, read_at)
                 SELECT user_id, 'reminder', 'Hypertension review in 3 days', 'متابعة الضغط بعد 3 أيام',
                        'Nile Family Clinic, ' || @when || '.', 'عيادة النيل للأسرة، ' || @when || '.', '#/home', now() - interval '1 day', now() - interval '20 hours'
                 FROM user_account WHERE patient_id = 1`, { when: at(3, '11:00') });

    // Explicit ids were inserted above: move each identity past them.
    for (const [table, col] of [['clinic', 'clinic_id'], ['doctor', 'doctor_id'], ['patient', 'patient_id'], ['visit', 'visit_id']]) {
      await t.run(`SELECT setval(pg_get_serial_sequence('${table}', '${col}'), (SELECT MAX(${col}) FROM ${table}))`);
    }
    // The audit trail starts empty: loading demo data is not an edit anyone made.
    await t.run('TRUNCATE audit_event RESTART IDENTITY');
  });
}

module.exports = { seed, STAFF, PATIENTS, PASSWORD };

if (require.main === module) {
  (async () => {
    const { open } = require('./db');
    const db = await open();
    await seed(db);
    console.log('Database reset with demo data.');
    await db.close();
  })().catch((e) => { console.error(e); process.exit(1); });
}
