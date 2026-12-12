'use strict';
// Browser walk of the version 4 features (brief §9), with an axe-core WCAG 2.2 AA scan of every new screen,
// Arabic and phone-width checks. Resets the demo data first.
//   BASE=http://localhost:3000 node test/browser-v4.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const B = process.env.BASE || 'http://localhost:3000';
const S = `${process.env.SHOTS || require('os').tmpdir()}/maak4-`;
const PW = 'Maak#2026';
const report = [];
const errors = [];
const check = (ok, what) => { if (!ok) errors.push(what); };
async function axe(page, name) {
  // A toast fading out is measured at its half-faded colour; wait until it has gone.
  await page.waitForFunction(() => !document.querySelector('.toast.show'), null, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(250);
  await page.addScriptTag({ content: AXE });
  const r = await page.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => `${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes[0].target.join(' ')} — ${v.nodes[0].failureSummary.split('\n')[1] || ''}`));
  report.push([name, r]);
}
const noSideScroll = async (page, name) => check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${name}: wider than the screen`);
const bigIcons = (page) => page.evaluate(() => [...document.querySelectorAll('svg')].filter((x) => x.getBoundingClientRect().width > 64).length);
const iconCheck = async (page, name) => check((await bigIcons(page)) === 0, `${name}: an icon is drawn oversized`);
const imagesLoaded = (page) => page.evaluate(() => [...document.querySelectorAll('img[data-media]')].filter((i) => i.complete && i.naturalWidth > 0).length);
async function signIn(page, role, email, password = PW) {
  await page.goto(B + (role === 'patient' ? '/patient/' : '/clinic/'));
  await page.waitForSelector('#sf');
  await page.check(`input[value=${role}]`); await page.fill('#email', email); await page.fill('#password', password);
  await page.click('#go');
  await page.waitForSelector(role === 'patient' ? '#cal-h' : '.stat-grid');
}
function watch(page, who) {
  page.on('pageerror', (e) => errors.push(`${who} pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/40[34]|409|Failed to load resource/.test(m.text())) errors.push(`${who} console: ${m.text()}`); });
}

