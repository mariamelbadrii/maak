'use strict';
// Round three §4: eight weeks of a working clinic, generated rather than hand-written.
// The six patients with logins (seed.js) keep their stories; everyone here is a background patient with
// no login and no email. Generation is deterministic (a fixed-seed random), so every reset gives the
// same clinic and the tests see the same data. Everything is invented and visibly so: DEMO- licences,
// @patient.example logins, MK- record numbers.
//
// What it adds, all at Nile Family Clinic unless said:
//   ~56 more patients (about 70 at Nile), 10 more at Shams so its list does not repeat three faces
//   3 more doctors (paediatrics, dermatology, obstetrics) and a second front desk
//   8 weeks of appointments and finished visits: quarter-hour times, sessions per doctor, quiet Fridays
//   today's queue for the new doctors, someone mid-consultation, two walk-ins, two did-not-attends this week
//   two weeks of future bookings, follow-up calls due today / overdue / done, unpaid fees,
//   orders in every state on background patients, structured allergies, conditions and medicines,
//   one approved and one revoked sharing request.

const { insertMany } = require('./reference-clinical');

// ---------------------------------------------------------------- deterministic randomness
function rng(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = (arr) => arr[Math.floor(next() * arr.length)];
  const chance = (p) => next() < p;
  return { next, int, pick, chance };
}

const pad = (n) => String(n).padStart(2, '0');
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const toHHMM = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const weekday = (ymd) => new Date(`${ymd}T12:00:00Z`).getUTCDay(); // 0 Sun … 5 Fri, 6 Sat
const ageOn = (dob, ymd) => { const [y, m, d] = dob.split('-').map(Number); const [Y, M, D] = ymd.split('-').map(Number); return Y - y - ((M < m || (M === m && D < d)) ? 1 : 0); };

// ---------------------------------------------------------------- names
const MEN = [['Hassan', 'حسن'], ['Hussein', 'حسين'], ['Amr', 'عمرو'], ['Waleed', 'وليد'], ['Sameh', 'سامح'], ['Ashraf', 'أشرف'],
  ['Islam', 'إسلام'], ['Ayman', 'أيمن'], ['Essam', 'عصام'], ['Gamal', 'جمال'], ['Reda', 'رضا'], ['Medhat', 'مدحت'], ['Nabil', 'نبيل'],
  ['Ramy', 'رامي'], ['Ziad', 'زياد'], ['Adham', 'أدهم'], ['Fady', 'فادي'], ['Bassem', 'باسم'], ['Ehab', 'إيهاب'], ['Magdy', 'مجدي'],
  ['Saad', 'سعد'], ['Atef', 'عاطف'], ['Mohamed', 'محمد'], ['Ali', 'علي']];
const WOMEN = [['Amira', 'أميرة'], ['Eman', 'إيمان'], ['Ghada', 'غادة'], ['Hala', 'هالة'], ['Inas', 'إيناس'], ['Marwa', 'مروة'],
  ['Nahla', 'نهلة'], ['Noha', 'نهى'], ['Reem', 'ريم'], ['Sahar', 'سحر'], ['Shaimaa', 'شيماء'], ['Wafaa', 'وفاء'], ['Yasmin', 'ياسمين'],
  ['Zeinab', 'زينب'], ['Doaa', 'دعاء'], ['Asmaa', 'أسماء'], ['Nagwa', 'نجوى'], ['Soad', 'سعاد'], ['Magda', 'ماجدة'], ['Hanaa', 'هناء'],
  ['Nesma', 'نسمة'], ['Rehab', 'رحاب'], ['Basma', 'بسمة'], ['Manal', 'منال']];
const BOYS = [['Yassin', 'ياسين'], ['Adam', 'آدم'], ['Malek', 'مالك'], ['Hamza', 'حمزة'], ['Eyad', 'إياد']];
const GIRLS = [['Jana', 'جنى'], ['Farida', 'فريدة'], ['Lojain', 'لجين'], ['Malak', 'ملك'], ['Talia', 'تاليا']];
const FAMILY = [['Abdel-Aziz', 'عبد العزيز'], ['El-Sherbiny', 'الشربيني'], ['Ramadan', 'رمضان'], ['Farouk', 'فاروق'], ['Hegazy', 'حجازي'],
  ['Salem', 'سالم'], ['Khalil', 'خليل'], ['Morsy', 'مرسي'], ['Saleh', 'صالح'], ['Taha', 'طه'], ['Amer', 'عامر'], ['Shehata', 'شحاتة'],
  ['Hafez', 'حافظ'], ['Nasr', 'نصر'], ['Osman', 'عثمان'], ['Gaber', 'جابر'], ['Fahmy', 'فهمي'], ['El-Masry', 'المصري'],
  ['Abdallah', 'عبد الله'], ['Kamal', 'كمال'], ['Darwish', 'درويش'], ['Ghoneim', 'غنيم'], ['Badawy', 'بدوي'], ['Sabry', 'صبري'],
  ['Hamed', 'حامد'], ['Fekry', 'فكري'], ['Wahba', 'وهبة'], ['El-Shazly', 'الشاذلي']];

