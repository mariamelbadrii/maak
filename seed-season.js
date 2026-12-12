'use strict';
// December 2026 top-up: more specialties, more doctors, and a busy season from 1 December to mid-January.
//
// This runs on a database that is IN USE (the course instructor is entering data on the live site), so it is
// strictly ADDITIVE:
//   * it runs once (a marker in maak_meta) and only on a demo install (the demo clinics exist and
//     DEMO_ACCOUNTS is not '0');
//   * it never updates or deletes a row it did not insert; nothing anyone typed is touched;
//   * it books only into free time (no overlap with any existing appointment of that doctor, no second
//     appointment for a patient on a day they already have one) and fills each session up to a target, so a
//     doctor who is already busy gets fewer extra bookings;
//   * everything is fictional: DEMO- licences and syndicate numbers, @*.example logins, invented patients.
//
// What it adds:
//   templates   dentistry, neurology, orthopaedics, ophthalmology, ENT (where the specialty has none)
//   clinics     Lotus Dental Centre (Zamalek), Nefertari Skin Clinic (Dokki), Cairo Neuro Clinic (Mohandessin)
//   doctors     Nile: a dentist and a neurologist. Rawda: orthopaedics, ophthalmology, ENT. Two dentists at
//               Lotus, a dermatologist at Nefertari, a neurologist at Cairo Neuro (each solo doctor is the
//               clinic's administrator). Front desks for the new clinics.
//   patients    background patients for the new clinics and for Rawda (no logins)
//   season      finished consultations (with prescriptions, some tests, fees) on every working day from
//               1 December to yesterday; today's queue for the new doctors; bookings to 15 January, busiest
//               in December; a few with a story for the patients who have logins (Ahmed, Fatma, Nour, Salma).

const { ymd, addDays, stamp } = require('./time');
const { hashPassword } = require('./auth');
const { insertMany } = require('./reference-clinical');
const { rng, CONSULTS, ROTA, MEN, WOMEN, BOYS, GIRLS, FAMILY } = require('./seed-demo');

const MARK = 'season_2026_12';
const WINDOW = ['2026-12-01', '2027-01-15'];

// ---------------------------------------------------------------- templates for the new specialties
// [target, label, Arabic, kind, options (EN, one per line), options (AR)]
const TEMPLATES = [
  { specialty: 'dentistry', name: 'Dental consultation', name_ar: 'استشارة أسنان', fields: [
    ['complaint', 'Complaint', 'الشكوى', 'pick', 'Toothache\nSensitive teeth\nBleeding gums\nBroken tooth or filling\nCheck-up and cleaning\nWisdom tooth pain\nLoose tooth',
      'ألم في السن\nحساسية الأسنان\nنزيف اللثة\nكسر في السن أو الحشو\nكشف وتنظيف\nألم ضرس العقل\nسن متحرك'],
    ['examination', 'Tooth', 'السن', 'pick', 'Upper right\nUpper left\nLower right\nLower left\nAnterior teeth\nGeneralised',
      'العلوي الأيمن\nالعلوي الأيسر\nالسفلي الأيمن\nالسفلي الأيسر\nالأسنان الأمامية\nعام'],
    ['examination', 'Findings', 'نتائج الفحص', 'multi', 'Deep caries\nTender to percussion\nPlaque and calculus\nGingival inflammation\nFractured cusp\nPartially erupted molar\nNo caries',
      'تسوس عميق\nألم عند الطرق\nجير وبلاك\nالتهاب اللثة\nكسر في حافة السن\nضرس نصف بازغ\nلا تسوس'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick', 'Dental caries\nIrreversible pulpitis\nGingivitis\nPericoronitis\nDentine hypersensitivity\nPeriapical abscess',
      'تسوس الأسنان\nالتهاب لب غير قابل للشفاء\nالتهاب اللثة\nالتهاب حول التاج\nحساسية العاج\nخراج حول الجذر'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi', 'Filling\nRoot canal treatment\nScaling and polishing\nExtraction\nDesensitising toothpaste\nPeriapical X-ray\nReview in 6 months',
      'حشو\nعلاج عصب\nتنظيف جير وتلميع\nخلع\nمعجون للحساسية\nأشعة صغيرة على السن\nمتابعة بعد 6 أشهر'],
  ] },
  { specialty: 'neurology', name: 'Neurology consultation', name_ar: 'استشارة مخ وأعصاب', fields: [
    ['complaint', 'Complaint', 'الشكوى', 'pick', 'Headache\nDizziness\nNumbness or tingling\nWeakness\nSeizure\nMemory problems\nTremor\nBack pain with leg pain',
      'صداع\nدوخة\nتنميل\nضعف\nتشنجات\nمشاكل في الذاكرة\nرعشة\nألم ظهر مع ألم في الساق'],
    ['examination', 'Findings', 'نتائج الفحص', 'multi', 'Cranial nerves normal\nPower normal\nReflexes normal\nReduced sensation in feet\nGait normal\nFundi normal\nResting tremor',
      'الأعصاب القحفية سليمة\nالقوة العضلية طبيعية\nالمنعكسات طبيعية\nضعف الإحساس في القدمين\nالمشية طبيعية\nقاع العين طبيعي\nرعشة أثناء الراحة'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick', 'Migraine\nTension-type headache\nPeripheral neuropathy\nBenign positional vertigo\nEpilepsy\nCarpal tunnel syndrome\nLumbar radiculopathy',
      'صداع نصفي\nصداع توتري\nاعتلال الأعصاب الطرفية\nدوار وضعي حميد\nصرع\nمتلازمة النفق الرسغي\nاعتلال جذر عصبي قطني'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi', 'Headache diary\nPreventive treatment\nNerve conduction study\nMRI brain\nVitamin B12 level\nEEG\nReview in 6 weeks',
      'مفكرة للصداع\nعلاج وقائي\nرسم أعصاب\nرنين على المخ\nفيتامين ب12\nرسم مخ\nمتابعة بعد 6 أسابيع'],
  ] },
  { specialty: 'orthopaedics', name: 'Orthopaedic consultation', name_ar: 'استشارة عظام', fields: [
    ['complaint', 'Where', 'المكان', 'pick', 'Knee\nShoulder\nLower back\nNeck\nAnkle\nWrist\nHip', 'الركبة\nالكتف\nأسفل الظهر\nالرقبة\nالكاحل\nالرسغ\nالفخذ'],
    ['examination', 'Findings', 'نتائج الفحص', 'multi', 'Swelling\nTenderness\nReduced range of movement\nCrepitus\nLigaments stable\nNeurovascular intact',
      'تورم\nألم عند الضغط\nحركة محدودة\nطقطقة\nالأربطة سليمة\nالأعصاب والدورة الدموية سليمة'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick', 'Knee osteoarthritis\nAnkle sprain\nFrozen shoulder\nMechanical back pain\nTennis elbow\nPlantar fasciitis',
      'خشونة الركبة\nالتواء الكاحل\nتيبس الكتف\nألم ظهر ميكانيكي\nالتهاب وتر الكوع\nالتهاب اللفافة الأخمصية'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi', 'Physiotherapy\nAnalgesia\nX-ray\nMRI\nBrace or support\nWeight loss advice\nReview in 4 weeks',
      'علاج طبيعي\nمسكنات\nأشعة عادية\nرنين مغناطيسي\nدعامة\nنصائح لإنقاص الوزن\nمتابعة بعد 4 أسابيع'],
  ] },
  { specialty: 'ophthalmology', name: 'Eye consultation', name_ar: 'استشارة عيون', fields: [
    ['complaint', 'Complaint', 'الشكوى', 'pick', 'Blurred vision\nRed eye\nItchy eyes\nDry eyes\nEye pain\nFloaters\nDiabetic eye check',
      'زغللة\nاحمرار العين\nحكة في العين\nجفاف العين\nألم في العين\nذبابة طائرة\nفحص عين لمريض سكر'],
    ['examination', 'Findings', 'نتائج الفحص', 'multi', 'Visual acuity 6/6\nReduced acuity\nConjunctival injection\nPapillae\nClear cornea\nLens opacity\nFundus normal',
      'حدة إبصار 6/6\nضعف حدة الإبصار\nاحتقان الملتحمة\nحليمات\nقرنية شفافة\nعتامة العدسة\nقاع العين طبيعي'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick', 'Refractive error\nAllergic conjunctivitis\nDry eye\nCataract\nBacterial conjunctivitis\nNo diabetic retinopathy',
      'عيب انكسار\nحساسية الملتحمة\nجفاف العين\nمياه بيضاء\nالتهاب ملتحمة بكتيري\nلا اعتلال شبكية سكري'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi', 'Glasses prescription\nLubricant drops\nAntihistamine drops\nAntibiotic drops\nRefer for cataract surgery\nReview in 1 year',
      'وصفة نظارة\nقطرة مرطبة\nقطرة مضادة للحساسية\nقطرة مضاد حيوي\nتحويل لجراحة المياه البيضاء\nمتابعة بعد سنة'],
  ] },
  { specialty: 'ent', name: 'ENT consultation', name_ar: 'استشارة أنف وأذن وحنجرة', fields: [
    ['complaint', 'Complaint', 'الشكوى', 'pick', 'Sore throat\nEar pain\nBlocked nose\nHearing loss\nRinging in the ears\nNosebleed\nHoarse voice',
      'التهاب الحلق\nألم في الأذن\nانسداد الأنف\nضعف السمع\nطنين\nنزيف من الأنف\nبحة في الصوت'],
    ['examination', 'Findings', 'نتائج الفحص', 'multi', 'Tonsils enlarged\nTympanic membrane red\nWax\nDeviated septum\nTurbinates swollen\nNeck nodes',
      'تضخم اللوزتين\nاحمرار طبلة الأذن\nشمع\nانحراف الحاجز\nتضخم القرينات\nغدد في الرقبة'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick', 'Acute tonsillitis\nOtitis media\nAllergic rhinitis\nSinusitis\nEar wax\nDeviated nasal septum',
      'التهاب اللوزتين الحاد\nالتهاب الأذن الوسطى\nحساسية الأنف\nالتهاب الجيوب الأنفية\nشمع الأذن\nانحراف الحاجز الأنفي'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi', 'Antibiotic course\nNasal steroid spray\nEar drops\nWax removal\nAudiogram\nCT sinuses\nReview in 2 weeks',
      'كورس مضاد حيوي\nبخاخ كورتيزون للأنف\nنقط للأذن\nإزالة الشمع\nمقياس سمع\nأشعة مقطعية على الجيوب\nمتابعة بعد أسبوعين'],
  ] },
];

