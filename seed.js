'use strict';
// Demo data. Dates are relative to "today" so the day view and the call list
// are always live. Reset from the database explorer (/db) or `npm run reset`.
//
// Clinical content is illustrative. The prescription doses below are common
// standard adult regimens and are the ONLY doses in the system — the app never
// suggests a dose; doctors type them.
//
// Demo logins (also listed on the sign-in page):
//   staff     nile.reception · nile.mona · nile.karim · shams.reception · shams.hesham   password maak2026
//   patients  phone number + PIN 123456
//   examiner  examiner / maak2026  — read-only database explorer at /db

const { ymd, addDays } = require('./time');
const { hashPassword } = require('./auth');

const STAFF_PASSWORD = 'maak2026';
const PATIENT_PIN = '123456';

const CLINICS = [
  [1, 'Nile Family Clinic', 'Maadi, Cairo', '02 2358 4410'],
  [2, 'Shams Cardiology Centre', 'Heliopolis, Cairo', '02 2417 9063'],
];
const DOCTORS = [
  [1, 1, 'Dr. Mona Fathy', 'Family Medicine'],
  [2, 1, 'Dr. Karim Adel', 'Internal Medicine'],
  [3, 2, 'Dr. Hesham Nassar', 'Cardiology'],
];
const PATIENTS = [
  [1, 'Ahmed Samir', 'أحمد سمير', '0100 214 7781', '1968-03-14', 'M', 1],
  [2, 'Fatma Hassan', 'فاطمة حسن', '0122 509 3316', '1979-09-02', 'F', 1],
  [3, 'Youssef Ibrahim', 'يوسف إبراهيم', '0111 830 4529', '1995-06-21', 'M', 1],
  [4, 'Nour El-Sayed', 'نور السيد', '0106 772 1904', '1990-12-08', 'F', 1],
  [5, 'Mahmoud Abdel-Rahman', 'محمود عبد الرحمن', '0127 345 8860', '1955-01-30', 'M', 2],
  [6, 'Salma Mostafa', 'سلمى مصطفى', '0155 618 2047', '1986-04-17', 'F', 1],
];
const STAFF = [
  ['nile.reception', 'assistant', 'Nadia (front desk)', 1, null],
  ['nile.mona', 'doctor', 'Dr. Mona Fathy', 1, 1],
  ['nile.karim', 'doctor', 'Dr. Karim Adel', 1, 2],
  ['shams.reception', 'assistant', 'Samar (front desk)', 2, null],
  ['shams.hesham', 'doctor', 'Dr. Hesham Nassar', 2, 3],
  ['examiner', 'examiner', 'Examiner (read-only database)', null, null],
];

