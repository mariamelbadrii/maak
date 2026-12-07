// Ma'ak patient app. Mobile-first. Sign in with email + password.
// Everything shown here comes from /api/me/*, which only ever returns the signed-in patient's
// released (finalised) record. Private clinician notes never reach this app.
import {
  t, lang, setLang, pick, api, session, useSession, html, raw, $, $$, fmtDate, fmtLong, fmtTime,
  fmtStamp, relDay, nameHtml, toast, msg, tag, openDialog, confirmDialog, showError, formData, formatCode, icon, demoAccounts, changePasswordDialog,
  bellButton, mediaThumbs, wireMedia, attachButton, wireAttach, money } from '/shared.js';

const TABS = ['home', 'record', 'share', 'clinics', 'notifications'];

useSession('patient');
let TAB = 'home';
let ME = null;
let timer = null;
const view = () => $('#view');

// An older version installed a service worker; remove it so nothing stale is served.
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});

window.addEventListener('maak:signedout', () => { session.set(null); showLogin(); });
window.addEventListener('hashchange', () => { const h = location.hash.slice(2); if (TABS.includes(h) && session.get()) show(h); });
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
      <div class="who"><b><bdi>${pick(me.patient.name, me.patient.name_ar)}</bdi></b><div class="small muted ltr">${me.patient.mrn}</div></div>
      ${bellButton(me.unread)}
      ${langBtn()}
      <button type="button" class="btn ghost" id="chpw" aria-label="${t('pw.change')}">${icon.key}<span class="hide-xs">${t('pw.change')}</span></button>
      <button type="button" class="btn ghost" id="out" aria-label="${t('signout')}">${icon.logout}<span class="hide-xs">${t('signout')}</span></button>
    </header>
    <main id="view" tabindex="-1"></main>
    <nav class="tabs" aria-label="${t('p.sections')}">
      <a href="#/home" data-tab="home">${icon.home}<span>${t('p.tab.home')}</span></a>
      <a href="#/record" data-tab="record">${icon.file}<span>${t('p.tab.record')}</span></a>
      <a href="#/share" data-tab="share">${icon.shield}<span>${t('p.tab.share')}</span></a>
      <a href="#/clinics" data-tab="clinics">${icon.search}<span>${t('p.tab.clinics')}</span></a>
    </nav>`.s;
  $('.skip').onclick = (e) => { e.preventDefault(); view().focus(); };
  $('#lang').onclick = () => { setLang(lang === 'ar' ? 'en' : 'ar'); shell(ME); };
  $('#chpw').onclick = changePasswordDialog;
  $('#out').onclick = async () => {
    try { await api('POST', '/api/auth/logout'); } catch { /* ignore */ }
    session.set(null); location.hash = ''; showLogin();
  };
  const h = location.hash.slice(2);
  show(TABS.includes(h) ? h : 'home', false);
}

async function show(tab, focus = true) {
  TAB = tab;
  clearInterval(timer); clearInterval(show.cd);
  $$('.tabs a').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  try {
    if (tab === 'home') await viewHome();
    if (tab === 'record') await viewRecord();
    if (tab === 'share') await viewShare();
    if (tab === 'clinics') await viewClinics();
    if (tab === 'notifications') await viewNotifications();
  } catch (e) { view().innerHTML = msg('error', e.message).s; }
  if (focus) { const h1 = $('#view h1') || view(); h1.setAttribute('tabindex', '-1'); h1.focus(); }
}

// ================================================================ HOME: appointments + written reminders
async function viewHome() {
  document.title = `${t('p.tab.home')} — Ma'ak`;
  const r = await api('GET', '/api/me/record');
  const acc = await api('GET', '/api/me/access');
  view().innerHTML = html`
    <div class="page-head"><div><h1>${t('p.hello', { name: pick(r.patient.name, r.patient.name_ar).split(' ')[0] })}</h1><p class="sub">${t('sub.p.home')}</p></div></div>
    ${acc.requests.length ? html`<div class="msg warn" role="status" style="margin-top:1rem">${icon.bell}<div>${t('p.req.waiting', { n: acc.requests.length })}<br><a href="#/share">${t('p.req.review')}</a></div></div>` : ''}

    <section aria-labelledby="rem-h">
      <h2 id="rem-h" class="section-title">${icon.bell} ${t('p.reminders')}</h2>
      ${r.reminders.length ? r.reminders.map((f) => html`<article class="card reminder">
        <p class="big-line">${f.due_date < r.today ? tag('overdue', t('fu.overdue'), icon.alert) : tag('due', relDay(f.due_date, r.today), icon.clock)}</p>
        <p><b>${t('p.fu.text', { date: fmtLong(f.due_date), doctor: pick(f.doctor_name, f.doctor_name_ar), clinic: pick(f.clinic_name, f.clinic_name_ar) })}</b></p>
        ${f.reason ? html`<p class="muted">${t('reason')}: ${f.reason}</p>` : ''}
        <p class="small" style="margin-top:.4rem">${t('p.fu.call')} <a class="ltr" href="tel:${(f.clinic_phone || '').replace(/\s/g, '')}">${f.clinic_phone}</a></p>
      </article>`) : html`<p class="card muted">${t('p.reminders.none')}</p>`}
    </section>

    <section aria-labelledby="up-h">
      <h2 id="up-h" class="section-title">${icon.calendar} ${t('p.upcoming')}</h2>
      ${r.appointments.length ? html`<ul class="cards">${r.appointments.map((a) => html`<li class="card">
        <p><b>${fmtLong(a.starts_at)}</b> · <span class="num">${fmtTime(a.starts_at)}</span></p>
        <p>${pick(a.doctor_name, a.doctor_name_ar)} — ${pick(a.clinic_name, a.clinic_name_ar)}</p>
        <p class="small muted">${relDay(a.starts_at.slice(0, 10), r.today)}${a.status === 'checked_in' ? ` · ${t('appt.checked_in')}` : ''}${a.reason ? ` · ${a.reason}` : ''}</p>
      </li>`)}</ul>` : html`<p class="card muted">${t('p.upcoming.none')}</p>`}
    </section>`.s;
}