// ---------------------------------------------------------------- consultations for the new specialties
// complaint, examination, diagnosis, plan, summary, rx [drug, dose, route, frequency, duration, instructions] | null, order [type, name, site] | null
const MORE = {
  dent: [
    ['Toothache lower right for 3 days, worse at night', 'Deep caries lower right first molar; tender to percussion.', 'Irreversible pulpitis — lower right first molar', 'Root canal treatment in two visits. Analgesia meanwhile.',
      'Painful lower right molar with deep decay. Root canal treatment booked.', ['Ibuprofen', '400 mg', 'Oral', 'Three times daily after food', '5 days', 'Stop if stomach pain'], ['imaging', 'Dental periapical X-ray', 'Lower right first molar']],
    ['Check-up and cleaning', 'Moderate plaque and calculus. Gums bleed on probing. No caries.', 'Gingivitis', 'Scaling and polishing done. Brushing and flossing advice.',
      'Scale and polish. Gum inflammation; home care advice.', ['Chlorhexidine mouthwash 0.12%', '10 mL', 'Mouthwash', 'Twice daily', '1 week', 'Do not swallow']],
    ['Sensitive teeth with cold drinks', 'Cervical abrasion on premolars. No caries.', 'Dentine hypersensitivity', 'Desensitising toothpaste. Soft brush.',
      'Sensitive teeth from abrasion. Toothpaste and advice.', null],
    ['Broken filling upper left', 'Lost amalgam upper left second premolar; no pulp exposure.', 'Dental caries — failed restoration', 'Composite filling placed today.',
      'Lost filling replaced with a white filling.', null],
    ['Pain behind the last lower tooth', 'Partially erupted lower left wisdom tooth; operculum swollen.', 'Pericoronitis — lower left third molar', 'Irrigation, mouthwash, analgesia. Discuss extraction.',
      'Infected gum over a wisdom tooth. Cleaned; extraction to be discussed.', ['Amoxicillin', '500 mg', 'Oral', 'Three times daily', '5 days', 'Complete the course'], ['imaging', 'Panoramic dental X-ray (OPG)', 'Jaws']],
    ['Swelling of the gum upper front', 'Sinus tract above upper right lateral incisor; non-vital tooth.', 'Periapical abscess', 'Drainage via access cavity; root canal treatment.',
      'Abscess on an upper front tooth. Drained; root canal started.', ['Amoxicillin', '500 mg', 'Oral', 'Three times daily', '5 days', 'Complete the course']],
  ],
  neuro: [
    ['Headaches twice a week for 3 months, throbbing, with nausea', 'Neurological examination normal. Fundi normal. BP 124/80.', 'Migraine without aura', 'Headache diary. Preventive treatment. Avoid painkiller overuse.',
      'Migraine. Preventive treatment started; diary.', ['Propranolol', '40 mg', 'Oral', 'Twice daily', '8 weeks', 'Do not stop suddenly']],
    ['Tingling in both feet for 2 months', 'Reduced pinprick sensation to the ankles; ankle reflexes reduced. Power normal.', 'Peripheral neuropathy — for tests', 'Vitamin B12, HbA1c and nerve conduction study. Review with results.',
      'Tingling in both feet; signs of neuropathy. Tests ordered.', null, ['lab', 'Vitamin B12 level', null]],
    ['Dizziness when turning in bed', 'Dix–Hallpike positive on the right. Otherwise normal.', 'Benign paroxysmal positional vertigo', 'Epley manoeuvre done in clinic. Home exercises.',
      'Positional vertigo. Treated in clinic; exercises at home.', null],
    ['Numb fingers at night, right hand', 'Positive Tinel’s and Phalen’s tests on the right. Thenar power normal.', 'Carpal tunnel syndrome — right', 'Night splint. Nerve conduction study.',
      'Carpal tunnel syndrome on the right. Splint; nerve study.', null, ['lab', 'Nerve conduction study', null]],
    ['Seizure review', 'No seizures for 6 months. Examination normal.', 'Epilepsy — controlled', 'Continue treatment. Driving advice repeated.',
      'Epilepsy controlled on treatment. Continue.', ['Levetiracetam', '500 mg', 'Oral', 'Twice daily', '90 days', null]],
    ['Daily pressing headache, worse with stress', 'Pericranial tenderness. Neurological examination normal.', 'Tension-type headache', 'Stress management, posture, limit painkillers.',
      'Tension-type headache. Advice; no scan needed.', ['Paracetamol', '1 g', 'Oral', 'Up to three times daily if needed', '10 days', 'Not more than 10 days a month']],
  ],
  ortho: [
    ['Right knee pain on stairs for a year', 'Crepitus, medial joint line tenderness, no effusion. Ligaments stable.', 'Knee osteoarthritis', 'Physiotherapy, weight loss, analgesia. X-ray.',
      'Knee osteoarthritis. Physiotherapy and painkillers.', ['Paracetamol', '1 g', 'Oral', 'Up to three times daily', '30 days', null], ['imaging', 'X-ray knee (standing AP and lateral)', 'Right knee']],
    ['Twisted ankle playing football yesterday', 'Swelling and tenderness over the lateral ligament; can bear weight. Ottawa rules negative.', 'Ankle sprain — lateral ligament', 'Rest, ice, compression, elevation. Support bandage.',
      'Sprained ankle; no fracture suspected. RICE and support.', ['Ibuprofen', '400 mg', 'Oral', 'Three times daily after food', '5 days', null]],
    ['Stiff painful left shoulder for 3 months', 'Global restriction, especially external rotation.', 'Frozen shoulder — left', 'Physiotherapy. Analgesia. Review in 6 weeks.',
      'Frozen shoulder. Physiotherapy programme.', null],
    ['Heel pain on first steps in the morning', 'Tender medial calcaneal tubercle.', 'Plantar fasciitis', 'Stretching, cushioned insoles, analgesia.',
      'Plantar fasciitis. Stretches and insoles.', null],
    ['Low back pain radiating to the left leg', 'Straight-leg raise positive at 50° on the left. Power normal.', 'Lumbar radiculopathy', 'Analgesia, physiotherapy. MRI if no better in 6 weeks.',
      'Sciatica on the left. Conservative treatment first.', null, ['imaging', 'MRI lumbar spine', 'Lumbar spine']],
  ],
  ophth: [
    ['Blurred distance vision', 'VA 6/18 both eyes, improves with pinhole. Anterior segment normal.', 'Refractive error — myopia', 'Refraction done; glasses prescribed.',
      'Short-sightedness. Glasses prescribed.', null],
    ['Itchy watery eyes every spring', 'Papillae on upper tarsus; clear cornea.', 'Allergic conjunctivitis', 'Antihistamine drops; cold compresses.',
      'Allergic conjunctivitis. Drops.', ['Olopatadine eye drops 0.1%', '1 drop', 'Eye', 'Twice daily', '4 weeks', 'Both eyes']],
    ['Gritty dry eyes, worse on the computer', 'Reduced tear break-up time. Cornea clear.', 'Dry eye', 'Lubricant drops; screen breaks.',
      'Dry eyes. Lubricant drops and screen advice.', ['Artificial tears (hypromellose 0.3%)', '1 drop', 'Eye', 'Four times daily', '1 month', 'Both eyes']],
    ['Diabetic eye check', 'VA 6/9 both. Dilated fundus: no retinopathy.', 'No diabetic retinopathy', 'Annual review. Keep sugar and blood pressure controlled.',
      'Diabetic eye screen: no retinopathy. Review in a year.', null],
    ['Gradual blurred vision over a year', 'VA 6/24 right, 6/12 left. Nuclear lens opacity.', 'Cataract — right worse than left', 'Refer for right cataract surgery; biometry.',
      'Cataract. Referred for surgery.', null, ['imaging', 'Optical biometry', 'Right eye']],
  ],
  ent: [
    ['Sore throat and fever for 2 days', 'Temp 38.4 °C. Enlarged tonsils with exudate; tender neck nodes.', 'Acute tonsillitis', 'Antibiotic course, fluids, analgesia.',
      'Tonsillitis. Antibiotic course.', ['Amoxicillin', '500 mg', 'Oral', 'Three times daily', '10 days', 'Complete the course']],
    ['Blocked ear and reduced hearing', 'Wax occluding the right canal.', 'Ear wax — right', 'Wax removed by microsuction. Hearing restored.',
      'Ear wax removed.', null],
    ['Blocked runny nose and sneezing for months', 'Pale swollen turbinates.', 'Allergic rhinitis', 'Nasal steroid spray daily; technique shown.',
      'Allergic rhinitis. Nasal spray.', ['Mometasone nasal spray 50 mcg', '2 sprays each nostril', 'Nasal', 'Once daily', '1 month', null]],
    ['Facial pressure and thick nasal discharge for 2 weeks', 'Tender maxillary sinuses; purulent discharge.', 'Acute sinusitis', 'Saline rinses, nasal spray; antibiotic if no better.',
      'Sinusitis. Rinses and spray.', null],
    ['Ringing in both ears', 'Ears normal on examination.', 'Tinnitus — for audiogram', 'Audiogram. Avoid loud noise.',
      'Tinnitus. Hearing test booked.', null, ['lab', 'Pure-tone audiogram', null]],
  ],
};
// A test now and then for the existing specialties too.
const ORDERS = {
  gp: [['lab', 'Complete blood count (CBC)', null], ['lab', 'Urine analysis', null]],
  im: [['lab', 'HbA1c', null], ['lab', 'Lipid profile', null], ['lab', 'Kidney function (creatinine, urea)', null]],
  paeds: [['lab', 'Complete blood count (CBC)', null]],
  derm: [['lab', 'Skin scraping for fungus', null]],
  obs: [['imaging', 'Pelvic ultrasound', 'Pelvis'], ['lab', 'Hormone profile (FSH, LH, prolactin)', null]],
  cardio: [['ecg', '12-lead ECG', null], ['echo', 'Transthoracic echocardiogram', null]],
};

