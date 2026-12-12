// Ma'ak patient app. Mobile-first. Sign in with email + password.
// Everything shown here comes from /api/me/*, which only ever returns the signed-in patient's
// released (finalised) record. Private clinician notes never reach this app.
import {
  t, lang, setLang, pick, api, session, useSession, html, raw, $, $$, fmtDate, fmtLong, fmtTime,
  fmtStamp, relDay, nameHtml, toast, msg, tag, openDialog, confirmDialog, showError, formData, formatCode, icon, demoAccounts, changePasswordDialog,
  bellButton, mediaThumbs, wireMedia, attachButton, wireAttach, money, typeKey, typeChip, typeMark, typeIcon, place, age, LOCALE, allergyText,
  allergyLine, codedName, placeActions, placeLinks, wireMaps } from '/shared.js';

// 'profile' is reached from the name in the header, not from a fifth tab (round three §2).
const TABS = ['home', 'record', 'share', 'clinics', 'notifications', 'profile'];

useSession('patient');
let TAB = 'home';
let ME = null;
let timer = null;
const view = () => $('#view');

// An older version installed a service worker; remove it so nothing stale is served.
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});

window.addEventListener('maak:signedout', () => { session.set(null); showLogin(); });
window.addEventListener('hashchange', () => { const h = location.hash.slice(2).split('?')[0]; if (TABS.includes(h) && session.get()) show(h); });
boot();

async function boot() {
  if (!session.get()) return showLogin();
  try {
    const me = await api('GET', '/api/auth/me');
    if (me.user.role !== 'patient') { session.set(null); return showLogin(); }
    shell(me);
  } catch (e) {
    if (e.offline) { document.body.innerHTML = msg('error', e.message).s; return; }
    showLogin();
  }
}


// Up to two letters for the avatar: first and last word of the name, in its own script.
function initials(name) {
  const w = String(name || '').split(/\s+/).filter(Boolean);
  return ((w[0] || '?')[0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
}

function langBtn() {
  return html`<button type="button" class="btn ghost lang-btn" id="lang" lang="${lang === 'ar' ? 'en' : 'ar'}">${icon.globe}${lang === 'ar' ? 'English' : 'العربية'}</button>`;
}

// ================================================================ sign in
// Signed out: go to the shared sign-in page ("Sign in as" patient / front desk / doctor).
function showLogin() {
  clearInterval(timer);
  location.replace('/signin/?as=patient');
}

// ================================================================ shell
function shell(me) {
  ME = me;
  $('#root').innerHTML = html`<a class="skip" href="#view">${t('skip')}</a>
    <header class="app-head">
      <span class="brand"><span class="mark" aria-hidden="true">معك</span><span class="sr-only">Ma'ak</span></span>
      <button type="button" class="who who-btn" id="who-btn" aria-label="${t('p.profile.open', { name: `${pick(me.patient.name, me.patient.name_ar)} ${me.patient.mrn}` })}"><b><bdi>${pick(me.patient.name, me.patient.name_ar)}</bdi></b><span class="small muted ltr">${me.patient.mrn}</span></button>
      ${bellButton(me.unread)}
      <details class="account" id="pmenu">
        <summary class="btn ghost" aria-label="${t('acct.menu')}"><span class="initials-sm" aria-hidden="true">${initials(pick(me.patient.name, me.patient.name_ar))}</span>${icon.down || ''}</summary>
        <div class="menu">
          ${langBtn()}
          <button type="button" class="btn ghost" id="chpw">${icon.key}${t('pw.change')}</button>
          <button type="button" class="btn ghost" id="out">${icon.logout}${t('signout')}</button>
        </div>
      </details>
    </header>
    <main id="view" tabindex="-1"></main>
    <nav class="tabs" aria-label="${t('p.sections')}">
      <a href="#/home" data-tab="home">${icon.home}<span>${t('p.tab.home')}</span></a>
      <a href="#/record" data-tab="record">${icon.file}<span>${t('p.tab.record')}</span></a>
      <a href="#/share" data-tab="share">${icon.shield}<span>${t('p.tab.share')}</span></a>
      <a href="#/clinics" data-tab="clinics">${icon.search}<span>${t('p.tab.clinics')}</span></a>
    </nav>`.s;
  $('.skip').onclick = (e) => { e.preventDefault(); view().focus(); };
  $('#who-btn').onclick = () => { if (location.hash === '#/profile') show('profile'); else location.hash = '#/profile'; };
  // The section headings on the record stick just under the header, whatever its height.
  const head = $('.app-head');
  const setHead = () => document.documentElement.style.setProperty('--head-h', `${head.offsetHeight}px`);
  setHead(); window.onresize = setHead;
  $('#lang').onclick = () => { setLang(lang === 'ar' ? 'en' : 'ar'); shell(ME); };
  const menu = $('#pmenu');
  if (!shell.wired) {
    shell.wired = true;
    document.addEventListener('click', (e) => { const m = $('#pmenu'); if (m && m.open && !m.contains(e.target)) m.open = false; });
  }
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { menu.open = false; $('summary', menu).focus(); } });
  $('#chpw').onclick = () => { menu.open = false; changePasswordDialog(); };
  $('#out').onclick = async () => {
    try { await api('POST', '/api/auth/logout'); } catch { /* ignore */ }
    session.set(null); location.hash = ''; showLogin();
  };
  const h = location.hash.slice(2).split('?')[0];
  show(TABS.includes(h) ? h : 'home', false);
}

async function show(tab, focus = true) {
  TAB = tab;
  clearInterval(timer); clearInterval(show.cd);
  $$('.tabs a').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const who = $('#who-btn'); if (who) { if (tab === 'profile') who.setAttribute('aria-current', 'page'); else who.removeAttribute('aria-current'); }
  try {
    if (tab === 'home') await viewHome();
    if (tab === 'record') await viewRecord();
    if (tab === 'share') await viewShare();
    if (tab === 'clinics') await viewClinics();
    if (tab === 'notifications') await viewNotifications();
    if (tab === 'profile') await viewProfile();
  } catch (e) { view().innerHTML = msg('error', e.message).s; }
  if (focus) { const h1 = $('#view h1') || view(); h1.setAttribute('tabindex', '-1'); h1.focus(); }
}

