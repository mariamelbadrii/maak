'use strict';
// Reference lists for the coded clinical profile (round three §3). Read by everyone signed in, written
// by nobody at runtime: loaded once when the tables are empty (see loadReference below).
//
//  - drug_ref: the Egyptian Drug Authority register as published, CC0, by
//    github.com/free757/egyptian-drug-database (seed/egyptian-drugs.csv, 25,070 rows). No ATC codes,
//    so allergy checks match the drug_class text and the active ingredients.
//  - condition_ref: a hand-built list of the conditions an Egyptian outpatient clinic actually sees,
//    with ICD-10 codes. Deliberately not the whole of ICD-10: a short good list beats 70,000 entries.
//  - allergen_ref: drug classes first (that is where the safety value is), then single drugs, foods
//    and environmental allergens.

const fs = require('fs');
const path = require('path');

// [ICD-10, English, Arabic]
const CONDITIONS = [
  // Cardiovascular
  ['I10', 'Essential hypertension', 'ارتفاع ضغط الدم الأساسي'],
  ['I11.9', 'Hypertensive heart disease', 'مرض القلب الناتج عن ارتفاع الضغط'],
  ['I20.9', 'Angina pectoris', 'ذبحة صدرية'],
  ['I20.8', 'Stable angina', 'ذبحة صدرية مستقرة'],
  ['I21.9', 'Myocardial infarction (past)', 'احتشاء عضلة القلب (سابق)'],
  ['I25.10', 'Ischaemic heart disease', 'مرض القلب الإقفاري'],
  ['I48.91', 'Atrial fibrillation', 'رجفان أذيني'],
  ['I49.3', 'Ventricular ectopic beats', 'ضربات بطينية هاجرة'],
  ['I49.9', 'Cardiac arrhythmia', 'اضطراب نظم القلب'],
  ['I50.9', 'Heart failure', 'قصور القلب'],
  ['I05.9', 'Rheumatic mitral valve disease', 'مرض الصمام الميترالي الروماتيزمي'],
  ['I09.9', 'Rheumatic heart disease', 'مرض القلب الروماتيزمي'],
  ['I35.0', 'Aortic stenosis', 'تضيق الصمام الأورطي'],
  ['I34.0', 'Mitral regurgitation', 'ارتجاع الصمام الميترالي'],
  ['I42.9', 'Cardiomyopathy', 'اعتلال عضلة القلب'],
  ['I63.9', 'Stroke (cerebral infarction)', 'سكتة دماغية (احتشاء دماغي)'],
  ['G45.9', 'Transient ischaemic attack', 'نوبة إقفارية عابرة'],
  ['I73.9', 'Peripheral vascular disease', 'مرض الأوعية الطرفية'],
  ['I80.2', 'Deep vein thrombosis', 'جلطة الأوردة العميقة'],
  ['I26.9', 'Pulmonary embolism (past)', 'انصمام رئوي (سابق)'],
  ['I83.9', 'Varicose veins of the legs', 'دوالي الساقين'],
  ['I95.9', 'Hypotension', 'انخفاض ضغط الدم'],
  ['E78.5', 'Dyslipidaemia', 'اضطراب دهون الدم'],
  ['E78.0', 'Raised cholesterol', 'ارتفاع الكوليسترول'],
  ['E78.1', 'Raised triglycerides', 'ارتفاع الدهون الثلاثية'],
  // Endocrine and metabolic
  ['E11', 'Type 2 diabetes mellitus', 'السكري من النوع الثاني'],
  ['E10', 'Type 1 diabetes mellitus', 'السكري من النوع الأول'],
  ['R73.03', 'Prediabetes', 'مقدمات السكري'],
  ['O24.4', 'Gestational diabetes', 'سكري الحمل'],
  ['E11.4', 'Diabetic neuropathy', 'اعتلال الأعصاب السكري'],
  ['E11.3', 'Diabetic retinopathy', 'اعتلال الشبكية السكري'],
  ['E11.2', 'Diabetic kidney disease', 'اعتلال الكلى السكري'],
  ['E03.9', 'Hypothyroidism', 'قصور الغدة الدرقية'],
  ['E05.9', 'Hyperthyroidism', 'فرط نشاط الغدة الدرقية'],
  ['E04.9', 'Goitre', 'تضخم الغدة الدرقية'],
  ['E06.3', "Hashimoto's thyroiditis", 'التهاب الغدة الدرقية هاشيموتو'],
  ['E66.9', 'Obesity', 'السمنة'],
  ['E55.9', 'Vitamin D deficiency', 'نقص فيتامين د'],
  ['E53.8', 'Vitamin B12 deficiency', 'نقص فيتامين ب12'],
  ['E79.0', 'Raised uric acid', 'ارتفاع حمض اليوريك'],
  ['M10.9', 'Gout', 'النقرس'],
  ['E28.2', 'Polycystic ovary syndrome', 'تكيس المبايض'],
  ['E27.4', 'Adrenal insufficiency', 'قصور الغدة الكظرية'],
  ['E21.0', 'Hyperparathyroidism', 'فرط نشاط الغدة الجار درقية'],
  ['D55.0', 'G6PD deficiency (favism)', 'نقص إنزيم G6PD (أنيميا الفول)'],
  // Blood
  ['D64.9', 'Anaemia', 'فقر الدم (أنيميا)'],
  ['D50.9', 'Iron-deficiency anaemia', 'أنيميا نقص الحديد'],
  ['D56.1', 'Beta thalassaemia', 'أنيميا البحر المتوسط (ثلاسيميا بيتا)'],
  ['D56.3', 'Thalassaemia trait', 'حامل ثلاسيميا'],
  ['D57.1', 'Sickle cell disease', 'أنيميا الخلايا المنجلية'],
  ['D69.6', 'Thrombocytopenia', 'نقص الصفائح الدموية'],
  ['D68.9', 'Bleeding disorder', 'اضطراب تجلط الدم'],
  ['D66', 'Haemophilia A', 'الهيموفيليا أ'],
  // Respiratory
  ['J45', 'Asthma', 'الربو الشعبي'],
  ['J44.9', 'Chronic obstructive pulmonary disease (COPD)', 'السدة الرئوية المزمنة'],
  ['J41.0', 'Chronic bronchitis', 'التهاب الشعب الهوائية المزمن'],
  ['J47', 'Bronchiectasis', 'توسع الشعب الهوائية'],
  ['J30.4', 'Allergic rhinitis', 'حساسية الأنف'],
  ['J32.9', 'Chronic sinusitis', 'التهاب الجيوب الأنفية المزمن'],
  ['J34.2', 'Deviated nasal septum', 'انحراف الحاجز الأنفي'],
  ['J35.0', 'Recurrent tonsillitis', 'التهاب اللوزتين المتكرر'],
  ['J35.2', 'Adenoid hypertrophy', 'تضخم اللحمية'],
  ['G47.33', 'Obstructive sleep apnoea', 'انقطاع النفس الانسدادي أثناء النوم'],
  ['A15.9', 'Pulmonary tuberculosis (treated)', 'الدرن الرئوي (تم علاجه)'],
  ['J84.9', 'Interstitial lung disease', 'مرض الرئة الخلالي'],
  ['J06.9', 'Recurrent upper respiratory infections', 'التهابات الجهاز التنفسي العلوي المتكررة'],
  ['U07.1', 'COVID-19 (past)', 'كوفيد-19 (سابق)'],
  // Digestive and liver
  ['K21.9', 'Gastro-oesophageal reflux disease (GERD)', 'ارتجاع المريء'],
  ['K30', 'Dyspepsia', 'عسر الهضم'],
  ['K29.7', 'Gastritis', 'التهاب المعدة'],
  ['K27.9', 'Peptic ulcer', 'قرحة المعدة أو الاثني عشر'],
  ['B98.0', 'Helicobacter pylori infection', 'جرثومة المعدة'],
  ['K58.9', 'Irritable bowel syndrome', 'القولون العصبي'],
  ['K59.0', 'Chronic constipation', 'الإمساك المزمن'],
  ['K64.9', 'Haemorrhoids', 'البواسير'],
  ['K60.2', 'Anal fissure', 'شرخ شرجي'],
  ['K50.9', "Crohn's disease", 'مرض كرون'],
  ['K51.9', 'Ulcerative colitis', 'التهاب القولون التقرحي'],
  ['K90.0', 'Coeliac disease', 'حساسية القمح (السيلياك)'],
  ['K80.2', 'Gallstones', 'حصوات المرارة'],
  ['K76.0', 'Fatty liver', 'الكبد الدهني'],
  ['B18.2', 'Chronic hepatitis C', 'التهاب الكبد الفيروسي سي المزمن'],
  ['Z86.19', 'Hepatitis C (treated, cured)', 'فيروس سي (تم علاجه)'],
  ['B18.1', 'Chronic hepatitis B', 'التهاب الكبد الفيروسي بي المزمن'],
  ['K74.6', 'Liver cirrhosis', 'تليف الكبد'],
  ['B65.1', 'Schistosomiasis (past)', 'البلهارسيا (سابقًا)'],
  ['K40.9', 'Inguinal hernia', 'فتق إربي'],
  ['K42.9', 'Umbilical hernia', 'فتق سري'],
  ['K86.1', 'Chronic pancreatitis', 'التهاب البنكرياس المزمن'],
  ['K57.3', 'Diverticular disease', 'الرتوج القولونية'],
  ['R19.7', 'Chronic diarrhoea', 'إسهال مزمن'],
  // Kidney and urinary
  ['N18.9', 'Chronic kidney disease', 'مرض الكلى المزمن'],
  ['N18.6', 'Kidney failure on dialysis', 'فشل كلوي على الغسيل'],
  ['N20.0', 'Kidney stones', 'حصوات الكلى'],
  ['N39.0', 'Recurrent urinary tract infection', 'التهاب المسالك البولية المتكرر'],
  ['N40', 'Benign prostatic hyperplasia', 'تضخم البروستاتا الحميد'],
  ['N39.4', 'Urinary incontinence', 'سلس البول'],
  ['N31.9', 'Overactive bladder', 'فرط نشاط المثانة'],
  ['N04.9', 'Nephrotic syndrome', 'المتلازمة الكلوية'],
  ['Q61.3', 'Polycystic kidney disease', 'تكيس الكلى'],
  ['N13.3', 'Hydronephrosis', 'استسقاء الكلى'],
  // Musculoskeletal
  ['M54.5', 'Low back pain', 'آلام أسفل الظهر'],
  ['M54.2', 'Neck pain', 'آلام الرقبة'],
  ['M51.2', 'Lumbar disc prolapse', 'انزلاق غضروفي قطني'],
  ['M50.2', 'Cervical disc prolapse', 'انزلاق غضروفي عنقي'],
  ['M47.8', 'Spondylosis', 'خشونة الفقرات'],
  ['M17.9', 'Knee osteoarthritis', 'خشونة الركبة'],
  ['M16.9', 'Hip osteoarthritis', 'خشونة مفصل الفخذ'],
  ['M19.9', 'Osteoarthritis', 'خشونة المفاصل'],
  ['M06.9', 'Rheumatoid arthritis', 'الروماتويد'],
  ['M32.9', 'Systemic lupus erythematosus', 'الذئبة الحمراء'],
  ['M45', 'Ankylosing spondylitis', 'التهاب الفقار اللاصق'],
  ['M81.0', 'Osteoporosis', 'هشاشة العظام'],
  ['M79.7', 'Fibromyalgia', 'الألم العضلي الليفي'],
  ['M75.0', 'Frozen shoulder', 'الكتف المتجمد'],
  ['M77.1', 'Tennis elbow', 'التهاب أوتار الكوع'],
  ['G56.0', 'Carpal tunnel syndrome', 'متلازمة النفق الرسغي'],
  ['M72.2', 'Plantar fasciitis', 'التهاب اللفافة الأخمصية'],
  ['M35.2', "Behçet's disease", 'مرض بهجت'],
  ['M04.1', 'Familial Mediterranean fever', 'حمى البحر المتوسط العائلية'],
  ['I00', 'Rheumatic fever (past)', 'الحمى الروماتيزمية (سابقًا)'],
  // Nervous system
  ['G43.9', 'Migraine', 'الصداع النصفي'],
  ['G44.2', 'Tension headache', 'صداع التوتر'],
  ['G40.9', 'Epilepsy', 'الصرع'],
  ['G20', "Parkinson's disease", 'الشلل الرعاش'],
  ['G30.9', "Alzheimer's disease", 'مرض الزهايمر'],
  ['F03', 'Dementia', 'الخرف'],
  ['G35', 'Multiple sclerosis', 'التصلب المتعدد'],
  ['G51.0', "Bell's palsy (past)", 'شلل العصب الوجهي (سابقًا)'],
  ['G62.9', 'Peripheral neuropathy', 'التهاب الأعصاب الطرفية'],
  ['H81.1', 'Benign positional vertigo', 'الدوار الوضعي الحميد'],
  ['G80.9', 'Cerebral palsy', 'الشلل الدماغي'],
  ['G25.8', 'Restless legs syndrome', 'متلازمة تململ الساقين'],
  ['G70.0', 'Myasthenia gravis', 'الوهن العضلي الوبيل'],
  // Mental health
  ['F32.9', 'Depression', 'الاكتئاب'],
  ['F41.1', 'Generalised anxiety disorder', 'اضطراب القلق العام'],
  ['F41.0', 'Panic disorder', 'اضطراب الهلع'],
  ['F42', 'Obsessive-compulsive disorder', 'الوسواس القهري'],
  ['F31.9', 'Bipolar disorder', 'الاضطراب ثنائي القطب'],
  ['F20.9', 'Schizophrenia', 'الفصام'],
  ['F43.1', 'Post-traumatic stress disorder', 'اضطراب ما بعد الصدمة'],
  ['F51.0', 'Insomnia', 'الأرق'],
  ['F90.0', 'Attention deficit hyperactivity disorder (ADHD)', 'فرط الحركة وتشتت الانتباه'],
  ['F84.0', 'Autism spectrum disorder', 'اضطراب طيف التوحد'],
  ['F17.2', 'Tobacco dependence (smoker)', 'الاعتماد على التبغ (مدخن)'],
  ['F11.2', 'Opioid dependence', 'الاعتماد على المواد الأفيونية'],
  // Skin
  ['L20.9', 'Atopic eczema', 'الإكزيما التأتبية'],
  ['L30.9', 'Eczema (dermatitis)', 'الإكزيما'],
  ['L23.9', 'Allergic contact dermatitis', 'التهاب الجلد التماسي التحسسي'],
  ['L40.9', 'Psoriasis', 'الصدفية'],
  ['L70.0', 'Acne vulgaris', 'حب الشباب'],
  ['L71.9', 'Rosacea', 'الوردية'],
  ['L50.9', 'Chronic urticaria', 'الأرتيكاريا المزمنة'],
  ['L80', 'Vitiligo', 'البهاق'],
  ['L63.9', 'Alopecia areata', 'الثعلبة'],
  ['L21.9', 'Seborrhoeic dermatitis', 'التهاب الجلد الدهني'],
  ['B35.1', 'Fungal nail infection', 'فطريات الأظافر'],
  ['B35.3', 'Athlete’s foot', 'فطريات القدم'],
  ['L81.1', 'Melasma', 'الكلف'],
  ['B07', 'Viral warts', 'الثآليل (السنط)'],
  ['L73.2', 'Hidradenitis suppurativa', 'التهاب الغدد العرقية القيحي'],
  ['B86', 'Scabies', 'الجرب'],
  // Eye and ear
  ['H40.9', 'Glaucoma', 'الجلوكوما (المياه الزرقاء)'],
  ['H26.9', 'Cataract', 'المياه البيضاء'],
  ['H52.1', 'Short sight (myopia)', 'قصر النظر'],
  ['H10.1', 'Allergic conjunctivitis', 'حساسية العين'],
  ['H04.1', 'Dry eye', 'جفاف العين'],
  ['H18.6', 'Keratoconus', 'القرنية المخروطية'],
  ['H66.9', 'Recurrent otitis media', 'التهاب الأذن الوسطى المتكرر'],
  ['H90.5', 'Hearing loss', 'ضعف السمع'],
  ['H93.1', 'Tinnitus', 'طنين الأذن'],
  ['H81.0', "Ménière's disease", 'مرض منيير'],
  // Women's health and pregnancy
  ['Z33.1', 'Pregnancy', 'حمل'],
  ['O13', 'Pregnancy-induced hypertension', 'ارتفاع ضغط الحمل'],
  ['O14.9', 'Pre-eclampsia (past)', 'تسمم الحمل (سابقًا)'],
  ['N80.9', 'Endometriosis', 'بطانة الرحم المهاجرة'],
  ['D25.9', 'Uterine fibroids', 'الأورام الليفية بالرحم'],
  ['N92.0', 'Heavy menstrual bleeding', 'غزارة الدورة الشهرية'],
  ['N94.6', 'Painful periods', 'آلام الدورة الشهرية'],
  ['N95.1', 'Menopausal symptoms', 'أعراض انقطاع الطمث'],
  ['N97.9', 'Female infertility', 'تأخر الإنجاب لدى المرأة'],
  ['N46', 'Male infertility', 'تأخر الإنجاب لدى الرجل'],
  ['N76.0', 'Recurrent vaginal infection', 'التهابات مهبلية متكررة'],
  ['O03.9', 'Recurrent miscarriage', 'الإجهاض المتكرر'],
  ['Z30.0', 'Contraception', 'وسيلة لمنع الحمل'],
  ['N60.1', 'Fibrocystic breast disease', 'التكيسات الليفية بالثدي'],
  // Children
  ['P59.9', 'Neonatal jaundice (past)', 'صفراء حديثي الولادة (سابقًا)'],
  ['P78.8', 'Infant reflux', 'ارتجاع الرضع'],
  ['R62.8', 'Poor growth', 'ضعف النمو'],
  ['R56.0', 'Febrile convulsions (past)', 'تشنجات حرارية (سابقًا)'],
  ['F98.0', 'Bedwetting', 'التبول اللاإرادي'],
  ['Q21.0', 'Ventricular septal defect', 'ثقب بالحاجز البطيني'],
  ['Q90.9', 'Down syndrome', 'متلازمة داون'],
  ['E84.9', 'Cystic fibrosis', 'التليف الكيسي'],
  ['E70.0', 'Phenylketonuria', 'الفينيل كيتونيوريا'],
  ['Q65.9', 'Hip dysplasia', 'خلع الورك الولادي'],
  ['Q53.9', 'Undescended testis', 'الخصية المعلقة'],
  ['L22', 'Nappy rash (recurrent)', 'التهاب الحفاض المتكرر'],
  // Infections and other
  ['B20', 'HIV infection', 'فيروس نقص المناعة'],
  ['A01.0', 'Typhoid fever (past)', 'التيفويد (سابقًا)'],
  ['A23.9', 'Brucellosis (past)', 'الحمى المالطية (سابقًا)'],
  ['B67.9', 'Hydatid disease', 'الأكياس المائية'],
  ['C50.9', 'Breast cancer', 'سرطان الثدي'],
  ['C18.9', 'Colon cancer', 'سرطان القولون'],
  ['C22.0', 'Liver cancer (hepatocellular)', 'سرطان الكبد'],
  ['C67.9', 'Bladder cancer', 'سرطان المثانة'],
  ['C61', 'Prostate cancer', 'سرطان البروستاتا'],
  ['C34.9', 'Lung cancer', 'سرطان الرئة'],
  ['C85.9', 'Lymphoma', 'سرطان الغدد الليمفاوية'],
  ['C95.9', 'Leukaemia', 'سرطان الدم'],
  ['Z85.9', 'Cancer (in remission)', 'ورم سرطاني (في مرحلة الهدوء)'],
  ['Z94.0', 'Kidney transplant', 'زراعة كلى'],
  ['Z94.4', 'Liver transplant', 'زراعة كبد'],
  ['Z95.0', 'Cardiac pacemaker', 'منظم ضربات القلب'],
  ['Z95.1', 'Coronary bypass (CABG)', 'عملية قلب مفتوح (تحويل مسار الشرايين)'],
  ['Z95.5', 'Coronary stent', 'دعامة بالشريان التاجي'],
  ['Z95.2', 'Prosthetic heart valve', 'صمام قلب صناعي'],
  ['Z79.0', 'On long-term anticoagulants', 'يتناول مضادات التجلط بشكل دائم'],
  ['Z99.2', 'Dialysis dependence', 'يعتمد على الغسيل الكلوي'],
  ['Z89.9', 'Limb amputation', 'بتر طرف'],
  ['Z90.4', 'Gallbladder removed', 'استئصال المرارة'],
  ['Z90.7', 'Hysterectomy', 'استئصال الرحم'],
  ['Z90.8', 'Spleen removed', 'استئصال الطحال'],
  ['Z86.7', 'Past stroke without residual effects', 'سكتة دماغية سابقة بدون أثر'],
];

