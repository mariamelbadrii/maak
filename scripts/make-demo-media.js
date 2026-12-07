'use strict';
// Draws the synthetic demo images (an ECG strip, a CBC sheet, a chest X-ray report) and saves them as
// JPEGs in seed/media/. Nothing here is a real patient's image. Run once: node scripts/make-demo-media.js
// (needs Playwright; the JPEGs are committed so the server never needs Playwright).
const path = require('path');
const { chromium } = require('playwright');

const OUT = path.join(__dirname, '..', 'seed', 'media');
const STAMP = '<div class="stamp">Demo data — not a real patient · بيانات تجريبية</div>';
const CSS = `body{margin:0;font:16px/1.45 Arial,Helvetica,sans-serif;color:#1d2b28;background:#fff}
.sheet{width:1100px;padding:36px 44px;box-sizing:border-box}
.hd{display:flex;justify-content:space-between;border-bottom:3px solid #11685E;padding-bottom:10px;margin-bottom:16px}
.hd b{font-size:24px;color:#11685E}.muted{color:#5a6b67;font-size:14px}
table{border-collapse:collapse;width:100%;margin-top:10px}th,td{border-bottom:1px solid #cfd8d5;padding:8px 6px;text-align:left}
th{background:#eef5f2;font-size:13px;text-transform:uppercase;letter-spacing:.04em}.hi{color:#b3261e;font-weight:700}
.stamp{margin-top:22px;padding:8px 12px;border:2px dashed #b3261e;color:#b3261e;font-weight:700;display:inline-block}`;

function ecgSvg() {
  // 10 seconds at 25 mm/s on standard grid; one beat every 0.8 s (75/min).
  const W = 1010, H = 300, px = 4; // 4 px per mm
  let grid = '';
  for (let x = 0; x <= W; x += px) grid += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${x % (px * 5) ? '#f6c9c9' : '#e88f8f'}" stroke-width="${x % (px * 5) ? 0.6 : 1.2}"/>`;
  for (let y = 0; y <= H; y += px) grid += `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${y % (px * 5) ? '#f6c9c9' : '#e88f8f'}" stroke-width="${y % (px * 5) ? 0.6 : 1.2}"/>`;
  const base = 170, beat = 0.8 * 25 * px; // px per beat
  const shape = [[0, 0], [0.10, 0], [0.14, -8], [0.18, 0], [0.26, 0], [0.28, 10], [0.31, -90], [0.34, 26], [0.37, 0], [0.50, 0], [0.58, -22], [0.66, 0], [1, 0]];
  let d = `M0 ${base}`;
  for (let x0 = 0; x0 < W; x0 += beat) for (const [f, dy] of shape) d += ` L${(x0 + f * beat).toFixed(1)} ${base + dy}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${grid}<path d="${d}" fill="none" stroke="#111" stroke-width="2.2"/>
    <text x="10" y="24" font-family="Arial" font-size="18" font-weight="700">Lead II</text></svg>`;
}

const PAGES = {
  'ecg.jpg': `<div class="sheet"><div class="hd"><b>12-lead ECG — rhythm strip (Lead II)</b><span class="muted">25 mm/s · 10 mm/mV</span></div>
    <p class="muted">Patient: Ahmed Samir · MK-000001 · Shams Cardiology Centre</p>${ecgSvg()}
    <p><b>Rate</b> 75/min · <b>Rhythm</b> sinus · <b>PR</b> 160 ms · <b>QRS</b> 90 ms · <b>QTc</b> 410 ms</p>${STAMP}</div>`,
  'cbc.jpg': `<div class="sheet"><div class="hd"><b>Nile Labs — Complete Blood Count</b><span class="muted">Sample: venous blood (EDTA)</span></div>
    <p class="muted">Patient: Ahmed Samir · MK-000001 · Requested by Dr. Mona Fathy, Nile Family Clinic</p>
    <table><tr><th>Test</th><th>Result</th><th>Unit</th><th>Reference range</th></tr>
    <tr><td>Haemoglobin</td><td class="hi">12.6 L</td><td>g/dL</td><td>13.5 – 17.5</td></tr>
    <tr><td>White cells</td><td>7.3</td><td>×10⁹/L</td><td>4.0 – 11.0</td></tr>
    <tr><td>Platelets</td><td>254</td><td>×10⁹/L</td><td>150 – 400</td></tr>
    <tr><td>MCV</td><td>84</td><td>fL</td><td>80 – 100</td></tr>
    <tr><td>Haematocrit</td><td>38.9</td><td>%</td><td>40 – 52</td></tr></table>${STAMP}</div>`,
  'cxr-report.jpg': `<div class="sheet"><div class="hd"><b>Delta Radiology — Chest X-ray (PA view)</b><span class="muted">Report</span></div>
    <p class="muted">Patient: Ahmed Samir · MK-000001 · Requested by Dr. Hesham Nassar, Shams Cardiology Centre</p>
    <p><b>Findings.</b> Heart size within normal limits (cardiothoracic ratio 0.48). Lungs are clear. No pleural effusion.
    No focal consolidation. Mediastinum is not widened. Bony thorax unremarkable.</p>
    <p><b>Impression.</b> Normal chest radiograph.</p><p class="muted">Reported by: Dr. Y. Radwan (fictional)</p>${STAMP}</div>`,
};

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1100, height: 600 }, deviceScaleFactor: 1 });
  for (const [file, body] of Object.entries(PAGES)) {
    await p.setContent(`<!doctype html><meta charset="utf-8"><style>${CSS}</style>${body}`);
    const el = await p.$('.sheet');
    await el.screenshot({ path: path.join(OUT, file), type: 'jpeg', quality: 72 });
    console.log('wrote', file);
  }
  await b.close();
})();