// ================================================================ HOME: actions, a month calendar, the selected day
// Actions first (on a phone they are what the patient came for), then a calendar marking appointments
// and follow-ups due; tapping a day filters the list under it.
async function viewHome() {
  document.title = `${t('p.tab.home')} — Ma'ak`;
  const [r, acc] = await Promise.all([api('GET', '/api/me/record'), api('GET', '/api/me/access')]);
  const home = r.patient.home_clinic || {};
  const events = [
    ...r.appointments.map((a) => ({ day: a.starts_at.slice(0, 10), kind: 'appt', a })),
    ...r.reminders.map((f) => ({ day: f.due_date, kind: 'fu', f })),
  ];
  if (!viewHome.month) viewHome.month = r.today.slice(0, 7);
  const sel = viewHome.day || '';
  const shown = sel ? events.filter((e) => e.day === sel) : events;
  const tel = (p) => (p || '').replace(/\s/g, '');
  view().innerHTML = html`
    <div class="page-head"><div><h1>${t('p.hello', { name: pick(r.patient.name, r.patient.name_ar).split(' ')[0] })}</h1><p class="sub">${t('sub.p.home')}</p></div></div>
    ${acc.requests.length ? html`<div class="msg warn" role="status" style="margin-bottom:1rem">${icon.bell}<div>${t('p.req.waiting', { n: acc.requests.length })}<br><a href="#/share">${t('p.req.review')}</a></div></div>` : ''}
    <nav class="actions" aria-label="${t('p.actions')}">
      <a class="action" href="#/share">${typeMark('visit', icon.share)}<span><b>${t('p.act.share')}</b><span class="small">${t('p.act.share.s')}</span></span></a>
      <a class="action" href="#/record?f=rx">${typeMark('rx')}<span><b>${t('p.act.rx')}</b><span class="small">${t('p.act.rx.s')}</span></span></a>
      <a class="action" href="tel:${tel(home.phone)}">${typeMark('lab', icon.phone)}<span><b>${t('p.act.book')}</b><span class="small">${t('p.act.book.s', { clinic: pick(home.name, home.name_ar) })}</span></span></a>
      <a class="action" href="#/clinics">${typeMark('img', icon.search)}<span><b>${t('p.act.clinics')}</b><span class="small">${t('p.act.clinics.s')}</span></span></a>
    </nav>
    <div class="home-grid">
      <section class="card" aria-labelledby="cal-h">${calendar(viewHome.month, events, sel, r.today)}</section>
      <section aria-labelledby="day-h">
        <div class="section-head"><h2 id="day-h">${sel ? fmtLong(sel) : t('p.coming')}</h2>
          ${sel ? html`<button type="button" class="btn small" id="day-all">${t('p.showall')}</button>` : ''}</div>
        ${shown.length ? html`<ul class="plain day-list">${shown.map((e) => (e.kind === 'appt' ? html`<li class="list-row">${typeMark('visit', icon.calendar)}
          <span class="main"><b>${fmtLong(e.a.starts_at)} · <span class="num">${fmtTime(e.a.starts_at)}</span></b>
          <span class="small">${pick(e.a.doctor_name, e.a.doctor_name_ar)} — ${pick(e.a.clinic_name, e.a.clinic_name_ar)}${place(e.a) ? ` · ${place(e.a)}` : ''}</span>
          <span class="small">${relDay(e.day, r.today)}${e.a.status === 'checked_in' ? ` · ${t('appt.checked_in')}` : ''}${e.a.reason ? ` · ${e.a.reason}` : ''}</span></span></li>`
    : html`<li class="list-row">${typeMark('lab', icon.bell)}
          <span class="main"><b>${t('p.fu.text', { date: fmtLong(e.f.due_date), doctor: pick(e.f.doctor_name, e.f.doctor_name_ar), clinic: pick(e.f.clinic_name, e.f.clinic_name_ar) })}</b>
          <span class="small">${e.f.due_date < r.today ? tag('overdue', t('fu.overdue'), icon.alert) : tag('due', relDay(e.f.due_date, r.today), icon.clock)}${e.f.reason ? ` · ${e.f.reason}` : ''}</span></span>
          <a class="btn small" href="tel:${tel(e.f.clinic_phone)}">${icon.phone}${t('p.call')}<span class="sr-only"> ${pick(e.f.clinic_name, e.f.clinic_name_ar)}</span></a></li>`))}</ul>`
    : html`<p class="card muted">${sel ? t('p.day.none') : t('p.upcoming.none')}</p>`}
      </section>
    </div>`.s;
  $$('[data-day]').forEach((b) => { b.onclick = () => { viewHome.day = viewHome.day === b.dataset.day ? '' : b.dataset.day; viewHome().then(() => { const x = $(`[data-day="${b.dataset.day}"]`); if (x) x.focus(); }); }; });
  $$('[data-month]').forEach((b) => { b.onclick = () => { viewHome.month = b.dataset.month; viewHome.day = ''; viewHome().then(() => ($(`[data-month="${b.dataset.month}"]`) || $('#cal-h')).focus()); }; });
  const all = $('#day-all'); if (all) all.onclick = () => { viewHome.day = ''; viewHome().then(() => $('#day-h').focus()); };
}