function visits(d) {
  return [
    // Ahmed Samir: hypertension at Nile, referred to Shams (and gave Shams access)
    { id: 1, patient: 1, clinic: 1, doctor: 2, date: d(-140),
      complaint: 'Morning headaches for two weeks', diagnosis: 'Essential hypertension (new diagnosis)',
      private_note: 'Smokes ~10/day; asked us not to mention it in front of his son. Worried about medicine cost — prefers local generics.',
      summary: 'New diagnosis of essential hypertension. BP 158/96 on two readings. Started amlodipine. Lifestyle advice given.',
      follow_up: null, rx: [['Amlodipine', '5 mg', 'Once daily', 30]] },
    { id: 2, patient: 1, clinic: 1, doctor: 2, date: d(-95),
      complaint: 'Hypertension review', diagnosis: 'Essential hypertension — controlled',
      private_note: 'Still smoking. Discussed quitting; not ready. Revisit next time.',
      summary: 'BP 134/84 on amlodipine 5 mg. Tolerating well. Continue.',
      follow_up: null, rx: [['Amlodipine', '5 mg', 'Once daily', 90]] },
    { id: 3, patient: 1, clinic: 1, doctor: 2, date: d(-20),
      complaint: 'Intermittent palpitations, worse on stairs', diagnosis: 'Palpitations — for cardiology assessment',
      private_note: 'Anxious since his brother’s MI last year. Reassured. Family history may be driving symptoms.',
      summary: 'Palpitations for 1 month. ECG in clinic: sinus rhythm, no acute changes. Referred to cardiology. Remains on amlodipine 5 mg.',
      follow_up: d(4), rx: [['Amlodipine', '5 mg', 'Once daily', 30]] },
    // Written by Shams. Nile holds no grant, so Nile never sees this one.
    { id: 4, patient: 1, clinic: 2, doctor: 3, date: d(-9),
      complaint: 'Palpitations (referred by Nile Family Clinic)', diagnosis: 'Benign ectopic beats',
      private_note: 'Holter arranged privately via a colleague — not billed through the centre.',
      summary: 'Holter: occasional ventricular ectopics, no sustained arrhythmia. Echo normal. Started bisoprolol for symptom control.',
      follow_up: null, rx: [['Bisoprolol', '2.5 mg', 'Once daily', 30]] },
    // Fatma Hassan: type 2 diabetes
    { id: 5, patient: 2, clinic: 1, doctor: 1, date: d(-110),
      complaint: 'Thirst and frequent urination', diagnosis: 'Type 2 diabetes mellitus (new diagnosis)',
      private_note: 'Husband does the shopping; diet advice should go to both of them.',
      summary: 'New type 2 diabetes. Fasting glucose 168 mg/dL, HbA1c 7.6%. Started metformin. Diet advice given.',
      follow_up: null, rx: [['Metformin', '500 mg', 'Twice daily with meals', 90]] },
    { id: 6, patient: 2, clinic: 1, doctor: 1, date: d(-19),
      complaint: 'Diabetes review', diagnosis: 'Type 2 diabetes mellitus — improving',
      private_note: 'Admits skipping evening dose during busy weeks.',
      summary: 'HbA1c 7.0%. No hypoglycaemia. Continue metformin. Repeat HbA1c in 3 months.',
      follow_up: d(2), rx: [['Metformin', '500 mg', 'Twice daily with meals', 90]] },
    // Youssef Ibrahim: acute visit
    { id: 7, patient: 3, clinic: 1, doctor: 1, date: d(-8),
      complaint: 'Sore throat and fever for 3 days', diagnosis: 'Acute tonsillitis',
      private_note: 'Needs a sick note for work — given 3 days.',
      summary: 'Acute tonsillitis, temp 38.4 °C, exudate on both tonsils. Antibiotic course and paracetamol.',
      follow_up: d(-1), rx: [['Amoxicillin', '500 mg', 'Three times daily', 7], ['Paracetamol', '500 mg', 'Every 6 hours if needed', 5]] },
    // Salma Mostafa: dyspepsia
    { id: 8, patient: 6, clinic: 1, doctor: 2, date: d(-16),
      complaint: 'Epigastric burning after meals', diagnosis: 'Dyspepsia',
      private_note: 'Taking ibuprofen most days for back pain — not on her list. Advised to stop.',
      summary: 'Dyspepsia, likely NSAID-related. Advised to stop ibuprofen. Short PPI course.',
      follow_up: d(5), rx: [['Omeprazole', '20 mg', 'Once daily before breakfast', 14]] },
    // Mahmoud Abdel-Rahman: Shams' own patient
    { id: 9, patient: 5, clinic: 2, doctor: 3, date: d(-25),
      complaint: 'Chest tightness on exertion', diagnosis: 'Stable angina — under investigation',
      private_note: 'Declined stress test for now (cost). Daughter will pay next month.',
      summary: 'Exertional chest tightness. ECG: no acute changes. Lipids raised. Started atorvastatin; stress test planned.',
      follow_up: d(3), rx: [['Atorvastatin', '20 mg', 'Once daily at night', 30]] },
  ];
}

