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
  // Round three §5.4: each specialty's own form, so the dermatologist is not asked about chest pain.
  { specialty: 'internal_medicine', name: 'Internal medicine consultation', name_ar: 'استشارة باطنة', fields: [
    ['complaint', 'Main complaint', 'الشكوى الرئيسية', 'pick',
      'Diabetes review\nBlood pressure review\nHeartburn\nAbdominal pain\nTiredness\nWeight loss\nJoint pain',
      'متابعة السكر\nمتابعة الضغط\nحموضة\nألم في البطن\nإرهاق\nنقص في الوزن\nألم في المفاصل'],
    ['examination', 'Findings', 'نتائج الفحص', 'multi',
      'BP measured\nPallor\nEpigastric tenderness\nLiver not palpable\nFeet: sensation normal\nAnkle oedema',
      'تم قياس الضغط\nشحوب\nألم أعلى البطن\nالكبد غير محسوس\nالقدمان: الإحساس طبيعي\nتورم الكاحلين'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick',
      'Type 2 diabetes mellitus\nEssential hypertension\nGastro-oesophageal reflux\nIron-deficiency anaemia\nHypothyroidism\nDyslipidaemia',
      'السكري من النوع الثاني\nارتفاع ضغط الدم الأساسي\nارتجاع المريء\nأنيميا نقص الحديد\nقصور الغدة الدرقية\nاضطراب دهون الدم'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi',
      'Continue treatment\nAdjust dose\nDiet advice\nHbA1c in 3 months\nAbdominal ultrasound\nReview in 1 month',
      'استمرار العلاج\nتعديل الجرعة\nنصائح غذائية\nسكر تراكمي بعد 3 أشهر\nسونار على البطن\nمتابعة بعد شهر'],
  ] },
  { specialty: 'paediatrics', name: 'Paediatric consultation', name_ar: 'استشارة أطفال', fields: [
    ['complaint', 'Main complaint', 'الشكوى الرئيسية', 'pick',
      'Fever\nCough\nVomiting\nDiarrhoea\nEar pain\nRash\nWheeze\nGrowth and vaccination check',
      'حرارة\nكحة\nترجيع\nإسهال\nألم في الأذن\nطفح جلدي\nصفير في الصدر\nمتابعة النمو والتطعيمات'],
    ['complaint', 'Feeding and urine', 'الرضاعة والتبول', 'pick', 'Feeding well, wet nappies\nFeeding less, still passing urine\nNot drinking, little urine',
      'يرضع جيدًا والتبول طبيعي\nيرضع أقل ولا يزال يتبول\nلا يشرب والتبول قليل'],
    ['examination', 'Findings', 'نتائج الفحص', 'multi',
      'Alert and playful\nWell hydrated\nThroat red\nEar drum red and bulging\nChest clear\nWheeze\nWeight on centile',
      'منتبه ويلعب\nترطيب جيد\nاحمرار الحلق\nطبلة الأذن حمراء ومنتفخة\nالصدر سليم\nصفير\nالوزن على منحنى النمو'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick',
      'Viral upper respiratory infection\nAcute otitis media\nGastroenteritis\nAsthma exacerbation\nAtopic eczema\nWell child',
      'عدوى فيروسية بالجهاز التنفسي العلوي\nالتهاب الأذن الوسطى الحاد\nنزلة معوية\nنوبة ربو\nإكزيما تأتبية\nطفل سليم'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi',
      'Paracetamol by weight\nOral rehydration\nAntibiotic course\nInhaler with spacer\nVaccines due\nReturn if not drinking',
      'باراسيتامول حسب الوزن\nمحلول معالجة الجفاف\nكورس مضاد حيوي\nبخاخة مع فاصل\nتطعيمات مستحقة\nالعودة إذا توقف عن الشرب'],
  ] },
  { specialty: 'dermatology', name: 'Dermatology consultation', name_ar: 'استشارة جلدية', fields: [
    ['complaint', 'Lesion', 'الآفة', 'pick', 'Rash\nSpots\nItching\nScaly patch\nMole\nWart\nHair loss\nNail change',
      'طفح\nحبوب\nحكة\nبقعة متقشرة\nشامة\nسنطة\nتساقط الشعر\nتغير في الأظافر'],
    ['complaint', 'Duration', 'المدة', 'pick', 'Days\n1–4 weeks\n1–6 months\nMore than 6 months\nComes and goes',
      'أيام\n1–4 أسابيع\n1–6 أشهر\nأكثر من 6 أشهر\nيظهر ويختفي'],
    ['examination', 'Distribution', 'التوزيع', 'multi', 'Face\nScalp\nTrunk\nFlexures\nHands\nFeet\nNails\nGeneralised',
      'الوجه\nفروة الرأس\nالجذع\nثنيات الجلد\nاليدين\nالقدمين\nالأظافر\nمنتشر'],
    ['examination', 'Morphology', 'الشكل', 'multi', 'Papules\nPustules\nComedones\nPlaques with scale\nWheals\nVesicles\nMacules',
      'حطاطات\nبثور\nرؤوس سوداء وبيضاء\nلويحات متقشرة\nانتبارات (أرتيكاريا)\nحويصلات\nبقع مسطحة'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick', 'Acne vulgaris\nAtopic eczema\nSeborrhoeic dermatitis\nTinea\nUrticaria\nViral wart\nPsoriasis',
      'حب الشباب\nإكزيما تأتبية\nالتهاب الجلد الدهني\nفطريات جلدية\nأرتيكاريا\nسنطة فيروسية\nصدفية'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi', 'Topical treatment\nEmollients\nAntihistamine\nCryotherapy\nSkin scraping\nBiopsy\nReview in 8 weeks',
      'علاج موضعي\nمرطبات\nمضاد هيستامين\nكي بالتبريد\nكشط جلدي\nأخذ عينة\nمتابعة بعد 8 أسابيع'],
  ] },
  { specialty: 'obgyn', name: 'Obstetrics and gynaecology consultation', name_ar: 'استشارة نساء وتوليد', fields: [
    ['complaint', 'Reason for visit', 'سبب الزيارة', 'pick',
      'Antenatal visit\nIrregular periods\nPelvic pain\nVaginal discharge\nContraception\nPostnatal check\nTrying to conceive',
      'متابعة حمل\nعدم انتظام الدورة\nألم في الحوض\nإفرازات مهبلية\nوسيلة منع حمل\nمتابعة بعد الولادة\nتأخر الإنجاب'],
    ['examination', 'Findings', 'نتائج الفحص', 'multi',
      'BP normal\nFundal height matches dates\nFetal heart heard\nCephalic presentation\nNo oedema\nUrine: no protein\nAbdomen soft',
      'الضغط طبيعي\nارتفاع الرحم مناسب لعمر الحمل\nنبض الجنين مسموع\nمجيء رأسي\nلا يوجد تورم\nالبول خالٍ من الزلال\nالبطن لين'],
    ['diagnosis', 'Diagnosis', 'التشخيص', 'pick',
      'Normal pregnancy\nPolycystic ovary syndrome\nVulvovaginal candidiasis\nGestational diabetes\nPregnancy-induced hypertension\nNormal postnatal recovery',
      'حمل طبيعي\nتكيس المبايض\nفطريات مهبلية\nسكري الحمل\nارتفاع ضغط الحمل\nتعافٍ طبيعي بعد الولادة'],
    ['treatment_plan', 'Plan', 'الخطة', 'multi',
      'Iron and folic acid\nObstetric ultrasound\nAntenatal profile\nGlucose tolerance test\nNext visit in 4 weeks\nNext visit in 2 weeks',
      'حديد وحمض الفوليك\nسونار حمل\nتحاليل متابعة الحمل\nاختبار تحمل الجلوكوز\nالزيارة القادمة بعد 4 أسابيع\nالزيارة القادمة بعد أسبوعين'],
  ] },
];