// ---------------------------------------------------------------- consultations by specialty
// complaint, examination, diagnosis, plan, summary, rx [drug, dose, route, frequency, duration, instructions] | null, needs (ICD prefix) | null
const CONSULTS = {
  gp: [
    ['Cough and runny nose for 4 days', 'Temp 37.6 °C. Chest clear. Throat mildly red.', 'Upper respiratory tract infection', 'Fluids, rest, paracetamol. Return if breathless.',
      'Viral URTI. Chest clear. Symptomatic treatment.', ['Paracetamol', '500 mg', 'Oral', 'Every 6 hours if needed', '5 days', null]],
    ['Burning on passing urine for 2 days', 'Afebrile. Mild suprapubic tenderness. Urine dipstick: nitrites positive.', 'Uncomplicated urinary tract infection', 'Antibiotic course. Plenty of fluids.',
      'Uncomplicated UTI. Antibiotic course.', ['Nitrofurantoin', '100 mg', 'Oral', 'Twice daily', '5 days', 'With food']],
    ['Tiredness for a month', 'Pale conjunctivae. Pulse 88. No other findings.', 'Fatigue — for blood tests', 'Blood count and ferritin. Review with results.',
      'Tiredness for one month. Blood tests ordered.', null],
    ['Low back pain after lifting', 'Paraspinal tenderness L4–L5. Straight-leg raise negative. Neurology normal.', 'Mechanical low back pain', 'Keep active. Analgesia. Return if leg weakness or numbness.',
      'Mechanical back pain, no red flags. Analgesia and advice.', ['Paracetamol', '1 g', 'Oral', 'Three times daily', '7 days', null]],
    ['Headache on and off for two weeks', 'BP 124/80. Fundi normal. No neck stiffness. Neurology normal.', 'Tension-type headache', 'Regular meals and sleep, less screen time. Simple analgesia only.',
      'Tension-type headache. Normal examination. Advice and simple analgesia.', null],
    ['Sneezing and itchy eyes every morning', 'Pale swollen nasal mucosa. Chest clear.', 'Allergic rhinitis', 'Antihistamine at night. Avoid dust where possible.',
      'Allergic rhinitis. Antihistamine.', ['Cetirizine', '10 mg', 'Oral', 'Once daily at night', '14 days', null]],
    ['Blood pressure check', 'BP 136/84. Pulse 76 regular.', 'Hypertension — controlled', 'Continue current treatment. Review in 3 months.',
      'BP 136/84 on treatment. Continue.', null, 'I10'],
    ['Sick note after flu', 'Temp 37.1 °C. Chest clear.', 'Recovering viral illness', 'Back to work in two days.', 'Recovering from flu. Fit for work from Thursday.', null],
  ],
  im: [
    ['Diabetes review', 'HbA1c 7.2%. Feet: sensation normal, pulses present.', 'Type 2 diabetes mellitus — stable', 'Continue treatment. Repeat HbA1c in 3 months.',
      'Diabetes stable, HbA1c 7.2%. Continue.', null, 'E11'],
    ['Diabetes review — sugars high at home', 'Fasting readings 160–190 mg/dL in her book. Weight up 2 kg.', 'Type 2 diabetes mellitus — above target', 'Diet review. Increase metformin. HbA1c in 6 weeks.',
      'Home sugars above target. Metformin increased. Diet advice.', ['Metformin', '1000 mg', 'Oral', 'Twice daily', '90 days', 'With meals'], 'E11'],
    ['Hypertension review', 'BP 142/88 and 138/86. No ankle swelling.', 'Essential hypertension — borderline control', 'Less salt. Recheck in a month before changing treatment.',
      'BP borderline on treatment. Lifestyle advice, recheck in one month.', null, 'I10'],
    ['Heartburn after meals', 'Epigastric tenderness, mild. No weight loss. No anaemia.', 'Gastro-oesophageal reflux', 'Smaller evening meals, raise bed head. PPI course.',
      'Reflux symptoms. PPI for four weeks and lifestyle advice.', ['Omeprazole', '20 mg', 'Oral', 'Once daily', '28 days', 'Before breakfast']],
    ['Thyroid review', 'Pulse 72. No goitre. TSH 2.4 mIU/L.', 'Hypothyroidism — on replacement, controlled', 'Same dose. TSH in 6 months.',
      'TSH 2.4 on levothyroxine. Same dose.', null, 'E03'],
    ['Dizziness on standing', 'BP lying 132/80, standing 112/72. Pulse 84.', 'Postural hypotension', 'Fluids, rise slowly. Review medicines next visit.',
      'Postural drop in BP. Fluids and advice.', null],
    ['Knee pain on stairs', 'Crepitus both knees, no effusion. Walks unaided.', 'Knee osteoarthritis', 'Quadriceps exercises, weight loss. Paracetamol rather than anti-inflammatories.',
      'Knee osteoarthritis. Exercises and paracetamol.', ['Paracetamol', '1 g', 'Oral', 'Up to three times daily', '30 days', null], 'M17'],
  ],
  paeds: [
    ['Fever and cough for 2 days', 'Temp 38.2 °C. Chest clear. Ears normal. Throat red. Drinking well.', 'Viral upper respiratory infection', 'Fluids, paracetamol by weight. Return if fast breathing or not drinking.',
      'Viral URTI. Well hydrated. Paracetamol and fluids.', ['Paracetamol syrup 120 mg/5 mL', '7.5 mL', 'Oral', 'Every 6 hours if needed', '3 days', 'Measure with the syringe']],
    ['Ear pain since last night', 'Temp 38.0 °C. Right tympanic membrane red and bulging.', 'Acute otitis media (right)', 'Antibiotic course and paracetamol.',
      'Right otitis media. Antibiotic course.', ['Amoxicillin suspension 250 mg/5 mL', '7.5 mL', 'Oral', 'Three times daily', '7 days', 'Complete the course']],
    ['Vomiting and loose stools since yesterday', 'Alert, moist mouth, cap refill < 2 s. Abdomen soft.', 'Acute gastroenteritis — no dehydration', 'Oral rehydration, small frequent drinks. Return if lethargic or not passing urine.',
      'Gastroenteritis without dehydration. Oral rehydration.', ['Oral rehydration salts', '1 sachet', 'Oral', 'After each loose stool', '3 days', 'Dissolve in 200 mL water']],
    ['Growth and vaccination check', 'Weight and height on the 50th centile. Development normal for age.', 'Well child', 'Next vaccines as per the national schedule.',
      'Growing well. Vaccines up to date.', null],
    ['Wheeze at night', 'Mild expiratory wheeze. Sats 97%. No recession.', 'Asthma — mild exacerbation', 'Reliever via spacer. Check inhaler technique with parent.',
      'Mild asthma flare. Reliever via spacer; technique checked.', ['Salbutamol inhaler 100 mcg', '2 puffs', 'Inhaled', 'Every 4 hours if needed', '7 days', 'Use with spacer'], 'J45'],
    ['Itchy rash on cheeks and elbows', 'Dry, red patches on cheeks and elbow creases.', 'Atopic eczema', 'Emollient twice daily, mild steroid for flares.',
      'Atopic eczema. Emollient and short steroid course.', ['Hydrocortisone cream 1%', 'Thin layer', 'Topical', 'Twice daily', '7 days', 'Flares only']],
  ],
  derm: [
    ['Spots on face and back', 'Comedones and papules on forehead and back. No scarring.', 'Acne vulgaris — moderate', 'Topical retinoid at night, gentle wash. Review in 8 weeks.',
      'Moderate acne. Topical treatment.', ['Adapalene gel 0.1%', 'Thin layer', 'Topical', 'At night', '8 weeks', 'Avoid the sun; start every other night']],
    ['Itchy scaly patches on scalp and eyebrows', 'Greasy scale on scalp and eyebrows.', 'Seborrhoeic dermatitis', 'Antifungal shampoo twice a week.',
      'Seborrhoeic dermatitis. Antifungal shampoo.', ['Ketoconazole shampoo 2%', 'Wash', 'Topical', 'Twice weekly', '4 weeks', 'Leave on 5 minutes']],
    ['Itchy rash between toes', 'Maceration and scaling of 4th web spaces both feet.', 'Tinea pedis', 'Topical antifungal, keep feet dry.',
      'Athlete’s foot. Topical antifungal.', ['Terbinafine cream 1%', 'Thin layer', 'Topical', 'Twice daily', '2 weeks', null]],
    ['Hives on and off for a week', 'Raised wheals on trunk and arms. No lip or tongue swelling.', 'Acute urticaria', 'Antihistamine daily. Note any new food or medicine.',
      'Acute urticaria. Antihistamine.', ['Cetirizine', '10 mg', 'Oral', 'Once daily', '14 days', null]],
    ['Wart on finger', 'Single 4 mm verruca on right index finger.', 'Viral wart', 'Cryotherapy today. Repeat in 3 weeks if needed.',
      'Viral wart treated with cryotherapy.', null],
    ['Eczema review', 'Skin much improved, dry patches only.', 'Atopic eczema — improving', 'Emollients daily. Steroid only for flares.',
      'Eczema improving. Emollients.', null, 'L20'],
  ],
  obs: [
    ['Antenatal visit — 20 weeks', 'BP 112/70. Fundal height 20 cm. Fetal heart heard.', 'Normal pregnancy, 20 weeks', 'Anomaly scan this week. Iron and folic acid.',
      'Normal antenatal check at 20 weeks.', ['Ferrous sulphate + folic acid', '1 tablet', 'Oral', 'Once daily', '30 days', null]],
    ['Antenatal visit — 32 weeks', 'BP 118/74. Fundal height 31 cm. Cephalic. Urine: no protein.', 'Normal pregnancy, 32 weeks', 'Growth scan. Next visit in 2 weeks.',
      'Normal antenatal check at 32 weeks.', null],
    ['Irregular periods and acne', 'BMI 29. Mild hirsutism. Ultrasound: polycystic ovaries.', 'Polycystic ovary syndrome', 'Weight loss advice. Hormone profile on day 3.',
      'Likely PCOS. Lifestyle advice; hormone profile.', null],
    ['Vaginal itching and discharge', 'White discharge, vulval redness.', 'Vulvovaginal candidiasis', 'Antifungal pessary.',
      'Candida infection. Pessary.', ['Clotrimazole pessary', '500 mg', 'Vaginal', 'Once', '1 day', 'At night']],
    ['Contraception counselling', 'BP 116/72. Non-smoker.', 'Contraception advice', 'Discussed options; chose IUD. Booked for insertion.',
      'Contraception counselling; IUD booked.', null],
    ['Postnatal check — 6 weeks', 'BP 114/72. Uterus involuted. Wound healed.', 'Normal postnatal recovery', 'Contraception discussed.',
      'Normal six-week postnatal check.', null],
  ],
  cardio: [
    ['Palpitations review', 'Pulse 70 regular. BP 128/80.', 'Ectopic beats — settled', 'Continue current treatment. Review in 2 months.',
      'Palpitations settled on treatment.', null],
    ['Breathless on stairs', 'BP 146/90. Mild ankle swelling. Chest: fine basal crackles.', 'Exertional breathlessness — for echo', 'Echocardiogram. Review with result.',
      'Breathlessness on exertion. Echo ordered.', null],
    ['Chest pain review', 'BP 132/82. ECG unchanged.', 'Stable angina — controlled', 'Continue statin. Lifestyle advice.',
      'Angina controlled. Continue treatment.', null],
    ['Pre-operative cardiac assessment', 'BP 130/80. ECG: sinus rhythm. Echo normal.', 'Fit for surgery from a cardiac view', 'No further tests.',
      'Cardiac clearance for surgery.', null],
  ],
};

