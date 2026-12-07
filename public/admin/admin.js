// Ma'ak platform admin: review applications to join (check licences, approve or turn down),
// see every clinic and add staff accounts. The admin cannot read any patient record.
import { t, lang, setLang, api, useSession, session, html, $, $$, formData, showError, msg, icon, tag, openDialog, toast,
  changePasswordDialog, demoAccounts, LOCALE, pick } from '/shared.js';

useSession('admin');
const when = (ts) => (ts ? new Date(ts).toLocaleString(LOCALE(), { dateStyle: 'medium', timeStyle: 'short' }) : '');
let ME = null;
let tab = 'apps';
window.addEventListener('maak:signedout', () => { session.set(null); ME = null; start(); });
start();

async function start() {
  if (session.get()) {
    try { ME = (await api('GET', '/api/auth/me')).user; } catch { session.set(null); ME = null; }
  }
  if (!ME || ME.role !== 'admin') return showLogin();
  shell();
}

function head(extra = '') {
  return html`<header class="page-head"><a class="brand" href="/"><span class="mark" aria-hidden="true">معك</span><span>Ma'ak</span></a>
    <span class="tag shared">${t('ad.title')}</span><span class="spacer"></span>${extra}
    <button type="button" class="btn ghost" id="lang" lang="${lang === 'ar' ? 'en' : 'ar'}">${icon.globe}${lang === 'ar' ? 'English' : 'العربية'}</button></header>`;
}

async function showLogin() {
  document.title = `${t('ad.signin')} — Ma'ak`;
  $('#root').innerHTML = html`<main class="login-page" id="main"><div class="login-box card">
    ${head()}
    <h1>${t('ad.signin')}</h1><p class="muted">${t('ad.only')}</p>
    <form id="lf" class="stack" novalidate style="margin-top:1rem">
      <div class="field"><label for="email">${t('email')}</label><input id="email" name="email" type="email" autocomplete="username" dir="ltr" required></div>
      <div class="field"><label for="password">${t('password')}</label><input id="password" name="password" type="password" autocomplete="current-password" dir="ltr" required></div>
      <div id="lf-err"></div>
      <button class="btn primary big block" type="submit" id="go">${t('ad.signin')}</button>
    </form><div id="demo" style="margin-top:1rem"></div></div></main>`.s;
  $('#lang').onclick = () => { setLang(lang === 'ar' ? 'en' : 'ar'); showLogin(); };
  $('#lf').onsubmit = async (ev) => {
    ev.preventDefault();
    const { email, password } = formData(ev.target);
    if (!email || !password) return showError($('#lf-err'), new Error(t('login.missing')));
    try {
      const out = await api('POST', '/api/auth/login', { email, password, role: 'admin' });
      session.set(out.token); start();
    } catch (e) { showError($('#lf-err'), e); }
  };
  const demo = await demoAccounts();
  const a = demo && demo.staff && demo.staff.find((s) => s.role === 'admin');
  if (a && $('#demo')) {
    $('#demo').innerHTML = html`<details><summary>${t('demo.accounts')}</summary><p class="small">${t('demo.password')} <code dir="ltr">${demo.password}</code></p>
      <button type="button" class="btn" id="fill"><code dir="ltr">${a.email}</code></button></details>`.s;
    $('#fill').onclick = () => { $('#email').value = a.email; $('#password').value = demo.password; $('#go').focus(); };
  }
}

