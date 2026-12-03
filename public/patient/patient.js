// Ma'ak — patient app (phone-first PWA). Sign in with phone number + PIN.
import {
  api, html, $, $$, daysBetween, fmtDate, fmtLong, fmtDay, fmtTime, relDay,
  toast, icon, formatCode, useSession, session, demoAccounts,
} from '/shared.js';

useSession('patient');

const view = $('#view');
const dlg = $('#dlg');
const S = { tab: 'record', timer: null, lastAccess: null, me: null };

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/patient/sw.js', { scope: '/patient/' }).catch(() => {});
}
$$('[data-icon]').forEach((el) => { el.innerHTML = String(icon[el.dataset.icon]); });
$$('.tabs button').forEach((b) => (b.onclick = () => show(b.dataset.tab)));
$('#menu-btn').onclick = openMenu;
window.addEventListener('hashchange', () => { if (S.me && location.hash.slice(1) !== S.tab) show(location.hash.slice(1)); });
window.addEventListener('maak:signedout', () => signedOut('Your session ended. Please sign in again.'));
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
start();

async function start() {
  if (!session.get()) return showLogin();
  try {
    const me = await api('GET', '/api/auth/me');
    if (!me.patient) { session.set(null); return showLogin('That is a clinic account — use the clinic app.'); }
    S.me = me.patient;
  } catch (e) {
    if (e.offline) { S.me = { name: '' }; } else return;
  }
  $('#who-name').textContent = S.me.name ? S.me.name.split(' ')[0] : '';
  $('#menu-btn').hidden = false;
  $('#tabs').hidden = false;
  show(location.hash.slice(1) || 'record');
}

// ------------------------------------------------------------------ sign in
async function showLogin(message) {
  clearInterval(S.timer);
  S.me = null;
  $('#tabs').hidden = true;
  $('#menu-btn').hidden = true;
  $('#who-name').textContent = '';
  $('#offline').hidden = true;
  view.innerHTML = String(html`<div class="p-login">
      <h1>Sign in</h1>
      <p class="explain">Use the phone number your clinic registered and the 6-digit PIN they gave you.</p>
      <form id="lf" class="stack">
        <label class="field"><span>Phone number</span><input type="tel" name="phone" inputmode="tel" autocomplete="tel" required placeholder="010…"></label>
        <label class="field"><span>PIN</span><input type="password" name="pin" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="current-password" required placeholder="6 digits"></label>
        <p class="error-text" id="lmsg">${message || ''}</p>
        <button class="btn primary lg block">Sign in</button>
      </form>
      <p class="muted small" style="margin-top:14px">Forgot your PIN? Your clinic’s front desk can issue a new one.</p>
      <div id="demo"></div>
    </div>`);
  const form = $('#lf');
  const signIn = async (phone, pin) => {
    $('#lmsg').textContent = '';
    try {
      const r = await api('POST', '/api/auth/login', { phone, pin });
      session.set(r.token);
      location.hash = '#record';
      start();
    } catch (e) { $('#lmsg').textContent = e.offline ? 'You are offline — signing in needs a connection.' : e.message; }
  };
  form.onsubmit = (e) => { e.preventDefault(); signIn(form.phone.value, form.pin.value); };

  const demo = await demoAccounts();
  if (!demo.patients.length || !$('#demo')) return;
  $('#demo').innerHTML = String(html`<div class="p-section">Demo patients · PIN ${demo.pin}</div>
    ${demo.patients.map((p) => html`<button type="button" class="pcard demo-pt" data-phone="${p.phone}">
      <b>${p.name}</b>${p.name_ar ? html` <span class="name-ar" dir="rtl">${p.name_ar}</span>` : ''}<div class="muted small num">${p.phone}</div></button>`)}`);
  $$('[data-phone]').forEach((b) => (b.onclick = () => signIn(b.dataset.phone, demo.pin)));
}

async function signOut() {
  await api('POST', '/api/auth/logout').catch(() => {});
  signedOut();
}
function signedOut(message) {
  session.set(null);
  navigator.serviceWorker?.controller?.postMessage('signed-out');
  if (dlg.open) dlg.close();
  showLogin(message);
}

function openMenu() {
  dlg.innerHTML = String(html`<div class="dlg-head"><h2>${S.me?.name || 'Account'}</h2></div>
    <div class="dlg-body stack">
      ${S.me?.phone ? html`<p class="muted num">${S.me.phone}</p>` : ''}
      <button class="btn block" id="m-out">${icon.logout} Sign out</button>
      <a class="btn block" href="/">${icon.home} Ma’ak home</a>
    </div>
    <div class="dlg-foot"><div class="spacer"></div><button class="btn" id="m-close">Close</button></div>`);
  $('#m-out', dlg).onclick = signOut;
  $('#m-close', dlg).onclick = () => dlg.close();
  dlg.showModal();
}