// kind, English, Arabic, drug-class text terms, ingredient terms. Terms are '|'-separated and matched in
// lower case; a term that starts with ^ must begin an ingredient (so ^cef finds cefalexin but not a word
// that merely contains it). Sulfonamides are named one by one: a prefix would catch sulfate salts. Both lists matter: the register files benzathine penicillin under plain
// "ANTIBIOTIC" and diclofenac gel under "ANALGESIC", so a class text match alone would miss them.
const ALLERGENS = [
  ['drug_class', 'Penicillins', 'البنسلينات', 'penicil|pencil', 'cillin'],
  ['drug_class', 'Cephalosporins', 'السيفالوسبورينات', 'cephalosp', '^cef|^ceph'],
  ['drug_class', 'Carbapenems', 'الكاربابينيمات', 'carbapenem', 'penem'],
  ['drug_class', 'Sulfonamide antibiotics (sulfa)', 'مضادات السلفا الحيوية', '', 
    'sulfamethoxazole|sulphamethoxazole|sulfasalazine|sulphasalazine|sulfadiazine|sulphadiazine|sulfacetamide|sulphacetamide|sulfathiazole|sulphathiazole|sulfadimidine|sulphadimidine|sulfadoxine|sulphadoxine|sulfaguanidine|sulphaguanidine|sulfapyridine|sulphapyridine|sulfafurazole|sulphafurazole'],
  ['drug_class', 'NSAIDs (anti-inflammatory painkillers)', 'مضادات الالتهاب غير الستيرويدية', 'nsaid',
    'ibuprofen|diclofenac|ketoprofen|naproxen|meloxicam|piroxicam|tenoxicam|lornoxicam|celecoxib|etoricoxib|indometacin|indomethacin|ketorolac|mefenamic|acetylsalicylic|aspirin|nimesulide|aceclofenac|flurbiprofen|dexketoprofen'],
  ['drug_class', 'Salicylates (aspirin)', 'الساليسيلات (الأسبرين)', 'salicylate', 'acetylsalicylic|aspirin'],
  ['drug_class', 'Macrolides', 'الماكروليدات', 'macrolide', 'azithromycin|clarithromycin|erythromycin|roxithromycin|spiramycin'],
  ['drug_class', 'Quinolones', 'الكينولونات', 'quinolone', 'floxacin|nalidixic'],
  ['drug_class', 'Tetracyclines', 'التتراسيكلينات', 'tetracycl', 'cycline'],
  ['drug_class', 'Aminoglycosides', 'الأمينوجليكوزيدات', 'aminoglycos', 'gentamicin|amikacin|tobramycin|streptomycin|neomycin'],
  ['drug_class', 'Opioids', 'المسكنات الأفيونية', 'opioid|narcotic', 'codeine|tramadol|morphine|pethidine|nalbuphine|fentanyl|oxycodone|tapentadol'],
  ['drug_class', 'Iodinated contrast media', 'صبغات الأشعة المحتوية على اليود', 'contrast', 'iohexol|iopromide|iodixanol|iopamidol|ioversol|diatrizoate'],
  ['drug_class', 'Local anaesthetics (amide)', 'المخدر الموضعي', 'local anaesth|local anesth', 'lidocaine|lignocaine|bupivacaine|mepivacaine|articaine|prilocaine'],
  ['drug_class', 'ACE inhibitors', 'مثبطات الإنزيم المحول للأنجيوتنسين', 'ace inhibitor',
    'captopril|enalapril|lisinopril|ramipril|perindopril|fosinopril|quinapril|benazepril|cilazapril'],
  ['drug_class', 'Nitroimidazoles (metronidazole)', 'النيتروإيميدازول (الفلاجيل)', 'nitroimidazole', 'metronidazole|tinidazole|secnidazole|ornidazole'],
  ['drug_class', 'Anticonvulsants (aromatic)', 'مضادات الصرع العطرية', '', 'carbamazepine|oxcarbazepine|phenytoin|lamotrigine|phenobarbital'],
  ['drug', 'Amoxicillin', 'أموكسيسيلين', '', 'amoxicillin'],
  ['drug', 'Ceftriaxone', 'سيفترياكسون', '', 'ceftriaxone'],
  ['drug', 'Ciprofloxacin', 'سيبروفلوكساسين', '', 'ciprofloxacin'],
  ['drug', 'Co-trimoxazole', 'كوتريموكسازول', '', 'trimethoprim|sulphamethoxazole|sulfamethoxazole'],
  ['drug', 'Clindamycin', 'كليندامايسين', '', 'clindamycin'],
  ['drug', 'Vancomycin', 'فانكومايسين', '', 'vancomycin'],
  ['drug', 'Nitrofurantoin', 'نيتروفورانتوين', '', 'nitrofurantoin'],
  ['drug', 'Paracetamol', 'باراسيتامول', '', 'paracetamol|acetaminophen'],
  ['drug', 'Metamizole (Novalgin)', 'ميتاميزول (نوفالجين)', '', 'metamizole|dipyrone|novaminsulfon'],
  ['drug', 'Ibuprofen', 'إيبوبروفين', '', 'ibuprofen'],
  ['drug', 'Diclofenac', 'ديكلوفيناك', '', 'diclofenac'],
  ['drug', 'Codeine', 'كودايين', '', 'codeine'],
  ['drug', 'Tramadol', 'ترامادول', '', 'tramadol'],
  ['drug', 'Morphine', 'مورفين', '', 'morphine'],
  ['drug', 'Heparin', 'هيبارين', '', 'heparin|enoxaparin'],
  ['drug', 'Allopurinol', 'ألوبيورينول', '', 'allopurinol'],
  ['drug', 'Clopidogrel', 'كلوبيدوجريل', '', 'clopidogrel'],
  ['drug', 'Metoclopramide', 'ميتوكلوبراميد', '', 'metoclopramide'],
  ['drug', 'Hyoscine', 'هيوسين', '', 'hyoscine'],
  ['drug', 'Insulin', 'الأنسولين', '', 'insulin'],
  ['drug', 'Chlorhexidine', 'الكلورهيكسيدين', '', 'chlorhexidine'],
  ['drug', 'Povidone-iodine', 'البوفيدون اليودي', '', 'povidone|iodine'],
  ['drug', 'Chloroquine / hydroxychloroquine', 'كلوروكين / هيدروكسي كلوروكين', '', 'chloroquine'],
  ['food', 'Peanuts', 'الفول السوداني', '', ''],
  ['food', 'Tree nuts', 'المكسرات', '', ''],
  ['food', "Cow's milk", 'لبن البقر', '', ''],
  ['food', 'Egg', 'البيض', '', ''],
  ['food', 'Fish', 'السمك', '', ''],
  ['food', 'Shellfish (shrimp, crab)', 'القشريات (الجمبري والكابوريا)', '', ''],
  ['food', 'Wheat (gluten)', 'القمح (الجلوتين)', '', ''],
  ['food', 'Sesame (tahini)', 'السمسم (الطحينة)', '', ''],
  ['food', 'Soy', 'الصويا', '', ''],
  ['food', 'Fava beans (G6PD deficiency)', 'الفول (نقص إنزيم G6PD)', '', ''],
  ['food', 'Strawberries', 'الفراولة', '', ''],
  ['food', 'Mango', 'المانجو', '', ''],
  ['environment', 'House dust mite', 'عثة الغبار المنزلي', '', ''],
  ['environment', 'Grass pollen', 'حبوب لقاح الحشائش', '', ''],
  ['environment', 'Olive tree pollen', 'حبوب لقاح شجر الزيتون', '', ''],
  ['environment', 'Cats', 'القطط', '', ''],
  ['environment', 'Dogs', 'الكلاب', '', ''],
  ['environment', 'Mould', 'العفن', '', ''],
  ['environment', 'Cockroach', 'الصراصير', '', ''],
  ['environment', 'Bee sting', 'لدغة النحل', '', ''],
  ['environment', 'Wasp sting', 'لدغة الدبور', '', ''],
  ['other', 'Latex', 'اللاتكس', '', ''],
  ['other', 'Nickel', 'النيكل', '', ''],
  ['other', 'Adhesive plaster', 'اللاصق الطبي', '', ''],
  ['other', 'Hair dye (PPD)', 'صبغة الشعر', '', ''],
  ['other', 'Fragrance', 'العطور', '', ''],
];