function shell() {
  document.title = `${t('ad.title')} — Ma'ak`;
  $('#root').innerHTML = html`<a class="skip" href="#main">${t('skip')}</a><div class="page">
    ${head(html`<button type="button" class="btn ghost" id="chpw">${icon.key}<span class="hide-xs">${t('pw.change')}</span></button>
      <button type="button" class="btn" id="out">${icon.logout}<span class="hide-xs">${t('signout')}</span></button>`)}
    <h1>${t('ad.title')}</h1><p class="small muted">${ME.display_name} · ${t('ad.nopatients')}</p>
    <div class="tabbar" role="tablist" aria-label="${t('ad.title')}">
      <button type="button" role="tab" id="t-apps" aria-controls="main" aria-selected="${tab === 'apps'}">${t('ad.apps')} <span id="cnt"></span></button>
      <button type="button" role="tab" id="t-clinics" aria-controls="main" aria-selected="${tab === 'clinics'}">${t('ad.clinics')}</button>
      <button type="button" role="tab" id="t-audit" aria-controls="main" aria-selected="${tab === 'audit'}">${t('ad.audit')}</button></div>
    <main id="main" tabindex="-1" role="tabpanel"></main></div>`.s;
  $('#lang').onclick = () => { setLang(lang === 'ar' ? 'en' : 'ar'); shell(); };
  $('#chpw').onclick = changePasswordDialog;
  $('#out').onclick = async () => { try { await api('POST', '/api/auth/logout'); } catch { /* ignore */ } session.set(null); ME = null; start(); };
  $('#t-apps').onclick = () => { tab = 'apps'; shell(); };
  $('#t-clinics').onclick = () => { tab = 'clinics'; shell(); };
  $('#t-audit').onclick = () => { tab = 'audit'; shell(); };
  const TABS = ['apps', 'clinics', 'audit'];
  $$('[role=tab]').forEach((b) => { b.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const d = (e.key === 'ArrowRight') === (document.dir !== 'rtl') ? 1 : -1;
    tab = TABS[(TABS.indexOf(tab) + d + TABS.length) % TABS.length]; shell(); $(`#t-${tab}`).focus();
  }; });
  if (tab === 'apps') showApps(); else if (tab === 'clinics') showClinics(); else showAudit();
}

const facts = (rows) => html`<dl class="facts">${rows.filter(([, v]) => v).map(([k, v, ltr]) => html`<div><dt>${k}</dt><dd ${ltr ? html`dir="ltr"` : ''}>${v}</dd></div>`)}</dl>`;

