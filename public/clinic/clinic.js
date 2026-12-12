// Ma'ak clinic app: front desk (assistant) and doctors. Desktop-first.
// Permissions come from the signed-in account on the server; hiding a button here is only convenience.
import {
  t, lang, setLang, pick, api, session, useSession, html, raw, $, $$, ymd, addDays, daysBetween, fmtDate, fmtLong,
  fmtTime, fmtStamp, relDay, age, nameHtml, toast, msg, tag, openDialog, confirmDialog, showError, formData, icon, demoAccounts, changePasswordDialog, bellButton,
  typeKey, typeIcon, typeMark, place, allergyStatus, allergyText, allergyBanner, allergyLine, codedName, picker } from '/shared.js';
import * as more from '/clinic/more.js';
const moreViews = more; // `more` is also a local name in apptActions

useSession('clinic');
let ME = null;          // { user, clinic: {…, doctors}, lists }
const main = () => $('#main');
const isDoctor = () => ME && ME.user.role === 'doctor';
// Clinic administrator: a flag beside the role (round four §2), read from the server's /api/auth/me.
const isAdmin = () => !!(ME && ME.clinic_admin);

// Three navigation sets (round four §3). Nothing appears for a role the database would refuse it.
// Doctor: clinical. Front desk: administrative. Clinic administrator: business, as its own section.
const NAV = {
  doctor: [['home', 'grid', 'nav.home'], ['today', 'calendar', 'nav.today'], ['patients', 'users', 'nav.mypatients'],
    ['consultations', 'stethoscope', 'nav.consults'], ['prefs', 'settings', 'nav.prefs'], ['results', 'flask', 'nav.myresults'], ['followups', 'phone', 'nav.myfollowups'], ['access', 'key', 'nav.access']],
  assistant: [['home', 'grid', 'nav.home'], ['today', 'calendar', 'nav.today'], ['patients', 'users', 'nav.patients'], ['checkin', 'walk', 'nav.checkin'],
    ['fees', 'receipt', 'nav.fees.desk'], ['followups', 'phone', 'nav.calls'], ['access', 'key', 'nav.requests'], ['results', 'file', 'nav.paper']],
  admin: [['staff', 'users', 'nav.staff'], ['fees-setup', 'money', 'nav.feesetup'], ['reports', 'chart', 'nav.reports.takings'], ['clinic', 'settings', 'nav.clinicprofile']],
};
const navLink = ([key, ic, label]) => html`<a href="#/${key}" data-nav="${key}">${icon[ic]}${t(label)}</a>`;
// Screens every staff member may open whatever their menu: a patient's record, a consultation, notifications.
const ALWAYS = ['patient', 'consult', 'visit', 'notifications', 'me', 'patients'];
const allowedHere = (key) => ALWAYS.includes(key) || NAV[isDoctor() ? 'doctor' : 'assistant'].some((n) => n[0] === key)
  || (isAdmin() && NAV.admin.some((n) => n[0] === key)) || (isAdmin() && key === 'fees');
// The signed-in person's name in the current language: a doctor's Arabic name comes from the doctor row.
const myName = () => {
  const doc = ME && ME.user.doctor_id ? ((ME.clinic && ME.clinic.doctors) || []).find((d) => d.doctor_id === ME.user.doctor_id) : null;
  return doc ? pick(doc.name, doc.name_ar) : ME.user.display_name;
};
more.init({ myName, isAdmin, main: () => $('#main'), me: () => ME, route: () => route(), setTitle: (s) => setTitle(s), isDoctor,
  reloadMe: async () => { ME = await api('GET', '/api/auth/me'); }, rerender: () => showApp(), refreshBell });
async function refreshBell() {
  try { const n = await api('GET', '/api/me/notifications'); const b = $('.bell'); if (b) b.outerHTML = bellButton(n.unread).s; } catch { /* ignore */ }
}

// ================================================================ boot
window.addEventListener('maak:signedout', () => { session.set(null); ME = null; showLogin(); });
window.addEventListener('hashchange', route);
boot();

async function boot() {
  if (!session.get()) return showLogin();
  try {
    ME = await api('GET', '/api/auth/me');
    if (ME.user.role === 'patient') { session.set(null); return showLogin(); }
    showApp();
  } catch (e) {
    if (e.offline) { document.body.innerHTML = msg('error', e.message).s; return; }
    showLogin();
  }
}