async function seed(db) {
  const today = ymd();
  const d = (n) => addDays(today, n);
  const at = (n, hhmm) => `${d(n)} ${hhmm}`;
  const staffHash = hashPassword(STAFF_PASSWORD);
  const pinHashes = PATIENTS.map(() => hashPassword(PATIENT_PIN));

  await db.tx(async (t) => {
    await t.run(`TRUNCATE follow_up_call, access_log, user_session, user_account, prescription, access_grant,
                 visit, appointment, patient, doctor, clinic RESTART IDENTITY CASCADE`);

    for (const [id, name, area, phone] of CLINICS) {
      await t.run('INSERT INTO clinic (clinic_id, name, area, phone) VALUES (@id, @name, @area, @phone)', { id, name, area, phone });
    }
    for (const [id, clinic, name, specialty] of DOCTORS) {
      await t.run('INSERT INTO doctor (doctor_id, clinic_id, name, specialty) VALUES (@id, @clinic, @name, @specialty)', { id, clinic, name, specialty });
    }
    for (const [id, name, ar, phone, dob, sex, home] of PATIENTS) {
      await t.run(`INSERT INTO patient (patient_id, name, name_ar, phone, date_of_birth, sex, home_clinic_id)
                   VALUES (@id, @name, @ar, @phone, @dob, @sex, @home)`, { id, name, ar, phone, dob, sex, home });
    }
    for (const v of visits(d)) {
      await t.run(`INSERT INTO visit (visit_id, patient_id, clinic_id, doctor_id, visit_date, complaint, diagnosis,
                                      private_note, shareable_summary, follow_up_due)
                   VALUES (@id, @patient, @clinic, @doctor, @date, @complaint, @diagnosis, @private_note, @summary, @follow_up)`,
      { id: v.id, patient: v.patient, clinic: v.clinic, doctor: v.doctor, date: v.date, complaint: v.complaint,
        diagnosis: v.diagnosis, private_note: v.private_note, summary: v.summary, follow_up: v.follow_up });
      for (const [drug, dose, frequency, days] of v.rx) {
        await t.run('INSERT INTO prescription (visit_id, drug, dose, frequency, days) VALUES (@v, @drug, @dose, @frequency, @days)',
          { v: v.id, drug, dose, frequency, days });
      }
    }

    const appts = [
      // Nile, today
      [6, 2, 1, at(0, '09:30'), 15, 'Dyspepsia review', 'completed'],
      [2, 1, 1, at(0, '10:00'), 15, 'Diabetes review', 'cancelled', 'Patient request', 'Nadia (front desk)', `${d(-1)} 16:40`],
      [4, 1, 1, at(0, '10:30'), 20, 'Skin rash', 'booked'],
      [3, 1, 1, at(0, '11:15'), 15, 'Still has cough', 'walk_in'],
      [5, 2, 1, at(0, '12:00'), 15, 'Second opinion — blood pressure', 'booked'],
      [1, 2, 1, at(0, '18:30'), 15, 'Blood pressure check', 'cancelled', 'Rescheduled', 'Nadia (front desk)', `${d(-2)} 11:05`],
      // Nile, future — Ahmed is booked, so he drops off the call list automatically
      [1, 2, 1, at(3, '11:00'), 15, 'Hypertension review', 'booked'],
      // Shams, today
      [5, 3, 2, at(0, '17:00'), 20, 'Angina follow-up', 'booked'],
      [1, 3, 2, at(0, '17:30'), 15, 'Bisoprolol review', 'booked'],
    ];
    for (const [patient, doctor, clinic, starts, dur, reason, status, cr, cb, ca] of appts) {
      await t.run(`INSERT INTO appointment (patient_id, doctor_id, clinic_id, starts_at, duration_min, reason, status, cancel_reason, cancelled_by, cancelled_at)
                   VALUES (@patient, @doctor, @clinic, @starts, @dur, @reason, @status, @cr, @cb, @ca)`,
      { patient, doctor, clinic, starts, dur, reason, status, cr: cr || null, cb: cb || null, ca: ca || null });
    }

    // The pre-redeemed grant: Ahmed gave Shams access 12 days ago.
    await t.run(`INSERT INTO access_grant (patient_id, code, created_at, redeemed_by_clinic_id, redeemed_at, revoked)
                 VALUES (1, 'HK7P3W', @c, 2, @r, 0)`, { c: `${d(-12)} 10:02`, r: `${d(-12)} 10:41` });
    await t.run(`INSERT INTO access_log (patient_id, clinic_id, accessed_at, action) VALUES
                 (1, 2, @a, 'redeemed_code'), (1, 2, @b, 'opened_record')`, { a: `${d(-12)} 10:41`, b: `${d(-9)} 17:32` });

    for (const [username, role, name, clinic, doctor] of STAFF) {
      await t.run(`INSERT INTO user_account (username, password_hash, role, display_name, clinic_id, doctor_id)
                   VALUES (@username, @hash, @role, @name, @clinic, @doctor)`, { username, hash: staffHash, role, name, clinic, doctor });
    }
    for (const [i, [id, name]] of PATIENTS.entries()) {
      await t.run(`INSERT INTO user_account (username, password_hash, role, display_name, patient_id)
                   VALUES (@u, @hash, 'patient', @name, @id)`, { u: `patient-${id}`, hash: pinHashes[i], name, id });
    }

    // Explicit ids were inserted above: move each identity past them.
    for (const [table, col] of [['clinic', 'clinic_id'], ['doctor', 'doctor_id'], ['patient', 'patient_id'], ['visit', 'visit_id']]) {
      await t.run(`SELECT setval(pg_get_serial_sequence('${table}', '${col}'), (SELECT MAX(${col}) FROM ${table}))`);
    }
  });
}

module.exports = { seed, STAFF, PATIENTS, STAFF_PASSWORD, PATIENT_PIN };

if (require.main === module) {
  (async () => {
    const { open } = require('./db');
    const db = await open();
    await seed(db);
    console.log('Database reset with demo data.');
    await db.close();
  })().catch((e) => { console.error(e); process.exit(1); });
}
