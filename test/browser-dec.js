'use strict';
// Browser walk of the December 2026 additions, with an axe-core WCAG 2.2 AA scan of each new screen:
// the patient app on a desktop, a tablet and a phone; the two record filters together; a doctor's
// preferences and the consultation shortcuts; the clinic's map pin; a specialty change reaching the side bar.
//   BASE=http://localhost:3000 node test/browser-dec.js
const { chromium, devices } = require('playwright');
const fs = require('fs');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const B = process.env.BASE || 'http://localhost:3000';
const PW = 'Maak#2026';
const report = []; const errors = [];
const check = (ok, what) => { if (!ok) errors.push(what); };
async function axe(page, name) {
  await page.waitForFunction(() => !document.querySelector('.toast.show'), null, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(250);
  await page.addScriptTag({ content: AXE });
  const r = await page.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => `${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes[0].target.join(' ')} — ${v.nodes[0].failureSummary.split('\n')[1] || ''}`));
  report.push([name, r]);
}
const noSideScroll = async (page, name) => check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${name}: wider than the screen`);
async function signIn(page, role, email) {
  await page.goto(B + (role === 'patient' ? '/patient/' : '/clinic/'));
  await page.waitForSelector('#sf');
  await page.check(`input[value=${role}]`); await page.fill('#email', email); await page.fill('#password', PW);
  await page.click('#go'); await page.waitForSelector(role === 'patient' ? '#view' : '#main'); await page.waitForTimeout(600);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = async (opts) => { const c = await browser.newContext({ timezoneId: 'Africa/Cairo', ...opts }); const p = await c.newPage();
    p.on('pageerror', (e) => errors.push(`page error: ${e.message}`)); return p; };

  // ---- patient app, desktop: tabs become a side bar; cards sit in a grid
  const pd = await ctx({ viewport: { width: 1440, height: 900 } });
  await signIn(pd, 'patient', 'ahmed.samir@patient.example');
  check(await pd.$eval('.tabs', (n) => getComputedStyle(n).position) === 'sticky', 'desktop: the tabs are a side bar');
  check(await pd.$eval('#root', (n) => n.getBoundingClientRect().width) > 1000, 'desktop: the app uses the screen');
  await pd.goto(B + '/patient/#/record'); await pd.waitForSelector('.spec-filter');
  check(await pd.$eval('.rec-grid', (n) => getComputedStyle(n).gridTemplateColumns.split(' ').length) >= 2, 'desktop: visits in columns');
  await noSideScroll(pd, 'desktop record'); await axe(pd, 'patient record (desktop)');
  // the two filters combine, and live in the address
  await pd.click('.spec-filter a:has-text("Dentistry")'); await pd.waitForTimeout(400);
  check(/s=\d+/.test(pd.url()), 'specialty filter is in the address');
  const shown = await pd.$$eval('.visit h3 + p', (p) => p.map((x) => x.textContent));
  check(shown.length >= 1 && shown.every((x) => /Laila/.test(x)), 'dentistry shows only the dentist’s visits');
  await pd.click('.rec-filter:not(.spec-filter) a:has-text("Imaging")'); await pd.waitForTimeout(400);
  check(/f=imaging/.test(pd.url()) && /s=\d+/.test(pd.url()), 'both filters together');
  check(/Imaging · Dentistry/.test(await pd.textContent('.filter-now')), 'says what is shown');
  await axe(pd, 'patient record, two filters');
  await pd.click('.filter-now a'); await pd.waitForTimeout(400);
  check(!/[?&][fs]=/.test(pd.url()), 'one tap clears both');

  // ---- tablet and phone
  const pt = await ctx({ viewport: { width: 820, height: 1180 } });
  await signIn(pt, 'patient', 'nour.elsayed@patient.example');
  await pt.goto(B + '/patient/#/record'); await pt.waitForSelector('.rec-grid'); await noSideScroll(pt, 'tablet record');
  check(await pt.$eval('.tabs', (n) => getComputedStyle(n).position) === 'fixed', 'tablet: tab bar at the bottom');
  const pp = await ctx({ ...devices['iPhone 13'] });
  await signIn(pp, 'patient', 'ahmed.samir@patient.example');
  await pp.goto(B + '/patient/#/record'); await pp.waitForSelector('.spec-filter');
  await noSideScroll(pp, 'phone record');
  const firstCard = await pp.$eval('.visit', (n) => n.getBoundingClientRect().top);
  check(firstCard < 844, 'phone: the first visit is on the first screen');
  await axe(pp, 'patient record (phone)');

  // ---- a doctor's preferences and the consultation shortcuts
  const dm = await ctx({ viewport: { width: 1366, height: 900 } });
  await signIn(dm, 'doctor', 'dr.mona@nile-clinic.example');
  await dm.goto(B + '/clinic/#/prefs'); await dm.waitForSelector('#prf');
  check((await dm.$$('.freq-list li')).length > 5, 'frequent entries listed');
  await axe(dm, 'doctor preferences');
  await dm.click('[data-keep="c"][data-i="0"]');
  await dm.selectOption('#pr-dur', '20'); await dm.selectOption('#pr-fu', '10');
  await dm.click('#prf button[type=submit]'); await dm.waitForTimeout(500);
  await dm.goto(B + '/clinic/#/consult/3'); await dm.waitForSelector('.shortcuts');
  await dm.click('.shortcuts [data-rxfav="0"]');
  check(!!(await dm.$eval('.rx-row [name=drug]', (n) => n.value)), 'a favourite medicine fills a prescription line');
  check(!!(await dm.$('[data-fu="10"]')), 'my usual follow-up is offered');
  await axe(dm, 'consultation with shortcuts');
  // booking takes the doctor's usual length
  const desk = await ctx({ viewport: { width: 1366, height: 900 } });
  await signIn(desk, 'assistant', 'nadia@nile-clinic.example');
  await desk.goto(B + '/clinic/#/today'); await desk.waitForSelector('#main h1');
  const bookBtn = await desk.$('#book'); if (bookBtn) { await bookBtn.click(); await desk.waitForSelector('#bdur'); await desk.selectOption('#bd', '1'); await desk.waitForTimeout(600);
    check(await desk.inputValue('#bdur') === '20', 'booking with Dr Mona starts at her 20 minutes'); }

  // ---- the clinic's pin
  await dm.goto(B + '/clinic/#/clinic'); await dm.waitForSelector('#loc-map .leaflet-marker-icon', { timeout: 10000 }).catch(() => {});
  check(!!(await dm.$('#loc-map .leaflet-marker-icon')), 'the map shows the clinic’s pin');
  await dm.click('#loc-map', { position: { x: 160, y: 110 } }); await dm.waitForTimeout(200);
  await dm.click('#loc-f button[type=submit]'); await dm.waitForTimeout(500);
  await axe(dm, 'clinic profile with map');

  // ---- a specialty change reaches the side bar at once
  const dk = await ctx({ viewport: { width: 1280, height: 800 } });
  await signIn(dk, 'doctor', 'dr.karim@nile-clinic.example');
  await dk.goto(B + '/clinic/#/me'); await dk.waitForSelector('#me-spec');
  await dk.selectOption('#me-spec', { label: 'Neurology' }); await dk.click('#mef button[type=submit]'); await dk.waitForTimeout(800);
  check((await dk.textContent('.user-card .small')).trim() === 'Neurology', 'side bar shows the new specialty');
  await dk.selectOption('#me-spec', { label: 'Internal medicine' }); await dk.click('#mef button[type=submit]'); await dk.waitForTimeout(800);

  // ---- Arabic, desktop
  const pa = await ctx({ viewport: { width: 1440, height: 900 }, locale: 'ar-EG' });
  await pa.goto(B + '/patient/'); await pa.evaluate(() => localStorage.setItem('maak.lang', 'ar'));
  await signIn(pa, 'patient', 'ahmed.samir@patient.example');
  await pa.goto(B + '/patient/#/record'); await pa.waitForSelector('.spec-filter'); await noSideScroll(pa, 'Arabic desktop record');
  await axe(pa, 'patient record (Arabic, desktop)');

  await browser.close();
  for (const [name, v] of report) console.log(`${v.length ? 'FAIL' : 'ok  '} axe: ${name}${v.length ? `\n  ${v.join('\n  ')}` : ''}`);
  console.log(errors.length ? `FAIL December walk:\n  ${errors.join('\n  ')}` : 'ok   December walk: desktop/tablet/phone, two filters, preferences, shortcuts, map, specialty');
  process.exit(errors.length || report.some(([, v]) => v.length) ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
