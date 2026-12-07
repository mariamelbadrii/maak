'use strict';
// Reference lists: specialties, order types and consultation templates (English + Arabic).
// Loaded by seed.js; the same on every install.

// code, English, Arabic
const SPECIALTIES = [
  ['general_practice', 'General practice / family medicine', 'ممارسة عامة / طب الأسرة'],
  ['internal_medicine', 'Internal medicine', 'الباطنة'],
  ['paediatrics', 'Paediatrics', 'طب الأطفال'],
  ['dermatology', 'Dermatology', 'الأمراض الجلدية'],
  ['cardiology', 'Cardiology', 'أمراض القلب'],
  ['neurology', 'Neurology', 'المخ والأعصاب'],
  ['orthopaedics', 'Orthopaedics', 'العظام'],
  ['obgyn', 'Obstetrics and gynaecology', 'النساء والتوليد'],
  ['ent', 'Ear, nose and throat (ENT)', 'الأنف والأذن والحنجرة'],
  ['ophthalmology', 'Ophthalmology', 'طب العيون'],
  ['psychiatry', 'Psychiatry', 'الطب النفسي'],
  ['urology', 'Urology', 'المسالك البولية'],
  ['general_surgery', 'General surgery', 'الجراحة العامة'],
  ['dentistry', 'Dentistry', 'طب الأسنان'],
];

// code, English, Arabic, needs a body site, order
const ORDER_TYPES = [
  ['lab', 'Lab test', 'تحاليل', false, 1],
  ['imaging', 'Imaging', 'أشعة', true, 2],
  ['ecg', 'ECG', 'رسم قلب', false, 3],
  ['echo', 'Echocardiogram', 'إيكو', false, 4],
  ['operation', 'Operation', 'عملية', false, 5],
];

// Consultation templates: most fields are pick-lists, because typing is what kills adoption.
// field: [target, label, label_ar, kind, options (EN, one per line), options (AR)]
const TEMPLATES = [
  { specialty: null, name: 'General consultation', name_ar: 'استشارة عامة', fields: [
    ['complaint', 'Main complaint', 'الشكوى الرئيسية', 'pick',
      'Fever\nCough\nSore throat\nHeadache\nAbdominal pain\nBack pain\nFatigue\nChronic disease review',
      'حمى\nكحة\nالتهاب الحلق\nصداع\nألم في البطن\nألم في الظهر\nإرهاق\nمتابعة مرض مزمن'],
    ['complaint', 'Duration', 'المدة', 'pick', 'Since today\n2–3 days\nAbout a week\n2–4 weeks\nMore than a month', 'منذ اليوم\n2–3 أيام\nحوالي أسبوع\n2–4 أسابيع\nأكثر من شهر'],
    ['examination', 'Findings', 'نتائج الفحص', 'multi',
      'Looks well\nFever measured\nThroat inflamed\nChest clear\nWheeze\nAbdomen soft, non-tender\nEpigastric tenderness\nBP measured',
      'حالة عامة جيدة\nحرارة مرتفعة\nالتهاب الحلق\nالصدر سليم\nأزيز\nالبطن لين غير مؤلم\nألم فوق المعدة\nتم قياس الضغط'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick',
      'Upper respiratory tract infection\nAcute tonsillitis\nGastroenteritis\nDyspepsia\nEssential hypertension\nType 2 diabetes mellitus\nMechanical back pain\nTension headache',
      'التهاب الجهاز التنفسي العلوي\nالتهاب اللوزتين الحاد\nالنزلة المعوية\nعسر الهضم\nارتفاع ضغط الدم الأساسي\nالسكري من النوع الثاني\nألم ظهر ميكانيكي\nصداع توتري'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi',
      'Fluids and rest\nSymptomatic treatment\nAntibiotic course\nLifestyle advice\nBlood tests\nReview in 1 week\nReturn if worse',
      'سوائل وراحة\nعلاج للأعراض\nكورس مضاد حيوي\nنصائح لنمط الحياة\nتحاليل دم\nمتابعة بعد أسبوع\nالعودة إذا ساءت الحالة'],
  ] },
  { specialty: 'cardiology', name: 'Cardiology consultation', name_ar: 'استشارة قلب', fields: [
    ['complaint', 'Cardiac symptom', 'العرض القلبي', 'multi',
      'Chest pain on exertion\nChest pain at rest\nPalpitations\nBreathlessness\nAnkle swelling\nFainting / near fainting',
      'ألم في الصدر مع المجهود\nألم في الصدر أثناء الراحة\nخفقان\nضيق تنفس\nتورم الكاحلين\nإغماء أو شبه إغماء'],
    ['examination', 'Cardiovascular examination', 'فحص القلب والأوعية', 'multi',
      'Heart sounds normal\nSystolic murmur\nIrregular pulse\nRaised JVP\nBasal crackles\nAnkle oedema',
      'أصوات القلب طبيعية\nلغط انقباضي\nنبض غير منتظم\nارتفاع ضغط الوريد الوداجي\nخراخر قاعدية\nوذمة الكاحل'],
    ['examination', 'ECG in clinic', 'رسم القلب في العيادة', 'pick',
      'Sinus rhythm, no acute changes\nAtrial fibrillation\nVentricular ectopics\nLeft ventricular hypertrophy\nST changes',
      'نظم جيبي بدون تغيرات حادة\nرجفان أذيني\nضربات بطينية هاجرة\nتضخم البطين الأيسر\nتغيرات في مقطع ST'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick',
      'Essential hypertension\nStable angina\nAtrial fibrillation\nHeart failure\nBenign ectopic beats\nValvular heart disease',
      'ارتفاع ضغط الدم الأساسي\nذبحة صدرية مستقرة\nرجفان أذيني\nفشل القلب\nضربات هاجرة حميدة\nمرض صمامات القلب'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi',
      'Echocardiogram\nHolter monitor\nStress test\nStart beta blocker\nStart statin\nReduce salt and caffeine\nReview in 4 weeks',
      'إيكو على القلب\nهولتر\nاختبار مجهود\nبدء حاصر بيتا\nبدء ستاتين\nتقليل الملح والكافيين\nمتابعة بعد 4 أسابيع'],
  ] },
];

module.exports = { SPECIALTIES, ORDER_TYPES, TEMPLATES };
