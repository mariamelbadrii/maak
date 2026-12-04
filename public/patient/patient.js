// Ma'ak patient app. Mobile-first. Sign in with email + password.
// Everything shown here comes from /api/me/*, which only ever returns the signed-in patient's
// released (finalised) record. Private clinician notes never reach this app.
import {
  t, lang, setLang, pick, api, session, useSession, html, $, $$, fmtDate, fmtLong, fmtTime,
  fmtStamp, relDay, nameHtml, toast, msg, tag, openDialog, confirmDialog, showError, formData, formatCode, icon, demoAccounts,
} from '/shared.js';

useSession('patient');
let TAB = 'home';
let ME = null;
let timer = null;
const view = () => $('#view');

// An older version installed a service worker; remove it so nothing stale is served.
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});

window.addEventListener('maak:signedout', () => { session.set(null); showLogin(); });
window.addEventListener('hashchange', () => { const h = location.hash.slice(2); if (['home', 'record', 'share'].includes(h) && session.get()) show(h); });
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
async function showLogin(prefill = '') {
  clearInterval(timer);
  document.title = `${t('patient.app')} — Ma'ak`;
  $('#root').innerHTML = html`<main class="login-page"><div class="login-box card" aria-labelledby="lh">
    <div class="row"><a class="brand" href="/"><span class="mark" aria-hidden="true">معك</span><span>Ma'ak</span></a><span class="spacer"></span>${langBtn()}</div>
    <h1 id="lh">${t('p.signin')}</h1>
    <p class="muted">${t('p.signin.lead')}</p>
    <form id="lf" class="stack" novalidate style="margin-top:1rem">
      <div class="field"><label for="email">${t('email')}</label><input id="email" name="email" type="email" autocomplete="username" dir="ltr" value="${prefill}" required></div>
      <div class="field"><label for="password">${t('password')}</label><input id="password" name="password" type="password" autocomplete="current-password" dir="ltr" required></div>
      <div id="lf-err"></div>
      <button class="btn primary big block" type="submit">${t('signin')}</button>
    </form>
    <p class="small muted" style="margin-top:.9rem">${t('p.nologin')}</p>
    <details style="margin-top:1rem"><summary>${t('demo.accounts')}</summary><div id="demo" class="demo-list"></div></details>
    <p class="small muted" style="margin-top:1rem">${t('p.staff.link')} <a href="/clinic/">${t('clinic.title')}</a></p>
  </div></main>`.s;
  $('#lang').onclick = () => { setLang(lang === 'ar' ? 'en' : 'ar'); showLogin($('#email').value); };
  $('#lf').onsubmit = async (ev) => {
    ev.preventDefault();
    const { email, password } = formData($('#lf'));
    if (!email || !password) {
      $('#email').setAttribute('aria-invalid', String(!email)); $('#password').setAttribute('aria-invalid', String(!password));
      return showError($('#lf-err'), new Error(t('login.missing')));
    }
    try {
      const r = await api('POST', '/api/auth/login', { email, password, app: 'patient' });
      session.set(r.token);
      boot();
    } catch (e) { showError($('#lf-err'), e); }
  };
  const d = await demoAccounts();
  if (d.patients && d.patients.length && $('#demo')) {
    $('#demo').innerHTML = html`<p class="small muted">${t('demo.password')} <code dir="ltr">${d.password}</code></p>
      ${d.patients.map((p) => html`<button type="button" class="btn" data-email="${p.email}">${nameHtml(p.name, p.name_ar)}</button>`)}`.s;
    $$('#demo [data-email]').forEach((b) => { b.onclick = () => { $('#email').value = b.dataset.email; $('#password').value = d.password; $('#password').focus(); }; });
  }
}

// ================================================================ shell
function shell(me) {
  ME = me;
  $('#root').innerHTML = html`<a class="skip" href="#view">${t('skip')}</a>
    <header class="app-head">
      <span class="brand"><span class="mark" aria-hidden="true">معك</span><span class="sr-only">Ma'ak</span></span>
      <div class="who"><b><bdi>${pick(me.patient.name, me.patient.name_ar)}</bdi></b><div class="small muted ltr">${me.patient.mrn}</div></div>
      ${langBtn()}
      <button type="button" class="btn ghost" id="out" aria-label="${t('signout')}">${icon.logout}<span class="hide-xs">${t('signout')}</span></button>
    </header>
    <main id="view" tabindex="-1"></main>
    <nav class="tabs" aria-label="${t('p.sections')}">
      <a href="#/home" data-tab="home">${icon.home}<span>${t('p.tab.home')}</span></a>
      <a href="#/record" data-tab="record">${icon.file}<span>${t('p.tab.record')}</span></a>
      <a href="#/share" data-tab="share">${icon.shield}<span>${t('p.tab.share')}</span></a>
    </nav>`.s;
  $('.skip').onclick = (e) => { e.preventDefault(); view().focus(); };
  $('#lang').onclick = () => { setLang(lang === 'ar' ? 'en' : 'ar'); shell(ME); };
  $('#out').onclick = async () => {
    try { await api('POST', '/api/auth/logout'); } catch { /* ignore */ }
    session.set(null); location.hash = ''; showLogin();
  };
  const h = location.hash.slice(2);
  show(['home', 'record', 'share'].includes(h) ? h : 'home', false);
}