// One active ingredient per entry, lower case, with a parenthesised synonym kept as a second entry:
// "CHLORPHENIRAMINE+PARACETAMOL(ACETAMINOPHEN)" -> chlorpheniramine, paracetamol, acetaminophen.
function ingredientList(s) {
  const out = [];
  for (const part of String(s || '').toLowerCase().split('+')) {
    const syn = [...part.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]);
    const base = part.replace(/\([^)]*\)/g, ' ');
    for (const x of [base, ...syn]) { const v = x.replace(/\s+/g, ' ').trim(); if (v && !out.includes(v)) out.push(v); }
  }
  return out;
}
const key = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

// A small CSV reader: quoted fields, doubled quotes, commas inside quotes.
function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = ''; if (row.length > 1 || row[0]) rows.push(row); row = [];
    } else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}

function drugRows() {
  const [head, ...rows] = parseCsv(fs.readFileSync(path.join(__dirname, 'seed', 'egyptian-drugs.csv'), 'utf8'));
  const ix = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  return rows.map((r) => {
    const trade = (r[ix.commercial_name_en] || '').trim();
    const ingr = (r[ix.scientific_name] || '').trim() || null;
    const list = ingredientList(ingr);
    return {
      trade_name: trade,
      trade_name_ar: (r[ix.commercial_name_ar] || '').trim() || null,
      ingredients: ingr,
      drug_class: (r[ix.drug_class] || '').trim() || null,
      route: (r[ix.route] || '').trim() || null,
      search_key: key(`${trade} ${ingr || ''}`),
      // '|a|b|' so a whole ingredient can be found with LIKE, and the type-ahead can match any ingredient's start.
      ingredient_key: list.length ? `|${list.join('|')}|` : null,
    };
  }).filter((d) => d.trade_name);
}