(async () => {
  await fetch(B + '/db/api/reset', { method: 'POST', headers: { authorization: 'Basic ' + Buffer.from('examiner@maak.example:' + PW).toString('base64') } });
  const browser = await chromium.launch();
  // Clinic time is Cairo (time.js); a browser on UTC would disagree about "today" around midnight.
  const newContext = browser.newContext.bind(browser); browser.newContext = (o = {}) => newContext({ timezoneId: 'Africa/Cairo', ...o });
  const desk = { viewport: { width: 1366, height: 900 } };

  // ---------------------------------------------------------------- Dr Hesham (Shams) sees Ahmed's orders, results and images from both clinics
  const hc = await browser.newContext(desk);
  const hp = await hc.newPage(); watch(hp, 'hesham');
  await signIn(hp, 'doctor', 'dr.hesham@shams-cardio.example');
  await hp.screenshot({ path: S + '01-dashboard-doctor.png', fullPage: true });
  await axe(hp, 'dashboard (doctor)');
  await hp.goto(B + '/clinic/#/patient/1'); await hp.waitForSelector('#hist-h');
  await hp.waitForTimeout(1200);
  const both = await hp.textContent('#main');
  check(both.includes('Complete blood count') || both.includes('CBC'), 'Shams cannot see Nile’s CBC');
  check(/ECG|Electrocardiogram/.test(both), 'Shams cannot see its own ECG');
  check((await imagesLoaded(hp)) >= 2, `Shams: images did not load (${await imagesLoaded(hp)})`);
  await hp.screenshot({ path: S + '02-hesham-ahmed.png', fullPage: true });
  await axe(hp, 'record with orders and images');
  await iconCheck(hp, 'clinic record');
  await hp.check('input[name=hf][value=imaging]'); await hp.waitForSelector('#g-imaging');
  await hp.screenshot({ path: S + '03-filter-imaging.png', fullPage: true });
  await axe(hp, 'record filtered by type');
  await hp.check('input[name=hf][value=""]');

  // ---------------------------------------------------------------- Ahmed (phone) revokes Shams; Shams' copies of Nile's orders disappear
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const ap = await phone.newPage(); watch(ap, 'ahmed');
  await signIn(ap, 'patient', 'ahmed.samir@patient.example');
  check((await ap.textContent('.bell')).trim().length > 0, 'no unread badge for Ahmed');
  await ap.click('.bell'); await ap.waitForSelector('.notif');
  await ap.screenshot({ path: S + '04-p-notifications.png', fullPage: true });
  await axe(ap, 'patient notifications');
  await ap.click('[data-tab=record]'); await ap.waitForSelector('.order');
  await ap.waitForTimeout(1000);
  check((await imagesLoaded(ap)) >= 1, 'patient: images did not load');
  await noSideScroll(ap, 'patient record');
  await ap.screenshot({ path: S + '05-p-record.png', fullPage: true });
  await axe(ap, 'patient record with orders');
  await iconCheck(ap, 'patient record');
  // Round three §2: the record starts at the record; identity is one tap away behind a real button.
  check(await ap.evaluate(() => { const v = document.querySelector('#view'); const first = [...v.children].find((e) => !e.classList.contains('sr-only')); return !!first && (first.classList.contains('rec-filter') || first.classList.contains('rec-filters')); }), 'record does not start with the filter chips');
  check(await ap.$eval('#who-btn', (b) => b.tagName === 'BUTTON' && /open profile/.test(b.getAttribute('aria-label'))), 'header name is not a labelled button');
  await ap.focus('#who-btn'); await ap.keyboard.press('Enter'); await ap.waitForFunction(() => location.hash === '#/profile');
  await ap.waitForTimeout(600);
  check((await ap.textContent('#view')).includes('MK-000001'), 'profile screen shows the record number');
  check((await ap.textContent('#view')).includes('Essential hypertension'), 'profile screen shows the coded condition');
  await axe(ap, 'patient profile');
  await ap.click('[data-tab=clinics]'); await ap.waitForSelector('#spec');
  await ap.selectOption('#spec', { label: 'Cardiology' }); await ap.waitForTimeout(500);
  check((await ap.textContent('#view')).includes('Shams'), 'clinics by specialty: Shams missing under cardiology');
  await axe(ap, 'patient find a clinic');
  await ap.click('[data-tab=share]'); await ap.waitForSelector('[data-revoke]:not([data-home])');
  await ap.click('.scope-f >> xpath=..//summary'); await ap.waitForTimeout(200);
  // axe measures a sticky header's targets at their in-page position, so judge this screen scrolled to the top.
  await ap.evaluate(() => window.scrollTo(0, 0));
  await ap.screenshot({ path: S + '06-p-share-scope.png', fullPage: true });
  await axe(ap, 'patient share with scope');
  await ap.click('[data-revoke]:not([data-home])'); await ap.waitForSelector('#dlg-ok'); await ap.click('#dlg-ok'); await ap.waitForTimeout(800);
  await hp.reload(); await hp.waitForSelector('#hist-h'); await hp.waitForTimeout(800);
  const after = await hp.textContent('#main');
  check(!after.includes('Complete blood count') && !after.includes('CBC'), 'after revoke Shams still sees Nile’s CBC');
  check(/ECG|Electrocardiogram/.test(after), 'after revoke Shams lost its own ECG');
  await hp.screenshot({ path: S + '07-hesham-after-revoke.png', fullPage: true });

  // Ahmed issues a new code; Shams redeems it; Ahmed approves; everything returns.
  await ap.click('#gen'); await ap.waitForSelector('#the-code');
  const code = (await ap.textContent('#the-code')).replace(/\s/g, '');
  await hp.goto(B + '/clinic/#/access'); await hp.waitForSelector('#code');
  await hp.fill('#code', code); await hp.click('#codef button[type=submit]'); await hp.waitForSelector('#code-out .msg.ok');
  await ap.waitForSelector('[data-approve]', { timeout: 15000 });
  await ap.click('[data-approve]'); await ap.waitForSelector('#ap-cats');
  // Approval names what is shared: five boxes, all unticked, Approve off until one is ticked.
  check((await ap.$$('input[name=ap-cat]')).length === 5, 'approval dialog: five categories');
  check((await ap.$$('input[name=ap-cat]:checked')).length === 0, 'approval dialog: a box starts ticked');
  check(await ap.isDisabled('#dlg-ok'), 'approval dialog: Approve is enabled with nothing ticked');
  check((await ap.textContent('#ap-count')).includes('0 of 5'), 'approval dialog: count missing');
  await ap.check('input[name=ap-cat][value=results]');
  check((await ap.textContent('#ap-count')).includes('1 of 5 categories selected'), 'approval dialog: count did not update');
  check(/Shams Cardiology Centre will receive: Results and images\./.test(await ap.textContent('#ap-what')), 'approval dialog: the sentence does not name what is shared');
  check(!(await ap.isDisabled('#dlg-ok')), 'approval dialog: Approve stays off after ticking');
  await ap.screenshot({ path: S + '07b-p-approve-scope.png' });
  await axe(ap, 'patient approval dialog');
  for (const c of ['visits', 'prescriptions', 'orders', 'profile']) await ap.check(`input[name=ap-cat][value=${c}]`);
  await ap.click('#dlg-ok'); await ap.waitForSelector('[data-revoke]:not([data-home])');
  await hp.goto(B + '/clinic/#/patient/1'); await hp.waitForSelector('#hist-h'); await hp.waitForTimeout(1200);
  const back = await hp.textContent('#main');
  check(back.includes('Complete blood count') || back.includes('CBC'), 'after re-approval Shams does not see the CBC again');
  check((await imagesLoaded(hp)) >= 2, 'after re-approval images did not load');

  // ---------------------------------------------------------------- the front desk cannot read the clinical note; attaches a paper result
  const nc = await browser.newContext(desk);
  const np = await nc.newPage(); watch(np, 'nadia');
  await signIn(np, 'assistant', 'nadia@nile-clinic.example');
  await np.goto(B + '/clinic/#/patient/1'); await np.waitForSelector('#hist-h');
  const deskText = await np.textContent('#main');
  for (const secret of ['Smokes ~10/day', 'Start amlodipine. Reduce salt', 'Palpitations — for cardiology', 'New diagnosis of essential hypertension']) {
    check(!deskText.includes(secret), `front desk sees consultation content: “${secret}”`);
  }
  check(!(await np.$('.order')), 'front desk sees orders in the record');
  await np.goto(B + '/clinic/#/results'); await np.waitForSelector('#main h1');
  await axe(np, 'front desk results tray');
  const file = path.join(__dirname, '..', 'seed', 'media', 'cbc.jpg');
  const before = await np.textContent('#main');
  await np.setInputFiles('input[data-attach]', file); await np.waitForTimeout(1500);
  check((await np.textContent('#main')) !== before || (await np.textContent('.toast')).length > 0, 'desk attach did nothing');
  await np.screenshot({ path: S + '08-desk-results.png', fullPage: true });
  await np.goto(B + '/clinic/#/fees'); await np.waitForSelector('#main h1');
  await axe(np, 'fees');
  await np.click('[data-pay]'); await np.waitForTimeout(600);
  await np.goto(B + '/clinic/#/fees?date=' + (await np.evaluate(() => { const d = new Date(); return d.toISOString().slice(0, 10); })));
  await np.waitForSelector('#main h1');
  await np.screenshot({ path: S + '09-fees.png', fullPage: true });
  await np.goto(B + '/clinic/#/checkin'); await np.waitForSelector('#ci-exp');
  await axe(np, 'check-in and walk-ins');
  // Round four §3: the front desk's menu offers nothing the database would refuse it.
  const deskNav = await np.$$eval('.side a[data-nav]', (as) => as.map((a) => a.dataset.nav));
  for (const no of ['consultations', 'reports', 'staff', 'blocks', 'settings']) check(!deskNav.includes(no), `front desk menu offers ${no}`);
  check(!(await np.$('.nav-admin')), 'front desk sees the clinic administration section');
  await np.goto(B + '/clinic/#/consultations'); await np.waitForTimeout(400);
  check(np.url().endsWith('#/home'), 'front desk reached the consultations screen');

  // ---------------------------------------------------------------- Dr Mona: consultation with template, vitals, an order; file result + photo; reports; settings
  const mc = await browser.newContext(desk);
  const mp = await mc.newPage(); watch(mp, 'mona');
  await signIn(mp, 'doctor', 'dr.mona@nile-clinic.example');
  await mp.goto(B + '/clinic/#/consult/3'); await mp.waitForSelector('#cf');
  // Round three §5: a family doctor sees the general tests and the search; the dermatologist (below) sees theirs first.
  await mp.waitForSelector('#oc-q');
  check((await mp.$$eval('.ord-cat-g .ord-cat-h', (h) => h.map((x) => x.textContent))).join() === 'General', 'GP order catalogue groups');
  const tc = await browser.newContext(desk); const tp = await tc.newPage(); watch(tp, 'tamer');
  await signIn(tp, 'doctor', 'dr.tamer@nile-clinic.example');
  await tp.goto(B + '/clinic/#/consult/28'); await tp.waitForSelector('#oc-q');
  check((await tp.textContent('#ord-cat')).includes('Common in Dermatology') && (await tp.textContent('#ord-cat')).includes('Patch test'), 'dermatologist catalogue');
  check((await tp.textContent('details.card:not(.shortcuts) summary')).includes('Dermatology consultation'), 'dermatologist template');
  await tp.click('.ord-cat-g button'); await tp.fill('#oc-q', 'echo'); await tp.waitForTimeout(700); await tp.keyboard.press('ArrowDown'); await tp.keyboard.press('Enter');
  check((await tp.$$eval('.order-row [name=name]', (x) => x.map((i) => i.value))).includes('Echocardiogram'), 'a dermatologist can still order an echo');
  await axe(tp, 'dermatologist consultation with order catalogue');
  await tc.close();
  await mp.click('details.card:not(.shortcuts) [data-tpl=complaint]'); await mp.fill('#vt-sys', '130'); await mp.fill('#vt-dia', '85');
  await mp.click('#ord-add'); await mp.fill('.order-row [name=name]', 'Fasting blood sugar');
  await mp.fill('#c-dx', 'Upper respiratory tract infection'); await mp.fill('#c-sum', 'Viral URTI. Fluids and rest.');
  await axe(mp, 'consultation with template, vitals, orders');
  await iconCheck(mp, 'consultation');
  await mp.screenshot({ path: S + '10-consult-v4.png', fullPage: true });
  await mp.click('button[value=final]'); await mp.waitForSelector('#dlg-ok'); await mp.click('#dlg-ok');
  await mp.waitForSelector('[data-result]');
  await mp.click('[data-result]'); await mp.waitForSelector('#resf');
  await mp.fill('#res-v', 'FBS 98 mg/dL'); await mp.click('dialog[open] button[type=submit]'); await mp.waitForTimeout(800);
  await mp.setInputFiles('input[data-attach]', file); await mp.waitForTimeout(1500);
  check((await imagesLoaded(mp)) >= 1, 'doctor upload did not show');
  await mp.screenshot({ path: S + '11-result-photo.png', fullPage: true });
  for (const tab of ['takings', 'seen', 'missed']) { await mp.goto(B + `/clinic/#/reports?tab=${tab}`); await mp.waitForSelector('.stat-grid, .card'); await axe(mp, `report ${tab}`); }
  // Mona is a doctor and the clinic administrator: two menus, visibly separate.
  check(!!(await mp.$('.nav-admin')), 'clinic administrator has no administration section');
  await mp.goto(B + '/clinic/#/staff'); await mp.waitForSelector('#st-add');
  await axe(mp, 'staff (clinic administrator)');
  await mp.screenshot({ path: S + '12-staff.png', fullPage: true });
  await mp.goto(B + '/clinic/#/fees-setup'); await mp.waitForSelector('#csf');
  await axe(mp, 'fees setup');
  await mp.goto(B + '/clinic/#/clinic'); await mp.waitForSelector('#cpf');
  await axe(mp, 'clinic profile');
  await mp.goto(B + '/clinic/#/consultations'); await mp.waitForSelector('#dr-h');
  await axe(mp, 'consultations (doctor)');
  await mp.goto(B + '/clinic/#/patients'); await mp.waitForSelector('#mine-h');
  await axe(mp, 'my patients (doctor)');
  await mp.goto(B + '/clinic/#/results'); await mp.waitForSelector('#main h1');
  await axe(mp, 'doctor results tray');
  // Arabic + phone width on the clinic app
  await mp.click('#lang'); await mp.waitForTimeout(300);
  await mp.goto(B + '/clinic/#/home'); await mp.waitForSelector('.stat-grid');
  await axe(mp, 'dashboard (Arabic)');
  await mp.setViewportSize({ width: 390, height: 844 });
  await mp.goto(B + '/clinic/#/patient/1'); await mp.waitForSelector('#hist-h'); await mp.waitForTimeout(800);
  await noSideScroll(mp, 'clinic record at phone width (Arabic)');
  await mp.screenshot({ path: S + '13-clinic-phone-ar.png', fullPage: true });
  await mp.click('#lang');

  // ---------------------------------------------------------------- forgotten password (US-7.1), on another patient
  const fc = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const fp = await fc.newPage(); watch(fp, 'forgot');
  await fp.goto(B + '/signin/?as=patient'); await fp.waitForSelector('#sf');
  await fp.fill('#email', 'fatma.hassan@patient.example'); await fp.click('#forgot');
  await fp.waitForSelector('#fg'); await fp.click('#fg-go'); await fp.waitForSelector('#fg-out a');
  await axe(fp, 'forgot password (demo link)');
  await fp.screenshot({ path: S + '14-forgot.png', fullPage: true });
  await fp.click('#fg-out a'); await fp.waitForSelector('#rf');
  check(!fp.url().includes('token'), 'reset token left in the address bar');
  await axe(fp, 'reset password page');
  await fp.fill('#pw1', 'Brand#New2026'); await fp.fill('#pw2', 'Brand#New2026'); await fp.click('#rf button[type=submit]');
  await fp.waitForSelector('.msg.ok');
  const ok = await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'fatma.hassan@patient.example', password: 'Brand#New2026' }) });
  check(ok.status === 200, 'new password does not work');

  // ---------------------------------------------------------------- admin audit trail
  const ac = await browser.newContext(desk);
  const adp = await ac.newPage(); watch(adp, 'admin');
  await adp.goto(B + '/admin/'); await adp.waitForSelector('#email');
  await adp.fill('#email', 'admin@maak.example'); await adp.fill('#password', PW); await adp.click('form button[type=submit]');
  await adp.waitForSelector('#t-audit'); await adp.click('#t-audit'); await adp.waitForSelector('#main table, #main .empty');
  await axe(adp, 'admin audit trail');
  await adp.screenshot({ path: S + '15-audit.png', fullPage: true });

  // ---------------------------------------------------------------- printables
  const pr = await mc.newPage();
  await pr.goto(B + '/clinic/receipt.html?id=1&app=clinic&lang=ar'); await pr.waitForSelector('.amount');
  await axe(pr, 'receipt (Arabic)');
  const prp = await phone.newPage();
  await prp.goto(B + '/patient/record.html?lang=en'); await prp.waitForSelector('#print'); await prp.waitForTimeout(800);
  await axe(prp, 'patient record download page');
  await prp.screenshot({ path: S + '16-record-pdf.png', fullPage: true });

  for (const [name, v] of report) console.log(`${v.length ? 'FAIL' : 'ok  '} axe: ${name}${v.length ? `\n  ${v.join('\n  ')}` : ''}`);
  console.log(errors.length ? `FAIL v4 walk:\n  ${errors.join('\n  ')}` : 'ok   v4 walk: shared orders/images → revoke → gone → new code → back; desk attach; consult with order → result → photo; reports; reset; audit');
  await browser.close();
  process.exit(errors.length || report.some(([, v]) => v.length) ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