async function show(tab, focus = true) {
  TAB = tab;
  clearInterval(timer); clearInterval(show.cd);
  $$('.tabs a').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  try {
    if (tab === 'home') await viewHome();
    if (tab === 'record') await viewRecord();
    if (tab === 'share') await viewShare();
  } catch (e) { view().innerHTML = msg('error', e.message).s; }
  if (focus) { const h1 = $('#view h1') || view(); h1.setAttribute('tabindex', '-1'); h1.focus(); }
}

// ================================================================ HOME: appointments + written reminders
async function viewHome() {
  document.title = `${t('p.tab.home')} — Ma'ak`;
  const r = await api('GET', '/api/me/record');
  const acc = await api('GET', '/api/me/access');
  view().innerHTML = html`
    <h1>${t('p.hello', { name: pick(r.patient.name, r.patient.name_ar).split(' ')[0] })}</h1>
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
  view().innerHTML = html`
    <h1>${t('p.tab.record')}</h1>
    <p class="muted">${t('p.record.lead')}</p>
    <section class="card" aria-labelledby="pp-h" style="margin-top:1rem">
      <h2 id="pp-h">${t('profile.h')}</h2>
      <dl class="kv">
        <dt>${t('profile.allergies')}</dt><dd>${prof.allergies || t('none.recorded')}</dd>
        <dt>${t('profile.chronic')}</dt><dd>${prof.chronic_conditions || t('none.recorded')}</dd>
        <dt>${t('profile.meds')}</dt><dd>${prof.current_medications || t('none.recorded')}</dd>
      </dl>
    </section>
    <h2 class="section-title">${t('p.visits')}</h2>
    ${r.visits.length ? r.visits.map((v) => html`<article class="card visit" aria-labelledby="pv${v.visit_id}">
      <h3 id="pv${v.visit_id}">${fmtLong(v.visit_date)}</h3>
      <p class="small muted">${pick(v.doctor_name, v.doctor_name_ar)} · ${pick(v.clinic_name, v.clinic_name_ar)}</p>
      ${v.diagnosis ? html`<p style="margin-top:.5rem"><b>${t('c.diagnosis')}:</b> ${v.diagnosis}</p>` : ''}
      ${v.shareable_summary ? html`<p style="margin-top:.4rem">${v.shareable_summary}</p>` : ''}
      ${v.treatment_plan ? html`<p style="margin-top:.4rem"><b>${t('c.plan')}:</b> ${v.treatment_plan}</p>` : ''}
      ${v.prescriptions.length ? html`<h4 class="rx-h">${icon.pill} ${t('rx.h')}</h4><ul class="rx-list">${v.prescriptions.map((x) => html`<li>
        <b>${x.drug}</b> ${x.dose ? html`— ${x.dose}` : ''}
        <div class="small">${[x.route ? t(`route.${x.route}`) : '', x.frequency, x.duration].filter(Boolean).join(' · ')}</div>
        ${x.instructions ? html`<div class="small muted">${x.instructions}</div>` : ''}</li>`)}</ul>
        <button type="button" class="btn small" data-print="${v.visit_id}" style="margin-top:.6rem">${icon.print}${t('rx.print')}</button>` : ''}
      ${v.follow_up_due ? html`<p class="small" style="margin-top:.6rem"><b>${t('c.followup')}:</b> ${fmtDate(v.follow_up_due)}</p>` : ''}
    </article>`) : html`<p class="card muted">${t('p.visits.none')}</p>`}`.s;
  $$('[data-print]').forEach((b) => { b.onclick = () => window.open(`/clinic/print.html?visit=${b.dataset.print}&app=patient&lang=${lang}`, '_blank'); });
}

// ================================================================ SHARE: code, requests, clinics with access, log
async function viewShare() {
  document.title = `${t('p.tab.share')} — Ma'ak`;
  const a = await api('GET', '/api/me/access');
  clearInterval(show.cd);
  const sig = JSON.stringify([a.code && a.code.code_id, a.requests.map((q) => q.request_id), a.clinics.map((c) => c.clinic_id)]);
  view().innerHTML = html`
    <h1>${t('p.tab.share')}</h1>
    <p class="muted">${t('p.share.lead')}</p>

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
      ${a.clinics.length ? a.clinics.map((c) => html`<article class="card row">
        <div style="flex:1"><b>${pick(c.clinic_name, c.clinic_name_ar)}</b><div class="small muted">${t('p.since', { date: fmtStamp(c.granted_at) })}</div></div>
        <button type="button" class="btn danger" data-revoke="${c.clinic_id}" data-name="${pick(c.clinic_name, c.clinic_name_ar)}">${t('p.revoke')}<span class="sr-only"> — ${pick(c.clinic_name, c.clinic_name_ar)}</span></button>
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