// ---------------------------------------------------------------- new clinics, doctors and desks
// licence, name, Arabic, area, address, phone, facility type, specialty, fee first, fee follow-up, opens, closes, lat, lng
const CLINICS = [
  ['DEMO-MOH-2207', 'Lotus Dental Centre', 'مركز لوتس لطب الأسنان', 'Zamalek, Cairo', '14 Brazil Street', '02 2736 5120', 'centre', 'dentistry', 400, 200, '11:00', '21:00', 30.062610, 31.219700],
  ['DEMO-MOH-2318', 'Nefertari Skin Clinic', 'عيادة نفرتاري للأمراض الجلدية', 'Dokki, Giza', '33 Mesaha Square', '02 3761 4482', 'clinic', 'dermatology', 450, 250, '12:00', '20:00', 30.038440, 31.212010],
  ['DEMO-MOH-2425', 'Cairo Neuro Clinic', 'عيادة القاهرة للمخ والأعصاب', 'Mohandessin, Giza', '5 Shehab Street', '02 3305 9917', 'clinic', 'neurology', 600, 300, '15:00', '22:00', 30.056140, 31.200140],
];
// clinic licence, name, Arabic, specialty, syndicate, email, kind, clinic administrator?, rota {weekday: [from, to]}, chance a quarter-hour is booked
const ON = (from, to, days) => Object.fromEntries(days.map((w) => [w, [from, to]]));
const DOCTORS = [
  ['DEMO-MOH-0417', 'Dr. Laila Sabry', 'د. ليلى صبري', 'dentistry', 'DEMO-SYN-35102', 'dr.laila@nile-clinic.example', 'dent', false, ON('11:00', '15:00', [6, 0, 1, 2, 3]), 0.24],
  ['DEMO-MOH-0417', 'Dr. Omar Hegazy', 'د. عمر حجازي', 'neurology', 'DEMO-SYN-28840', 'dr.omar@nile-clinic.example', 'neuro', false, ON('17:00', '21:00', [0, 2, 4]), 0.22],
  ['DEMO-MOH-1504', 'Dr. Ayman Zaki', 'د. أيمن زكي', 'orthopaedics', 'DEMO-SYN-21765', 'dr.ayman@rawda-hospital.example', 'ortho', false, ON('10:00', '14:00', [0, 2, 4]), 0.22],
  ['DEMO-MOH-1504', 'Dr. Rania Kamal', 'د. رانيا كمال', 'ophthalmology', 'DEMO-SYN-30992', 'dr.rania@rawda-hospital.example', 'ophth', false, ON('10:00', '14:00', [6, 1, 3]), 0.22],
  ['DEMO-MOH-1504', 'Dr. Sameh Fawzy', 'د. سامح فوزي', 'ent', 'DEMO-SYN-26431', 'dr.sameh@rawda-hospital.example', 'ent', false, ON('15:00', '19:00', [0, 1, 3]), 0.22],
  ['DEMO-MOH-2207', 'Dr. Nada Rashed', 'د. ندى راشد', 'dentistry', 'DEMO-SYN-36218', 'dr.nada@lotus-dental.example', 'dent', true, ON('12:00', '17:00', [6, 0, 1, 2, 3, 4]), 0.28],
  ['DEMO-MOH-2207', 'Dr. Hazem Fathallah', 'د. حازم فتح الله', 'dentistry', 'DEMO-SYN-33057', 'dr.hazem@lotus-dental.example', 'dent', false, ON('17:00', '21:00', [6, 1, 3]), 0.26],
  ['DEMO-MOH-2318', 'Dr. Ingy Farag', 'د. إنجي فرج', 'dermatology', 'DEMO-SYN-31540', 'dr.ingy@nefertari-skin.example', 'derm', true, ON('13:00', '19:00', [6, 0, 2, 3]), 0.27],
  ['DEMO-MOH-2425', 'Dr. Mostafa Ghoneim', 'د. مصطفى غنيم', 'neurology', 'DEMO-SYN-19873', 'dr.mostafa@cairo-neuro.example', 'neuro', true, ON('16:00', '21:00', [6, 1, 3, 4]), 0.24],
];
const DESKS = [
  ['DEMO-MOH-2207', 'mai@lotus-dental.example', 'Mai Adel'],
  ['DEMO-MOH-2318', 'sara@nefertari-skin.example', 'Sara Nabil'],
  ['DEMO-MOH-2425', 'yara@cairo-neuro.example', 'Yara Samy'],
];
// The existing doctors, found by their login, with a rota for the season (seed-demo's where it has one).
const EXISTING = [
  ['dr.mona@nile-clinic.example', 1], ['dr.karim@nile-clinic.example', 2], ['dr.hesham@shams-cardio.example', 3],
  ['dr.sherine@nile-clinic.example', 8], ['dr.tamer@nile-clinic.example', 9], ['dr.rasha@nile-clinic.example', 10],
  ['dr.amr@rawda-hospital.example', ['im', ON('09:00', '13:00', [6, 0, 1, 2, 3]), 0.16]],
  ['dr.nermeen@rawda-hospital.example', ['im', ON('14:00', '18:00', [0, 2, 4]), 0.16]],
  ['dr.yasser@rawda-hospital.example', ['cardio', ON('10:00', '14:00', [6, 1, 3]), 0.14]],
  ['dr.heba@rawda-hospital.example', ['cardio', ON('16:00', '20:00', [0, 2, 4]), 0.14]],
];