// "Dr. Hesham Fawzy" → "HF"; Arabic names work the same way.
function initials(name) {
  const w = String(name || '').replace(/^(dr\.?|د\.)\s*/i, '').split(/\s+/).filter(Boolean);
  return ((w[0] || '?')[0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
}

function langButton() {
  return html`<button type="button" class="btn ghost lang-btn" id="lang" lang="${lang === 'ar' ? 'en' : 'ar'}">${icon.globe}${lang === 'ar' ? 'English' : 'العربية'}</button>`;
}
function wireLang(rerender) {
  const b = $('#lang');
  if (b) b.onclick = () => { setLang(lang === 'ar' ? 'en' : 'ar'); rerender(); };
}

// ================================================================ sign in
// Signed out: go to the shared sign-in page ("Sign in as" patient / front desk / doctor).
function showLogin() {
  clearInterval(route.timer);
  location.replace('/signin/');
}

// ================================================================ shell
function showApp() {
  $('#login').hidden = true;
  $('#login').innerHTML = '';
  const app = $('#app');
  app.hidden = false;
  const c = ME.clinic;
  const doc = ME.user.doctor_id ? (c.doctors || []).find((d) => d.doctor_id === ME.user.doctor_id) : null;
  const sp = doc && doc.specialty_id ? (ME.lists.specialties || []).find((x) => x.specialty_id === doc.specialty_id) : null;
  const spec = sp ? pick(sp.label, sp.label_ar) : (doc && doc.specialty) || t(`role.${ME.user.role}`);
  const ini = initials(ME.user.display_name);
  app.innerHTML = html`<a class="skip" href="#main">${t('skip')}</a>
    <div class="shell">
      <aside class="side">
        <div class="brand-block"><a class="brand" href="#/home"><span class="mark" aria-hidden="true">معك</span><span>Ma'ak</span></a>
          <span class="role">${t(isDoctor() ? 'portal.doctor' : 'portal.desk')}</span></div>
        <div class="user-card"><span class="initials" aria-hidden="true">${ini}</span><div><b>${myName()}</b><span class="small">${spec}</span></div></div>
        <nav aria-label="${t(isDoctor() ? 'nav.label.doctor' : 'nav.label.desk')}">
          ${NAV[isDoctor() ? 'doctor' : 'assistant'].map(navLink)}
        </nav>
        ${isAdmin() ? html`<nav class="nav-admin" aria-labelledby="nav-admin-h"><p class="nav-sec" id="nav-admin-h">${icon.settings}${t('nav.admin')}</p>
          ${NAV.admin.map(navLink)}
        </nav>` : ''}
        <div class="side-foot"><button class="btn ghost" id="logout" type="button">${icon.logout}${t('signout')}</button></div>
      </aside>
      <div class="app-col">
        <header class="topbar">
          <span class="clinic-name">${pick(c.name, c.name_ar)}</span>
          <span class="spacer"></span>
          ${langButton()}
          ${bellButton(ME.unread)}
          <details class="account" id="acct">
            <summary class="btn ghost" aria-label="${t('acct.menu')}"><span class="initials-sm" aria-hidden="true">${ini}</span><span class="account-name">${myName()}</span>${icon.down || ''}</summary>
            <div class="menu">
              <div class="who"><b>${myName()}</b><div class="small muted">${t(`role.${ME.user.role}`)} · ${spec}</div></div>
              <a class="btn ghost" href="#/me">${icon.users}${t('set.me')}</a>
              <button class="btn ghost" id="chpw" type="button">${icon.key}${t('pw.change')}</button>
            </div>
          </details>
        </header>
        <main id="main" tabindex="-1"></main>
      </div>
    </div>`.s;
  const acct = $('#acct');
  document.addEventListener('click', (e) => { if (acct.open && !acct.contains(e.target)) acct.open = false; });
  acct.addEventListener('keydown', (e) => { if (e.key === 'Escape' && acct.open) { acct.open = false; $('summary', acct).focus(); } });
  $('.skip').onclick = (e) => { e.preventDefault(); main().focus(); };
  wireLang(() => { showApp(); });
  $('#chpw').onclick = () => { acct.open = false; changePasswordDialog(); };
  $('#logout').onclick = async () => {
    try { await api('POST', '/api/auth/logout'); } catch { /* ignore */ }
    session.set(null); ME = null; location.hash = ''; showLogin();
  };
  current = '';
  route();
}

let current = '';
async function route() {
  if (!ME) return;
  const h = location.hash.replace(/^#\/?/, '') || 'home';
  const [path, qs] = h.split('?');
  const q = new URLSearchParams(qs || '');
  const parts = path.split('/');
  const section = { patient: 'patients', consult: 'patients', visit: 'patients' }[parts[0]] || parts[0];
  $$('.side a[data-nav]').forEach((a) => (a.dataset.nav === section ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const focusMain = current !== h;
  current = h;
  clearInterval(route.timer);
  try {
    if (parts[0] === 'settings') { location.hash = isAdmin() ? '#/clinic' : '#/me'; return; } // the old "Clinic & staff" link
    if (!allowedHere(parts[0])) { location.hash = '#/home'; return; }
    if (parts[0] === 'home') await more.viewDashboard();
    else if (parts[0] === 'results') await more.viewResults(q);
    else if (parts[0] === 'consultations') await more.viewConsultations(q);
    else if (parts[0] === 'checkin') await viewCheckin();
    else if (parts[0] === 'fees') await more.viewFees(q);
    else if (parts[0] === 'reports') await more.viewReports(q);
    else if (parts[0] === 'staff') await more.viewStaff();
    else if (parts[0] === 'fees-setup') await more.viewFeesSetup();
    else if (parts[0] === 'clinic') await more.viewClinicProfile();
    else if (parts[0] === 'me') await more.viewMe();
    else if (parts[0] === 'prefs') await more.viewPrefs();
    else if (parts[0] === 'notifications') { await more.viewNotifications(); refreshBell(); }
    else if (parts[0] === 'today') await viewToday(q.get('date') || ymd());
    else if (parts[0] === 'patients' && parts[1] === 'new') await viewRegister();
    else if (parts[0] === 'patients') await viewPatients(q.get('q') || '');
    else if (parts[0] === 'patient') await viewPatient(Number(parts[1]));
    else if (parts[0] === 'consult') await viewConsult({ patientId: Number(parts[1]), appointmentId: Number(q.get('appt')) || null });
    else if (parts[0] === 'visit') await viewConsult({ visitId: Number(parts[1]) });
    else if (parts[0] === 'followups') await viewFollowups(q);
    else if (parts[0] === 'access') await viewAccess();
    else { location.hash = '#/home'; return; }
  } catch (e) {
    main().innerHTML = msg('error', e.message).s;
  }
  if (focusMain) { const h1 = $('#main h1') || main(); h1.setAttribute('tabindex', '-1'); h1.focus(); }
}
const setTitle = (s) => { document.title = `${s} — Ma'ak`; };

// ================================================================ TODAY: schedule + queue
const STATUS_IC = { booked: icon.clock, checked_in: icon.walk, completed: icon.check, cancelled: icon.x, no_show: icon.x };
const statusTag = (a) => tag(a.status, t(`appt.${a.status}`), STATUS_IC[a.status]);

async function viewToday(date) {
  setTitle(t('nav.today'));
  const [appts, queue] = await Promise.all([api('GET', `/api/clinic/appointments?date=${date}`), date === ymd() ? api('GET', '/api/clinic/queue') : null]);
  const open = appts.filter((a) => a.status === 'booked' || a.status === 'checked_in').length;
  main().innerHTML = html`
    <div class="page-head">
      <div><h1>${t('today.h')}</h1><p class="sub">${fmtLong(date)} · ${t('sub.today')}</p></div>
      <div class="row">
        <a class="btn flip" href="#/today?date=${addDays(date, -1)}" aria-label="${t('day.prev')}">${icon.left}</a>
        <label class="sr-only" for="pick-date">${t('day.choose')}</label>
        <input type="date" id="pick-date" value="${date}" style="width:auto">
        <a class="btn flip" href="#/today?date=${addDays(date, 1)}" aria-label="${t('day.next')}">${icon.right}</a>
        ${date !== ymd() ? html`<a class="btn" href="#/today">${t('rel.today')}</a>` : ''}
        <span class="spacer"></span>
        <button class="btn" type="button" id="walkin">${icon.walk}${t('walkin.add')}</button>
        <button class="btn primary" type="button" id="book">${icon.plus}${t('book.h')}</button>
      </div>
    </div>
    ${appts.length ? html`<section class="card" aria-labelledby="strip-h" style="margin-bottom:var(--sp-5)"><h2 id="strip-h">${t('dash.strip.day')}</h2>${moreViews.dayStrip(appts, date)}</section>` : ''}
    <div class="today-grid">
      <section aria-labelledby="sched-h">
        <h2 id="sched-h" class="section-title">${t('schedule.h')} <span class="muted small">${t('schedule.count', { n: appts.length, open })}</span></h2>
        ${appts.length ? html`<div class="table-wrap"><table class="data">
          <caption class="sr-only">${t('schedule.h')} ${fmtLong(date)}</caption>
          <thead><tr><th scope="col">${t('time')}</th><th scope="col">${t('patient')}</th><th scope="col">${t('doctor')}</th><th scope="col">${t('reason')}</th><th scope="col">${t('status')}</th><th scope="col"><span class="sr-only">${t('actions')}</span></th></tr></thead>
          <tbody>${appts.map((a) => html`<tr class="${a.status === 'cancelled' || a.status === 'no_show' ? 'dim' : ''}">
            <td class="num"><b>${fmtTime(a.starts_at)}</b><div class="small muted">${a.duration_min} ${t('min')}</div></td>
            <td><a href="#/patient/${a.patient_id}">${nameHtml(a.patient_name, a.patient_name_ar)}</a><div class="small muted ltr">${a.mrn}</div></td>
            <td>${pick(a.doctor_name, a.doctor_name_ar)}</td>
            <td>${a.reason || ''}${a.is_walk_in ? html` ${tag('walkin', t('walkin'))}` : ''}
              ${a.status === 'cancelled' ? html`<div class="small muted">${t('cancelled.by', { reason: t(`cr.${a.cancel_reason}`), who: a.cancelled_by })}</div>` : ''}</td>
            <td>${statusTag(a)}${a.checked_in_at && a.status === 'checked_in' ? html`<div class="small muted">${t('arrived')} ${fmtTime(a.checked_in_at)}</div>` : ''}</td>
            <td class="actions">${apptActions(a)}</td></tr>`)}</tbody></table></div>`
    : html`<div class="card empty">${t('schedule.empty')}</div>`}
      </section>
      ${queue ? html`<section aria-labelledby="queue-h" class="queue">
        <h2 id="queue-h" class="section-title">${t('queue.h')}</h2>
        <div class="card"><h3>${t('queue.waiting')} (${queue.waiting.length})</h3>
          ${queue.waiting.length ? html`<ol class="queue-list">${queue.waiting.map((a) => html`<li><a href="#/patient/${a.patient_id}">${nameHtml(a.patient_name, a.patient_name_ar)}</a>
            <div class="small muted">${pick(a.doctor_name, a.doctor_name_ar)} · ${t('arrived')} ${fmtTime(a.checked_in_at)}${a.is_walk_in ? ` · ${t('walkin')}` : ''}</div>
            ${isDoctor() && a.doctor_id === ME.user.doctor_id ? html`<a class="btn small primary" href="#/consult/${a.patient_id}?appt=${a.appointment_id}">${icon.stethoscope}${t('consult.start')}</a>` : ''}</li>`)}</ol>`
    : html`<p class="muted">${t('queue.none')}</p>`}</div>
        <div class="card"><h3>${t('queue.expected')} (${queue.expected.length})</h3>
          ${queue.expected.length ? html`<ul class="queue-list">${queue.expected.map((a) => html`<li><span class="num">${fmtTime(a.starts_at)}</span> · <a href="#/patient/${a.patient_id}">${nameHtml(a.patient_name, a.patient_name_ar)}</a><div class="small muted">${pick(a.doctor_name, a.doctor_name_ar)}</div></li>`)}</ul>`
    : html`<p class="muted">${t('queue.none')}</p>`}</div>
      </section>` : ''}
    </div>`.s;
  moreViews.layoutStrips(main());
  $('#pick-date').onchange = (e) => { if (e.target.value) location.hash = `#/today?date=${e.target.value}`; };
  $('#book').onclick = () => bookDialog({ date: date < ymd() ? ymd() : date });
  $('#walkin').onclick = () => bookDialog({ walkIn: true });
  wireApptActions(appts);
  if (date === ymd()) {
    route.timer = setInterval(() => {
      if (!$('#dlg').open && document.visibilityState === 'visible' && !main().contains(document.activeElement)) viewToday(date).catch(() => {});
    }, 30000);
  }
}

function apptActions(a) {
  const b = (act, label, cls = '') => html`<button type="button" class="btn small ${cls}" data-act="${act}" data-id="${a.appointment_id}">${label}</button>`;
  const main = [], more = [];
  const open = a.status === 'booked' || a.status === 'checked_in';
  if (a.status === 'booked') main.push(b('check_in', t('act.checkin'), 'primary'));
  if (isDoctor() && a.doctor_id === ME.user.doctor_id && open) main.push(html`<a class="btn small ${a.status === 'checked_in' ? 'primary' : ''}" href="#/consult/${a.patient_id}?appt=${a.appointment_id}">${t('consult.start')}</a>`);
  if (open) (a.status === 'checked_in' && !isDoctor() ? main : more).push(b('complete', t('act.complete')));
  if (open) more.push(b('reschedule', t('act.reschedule')));
  more.push(b('history', t('act.history')));
  if (a.status === 'booked') more.push(b('no_show', t('act.noshow')));
  if (open) more.push(b('cancel', t('act.cancel'), 'danger'));
  if (a.status === 'cancelled' || a.status === 'no_show') main.push(b('restore', t('act.restore')));
  return html`<div class="row" style="gap:.4rem;align-items:flex-start">${main}${more.length ? html`<details class="more"><summary class="btn small">${t('more')}<span class="sr-only"> — ${a.patient_name} ${fmtTime(a.starts_at)}</span></summary><div class="menu">${more}</div></details>` : ''}</div>`;
}
function wireApptActions(appts) {
  $$('[data-act]', main()).forEach((btn) => {
    btn.onclick = async () => {
      const a = appts.find((x) => x.appointment_id === Number(btn.dataset.id));
      const act = btn.dataset.act;
      if (act === 'cancel') return cancelDialog(a);
      if (act === 'reschedule') return bookDialog({ appointment: a });
      if (act === 'history') return moreViews.historyDialog(a);
      try {
        await api('POST', `/api/clinic/appointments/${a.appointment_id}/status`, { action: act });
        toast(t(`done.${act}`, { name: pick(a.patient_name, a.patient_name_ar) }));
        route();
      } catch (e) { toast(e.message); }
    };
  });
}

function cancelDialog(a) {
  const dlg = openDialog({
    title: t('cancel.h'),
    body: html`<form id="cnf" class="stack" novalidate>
      <p>${nameHtml(a.patient_name, a.patient_name_ar)} — ${fmtDate(a.starts_at)} ${fmtTime(a.starts_at)}</p>
      <div class="field"><label for="cr">${t('cancel.reason')}</label>
        <select id="cr" name="cancel_reason" required><option value="">${t('choose')}</option>
        ${ME.lists.cancel_reasons.map((r) => html`<option value="${r}">${t(`cr.${r}`)}</option>`)}</select></div>
      <div id="cnf-err"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('keep')}</button><button type="submit" form="cnf" class="btn danger">${t('act.cancel')}</button>`,
  });
  $('#cnf', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await api('POST', `/api/clinic/appointments/${a.appointment_id}/status`, { action: 'cancel', cancel_reason: $('#cr').value });
      dlg.close(); toast(t('done.cancel')); route();
    } catch (e) { $('#cr').setAttribute('aria-invalid', 'true'); showError($('#cnf-err'), e); }
  };
}

// Book / walk-in / reschedule. One dialog, three modes.
function bookDialog({ date = ymd(), walkIn = false, appointment = null, patient = null }) {
  const a = appointment;
  const docs = ME.clinic.doctors;
  const myDoc = isDoctor() ? ME.user.doctor_id : docs[0].doctor_id;
  const title = a ? t('reschedule.h') : walkIn ? t('walkin.add') : t('book.h');
  let chosen = patient;
  const dlg = openDialog({
    title, wide: true,
    body: html`<form id="bf" class="stack" novalidate>
      ${a ? html`<p><b>${nameHtml(a.patient_name, a.patient_name_ar)}</b> <span class="muted ltr">${a.mrn}</span></p>` : html`
      <fieldset><legend>${t('patient')}</legend>
        <div id="chosen"></div>
        <div id="finder">
          <div class="field"><label for="pq">${t('patients.search')}</label>
            <input id="pq" type="search" autocomplete="off" aria-describedby="pq-hint"><span class="hint" id="pq-hint">${t('patients.search.hint')}</span></div>
          <div id="pres" aria-live="polite"></div>
          <label class="check"><input type="checkbox" id="isnew"> ${t('book.newpatient')}</label>
          <div id="newp" hidden class="grid2">
            <div class="field"><label for="np-name">${t('name.full')}</label><input id="np-name" name="np_name" type="text" autocomplete="off"></div>
            <div class="field"><label for="np-phone">${t('phone')}</label><input id="np-phone" name="np_phone" type="tel" dir="ltr" autocomplete="off"></div>
            <div class="field"><label for="np-dob">${t('dob')}</label><input id="np-dob" name="np_dob" type="date"></div>
            <div class="field"><label for="np-sex">${t('sex')}</label><select id="np-sex" name="np_sex"><option value="">—</option><option value="F">${t('sex.F')}</option><option value="M">${t('sex.M')}</option></select></div>
          </div>
        </div>
      </fieldset>`}
      <div class="grid3">
        <div class="field"><label for="bd">${t('doctor')}</label><select id="bd" name="doctor_id">${docs.map((d) => html`<option value="${d.doctor_id}" ${(a ? a.doctor_id : myDoc) === d.doctor_id ? raw('selected') : ''}>${pick(d.name, d.name_ar)}</option>`)}</select></div>
        ${walkIn ? '' : html`
        <div class="field"><label for="bdate">${t('date')}</label><input id="bdate" name="date" type="date" required min="${ymd()}" value="${a ? a.starts_at.slice(0, 10) : date}"></div>
        <div class="field"><label for="btime">${t('time')}</label><input id="btime" name="time" type="time" required step="300" value="${a ? fmtTime(a.starts_at) : ''}"></div>
        <div class="field"><label for="bdur">${t('duration')}</label><select id="bdur" name="duration_min">${[10, 15, 20, 30, 45, 60].map((m) => html`<option value="${m}" ${(a ? a.duration_min : 15) === m ? raw('selected') : ''}>${m} ${t('min')}</option>`)}</select></div>`}
      </div>
      <div class="field"><label for="breason">${t('reason')}</label><input id="breason" name="reason" type="text" maxlength="200" value="${a ? a.reason || '' : ''}"></div>
      ${a ? html`<div class="field"><label for="bchange">${t('hist.why')}</label><input id="bchange" name="change_reason" type="text" maxlength="200" aria-describedby="bchange-h"><span class="hint" id="bchange-h">${t('hist.why.hint')}</span></div>` : ''}
      <p class="hint">${walkIn ? t('walkin.hint') : t('book.hint')}</p>
      <div id="bf-err"></div>
    </form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="bf" class="btn primary">${a ? t('save') : walkIn ? t('walkin.add') : t('book.do')}</button>`,
  });

  const showChosen = () => {
    $('#chosen', dlg).innerHTML = chosen ? html`<p class="row"><b>${nameHtml(chosen.name, chosen.name_ar)}</b> <span class="muted ltr">${chosen.mrn}</span>
      <button type="button" class="btn small" id="change">${t('change')}</button></p>`.s : '';
    $('#finder', dlg).hidden = !!chosen;
    if (chosen) $('#change', dlg).onclick = () => { chosen = null; showChosen(); $('#pq', dlg).focus(); };
  };
  if (!a) {
    showChosen();
    let tm;
    $('#pq', dlg).oninput = (e) => {
      clearTimeout(tm);
      tm = setTimeout(async () => {
        const val = e.target.value.trim();
        const list = val.length >= 2 ? await api('GET', `/api/clinic/patients?q=${encodeURIComponent(val)}`).catch(() => []) : [];
        $('#pres', dlg).innerHTML = val.length < 2 ? '' : list.length ? html`<ul class="pick-list">${list.map((p) => html`<li><button type="button" class="btn small" data-pid="${p.patient_id}">${t('choose')}<span class="sr-only"> ${p.name}</span></button>
          ${nameHtml(p.name, p.name_ar)} <span class="muted small ltr">${p.mrn} · ${p.phone}</span></li>`)}</ul>`.s : html`<p class="muted small">${t('patients.none')}</p>`.s;
        $$('[data-pid]', dlg).forEach((b) => { b.onclick = () => { chosen = list.find((p) => p.patient_id === Number(b.dataset.pid)); $('#isnew', dlg).checked = false; $('#newp', dlg).hidden = true; showChosen(); $('#bd', dlg).focus(); }; });
      }, 250);
    };
    $('#isnew', dlg).onchange = (e) => { $('#newp', dlg).hidden = !e.target.checked; if (e.target.checked) $('#np-name', dlg).focus(); };
  }

  // A new booking takes the chosen doctor's usual appointment length (their own preference).
  if (!a && !walkIn) {
    api('GET', '/api/clinic/doctor-durations').then((mins) => {
      const set = () => { const m = mins[$('#bd', dlg).value]; const sel = $('#bdur', dlg); if (m && sel && !sel.dataset.touched) sel.value = String(m); };
      $('#bdur', dlg).addEventListener('change', (e) => { e.target.dataset.touched = '1'; });
      $('#bd', dlg).addEventListener('change', set); set();
    }).catch(() => { /* 15 minutes stays */ });
  }
  $('#bf', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = formData($('#bf', dlg));
    const err = $('#bf-err', dlg);
    $$('[aria-invalid]', dlg).forEach((x) => x.removeAttribute('aria-invalid'));
    try {
      if (!walkIn && (!f.date || !f.time)) { (f.date ? $('#btime', dlg) : $('#bdate', dlg)).setAttribute('aria-invalid', 'true'); throw new Error(t('book.needtime')); }
      const body = { doctor_id: Number(f.doctor_id), reason: f.reason };
      if (!walkIn) { body.starts_at = `${f.date} ${f.time}`; body.duration_min = Number(f.duration_min); }
      if (a) {
        body.change_reason = f.change_reason;
        await api('PATCH', `/api/clinic/appointments/${a.appointment_id}`, body);
        dlg.close(); toast(t('done.reschedule')); route(); return;
      }
      if ($('#isnew', dlg).checked) body.new_patient = { name: f.np_name, phone: f.np_phone, date_of_birth: f.np_dob, sex: f.np_sex };
      else if (chosen) body.patient_id = chosen.patient_id;
      else { $('#pq', dlg).setAttribute('aria-invalid', 'true'); throw new Error(t('book.needpatient')); }
      if (walkIn) body.walk_in = true;
      const r = await api('POST', '/api/clinic/appointments', body);
      dlg.close();
      toast(walkIn ? t('done.walkin') : t('done.book', { when: `${fmtDate(r.appointment.starts_at)} ${fmtTime(r.appointment.starts_at)}` }));
      const day = r.appointment.starts_at.slice(0, 10);
      const target = day === ymd() ? '#/today' : `#/today?date=${day}`;
      if (location.hash === target) route(); else location.hash = target;
    } catch (e) { showError(err, e); }
  };
}

// ================================================================ PATIENTS: search + register
async function viewPatients(q) {
  const title = t(isDoctor() ? 'nav.mypatients' : 'nav.patients');
  setTitle(title);
  main().innerHTML = html`<div class="page-head"><div><h1>${title}</h1><p class="sub">${t(isDoctor() ? 'sub.mypatients' : 'sub.patients')}</p></div>
    <div class="row"><span class="spacer"></span><a class="btn primary" href="#/patients/new">${icon.plus}${t('register.h')}</a></div></div>
    <form id="sf" role="search" class="row" style="max-width:44rem">
      <label for="sq" class="sr-only">${t('patients.search')}</label>
      <span class="search-field">${icon.search}<input id="sq" type="search" value="${q}" placeholder="${t('patients.search.ph')}" aria-describedby="sq-hint"></span>
      <button class="btn" type="submit">${icon.search}${t('search')}</button>
    </form>
    <p class="hint" id="sq-hint">${t('patients.search.hint')}</p>
    <div id="results" aria-live="polite" style="margin-top:1rem"></div>
    ${isDoctor() ? html`<section aria-labelledby="mine-h" id="mine" style="margin-top:var(--sp-5)"></section>` : ''}`.s;
  if (isDoctor()) {
    const mine = await api('GET', '/api/clinic/patients?mine=1');
    $('#mine').innerHTML = html`<h2 id="mine-h" class="section-title">${t('pat.mine.h')} <span class="muted small">(${mine.length})</span></h2>
      ${mine.length ? html`<div class="table-wrap"><table class="data"><caption class="sr-only">${t('pat.mine.h')}</caption>
      <thead><tr><th scope="col">${t('patient')}</th><th scope="col">${t('mrn')}</th><th scope="col">${t('age')}</th><th scope="col">${t('last.seen')}</th><th scope="col">${t('next')}</th></tr></thead>
      <tbody>${mine.map((p) => html`<tr><td><a href="#/patient/${p.patient_id}">${nameHtml(p.name, p.name_ar)}</a>${p.via_grant ? html` ${tag('shared', t('shared.access'), icon.share)}` : ''}</td>
        <td class="ltr">${p.mrn}</td><td>${age(p.date_of_birth) ?? '—'}</td><td>${p.last_seen ? fmtDate(p.last_seen) : '—'}</td>
        <td>${p.next_at ? `${fmtDate(p.next_at)} ${fmtTime(p.next_at)}` : '—'}</td></tr>`)}</tbody></table></div>`
    : html`<div class="card empty">${t('pat.mine.none')}</div>`}`.s;
  }
  const run = async (val) => {
    const list = val.trim().length >= 2 ? await api('GET', `/api/clinic/patients?q=${encodeURIComponent(val)}`) : null;
    $('#results').innerHTML = !list ? '' : list.length ? html`<p class="small muted">${t('results.n', { n: list.length })}</p><div class="table-wrap"><table class="data">
      <thead><tr><th scope="col">${t('patient')}</th><th scope="col">${t('mrn')}</th><th scope="col">${t('phone')}</th><th scope="col">${t('age')}</th><th scope="col">${t('last.seen')}</th></tr></thead>
      <tbody>${list.map((p) => html`<tr><td><a href="#/patient/${p.patient_id}">${nameHtml(p.name, p.name_ar)}</a>${p.via_grant ? html` ${tag('shared', t('shared.access'), icon.share)}` : ''}</td>
        <td class="ltr">${p.mrn}</td><td class="ltr">${p.phone}</td><td>${age(p.date_of_birth) ?? '—'}</td><td>${p.last_seen ? fmtDate(p.last_seen) : '—'}</td></tr>`)}</tbody></table></div>`.s
      : msg('info', t('patients.none')).s;
  };
  $('#sf').onsubmit = (e) => {
    e.preventDefault();
    history.replaceState(null, '', `#/patients?q=${encodeURIComponent($('#sq').value)}`);
    current = location.hash.replace(/^#\/?/, '');
    run($('#sq').value);
  };
  if (q) await run(q);
}

// Allergy status first (three different facts), then the clinical fields, which only a doctor records:
// the front desk cannot read them, so it does not write them either (the database refuses).
const profileFields = (p = {}) => {
  const st = allergyStatus(p);
  return html`
  <fieldset><legend>${t('profile.allergies')}</legend>
    <div class="allergy-radios" role="radiogroup">
      ${['none', 'recorded', 'unknown'].map((k) => html`<label class="check"><input type="radio" name="allergy_status" value="${k}" ${st === k ? raw('checked') : ''}> ${t(`allergy.st.${k}`)}</label>`)}
    </div>
    ${p.allergies || !(p.coded && p.coded.allergies.length) ? html`<div class="field" style="margin-top:.4rem"><label for="pf-all">${p.coded ? t('allergy.which.old') : t('allergy.which')}</label><textarea id="pf-all" name="allergies" rows="2" aria-describedby="pf-all-h">${p.allergies || ''}</textarea>
      <span class="hint" id="pf-all-h">${p.coded ? t('allergy.which.old.hint') : t('allergy.which.hint')}</span></div>` : ''}
  </fieldset>
  ${!isDoctor() ? html`<p class="hint">${t('profile.desk.note')}</p>` : html`
  <div class="field"><label for="pf-his">${t('profile.history')}</label><textarea id="pf-his" name="medical_history" rows="2">${p.medical_history || ''}</textarea></div>
  ${p.chronic_conditions || p.current_medications ? html`<fieldset><legend>${t('coded.legacy')}</legend>
    <p class="hint" id="pf-leg-h">${t('coded.legacy.hint')}</p>
    <div class="grid2">
    <div class="field"><label for="pf-chr">${t('profile.chronic')}</label><textarea id="pf-chr" name="chronic_conditions" rows="2" aria-describedby="pf-leg-h">${p.chronic_conditions || ''}</textarea></div>
    <div class="field"><label for="pf-med">${t('profile.meds')}</label><textarea id="pf-med" name="current_medications" rows="2" aria-describedby="pf-leg-h">${p.current_medications || ''}</textarea></div>
  </div></fieldset>` : ''}`}`;
};
// Typing an allergy picks "recorded" for you.
function wireAllergy(root) {
  const ta = $('#pf-all', root);
  if (ta) ta.addEventListener('input', () => { if (ta.value.trim()) { const r = $('input[name=allergy_status][value=recorded]', root); if (r) r.checked = true; } });
}

async function viewRegister() {
  setTitle(t('register.h'));
  main().innerHTML = html`<div class="page-head"><div><h1>${t('register.h')}</h1><p class="sub">${t('sub.register')}</p></div></div>
    <form id="rf" class="stack" novalidate style="max-width:52rem">
      <fieldset><legend>${t('demographics')}</legend><div class="grid2">
        <div class="field"><label for="r-name">${t('name.full')} <span aria-hidden="true">*</span></label><input id="r-name" name="name" type="text" required aria-required="true" autocomplete="off"></div>
        <div class="field"><label for="r-namear">${t('name.ar')}</label><input id="r-namear" name="name_ar" type="text" dir="rtl" lang="ar" autocomplete="off"></div>
        <div class="field"><label for="r-phone">${t('phone')} <span aria-hidden="true">*</span></label><input id="r-phone" name="phone" type="tel" dir="ltr" required aria-required="true" autocomplete="off"></div>
        <div class="field"><label for="r-dob">${t('dob')}</label><input id="r-dob" name="date_of_birth" type="date" max="${ymd()}"></div>
        <div class="field"><label for="r-sex">${t('sex')}</label><select id="r-sex" name="sex"><option value="">—</option><option value="F">${t('sex.F')}</option><option value="M">${t('sex.M')}</option></select></div>
        <div class="field"><label for="r-nid">${t('nid')}</label><input id="r-nid" name="national_id" type="text" inputmode="numeric" dir="ltr" maxlength="17" autocomplete="off" aria-describedby="r-nid-h"><span class="hint" id="r-nid-h">${t('nid.hint')}</span></div>
        <div class="field"><label for="r-email">${t('email')}</label><input id="r-email" name="email" type="email" dir="ltr" autocomplete="off" aria-describedby="r-email-h"><span class="hint" id="r-email-h">${t('register.email.hint')}</span></div>
      </div><p class="hint" style="margin-top:.6rem">${t('required.note')}</p></fieldset>
      <fieldset><legend>${t('profile.h')}</legend>${profileFields()}</fieldset>
      <div id="rf-err"></div>
      <div class="row"><button class="btn primary big" type="submit">${t('register.do')}</button><a class="btn" href="#/patients">${t('cancel')}</a></div>
    </form>`.s;
  wireAllergy($('#rf'));
  $('#rf').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = formData($('#rf'));
    $$('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    try {
      if (!f.name.trim()) { $('#r-name').setAttribute('aria-invalid', 'true'); throw new Error(t('err.name')); }
      if (f.phone.replace(/\D/g, '').length < 8) { $('#r-phone').setAttribute('aria-invalid', 'true'); throw new Error(t('err.phone')); }
      const r = await api('POST', '/api/clinic/patients', {
        name: f.name, name_ar: f.name_ar, phone: f.phone, date_of_birth: f.date_of_birth, sex: f.sex, email: f.email, national_id: f.national_id,
        profile: { allergy_status: f.allergy_status, allergies: f.allergies, chronic_conditions: f.chronic_conditions, current_medications: f.current_medications, medical_history: f.medical_history },
      });
      location.hash = `#/patient/${r.patient.patient_id}`;
      if (r.login) setTimeout(() => showPassword(r.patient, r.login), 100);
      else toast(t('done.register', { mrn: r.patient.mrn }));
    } catch (e) { showError($('#rf-err'), e); }
  };
}

function showPassword(patient, login) {
  openDialog({
    title: t('login.created'),
    body: html`<div class="stack"><p>${t('login.created.lead', { name: patient.name })}</p>
      <dl class="kv"><dt>${t('email')}</dt><dd class="ltr"><b>${login.email}</b></dd><dt>${t('password')}</dt><dd class="ltr"><b class="code-like">${login.password}</b></dd></dl>
      ${msg('warn', t('login.created.once'))}</div>`,
    foot: html`<button type="button" class="btn primary" data-close autofocus>${t('done')}</button>`,
  });
}

// ================================================================ PATIENT RECORD (the EMR)
// The patient withdrew this (home) clinic's access to their profile: say so instead of "not recorded".
// Likewise when the patient shared other things with this clinic but not the profile: the allergies are
// withheld, not "not recorded", and a prescriber must be told which.
const homeWithheld = (r) => !r.profile && !!r.patient.home_access_revoked_at && r.patient.home_clinic_id === ME.clinic.clinic_id;
const scopeWithheld = (r) => !r.profile && !homeWithheld(r) && r.access.via_grant && !(r.access.scope || []).includes('profile');
const profileWithheld = (r) => homeWithheld(r) || scopeWithheld(r);
const profileBanner = (r, prof) => (homeWithheld(r)
  ? html`<div class="msg neutral" role="note">${icon.lock}<div><b>${t('withheld.h')}</b> ${t('withheld.text')}</div></div>`
  : scopeWithheld(r) ? html`<div class="msg neutral" role="note">${icon.lock}<div><b>${t('withheld.scope.h')}</b> ${t('withheld.scope.text')}</div></div>`
  : allergyBanner(prof));

async function viewPatient(id) {
  const r = await api('GET', `/api/clinic/patients/${id}`);
  const p = r.patient;
  setTitle(p.name);
  const shared = !r.access.own;
  const prof = r.profile || {};
  const nextAppt = r.appointments.filter((a) => a.status === 'booked' && a.starts_at >= `${ymd()} 00:00`).sort((x, y) => x.starts_at.localeCompare(y.starts_at))[0];
  // Which specialty saw the patient: the same chips as the patient's own record screen. Presentational only:
  // it narrows what is already on screen and never asks the server for more.
  const specKey = (v) => String(v.doctor_specialty_id || v.doctor_specialty || 'other');
  const specs = [];
  for (const v of r.visits || []) { const k = specKey(v); const x = specs.find((s) => s.k === k); if (x) x.n++; else specs.push({ k, n: 1, label: pick(v.doctor_specialty || t('p.spec.other'), v.doctor_specialty_ar || v.doctor_specialty || t('p.spec.other')) }); }
  specs.sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  let S = '';
  const visitsHtml = () => { const list = (r.visits || []).filter((v) => !S || specKey(v) === S); return html`${list.length ? list.map((v) => visitCard(v)) : html`<div class="card empty">${t('history.none')}</div>`}`; };
  main().innerHTML = html`
    <div class="page-head patient-head">
      <div>
        <h1>${nameHtml(p.name, p.name_ar)}</h1>
        <p class="sub"><span class="ltr">${p.mrn}</span>${p.sex ? ` · ${t(`sex.${p.sex}`)}` : ''}${p.date_of_birth ? ` · ${t('age.years', { n: age(p.date_of_birth) })} (${fmtDate(p.date_of_birth)})` : ''} · <span class="ltr">${p.phone}</span></p>
        <p class="small muted">${t('home.clinic')}: ${pick(p.home_clinic_name, p.home_clinic_name_ar)}${p.national_id ? html` · ${t('nid')}: <span class="ltr">${p.national_id}</span>` : ''}</p>
      </div>
      <div class="row">
        ${shared ? tag('shared', t('shared.since', { date: fmtDate(r.access.since) }), icon.share) : ''}
        ${!shared ? html`<button class="btn" type="button" id="p-book">${icon.calendar}${t('book.h')}</button>` : ''}
        ${isDoctor() ? html`<a class="btn primary" href="#/consult/${p.patient_id}">${icon.stethoscope}${t('consult.new')}</a>` : ''}
      </div>
    </div>
    ${shared ? msg('info', t('shared.explain', { what: (r.access.scope || []).map((c) => t('scope.' + c)).join(t('list.sep')) })) : ''}
    ${profileBanner(r, prof)}

    <div class="record-grid">
      <section aria-labelledby="hist-h">
        <div class="section-title"><h2 id="hist-h">${t('history.h')}</h2></div>
        ${r.visits !== null && isDoctor() ? html`<div class="chips" role="radiogroup" aria-label="${t('filter.h')}" style="margin-bottom:.8rem">
          <label class="t-visit"><input type="radio" name="hf" value="" checked> ${typeIcon('visit')}${t('filter.visits')}</label>
          <label><input type="radio" name="hf" value="all"> ${icon.file}${t('filter.alltests')}</label>
          ${ME.lists.order_types.map((o) => html`<label class="t-${typeKey(o.code)}"><input type="radio" name="hf" value="${o.code}"> ${typeIcon(o.code)}${pick(o.label, o.label_ar)}</label>`)}
        </div>` : ''}
        ${r.visits && specs.length > 1 ? html`<nav class="chips rec-filter spec-filter" aria-label="${t('p.filter.spec')}" style="margin-bottom:.8rem">
          <span class="filter-lbl small muted" aria-hidden="true">${t('p.filter.spec')}</span>
          <button type="button" data-spec="" aria-pressed="true">${icon.users}${t('p.spec.all')} <span class="count">${r.visits.length}</span></button>
          ${specs.map((x) => html`<button type="button" data-spec="${x.k}" aria-pressed="false">${x.label} <span class="count">${x.n}</span></button>`)}
        </nav>` : ''}
        <div id="hist-body">${r.visits === null ? html`<div class="card desk-note" role="note">${typeMark('visit', icon.lock)}<div><b>${t('history.desk')}</b>
          <p class="small muted" style="margin-top:.3rem">${t('history.desk.why')}</p><p class="small" style="margin-top:.3rem">${t('history.desk.can')} <a href="#/results">${t('nav.paper')}</a></p></div></div>`
    : visitsHtml()}</div>
      </section>
      <aside aria-label="${t('patient.side')}">
        <section class="card" aria-labelledby="prof-h">
          <div class="row"><h2 id="prof-h" style="flex:1">${t('profile.h')}</h2>${!shared && !profileWithheld(r) ? html`<button class="btn small" type="button" id="prof-edit">${icon.edit}${t('edit')}</button>` : ''}</div>
          ${profileWithheld(r) ? html`<p class="small muted lock-note">${icon.lock}<span>${t(homeWithheld(r) ? 'withheld.card' : 'withheld.scope.card')}</span></p>` : codedCard(prof, !shared && !!r.profile)}
          ${!isDoctor() && !profileWithheld(r) ? html`<p class="small muted lock-note">${icon.lock}<span>${t('profile.desk.note')}</span></p>` : ''}
          ${prof.updated_at ? html`<p class="small muted">${t('updated.by', { when: fmtStamp(prof.updated_at), who: prof.updated_by })}</p>` : ''}
        </section>
        <section class="card" aria-labelledby="ap-h">
          <h2 id="ap-h">${t('appointments.h')}</h2>
          ${nextAppt ? html`<p style="margin:.5rem 0"><b>${t('next')}:</b> ${fmtDate(nextAppt.starts_at)} ${fmtTime(nextAppt.starts_at)} — ${pick(nextAppt.doctor_name, nextAppt.doctor_name_ar)}</p>` : ''}
          ${r.appointments.length ? html`<ul class="plain">${r.appointments.slice(0, 8).map((a) => html`<li><span class="num">${fmtDate(a.starts_at)} ${fmtTime(a.starts_at)}</span> ${statusTag(a)}<div class="small muted">${pick(a.doctor_name, a.doctor_name_ar)}${a.reason ? ` · ${a.reason}` : ''}</div></li>`)}</ul>`
    : html`<p class="muted">${t('appointments.none')}</p>`}
        </section>
        <section class="card" aria-labelledby="fu-h">
          <h2 id="fu-h">${t('followups.h')}</h2>
          ${r.follow_ups.length ? html`<ul class="plain">${r.follow_ups.map((f) => html`<li><b>${fmtDate(f.due_date)}</b> ${fuTag(f)}<div class="small muted">${f.reason || ''} · ${f.doctor_name}</div></li>`)}</ul>`
    : html`<p class="muted">${t('followups.none')}</p>`}
        </section>
        ${r.may_issue_login ? html`<section class="card" aria-labelledby="app-h">
          <h2 id="app-h">${t('patient.app')}</h2>
          ${r.has_login ? html`<p class="small muted" style="margin:.4rem 0 0">${t('papp.has')} ${t('papp.own')}</p>`
    : html`<p class="small muted" style="margin:.4rem 0 .7rem">${t('papp.none')}</p>
          <button class="btn" type="button" id="p-login">${icon.key}${t('papp.create')}</button>`}
        </section>` : ''}
      </aside>
    </div>`.s;

  const refresh = () => route();
  const allOrders = (r.visits || []).flatMap((v) => v.orders || []);
  if (r.visits) moreViews.wireOrders($('#hist-body'), allOrders, refresh);
  // The type filter and the specialty filter combine, as on the patient's screen.
  const showHistory = async () => {
    const el = $('#hist-body');
    const type = ($('[name=hf]:checked') || {}).value || '';
    if (!type) { el.innerHTML = visitsHtml().s; moreViews.wireOrders(el, allOrders.filter((o) => !S || (r.visits.find((v) => v.visit_id === o.visit_id) && specKey(r.visits.find((v) => v.visit_id === o.visit_id)) === S)), refresh); wirePrint(); return; }
    el.innerHTML = html`<p class="muted">…</p>`.s;
    const keep = S ? new Set(r.visits.filter((v) => specKey(v) === S).map((v) => v.visit_id)) : null;
    try { await moreViews.recordPanel(el, p.patient_id, type === 'all' ? '' : type, keep); } catch (e) { el.innerHTML = msg('error', e.message).s; }
  };
  $$('[name=hf]').forEach((x) => { x.onchange = showHistory; });
  $$('[data-spec]').forEach((b) => { b.onclick = () => { S = b.dataset.spec; $$('[data-spec]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); showHistory(); }; });
  if ($('#p-book')) $('#p-book').onclick = () => bookDialog({ patient: { patient_id: p.patient_id, name: p.name, name_ar: p.name_ar, mrn: p.mrn } });
  if ($('#prof-edit')) $('#prof-edit').onclick = () => editProfile(p, prof);
  wireCoded(p);
  if ($('#p-login')) $('#p-login').onclick = () => patientLogin(p);
  function wirePrint() { $$('[data-print]').forEach((b) => { b.onclick = () => window.open(`/clinic/print.html?visit=${b.dataset.print}&app=clinic&lang=${lang}`, '_blank'); }); }
  wirePrint();
  // A revoke takes effect at once: poll quietly while a shared record is open.
  if (shared) {
    route.timer = setInterval(async () => {
      try { await api('GET', `/api/clinic/patients/${id}?poll=1`); } catch (e) {
        if (e.status === 403) { clearInterval(route.timer); main().innerHTML = msg('error', t('access.revoked.now')).s; }
      }
    }, 8000);
  }
}

function fuTag(f) {
  if (['open', 'no_answer', 'reached'].includes(f.status) && f.due_date < ymd()) return tag('overdue', t('fu.overdue'), icon.alert);
  return tag(f.status, t(`fu.${f.status}`));
}

function visitCard(v) {
  return html`<article class="card visit" aria-labelledby="v${v.visit_id}">
    <header class="row">
      <h3 id="v${v.visit_id}" style="flex:1">${fmtLong(v.visit_date)}</h3>
      ${v.status === 'draft' ? tag('draft', t('status.draft'), icon.edit) : tag('final', t('status.final'), icon.check)}
      ${v.shared ? tag('shared', t('shared.from', { clinic: pick(v.clinic_name, v.clinic_name_ar) }), icon.share) : ''}
    </header>
    <p class="small muted">${pick(v.doctor_name, v.doctor_name_ar)}${v.doctor_specialty ? ` · ${pick(v.doctor_specialty, v.doctor_specialty_ar)}` : ''} · ${pick(v.clinic_name, v.clinic_name_ar)}</p>
    ${moreViews.vitalsLine(v.vitals)}
    ${v.has_clinical ? html`<dl class="kv clinical">
      ${v.complaint ? html`<dt>${t('c.complaint')}</dt><dd dir="auto">${v.complaint}</dd>` : ''}
      ${v.examination ? html`<dt>${t('c.exam')}</dt><dd dir="auto">${v.examination}</dd>` : ''}
      ${v.diagnosis ? html`<dt>${t('c.diagnosis')}</dt><dd dir="auto"><b>${v.diagnosis}</b></dd>` : ''}
      ${v.treatment_plan ? html`<dt>${t('c.plan')}</dt><dd dir="auto">${v.treatment_plan}</dd>` : ''}
    </dl>` : ''}
    ${v.summary_withheld ? html`<p class="small muted lock-note">${icon.lock}<span>${t('withheld.summary')}</span></p>` : ''}
    ${v.shareable_summary ? html`<div class="summary"><div class="label">${icon.share}${t('c.summary')}</div><p dir="auto">${v.shareable_summary}</p></div>` : ''}
    ${v.private_note ? html`<div class="private" style="margin-top:.7rem"><div class="label">${icon.lock}${t('c.private')}</div><p dir="auto">${v.private_note}</p></div>` : ''}
    ${v.prescriptions.length ? rxTable(v.prescriptions, fmtDate(v.visit_date)) : ''}
    ${moreViews.ordersSection(v.orders, { own: !v.shared && v.status === 'final' })}
    ${moreViews.referralLines(v.referrals)}
    ${v.follow_up_due ? html`<p class="small" style="margin-top:.6rem"><b>${t('c.followup')}:</b> ${fmtDate(v.follow_up_due)}${v.follow_up_reason ? html` — <bdi>${v.follow_up_reason}</bdi>` : ''}</p>` : ''}
    ${!v.shared && isDoctor() ? html`<div class="row" style="margin-top:.8rem">
      ${v.status === 'draft' && v.doctor_id === ME.user.doctor_id ? html`<a class="btn small primary" href="#/visit/${v.visit_id}">${icon.edit}${t('draft.continue')}</a>` : ''}
      ${v.status === 'final' ? html`<button type="button" class="btn small" data-print="${v.visit_id}">${icon.print}${t('rx.print')}</button>` : ''}
    </div>` : ''}
  </article>`;
}

const rxTable = (rx, when) => html`<div class="table-wrap" style="margin-top:.8rem" tabindex="0" role="region" aria-label="${t('rx.h')}${when ? ` — ${when}` : ''}"><table class="data rx">
  <caption class="cap">${icon.pill} ${t('rx.h')}</caption>
  <thead><tr><th scope="col">${t('rx.drug')}</th><th scope="col">${t('rx.dose')}</th><th scope="col">${t('rx.route')}</th><th scope="col">${t('rx.freq')}</th><th scope="col">${t('rx.duration')}</th><th scope="col">${t('rx.instr')}</th></tr></thead>
  <tbody>${rx.map((r) => html`<tr><td><b>${r.drug}</b></td><td>${r.dose || ''}</td><td>${r.route ? t(`route.${r.route}`) : ''}</td><td>${r.frequency || ''}</td><td>${r.duration || ''}</td><td>${r.instructions || ''}</td></tr>`)}</tbody></table></div>`;

// ---------------------------------------------------------------- coded clinical profile (round three §3)
// Picked from a list, with "Not in the list — add as text" as the way out. What was typed before the
// lists existed stays where it is, labelled, until a clinician re-enters it properly.
const CODED = {
  allergies: { h: 'profile.allergies', add: 'coded.add.allergy', search: 'coded.search.allergy', url: '/api/ref/allergens', min: 0, ref: 'allergen_id' },
  conditions: { h: 'profile.chronic', add: 'coded.add.condition', search: 'coded.search.condition', url: '/api/ref/conditions', min: 1, ref: 'condition_id', legacy: 'chronic_conditions' },
  medications: { h: 'profile.meds', add: 'coded.add.medication', search: 'coded.search.drug', url: '/api/ref/drugs', min: 2, ref: 'drug_id', legacy: 'current_medications' },
};
const shortDrug = (d) => String(d.trade_name || '').replace(/\s+\d.*$/, '').trim() || d.trade_name;
const drugOption = (d) => html`<b>${d.trade_name}</b><span class="pk-sub">${d.ingredients || t('coded.noingr')}${d.route ? ` · ${d.route.toLowerCase()}` : ''}</span>`;
const PICK_LABEL = {
  allergies: (a) => html`<b>${pick(a.label, a.label_ar)}</b><span class="pk-sub">${t(`ak.${a.kind}`)}</span>`,
  conditions: (c) => html`<b>${pick(c.label, c.label_ar)}</b><span class="pk-sub ltr">${c.icd10 || ''}</span>`,
  medications: drugOption,
};
function codedItem(kind, x, editable) {
  const name = codedName(x);
  const main = kind === 'allergies' ? allergyLine(x)
    : kind === 'conditions' ? html`${name}${x.icd10 ? html` <span class="code-tag ltr">${x.icd10}</span>` : ''}${x.since ? html` <span class="muted small">${t('coded.since.v', { v: x.since })}</span>` : ''}`
      : html`${x.trade_name ? shortDrug(x) : name}${x.dose || x.frequency ? html` <span class="small">${[x.dose, x.frequency].filter(Boolean).join(', ')}</span>` : ''}${x.ingredients ? html`<span class="pk-sub">${x.ingredients}</span>` : ''}`;
  return html`<li class="${x.active === false ? 'past' : ''}"><span class="ci-main">${main}${!x[CODED[kind].ref] ? html` <span class="tag neutral">${t('coded.typed')}</span>` : ''}${x.active === false ? html` <span class="tag neutral">${t(kind === 'medications' ? 'coded.stopped' : 'coded.past')}</span>` : ''}</span>
    ${editable ? html`<span class="ci-act">${kind !== 'allergies' ? html`<button type="button" class="btn small ghost" data-coded-toggle="${kind}:${x.id}:${x.active === false ? 1 : 0}">${t(x.active === false ? 'coded.markactive' : kind === 'medications' ? 'coded.markstopped' : 'coded.markpast')}<span class="sr-only"> — ${name}</span></button>` : ''}
      <button type="button" class="btn small ghost" data-coded-del="${kind}:${x.id}" aria-label="${t('coded.remove', { name })}">${icon.trash}</button></span>` : ''}</li>`;
}
function codedCard(prof, editable) {
  const c = prof.coded || { allergies: [], conditions: null, medications: null };
  const st = allergyStatus(prof);
  const block = (kind) => {
    const k = CODED[kind];
    const list = c[kind] || [];
    const legacy = k.legacy ? prof[k.legacy] : kind === 'allergies' ? prof.allergies : null;
    return html`<div class="coded-block" data-kind="${kind}">
      <div class="row coded-h"><h3 id="ch-${kind}">${t(k.h)}</h3>${editable ? html`<button type="button" class="btn small" data-coded-add="${kind}">${icon.plus || '+'}${t(k.add)}</button>` : ''}</div>
      ${list.length ? html`<ul class="coded-list" aria-labelledby="ch-${kind}">${list.map((x) => codedItem(kind, x, editable))}</ul>`
    : kind === 'allergies' ? html`<p class="small">${st === 'recorded' && legacy ? '' : allergyText(prof)}</p>` : !legacy ? html`<p class="small muted">${t('none.recorded')}</p>` : ''}
      ${legacy ? html`<p class="small legacy"><span class="muted">${t('coded.legacy')}:</span> ${legacy}</p>` : ''}
    </div>`;
  };
  return html`${block('allergies')}
    ${c.conditions ? block('conditions') : ''}
    ${c.medications ? block('medications') : ''}
    ${c.conditions ? html`<div class="coded-block"><h3>${t('profile.history')}</h3><p class="small">${prof.medical_history || t('none.recorded')}</p></div>` : ''}`;
}
function wireCoded(p) {
  $$('[data-coded-add]').forEach((b) => { b.onclick = () => addCoded(p, b.dataset.codedAdd); });
  $$('[data-coded-del]').forEach((b) => { b.onclick = async () => {
    const [kind, item] = b.dataset.codedDel.split(':');
    const name = b.closest('li').querySelector('.ci-main').textContent.trim().split('\n')[0];
    if (!(await confirmDialog({ title: t('coded.remove', { name }), text: t('coded.remove.text'), ok: t('remove'), danger: true }))) return;
    try { await api('DELETE', `/api/clinic/patients/${p.patient_id}/${kind}/${item}`); toast(t('saved')); route(); } catch (e) { toast(e.message); }
  }; });
  $$('[data-coded-toggle]').forEach((b) => { b.onclick = async () => {
    const [kind, item, on] = b.dataset.codedToggle.split(':');
    try { await api('PUT', `/api/clinic/patients/${p.patient_id}/${kind}/${item}`, { active: on === '1' }); toast(t('saved')); route(); } catch (e) { toast(e.message); }
  }; });
}
function addCoded(p, kind) {
  const k = CODED[kind];
  let chosen = null;
  const extra = kind === 'allergies' ? html`<div class="grid2">
      <div class="field"><label for="ca-sev">${t('sev.label')}</label><select id="ca-sev" name="severity"><option value="">—</option>${['mild', 'moderate', 'severe'].map((x) => html`<option value="${x}">${t(`sev.${x}`)}</option>`)}</select></div>
      <div class="field"><label for="ca-re">${t('coded.reaction')}</label><input id="ca-re" name="reaction" type="text" maxlength="200" placeholder="${t('coded.reaction.ph')}"></div></div>`
    : kind === 'conditions' ? html`<div class="field"><label for="ca-since">${t('coded.since')}</label><input id="ca-since" name="since" type="text" maxlength="40" placeholder="${t('coded.since.ph')}"></div>`
      : html`<div class="grid2"><div class="field"><label for="ca-dose">${t('rx.dose')}</label><input id="ca-dose" name="dose" type="text" maxlength="60"></div>
      <div class="field"><label for="ca-freq">${t('rx.freq')}</label><input id="ca-freq" name="frequency" type="text" maxlength="80"></div>
      <div class="field"><label for="ca-start">${t('coded.started')}</label><input id="ca-start" name="started_on" type="text" maxlength="40" placeholder="${t('coded.since.ph')}"></div></div>`;
  const dlg = openDialog({
    title: t(k.add),
    body: html`<form id="caf" class="stack" novalidate>
      <div class="field picker-field"><label for="ca-q" id="ca-q-l">${t(k.search)}</label><input id="ca-q" type="text" aria-describedby="ca-q-h">
        <span class="hint" id="ca-q-h">${t(kind === 'medications' ? 'coded.drug.hint' : 'coded.pick.hint')}</span></div>
      <p id="ca-chosen" class="chosen" role="status" aria-live="polite"></p>
      ${extra}<div id="caf-err"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="caf" class="btn primary">${t('save')}</button>`,
  });
  const q = $('#ca-q', dlg);
  picker(q, {
    minChars: k.min,
    search: (text) => api('GET', `${k.url}?q=${encodeURIComponent(text)}`),
    label: PICK_LABEL[kind],
    onPick: (it) => {
      chosen = it;
      q.value = it.free_text || (kind === 'medications' ? shortDrug(it) : pick(it.label, it.label_ar));
      $('#ca-chosen', dlg).innerHTML = html`${icon.check} ${t('coded.chosen')} <b>${it.free_text ? html`${it.free_text} <span class="tag neutral">${t('coded.typed')}</span>` : kind === 'medications' ? it.trade_name : pick(it.label, it.label_ar)}</b>`.s;
    },
  });
  q.addEventListener('input', () => { if (chosen && q.value.trim() !== (chosen.free_text || '')) { chosen = null; $('#ca-chosen', dlg).textContent = ''; } });
  setTimeout(() => q.focus(), 30);
  $('#caf', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    if (!chosen) { q.setAttribute('aria-invalid', 'true'); return showError($('#caf-err', dlg), new Error(t('coded.choose'))); }
    const body = { ...formData(ev.target), ...(chosen.free_text ? { free_text: chosen.free_text } : { [k.ref]: chosen[k.ref] }) };
    try { await api('POST', `/api/clinic/patients/${p.patient_id}/${kind}`, body); dlg.close(); toast(t('saved')); route(); } catch (e) { showError($('#caf-err', dlg), e); }
  };
}

function editProfile(p, prof) {
  const dlg = openDialog({
    title: t('profile.edit'), wide: true,
    body: html`<form id="pf" class="stack">${profileFields(prof)}<div id="pf-err"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="pf" class="btn primary">${t('save')}</button>`,
  });
  wireAllergy(dlg);
  $('#pf', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    try { await api('PUT', `/api/clinic/patients/${p.patient_id}/profile`, formData($('#pf', dlg))); dlg.close(); toast(t('saved')); route(); } catch (e) { showError($('#pf-err', dlg), e); }
  };
}

function patientLogin(p) {
  const dlg = openDialog({
    title: t('papp.h'),
    body: html`<form id="lf" class="stack" novalidate><p>${t('papp.lead')}</p>
      <div class="field"><label for="l-email">${t('email')}</label><input id="l-email" name="email" type="email" dir="ltr" value="${p.email || ''}" required></div>
      <div id="lf-err"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="lf" class="btn primary">${t('papp.issue')}</button>`,
  });
  $('#lf', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    try { const login = await api('POST', `/api/clinic/patients/${p.patient_id}/login`, { email: $('#l-email').value }); dlg.close(); showPassword(p, login); route(); }
    catch (e) { $('#l-email').setAttribute('aria-invalid', 'true'); showError($('#lf-err', dlg), e); }
  };
}

// ================================================================ CONSULTATION (doctor)
async function viewConsult({ patientId, appointmentId, visitId }) {
  if (!isDoctor()) { main().innerHTML = msg('error', t('consult.doctoronly')).s; return; }
  let v = null;
  if (visitId) {
    v = await api('GET', `/api/clinic/visits/${visitId}`);
    if (v.status !== 'draft') { location.hash = `#/patient/${v.patient_id}`; return; }
    patientId = v.patient_id; appointmentId = v.appointment_id;
  }
  const r = await api('GET', `/api/clinic/patients/${patientId}?poll=1`);
  const p = r.patient;
  const prof = r.profile || {};
  setTitle(t('consult.h'));
  const rx = v && v.prescriptions.length ? v.prescriptions : [{}];
  const ex = await moreViews.consultExtras(v);
  main().innerHTML = html`
    <div class="page-head"><div><h1>${t('consult.h')}${v ? html` ${tag('draft', t('status.draft'), icon.edit)}` : ''}</h1>
      <p class="sub">${nameHtml(p.name, p.name_ar)} · <span class="ltr">${p.mrn}</span>${p.date_of_birth ? ` · ${t('age.years', { n: age(p.date_of_birth) })}` : ''} · ${myName()}</p></div>
      <a class="btn" href="#/patient/${p.patient_id}">${t('consult.back')}</a></div>
    ${profileBanner(r, prof)}
    ${prof.current_medications ? html`<div class="msg neutral" role="note" style="margin-top:.6rem">${icon.pill}<div><b>${t('profile.meds')}:</b> ${prof.current_medications}</div></div>` : ''}
    <form id="cf" class="stack consult" novalidate style="margin-top:1rem">
      ${ex.shortcuts}
      ${ex.template}
      <div class="grid2"><div class="field"><label for="c-date">${t('c.date')}</label><input id="c-date" name="visit_date" type="date" max="${ymd()}" value="${v ? v.visit_date : ymd()}"></div></div>
      ${ex.vitals}
      <div class="field"><label for="c-complaint">${t('c.complaint')}</label><textarea id="c-complaint" name="complaint" rows="2">${v?.complaint || ''}</textarea></div>
      <div class="field"><label for="c-exam">${t('c.exam')}</label><textarea id="c-exam" name="examination" rows="3">${v?.examination || ''}</textarea></div>
      <div class="field"><label for="c-dx">${t('c.diagnosis')} <span class="hint">(${t('c.needed.final')})</span></label><input id="c-dx" name="diagnosis" type="text" value="${v?.diagnosis || ''}"></div>
      <div class="field"><label for="c-plan">${t('c.plan')}</label><textarea id="c-plan" name="treatment_plan" rows="3">${v?.treatment_plan || ''}</textarea></div>

      <fieldset>
        <legend>${t('rx.h')}</legend>
        <p class="hint">${t('rx.hint')}</p>
        <div id="rx-rows"></div>
        <button type="button" class="btn small" id="rx-add" style="margin-top:.6rem">${icon.plus}${t('rx.add')}</button>
      </fieldset>

      ${ex.orders}
      ${ex.referral}

      <div class="field summary-field"><label for="c-sum">${icon.share} ${t('c.summary')} <span class="hint">(${t('c.needed.final')})</span></label>
        <textarea id="c-sum" name="shareable_summary" rows="3" aria-describedby="c-sum-h">${v?.shareable_summary || ''}</textarea>
        <span class="hint" id="c-sum-h">${t('c.summary.hint')}</span></div>

      <div class="private field"><label class="label" for="c-priv">${icon.lock}${t('c.private')}</label>
        <textarea id="c-priv" name="private_note" rows="3" aria-describedby="c-priv-h">${v?.private_note || ''}</textarea>
        <span class="hint" id="c-priv-h" style="color:var(--private)">${t('c.private.hint')}</span></div>

      <fieldset><legend>${t('c.followup')}</legend>
        <div class="grid2">
          <div class="field"><label for="c-fu">${t('c.followup.date')}</label><input id="c-fu" name="follow_up_due" type="date" min="${addDays(ymd(), 1)}" value="${v?.follow_up_due || ''}" aria-describedby="c-fu-h">
            <div class="row" style="gap:.4rem;margin-top:.3rem" role="group" aria-label="${t('c.followup.quick')}">${ex.followUpDays ? html`<button type="button" class="btn small primary-soft" data-fu="${ex.followUpDays}">${t('fu.in.usual', { n: ex.followUpDays })}</button>` : ''}${[[7, '1w'], [14, '2w'], [30, '1m'], [90, '3m']].filter(([d]) => d !== ex.followUpDays).map(([d, k]) => html`<button type="button" class="btn small" data-fu="${d}">${t(`fu.in.${k}`)}</button>`)}</div>
            <span class="hint" id="c-fu-h">${t('c.followup.hint')}</span></div>
          <div class="field"><label for="c-fur">${t('c.followup.reason')}</label><input id="c-fur" name="follow_up_reason" type="text" maxlength="200" value="${v?.follow_up_reason || ''}"></div>
        </div>
      </fieldset>

      ${ex.fee}
      <div id="cf-err"></div>
      <div class="row sticky-actions">
        <button type="submit" class="btn big" value="draft">${t('draft.save')}</button>
        <button type="submit" class="btn primary big" value="final">${icon.check}${t('final.do')}</button>
        <span class="hint">${t('final.hint')}</span>
      </div>
    </form>`.s;

  const rows = $('#rx-rows');
  let rxSeq = 0;
  const renumber = () => $$('.rx-row', rows).forEach((row, i) => {
    row.setAttribute('aria-label', t('rx.line', { n: i + 1 }));
    row.querySelector('.rx-del').setAttribute('aria-label', t('rx.remove', { n: i + 1 }));
  });
  const addRow = (r = {}) => {
    const div = document.createElement('div');
    div.className = 'rx-row';
    div.setAttribute('role', 'group');
    div.innerHTML = html`
      <span class="field rx-drug"><label for="rxd-${++rxSeq}">${t('rx.drug')}</label><input id="rxd-${rxSeq}" name="drug" type="text" value="${r.drug || ''}"><input type="hidden" name="drug_id" value="${r.drug_id || ''}"></span>
      <label class="field">${t('rx.dose')}<input name="dose" type="text" value="${r.dose || ''}"></label>
      <label class="field">${t('rx.route')}<select name="route"><option value="">—</option>${ME.lists.routes.map((x) => html`<option value="${x}" ${r.route === x ? raw('selected') : ''}>${t(`route.${x}`)}</option>`)}</select></label>
      <label class="field">${t('rx.freq')}<input name="frequency" type="text" value="${r.frequency || ''}"></label>
      <label class="field">${t('rx.duration')}<input name="duration" type="text" value="${r.duration || ''}"></label>
      <label class="field wide">${t('rx.instr')}<input name="instructions" type="text" value="${r.instructions || ''}"></label>
      <button type="button" class="btn small ghost rx-del">${icon.trash}</button>`.s;
    div.querySelector('.rx-del').onclick = () => { div.remove(); renumber(); $('#rx-add').focus(); };
    const warn = document.createElement('div');
    warn.className = 'rx-warn'; warn.setAttribute('role', 'status'); warn.setAttribute('aria-live', 'polite');
    div.append(warn);
    const drug = div.querySelector('[name=drug]'); const did = div.querySelector('[name=drug_id]');
    // Checked the moment a medicine is chosen, so the warning is on screen before the dose is typed.
    const check = async () => {
      const q = drug.value.trim();
      if (!q) { warn.innerHTML = ''; return; }
      try {
        const w = await api('GET', `/api/clinic/patients/${p.patient_id}/drug-check?drug=${encodeURIComponent(q)}${did.value ? `&drug_id=${did.value}` : ''}${v ? `&visit=${v.visit_id}` : ''}`);
        warn.innerHTML = w.length ? html`<div class="msg ${w.some((x) => x.kind === 'allergy') ? 'error' : 'warn'}">${icon.alert}<div>${w.map((x) => html`<div><b>${x.kind === 'allergy' ? (x.severity === 'severe' ? t('dw.allergy.severe') : t('dw.allergy')) : t('dw.duplicate')}:</b> ${pick(x.detail, x.detail_ar)}</div>`)}</div></div>`.s : '';
      } catch { warn.innerHTML = ''; }
    };
    picker(drug, {
      minChars: 2, free: false,
      search: (text) => api('GET', `/api/ref/drugs?q=${encodeURIComponent(text)}`),
      label: drugOption,
      onPick: (d) => { drug.value = shortDrug(d); did.value = d.drug_id; div.dataset.ingr = d.ingredients || ''; check(); },
    });
    drug.addEventListener('input', () => { did.value = ''; });
    drug.addEventListener('change', () => { if (!did.value) check(); });
    if (r.drug) check();
    rows.append(div);
    renumber();
    return div;
  };
  rx.forEach((x) => addRow(x));
  $('#rx-add').onclick = () => addRow().querySelector('input').focus();
  // A favourite or frequent medicine: one tap fills a prescription line (the doctor still checks the dose).
  $$('[data-rxfav]').forEach((b) => {
    b.onclick = () => {
      const m = ex.meds[Number(b.dataset.rxfav)];
      const blank = $$('.rx-row', rows).find((row) => !row.querySelector('[name=drug]').value.trim());
      if (blank) blank.remove();
      const row = addRow({ drug: m.drug, dose: m.dose, route: m.route, frequency: m.frequency, duration: m.duration, instructions: m.instructions });
      b.setAttribute('aria-pressed', 'true');
      row.querySelector('[name=dose]').focus({ preventScroll: true });
      more.landed(b, row, t('rx.h'));
    };
  });
  $$('[data-fu]').forEach((b) => { b.onclick = () => { $('#c-fu').value = addDays($('#c-date').value || ymd(), Number(b.dataset.fu)); }; });

  const form = $('#cf');
  moreViews.wireConsultExtras(form, ex.orders0, ex.ords);
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const finalise = !!(ev.submitter && ev.submitter.value === 'final');
    const f = formData(form);
    const prescriptions = $$('.rx-row', rows).map((row) => Object.fromEntries($$('input,select', row).map((x) => [x.name, x.value])));
    const body = {
      visit_date: f.visit_date, complaint: f.complaint, examination: f.examination, diagnosis: f.diagnosis, treatment_plan: f.treatment_plan,
      shareable_summary: f.shareable_summary, private_note: f.private_note, follow_up_due: f.follow_up_due, follow_up_reason: f.follow_up_reason,
      prescriptions, finalise, appointment_id: appointmentId || undefined, ...moreViews.readConsultExtras(form),
    };
    // A medicine flagged earlier keeps its reason when the form is sent again.
    prescriptions.forEach((x, i) => { const row = $$('.rx-row', rows)[i]; if (row && row.dataset.override) x.safety_override = row.dataset.override; });
    $$('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    if (finalise) {
      const missing = [];
      if (!f.diagnosis.trim()) { $('#c-dx').setAttribute('aria-invalid', 'true'); missing.push(t('c.diagnosis')); }
      if (!f.shareable_summary.trim()) { $('#c-sum').setAttribute('aria-invalid', 'true'); missing.push(t('c.summary')); }
      if (missing.length) return showError($('#cf-err'), new Error(t('final.missing', { list: missing.join(', ') })));
      const ok = await confirmDialog({ title: t('final.confirm.h'), text: t('final.confirm'), ok: t('final.do') });
      if (!ok) return;
    }
    const send = () => (v ? api('PUT', `/api/clinic/visits/${v.visit_id}`, body) : api('POST', `/api/clinic/patients/${p.patient_id}/visits`, body));
    try {
      let out;
      try { out = await send(); } catch (e) {
        if (e.code !== 'drug_warning') throw e;
        const reasons = await moreViews.drugWarningDialog(e.data.warnings, prescriptions);
        if (!reasons) return;
        for (const [i, why] of Object.entries(reasons)) { prescriptions[i].safety_override = why; const row = $$('.rx-row', rows)[i]; if (row) row.dataset.override = why; }
        out = await send();
      }
      toast(finalise ? t('done.final') : t('done.draft'));
      const target = finalise ? `#/patient/${p.patient_id}` : `#/visit/${out.visit_id}`;
      if (location.hash === target) route(); else location.hash = target;
    } catch (e) { showError($('#cf-err'), e); }
  };
}

// ================================================================ FOLLOW-UPS (front-desk work list)
// ================================================================ CHECK-IN and walk-ins (front desk, round four §3)
async function viewCheckin() {
  setTitle(t('nav.checkin'));
  const qd = await api('GET', '/api/clinic/queue');
  const row = (a, btn) => html`<li class="list-row">${typeMark(a.status === 'checked_in' ? 'img' : 'visit', a.status === 'checked_in' ? icon.walk : icon.clock)}
    <span class="main"><a href="#/patient/${a.patient_id}"><b>${nameHtml(a.patient_name, a.patient_name_ar)}</b></a>
      <div class="small muted">${a.status === 'checked_in' ? `${t('arrived')} ${fmtTime(a.checked_in_at)}` : fmtTime(a.starts_at)} · ${pick(a.doctor_name, a.doctor_name_ar)}${a.is_walk_in ? ` · ${t('walkin')}` : ''}</div></span>${btn}</li>`;
  main().innerHTML = html`<div class="page-head"><div><h1>${t('nav.checkin')}</h1><p class="sub">${t('sub.checkin')}</p></div>
      <button class="btn primary" type="button" id="walkin">${icon.walk}${t('walkin.add')}</button></div>
    <div class="dash-two" style="margin-top:0">
      <section class="card" aria-labelledby="ci-exp"><h2 id="ci-exp">${t('queue.expected')} (${qd.expected.length})</h2>
        ${qd.expected.length ? html`<ul class="plain att">${qd.expected.map((a) => row(a, html`<button type="button" class="btn small primary" data-checkin="${a.appointment_id}">${t('act.checkin')}<span class="sr-only"> — ${a.patient_name}</span></button>`))}</ul>`
    : html`<p class="muted" style="margin-top:.5rem">${t('queue.none')}</p>`}</section>
      <section class="card" aria-labelledby="ci-wait"><h2 id="ci-wait">${t('queue.waiting')} (${qd.waiting.length})</h2>
        ${qd.waiting.length ? html`<ol class="plain att">${qd.waiting.map((a) => row(a, ''))}</ol>` : html`<p class="muted" style="margin-top:.5rem">${t('queue.none')}</p>`}</section>
    </div>`.s;
  $('#walkin').onclick = () => bookDialog({ walkIn: true });
  $$('[data-checkin]').forEach((b) => { b.onclick = async () => {
    const a = qd.expected.find((x) => x.appointment_id === Number(b.dataset.checkin));
    try { await api('POST', `/api/clinic/appointments/${a.appointment_id}/status`, { action: 'check_in' }); toast(t('done.check_in', { name: pick(a.patient_name, a.patient_name_ar) })); route(); } catch (e) { toast(e.message); }
  }; });
  route.timer = setInterval(() => { if (!$('#dlg').open && document.visibilityState === 'visible' && !main().contains(document.activeElement)) viewCheckin().catch(() => {}); }, 30000);
}

async function viewFollowups(q = new URLSearchParams()) {
  const mine = isDoctor() && q.get('all') !== '1';
  const title = t(isDoctor() ? 'nav.myfollowups' : 'nav.calls');
  setTitle(title);
  const r = await api('GET', `/api/clinic/followups${mine ? '?mine=1' : ''}`);
  main().innerHTML = html`<div class="page-head"><div><h1>${title}</h1><p class="sub">${t('sub.followups')}</p></div>${isDoctor() ? more.mineToggle('#/followups', !mine) : ''}</div>
    <p class="muted">${t('fu.lead', { end: fmtDate(r.week_end) })}</p>
    ${r.items.length ? html`<div class="table-wrap" style="margin-top:1rem"><table class="data">
      <thead><tr><th scope="col">${t('fu.due')}</th><th scope="col">${t('patient')}</th><th scope="col">${t('phone')}</th><th scope="col">${t('doctor')} / ${t('reason')}</th><th scope="col">${t('fu.last')}</th><th scope="col"><span class="sr-only">${t('actions')}</span></th></tr></thead>
      <tbody>${r.items.map((f) => html`<tr>
        <td><b>${fmtDate(f.due_date)}</b><div>${f.due_date < r.today ? tag('overdue', t('fu.overdue.n', { n: -daysBetween(r.today, f.due_date) }), icon.alert) : tag('due', relDay(f.due_date, r.today), icon.clock)}</div></td>
        <td><a href="#/patient/${f.patient_id}">${nameHtml(f.name, f.name_ar)}</a><div class="small muted ltr">${f.mrn}</div></td>
        <td><a class="ltr" href="tel:${f.phone.replace(/\s/g, '')}">${f.phone}</a></td>
        <td>${pick(f.doctor_name, f.doctor_name_ar)}<div class="small muted">${f.reason || ''}</div></td>
        <td>${f.status === 'open' ? html`<span class="muted">${t('fu.notyet')}</span>` : html`${tag(f.status, t(`fu.${f.status}`))}<div class="small muted">${fmtStamp(f.contacted_at)} · ${f.contacted_by}</div>${f.outcome_note ? html`<div class="small">${f.outcome_note}</div>` : ''}`}</td>
        <td><div class="row" style="gap:.4rem"><button type="button" class="btn small" data-outcome="${f.follow_up_id}">${t('fu.record')}<span class="sr-only"> — ${f.name}</span></button><button type="button" class="btn small primary" data-rebook="${f.follow_up_id}">${t('fu.rebook')}<span class="sr-only"> — ${f.name}</span></button></div></td>
      </tr>`)}</tbody></table></div>` : html`<div class="card empty" style="margin-top:1rem">${t('fu.empty')}</div>`}
    ${r.resolved.length ? html`<h2 class="section-title">${t('fu.resolved')}</h2><ul class="plain card">${r.resolved.map((f) => html`<li>${nameHtml(f.name, f.name_ar)} — ${tag(f.status, t(`fu.${f.status}`))} <span class="small muted">${fmtStamp(f.contacted_at)} · ${f.contacted_by}</span></li>`)}</ul>` : ''}`.s;
  $$('[data-outcome]').forEach((b) => { b.onclick = () => outcomeDialog(r.items.find((f) => f.follow_up_id === Number(b.dataset.outcome))); });
  $$('[data-rebook]').forEach((b) => { b.onclick = () => rebookDialog(r.items.find((f) => f.follow_up_id === Number(b.dataset.rebook))); });
}

function outcomeDialog(f) {
  const dlg = openDialog({
    title: t('fu.record.h', { name: pick(f.name, f.name_ar) }),
    body: html`<form id="of" class="stack" novalidate>
      <fieldset><legend>${t('fu.outcome')}</legend>
        ${['no_answer', 'reached', 'declined'].map((s) => html`<label class="check"><input type="radio" name="status" value="${s}" ${f.status === s ? raw('checked') : ''}> ${t(`fu.${s}`)}</label>`)}
      </fieldset>
      <div class="field"><label for="o-note">${t('fu.note')}</label><textarea id="o-note" name="note" rows="2">${f.outcome_note || ''}</textarea></div>
      <div id="of-err"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="of" class="btn primary">${t('save')}</button>`,
  });
  $('#of', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    const d = formData($('#of', dlg));
    try { await api('POST', `/api/clinic/followups/${f.follow_up_id}/outcome`, d); dlg.close(); toast(t('saved')); route(); } catch (e) { showError($('#of-err', dlg), e); }
  };
}

function rebookDialog(f) {
  const docs = ME.clinic.doctors;
  const dlg = openDialog({
    title: t('fu.rebook.h', { name: pick(f.name, f.name_ar) }),
    body: html`<form id="rb" class="stack" novalidate><div class="grid3">
      <div class="field"><label for="rb-doc">${t('doctor')}</label><select id="rb-doc" name="doctor_id">${docs.map((d) => html`<option value="${d.doctor_id}" ${d.doctor_id === f.doctor_id ? raw('selected') : ''}>${pick(d.name, d.name_ar)}</option>`)}</select></div>
      <div class="field"><label for="rb-date">${t('date')}</label><input id="rb-date" name="date" type="date" min="${ymd()}" value="${f.due_date < ymd() ? ymd() : f.due_date}" required></div>
      <div class="field"><label for="rb-time">${t('time')}</label><input id="rb-time" name="time" type="time" step="300" required></div>
      </div><div id="rb-err"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="rb" class="btn primary">${t('book.do')}</button>`,
  });
  $('#rb', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    const d = formData($('#rb', dlg));
    try {
      if (!d.time) { $('#rb-time').setAttribute('aria-invalid', 'true'); throw new Error(t('book.needtime')); }
      await api('POST', `/api/clinic/followups/${f.follow_up_id}/rebook`, { doctor_id: Number(d.doctor_id), starts_at: `${d.date} ${d.time}` });
      dlg.close(); toast(t('done.book', { when: `${fmtDate(d.date)} ${d.time}` })); route();
    } catch (e) { showError($('#rb-err', dlg), e); }
  };
}

// ================================================================ ACCESS: submit a patient's code, see requests
async function viewAccess() {
  setTitle(t('nav.access'));
  const reqs = await api('GET', '/api/clinic/access-requests');
  main().innerHTML = html`<div class="page-head"><div><h1>${t('nav.access')}</h1><p class="sub">${t('sub.access')}</p></div></div>
    <div class="access-grid">
      <section class="card" aria-labelledby="code-h">
        <h2 id="code-h">${t('code.h')}</h2>
        <p class="muted" style="margin:.4rem 0 1rem">${t('code.lead')}</p>
        <form id="codef" class="stack" novalidate>
          <div class="field"><label for="code">${t('code.label')}</label>
            <input id="code" name="code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="7" dir="ltr" class="code-input" aria-describedby="code-hint">
            <span class="hint" id="code-hint">${t('code.hint')}</span></div>
          <div id="code-out" aria-live="polite"></div>
          <button class="btn primary big" type="submit">${t('code.submit')}</button>
        </form>
      </section>
      <section aria-labelledby="req-h">
        <h2 id="req-h" class="section-title">${t('req.h')}</h2>
        ${reqs.length ? html`<div class="table-wrap"><table class="data">
          <thead><tr><th scope="col">${t('req.when')}</th><th scope="col">${t('patient')}</th><th scope="col">${t('status')}</th><th scope="col">${t('req.by')}</th></tr></thead>
          <tbody>${reqs.map((q) => html`<tr><td>${fmtStamp(q.requested_at)}</td>
            <td>${q.patient_name ? html`<a href="#/patient/${q.patient_id}">${nameHtml(q.patient_name, q.patient_name_ar)}</a>` : html`<span class="muted">${t('req.hidden')}</span>`}</td>
            <td>${q.status === 'approved' ? (q.active ? tag('active', t('req.active'), icon.check) : tag('revoked', t('req.revoked'), icon.x)) : tag(q.status, t(`req.${q.status}`))}</td>
            <td>${q.requested_by || ''}</td></tr>`)}</tbody></table></div>` : html`<div class="card empty">${t('req.none')}</div>`}
      </section>
    </div>`.s;
  $('#codef').onsubmit = async (ev) => {
    ev.preventDefault();
    const code = $('#code').value.replace(/[\s-]/g, '').toUpperCase();
    const out = $('#code-out');
    try {
      const r = await api('POST', '/api/clinic/access-requests', { code });
      $('#code').removeAttribute('aria-invalid');
      out.innerHTML = msg('ok', t('code.sent', { name: r.first_name })).s;
      $('#code').value = '';
      setTimeout(() => { if (location.hash.startsWith('#/access')) route(); }, 4000);
    } catch (e) { $('#code').setAttribute('aria-invalid', 'true'); showError(out, e); }
  };
  route.timer = setInterval(async () => {
    if (document.visibilityState !== 'visible' || main().contains(document.activeElement)) return;
    const now = await api('GET', '/api/clinic/access-requests').catch(() => null);
    if (now && JSON.stringify(now) !== JSON.stringify(reqs)) route();
  }, 6000);
}
