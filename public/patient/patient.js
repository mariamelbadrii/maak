// Ma'ak — patient app (phone-first PWA).
import {
  api, html, $, $$, ymd, daysBetween, fmtDate, fmtLong, fmtDay, fmtTime, relDay,
  nameHtml, toast, icon, store, roleSwitcher, bindRoleSwitcher, formatCode,
} from '/shared.js';

const view = $('#view');
const dlg = $('#dlg');
const S = { pid: null, tab: 'record', timer: null, clinics: [], lastAccess: null };

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/patient/sw.js', { scope: '/patient/' }).catch(() => {});
}

init();
async function init() {
  $$('[data-icon]').forEach((el) => { el.innerHTML = String(icon[el.dataset.icon]); });
  const fromUrl = Number(new URLSearchParams(location.search).get('p'));
  if (fromUrl) store.set('patient', fromUrl);

  let patients = [];
  try {
    [S.clinics, patients] = await Promise.all([api('GET', '/api/clinics'), api('GET', '/api/demo/patients')]);
  } catch { /* offline with nothing cached */ }
  S.pid = store.get('patient') || patients[0]?.patient_id;
  if (patients.length && !patients.some((p) => p.patient_id === S.pid)) S.pid = patients[0].patient_id;
  store.set('patient', S.pid);

  const who = $('#who');
  who.innerHTML = String(html`${patients.map((p) => html`<option value="${p.patient_id}" ${p.patient_id === S.pid ? 'selected' : ''}>${p.name}</option>`)}`);
  who.onchange = () => { S.pid = Number(who.value); store.set('patient', S.pid); store.set('lastPatient', S.pid); show(S.tab); };

  if (S.clinics.length) {
    $('#roles').innerHTML = String(roleSwitcher(S.clinics, 'patient'));
    bindRoleSwitcher($('#roles'));
  }
  $('#menu-btn').onclick = openRoleMenu;
  $$('.tabs button').forEach((b) => (b.onclick = () => show(b.dataset.tab)));
  window.addEventListener('hashchange', () => { if (location.hash.slice(1) !== S.tab) show(location.hash.slice(1)); });
  show(location.hash.slice(1) || 'record');
}

function show(tab) {
  S.tab = ['record', 'followups', 'access'].includes(tab) ? tab : 'record';
  history.replaceState(null, '', `${location.pathname}${location.search}#${S.tab}`);
  $$('.tabs button').forEach((b) => (b.dataset.tab === S.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  clearInterval(S.timer);
  view.scrollTop = 0;
  ({ record: viewRecord, followups: viewFollowups, access: viewAccess })[S.tab]().catch(showError);
}
const papi = (method, path) => api(method, `/api/patient/${S.pid}${path}`);
const offline = (d) => { $('#offline').hidden = !(d && d.__offline); return d; };

function showError(e) {
  view.innerHTML = String(html`<div class="pcard"><strong>${e.offline ? 'You are offline' : 'Something went wrong'}</strong>
    <p class="muted small" style="margin-top:6px">${e.offline ? 'Open the app once while connected to the clinic server so your record is saved on this phone.' : e.message}</p></div>`);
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
  const d = offline(await papi('GET', '/record'));
  const p = d.patient;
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
  const d = offline(await papi('GET', '/record'));
  view.innerHTML = String(html`<h1 style="font-size:24px;margin-bottom:16px">My follow-ups</h1>
    ${d.followups.length ? d.followups.map((f) => html`<div style="margin-bottom:14px">${reminderCard(f, d.today)}</div>`)
      : html`<div class="pcard muted">No follow-ups. Your doctor sets one when you need to come back.</div>`}
    <p class="muted small" style="margin-top:8px">A reminder disappears into “booked” once the clinic books your next appointment.</p>`);
}

// ------------------------------------------------------------------ access
async function viewAccess() {
  const draw = async (first) => {
    const a = offline(await papi('GET', '/access'));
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

      ${a.history.length ? html`<div class="p-section">Revoked</div>${a.history.map((h) => html`<div class="hist">${h.clinic_name} — granted ${fmtDate(h.redeemed_at.slice(0, 10))}, revoked</div>`)}` : ''}`);

    $('#gen')?.addEventListener('click', async () => {
      try { await papi('POST', '/codes'); await draw(true); }
      catch (e) { toast(e.offline ? 'You are offline — a code needs the clinic server' : e.message); }
    });
    $$('[data-cancel]').forEach((b) => (b.onclick = async () => { await papi('POST', `/codes/${b.dataset.cancel}/cancel`); await draw(true); }));
    $$('[data-revoke]').forEach((b) => (b.onclick = () => confirmRevoke(Number(b.dataset.revoke), b.dataset.name, () => draw(true))));
  };
  S.lastAccess = null;
  await draw(true);
  S.timer = setInterval(() => draw(false).catch(() => {}), 2500); // see the clinic redeem it live
}

function confirmRevoke(clinicId, name, done) {
  dlg.innerHTML = String(html`<div class="dlg-head"><h2>Revoke access?</h2></div>
    <div class="dlg-body"><p><b>${name}</b> will immediately stop seeing visits from your other clinics. It keeps only the visits it wrote itself.</p></div>
    <div class="dlg-foot"><button class="btn" id="no">Keep access</button><div class="spacer"></div><button class="btn danger" id="yes">Revoke</button></div>`);
  $('#no', dlg).onclick = () => dlg.close();
  $('#yes', dlg).onclick = async () => {
    try { await papi('POST', `/access/${clinicId}/revoke`); dlg.close(); toast(`${name} no longer has access`); done(); }
    catch (e) { toast(e.offline ? 'You are offline — try again when connected' : e.message); }
  };
  dlg.showModal();
}

function openRoleMenu() {
  dlg.innerHTML = String(html`<div class="dlg-head"><h2>Switch role</h2></div>
    <div class="dlg-body"><p class="muted small" style="margin-bottom:12px">Prototype: no logins — this is how you change who you are.</p>
      <div class="stack">${S.clinics.map((c) => html`<a class="btn block" href="/clinic/?clinic=${c.clinic_id}">${c.name}</a>`)}</div></div>
    <div class="dlg-foot"><div class="spacer"></div><button class="btn" id="close">Close</button></div>`);
  $('#close', dlg).onclick = () => dlg.close();
  dlg.showModal();
}