// ---------------------------------------------------------------- helpers
const pad = (n) => String(n).padStart(2, '0');
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const toHHMM = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const weekday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();
const ageOn = (dob, day) => { if (!dob) return 40; const [y, m, d] = dob.split('-').map(Number); const [Y, M, D] = day.split('-').map(Number); return Y - y - ((M < m || (M === m && D < d)) ? 1 : 0); };
const fits = (kind, p, day) => {
  const age = ageOn(p.dob, day);
  if (kind === 'paeds') return age < 14;
  if (kind === 'dent' || kind === 'ophth' || kind === 'ent') return age >= 4;
  if (age < 14) return false;
  if (kind === 'obs') return p.sex === 'F' && age >= 18 && age <= 50;
  if (kind === 'im' || kind === 'cardio') return age >= 30;
  return true;
};

async function shouldRun(db) {
  if (process.env.DEMO_ACCOUNTS === '0') return false;
  const done = await db.get('SELECT 1 AS x FROM maak_meta WHERE key = @k', { k: MARK });
  if (done) return false;
  return !!(await db.get(`SELECT 1 AS x FROM clinic WHERE moh_licence_no = 'DEMO-MOH-0417'`));
}

async function topUpSeason(db, { now = new Date(), force = false } = {}) {
  if (!force && !(await shouldRun(db))) return null;
  const today = ymd(now);
  const nowHHMM = stamp(now).slice(11);
  const from = WINDOW[0] < addDays(today, -10) ? WINDOW[0] : addDays(today, -10);
  const to = WINDOW[1] > addDays(today, 30) ? WINDOW[1] : addDays(today, 30);
  const r = rng(20261215);
  const hash = hashPassword('Maak#2026');
  const added = { clinics: 0, doctors: 0, logins: 0, patients: 0, visits: 0, bookings: 0, templates: 0 };

  await db.tx(async (t) => {
    // Nothing else writes while this runs (it runs before the site takes requests), but lock anyway.
    await t.run('LOCK TABLE appointment, visit, patient IN SHARE ROW EXCLUSIVE MODE');
    if (!force && await t.get('SELECT 1 AS x FROM maak_meta WHERE key = @k', { k: MARK })) return;
    const spec = Object.fromEntries((await t.all('SELECT specialty_id, code FROM specialty')).map((s) => [s.code, s.specialty_id]));

    // ---------------------------------------------------------------- templates
    for (const tpl of TEMPLATES) {
      if (!spec[tpl.specialty] || await t.get('SELECT 1 AS x FROM consult_template WHERE specialty_id = @s', { s: spec[tpl.specialty] })) continue;
      const tid = (await t.get('INSERT INTO consult_template (specialty_id, name, name_ar) VALUES (@s, @n, @a) RETURNING template_id',
        { s: spec[tpl.specialty], n: tpl.name, a: tpl.name_ar })).template_id;
      let sort = 0;
      for (const [target, label, ar, kind, options, optionsAr] of tpl.fields) {
        await t.run(`INSERT INTO template_field (template_id, target, label, label_ar, kind, options, options_ar, sort)
                     VALUES (@tid, @target, @label, @ar, @kind, @options, @optionsAr, @sort)`, { tid, target, label, ar, kind, options, optionsAr, sort: sort++ });
      }
      added.templates++;
    }

    // ---------------------------------------------------------------- clinics
    const clinicByLicence = {};
    for (const c of await t.all('SELECT clinic_id, moh_licence_no, fee_first, fee_follow_up FROM clinic')) clinicByLicence[c.moh_licence_no] = c;
    for (const [lic, name, ar, area, address, phone, type, sp, f1, f2, opens, closes, lat, lng] of CLINICS) {
      if (clinicByLicence[lic]) continue;
      const c = await t.get(`INSERT INTO clinic (name, name_ar, area, address, phone, facility_type, moh_licence_no, joined_at, specialty_id, fee_first, fee_follow_up, opens_at, closes_at, lat, lng)
                             VALUES (@name, @ar, @area, @address, @phone, @type, @lic, now() - interval '120 days', @sp, @f1, @f2, @opens, @closes, @lat, @lng)
                             RETURNING clinic_id, moh_licence_no, fee_first, fee_follow_up`,
      { name, ar, area, address, phone, type, lic, sp: spec[sp] || null, f1, f2, opens, closes, lat, lng });
      clinicByLicence[lic] = c; added.clinics++;
    }

    // ---------------------------------------------------------------- doctors and logins
    const docs = []; // { id, clinic, kind, rota, p, existing }
    for (const [lic, name, ar, sp, syn, email, kind, admin, rota, p] of DOCTORS) {
      const clinic = clinicByLicence[lic]; if (!clinic) continue;
      let u = await t.get('SELECT doctor_id FROM user_account WHERE email = @e', { e: email });
      if (!u) {
        const doc = await t.get(`INSERT INTO doctor (clinic_id, name, name_ar, specialty, specialty_id, syndicate_no)
                                 VALUES (@c, @n, @a, (SELECT label FROM specialty WHERE code = @code), @sid, @syn) RETURNING doctor_id`,
        { c: clinic.clinic_id, n: name, a: ar, code: sp, sid: spec[sp] || null, syn });
        await t.run(`INSERT INTO user_account (email, password_hash, role, display_name, clinic_id, doctor_id, is_clinic_admin, clinic_owner)
                     VALUES (@e, @h, 'doctor', @n, @c, @d, @adm, @adm)`, { e: email, h: hash, n: name, c: clinic.clinic_id, d: doc.doctor_id, adm: admin });
        u = doc; added.doctors++; added.logins++;
      }
      docs.push({ id: u.doctor_id, clinic: clinic.clinic_id, kind, rota, p, existing: false });
    }
    for (const [lic, email, name] of DESKS) {
      const clinic = clinicByLicence[lic]; if (!clinic) continue;
      if (await t.get('SELECT 1 AS x FROM user_account WHERE email = @e', { e: email })) continue;
      await t.run(`INSERT INTO user_account (email, password_hash, role, display_name, clinic_id) VALUES (@e, @h, 'assistant', @n, @c)`,
        { e: email, h: hash, n: name, c: clinic.clinic_id });
      added.logins++;
    }
    for (const [email, rot] of EXISTING) {
      const u = await t.get('SELECT u.doctor_id, d.clinic_id FROM user_account u JOIN doctor d ON d.doctor_id = u.doctor_id WHERE u.email = @e', { e: email });
      if (!u) continue;
      const [kind, rota, p] = Array.isArray(rot) ? rot : ROTA[rot] || [];
      if (!kind) continue;
      docs.push({ id: u.doctor_id, clinic: u.clinic_id, kind, rota, p, existing: true, seedId: Array.isArray(rot) ? null : rot });
    }
    const deskOf = {};
    for (const d of await t.all(`SELECT clinic_id, display_name FROM user_account WHERE role = 'assistant' AND clinic_id IS NOT NULL AND deactivated_at IS NULL ORDER BY user_id`)) {
      (deskOf[d.clinic_id] = deskOf[d.clinic_id] || []).push(d.display_name);
    }
    const desk = (c) => (deskOf[c] && deskOf[c].length ? r.pick(deskOf[c]) : 'Front desk');

    // ---------------------------------------------------------------- patients for the new clinics and Rawda
    let pid = (await t.get('SELECT coalesce(max(patient_id), 0) AS m FROM patient')).m;
    const usedNames = new Set((await t.all('SELECT name FROM patient')).map((x) => x.name));
    const usedIds = new Set((await t.all('SELECT national_id FROM patient WHERE national_id IS NOT NULL')).map((x) => x.national_id));
    const y = Number(today.slice(0, 4));
    const newPatients = []; const profiles = [];
    const makePatient = (home, adultsOnly) => {
      const roll = adultsOnly ? 0.3 + r.next() * 0.7 : r.next(); let first, sex, age;
      if (roll < 0.12) { sex = r.chance(0.5) ? 'M' : 'F'; first = r.pick(sex === 'M' ? BOYS : GIRLS); age = r.int(5, 13); }
      else if (roll < 0.6) { sex = 'F'; first = r.pick(WOMEN); age = r.int(19, 74); }
      else { sex = 'M'; first = r.pick(MEN); age = r.int(18, 78); }
      let fam = r.pick(FAMILY); let name = `${first[0]} ${fam[0]}`;
      for (let k = 0; usedNames.has(name) && k < 30; k++) { fam = r.pick(FAMILY); name = `${first[0]} ${fam[0]}`; }
      usedNames.add(name);
      const dob = `${y - age}-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`;
      let nid = null;
      if (r.chance(0.9)) {
        const [yy, mm, dd] = dob.split('-');
        do { nid = `${Number(yy) >= 2000 ? 3 : 2}${yy.slice(2)}${mm}${dd}01${r.int(100, 999)}${sex === 'M' ? r.pick([1, 3, 5, 7, 9]) : r.pick([2, 4, 6, 8])}${r.int(0, 9)}`; } while (usedIds.has(nid));
        usedIds.add(nid);
      }
      const phone = `01${r.pick(['0', '1', '2', '5'])}${r.int(0, 9)} ${r.int(100, 999)} ${r.int(1000, 9999)}`;
      const p = { patient_id: ++pid, name, name_ar: `${first[1]} ${fam[1]}`, phone, date_of_birth: dob, sex, national_id: nid, home_clinic_id: home,
        created_at: `${addDays(from, -r.int(5, 200))} ${pad(r.int(9, 20))}:${r.pick(['05', '20', '35', '50'])}` };
      newPatients.push(p);
      profiles.push({ patient_id: p.patient_id, allergy_status: r.pick(['none', 'none', 'unknown']), updated_at: `${p.created_at.slice(0, 10)} 12:00`, updated_by: 'Seed data' });
      return p;
    };
    const rawda = clinicByLicence['DEMO-MOH-1504'];
    const want = [[clinicByLicence['DEMO-MOH-2207'], 26, false], [clinicByLicence['DEMO-MOH-2318'], 22, false], [clinicByLicence['DEMO-MOH-2425'], 20, true], [rawda, 24, false]];
    for (const [c, n, adults] of want) {
      if (!c) continue;
      const have = (await t.get('SELECT count(*)::int AS n FROM patient WHERE home_clinic_id = @c', { c: c.clinic_id })).n;
      for (let i = have; i < n; i++) makePatient(c.clinic_id, adults);
    }
    await insertMany(t, 'patient', ['patient_id', 'name', 'name_ar', 'phone', 'date_of_birth', 'sex', 'national_id', 'home_clinic_id', 'created_at'], newPatients);
    await insertMany(t, 'patient_profile', ['patient_id', 'allergy_status', 'updated_at', 'updated_by'], profiles);
    added.patients = newPatients.length;
    if (newPatients.length) await t.run(`SELECT setval(pg_get_serial_sequence('patient', 'patient_id'), (SELECT MAX(patient_id) FROM patient))`);

    // Pools: every patient by home clinic (the clinic's own patients are who it books without a code).
    const pool = {};
    for (const p of await t.all('SELECT patient_id, date_of_birth, sex, home_clinic_id FROM patient')) {
      (pool[p.home_clinic_id] = pool[p.home_clinic_id] || []).push({ id: p.patient_id, dob: p.date_of_birth, sex: p.sex });
    }

    // ---------------------------------------------------------------- what is already booked (never overlapped)
    const busy = new Map(); // `${doc} ${day}` → [[from, to]]
    const patientDay = new Set(); // `${patient} ${day}`
    for (const a of await t.all(`SELECT doctor_id, patient_id, starts_at, duration_min FROM appointment
                                 WHERE status <> 'cancelled' AND substr(starts_at, 1, 10) BETWEEN @f AND @to`, { f: from, to })) {
      const day = a.starts_at.slice(0, 10); const m = toMin(a.starts_at.slice(11, 16));
      const k = `${a.doctor_id} ${day}`; if (!busy.has(k)) busy.set(k, []); busy.get(k).push([m, m + a.duration_min]);
      patientDay.add(`${a.patient_id} ${day}`);
    }
    // Patients the front desk has to ring (a follow-up due this week or overdue) are not booked by the top-up:
    // a booking would take them off the call list, and that list is someone's work.
    const toCall = new Set((await t.all(`SELECT patient_id, clinic_id FROM follow_up WHERE status IN ('open', 'no_answer', 'reached') AND due_date <= @w`,
      { w: addDays(today, 7) })).map((f) => `${f.patient_id} ${f.clinic_id}`));
    const free = (doc, day, m, dur) => !(busy.get(`${doc} ${day}`) || []).some(([a, b]) => m < b && m + dur > a);
    const take = (doc, day, m, dur) => { const k = `${doc} ${day}`; if (!busy.has(k)) busy.set(k, []); busy.get(k).push([m, m + dur]); };
    const seenAt = new Set((await t.all('SELECT DISTINCT patient_id, clinic_id FROM visit')).map((v) => `${v.patient_id} ${v.clinic_id}`));
    const fees = Object.fromEntries((await t.all('SELECT clinic_id, fee_first, fee_follow_up FROM clinic')).map((c) => [c.clinic_id, [Number(c.fee_first) || 300, Number(c.fee_follow_up) || 150]]));

    let apptId = (await t.get('SELECT coalesce(max(appointment_id), 0) AS m FROM appointment')).m;
    let visitId = (await t.get('SELECT coalesce(max(visit_id), 0) AS m FROM visit')).m;
    const firstAppt = apptId + 1, firstVisit = visitId + 1;
    const appts = []; const visits = []; const clinicals = []; const rxs = []; const orders = []; const charges = []; const fus = []; const vitals = [];
    const lastSeen = new Map(); // `${patient} ${doc}` → day

    const consultsFor = (kind) => (MORE[kind] || CONSULTS[kind] || CONSULTS.gp);
    const reasonOf = (c) => c[0].split(',')[0].replace(/ for \d+ (days?|weeks?|months?|years?)| since .*$/i, '');
    const addVisit = (p, doc, day, start, dur, c) => {
      const aid = ++apptId; const id = ++visitId;
      const startM = toMin(start);
      const arrive = toHHMM(Math.max(0, startM - r.int(0, 3) * 5));
      const done = toHHMM(startM + dur + r.int(0, 2) * 5);
      appts.push({ appointment_id: aid, patient_id: p.id, doctor_id: doc.id, clinic_id: doc.clinic, starts_at: `${day} ${start}`, duration_min: dur, reason: reasonOf(c),
        status: 'completed', is_walk_in: false, checked_in_at: `${day} ${arrive}`, completed_at: `${day} ${done}`, created_by: desk(doc.clinic) });
      const fin = `${day} ${done}`;
      visits.push({ visit_id: id, patient_id: p.id, clinic_id: doc.clinic, doctor_id: doc.id, appointment_id: aid, visit_date: day, status: 'final', shareable_summary: c[4],
        created_at: `${day} ${start}`, updated_at: fin, finalised_at: fin });
      clinicals.push({ visit_id: id, complaint: c[0], examination: c[1], diagnosis: c[2], treatment_plan: c[3] });
      if (c[5]) rxs.push({ visit_id: id, drug: c[5][0], dose: c[5][1], route: c[5][2], frequency: c[5][3], duration: c[5][4], instructions: c[5][5] });
      const ord = (MORE[doc.kind] && Array.isArray(c[6]) ? c[6] : null) || (ORDERS[doc.kind] && r.chance(0.18) ? r.pick(ORDERS[doc.kind]) : null);
      if (ord) orders.push({ visit_id: id, type_code: ord[0], name: ord[1], body_site: ord[2], urgent: false, ordered_on: day });
      if (['neuro', 'im', 'cardio', 'gp'].includes(doc.kind) && ageOn(p.dob, day) >= 18 && r.chance(0.5)) {
        vitals.push({ visit_id: id, weight_kg: r.int(55, 98), bp_systolic: r.int(112, 148), bp_diastolic: r.int(70, 92), pulse: r.int(62, 92), recorded_on: day });
      }
      const key = `${p.id} ${doc.clinic}`; const kind = seenAt.has(key) ? 'follow_up' : 'first'; seenAt.add(key);
      const paid = !(day >= addDays(today, -3) ? r.chance(0.15) : r.chance(0.03));
      charges.push({ visit_id: id, clinic_id: doc.clinic, patient_id: p.id, visit_date: day, kind, amount: fees[doc.clinic][kind === 'first' ? 0 : 1], paid,
        paid_at: paid ? `${day} ${toHHMM(toMin(done) + r.int(1, 5) * 5)}:00` : null });
      if (r.chance(0.12)) {
        const due = addDays(day, r.pick([14, 21, 30]));
        fus.push({ visit_id: id, patient_id: p.id, clinic_id: doc.clinic, doctor_id: doc.id, due_date: due, reason: 'Review', status: 'open' });
        Object.assign(visits[visits.length - 1], { follow_up_due: due, follow_up_reason: 'Review' });
      }
      lastSeen.set(`${p.id} ${doc.id}`, day);
      added.visits++;
      return { aid, id };
    };
    const book = (p, doc, day, start, dur, reason, status = 'booked', extra = {}) => {
      appts.push({ appointment_id: ++apptId, patient_id: p.id, doctor_id: doc.id, clinic_id: doc.clinic, starts_at: `${day} ${start}`, duration_min: dur, reason,
        status, is_walk_in: false, created_by: desk(doc.clinic), ...extra });
      lastSeen.set(`${p.id} ${doc.id}`, day);
      added.bookings++;
    };
    // A slot in the doctor's session on that day: the asked time if free, else the next free quarter-hour.
    const slot = (doc, day, want, dur) => {
      const sess = doc.rota[weekday(day)]; if (!sess) return null;
      const [a, b] = sess.map(toMin);
      for (let m = Math.max(a, toMin(want)); m + dur <= b; m += 15) if (free(doc.id, day, m, dur)) return toHHMM(m);
      for (let m = a; m + dur <= b; m += 15) if (free(doc.id, day, m, dur)) return toHHMM(m);
      return null;
    };
    // The working day on or after `day` for this doctor.
    const workday = (doc, day, dir = 1) => { let d = day; for (let i = 0; i < 10 && !doc.rota[weekday(d)]; i++) d = addDays(d, dir); return doc.rota[weekday(d)] ? d : null; };

    // ---------------------------------------------------------------- stories for the patients with logins
    const byEmail = async (e) => (await t.get('SELECT patient_id, date_of_birth, sex FROM patient WHERE email = @e', { e }));
    const docBy = async (email) => { const u = await t.get('SELECT doctor_id FROM user_account WHERE email = @e', { e: email }); return u && docs.find((d) => d.id === u.doctor_id); };
    const laila = await docBy('dr.laila@nile-clinic.example'); const omar = await docBy('dr.omar@nile-clinic.example'); const tamer = await docBy('dr.tamer@nile-clinic.example');
    const story = async (email, steps) => {
      const pr = await byEmail(email); if (!pr) return;
      const p = { id: pr.patient_id, dob: pr.date_of_birth, sex: pr.sex };
      for (const [doc, day0, want, c] of steps) {
        if (!doc) continue;
        const day = workday(doc, day0 < from ? from : day0, day0 < today ? -1 : 1);
        if (!day || patientDay.has(`${p.id} ${day}`)) continue;
        const past = day < today;
        if (day === today || (past && !Array.isArray(c))) continue;   // a planned visit that has not happened is not invented
        if (!past && toCall.has(`${p.id} ${doc.clinic}`)) continue;
        const start = slot(doc, day, want, 20); if (!start) continue;
        take(doc.id, day, toMin(start), 20); patientDay.add(`${p.id} ${day}`);
        if (past) addVisit(p, doc, day, start, 20, c);
        else book(p, doc, day, start, 20, Array.isArray(c) ? reasonOf(c) : c);
      }
    };
    const dent = MORE.dent; const neuro = MORE.neuro;
    await story('ahmed.samir@patient.example', [[laila, '2026-12-02', '12:00', dent[0]], [omar, '2026-12-08', '18:00', neuro[1]],
      [laila, '2026-12-22', '12:30', 'Root canal treatment — second visit'], [omar, '2027-01-05', '18:30', 'Review with nerve tests']]);
    await story('fatma.hassan@patient.example', [[tamer, '2026-12-05', '17:00', CONSULTS.derm[0] || MORE.dent[2]], [laila, '2026-12-20', '11:30', 'Check-up and cleaning']]);
    await story('nour.elsayed@patient.example', [[omar, '2026-12-06', '19:00', neuro[0]], [omar, '2027-01-10', '19:00', 'Migraine review — diary']]);
    await story('salma.mostafa@patient.example', [[laila, '2026-12-09', '13:00', dent[1]], [laila, '2027-01-12', '13:00', 'Filling upper left']]);

    // ---------------------------------------------------------------- the season, day by day
    const REASONS = { dent: ['Check-up and cleaning', 'Toothache', 'Filling', 'Braces review', 'Root canal treatment'], neuro: ['Headache', 'Dizziness', 'Numbness', 'Seizure review', 'Back and leg pain'],
      ortho: ['Knee pain', 'Back pain', 'Shoulder pain', 'Ankle injury', 'Fracture review'], ophth: ['Blurred vision', 'Eye check', 'Red eye', 'Glasses review', 'Diabetic eye check'],
      ent: ['Sore throat', 'Ear pain', 'Blocked nose', 'Hearing check', 'Sinus review'] };
    const choose = (doc, day) => {
      const list = (pool[doc.clinic] || []).filter((p) => fits(doc.kind, p, day) && !patientDay.has(`${p.id} ${day}`) && !(day >= today && toCall.has(`${p.id} ${doc.clinic}`))
        && (!lastSeen.get(`${p.id} ${doc.id}`) || Math.abs(Date.parse(lastSeen.get(`${p.id} ${doc.id}`)) - Date.parse(day)) > 12 * 86400000));
      return list.length ? r.pick(list) : null;
    };
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const w = weekday(day);
      for (const doc of docs) {
        const sess = doc.rota[w]; if (!sess) continue;
        if (doc.existing && day === today) continue;                                          // today's hand-written queue stays as it is
        if (doc.existing && [1, 2].includes(doc.seedId) && day > today && day <= addDays(today, 3)) continue; // the tests book Mona and Karim here
        const [a, b] = sess.map(toMin);
        const slots = Math.floor((b - a) / 15);
        // Busiest in December; January thins out, further ahead more so.
        let p = doc.p * (day < '2027-01-01' ? 1.35 : 0.95) * (w === 6 ? 0.85 : 1);
        if (day > today) p *= Math.max(0.35, 1 - (Date.parse(day) - Date.parse(today)) / (40 * 86400000));
        const target = Math.round(slots * p);
        const already = (busy.get(`${doc.id} ${day}`) || []).filter(([s, e]) => s < b && e > a).length;
        let need = target - already;
        const starts = [];
        for (let m = a; m + 15 <= b; m += 15) starts.push(m);
        for (let i = starts.length - 1; i > 0; i--) { const j = Math.floor(r.next() * (i + 1)); [starts[i], starts[j]] = [starts[j], starts[i]]; }
        for (const m of starts) {
          if (need <= 0) break;
          const dur = doc.kind === 'dent' && r.chance(0.35) ? 30 : r.chance(0.15) ? 20 : 15;
          if (m + dur > b || !free(doc.id, day, m, dur)) continue;
          const p0 = choose(doc, day); if (!p0) break;
          const start = toHHMM(m);
          take(doc.id, day, m, dur); patientDay.add(`${p0.id} ${day}`); need--;
          const past = day < today || (day === today && m + dur <= toMin(nowHHMM));
          const c = r.pick(consultsFor(doc.kind));
          if (past) {
            if (r.chance(0.035)) { book(p0, doc, day, start, dur, reasonOf(c), 'no_show'); continue; }
            addVisit(p0, doc, day, start, dur, c);
          } else if (day === today && m <= toMin(nowHHMM) + 30 && r.chance(0.6)) {
            book(p0, doc, day, start, dur, reasonOf(c), 'checked_in', { checked_in_at: `${day} ${toHHMM(Math.max(a, m - 10))}` });
          } else {
            const reason = REASONS[doc.kind] && r.chance(0.5) ? r.pick(REASONS[doc.kind]) : reasonOf(c);
            if (day > addDays(today, 1) && r.chance(0.04)) {
              book(p0, doc, day, start, dur, reason, 'cancelled', { cancel_reason: r.pick(['Patient request', 'Travelling', 'Feeling better']), cancelled_by: desk(doc.clinic), cancelled_at: `${today} ${pad(r.int(9, 11))}:${r.pick(['10', '25', '40'])}` });
            } else book(p0, doc, day, start, dur, reason);
          }
        }
      }
    }

    // ---------------------------------------------------------------- write
    await insertMany(t, 'appointment', ['appointment_id', 'patient_id', 'doctor_id', 'clinic_id', 'starts_at', 'duration_min', 'reason', 'status', 'is_walk_in',
      'checked_in_at', 'completed_at', 'cancel_reason', 'cancelled_by', 'cancelled_at', 'created_by'], appts);
    await insertMany(t, 'visit', ['visit_id', 'patient_id', 'clinic_id', 'doctor_id', 'appointment_id', 'visit_date', 'status', 'shareable_summary', 'follow_up_due', 'follow_up_reason', 'created_at', 'updated_at', 'finalised_at'], visits);
    await insertMany(t, 'visit_clinical', ['visit_id', 'complaint', 'examination', 'diagnosis', 'treatment_plan'], clinicals);
    await insertMany(t, 'prescription', ['visit_id', 'drug', 'dose', 'route', 'frequency', 'duration', 'instructions'], rxs);
    await insertMany(t, 'clinic_order', ['visit_id', 'type_code', 'name', 'body_site', 'urgent', 'ordered_on'], orders);
    await insertMany(t, 'visit_vitals', ['visit_id', 'weight_kg', 'bp_systolic', 'bp_diastolic', 'pulse', 'recorded_on'], vitals);
    await insertMany(t, 'visit_charge', ['visit_id', 'clinic_id', 'patient_id', 'visit_date', 'kind', 'amount', 'paid', 'paid_at'], charges);
    await insertMany(t, 'follow_up', ['visit_id', 'patient_id', 'clinic_id', 'doctor_id', 'due_date', 'reason', 'status'], fus);
    for (const [table, col] of [['appointment', 'appointment_id'], ['visit', 'visit_id'], ['patient', 'patient_id'], ['clinic', 'clinic_id'], ['doctor', 'doctor_id']]) {
      await t.run(`SELECT setval(pg_get_serial_sequence('${table}', '${col}'), (SELECT MAX(${col}) FROM ${table}))`);
    }
    await t.run(`INSERT INTO maak_meta (key, value) VALUES (@k, @v) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, { k: MARK, v: JSON.stringify({ at: stamp(now), ...added,
      appointment_ids: [firstAppt, apptId], visit_ids: [firstVisit, visitId], patient_ids: newPatients.length ? [newPatients[0].patient_id, pid] : [] }) });
  });
  return added;
}

module.exports = { topUpSeason, MARK };