// A month grid. Days with an appointment or a follow-up carry a marker and say so in words.
function calendar(month, events, sel, today) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 1) % 7; // weeks start on Saturday, as on Egyptian calendars
  const pad = (n) => String(n).padStart(2, '0');
  const shift = (k) => { const d = new Date(y, m - 1 + k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  const names = Array.from({ length: 7 }, (_, i) => new Date(2026, 0, 3 + i).toLocaleDateString(LOCALE(), { weekday: 'short' })); // 3 Jan 2026 is a Saturday
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(html`<span class="cal-cell empty" aria-hidden="true"></span>`);
  for (let d = 1; d <= days; d++) {
    const day = `${month}-${pad(d)}`;
    const ev = events.filter((e) => e.day === day);
    const na = ev.filter((e) => e.kind === 'appt').length, nf = ev.length - na;
    const label = [fmtLong(day), na ? t('p.cal.appts', { n: na }) : '', nf ? t('p.cal.fu', { n: nf }) : ''].filter(Boolean).join(' — ');
    cells.push(html`<button type="button" class="cal-cell ${day === today ? 'today' : ''}" data-day="${day}" aria-pressed="${day === sel}" aria-label="${label}">
      <span>${d}</span><span class="cal-dots" aria-hidden="true">${na ? html`<i class="dot-appt"></i>` : ''}${nf ? html`<i class="dot-fu"></i>` : ''}</span></button>`);
  }
  return html`<div class="cal-head"><button type="button" class="btn small ghost flip" data-month="${shift(-1)}" aria-label="${t('p.cal.prev')}">${icon.left}</button>
      <h2 id="cal-h" tabindex="-1">${first.toLocaleDateString(LOCALE(), { month: 'long', year: 'numeric' })}</h2>
      <button type="button" class="btn small ghost flip" data-month="${shift(1)}" aria-label="${t('p.cal.next')}">${icon.right}</button></div>
    <div class="cal-grid"><div class="cal-names" aria-hidden="true">${names.map((n) => html`<span>${n}</span>`)}</div><div class="cal-days">${cells}</div></div>
    <p class="cal-key small muted"><span><i class="dot-appt"></i>${t('p.cal.k.appt')}</span><span><i class="dot-fu"></i>${t('p.cal.k.fu')}</span></p>`;
}

// ================================================================ RECORD: who I am, then my record grouped by type
// The filter lives in the address (#/record?f=lab), so a reload keeps it and it can be sent to someone.
const REC_TYPES = [['visits', 'visit'], ['rx', 'rx'], ['lab', 'lab'], ['imaging', 'imaging'], ['heart', 'ecg'], ['operation', 'operation']];
async function viewRecord() {
  document.title = `${t('p.tab.record')} — Ma'ak`;
  const r = await api('GET', '/api/me/record');
  const receipts = await api('GET', '/api/me/receipts').catch(() => []);
  const Q = new URLSearchParams(location.hash.split('?')[1] || '');
  const F = Q.get('f') || '';
  const S = Q.get('s') || '';
  const where = (v) => `${pick(v.clinic_name, v.clinic_name_ar)}${place(v) ? ` · ${place(v)}` : ''}`;
  // Two filters that combine: what kind of entry (type) and which specialty saw me (doctor's specialty).
  const specKey = (v) => String(v.doctor_specialty_id || v.doctor_specialty || 'other');
  const specs = [];
  for (const v of r.visits) { const k = specKey(v); const x = specs.find((s) => s.k === k); if (x) x.n++; else specs.push({ k, n: 1, label: pick(v.doctor_specialty || t('p.spec.other'), v.doctor_specialty_ar || v.doctor_specialty || t('p.spec.other')) }); }
  specs.sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  const href = (f, s) => { const q = new URLSearchParams(); if (f) q.set('f', f); if (s) q.set('s', s); const x = q.toString(); return `#/record${x ? `?${x}` : ''}`; };
  const allVisits = r.visits;
  r.visits = S ? allVisits.filter((v) => specKey(v) === S) : allVisits;
  const orders = r.visits.flatMap((v) => (v.orders || []).map((o) => ({ ...o, v })));
  const groupOf = (code) => (code === 'ecg' || code === 'echo' ? 'heart' : code);
  const items = {
    visits: r.visits,
    rx: r.visits.filter((v) => v.prescriptions.length),
    lab: orders.filter((o) => groupOf(o.type_code) === 'lab'),
    imaging: orders.filter((o) => groupOf(o.type_code) === 'imaging'),
    heart: orders.filter((o) => groupOf(o.type_code) === 'heart'),
    operation: orders.filter((o) => groupOf(o.type_code) === 'operation'),
  };
  const count = (k) => (k === 'rx' ? items.rx.reduce((n, v) => n + v.prescriptions.length, 0) : items[k].length);
  const groups = REC_TYPES.filter(([k]) => (F ? k === F : count(k) > 0));
  const orderCard = (o) => html`<div class="order t-${typeKey(o.type_code)}">
    <div class="order-head">${typeChip(o.type_code, pick(o.type_label, o.type_label_ar))}<b>${o.name}${o.body_site ? ` — ${o.body_site}` : ''}</b>
      ${o.urgent ? tag('overdue', t('ord.urgent'), icon.alert) : ''}
      ${o.type_code === 'operation' ? '' : o.has_result ? tag('final', t('ord.resulted'), icon.check) : tag('due', t('ord.waiting'), icon.clock)}</div>
    <p class="small muted">${fmtDate(o.performed_on || o.ordered_on || o.v.visit_date)} · ${where(o.v)} · ${pick(o.v.doctor_name, o.v.doctor_name_ar)}</p>
    ${o.has_result ? html`<div class="result ${o.result_abnormal ? 'abnormal' : ''}">${o.result_abnormal ? html`<b>${t('res.abnormal')}.</b> ` : ''}${o.result_value ? html`<b><bdi>${o.result_value}</bdi></b>` : ''}${o.result_report ? html`<div dir="auto">${o.result_report}</div>` : ''}</div>` : ''}
    ${mediaThumbs(o.media, { removable: true })}
    ${o.type_code !== 'operation' ? html`<div style="margin-top:.4rem">${attachButton(o.order_id, t('p.addresult'))}</div>` : ''}
  </div>`;
  const visitCard = (v) => html`<article class="card visit" aria-labelledby="pv${v.visit_id}">
    <h3 id="pv${v.visit_id}">${fmtLong(v.visit_date)}</h3>
    <p class="small muted">${pick(v.doctor_name, v.doctor_name_ar)} · ${where(v)}</p>
    ${placeLinks(v, pick(v.clinic_name, v.clinic_name_ar))}
    ${v.diagnosis ? html`<p style="margin-top:.5rem"><b>${t('c.diagnosis')}:</b> <bdi>${v.diagnosis}</bdi></p>` : ''}
    ${v.shareable_summary ? html`<p style="margin-top:.4rem" dir="auto">${v.shareable_summary}</p>` : ''}
    ${vitalsP(v.vitals)}
    ${v.treatment_plan ? html`<p style="margin-top:.4rem"><b>${t('c.plan')}:</b> <bdi>${v.treatment_plan}</bdi></p>` : ''}
    ${(v.prescriptions.length || (v.orders || []).length) ? html`<p class="chips" style="margin-top:.6rem">
      ${v.prescriptions.length ? html`<a class="tchip t-rx" href="${href('rx', S)}">${typeIcon('rx')}${t('p.n.rx', { n: v.prescriptions.length })}</a>` : ''}
      ${(v.orders || []).map((o) => html`<a class="tchip t-${typeKey(o.type_code)}" href="${href(groupOf(o.type_code), S)}">${typeIcon(o.type_code)}${o.name}</a>`)}</p>` : ''}
    ${(v.referrals || []).map((x) => html`<p class="small" style="margin-top:.5rem"><b>${t('ref.h')}:</b> ${pick(x.specialty, x.specialty_ar)} — <bdi>${x.reason}</bdi></p>`)}
    ${v.follow_up_due ? html`<p class="small" style="margin-top:.6rem"><b>${t('c.followup')}:</b> ${fmtDate(v.follow_up_due)}</p>` : ''}
  </article>`;
  const rxCard = (v) => html`<article class="card visit t-rx order" aria-labelledby="rx${v.visit_id}">
    <h3 id="rx${v.visit_id}">${fmtLong(v.visit_date)}</h3><p class="small muted">${pick(v.doctor_name, v.doctor_name_ar)} · ${where(v)}</p>
    <ul class="rx-list">${v.prescriptions.map((x) => html`<li><b><bdi>${x.drug}</bdi></b> ${x.dose ? html`— <bdi>${x.dose}</bdi>` : ''}
      <div class="small">${[x.route ? t(`route.${x.route}`) : '', x.frequency, x.duration].filter(Boolean).map((s, i) => html`${i ? ' · ' : ''}<bdi>${s}</bdi>`)}</div>
      ${x.instructions ? html`<div class="small muted" dir="auto">${x.instructions}</div>` : ''}</li>`)}</ul>
    <button type="button" class="btn small" data-print="${v.visit_id}" style="margin-top:.6rem">${icon.print}${t('rx.print')}</button></article>`;
  view().innerHTML = html`
    <h1 class="sr-only">${t('p.tab.record')}</h1>
    <div class="rec-filters">
    <nav class="chips rec-filter" aria-label="${t('p.filter.type')}">
      <span class="filter-lbl small muted" aria-hidden="true">${t('p.filter.type')}</span>
      <a href="${href('', S)}" ${!F ? raw('aria-current="true"') : ''}>${icon.file}${t('filter.everything')}</a>
      ${REC_TYPES.map(([k, code]) => html`<a class="t-${typeKey(code)}" href="${href(k, S)}" ${F === k ? raw('aria-current="true"') : ''}>${typeIcon(code)}${t(`p.g.${k}`)} <span class="count">${count(k)}</span></a>`)}
    </nav>
    ${specs.length > 1 || S ? html`<nav class="chips rec-filter spec-filter" aria-label="${t('p.filter.spec')}">
      <span class="filter-lbl small muted" aria-hidden="true">${t('p.filter.spec')}</span>
      <a href="${href(F, '')}" ${!S ? raw('aria-current="true"') : ''}>${icon.users}${t('p.spec.all')} <span class="count">${allVisits.length}</span></a>
      ${specs.map((x) => html`<a href="${href(F, x.k)}" ${S === x.k ? raw('aria-current="true"') : ''}>${x.label} <span class="count">${x.n}</span></a>`)}
    </nav>` : ''}
    ${S || F ? html`<p class="small filter-now" role="status">${t('p.filter.now', { what: [F ? t(`p.g.${F}`) : '', S ? (specs.find((x) => x.k === S) || {}).label || '' : ''].filter(Boolean).join(' · ') })} <a href="#/record">${t('p.filter.clear')}</a></p>` : ''}
    </div>
    ${groups.map(([k, code]) => html`<section aria-labelledby="g-${k}">
      <div class="group-h t-${typeKey(code)}">${typeMark(code)}<h2 id="g-${k}">${t(`p.g.${k}`)}</h2><span class="count">${t('count.n', { n: count(k) })}</span></div>
      ${!count(k) ? html`<p class="card muted">${t('p.g.none')}</p>`
    : k === 'visits' ? html`<div class="rec-grid">${items.visits.map(visitCard)}</div>`
      : k === 'rx' ? html`<div class="rec-grid">${items.rx.map(rxCard)}</div>`
        : html`<div class="card">${items[k].map(orderCard)}</div>`}
    </section>`)}
    ${!groups.length ? html`<p class="card muted">${t('p.visits.none')}</p>` : ''}
    ${receipts.length && !F ? html`<section aria-labelledby="rc-h"><div class="group-h t-money">${typeMark('money')}<h2 id="rc-h">${t('p.receipts')}</h2><span class="count">${t('count.n', { n: receipts.length })}</span></div>
      <ul class="cards">${receipts.map((x) => html`<li class="card row"><div style="flex:1"><b>${money(x.amount)}</b> — ${pick(x.clinic_name, x.clinic_name_ar)}<div class="small muted"><span class="ltr">${x.number}</span> · ${fmtStamp(x.issued_local)}</div></div>
        <a class="btn small" href="/clinic/receipt.html?id=${x.receipt_id}&app=patient&lang=${lang}" target="_blank" rel="noopener">${icon.print}${t('print')}<span class="sr-only"> ${x.number}</span></a></li>`)}</ul></section>` : ''}
    <p class="rec-foot"><a class="btn" href="/patient/record.html?lang=${lang}" target="_blank" rel="noopener">${icon.download}${t('p.download')}</a></p>`.s;
  wireMedia(view(), { onRemoved: () => viewRecord() });
  wireAttach(view(), () => viewRecord());
  $$('[data-print]').forEach((b) => { b.onclick = () => window.open(`/clinic/print.html?visit=${b.dataset.print}&app=patient&lang=${lang}`, '_blank'); });
}

// ================================================================ PROFILE (round three §2): who I am, and my clinical profile
// Read-only for the patient: clinicians record the profile. The coded lists come first; what was typed
// before them is shown under each, labelled, so nothing is hidden and nothing is re-interpreted.
async function viewProfile() {
  document.title = `${t('p.profile.h')} — Ma'ak`;
  const r = await api('GET', '/api/me/record');
  const p = r.patient; const home = p.home_clinic || {};
  const prof = r.profile || {};
  const c = prof.coded || { allergies: [], conditions: [], medications: [] };
  const legacy = (text) => (text ? html`<p class="small legacy"><span class="muted">${t('coded.legacy')}:</span> ${text}</p>` : '');
  const list = (items, fn) => (items.length ? html`<ul class="coded-list">${items.map((x) => html`<li class="${x.active === false ? 'past' : ''}"><span class="ci-main">${fn(x)}${x.active === false ? html` <span class="tag neutral">${t('coded.past')}</span>` : ''}</span></li>`)}</ul>` : '');
  view().innerHTML = html`
    <div class="page-head"><div><h1>${t('p.profile.h')}</h1><p class="sub">${t('p.profile.lead')}</p></div></div>
    <section class="card who-card" aria-labelledby="me-h">
      <div class="who-top"><span class="initials-lg" aria-hidden="true">${(pick(p.name, p.name_ar) || '?').trim()[0]}</span>
        <div><h2 id="me-h">${p.name}${p.name_ar ? html` · <span lang="ar" dir="rtl">${p.name_ar}</span>` : ''}</h2>
          <p class="small muted">${[p.date_of_birth ? t('age.years', { n: age(p.date_of_birth) }) : '', p.sex ? t(`sex.${p.sex}`) : ''].filter(Boolean).join(' · ')}</p></div></div>
      <dl class="kv who-kv">
        <dt>${t('p.mrn')}</dt><dd class="ltr">${p.mrn}</dd>
        <dt>${t('nid')}</dt><dd>${p.national_id ? html`<span class="ltr">${p.national_id}</span>` : html`<span class="muted">${t('none.recorded')}</span>`}</dd>
        <dt>${t('dob')}</dt><dd>${p.date_of_birth ? fmtDate(p.date_of_birth) : t('none.recorded')}</dd>
        <dt>${t('phone')}</dt><dd class="ltr">${p.phone}</dd>
        <dt>${t('home.clinic')}</dt><dd>${pick(home.name, home.name_ar)}${place(home) ? html`<div class="small muted">${place(home)}</div>` : ''}
          ${placeActions(home, pick(home.name, home.name_ar), 'pf-home')}</dd>
      </dl>
    </section>
    <section class="card" aria-labelledby="pp-h">
      <h2 id="pp-h">${t('profile.h')}</h2>
      <div class="coded-block"><h3>${t('profile.allergies')}</h3>
        ${c.allergies.length ? html`<ul class="coded-list">${c.allergies.map((a) => html`<li><span class="ci-main">${allergyLine(a)}</span></li>`)}</ul>` : html`<p class="small">${prof.allergies ? '' : allergyText(prof)}</p>`}
        ${legacy(prof.allergies)}</div>
      <div class="coded-block"><h3>${t('profile.chronic')}</h3>
        ${list(c.conditions || [], (x) => html`${codedName(x)}${x.since ? html` <span class="small muted">${t('coded.since.v', { v: x.since })}</span>` : ''}`)}
        ${!(c.conditions || []).length && !prof.chronic_conditions ? html`<p class="small muted">${t('none.recorded')}</p>` : ''}${legacy(prof.chronic_conditions)}</div>
      <div class="coded-block"><h3>${t('profile.meds')}</h3>
        ${list(c.medications || [], (x) => html`${x.trade_name ? String(x.trade_name).replace(/\s+\d.*$/, '') : codedName(x)}${x.dose || x.frequency ? html` <span class="small">${[x.dose, x.frequency].filter(Boolean).join(', ')}</span>` : ''}`)}
        ${!(c.medications || []).length && !prof.current_medications ? html`<p class="small muted">${t('none.recorded')}</p>` : ''}${legacy(prof.current_medications)}</div>
      ${prof.medical_history ? html`<div class="coded-block"><h3>${t('profile.history')}</h3><p class="small">${prof.medical_history}</p></div>` : ''}
      <p class="small muted" style="margin-top:.8rem">${t('p.profile.who')}</p>
    </section>`.s;
  wireMaps(view());
}

// ================================================================ SHARE: code, requests, clinics with access, log
async function viewShare() {
  document.title = `${t('p.tab.share')} — Ma'ak`;
  const a = await api('GET', '/api/me/access');
  clearInterval(show.cd);
  const sig = JSON.stringify([a.code && a.code.code_id, a.requests.map((q) => q.request_id), a.clinics.map((c) => c.clinic_id)]);
  view().innerHTML = html`
    <div class="page-head"><div><h1>${t('p.tab.share')}</h1><p class="sub">${t('p.share.lead')}</p></div></div>

    ${a.requests.length ? html`<section aria-labelledby="rq-h">
      <h2 id="rq-h" class="section-title">${icon.bell} ${t('p.req.h')}</h2>
      ${a.requests.map((q) => html`<article class="card request" aria-labelledby="rq${q.request_id}">
        <h3 id="rq${q.request_id}">${pick(q.clinic_name, q.clinic_name_ar)}</h3>
        <p class="small muted">${place(q) ? `${place(q)} · ` : ''}${t('p.req.asked', { who: q.requested_by || '', when: fmtStamp(q.requested_at) })}</p>${placeLinks(q, pick(q.clinic_name, q.clinic_name_ar))}
        <p style="margin:.6rem 0">${t('p.req.explain')}</p>
        <div class="row"><button type="button" class="btn primary big" data-approve="${q.request_id}">${icon.check}${t('p.approve')}</button>
          <button type="button" class="btn big" data-reject="${q.request_id}">${icon.x}${t('p.reject')}</button></div>
      </article>`)}
    </section>` : ''}

    <section class="card" aria-labelledby="code-h" style="margin-top:1rem">
      <h2 id="code-h">${icon.key} ${t('p.code.h')}</h2>
      <div id="code-box" aria-live="polite">${a.code ? codeBox(a.code) : html`<p style="margin:.5rem 0 1rem">${t('p.code.lead')}</p>`}</div>
      <div class="row">
        <button type="button" class="btn ${a.code ? '' : 'primary big'}" id="gen">${a.code ? t('p.code.new') : t('p.code.gen')}</button>
        ${a.code ? html`<button type="button" class="btn danger" id="cancel-code">${t('p.code.cancel')}</button>` : ''}
      </div>
    </section>

    <section aria-labelledby="cl-h">
      <h2 id="cl-h" class="section-title">${icon.shield} ${t('p.clinics.h')}</h2>
      ${a.home && !a.home.revoked_at && !a.clinics.some((c) => c.clinic_id === a.home.clinic_id) ? html`<article class="card home-clinic">
        <div class="row"><div style="flex:1"><b>${pick(a.home.clinic_name, a.home.clinic_name_ar)}</b> ${tag('active', t('p.home.tag'))}
          <div class="small muted">${place(a.home) || ''}</div>${placeLinks(a.home, pick(a.home.clinic_name, a.home.clinic_name_ar))}
          <p class="small" style="margin-top:.3rem">${t('p.home.sees')}</p></div>
        <button type="button" class="btn danger" data-revoke="${a.home.clinic_id}" data-home="1" data-name="${pick(a.home.clinic_name, a.home.clinic_name_ar)}">${t('p.revoke')}<span class="sr-only"> — ${pick(a.home.clinic_name, a.home.clinic_name_ar)}</span></button></div>
      </article>` : ''}
      ${a.home && a.home.revoked_at ? html`<p class="card small muted">${icon.lock} ${t('p.home.revoked', { clinic: pick(a.home.clinic_name, a.home.clinic_name_ar), date: fmtStamp(a.home.revoked_at) })}</p>` : ''}
      ${a.clinics.length ? a.clinics.map((c) => html`<article class="card">
        <div class="row"><div style="flex:1"><b>${pick(c.clinic_name, c.clinic_name_ar)}</b><div class="small muted">${place(c) ? `${place(c)} · ` : ''}${t('p.since', { date: fmtStamp(c.granted_at) })}</div>${placeLinks(c, pick(c.clinic_name, c.clinic_name_ar))}
          <div class="small">${grantCats(c).length === SCOPES.length ? t('p.scope.all') : t('p.scope.part', { list: grantCats(c).map((x) => t(`scope.${x}`)).join(t('list.sep')) })}</div></div>
        <button type="button" class="btn danger" data-revoke="${c.clinic_id}" data-name="${pick(c.clinic_name, c.clinic_name_ar)}">${t('p.revoke')}<span class="sr-only"> — ${pick(c.clinic_name, c.clinic_name_ar)}</span></button></div>
        <details style="margin-top:.6rem"><summary class="btn small">${t('p.scope.h')}<span class="sr-only"> — ${pick(c.clinic_name, c.clinic_name_ar)}</span></summary>
          <form class="stack scope-f" data-grant="${c.grant_id}" style="margin-top:.6rem">
            <fieldset><legend>${t('p.scope.lead')}</legend>
            ${SCOPES.map((x) => html`<label class="check"><input type="checkbox" name="cat" value="${x}" ${grantCats(c).includes(x) ? raw('checked') : ''}> ${t(`scope.${x}`)}</label>`)}
            </fieldset><p class="small muted">${t('p.scope.note')}</p><div class="scope-err" aria-live="polite"></div>
            <div><button type="submit" class="btn primary small">${t('save')}</button></div></form></details>
      </article>`) : html`<p class="card muted">${t('p.clinics.none')}</p>`}
      <p class="small muted" style="margin-top:.5rem">${t('p.clinics.note')}</p>
    </section>

    ${a.history.length ? html`<section aria-labelledby="hi-h"><h2 id="hi-h" class="section-title">${t('p.history')}</h2>
      <ul class="cards">${a.history.map((h) => html`<li class="card small">${pick(h.clinic_name, h.clinic_name_ar)} — ${h.revoked_at ? html`${tag('revoked', t('req.revoked'))} ${fmtStamp(h.revoked_at)}` : html`${tag('rejected', t('req.rejected'))} ${fmtStamp(h.granted_at)}`}</li>`)}</ul></section>` : ''}

    <section aria-labelledby="log-h">
      <h2 id="log-h" class="section-title">${icon.eye} ${t('p.log.h')}</h2>
      ${a.log.length ? html`<ul class="cards log">${a.log.map((l) => html`<li class="card small"><b>${fmtStamp(l.at)}</b> — ${t(`log.${l.action}`, { clinic: pick(l.clinic_name, l.clinic_name_ar), who: l.by_name || t('p.someone') })}</li>`)}</ul>`
    : html`<p class="card muted">${t('p.log.none')}</p>`}
    </section>`.s;

  $$('.scope-f').forEach((f) => { f.onsubmit = async (ev) => {
    ev.preventDefault();
    const cats = $$('input[name=cat]:checked', f).map((x) => x.value);
    if (!cats.length) { showError($('.scope-err', f), new Error(t('p.scope.none'))); return; }
    try { await api('PUT', `/api/me/grants/${f.dataset.grant}/scope`, { categories: cats }); toast(t('p.scope.saved')); viewShare(); } catch (e) { showError($('.scope-err', f), e); }
  }; });
  $('#gen').onclick = async () => {
    try { await api('POST', '/api/me/codes'); await viewShare(); const c = $('#the-code'); if (c) c.focus(); } catch (e) { toast(e.message); }
  };
  if ($('#cancel-code')) $('#cancel-code').onclick = async () => { await api('POST', `/api/me/codes/${a.code.code_id}/cancel`); toast(t('p.code.cancelled')); viewShare(); };
  $$('[data-approve]').forEach((b) => { b.onclick = () => decide(b.dataset.approve, true, a); });
  $$('[data-reject]').forEach((b) => { b.onclick = () => decide(b.dataset.reject, false, a); });
  $$('[data-revoke]').forEach((b) => {
    b.onclick = async () => {
      const ok = await confirmDialog({ title: t('p.revoke.h', { clinic: b.dataset.name }), text: t(b.dataset.home ? 'p.home.revoke.text' : 'p.revoke.text'), ok: t('p.revoke'), danger: true });
      if (!ok) return;
      try { await api('POST', `/api/me/access/${b.dataset.revoke}/revoke`); toast(t('p.revoked', { clinic: b.dataset.name })); viewShare(); } catch (e) { toast(e.message); }
    };
  });

  // Countdown for the active code; look for new requests every few seconds while this tab is open.
  if (a.code) {
    let left = a.code.seconds_left;
    const tick = () => {
      const el = $('#code-left');
      if (!el) return;
      if (left <= 0) { el.textContent = t('p.code.expired'); return; }
      const m = Math.floor(left / 60), s = String(left % 60).padStart(2, '0');
      el.textContent = t('p.code.left', { time: `${m}:${s}` });
      if (left % 60 === 0) $('#code-left-sr').textContent = t('p.code.left.sr', { n: Math.ceil(left / 60) });
    };
    tick();
    const cd = setInterval(() => { left -= 1; tick(); if (left <= 0) { clearInterval(cd); if (TAB === 'share') viewShare(); } }, 1000);
    show.cd = cd;
  }
  clearInterval(timer);
  timer = setInterval(async () => {
    if (TAB !== 'share' || document.visibilityState !== 'visible' || $('#dlg').open) return;
    const now = await api('GET', '/api/me/access').catch(() => null);
    if (!now) return;
    const s2 = JSON.stringify([now.code && now.code.code_id, now.requests.map((q) => q.request_id), now.clinics.map((c) => c.clinic_id)]);
    if (s2 !== sig) { await viewShare(); if (now.requests.length) toast(t('p.req.new')); }
  }, 4000);
}

function codeBox(c) {
  return html`<p style="margin:.5rem 0">${t('p.code.show')}</p>
    <p class="the-code" id="the-code" tabindex="-1" dir="ltr" aria-label="${t('p.code.sr', { code: c.code.split('').join(' ') })}">${formatCode(c.code)}</p>
    <p class="muted" id="code-left" aria-hidden="true"></p><p class="sr-only" id="code-left-sr" aria-live="polite"></p>
    <p class="small muted">${t('p.code.once')}</p>`;
}

async function decide(id, approve, a) {
  const q = a.requests.find((x) => x.request_id === Number(id));
  const name = pick(q.clinic_name, q.clinic_name_ar);
  let categories = [];
  if (approve) {
    categories = await chooseScope(name);
    if (!categories) return;
  }
  try {
    await api('POST', `/api/me/requests/${id}`, approve ? { approve: true, categories } : { approve: false });
    toast(approve ? t('p.approved', { clinic: name }) : t('p.rejected', { clinic: name }));
    viewShare();
  } catch (e) { toast(e.message); }
}

// Approval names what is shared. Every box starts unticked; Approve stays off until one is ticked.
function chooseScope(name) {
  return new Promise((resolve) => {
    let answer = null;
    const dlg = openDialog({
      title: t('p.approve.h', { clinic: name }),
      body: html`<p>${t('p.approve.text', { clinic: name })}</p>
        <fieldset class="stack" id="ap-cats"><legend class="small">${t('p.approve.legend', { clinic: name })}</legend>
          ${SCOPES.map((x) => html`<label class="check"><input type="checkbox" name="ap-cat" value="${x}"> ${t(`scope.${x}`)}</label>`)}
        </fieldset>
        <p class="small" id="ap-count" aria-live="polite"></p>
        <p id="ap-what"></p>`,
      foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="button" class="btn primary" id="dlg-ok" disabled>${icon.check}${t('p.approve')}</button>`,
      onClose: () => resolve(answer),
    });
    const picked = () => $$('input[name=ap-cat]:checked', dlg).map((x) => x.value);
    const update = () => {
      const c = picked();
      $('#ap-count', dlg).textContent = t('p.approve.count', { n: c.length, total: SCOPES.length });
      $('#ap-what', dlg).textContent = c.length
        ? t('p.approve.what', { clinic: name, list: c.map((x) => t(`scope.${x}`)).join(t('list.sep')) })
        : t('p.approve.pick');
      $('#dlg-ok', dlg).disabled = !c.length;
    };
    $$('input[name=ap-cat]', dlg).forEach((x) => { x.onchange = update; });
    update();
    $('#dlg-ok', dlg).onclick = () => { const c = picked(); if (!c.length) return; answer = c; dlg.close(); };
  });
}

// What a grant shares, in display order. 'all', and an old grant with no scope rows, share everything.
const grantCats = (c) => (c.scope_mode === 'all' || (c.scope_mode !== 'selected' && !(c.scope || []).length)
  ? SCOPES : SCOPES.filter((x) => (c.scope || []).includes(x)));

const SCOPES = ['visits', 'prescriptions', 'orders', 'results', 'profile'];
const vitalsP = (v) => (v ? html`<p class="small" style="margin-top:.5rem"><b>${t('vit.h')}:</b>
  ${[v.bp_systolic ? `${t('vit.bp')} ${v.bp_systolic}/${v.bp_diastolic || '?'}` : '', v.pulse ? `${t('vit.pulse')} ${v.pulse}` : '', v.temp_c ? `${t('vit.temp')} \u2066${v.temp_c} °C\u2069` : '',
    v.weight_kg ? `${t('vit.weight')} ${v.weight_kg} ${t('unit.kg')}` : ''].filter(Boolean).join(' · ')}</p>` : '');

// ================================================================ CLINICS: browse by specialty (US-9.3)
async function viewClinics() {
  document.title = `${t('p.tab.clinics')} — Ma'ak`;
  const sel = viewClinics.spec || '';
  const list = await api('GET', `/api/clinics${sel ? `?specialty=${sel}` : ''}`);
  view().innerHTML = html`<div class="page-head"><div><h1>${t('p.clinics.find')}</h1><p class="sub">${t('p.clinics.lead')}</p></div></div>
    <div class="field" style="margin:1rem 0"><label for="spec">${t('set.spec')}</label>
      <select id="spec"><option value="">${t('p.clinics.all')}</option>${ME.lists.specialties.map((x) => html`<option value="${x.specialty_id}" ${String(x.specialty_id) === String(sel) ? raw('selected') : ''}>${pick(x.label, x.label_ar)}</option>`)}</select></div>
    <p class="sr-only" role="status">${t('p.clinics.count', { n: list.length })}</p>
    ${list.length ? html`<ul class="cards">${list.map((c) => html`<li class="card clinic-card">
      <h2 style="font-size:1.1rem">${c.name}${c.name_ar ? html` · <span lang="ar" dir="rtl" class="name-ar">${c.name_ar}</span>` : ''}</h2>
      ${c.specialty ? html`<p class="small"><b>${pick(c.specialty, c.specialty_ar)}</b>${c.facility_type ? html` · ${t(`ft.${c.facility_type}`)}` : ''}</p>` : ''}
      ${place(c) ? html`<p class="small muted">${place(c)}</p>` : ''}
      ${c.phone ? html`<p class="small"><a class="ltr" href="tel:${c.phone.replace(/\s/g, '')}">${c.phone}</a></p>` : ''}
      ${c.doctors.length ? html`<ul class="small" style="margin:.4rem 0 0;padding-inline-start:1.1rem">${c.doctors.map((d) => html`<li>${pick(d.name, d.name_ar)}${d.specialty ? ` — ${pick(d.specialty, d.specialty_ar)}` : ''}</li>`)}</ul>` : ''}
      ${placeActions(c, pick(c.name, c.name_ar), `cl-${c.clinic_id}`)}
    </li>`)}</ul>
    <p class="small muted">${t('map.privacy')}</p>` : html`<p class="card muted">${t('p.clinics.nomatch')}</p>`}`.s;
  wireMaps(view());
  $('#spec').onchange = (e) => { viewClinics.spec = e.target.value; viewClinics().then(() => $('#spec').focus()); };
}

// ================================================================ NOTIFICATIONS (US-4.4)
async function viewNotifications() {
  document.title = `${t('notif.h')} — Ma'ak`;
  const n = await api('GET', '/api/me/notifications');
  view().innerHTML = html`<div class="page-head"><div><h1>${t('notif.h')}</h1><p class="sub">${t('sub.notif')}</p></div></div>
    ${n.unread ? html`<p style="margin:.6rem 0"><button class="btn" id="n-all" type="button">${icon.check}${t('notif.readall')}</button></p>` : ''}
    ${n.items.length ? html`<div class="card">${n.items.map((x) => html`<div class="notif ${x.read ? 'read' : 'unread'}"><span class="dot" aria-hidden="true"></span>
      <div style="flex:1"><b>${pick(x.title, x.title_ar)}</b>${!x.read ? html`<span class="sr-only"> (${t('notif.new')})</span>` : ''}
      ${x.body ? html`<div>${pick(x.body, x.body_ar)}</div>` : ''}<div class="small muted">${fmtStamp(x.created_local)}</div>
      ${x.link ? html`<a class="small" href="${x.link}" data-read="${x.notification_id}">${t('notif.open')}</a>` : ''}</div></div>`)}</div>`
    : html`<p class="card muted">${t('notif.none')}</p>`}`.s;
  const refreshBell = async () => { const m = await api('GET', '/api/me/notifications'); const b = $('.bell'); if (b) b.outerHTML = bellButton(m.unread).s; };
  if ($('#n-all')) $('#n-all').onclick = async () => { await api('POST', '/api/me/notifications/read-all'); await viewNotifications(); refreshBell(); };
  $$('[data-read]').forEach((a) => { a.onclick = () => { api('POST', `/api/me/notifications/${a.dataset.read}/read`).then(refreshBell).catch(() => {}); }; });
}