// doctor id → [kind, sessions by weekday {wd: [from, to]}, chance a quarter-hour is booked]
// Egypt's weekend is Friday; Saturday is a working day.
const ALL = (from, to, days = [6, 0, 1, 2, 3, 4]) => Object.fromEntries(days.map((w) => [w, [from, to]]));
const ROTA = {
  1: ['gp', ALL('10:00', '14:00'), 0.15],
  2: ['im', { ...ALL('17:00', '21:00', [0, 1, 2, 3, 4]), 6: ['12:00', '15:00'], 5: ['18:00', '20:00'] }, 0.15],
  8: ['paeds', { ...ALL('10:00', '13:00', [6, 0, 2, 4]), 1: ['18:00', '20:30'], 3: ['18:00', '20:30'] }, 0.16],
  9: ['derm', ALL('16:00', '20:00', [6, 1, 3]), 0.18],
  10: ['obs', ALL('11:00', '15:00', [0, 2, 3]), 0.16],
  3: ['cardio', ALL('17:00', '21:00'), 0.09],
};
const NILE_DOCTORS = [1, 2, 8, 9, 10];

// ---------------------------------------------------------------- patients
// Named cases first (each has a reason to exist in the demo); the rest come from the name lists.
// id, name, Arabic, sex, date of birth, phone ('' = generate), national id? , home clinic, tag
function demoPatients(today, r) {
  const y = Number(today.slice(0, 4));
  const dob = (age, mmdd) => `${y - age}-${mmdd}`;
  const named = [
    [19, 'Ibrahim Soliman', 'إبراهيم سليمان', 'M', dob(66, '02-11'), '', true, 1, 'chronic'],
    [20, 'Hanan Fekry', 'حنان فكري', 'F', dob(41, '07-23'), '', true, 1, 'pen_severe'],
    [21, 'Seif Wael', 'سيف وائل', 'M', dob(6, '03-04'), 'FAMILY', true, 1, 'child'],
    [22, 'Reham Adel', 'رهام عادل', 'F', dob(34, '10-15'), 'FAMILY', true, 1, 'mother'],
    [23, 'Fathia Abdel-Aziz', 'فتحية عبد العزيز', 'F', dob(80, '05-29'), '', true, 1, 'elderly'],
    [24, 'Mohamed Ali', 'محمد علي', 'M', '1983-04-02', '', true, 1, 'samename'],
    [25, 'Mohamed Ali', 'محمد علي', 'M', '1991-11-19', '', true, 1, 'samename'],
    [26, 'Amal Ezzat', 'أمل عزت', 'F', dob(52, '12-03'), '', false, 1, 'no_id'],
    [27, 'Wael Hamed', 'وائل حامد', 'M', dob(58, '08-17'), '', true, 1, 'revoked'],
    [28, 'Nadine Samy', 'نادين سامي', 'F', dob(27, '01-30'), '', true, 1, 'in_consult'],
  ];
  const used = new Set(named.map((p) => p[1]));
  const out = [...named];
  const gen = (id, home, adultsOnly) => {
    const roll = adultsOnly ? 0.3 + r.next() * 0.7 : r.next(); let first, sex, age;
    if (roll < 0.14) { sex = r.chance(0.5) ? 'M' : 'F'; first = r.pick(sex === 'M' ? BOYS : GIRLS); age = r.int(1, 13); }
    else if (roll < 0.62) { sex = 'F'; first = r.pick(WOMEN); age = r.chance(0.55) ? r.int(19, 42) : r.int(43, 78); }
    else { sex = 'M'; first = r.pick(MEN); age = r.int(17, 79); }
    let fam = r.pick(FAMILY); let name = `${first[0]} ${fam[0]}`;
    for (let k = 0; used.has(name) && k < 20; k++) { fam = r.pick(FAMILY); name = `${first[0]} ${fam[0]}`; }
    used.add(name);
    return [id, name, `${first[1]} ${fam[1]}`, sex, dob(age, `${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`), '', true, home, age < 14 ? 'kid' : null];
  };
  for (let id = 29; id <= 74; id++) out.push(gen(id, 1));
  for (let id = 75; id <= 84; id++) out.push(gen(id, 2, true)); // Shams: a cardiology centre sees adults
  // Phones: Egyptian mobile prefixes; the mother and son share hers.
  const phones = new Set();
  const phone = () => { let s; do { s = `01${r.pick(['0', '1', '2', '5'])}${r.int(0, 9)} ${r.int(100, 999)} ${r.int(1000, 9999)}`; } while (phones.has(s)); phones.add(s); return s; };
  const family = phone();
  for (const p of out) p[5] = p[5] === 'FAMILY' ? family : phone();
  // National numbers: century (2 = 1900s, 3 = 2000s), YYMMDD, governorate 01 Cairo, 3-digit serial,
  // a sex digit (odd = male) and a check digit. Invented, like everything else.
  const ids = new Set();
  for (const p of out) {
    if (!p[6]) { p[6] = null; continue; }
    const [yy, mm, dd] = p[4].split('-');
    let nid;
    do { nid = `${Number(yy) >= 2000 ? 3 : 2}${yy.slice(2)}${mm}${dd}01${r.int(100, 999)}${p[3] === 'M' ? r.pick([1, 3, 5, 7, 9]) : r.pick([2, 4, 6, 8])}${r.int(0, 9)}`; } while (ids.has(nid));
    ids.add(nid); p[6] = nid;
  }
  return out;
}