// ================================================================ RECORD: released consultations + prescriptions
async function viewRecord() {
  document.title = `${t('p.tab.record')} — Ma'ak`;
  const r = await api('GET', '/api/me/record');
  const prof = r.profile || {};
  const receipts = await api('GET', '/api/me/receipts').catch(() => []);
  const F = viewRecord.filter || '';
  const hasOrders = (v) => v.orders && v.orders.length;
  const shown = r.visits.filter((v) => (F === 'rx' ? v.prescriptions.length : F === 'tests' ? hasOrders(v) : true));
  view().innerHTML = html`
    <div class="page-head"><div><h1>${t('p.tab.record')}</h1><p class="sub">${t('p.record.lead')}</p></div></div>
    <p style="margin-top:.8rem"><a class="btn" href="/patient/record.html?lang=${lang}" target="_blank" rel="noopener">${icon.download}${t('p.download')}</a></p>
    <p class="small muted" style="margin-top:.3rem">${t('p.download.hint')}</p>
    <section class="card" aria-labelledby="pp-h" style="margin-top:1rem">
      <h2 id="pp-h">${t('profile.h')}</h2>
      <dl class="kv">
        <dt>${t('profile.allergies')}</dt><dd>${prof.allergies || t('none.recorded')}</dd>
        <dt>${t('profile.chronic')}</dt><dd>${prof.chronic_conditions || t('none.recorded')}</dd>
        <dt>${t('profile.meds')}</dt><dd>${prof.current_medications || t('none.recorded')}</dd>
      </dl>
    </section>
    <h2 class="section-title">${t('p.visits')}</h2>
    <div class="chips" role="radiogroup" aria-label="${t('filter.h')}">
      ${[['', t('filter.everything')], ['rx', t('rx.h')], ['tests', t('filter.alltests')]].map(([k, l]) => html`<label><input type="radio" name="pf" value="${k}" ${F === k ? raw('checked') : ''}> ${l}</label>`)}
    </div>
    ${shown.length ? shown.map((v) => html`<article class="card visit" aria-labelledby="pv${v.visit_id}">
      <h3 id="pv${v.visit_id}">${fmtLong(v.visit_date)}</h3>
      <p class="small muted">${pick(v.doctor_name, v.doctor_name_ar)} · ${pick(v.clinic_name, v.clinic_name_ar)}</p>
      ${v.diagnosis ? html`<p style="margin-top:.5rem"><b>${t('c.diagnosis')}:</b> ${v.diagnosis}</p>` : ''}
      ${v.shareable_summary ? html`<p style="margin-top:.4rem">${v.shareable_summary}</p>` : ''}
      ${vitalsP(v.vitals)}
      ${v.treatment_plan ? html`<p style="margin-top:.4rem"><b>${t('c.plan')}:</b> ${v.treatment_plan}</p>` : ''}
      ${v.prescriptions.length ? html`<h4 class="rx-h">${icon.pill} ${t('rx.h')}</h4><ul class="rx-list">${v.prescriptions.map((x) => html`<li>
        <b>${x.drug}</b> ${x.dose ? html`— ${x.dose}` : ''}
        <div class="small">${[x.route ? t(`route.${x.route}`) : '', x.frequency, x.duration].filter(Boolean).join(' · ')}</div>
        ${x.instructions ? html`<div class="small muted">${x.instructions}</div>` : ''}</li>`)}</ul>
        <button type="button" class="btn small" data-print="${v.visit_id}" style="margin-top:.6rem">${icon.print}${t('rx.print')}</button>` : ''}
      ${hasOrders(v) ? html`<h4 class="rx-h">${icon.flask} ${t('ord.h')}</h4>${v.orders.map((o) => html`<div class="order">
        <div class="order-head"><b>${pick(o.type_label, o.type_label_ar)}: ${o.name}${o.body_site ? ` — ${o.body_site}` : ''}</b>
          ${o.type_code === 'operation' ? (o.performed_on ? html`<span class="small muted">${fmtDate(o.performed_on)}</span>` : '') : o.has_result ? tag('final', t('ord.resulted'), icon.check) : tag('due', t('ord.waiting'), icon.clock)}</div>
        ${o.has_result ? html`<div class="result ${o.result_abnormal ? 'abnormal' : ''}">${o.result_value ? html`<b>${o.result_value}</b>` : ''}${o.result_report ? html`<div>${o.result_report}</div>` : ''}</div>` : ''}
        ${mediaThumbs(o.media, { removable: true })}
        ${o.type_code !== 'operation' ? html`<div style="margin-top:.4rem">${attachButton(o.order_id, t('p.addresult'))}</div>` : ''}
      </div>`)}` : ''}
      ${(v.referrals || []).map((x) => html`<p class="small" style="margin-top:.5rem"><b>${t('ref.h')}:</b> ${pick(x.specialty, x.specialty_ar)} — ${x.reason}</p>`)}
      ${v.follow_up_due ? html`<p class="small" style="margin-top:.6rem"><b>${t('c.followup')}:</b> ${fmtDate(v.follow_up_due)}</p>` : ''}
    </article>`) : html`<p class="card muted">${t('p.visits.none')}</p>`}
    ${receipts.length ? html`<section aria-labelledby="rc-h"><h2 id="rc-h" class="section-title">${icon.money} ${t('p.receipts')}</h2>
      <ul class="cards">${receipts.map((x) => html`<li class="card row"><div style="flex:1"><b>${money(x.amount)}</b> — ${pick(x.clinic_name, x.clinic_name_ar)}<div class="small muted"><span class="ltr">${x.number}</span> · ${fmtStamp(x.issued_local)}</div></div>
        <a class="btn small" href="/clinic/receipt.html?id=${x.receipt_id}&app=patient&lang=${lang}" target="_blank" rel="noopener">${icon.print}${t('print')}<span class="sr-only"> ${x.number}</span></a></li>`)}</ul></section>` : ''}`.s;
  $$('[name=pf]').forEach((x) => { x.onchange = () => { viewRecord.filter = x.value; viewRecord().then(() => { const c = $(`[name=pf][value="${x.value}"]`); if (c) c.focus(); }); }; });
  wireMedia(view(), { onRemoved: () => viewRecord() });
  wireAttach(view(), () => viewRecord());
  $$('[data-print]').forEach((b) => { b.onclick = () => window.open(`/clinic/print.html?visit=${b.dataset.print}&app=patient&lang=${lang}`, '_blank'); });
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
        <p class="small muted">${q.area || ''} · ${t('p.req.asked', { who: q.requested_by || '', when: fmtStamp(q.requested_at) })}</p>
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
      ${a.clinics.length ? a.clinics.map((c) => html`<article class="card">
        <div class="row"><div style="flex:1"><b>${pick(c.clinic_name, c.clinic_name_ar)}</b><div class="small muted">${t('p.since', { date: fmtStamp(c.granted_at) })}</div>
          <div class="small">${c.scope && c.scope.length ? t('p.scope.part', { list: c.scope.map((x) => t(`scope.${x}`)).join('، ') }) : t('p.scope.all')}</div></div>
        <button type="button" class="btn danger" data-revoke="${c.clinic_id}" data-name="${pick(c.clinic_name, c.clinic_name_ar)}">${t('p.revoke')}<span class="sr-only"> — ${pick(c.clinic_name, c.clinic_name_ar)}</span></button></div>
        <details style="margin-top:.6rem"><summary class="btn small">${t('p.scope.h')}<span class="sr-only"> — ${pick(c.clinic_name, c.clinic_name_ar)}</span></summary>
          <form class="stack scope-f" data-grant="${c.grant_id}" style="margin-top:.6rem">
            <fieldset><legend>${t('p.scope.lead')}</legend>
            ${SCOPES.map((x) => html`<label class="check"><input type="checkbox" name="cat" value="${x}" ${x === 'visits' ? raw('checked disabled') : (!c.scope || !c.scope.length || c.scope.includes(x)) ? raw('checked') : ''}> ${t(`scope.${x}`)}</label>`)}
            </fieldset><p class="small muted">${t('p.scope.note')}</p>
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
    const cats = ['visits', ...$$('input[name=cat]:checked:not(:disabled)', f).map((x) => x.value)];
    try { await api('PUT', `/api/me/grants/${f.dataset.grant}/scope`, { categories: cats }); toast(t('p.scope.saved')); viewShare(); } catch (e) { toast(e.message); }
  }; });
  $('#gen').onclick = async () => {
    try { await api('POST', '/api/me/codes'); await viewShare(); const c = $('#the-code'); if (c) c.focus(); } catch (e) { toast(e.message); }
  };
  if ($('#cancel-code')) $('#cancel-code').onclick = async () => { await api('POST', `/api/me/codes/${a.code.code_id}/cancel`); toast(t('p.code.cancelled')); viewShare(); };
  $$('[data-approve]').forEach((b) => { b.onclick = () => decide(b.dataset.approve, true, a); });
  $$('[data-reject]').forEach((b) => { b.onclick = () => decide(b.dataset.reject, false, a); });
  $$('[data-revoke]').forEach((b) => {
    b.onclick = async () => {
      const ok = await confirmDialog({ title: t('p.revoke.h', { clinic: b.dataset.name }), text: t('p.revoke.text'), ok: t('p.revoke'), danger: true });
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
  if (approve) {
    const ok = await confirmDialog({ title: t('p.approve.h', { clinic: name }), text: t('p.approve.text'), ok: t('p.approve') });
    if (!ok) return;
  }
  try {
    await api('POST', `/api/me/requests/${id}`, { approve });
    toast(approve ? t('p.approved', { clinic: name }) : t('p.rejected', { clinic: name }));
    viewShare();
  } catch (e) { toast(e.message); }
}

const SCOPES = ['visits', 'prescriptions', 'orders', 'results', 'profile'];
const vitalsP = (v) => (v ? html`<p class="small" style="margin-top:.5rem"><b>${t('vit.h')}:</b>
  ${[v.bp_systolic ? `${t('vit.bp')} ${v.bp_systolic}/${v.bp_diastolic || '?'}` : '', v.pulse ? `${t('vit.pulse')} ${v.pulse}` : '', v.temp_c ? `${t('vit.temp')} ${v.temp_c} °C` : '',
    v.weight_kg ? `${t('vit.weight')} ${v.weight_kg} kg` : ''].filter(Boolean).join(' · ')}</p>` : '');

// ================================================================ CLINICS: browse by specialty (US-9.3)
async function viewClinics() {
  document.title = `${t('p.tab.clinics')} — Ma'ak`;
  const sel = viewClinics.spec || '';
  const list = await api('GET', `/api/clinics${sel ? `?specialty=${sel}` : ''}`);
  view().innerHTML = html`<div class="page-head"><div><h1>${t('p.clinics.find')}</h1><p class="sub">${t('p.clinics.lead')}</p></div></div>
    <div class="field" style="margin:1rem 0"><label for="spec">${t('set.spec')}</label>
      <select id="spec"><option value="">${t('p.clinics.all')}</option>${ME.lists.specialties.map((x) => html`<option value="${x.specialty_id}" ${String(x.specialty_id) === String(sel) ? raw('selected') : ''}>${pick(x.label, x.label_ar)}</option>`)}</select></div>
    <p class="sr-only" role="status">${t('p.clinics.count', { n: list.length })}</p>
    ${list.length ? html`<ul class="cards">${list.map((c) => html`<li class="card">
      <h2 style="font-size:1.1rem">${pick(c.name, c.name_ar)}</h2>
      <p class="small muted">${c.specialty ? pick(c.specialty, c.specialty_ar) : ''}${c.area ? ` · ${c.area}` : ''}</p>
      ${c.phone ? html`<p class="small"><a class="ltr" href="tel:${c.phone.replace(/\s/g, '')}">${c.phone}</a></p>` : ''}
      ${c.doctors.length ? html`<ul class="small" style="margin:.4rem 0 0;padding-inline-start:1.1rem">${c.doctors.map((d) => html`<li>${pick(d.name, d.name_ar)}${d.specialty ? ` — ${pick(d.specialty, d.specialty_ar)}` : ''}</li>`)}</ul>` : ''}
    </li>`)}</ul>` : html`<p class="card muted">${t('p.clinics.nomatch')}</p>`}`.s;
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