// ------------------------------------------------------------------ tabs
function show(tab) {
  S.tab = ['record', 'followups', 'access'].includes(tab) ? tab : 'record';
  history.replaceState(null, '', `${location.pathname}#${S.tab}`);
  $$('.tabs button').forEach((b) => (b.dataset.tab === S.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  clearInterval(S.timer);
  view.scrollTop = 0;
  ({ record: viewRecord, followups: viewFollowups, access: viewAccess })[S.tab]().catch(showError);
}
const offline = (d) => { $('#offline').hidden = !(d && d.__offline); return d; };

function showError(e) {
  if (e.code === 'auth') return;
  view.innerHTML = String(html`<div class="pcard"><strong>${e.offline ? 'You are offline' : 'Something went wrong'}</strong>
    <p class="muted small" style="margin-top:6px">${e.offline ? 'Open the app once while connected so your record is saved on this phone.' : e.message}</p></div>`);
}

// ------------------------------------------------------------------ reminder card
function reminderCard(f, today) {
  if (f.booked) {
    return html`<div class="remind booked"><div class="k">${icon.calendar} Follow-up booked</div>
      <div class="when">${fmtDay(f.booked.starts_at)} · ${fmtTime(f.booked.starts_at)}</div>
      <div class="where">${f.booked.doctor_name}, ${f.clinic_name}</div></div>`;
  }
  const n = daysBetween(today, f.due);
  return html`<div class="remind ${n < 0 ? 'over' : ''}"><div class="k">${icon.bell} ${n < 0 ? 'Follow-up overdue' : 'Follow-up due'}</div>
    <div class="when">${fmtLong(f.due)}</div>
    <div class="rel">${n < 0 ? `${-n} day${n === -1 ? '' : 's'} overdue` : relDay(f.due, today)}${f.reason ? html` · <bdi dir="auto">${f.reason}</bdi>` : ''}</div>
    <div class="where">${f.doctor_name}, ${f.clinic_name}</div>
    ${f.clinic_phone ? html`<a class="btn block" href="tel:${f.clinic_phone.replace(/\s/g, '')}">${icon.phone} Call ${f.clinic_phone} to book</a>` : ''}</div>`;
}

// ------------------------------------------------------------------ my record
async function viewRecord() {
  const d = offline(await api('GET', '/api/me/record'));
  const p = d.patient;
  S.me = { ...S.me, ...p };
  $('#who-name').textContent = p.name.split(' ')[0];
  const next = d.followups.find((f) => !f.booked) || d.followups[0];
  view.innerHTML = String(html`
    <div class="hello"><h1>Hello, <bdi dir="auto">${p.name.split(' ')[0]}</bdi></h1>${p.name_ar ? html`<div class="name-ar" dir="rtl">${p.name_ar}</div>` : ''}</div>
    ${next ? reminderCard(next, d.today) : ''}
    ${d.appointments.length ? html`<div class="p-section">Upcoming appointments</div>
      ${d.appointments.map((a) => html`<div class="pcard"><div class="top"><span class="date">${fmtDay(a.starts_at)} · ${fmtTime(a.starts_at)}</span></div>
        <div class="clin">${a.doctor_name}, ${a.clinic_name}</div>${a.reason ? html`<div class="sum" dir="auto">${a.reason}</div>` : ''}</div>`)}` : ''}
    <div class="p-section">My visits · ${d.visits.length}</div>
    ${d.visits.length ? d.visits.map((v) => html`<article class="pcard">
        <div class="top"><span class="date">${fmtDate(v.visit_date)}</span></div>
        <div class="clin">${v.doctor_name} · ${v.clinic_name}</div>
        ${v.diagnosis ? html`<div class="dx" dir="auto">${v.diagnosis}</div>` : ''}
        ${v.shareable_summary ? html`<div class="sum" dir="auto">${v.shareable_summary}</div>` : ''}
        ${v.prescriptions.length ? html`<ul class="rx-list">${v.prescriptions.map((r) => html`<li dir="auto"><b>${r.drug}</b> ${r.dose || ''}${r.frequency ? ` — ${r.frequency}` : ''}${r.days ? ` — ${r.days} days` : ''}</li>`)}</ul>` : ''}
      </article>`)
    : html`<div class="pcard muted">No visits yet.</div>`}`);
}

// ------------------------------------------------------------------ follow-ups
async function viewFollowups() {
  const d = offline(await api('GET', '/api/me/record'));
  view.innerHTML = String(html`<h1 style="font-size:24px;margin-bottom:16px">My follow-ups</h1>
    ${d.followups.length ? d.followups.map((f) => html`<div style="margin-bottom:14px">${reminderCard(f, d.today)}</div>`)
      : html`<div class="pcard muted">No follow-ups. Your doctor sets one when you need to come back.</div>`}
    <p class="muted small" style="margin-top:8px">A reminder turns into “booked” once the clinic books your next appointment.</p>`);
}

// ------------------------------------------------------------------ access
const ACTION = { opened_record: 'opened your record', redeemed_code: 'used your access code' };

async function viewAccess() {
  const draw = async (first) => {
    const a = offline(await api('GET', '/api/me/access'));
    const sig = JSON.stringify(a);
    if (!first && sig === S.lastAccess) return;
    if (!first && S.lastAccess) {
      const before = JSON.parse(S.lastAccess);
      for (const c of a.clinics) if (!before.clinics.some((b) => b.clinic_id === c.clinic_id)) toast(`${c.clinic_name} used your code`);
    }
    S.lastAccess = sig;
    render(a);
  };
  const render = (a) => {
    const pending = a.pending[0];
    view.innerHTML = String(html`<h1 style="font-size:24px">Who can see my record</h1>
      <p class="explain">Give a clinic a one-time code and it can read the summaries and prescriptions from all your clinics.
        Doctors’ private notes never leave the clinic that wrote them. You can take access back at any time.</p>

      ${pending ? html`<div class="code-panel">
          <div class="muted small">Read this code to the receptionist</div>
          <div class="code-big" aria-label="Code ${pending.code.split('').join(' ')}">${formatCode(pending.code)}</div>
          <div class="wait"><span class="pulse"></span> Waiting for a clinic to use it · works once</div>
          <div style="margin-top:14px"><button class="btn" data-cancel="${pending.grant_id}">Cancel this code</button></div>
        </div>`
      : html`<button class="btn primary lg block" id="gen">${icon.key} Generate access code</button>`}

      <div class="p-section">Clinics with access · ${a.clinics.length}</div>
      ${a.clinics.length ? a.clinics.map((c) => html`<div class="pcard holder">
          <div style="flex:1"><div class="nm">${c.clinic_name}</div><div class="since">Since ${fmtDate(c.granted_at.slice(0, 10))} · ${c.area || ''}</div></div>
          <button class="btn danger" data-revoke="${c.clinic_id}" data-name="${c.clinic_name}">Revoke</button></div>`)
        : html`<div class="pcard muted">No other clinic can see your record. Each clinic still sees the visits it wrote itself.</div>`}

      ${a.history.length ? html`<div class="p-section">Revoked</div>${a.history.map((h) => html`<div class="hist">${h.clinic_name} — granted ${fmtDate(h.redeemed_at.slice(0, 10))}, revoked</div>`)}` : ''}

      <div class="p-section">Access history</div>
      ${a.log.length ? html`<div class="pcard log">${a.log.map((l) => html`<div class="log-row">
          <div><b>${l.clinic_name}</b> ${ACTION[l.action] || l.action}${l.by_name ? html` <span class="muted">· ${l.by_name}</span>` : ''}</div>
          <div class="muted small num">${fmtDate(l.accessed_at.slice(0, 10))} · ${l.accessed_at.slice(11, 16)}</div></div>`)}</div>`
        : html`<div class="pcard muted">No clinic has opened your record yet.</div>`}`);

    $('#gen')?.addEventListener('click', async () => {
      try { await api('POST', '/api/me/codes'); await draw(true); }
      catch (e) { toast(e.offline ? 'You are offline — a code needs a connection' : e.message); }
    });
    $$('[data-cancel]').forEach((b) => (b.onclick = async () => { await api('POST', `/api/me/codes/${b.dataset.cancel}/cancel`); await draw(true); }));
    $$('[data-revoke]').forEach((b) => (b.onclick = () => confirmRevoke(Number(b.dataset.revoke), b.dataset.name, () => draw(true))));
  };
  S.lastAccess = null;
  await draw(true);
  S.timer = setInterval(() => draw(false).catch(() => {}), 3000); // see the clinic redeem it live
}

function confirmRevoke(clinicId, name, done) {
  dlg.innerHTML = String(html`<div class="dlg-head"><h2>Revoke access?</h2></div>
    <div class="dlg-body"><p><b>${name}</b> will immediately stop seeing visits from your other clinics. It keeps only the visits it wrote itself.</p></div>
    <div class="dlg-foot"><button class="btn" id="no">Keep access</button><div class="spacer"></div><button class="btn danger" id="yes">Revoke</button></div>`);
  $('#no', dlg).onclick = () => dlg.close();
  $('#yes', dlg).onclick = async () => {
    try { await api('POST', `/api/me/access/${clinicId}/revoke`); dlg.close(); toast(`${name} no longer has access`); done(); }
    catch (e) { toast(e.offline ? 'You are offline — try again when connected' : e.message); }
  };
  dlg.showModal();
}