// Multi-row INSERT in chunks: one statement per 500 rows instead of 25,000 round trips.
async function insertMany(t, table, cols, rows, chunk = 500) {
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const values = []; const params = [];
    part.forEach((r, j) => {
      values.push(`(${cols.map((c, k) => `$${j * cols.length + k + 1}`).join(', ')})`);
      for (const c of cols) params.push(r[c] === undefined ? null : r[c]);
    });
    await t.run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES ${values.join(', ')}`, params);
  }
}

// Load each reference table that is empty. Safe to call on every start: a table that already has rows
// is left alone, so nothing anyone entered (or a list someone edited by hand) is replaced.
async function loadReference(db) {
  const empty = async (t, table) => (await t.get(`SELECT COUNT(*)::int AS n FROM ${table}`)).n === 0;
  const loaded = [];
  await db.tx(async (t) => {
    await t.run('SELECT pg_advisory_xact_lock(724656)');
    if (await empty(t, 'condition_ref')) {
      await insertMany(t, 'condition_ref', ['icd10', 'label', 'label_ar', 'search_key'],
        CONDITIONS.map(([icd10, label, label_ar]) => ({ icd10, label, label_ar, search_key: key(`${label} ${icd10}`) })));
      loaded.push(`${CONDITIONS.length} conditions`);
    }
    if (await empty(t, 'allergen_ref')) {
      await insertMany(t, 'allergen_ref', ['kind', 'label', 'label_ar', 'drug_class', 'ingredient_terms', 'search_key'],
        ALLERGENS.map(([kind, label, label_ar, cls, ingr]) => ({ kind, label, label_ar, drug_class: cls || null, ingredient_terms: ingr || null, search_key: key(label) })));
      loaded.push(`${ALLERGENS.length} allergens`);
    }
    if (await empty(t, 'drug_ref')) {
      const rows = drugRows();
      await insertMany(t, 'drug_ref', ['trade_name', 'trade_name_ar', 'ingredients', 'drug_class', 'route', 'search_key', 'ingredient_key'], rows);
      loaded.push(`${rows.length} drugs`);
    }
    const n = await loadCatalogue(t);
    if (n) loaded.push(`${n} catalogue items`);
    const m = await loadTemplates(t);
    if (m) loaded.push(`${m} specialty templates`);
  });
  return loaded;
}

// Round three §5. Both need the specialty and order_type lists, so on an empty database they wait for
// the seed (which calls them itself, inside its transaction, after filling those lists).
async function loadCatalogue(t) {
  const { ORDER_CATALOGUE } = require('./seed-reference');
  if ((await t.get('SELECT COUNT(*)::int AS n FROM order_catalogue')).n) return 0;
  const spec = Object.fromEntries((await t.all('SELECT code, specialty_id FROM specialty')).map((r) => [r.code, r.specialty_id]));
  const types = Object.fromEntries((await t.all('SELECT code, needs_site FROM order_type')).map((r) => [r.code, r.needs_site]));
  if (!Object.keys(spec).length || !Object.keys(types).length) return 0;
  const items = ORDER_CATALOGUE.filter(([type]) => type in types);
  await insertMany(t, 'order_catalogue', ['catalogue_id', 'type_code', 'name', 'name_ar', 'needs_site', 'default_site', 'is_general', 'search_key'],
    items.map(([type_code, name, name_ar, site, general], i) => ({ catalogue_id: i + 1, type_code, name, name_ar, needs_site: !!types[type_code], default_site: site,
      is_general: general, search_key: key(`${name} ${site || ''}`) })));
  await t.run("SELECT setval(pg_get_serial_sequence('order_catalogue', 'catalogue_id'), (SELECT MAX(catalogue_id) FROM order_catalogue))");
  const links = [];
  items.forEach(([, , , , , codes], i) => { for (const c of codes) if (spec[c]) links.push({ catalogue_id: i + 1, specialty_id: spec[c] }); });
  await insertMany(t, 'catalogue_specialty', ['catalogue_id', 'specialty_id'], links);
  return items.length;
}

// A template for each specialty that has none yet. Never replaces one that exists.
async function loadTemplates(t) {
  const { TEMPLATES } = require('./seed-reference');
  let added = 0;
  for (const tpl of TEMPLATES.filter((x) => x.specialty)) {
    const sp = await t.get('SELECT specialty_id FROM specialty WHERE code = @c', { c: tpl.specialty });
    if (!sp || await t.get('SELECT 1 FROM consult_template WHERE specialty_id = @s', { s: sp.specialty_id })) continue;
    const tid = (await t.get('INSERT INTO consult_template (specialty_id, name, name_ar) VALUES (@s, @n, @a) RETURNING template_id',
      { s: sp.specialty_id, n: tpl.name, a: tpl.name_ar })).template_id;
    let sort = 0;
    for (const [target, label, ar, kind, options, optionsAr] of tpl.fields) {
      await t.run(`INSERT INTO template_field (template_id, target, label, label_ar, kind, options, options_ar, sort)
                   VALUES (@tid, @target, @label, @ar, @kind, @options, @optionsAr, @sort)`, { tid, target, label, ar, kind, options, optionsAr, sort: sort++ });
    }
    added++;
  }
  return added;
}

// ---------------------------------------------------------------- the allergy check (US-3.5)
// A class and ingredient match against the national drug register, not a licensed interaction
// database. drug: a drug_ref row (or null when the doctor typed a name not in the register);
// typed: the text on the prescription line. allergies: the patient's patient_allergy rows joined to
// allergen_ref. Returns one entry per allergy that matches, with the reason.
const terms = (s) => String(s || '').split('|').map((x) => x.trim()).filter(Boolean);
function hitsTerm(ingredients, term) {
  return term.startsWith('^') ? ingredients.some((i) => i.startsWith(term.slice(1))) : ingredients.some((i) => i.includes(term));
}
const STOP = new Set(['allergy', 'allergic', 'reaction', 'severe', 'mild', 'rash', 'drug', 'drugs', 'tablet', 'tablets']);
function allergyMatches(drug, typed, allergies) {
  const ingredients = drug ? ingredientList(drug.ingredients) : [];
  // A name not in the register (or an entry with no ingredients listed): treat the typed words as the
  // ingredient ("Amoxicillin 500 mg"). A register entry with ingredients is judged on those alone.
  if (!ingredients.length) {
    for (const w of key(typed || (drug && drug.trade_name)).split(/[^a-z؀-ۿ-]+/)) if (w.length >= 4 && !ingredients.includes(w)) ingredients.push(w);
  }
  const cls = key(drug && drug.drug_class);
  const out = [];
  for (const a of allergies) {
    let why = null; let matched = null;
    if (a.allergen_id) {
      const ct = terms(a.drug_class).find((x) => cls.includes(x));
      const it = terms(a.ingredient_terms).find((x) => hitsTerm(ingredients, x));
      if (ct) { why = 'class'; matched = drug.drug_class; } else if (it) { why = 'ingredient'; matched = ingredients.find((i) => (it.startsWith('^') ? i.startsWith(it.slice(1)) : i.includes(it))); }
    } else if (a.free_text) {
      // An allergy typed as text: any word of it in an ingredient or the class text.
      const w = key(a.free_text).split(/[^a-z؀-ۿ]+/).filter((x) => x.length >= 5 && !STOP.has(x));
      const hit = w.find((x) => ingredients.some((i) => i.includes(x) || (x.length >= 6 && x.includes(i) && i.length >= 6)) || cls.includes(x.replace(/s$/, '')));
      if (hit) { why = 'text'; matched = hit; }
    }
    if (why) out.push({ allergy_id: a.id, label: a.label || a.free_text, label_ar: a.label_ar || a.free_text, kind: a.kind || 'other', severity: a.severity, reaction: a.reaction, why, matched });
  }
  return out;
}

module.exports = { CONDITIONS, ALLERGENS, ingredientList, parseCsv, loadReference, loadCatalogue, loadTemplates, allergyMatches, insertMany };
