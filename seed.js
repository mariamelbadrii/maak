'use strict';
// Seed data. Dates are relative to "today" so the demo always has a live day
// view and a follow-up call list. Run `npm run reset` (or the Reset button in
// the clinic app) to wipe and reseed.
//
// Clinical content is illustrative only. Prescription doses below are common
// standard adult regimens and are the ONLY doses in the system — the app never
// suggests a dose; staff type them.

const { ymd, addDays } = require('./time');

function seed(db) {
  const today = ymd();
  const d = (n) => addDays(today, n);
  const at = (n, hhmm) => `${d(n)} ${hhmm}`;

  const wipe = db.transaction(() => {
    for (const t of ['follow_up_call', 'prescription', 'access_grant', 'visit', 'appointment', 'patient', 'doctor', 'clinic']) {
      db.prepare(`DELETE FROM ${t}`).run();
    }
  });

  const fill = db.transaction(() => {
    const clinic = db.prepare('INSERT INTO clinic (clinic_id, name, area, phone) VALUES (?, ?, ?, ?)');
    clinic.run(1, 'Nile Family Clinic', 'Maadi, Cairo', '02 2358 4410');
    clinic.run(2, 'Shams Cardiology Centre', 'Heliopolis, Cairo', '02 2417 9063');

    const doctor = db.prepare('INSERT INTO doctor (doctor_id, clinic_id, name, specialty) VALUES (?, ?, ?, ?)');
    doctor.run(1, 1, 'Dr. Mona Fathy', 'Family Medicine');
    doctor.run(2, 1, 'Dr. Karim Adel', 'Internal Medicine');
    doctor.run(3, 2, 'Dr. Hesham Nassar', 'Cardiology');

    const patient = db.prepare(`INSERT INTO patient (patient_id, name, name_ar, phone, date_of_birth, sex, home_clinic_id)
                                VALUES (?, ?, ?, ?, ?, ?, ?)`);
    patient.run(1, 'Ahmed Samir',          'أحمد سمير',          '0100 214 7781', '1968-03-14', 'M', 1);
    patient.run(2, 'Fatma Hassan',         'فاطمة حسن',          '0122 509 3316', '1979-09-02', 'F', 1);
    patient.run(3, 'Youssef Ibrahim',      'يوسف إبراهيم',       '0111 830 4529', '1995-06-21', 'M', 1);
    patient.run(4, 'Nour El-Sayed',        'نور السيد',          '0106 772 1904', '1990-12-08', 'F', 1);
    patient.run(5, 'Mahmoud Abdel-Rahman', 'محمود عبد الرحمن',   '0127 345 8860', '1955-01-30', 'M', 2);
    patient.run(6, 'Salma Mostafa',        'سلمى مصطفى',         '0155 618 2047', '1986-04-17', 'F', 1);

    const visit = db.prepare(`INSERT INTO visit (visit_id, patient_id, clinic_id, doctor_id, visit_date, complaint, diagnosis,
                                                 private_note, shareable_summary, follow_up_due)
                              VALUES (@id, @patient, @clinic, @doctor, @date, @complaint, @diagnosis, @private_note, @summary, @follow_up)`);
    const rx = db.prepare('INSERT INTO prescription (visit_id, drug, dose, frequency, days) VALUES (?, ?, ?, ?, ?)');

    // --- Ahmed Samir: hypertension at Nile, referred to Shams (has granted Shams access) ---
    visit.run({ id: 1, patient: 1, clinic: 1, doctor: 2, date: d(-140),
      complaint: 'Morning headaches for two weeks',
      diagnosis: 'Essential hypertension (new diagnosis)',
      private_note: 'Smokes ~10/day; asked us not to mention it in front of his son. Worried about medicine cost — prefers local generics.',
      summary: 'New diagnosis of essential hypertension. BP 158/96 on two readings. Started amlodipine. Lifestyle advice given.',
      follow_up: null });
    rx.run(1, 'Amlodipine', '5 mg', 'Once daily', 30);

    visit.run({ id: 2, patient: 1, clinic: 1, doctor: 2, date: d(-95),
      complaint: 'Hypertension review',
      diagnosis: 'Essential hypertension — controlled',
      private_note: 'Still smoking. Discussed quitting; not ready. Revisit next time.',
      summary: 'BP 134/84 on amlodipine 5 mg. Tolerating well. Continue.',
      follow_up: null });
    rx.run(2, 'Amlodipine', '5 mg', 'Once daily', 90);

    visit.run({ id: 3, patient: 1, clinic: 1, doctor: 2, date: d(-20),
      complaint: 'Intermittent palpitations, worse on stairs',
      diagnosis: 'Palpitations — for cardiology assessment',
      private_note: 'Anxious since his brother’s MI last year. Reassured. Family history may be driving symptoms.',
      summary: 'Palpitations for 1 month. ECG in clinic: sinus rhythm, no acute changes. Referred to cardiology. Remains on amlodipine 5 mg.',
      follow_up: d(4) });
    rx.run(3, 'Amlodipine', '5 mg', 'Once daily', 30);

    // Written by Shams after Ahmed granted access. Nile holds no grant, so Nile never sees this one.
    visit.run({ id: 4, patient: 1, clinic: 2, doctor: 3, date: d(-9),
      complaint: 'Palpitations (referred by Nile Family Clinic)',
      diagnosis: 'Benign ectopic beats',
      private_note: 'Holter arranged privately via a colleague — not billed through the centre.',
      summary: 'Holter: occasional ventricular ectopics, no sustained arrhythmia. Echo normal. Started bisoprolol for symptom control.',
      follow_up: null });
    rx.run(4, 'Bisoprolol', '2.5 mg', 'Once daily', 30);

    // --- Fatma Hassan: type 2 diabetes ---
    visit.run({ id: 5, patient: 2, clinic: 1, doctor: 1, date: d(-110),
      complaint: 'Thirst and frequent urination',
      diagnosis: 'Type 2 diabetes mellitus (new diagnosis)',
      private_note: 'Husband does the shopping; diet advice should go to both of them.',
      summary: 'New type 2 diabetes. Fasting glucose 168 mg/dL, HbA1c 7.6%. Started metformin. Diet advice given.',
      follow_up: null });
    rx.run(5, 'Metformin', '500 mg', 'Twice daily with meals', 90);

    visit.run({ id: 6, patient: 2, clinic: 1, doctor: 1, date: d(-19),
      complaint: 'Diabetes review',
      diagnosis: 'Type 2 diabetes mellitus — improving',
      private_note: 'Admits skipping evening dose during busy weeks.',
      summary: 'HbA1c 7.0%. No hypoglycaemia. Continue metformin. Repeat HbA1c in 3 months.',
      follow_up: d(2) });
    rx.run(6, 'Metformin', '500 mg', 'Twice daily with meals', 90);

    // --- Youssef Ibrahim: acute visit ---
    visit.run({ id: 7, patient: 3, clinic: 1, doctor: 1, date: d(-8),
      complaint: 'Sore throat and fever for 3 days',
      diagnosis: 'Acute tonsillitis',
      private_note: 'Needs a sick note for work — given 3 days.',
      summary: 'Acute tonsillitis, temp 38.4 °C, exudate on both tonsils. Antibiotic course and paracetamol.',
      follow_up: d(-1) });
    rx.run(7, 'Amoxicillin', '500 mg', 'Three times daily', 7);
    rx.run(7, 'Paracetamol', '500 mg', 'Every 6 hours if needed', 5);

    // --- Salma Mostafa: dyspepsia; seen this morning ---
    visit.run({ id: 8, patient: 6, clinic: 1, doctor: 2, date: d(-16),
      complaint: 'Epigastric burning after meals',
      diagnosis: 'Dyspepsia',
      private_note: 'Taking ibuprofen most days for back pain — not on her list. Advised to stop.',
      summary: 'Dyspepsia, likely NSAID-related. Advised to stop ibuprofen. Short PPI course.',
      follow_up: d(5) });
    rx.run(8, 'Omeprazole', '20 mg', 'Once daily before breakfast', 14);

    // --- Mahmoud Abdel-Rahman: Shams' own patient ---
    visit.run({ id: 9, patient: 5, clinic: 2, doctor: 3, date: d(-25),
      complaint: 'Chest tightness on exertion',
      diagnosis: 'Stable angina — under investigation',
      private_note: 'Declined stress test for now (cost). Daughter will pay next month.',
      summary: 'Exertional chest tightness. ECG: no acute changes. Lipids raised. Started atorvastatin; stress test planned.',
      follow_up: d(3) });
    rx.run(9, 'Atorvastatin', '20 mg', 'Once daily at night', 30);

    // --- Appointments ---
    const appt = db.prepare(`INSERT INTO appointment (patient_id, doctor_id, clinic_id, starts_at, duration_min, reason, status)
                             VALUES (?, ?, ?, ?, ?, ?, ?)`);
    // Nile, today
    appt.run(6, 2, 1, at(0, '09:30'), 15, 'Dyspepsia review', 'completed');
    appt.run(2, 1, 1, at(0, '10:00'), 15, 'Diabetes review', 'cancelled');
    appt.run(4, 1, 1, at(0, '10:30'), 20, 'Skin rash', 'booked');
    appt.run(3, 1, 1, at(0, '11:15'), 15, 'Still has cough', 'walk_in');
    appt.run(5, 2, 1, at(0, '12:00'), 15, 'Second opinion — blood pressure', 'booked');
    appt.run(1, 2, 1, at(0, '18:30'), 15, 'Blood pressure check', 'cancelled');
    // Nile, future — Ahmed is booked, so he drops off the call list automatically
    appt.run(1, 2, 1, at(3, '11:00'), 15, 'Hypertension review', 'booked');
    // Shams, today
    appt.run(5, 3, 2, at(0, '17:00'), 20, 'Angina follow-up', 'booked');
    appt.run(1, 3, 2, at(0, '17:30'), 15, 'Bisoprolol review', 'booked');

    // Seen by Nile (Mahmoud's second-opinion booking above) — keeps the day view realistic.
    // NOTE: patient 5 is visible to Nile only because of that appointment, not his Shams record.

    // --- The pre-redeemed grant: Ahmed gave Shams access 12 days ago ---
    db.prepare(`INSERT INTO access_grant (patient_id, code, created_at, redeemed_by_clinic_id, redeemed_at, revoked)
                VALUES (1, 'HK7P3W', ?, 2, ?, 0)`).run(`${d(-12)} 10:02`, `${d(-12)} 10:41`);
  });

  wipe();
  fill();
}

module.exports = { seed };

if (require.main === module) {
  const { open } = require('./db');
  const db = open();
  seed(db);
  console.log('Database reset with demo data.');
}