// Structured profile: [icd10 prefix…], [[drug search pattern, dose, frequency]…], [[allergen label, severity, reaction]…], allergy status
const CHRONIC_TEMPLATES = [
  [['I10'], [['norvasc 5%', '5 mg', 'Once daily']], [], 'none'],
  [['E11'], [['glucophage 500%', '500 mg', 'Twice daily with meals']], [], 'none'],
  [['E11', 'I10'], [['glucophage 1000%', '1000 mg', 'Twice daily'], ['concor 5 %', '5 mg', 'Once daily']], [['NSAIDs (anti-inflammatory painkillers)', 'moderate', 'Stomach pain and black stool']], 'recorded'],
  [['E03.9'], [['eltroxin 50%', '50 mcg', 'Once daily before breakfast']], [], 'none'],
  [['K21.9'], [['nexium 20%', '20 mg', 'Once daily']], [['Sulfonamide antibiotics (sulfa)', 'mild', 'Rash']], 'recorded'],
  [['J30.4'], [], [['House dust mite', 'mild', 'Sneezing']], 'recorded'],
  [['G43.9'], [], [], 'unknown'],
  [['D50.9'], [], [['Shellfish (shrimp, crab)', 'moderate', 'Lip swelling']], 'recorded'],
];

async function growDemo(t, ctx) {
  const { d, today, spec, hash, nowHHMM } = ctx;
  const r = rng(20261217);
  const uid = async (email) => (await t.get('SELECT user_id FROM user_account WHERE email = @e', { e: email })).user_id;

  const docUser = { 1: await uid('dr.mona@nile-clinic.example'), 2: await uid('dr.karim@nile-clinic.example'), 3: await uid('dr.hesham@shams-cardio.example'),
    8: await uid('dr.sherine@nile-clinic.example'), 9: await uid('dr.tamer@nile-clinic.example'), 10: await uid('dr.rasha@nile-clinic.example') };
  const desks = { 1: ['Nadia Kamel', 'Hany Morsy'], 2: ['Samar Fouad'] };

  // ---------------------------------------------------------------- patients
  const people = demoPatients(today, r);
  const created = (tag) => `${d(-(tag === 'elderly' ? 760 : tag ? r.int(190, 400) : r.int(60, 400)))} ${pad(r.int(9, 20))}:${r.pick(['05', '20', '35', '50'])}`;
  await insertMany(t, 'patient', ['patient_id', 'name', 'name_ar', 'phone', 'date_of_birth', 'sex', 'national_id', 'home_clinic_id', 'created_at'],
    people.map(([patient_id, name, name_ar, sex, date_of_birth, phone, national_id, home_clinic_id, tag]) => ({
      patient_id, name, name_ar, phone, date_of_birth, sex, national_id, home_clinic_id,
      created_at: created(tag) })));
  const P = new Map(people.map((p) => [p[0], { id: p[0], name: p[1], sex: p[3], dob: p[4], home: p[7], tag: p[8], codes: [], last: {}, seen: new Set() }]));
  // Background patients from seed.js join the rota too (they keep their ids and allergy text).
  for (const [id, name, , , dob, sex, home] of ctx.OTHERS) P.set(id, { id, name, sex, dob, home, tag: null, codes: [], last: {}, seen: new Set(), old: true });

  // Structured profiles: lookups, then batched rows.
  const drugId = async (pattern) => (await t.get(`SELECT drug_id FROM drug_ref WHERE search_key LIKE @p ORDER BY length(trade_name), drug_id LIMIT 1`, { p: pattern }) || {}).drug_id || null;
  const condId = async (icd) => (await t.get(`SELECT condition_id FROM condition_ref WHERE icd10 = @c OR icd10 LIKE @p ORDER BY length(icd10), condition_id LIMIT 1`, { c: icd, p: `${icd}%` }) || {}).condition_id || null;
  const allergenId = async (label) => (await t.get('SELECT allergen_id FROM allergen_ref WHERE label = @l', { l: label }) || {}).allergen_id || null;
  const profiles = []; const conds = []; const meds = []; const alls = [];
  const since = (yearsAgo) => String(Number(today.slice(0, 4)) - yearsAgo);
  const addCond = async (pid, icd, yrs, free) => { const id = await condId(icd); conds.push({ patient_id: pid, condition_id: id, free_text: id ? null : free || icd, since: yrs == null ? null : since(yrs), active: true }); P.get(pid) && P.get(pid).codes.push(icd); };
  const addMed = async (pid, pattern, dose, frequency, free, startedAgo = 400) => { const id = await drugId(pattern); meds.push({ patient_id: pid, drug_id: id, free_text: id ? null : free || pattern.replace(/%/g, ''), dose, frequency, started_on: d(-startedAgo), active: true }); };
  const addAll = async (pid, label, severity, reaction) => { const id = await allergenId(label); alls.push({ patient_id: pid, allergen_id: id, free_text: id ? null : label, severity, reaction }); };

  // The story patients (§3): Ahmed and Fatma get real structured entries. Fatma's penicillin allergy is
  // the one to prescribe Augmentin against in the demo; her old typed allergy stays, labelled as such.
  await addCond(1, 'I10', 0); await addMed(1, 'norvasc 5%', '5 mg', 'Once daily', 'Amlodipine 5 mg', 140); await addMed(1, 'concor 2.5%', '2.5 mg', 'Once daily', 'Bisoprolol 2.5 mg', 9);
  await addCond(2, 'E11', 0); await addMed(2, 'glucophage 500%', '500 mg', 'Twice daily with meals', 'Metformin 500 mg', 110);
  await addAll(2, 'Penicillins', 'moderate', 'Hives after amoxicillin, 2015');

  for (const p of people) {
    const [id, , , , , , , , tag] = p;
    let status = r.pick(['none', 'none', 'none', 'unknown', 'unknown']); let history = null;
    if (tag === 'chronic') {
      status = 'none'; history = 'Retired accountant. Ex-smoker (stopped 2015).';
      for (const [icd, y] of [['E11', 14], ['I10', 11], ['N18.9', 3], ['E78.5', 9]]) await addCond(id, icd, y);
      for (const [pat, dose, fr, free] of [['glucophage 500%', '500 mg', 'Twice daily (reduced for kidneys)', 'Metformin 500 mg'], ['diamicron mr 30%', '30 mg', 'Once daily with breakfast', 'Gliclazide MR 30 mg'],
        ['concor 5 %', '5 mg', 'Once daily', 'Bisoprolol 5 mg'], ['ator 20%', '20 mg', 'Once daily at night', 'Atorvastatin 20 mg'], ['aspocid 75%', '75 mg', 'Once daily after lunch', 'Aspirin 75 mg'],
        ['nexium 20%', '20 mg', 'Once daily before breakfast', 'Esomeprazole 20 mg']]) await addMed(id, pat, dose, fr, free, r.int(200, 1500));
    } else if (tag === 'pen_severe') {
      status = 'recorded'; history = 'Anaphylaxis to an injection at a pharmacy in 2019: taken to hospital by ambulance.';
      await addAll(id, 'Penicillins', 'severe', 'Anaphylaxis — throat swelling, ambulance (2019)');
    } else if (tag === 'child') {
      status = 'recorded'; history = 'Born at term. Vaccines up to date (mother’s card).';
      await addCond(id, 'J45', 2); await addMed(id, 'ventolin%inhal%', '2 puffs via spacer', 'When wheezy', 'Salbutamol inhaler', 300);
      await addAll(id, 'Egg', 'mild', 'Rash around the mouth');
    } else if (tag === 'mother') {
      status = 'none'; history = 'Caesarean section 2020 (Seif). One miscarriage 2023.';
    } else if (tag === 'elderly') {
      status = 'recorded'; history = 'Widow; lives with her daughter in Manial. Walks with a stick.';
      for (const [icd, y] of [['I10', 25], ['M17.9', 12], ['E03.9', 8], ['M81.0', 5]]) await addCond(id, icd, y);
      for (const [pat, dose, fr, free] of [['eltroxin 50%', '50 mcg', 'Once daily before breakfast', 'Levothyroxine 50 mcg'], ['concor 2.5%', '2.5 mg', 'Once daily', 'Bisoprolol 2.5 mg'],
        ['norvasc 5%', '5 mg', 'Once daily', 'Amlodipine 5 mg'], ['calcium%d3%', '1 tablet', 'Once daily', 'Calcium + vitamin D3']]) await addMed(id, pat, dose, fr, free, r.int(300, 2000));
      await addAll(id, 'NSAIDs (anti-inflammatory painkillers)', 'severe', 'Bleeding stomach ulcer, 2019');
    } else if (tag === 'kid') {
      status = r.pick(['none', 'unknown']);
    } else if (!tag && ageOn(p[4], today) >= 35 && r.chance(0.45)) {
      const [icds, mlist, alist, st] = r.pick(CHRONIC_TEMPLATES);
      for (const icd of icds) await addCond(id, icd, r.int(1, 12));
      for (const [pat, dose, fr] of mlist) await addMed(id, pat, dose, fr, null, r.int(100, 1500));
      for (const [label, sev, reac] of alist) await addAll(id, label, sev, reac);
      status = st;
    } else if (!tag && r.chance(0.12)) {
      const [label, sev, reac] = r.pick([['Penicillins', 'mild', 'Rash'], ['Aspirin', 'moderate', 'Wheeze'], ['Peanuts', 'moderate', 'Swollen lips'], ['House dust mite', 'mild', 'Sneezing']]);
      await addAll(id, label, sev, reac); status = 'recorded';
    }
    profiles.push({ patient_id: id, allergy_status: status, medical_history: history, updated_at: `${d(-r.int(1, 50))} 12:00`, updated_by: 'Seed data' });
  }
  await insertMany(t, 'patient_profile', ['patient_id', 'allergy_status', 'medical_history', 'updated_at', 'updated_by'], profiles);
  for (const [table, rows, cols] of [['patient_condition', conds, ['patient_id', 'condition_id', 'free_text', 'since', 'active']],
    ['patient_medication', meds, ['patient_id', 'drug_id', 'free_text', 'dose', 'frequency', 'started_on', 'active']],
    ['patient_allergy', alls, ['patient_id', 'allergen_id', 'free_text', 'severity', 'reaction']]]) await insertMany(t, table, cols, rows);

  // ---------------------------------------------------------------- the rota: eight weeks back, two forward
  const appts = []; const visits = []; const clinicals = []; const rxs = []; const charges = []; const vitals = [];
  let apptId = ctx.nextAppointmentId; let visitId = 20;
  const fees = ctx.fees;
  const fits = (doc, p, day) => {
    const age = ageOn(p.dob, day); const kind = ROTA[doc][0];
    if (kind === 'paeds') return age < 14;
    if (age < 14) return false;
    if (kind === 'obs') return p.sex === 'F' && age >= 18 && age <= 50;
    if (kind === 'im') return age >= 30;
    return true;
  };
  const tagged = { chronic: [2, 28], elderly: [2, 60], child: [8, 18], mother: [10, 26], pen_severe: [1, 24] }; // doctor, days between visits
  const choosePatient = (doc, day) => {
    const clinic = doc === 3 ? 2 : 1;
    const pool = [...P.values()].filter((p) => p.home === clinic && fits(doc, p, day) && !(p.tag && tagged[p.tag]) && p.tag !== 'in_consult'
      && (!p.lastAny || p.lastAny <= d(-1) && daysBetween(p.lastAny, day) >= (p.tag === 'kid' ? 6 : 12)));
    if (!pool.length) return null;
    // Some people come often; most come once or twice in eight weeks.
    const w = pool.map((p) => (p.codes.length ? 3 : 1) * ((p.id * 7919) % 5 === 0 ? 3 : 1));
    let x = r.next() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < pool.length; i++) { x -= w[i]; if (x <= 0) return pool[i]; }
    return pool[pool.length - 1];
  };
  function daysBetween(a, b) { return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000); }

  const consultFor = (doc, p) => {
    const list = CONSULTS[ROTA[doc][0]].filter((c) => !c[6] || p.codes.some((x) => x.startsWith(c[6])));
    const keyed = list.filter((c) => c[6]);
    return keyed.length && r.chance(0.6) ? r.pick(keyed) : r.pick(list);
  };
  const reasonFor = (c) => c[0].split(' — ')[0].replace(/ for \d+ days?| since .*$/i, '');
  const addVisit = (p, doc, day, start, dur, opts = {}) => {
    const clinic = doc === 3 ? 2 : 1;
    const c = opts.consult || consultFor(doc, p);
    const aid = apptId++;
    const startM = toMin(start);
    const arrive = toHHMM(startM - r.int(0, 4) * 5);
    const done = toHHMM(startM + dur + r.int(0, 3) * 5);
    appts.push({ appointment_id: aid, patient_id: p.id, doctor_id: doc, clinic_id: clinic, starts_at: `${day} ${start}`, duration_min: dur, reason: opts.reason || reasonFor(c),
      status: 'completed', is_walk_in: !!opts.walkIn, checked_in_at: `${day} ${opts.walkIn ? start : arrive}`, completed_at: `${day} ${done}`, created_by: r.pick(desks[clinic]) });
    const id = visitId++;
    const kind = p.seen.has(clinic) ? 'follow_up' : 'first';
    p.seen.add(clinic); p.lastAny = day; p.last[clinic] = { id, day, aid, doc };
    const fin = `${day} ${done}`;
    visits.push({ visit_id: id, patient_id: p.id, clinic_id: clinic, doctor_id: doc, appointment_id: aid, visit_date: day, status: 'final', shareable_summary: c[4], created_at: `${day} ${start}`, updated_at: fin, finalised_at: fin });
    clinicals.push({ visit_id: id, complaint: c[0], examination: c[1], diagnosis: c[2], treatment_plan: c[3] });
    if (c[5]) rxs.push({ visit_id: id, drug: c[5][0], dose: c[5][1], route: c[5][2], frequency: c[5][3], duration: c[5][4], instructions: c[5][5] });
    const age = ageOn(p.dob, day);
    if (age < 14 && r.chance(0.7)) vitals.push({ visit_id: id, weight_kg: Math.round((age * 2.2 + 8 + r.next() * 3) * 10) / 10, temp_c: /fever|ear|Temp 38/i.test(c[1] + c[0]) ? 38.1 : 36.8, recorded_on: day });
    else if (age >= 14 && (p.codes.length || r.chance(0.35))) vitals.push({ visit_id: id, weight_kg: r.int(55, 98), bp_systolic: r.int(112, 148), bp_diastolic: r.int(70, 92), pulse: r.int(64, 92), recorded_on: day });
    const recent = day >= d(-6);
    const paid = !(opts.unpaid || (recent ? r.chance(0.12) : r.chance(0.025)));
    charges.push({ visit_id: id, clinic_id: clinic, patient_id: p.id, visit_date: day, kind, amount: kind === 'first' ? fees[clinic][0] : fees[clinic][1], paid,
      paid_at: paid ? `${day} ${toHHMM(toMin(done) + r.int(1, 6) * 5)}` : null });
    return { id, aid, day, doc, p };
  };

  const taken = new Map(); // `${doc} ${day}` → [[from, to] minutes]
  const free = (doc, day, m, dur) => !(taken.get(`${doc} ${day}`) || []).some(([a, b]) => m < b && m + dur > a);
  const take = (doc, day, m, dur) => { const k = `${doc} ${day}`; if (!taken.has(k)) taken.set(k, []); taken.get(k).push([m, m + dur]); };

  // Named patients' own histories, so they look like people with a story, not draws from a hat.
  const named = (tag) => [...P.values()].find((p) => p.tag === tag);
  const seeOn = (p, doc, ago, hhmm, consult, opts) => { const day = d(-ago); const w = weekday(day); const dd = w === 5 ? d(-ago - 1) : day; take(doc, dd, toMin(hhmm), 15); return addVisit(p, doc, dd, hhmm, 15, { consult, ...opts }); };
  const fathia = named('elderly');
  const elderlyVisits = [];
  for (const [ago, hhmm, ci] of [[728, '17:30', 0], [655, '18:15', 2], [560, '17:45', 4], [470, '19:00', 0], [385, '18:30', 6], [300, '17:15', 2], [214, '18:45', 4], [126, '17:30', 0], [47, '18:00', 6], [12, '17:45', 2]]) {
    const c = CONSULTS.im[ci].slice(); if (ci === 0) { c[0] = 'Blood pressure and knee review'; c[2] = 'Essential hypertension — controlled; knee osteoarthritis'; c[1] = `BP ${r.int(132, 146)}/${r.int(76, 86)}. Knees: crepitus, no effusion.`; c[4] = 'BP controlled. Knee pain managed with paracetamol and exercises.'; c[5] = null; }
    elderlyVisits.push(seeOn(fathia, 2, ago, hhmm, c));
  }
  const ibrahim = named('chronic');
  const ibrahimVisits = [];
  for (const [ago, hhmm, ci] of [[180, '18:30', 0], [96, '19:15', 1], [54, '18:00', 2], [27, '18:45', 0], [3, '19:30', 1]]) ibrahimVisits.push(seeOn(ibrahim, 2, ago, hhmm, CONSULTS.im[ci]));
  const seif = named('child');
  for (const [ago, hhmm, ci] of [[150, '10:30', 3], [61, '11:15', 4], [33, '18:30', 1], [9, '10:45', 0]]) seeOn(seif, 8, ago, hhmm, CONSULTS.paeds[ci]);
  const reham = named('mother');
  const rehamVisits = [];
  for (const [ago, hhmm, ci] of [[52, '12:15', 4], [18, '13:30', 3]]) rehamVisits.push(seeOn(reham, 10, ago, hhmm, CONSULTS.obs[ci]));
  const hanan = named('pen_severe');
  const hananVisits = [];
  for (const [ago, hhmm] of [[40, '11:45'], [11, '12:30']]) hananVisits.push(seeOn(hanan, 1, ago, hhmm, r.pick(CONSULTS.gp.slice(0, 6))));
  const [ali1, ali2] = [...P.values()].filter((p) => p.tag === 'samename');
  seeOn(ali1, 1, 23, '13:15', CONSULTS.gp[3]); seeOn(ali2, 1, 15, '10:45', CONSULTS.gp[0]);
  seeOn(named('no_id'), 2, 37, '19:45', CONSULTS.im[3]);
  const wael = named('revoked');
  seeOn(wael, 1, 44, '12:45', ['Chest tightness when climbing stairs', 'BP 148/92. Pulse 80 regular. ECG: no acute changes.', 'Exertional chest tightness — for cardiology',
    'Referred to cardiology. Aspirin until seen.', 'Exertional chest tightness; ECG unremarkable. Referred to cardiology.', ['Aspirin', '75 mg', 'Oral', 'Once daily', '30 days', 'After food']]);
  seeOn(wael, 3, 33, '18:30', CONSULTS.cardio[2]);

  // Someone is with the dermatologist right now (reserved before the rota fills the day).
  const nowM = Math.min(Math.max(toMin(nowHHMM), toMin('10:00')), toMin('20:30'));
  const qNow = nowM - (nowM % 15);
  take(9, today, qNow, 20);

  // Everyone else, session by session.
  for (let ago = 56; ago >= -14; ago--) {
    const day = d(-ago); const w = weekday(day);
    for (const doc of [...NILE_DOCTORS, 3]) {
      const sess = ROTA[doc][1][w]; if (!sess) continue;
      if (ago === 0 && [1, 2, 3].includes(doc)) continue;              // today: the hand-written schedule
      if (ago < 0 && [1, 2].includes(doc) && ago > -4) continue;         // the tests book Mona and Karim in the next three days
      let p = ROTA[doc][2] * (w === 6 ? 0.7 : 1) * (w === 5 ? 0.5 : 1);
      if (ago < 0) p *= Math.max(0.25, 1 - (-ago) / 16);                 // the diary thins out further ahead
      const [from, to] = sess.map(toMin);
      for (let m = from; m + 15 <= to; m += 15) {
        if (!r.chance(p)) continue;
        const dur = ROTA[doc][0] === 'obs' && r.chance(0.4) ? 30 : r.chance(0.15) ? 20 : 15;
        if (m + dur > to || !free(doc, day, m, dur)) continue;
        const start = toHHMM(m);
        if (ago === 0 && m < toMin(nowHHMM) && m + dur > toMin(nowHHMM)) continue; // nobody half-way through but the one below
        const isPast = ago > 0 || (ago === 0 && toMin(start) + dur <= toMin(nowHHMM));
        const pat = choosePatient(doc, ago > 0 ? day : today);
        if (!pat) continue;
        take(doc, day, m, dur);
        if (isPast) {
          // A few people never come and a few cancel; only two did-not-attends are kept for this week (below).
          if (ago > 7 && r.chance(0.04)) { appts.push({ appointment_id: apptId++, patient_id: pat.id, doctor_id: doc, clinic_id: doc === 3 ? 2 : 1, starts_at: `${day} ${start}`, duration_min: dur, reason: 'Consultation', status: 'no_show', is_walk_in: false, created_by: r.pick(desks[doc === 3 ? 2 : 1]) }); continue; }
          if (ago > 1 && r.chance(0.03)) { appts.push({ appointment_id: apptId++, patient_id: pat.id, doctor_id: doc, clinic_id: doc === 3 ? 2 : 1, starts_at: `${day} ${start}`, duration_min: dur, reason: 'Consultation', status: 'cancelled', is_walk_in: false, cancel_reason: r.pick(['Patient request', 'Patient travelling', 'Feeling better', 'Exam at school']), cancelled_by: r.pick(desks[doc === 3 ? 2 : 1]), cancelled_at: `${d(-ago - 1)} ${pad(r.int(10, 19))}:${r.pick(['05', '25', '40', '55'])}`, created_by: r.pick(desks[doc === 3 ? 2 : 1]) }); continue; }
          addVisit(pat, doc, day, start, dur);
        } else {
          pat.lastAny = day;
          appts.push({ appointment_id: apptId++, patient_id: pat.id, doctor_id: doc, clinic_id: doc === 3 ? 2 : 1, starts_at: `${day} ${start}`, duration_min: dur,
            reason: reasonFor(consultFor(doc, pat)), status: 'booked', is_walk_in: false, created_by: r.pick(desks[doc === 3 ? 2 : 1]) });
        }
      }
    }
  }

  // ---------------------------------------------------------------- today: someone mid-consultation, two walk-ins
  const nadine = named('in_consult');
  const midAppt = apptId++;
  appts.push({ appointment_id: midAppt, patient_id: nadine.id, doctor_id: 9, clinic_id: 1, starts_at: `${today} ${toHHMM(qNow)}`, duration_min: 20, reason: 'Hives',
    status: 'checked_in', is_walk_in: false, checked_in_at: `${today} ${toHHMM(qNow - 10)}`, created_by: 'Hany Morsy' });
  const midVisit = visitId++;
  visits.push({ visit_id: midVisit, patient_id: nadine.id, clinic_id: 1, doctor_id: 9, appointment_id: midAppt, visit_date: today, status: 'draft', created_at: `${today} ${toHHMM(qNow + 2)}`, updated_at: `${today} ${toHHMM(qNow + 6)}` });
  clinicals.push({ visit_id: midVisit, complaint: 'Itchy raised rash for 5 days, worse at night', examination: null, diagnosis: null, treatment_plan: null });
  // A walk-in already seen (a feverish child) and one waiting (an adult with a cut hand).
  const kids = [...P.values()].filter((p) => p.tag === 'kid' && p.lastAny !== today);
  addVisit(kids[0], 8, today, toHHMM(Math.max(toMin('10:05'), nowM - 95)), 15, { walkIn: true, consult: CONSULTS.paeds[0], reason: 'Fever since morning' });
  const adults = [...P.values()].filter((p) => p.home === 1 && !p.tag && !p.old && ageOn(p.dob, today) > 20 && p.lastAny !== today);
  const walker = adults[adults.length - 1];
  appts.push({ appointment_id: apptId++, patient_id: walker.id, doctor_id: 1, clinic_id: 1, starts_at: `${today} ${toHHMM(nowM - 7)}`, duration_min: 15, reason: 'Cut on the hand — dressing',
    status: 'checked_in', is_walk_in: true, checked_in_at: `${today} ${toHHMM(nowM - 7)}`, created_by: 'Nadia Kamel' });

  // Two did-not-attends this week (working days, not today).
  const dnaDays = [];
  for (let ago = 1; dnaDays.length < 2 && ago < 7; ago++) if (weekday(d(-ago)) !== 5) dnaDays.push(ago);
  for (const [i, ago] of dnaDays.entries()) {
    const day = d(-ago); const doc = i ? 10 : 1; const pool = [...P.values()].filter((p) => p.home === 1 && fits(doc, p, day) && !p.tag && p.lastAny !== day);
    if (!pool.length) continue;
    const pat = pool[(i * 11) % pool.length];
    const [from, to] = (ROTA[doc][1][weekday(day)] || ['12:00', '15:00']).map(toMin);
    let m = from + 45;
    while (m + 15 <= to && !free(doc, day, m, 15)) m += 15;
    if (m + 15 > to) continue;
    take(doc, day, m, 15);
    appts.push({ appointment_id: apptId++, patient_id: pat.id, doctor_id: doc, clinic_id: 1, starts_at: `${day} ${toHHMM(m)}`, duration_min: 15, reason: i ? 'Pregnancy test result' : 'Blood test results', status: 'no_show', is_walk_in: false, created_by: 'Nadia Kamel' });
  }

  // Ibrahim is booked at Shams (the clinic he just let in) and back at Nile in a month.
  appts.push({ appointment_id: apptId++, patient_id: ibrahim.id, doctor_id: 3, clinic_id: 2, starts_at: `${d(5)} 18:15`, duration_min: 20, reason: 'Cardiology assessment (referred)', status: 'booked', is_walk_in: false, created_by: 'Samar Fouad' });

  await insertMany(t, 'appointment', ['appointment_id', 'patient_id', 'doctor_id', 'clinic_id', 'starts_at', 'duration_min', 'reason', 'status', 'is_walk_in', 'checked_in_at', 'completed_at',
    'cancel_reason', 'cancelled_by', 'cancelled_at', 'created_by'], appts);
  await insertMany(t, 'visit', ['visit_id', 'patient_id', 'clinic_id', 'doctor_id', 'appointment_id', 'visit_date', 'status', 'shareable_summary', 'created_at', 'updated_at', 'finalised_at'], visits);
  await insertMany(t, 'visit_clinical', ['visit_id', 'complaint', 'examination', 'diagnosis', 'treatment_plan'], clinicals);
  await insertMany(t, 'prescription', ['visit_id', 'drug', 'dose', 'route', 'frequency', 'duration', 'instructions'], rxs);
  await insertMany(t, 'visit_charge', ['visit_id', 'clinic_id', 'patient_id', 'visit_date', 'kind', 'amount', 'paid', 'paid_at'], charges);
  await insertMany(t, 'visit_vitals', ['visit_id', 'weight_kg', 'bp_systolic', 'bp_diastolic', 'pulse', 'temp_c', 'recorded_on'], vitals);

  // ---------------------------------------------------------------- follow-up calls: due today, overdue, done
  const finals = visits.filter((v) => v.status === 'final' && v.clinic_id === 1);
  const booked = new Set(appts.filter((a) => a.status === 'booked').map((a) => a.patient_id));
  const usedP = new Set([ibrahim.id, fathia.id, hanan.id, reham.id, seif.id]);
  const pickVisit = (minAgo, maxAgo, pred = () => true) => {
    const v = finals.find((x) => x.visit_date <= d(-minAgo) && x.visit_date >= d(-maxAgo) && !usedP.has(x.patient_id) && !booked.has(x.patient_id) && pred(x));
    if (v) usedP.add(v.patient_id);
    return v;
  };
  const fus = [];
  const fu = (v, due, reason, status = 'open', extra = {}) => { if (v) fus.push({ visit_id: v.visit_id, patient_id: v.patient_id, clinic_id: 1, doctor_id: v.doctor_id, due_date: due, reason, status, ...extra }); };
  fu(pickVisit(10, 20, (v) => v.doctor_id === 2), today, 'HbA1c result and diabetes review');
  fu(pickVisit(10, 20, (v) => v.doctor_id === 1), today, 'Check symptoms have settled');
  fu(pickVisit(7, 16, (v) => v.doctor_id === 8), today, 'Recheck ear after antibiotics');
  fu(pickVisit(14, 30), d(-3), 'Blood test results');
  fu(pickVisit(14, 30), d(-6), 'Blood pressure recheck');
  fu(pickVisit(14, 35), d(-2), 'Review after treatment', 'no_answer', { contacted_at: `${d(-1)} 12:40`, contacted_by: 'Nadia Kamel', outcome_note: 'No answer twice; try evening' });
  fu(pickVisit(20, 40), d(-9), 'Scan result', 'no_answer', { contacted_at: `${d(-7)} 16:05`, contacted_by: 'Hany Morsy' });
  fu(pickVisit(3, 9), d(4), 'Review after treatment');
  fu(pickVisit(3, 9), d(6), 'Recheck rash');
  // Done: the call was made and the patient came back (the later visit is the rebooked appointment).
  for (const [p, i] of [[fathia, 8], [hanan, 0], [reham, 0]]) {
    const vs = p === fathia ? elderlyVisits : p === hanan ? hananVisits : rehamVisits;
    const a = vs[i]; const b = vs[i + 1];
    fu({ visit_id: a.id, patient_id: p.id, doctor_id: a.doc }, b.day, 'Review', 'rebooked', { contacted_at: `${d(-daysBetween(b.day, today) - 3)} 11:20`, contacted_by: 'Nadia Kamel', rebooked_appointment_id: b.aid });
  }
  await insertMany(t, 'follow_up', ['visit_id', 'patient_id', 'clinic_id', 'doctor_id', 'due_date', 'reason', 'status', 'contacted_at', 'contacted_by', 'outcome_note', 'rebooked_appointment_id'], fus);
  for (const f of fus) await t.run('UPDATE visit SET follow_up_due = @d, follow_up_reason = @r WHERE visit_id = @v', { d: f.due_date, r: f.reason, v: f.visit_id });

  // ---------------------------------------------------------------- orders in every state, on background patients
  const order = async (v, type, name, site, urgent, instr, ordered, performed, res, img) => {
    const o = (await t.get(`INSERT INTO clinic_order (visit_id, type_code, name, body_site, urgent, instructions, ordered_on, performed_on)
                            VALUES (@v, @type, @name, @site, @urgent, @instr, @ordered, @performed) RETURNING order_id`,
    { v, type, name, site, urgent, instr, ordered, performed })).order_id;
    if (res) await t.run('INSERT INTO order_result (order_id, value, report, abnormal, recorded_on, recorded_by) VALUES (@o, @val, @rep, @ab, @on, @by)', { o, val: res[0], rep: res[1], ab: res[2], on: res[3], by: res[4] });
    if (img) { const bytes = ctx.media(img); await t.run(`INSERT INTO order_attachment (order_id, content_type, bytes, byte_size, caption, source, uploaded_at, uploaded_by)
      VALUES (@o, 'image/jpeg', @b, @n, 'Demo data — not a real patient', 'clinic', (@on || ' 14:10')::timestamp, @by)`, { o, b: bytes, n: bytes.length, on: res[3], by: res[4] }); }
    return o;
  };
  const iv = ibrahimVisits;
  await order(iv[3].id, 'lab', 'HbA1c', null, false, null, iv[3].day, null, ['HbA1c 8.4 %', 'Above target.', true, d(-25), docUser[2]]);
  await order(iv[3].id, 'lab', 'Kidney function (creatinine, eGFR)', null, false, null, iv[3].day, null, ['Creatinine 1.6 mg/dL; eGFR 46', 'CKD stage 3a, stable since last year.', true, d(-25), docUser[2]]);
  await order(iv[4].id, 'lab', 'Urine albumin-to-creatinine ratio', null, false, 'Early-morning sample', iv[4].day, null, null);
  const ev = elderlyVisits;
  await order(ev[8].id, 'ecg', '12-lead ECG', null, false, null, ev[8].day, null, ['Sinus rhythm 64/min, PR 220 ms', 'First-degree AV block. Left ventricular hypertrophy by voltage. No acute changes.', true, ev[8].day, docUser[2]], 'ecg.jpg');
  await order(ev[8].id, 'echo', 'Transthoracic echocardiogram', null, false, null, ev[8].day, null, ['EF 58%', 'Mild concentric LVH. Mild mitral regurgitation. Normal systolic function.', false, d(-40), docUser[2]]);
  await order(ev[9].id, 'imaging', 'Knee X-ray (both, standing)', 'Knees', false, null, ev[9].day, null, null);
  const cxrV = finals.find((v) => v.doctor_id === 1 && v.visit_date <= d(-15) && v.visit_date >= d(-30) && !usedP.has(v.patient_id));
  if (cxrV) await order(cxrV.visit_id, 'imaging', 'Chest X-ray (PA view)', 'Chest', false, null, cxrV.visit_date, null,
    [null, 'Heart size normal. Lungs clear. No effusion. Impression: normal chest radiograph.', false, addDaysStr(cxrV.visit_date, 1), docUser[1]], 'cxr-report.jpg');
  const cbcV = finals.find((v) => v.doctor_id === 1 && v.visit_date <= d(-8) && v.visit_date >= d(-20) && (!cxrV || v.patient_id !== cxrV.patient_id));
  if (cbcV) await order(cbcV.visit_id, 'lab', 'Complete blood count (CBC)', null, false, null, cbcV.visit_date, null, ['Hb 13.4 g/dL; WBC 6.8; platelets 241', 'Normal.', false, addDaysStr(cbcV.visit_date, 1), docUser[1]]);
  await order(rehamVisits[1].id, 'lab', 'Hormone profile (day 3: FSH, LH, prolactin)', null, false, 'Day 3 of cycle', rehamVisits[1].day, null, null);
  await order(rehamVisits[0].id, 'operation', 'Caesarean section', 'Abdomen', false, null, d(-2200), d(-2200),
    [null, 'Lower-segment Caesarean section at another hospital (2020), uncomplicated. Reported by the patient.', false, rehamVisits[0].day, docUser[10]]);
  const obsV = finals.filter((v) => v.doctor_id === 10 && v.visit_date >= d(-10));
  if (obsV[0]) await order(obsV[0].visit_id, 'lab', 'Serum beta-hCG', null, true, 'Same day, please', obsV[0].visit_date, null, null);
  const ancV = finals.find((v) => v.doctor_id === 10 && clinicals.find((c) => c.visit_id === v.visit_id).complaint.startsWith('Antenatal'));
  if (ancV) await order(ancV.visit_id, 'imaging', 'Obstetric ultrasound (anomaly scan)', 'Abdomen', false, null, ancV.visit_date, null,
    [null, 'Single live fetus, biometry consistent with dates. No structural anomaly seen. Placenta posterior, not low.', false, addDaysStr(ancV.visit_date, 3), docUser[10]]);
  const kidV = finals.find((v) => v.doctor_id === 8 && clinicals.find((c) => c.visit_id === v.visit_id).complaint.startsWith('Vomiting'));
  if (kidV) await order(kidV.visit_id, 'lab', 'Stool analysis', null, false, null, kidV.visit_date, null, ['No ova or parasites; no pus cells', null, false, addDaysStr(kidV.visit_date, 1), docUser[8]]);

  // ---------------------------------------------------------------- sharing: one recently approved, one revoked
  const samar = await uid('samar@shams-cardio.example'); const hesham = docUser[3];
  const share = async (p, codeText, ageMin, revokedMin) => {
    const c = await t.get(`INSERT INTO access_code (patient_id, code, created_at, expires_at, used_at, used_by_clinic_id)
                 VALUES (@p, @code, now() - make_interval(mins => @m + 3), now() - make_interval(mins => @m - 7), now() - make_interval(mins => @m), 2) RETURNING code_id`, { p, code: codeText, m: ageMin });
    const req = await t.get(`INSERT INTO access_request (patient_id, clinic_id, code_id, requested_by, requested_at, status, decided_at)
                 VALUES (@p, 2, @c, @u, now() - make_interval(mins => @m), 'approved', now() - make_interval(mins => @m - 4)) RETURNING request_id`, { p, c: c.code_id, u: samar, m: ageMin });
    await t.run(`INSERT INTO access_grant (patient_id, clinic_id, request_id, granted_at, revoked_at, scope_mode)
                 VALUES (@p, 2, @r, now() - make_interval(mins => @m - 4), CASE WHEN @rv::int IS NULL THEN NULL ELSE now() - make_interval(mins => @rv::int) END, 'all')`, { p, r: req.request_id, m: ageMin, rv: revokedMin });
    await t.run(`INSERT INTO access_log (patient_id, clinic_id, user_id, at, action) VALUES
                 (@p, 2, @s, now() - make_interval(mins => @m), 'requested_access'), (@p, 2, @h, now() - make_interval(mins => @m - 30), 'viewed_shared_history')`, { p, s: samar, h: hesham, m: ageMin });
  };
  await share(ibrahim.id, 'RM6T2Q', 2 * 1440 + 75, null);                 // approved two days ago, before his Shams appointment
  await share(wael.id, 'JX3V7D', 34 * 1440 + 200, 6 * 1440 + 310);        // seen at Shams a month ago, access revoked six days ago

  return { visits: visits.filter((v) => v.status === 'final').map((v) => ({ id: v.visit_id, patient: v.patient_id, clinic: v.clinic_id, doctor: v.doctor_id, date: v.visit_date })), nextAppointmentId: apptId };
}

function addDaysStr(ymd, n) { const [y, m, d] = ymd.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return x.toISOString().slice(0, 10); }

module.exports = { growDemo, demoPatients, rng, CONSULTS, ROTA, MEN, WOMEN, BOYS, GIRLS, FAMILY };
