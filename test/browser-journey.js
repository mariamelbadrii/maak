'use strict';
// Browser test of the whole journey through the real UI, with an axe-core WCAG 2.2 AA scan of every screen.
// Needs a running server and Playwright (npx playwright install chromium). Resets the demo data first.
//   BASE=http://localhost:3000 node test/browser-journey.js
const { chromium } = require('playwright');
const fs = require('fs');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const B = process.env.BASE || 'http://localhost:3000';
const S = `${process.env.SHOTS || require('os').tmpdir()}/maak-`;
const PW = 'Maak#2026'; const EM = `laila.${Date.now()}@patient.example`;
const report = [];
async function axe(page, name) {
  // A toast fading out is measured at its half-faded colour; wait until it has gone.
  await page.waitForFunction(() => !document.querySelector('.toast.show'), null, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(250);
  await page.addScriptTag({ content: AXE });
  const r = await page.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => `${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes[0].target.join(' ')} — ${v.nodes[0].failureSummary.split('\n')[1] || ''}`));
  report.push([name, r]);
}
(async () => {
  await fetch(B + '/db/api/reset', { method: 'POST', headers: { authorization: 'Basic ' + Buffer.from('examiner@maak.example:' + PW).toString('base64') } });
  const browser = await chromium.launch();
  // Clinic time is Cairo (time.js); a browser on UTC would disagree about "today" around midnight.
  const newContext = browser.newContext.bind(browser); browser.newContext = (o = {}) => newContext({ timezoneId: 'Africa/Cairo', ...o });
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('dialog', (d) => d.accept());
  // --- Nadia: login, today, register, book
  await page.goto(B + '/clinic/');
  await page.waitForSelector('#sf');
  await axe(page, 'sign in as');
  await page.check('input[value=assistant]'); await page.fill('#email', 'nadia@nile-clinic.example'); await page.fill('#password', PW);
  await page.click('#go');
  await page.waitForSelector('.stat-grid');
  await axe(page, 'clinic dashboard (desk)');
  await page.goto(B + '/clinic/#/today'); await page.waitForSelector('#sched-h');
  await page.screenshot({ path: S + '1-today.png', fullPage: true });
  await axe(page, 'clinic today');
  await page.goto(B + '/clinic/#/patients/new'); await page.waitForSelector('#rf');
  await page.fill('#r-name', 'Laila Test'); await page.fill('#r-phone', '01000001234'); await page.fill('#r-email', EM);
  await page.fill('#pf-all', 'Penicillin');
  await page.click('#rf button[type=submit]');
  await page.waitForSelector('dialog[open] .code-like');
  const pw = (await page.textContent('dialog[open] .code-like')).trim();
  await page.screenshot({ path: S + '2-registered.png' });
  await page.click('dialog[open] [data-close].primary');
  await page.waitForSelector('#p-book');
  const pid = Number(page.url().split('/').pop());
  await axe(page, 'clinic patient (desk)');
  await page.click('#p-book'); await page.waitForSelector('#bf');
  await page.selectOption('#bd', '1'); await page.fill('#btime', '13:00');
  await page.click('dialog[open] button[type=submit]');
  await page.waitForSelector('#sched-h');
  // walk-in via UI
  await page.click('#walkin'); await page.fill('#pq', 'Salma'); await page.waitForSelector('[data-pid]'); await page.click('[data-pid]');
  await page.click('dialog[open] button[type=submit]'); await page.waitForTimeout(600);
  await page.goto(B + '/clinic/#/followups'); await page.waitForSelector('#main h1');
  await page.screenshot({ path: S + '3-followups.png', fullPage: true });
  await axe(page, 'clinic followups');
  await page.click('#logout'); await page.waitForSelector('#sf');
  // --- Dr Mona: consult
  await page.check('input[value=doctor]'); await page.fill('#email', 'dr.mona@nile-clinic.example'); await page.fill('#password', PW);
  await page.click('#go'); await page.waitForSelector('.stat-grid');
  await page.goto(B + `/clinic/#/consult/${pid}`); await page.waitForSelector('#cf');
  await page.fill('#c-complaint', 'Cough for a week'); await page.fill('#c-exam', 'Wheeze'); await page.fill('#c-dx', 'Acute bronchitis');
  await page.fill('#c-sum', 'Acute bronchitis. Inhaler 5 days.'); await page.fill('#c-priv', 'SECRET-PRIVATE-NOTE');
  await page.fill('.rx-row input[name=drug]', 'Salbutamol inhaler'); await page.fill('.rx-row input[name=dose]', '2 puffs');
  await page.selectOption('.rx-row select', 'Inhaled'); await page.fill('.rx-row input[name=frequency]', 'Every 6 hours'); await page.fill('.rx-row input[name=duration]', '5 days');
  await page.click('[data-fu="14"]');
  await axe(page, 'clinic consultation form');
  await page.screenshot({ path: S + '4-consult.png', fullPage: true });
  await page.click('button[value=final]'); await page.waitForSelector('#dlg-ok'); await page.click('#dlg-ok');
  await page.waitForSelector('#hist-h'); await page.waitForTimeout(300);
  await page.screenshot({ path: S + '5-record-doctor.png', fullPage: true });
  await axe(page, 'clinic record (doctor)');
  // --- Patient app (phone)
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const pp = await phone.newPage();
  pp.on('pageerror', (e) => errors.push(`patient pageerror: ${e.message}`));
  await pp.goto(B + '/patient/'); await pp.waitForSelector('#sf');
  await axe(pp, 'sign in as (phone)');
  await pp.check('input[value=patient]'); await pp.fill('#email', EM); await pp.fill('#password', pw); await pp.click('#go');
  await pp.waitForSelector('#cal-h');
  await pp.screenshot({ path: S + '6-p-home.png', fullPage: true });
  await axe(pp, 'patient home');
  await pp.click('[data-tab=record]'); await pp.waitForSelector('.visit');
  const recText = await pp.textContent('#view');
  if (recText.includes('SECRET-PRIVATE-NOTE')) errors.push('PRIVATE NOTE LEAKED TO PATIENT');
  await pp.screenshot({ path: S + '7-p-record.png', fullPage: true });
  await axe(pp, 'patient record');
  await pp.click('[data-tab=share]'); await pp.waitForSelector('#gen'); await pp.click('#gen'); await pp.waitForSelector('#the-code');
  const code = (await pp.textContent('#the-code')).replace(/\s/g, '');
  await pp.screenshot({ path: S + '8-p-code.png', fullPage: true });
  await axe(pp, 'patient share with code');
  // --- Samar submits code
  const shams = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const sp = await shams.newPage();
  sp.on('pageerror', (e) => errors.push(`shams pageerror: ${e.message}`));
  await sp.goto(B + '/clinic/'); await sp.waitForSelector('#sf');
  await sp.check('input[value=doctor]'); await sp.fill('#email', 'dr.hesham@shams-cardio.example'); await sp.fill('#password', PW); await sp.click('#go');
  await sp.waitForSelector('.stat-grid');
  await sp.goto(B + '/clinic/#/access'); await sp.waitForSelector('#code');
  await sp.fill('#code', code); await sp.click('#codef button[type=submit]'); await sp.waitForSelector('#code-out .msg.ok');
  await sp.screenshot({ path: S + '9-shams-requested.png', fullPage: true });
  await axe(sp, 'clinic access');
  // patient approves (poll picks it up)
  await pp.waitForSelector('[data-approve]', { timeout: 15000 });
  await pp.screenshot({ path: S + '10-p-request.png', fullPage: true });
  await pp.click('[data-approve]'); await pp.waitForSelector('#dlg-ok');
  if (!(await pp.isDisabled('#dlg-ok'))) errors.push('Approve is enabled before anything is ticked');
  for (const c of ['visits', 'prescriptions']) await pp.check(`input[name=ap-cat][value=${c}]`);
  await pp.click('#dlg-ok'); await pp.waitForSelector('[data-revoke]:not([data-home])');
  // Hesham opens record
  await sp.goto(B + `/clinic/#/patient/${pid}`); await sp.waitForSelector('#hist-h');
  const shText = await sp.textContent('#main');
  if (shText.includes('SECRET-PRIVATE-NOTE')) errors.push('PRIVATE NOTE LEAKED TO SHAMS');
  if (!shText.includes('Acute bronchitis. Inhaler 5 days.')) errors.push('summary missing at Shams');
  await sp.screenshot({ path: S + '11-shams-shared.png', fullPage: true });
  // Arabic
  await sp.click('#lang'); await sp.waitForTimeout(500);
  await sp.screenshot({ path: S + '12-shams-shared-ar.png', fullPage: true });
  await axe(sp, 'clinic shared record (Arabic RTL)');
  // revoke
  await pp.click('[data-revoke]:not([data-home])'); await pp.waitForSelector('#dlg-ok'); await pp.click('#dlg-ok'); await pp.waitForTimeout(800);
  await pp.click('#pmenu > summary'); await pp.click('#lang'); await pp.waitForTimeout(400);
  await pp.screenshot({ path: S + '13-p-share-ar.png', fullPage: true });
  await sp.waitForSelector('#main .msg.error', { timeout: 15000 });
  await sp.screenshot({ path: S + '14-shams-revoked.png' });
  // print page
  const pr = await ctx.newPage();
  const vid = await page.getAttribute('[data-print]', 'data-print');
  await pr.goto(B + `/clinic/print.html?visit=${vid}&app=clinic&lang=en`); await pr.waitForSelector('table.data');
  await pr.screenshot({ path: S + '15-print.png', fullPage: true });
  await axe(pr, 'print');
  for (const [name, v] of report) console.log(`${v.length ? 'FAIL' : 'ok  '} axe: ${name}${v.length ? `\n  ${v.join('\n  ')}` : ''}`);
  console.log(errors.length ? `FAIL journey:\n  ${errors.join('\n  ')}` : 'ok   journey: register → book → consult → patient → code → approve → shared view → revoke → denied');
  await browser.close();
  process.exit(errors.length || report.some(([, v]) => v.length) ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