// Round three §5: the order catalogue. order_type is the KIND of order (lab, imaging, ECG, echo,
// operation/procedure); the catalogue is what is ordered, tagged with the specialties that order it most.
// The tags decide what is put IN FRONT of a doctor, never what they may order: every item is searchable
// by everyone. [type, name, Arabic, default body site | null, general?, [specialty codes]]
const ORDER_CATALOGUE = [
  // General: every clinic orders these.
  ['lab', 'Complete blood count (CBC)', 'تحليل صورة دم كاملة', null, true, []],
  ['lab', 'Urine analysis', 'تحليل بول كامل', null, true, []],
  ['lab', 'Fasting blood glucose', 'سكر صائم', null, true, []],
  ['lab', 'HbA1c', 'السكر التراكمي', null, true, []],
  ['lab', 'Liver function tests', 'وظائف الكبد', null, true, []],
  ['lab', 'Kidney function (creatinine, urea)', 'وظائف الكلى', null, true, []],
  ['lab', 'Thyroid function (TSH)', 'وظائف الغدة الدرقية', null, true, []],
  ['lab', 'Lipid profile', 'دهون الدم', null, true, []],
  ['imaging', 'Chest X-ray', 'أشعة سينية على الصدر', 'Chest', true, []],
  ['ecg', '12-lead ECG', 'رسم قلب', null, true, ['cardiology']],
  // Cardiology
  ['echo', 'Echocardiogram', 'إيكو على القلب', null, false, ['cardiology']],
  ['ecg', 'Holter monitor (24 hours)', 'هولتر رسم قلب 24 ساعة', null, false, ['cardiology']],
  ['ecg', 'Exercise stress test', 'رسم قلب بالمجهود', null, false, ['cardiology']],
  ['lab', 'Troponin', 'إنزيم القلب (تروبونين)', null, false, ['cardiology', 'internal_medicine']],
  ['lab', 'BNP', 'تحليل BNP لوظيفة القلب', null, false, ['cardiology']],
  ['imaging', 'Coronary CT angiography', 'أشعة مقطعية بالصبغة على شرايين القلب', 'Heart', false, ['cardiology']],
  // Orthopaedics
  ['imaging', 'X-ray of a joint or bone', 'أشعة سينية على مفصل أو عظمة', null, false, ['orthopaedics']],
  ['imaging', 'MRI spine', 'أشعة رنين على العمود الفقري', 'Lumbar spine', false, ['orthopaedics', 'neurology']],
  ['imaging', 'MRI knee', 'أشعة رنين على الركبة', 'Knee', false, ['orthopaedics']],
  ['imaging', 'DEXA bone density scan', 'قياس كثافة العظام', 'Hip and lumbar spine', false, ['orthopaedics', 'internal_medicine']],
  ['lab', 'Uric acid', 'حمض اليوريك', null, false, ['orthopaedics', 'internal_medicine']],
  // Dermatology
  ['lab', 'Skin biopsy (histopathology)', 'عينة جلد (باثولوجي)', null, false, ['dermatology']],
  ['lab', 'Patch test', 'اختبار الرقعة للحساسية', null, false, ['dermatology']],
  ['lab', 'Fungal scraping and culture', 'كشط جلدي ومزرعة فطريات', null, false, ['dermatology']],
  ['lab', 'Wood’s lamp examination', 'فحص بمصباح وود', null, false, ['dermatology']],
  // Paediatrics
  ['imaging', 'Bone age X-ray (growth assessment)', 'أشعة عمر العظام (تقييم النمو)', 'Left hand and wrist', false, ['paediatrics']],
  ['lab', 'Newborn screening', 'تحليل الغدة والتمثيل الغذائي لحديثي الولادة', null, false, ['paediatrics']],
  ['lab', 'Stool analysis', 'تحليل براز', null, false, ['paediatrics', 'internal_medicine']],
  ['lab', 'Serum ferritin', 'مخزون الحديد (فيريتين)', null, false, ['paediatrics', 'obgyn']],
  // Obstetrics and gynaecology
  ['imaging', 'Pelvic ultrasound', 'سونار على الحوض', 'Pelvis', false, ['obgyn']],
  ['imaging', 'Obstetric ultrasound', 'سونار حمل', 'Abdomen', false, ['obgyn']],
  ['lab', 'Antenatal profile', 'تحاليل متابعة الحمل', null, false, ['obgyn']],
  ['lab', 'Pap smear', 'مسحة عنق الرحم', null, false, ['obgyn']],
  ['lab', 'Serum beta-hCG', 'تحليل حمل رقمي في الدم', null, false, ['obgyn']],
  // ENT
  ['lab', 'Audiometry', 'قياس السمع', null, false, ['ent']],
  ['lab', 'Tympanometry', 'قياس ضغط الأذن الوسطى', null, false, ['ent']],
  ['operation', 'Nasal endoscopy', 'منظار أنف', 'Nose', false, ['ent']],
  ['lab', 'Throat swab culture', 'مزرعة حلق', null, false, ['ent', 'paediatrics']],
  // Internal medicine
  ['imaging', 'Abdominal ultrasound', 'سونار على البطن', 'Abdomen', false, ['internal_medicine', 'general_surgery']],
  ['operation', 'Upper GI endoscopy', 'منظار على المعدة', 'Upper GI tract', false, ['internal_medicine']],
  ['lab', 'H. pylori stool antigen', 'جرثومة المعدة (أنتيجين في البراز)', null, false, ['internal_medicine']],
  ['lab', 'ESR and CRP', 'سرعة الترسيب و CRP', null, false, ['internal_medicine']],
  // A few for the other specialties, so no doctor opens an empty list
  ['imaging', 'MRI brain', 'أشعة رنين على المخ', 'Brain', false, ['neurology']],
  ['lab', 'EEG', 'رسم مخ', null, false, ['neurology', 'psychiatry']],
  ['imaging', 'Ultrasound kidneys and bladder', 'سونار على الكلى والمثانة', 'Kidneys and bladder', false, ['urology']],
  ['lab', 'PSA', 'تحليل PSA للبروستاتا', null, false, ['urology']],
  ['lab', 'Urine culture', 'مزرعة بول', null, false, ['urology', 'obgyn']],
  ['lab', 'Visual field test', 'فحص مجال الإبصار', null, false, ['ophthalmology']],
  ['imaging', 'Optical coherence tomography (OCT)', 'أشعة مقطعية ضوئية على العين (OCT)', 'Eyes', false, ['ophthalmology']],
  ['imaging', 'Dental panoramic X-ray', 'أشعة بانوراما على الأسنان', 'Jaws', false, ['dentistry']],
  ['lab', 'Coagulation profile (PT, INR)', 'سيولة الدم', null, false, ['general_surgery', 'cardiology']],
];

module.exports = { SPECIALTIES, ORDER_TYPES, TEMPLATES, ORDER_CATALOGUE };