async function showApps() {
  const main = $('#main');
  let list;
  try { list = await api('GET', '/api/admin/applications'); } catch (e) { return showError(main, e); }
  const pending = list.filter((a) => a.status === 'pending');
  const done = list.filter((a) => a.status !== 'pending');
  $('#cnt').innerHTML = pending.length ? html`<span class="tag pending">${t('ad.waiting', { n: pending.length })}</span>`.s : '';
  main.innerHTML = html`${!list.length ? html`<div class="card empty">${t('ad.none')}</div>` : ''}
    ${pending.map((a) => html`<article class="card" aria-labelledby="a${a.application_id}">
      <div class="row"><h2 id="a${a.application_id}" style="margin:0">${pick(a.facility_name, a.facility_name_ar)}</h2>${tag('pending', t('status.pending'))}
        <span class="small muted ltr">${a.ref}</span></div>
      <p class="small muted">${t(`j.type.${a.facility_type}`)} · ${a.city} · ${t('j.submitted')}: ${when(a.submitted_at)}</p>
      ${facts([[t('j.address'), a.address], [t('j.phone'), a.phone, true], [t('j.moh'), a.moh_licence_no, true], [t('j.syn'), a.syndicate_reg_no, true],
        [t('ad.director'), `${a.director_name}${a.director_specialty ? ` — ${a.director_specialty}` : ''}`], [t('j.dsyn'), a.director_syndicate_no, true],
        [t('ad.contact'), `${a.contact_name} (${a.contact_is_director ? t('si.doctor') : t('si.assistant')})`], [t('j.cemail'), a.contact_email, true], [t('j.cphone'), a.contact_phone, true]])}
      <form class="stack" data-approve="${a.application_id}" novalidate>
        <fieldset><legend>${t('ad.verify')}</legend><div class="checks">
          ${['licence', 'syndicate', 'director'].map((c) => html`<label class="opt"><input type="checkbox" name="checked_${c}" value="yes">${t(`ad.c.${c}`)}</label>`)}
        </div></fieldset>
        <div class="err"></div>
        <div class="row"><button type="submit" class="btn primary">${icon.check}${t('ad.approve')}</button>
          <button type="button" class="btn danger" data-reject="${a.application_id}">${t('ad.reject')}</button></div>
      </form></article>`)}
    ${done.length ? html`<h2 class="section">${t('ad.decided')}</h2>
      ${done.map((a) => html`<details class="card"><summary><b>${a.facility_name}</b> ${tag(a.status, t(`status.${a.status}`))} <span class="small muted">${when(a.decided_at)} · ${t('ad.by', { name: a.decided_by || '' })}</span></summary>
        ${facts([[t('j.ref'), a.ref, true], [t('j.moh'), a.moh_licence_no, true], [t('ad.director'), a.director_name], [t('ad.contact'), `${a.contact_name} · ${a.contact_email}`],
          [t('ad.reason'), a.decision_note]])}</details>`)}` : ''}`.s;

  $$('[data-approve]', main).forEach((f) => {
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const d = formData(f);
      const err = $('.err', f);
      const body = { checked_licence: d.checked_licence === 'yes', checked_syndicate: d.checked_syndicate === 'yes', checked_director: d.checked_director === 'yes' };
      if (!body.checked_licence || !body.checked_syndicate || !body.checked_director) return showError(err, new Error(lang === 'ar' ? 'ضع علامة على عمليات التحقق الثلاث قبل الموافقة.' : 'Tick all three checks before approving.'));
      try {
        const r = await api('POST', `/api/admin/applications/${f.dataset.approve}/approve`, body);
        showLogin1(t('ad.created', { name: r.clinic_name }), r.login, () => showApps());
      } catch (e) { showError(err, e); }
    };
  });
  $$('[data-reject]', main).forEach((b) => {
    b.onclick = () => {
      const dlg = openDialog({
        title: t('ad.reject'),
        body: html`<form id="rf" class="stack" novalidate><div class="field"><label for="note">${t('ad.reason')}</label><textarea id="note" name="note" rows="3" required></textarea></div><div id="rf-err"></div></form>`,
        foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="rf" class="btn danger">${t('ad.reject')}</button>`,
      });
      $('#rf', dlg).onsubmit = async (ev) => {
        ev.preventDefault();
        try { await api('POST', `/api/admin/applications/${b.dataset.reject}/reject`, { note: $('#note', dlg).value }); dlg.close(); toast(t('ad.rejected')); showApps(); } catch (e) { showError($('#rf-err', dlg), e); }
      };
    };
  });
}

// One-time password dialog after creating an account.
function showLogin1(title, login, after) {
  const dlg = openDialog({
    title,
    body: html`<p><b>${t('ad.once')}</b></p>
      <p>${t('email')}: <code dir="ltr">${login.email}</code></p>
      <p>${t('password')}: <span class="pw" dir="ltr" id="pw1">${login.password}</span>
        <button type="button" class="btn small" id="cp">${t('ad.copy')}</button></p>
      ${msg('warn', t('ad.give', { name: login.name }))}`,
    foot: html`<button type="button" class="btn primary" data-close>${t('close')}</button>`,
    onClose: after,
  });
  $('#cp', dlg).onclick = async () => { try { await navigator.clipboard.writeText(login.password); toast(t('ad.copied')); } catch { /* not allowed */ } };
}

async function showClinics() {
  const main = $('#main');
  let list;
  try { list = await api('GET', '/api/admin/clinics'); } catch (e) { return showError(main, e); }
  main.innerHTML = html`${list.map((c) => html`<article class="card" aria-labelledby="c${c.clinic_id}">
    <div class="row"><h2 id="c${c.clinic_id}" style="margin:0">${pick(c.name, c.name_ar)}</h2>${c.facility_type ? html`<span class="tag booked">${t(`j.type.${c.facility_type}`)}</span>` : ''}
      <span class="spacer"></span><button type="button" class="btn" data-add="${c.clinic_id}" data-name="${c.name}">${icon.plus}${t('ad.addstaff')}</button></div>
    ${facts([[t('j.address'), c.area], [t('j.phone'), c.phone, true], [t('ad.licence'), c.moh_licence_no, true], [t('ad.joined'), when(c.joined_at)], [t('ad.patients'), String(c.patients)]])}
    <h3 style="margin-bottom:0">${t('ad.staff')} (${c.staff.length})</h3>
    <ul class="staff">${c.staff.map((s) => html`<li><b>${s.display_name}</b> · ${t(`si.${s.role}`)}${s.specialty ? ` · ${s.specialty}` : ''} · <code dir="ltr">${s.email}</code></li>`)}
      ${c.doctors_without_login.map((d) => html`<li><b>${d.name}</b> · ${t('si.doctor')}${d.specialty ? ` · ${d.specialty}` : ''}</li>`)}</ul>
  </article>`)}`.s;
  $$('[data-add]', main).forEach((b) => { b.onclick = () => addStaff(b.dataset.add, b.dataset.name); });
}

function addStaff(clinicId, clinicName) {
  const dlg = openDialog({
    title: `${t('ad.addstaff')} — ${clinicName}`,
    body: html`<form id="af" class="stack" novalidate>
      <fieldset><legend>${t('ad.role')}</legend><div class="opts">
        <label class="opt"><input type="radio" name="role" value="doctor" checked>${t('si.doctor')}</label>
        <label class="opt"><input type="radio" name="role" value="assistant">${t('si.assistant')}</label></div></fieldset>
      <div class="field"><label for="a-name">${t('j.dname')}</label><input id="a-name" name="name" required autocomplete="off"></div>
      <div class="field"><label for="a-email">${t('j.cemail')}</label><input id="a-email" name="email" type="email" dir="ltr" required autocomplete="off"></div>
      <div id="docf" class="stack">
        <div class="field"><label for="a-syn">${t('j.dsyn')}</label><input id="a-syn" name="syndicate_no" dir="ltr" required></div>
        <div class="field"><label for="a-spec">${t('set.spec')}</label><select id="a-spec" name="specialty_id"><option value="">—</option></select></div></div>
      <div id="af-err"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="af" class="btn primary">${t('ad.add')}</button>`,
  });
  const f = $('#af', dlg);
  api('GET', '/api/specialties').then((list) => { for (const x of list) { const o = document.createElement('option'); o.value = x.specialty_id; o.textContent = pick(x.label, x.label_ar); $('#a-spec', dlg).append(o); } }).catch(() => {});
  const sync = () => { $('#docf', dlg).hidden = f.elements.role.value !== 'doctor'; };
  [...f.elements.role].forEach((r) => { r.onchange = sync; });
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const d = formData(f);
    if (d.role !== 'doctor') { delete d.syndicate_no; delete d.specialty_id; }
    try {
      const r = await api('POST', `/api/admin/clinics/${clinicId}/staff`, d);
      showLogin1(clinicName, r.login, () => showClinics());
    } catch (e) { showError($('#af-err', dlg), e); }
  };
}

// US-7.6: who changed what, and when. Append-only; the platform admin reads it, nobody can edit it.
async function showAudit() {
  const main = $('#main');
  let list;
  try { list = await api('GET', '/api/admin/audit'); } catch (e) { return showError(main, e); }
  main.innerHTML = html`<p class="muted">${t('ad.audit.lead')}</p>
    ${list.length ? html`<div class="table-wrap" style="margin-top:1rem"><table class="data"><caption class="sr-only">${t('ad.audit')}</caption>
      <thead><tr><th scope="col">${t('ad.audit.when')}</th><th scope="col">${t('ad.audit.who')}</th><th scope="col">${t('ad.audit.what')}</th><th scope="col">${t('ad.audit.table')}</th><th scope="col">${t('ad.audit.row')}</th></tr></thead>
      <tbody>${list.map((e) => html`<tr><td class="ltr">${e.at_local}</td><td>${e.display_name || '—'}${e.role ? html` <span class="small muted">(${t(`si.${e.role}`)})</span>` : ''}</td>
        <td>${t(`ad.audit.${e.action}`)}</td><td><code dir="ltr">${e.table_name}</code></td><td class="ltr">${e.row_id || ''}</td></tr>`)}</tbody></table></div>`
    : html`<div class="card empty" style="margin-top:1rem">${t('ad.audit.none')}</div>`}`.s;
}
