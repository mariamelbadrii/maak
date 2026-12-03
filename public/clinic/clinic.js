// Ma'ak — clinic interface (front desk + doctor). Vanilla JS, hash routing.
import {
  api, html, raw, $, $$, ymd, addDays, addMonths, daysBetween,
  fmtDate, fmtLong, fmtDay, fmtTime, relDay, age, nameHtml, toast, icon, store,
  useSession, session, demoAccounts,
} from '/shared.js';

useSession('clinic');

const DAY_START = 9 * 60;   // 09:00
const DAY_END = 22 * 60;    // 22:00
const SLOT = 15;            // minutes per grid row
const ROW_PX = 36;          // keep in sync with .cal --row
const CANCEL_REASONS = ['Patient request', 'Patient did not attend', 'Doctor unavailable', 'Rescheduled', 'Clinic closed', 'Other'];

const S = { me: null, clinic: null, timer: null };
const main = $('#main');
const dlg = $('#dlg');
const isDoctor = () => S.me && S.me.role === 'doctor';

// ------------------------------------------------------------------ boot
$$('[data-icon]').forEach((el) => { el.innerHTML = String(icon[el.dataset.icon]); });
window.addEventListener('hashchange', () => S.me && route());
window.addEventListener('maak:signedout', () => showLogin('Your session ended. Please sign in again.'));
$('#btn-logout').onclick = async () => { await api('POST', '/api/auth/logout').catch(() => {}); session.set(null); showLogin(); };
$('#btn-phone').onclick = showPhoneQr;
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
start();

async function start() {
  if (!session.get()) return showLogin();
  try {
    const me = await api('GET', '/api/auth/me');
    if (!me.clinic) { session.set(null); return showLogin('That is a patient account — use the patient app.'); }
    S.me = me.user; S.clinic = me.clinic;
  } catch { return showLogin(); }
  $('#login').hidden = true;
  $('#app').hidden = false;
  const tint = S.clinic.clinic_id === 1 ? 'nile' : 'shams';
  $('#whoami').innerHTML = String(html`<span class="dot" style="background:var(--${tint})"></span>${S.clinic.name} <span class="area">· ${S.clinic.area}</span>`);
  $('#user').innerHTML = String(html`<span>${S.me.display_name}</span><span class="pill ${isDoctor() ? 'booked' : 'neutral'}">${isDoctor() ? 'Doctor' : 'Front desk'}</span>`);
  document.title = `Ma'ak — ${S.clinic.name}`;
  refreshFollowupCount();
  route();
}

// ------------------------------------------------------------------ sign in
async function showLogin(message) {
  clearInterval(S.timer);
  S.me = null;
  if (dlg.open) dlg.close();
  $('#app').hidden = true;
  const box = $('#login');
  box.hidden = false;
  box.innerHTML = String(html`<div class="login-card card">
      <a class="brand" href="/"><span class="mark">معك</span><span>Ma'ak</span></a>
      <h1>Clinic sign in</h1>
      <p class="muted">Front desk and doctors. Patients use the <a href="/patient/">patient app</a>.</p>
      <form id="lf" class="stack">
        <label class="field"><span>Username</span><input type="text" name="username" autocomplete="username" autocapitalize="off" required></label>
        <label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>
        <p class="error-text" id="lmsg">${message || ''}</p>
        <button class="btn primary lg block">Sign in</button>
      </form>
    </div>
    <div class="demo-card card" id="demo" hidden></div>`);
  const form = $('#lf');
  const signIn = async (username, password) => {
    $('#lmsg').textContent = '';
    try {
      const r = await api('POST', '/api/auth/login', { username, password });
      session.set(r.token);
      if (!location.hash) location.hash = '#/day';
      start();
    } catch (e) { $('#lmsg').textContent = e.message; }
  };
  form.onsubmit = (e) => { e.preventDefault(); signIn(form.username.value, form.password.value); };
  form.username.focus();

  const demo = await demoAccounts();
  if (!demo.staff.length) return;
  const byClinic = {};
  for (const u of demo.staff) (byClinic[u.clinic_name] ||= []).push(u);
  const d = $('#demo');
  d.hidden = false;
  d.innerHTML = String(html`<h2>Demo accounts</h2><p class="muted small">Password for all: <code>${demo.password}</code>. Click to sign in.</p>
    ${Object.entries(byClinic).map(([clinic, users]) => html`<div class="demo-group"><div class="field-label">${clinic}</div>
      ${users.map((u) => html`<button type="button" class="demo-btn" data-u="${u.username}"><b>${u.display_name}</b>
        <span class="muted">${u.role === 'doctor' ? 'Doctor — writes visits' : 'Front desk'} · <code>${u.username}</code></span></button>`)}</div>`)}`);
  $$('[data-u]', d).forEach((b) => (b.onclick = () => signIn(b.dataset.u, demo.password)));
}

// ------------------------------------------------------------------ router
function route() {
  clearInterval(S.timer);
  const [path, qs] = (location.hash.slice(1) || '/day').split('?');
  const q = new URLSearchParams(qs || '');
  const parts = path.split('/').filter(Boolean);
  const nav = parts[0] === 'patient' || parts[0] === 'visit' ? 'patients' : parts[0];
  $$('.side a[data-nav]').forEach((a) => (a.dataset.nav === nav ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const views = { day: viewDay, patients: viewPatients, patient: viewPatient, visit: viewVisit, followups: viewFollowups, redeem: viewRedeem };
  (views[parts[0]] || viewDay)(parts.slice(1), q).catch(showError);
}
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

function showError(e) {
  if (e.code === 'auth') return;
  main.innerHTML = String(html`<div class="card empty"><h2>Something went wrong</h2><p class="muted" style="margin-top:8px">${e.message}</p></div>`);
}

// ================================================================== DAY VIEW
async function viewDay(_, q) {
  const date = q.get('d') || ymd();
  const appts = await api('GET', `/api/clinic/appointments?date=${date}`);
  const docs = S.clinic.doctors;
  const isToday = date === ymd();
  const rows = (DAY_END - DAY_START) / SLOT;
  const times = [];
  for (let m = DAY_START; m < DAY_END; m += 60) times.push(`${String(m / 60).padStart(2, '0')}:00`);
  const count = (s) => appts.filter((a) => a.status === s).length;
  const remaining = (list) => list.filter((a) => a.status === 'booked' || a.status === 'walk_in').length;

  main.innerHTML = String(html`
    <div class="page-head">
      <div class="day-nav">
        <button class="btn" data-day="${addDays(date, -1)}" aria-label="Previous day">${icon.left}</button>
        <button class="btn" data-day="${ymd()}" ${isToday ? 'disabled' : ''}>Today</button>
        <button class="btn" data-day="${addDays(date, 1)}" aria-label="Next day">${icon.right}</button>
        <input type="date" id="pick-date" value="${date}" aria-label="Go to date">
      </div>
      <div class="day-title">${fmtLong(date)}</div>
      <div class="spacer"></div>
      <button class="btn" id="btn-walkin">${icon.walk} Add walk-in</button>
      <button class="btn primary" id="btn-book">${icon.plus} New appointment</button>
    </div>
    <div class="legend">
      ${isToday ? html`<span class="remaining">${remaining(appts)} patient${remaining(appts) === 1 ? '' : 's'} remaining today</span>` : ''}
      <span class="pill booked">${count('booked')} booked</span>
      <span class="pill walk_in">${count('walk_in')} walk-in</span>
      <span class="pill completed">${count('completed')} seen</span>
      <span class="pill cancelled">${count('cancelled')} cancelled</span>
      <span class="muted small" style="align-self:center">Click an empty slot to book. Click an appointment to reschedule or cancel.</span>
    </div>
    <div class="cal" style="grid-template-columns: 76px repeat(${docs.length}, minmax(220px, 1fr)); --row:${ROW_PX}px">
      <div class="cal-head">
        <div></div>
        ${docs.map((d) => {
          const mine = appts.filter((a) => a.doctor_id === d.doctor_id);
          return html`<div><div class="doc-name">${d.name}</div><div class="doc-spec">${d.specialty}${isToday ? html` · <b>${remaining(mine)} left</b>` : ''}</div></div>`;
        })}
      </div>
      <div class="cal-times" style="height:${rows * ROW_PX}px">${times.map((t) => html`<div class="t">${t}</div>`)}</div>
      ${docs.map((d) => html`<div class="cal-col" data-doctor="${d.doctor_id}" style="height:${rows * ROW_PX}px">
        ${layoutColumn(appts.filter((a) => a.doctor_id === d.doctor_id))}
        ${isToday ? nowLine() : ''}
      </div>`)}
    </div>`);

  $$('[data-day]').forEach((b) => (b.onclick = () => go(`#/day?d=${b.dataset.day}`)));
  $('#pick-date').onchange = (e) => e.target.value && go(`#/day?d=${e.target.value}`);
  const defaultDoc = S.me.doctor_id || docs[0].doctor_id;
  $('#btn-book').onclick = () => openBooking({ date, doctor_id: defaultDoc, time: nextSlot(date) });
  $('#btn-walkin').onclick = () => openBooking({ date: ymd(), doctor_id: defaultDoc, time: nextSlot(ymd()), walkIn: true });

  $$('.cal-col').forEach((col) => {
    const ghost = document.createElement('div');
    ghost.className = 'ghost-slot'; ghost.hidden = true; col.append(ghost);
    const slotAt = (e) => Math.max(0, Math.min(rows - 1, Math.floor((e.clientY - col.getBoundingClientRect().top) / ROW_PX)));
    col.onmousemove = (e) => {
      if (e.target.closest('.appt')) { ghost.hidden = true; return; }
      const i = slotAt(e); ghost.hidden = false; ghost.style.top = `${i * ROW_PX + 1}px`;
      ghost.textContent = `+ ${minToTime(DAY_START + i * SLOT)}`;
    };
    col.onmouseleave = () => { ghost.hidden = true; };
    col.onclick = (e) => {
      const el = e.target.closest('.appt');
      if (el) return openBooking({ appointment: appts.find((a) => a.appointment_id === Number(el.dataset.id)) });
      openBooking({ date, doctor_id: Number(col.dataset.doctor), time: minToTime(DAY_START + slotAt(e) * SLOT) });
    };
  });

  if (isToday && !S.scrolledToday) {
    S.scrolledToday = true;
    const n = new Date();
    const y = ((Math.max(DAY_START, n.getHours() * 60 + n.getMinutes() - 60) - DAY_START) / SLOT) * ROW_PX;
    window.scrollTo({ top: Math.min(y, rows * ROW_PX) });
  }
}

function layoutColumn(list) {
  // Overlapping blocks (a cancelled slot that was re-booked) sit side by side.
  const items = list.map((a) => ({ a, s: toMin(a.starts_at), e: toMin(a.starts_at) + a.duration_min })).sort((x, y) => x.s - y.s || x.e - y.e);
  const clusters = [];
  for (const it of items) {
    const c = clusters[clusters.length - 1];
    if (c && it.s < c.end) { c.items.push(it); c.end = Math.max(c.end, it.e); } else clusters.push({ items: [it], end: it.e });
  }
  const out = [];
  for (const c of clusters) {
    const lanes = [];
    for (const it of c.items) {
      let l = lanes.findIndex((end) => end <= it.s);
      if (l === -1) { l = lanes.length; lanes.push(0); }
      lanes[l] = it.e; it.lane = l;
    }
    for (const it of c.items) out.push(apptBlock(it.a, it.lane, lanes.length));
  }
  return out;
}

function apptBlock(a, lane, lanes) {
  const top = ((toMin(a.starts_at) - DAY_START) / SLOT) * ROW_PX + 1;
  const height = Math.max((a.duration_min / SLOT) * ROW_PX - 3, ROW_PX - 3);
  const short = a.duration_min <= 15;
  const w = 100 / lanes;
  const tag = { walk_in: 'Walk-in', completed: 'Seen', cancelled: `Cancelled ${a.cancelled_at ? a.cancelled_at.slice(11) : ''}`, booked: '' }[a.status];
  const title = `${fmtTime(a.starts_at)} · ${a.patient_name} · ${a.reason || ''}${a.status === 'cancelled' ? ` — cancelled ${a.cancelled_at || ''} (${a.cancel_reason || ''})` : ''}`;
  return html`<button type="button" class="appt ${a.status} ${short ? 'short' : ''}" data-id="${a.appointment_id}"
      style="top:${top}px;height:${height}px;left:calc(${lane * w}% + 4px);width:calc(${w}% - 8px)" title="${title}">
    <span class="who" dir="auto">${fmtTime(a.starts_at)} ${a.patient_name}</span>
    <span class="why" dir="auto">${a.status === 'cancelled' && a.cancel_reason ? a.cancel_reason : a.reason || ''}</span>
    ${tag ? html`<span class="tag">${tag}</span>` : ''}
  </button>`;
}

function nowLine() {
  const n = new Date(); const m = n.getHours() * 60 + n.getMinutes();
  if (m < DAY_START || m > DAY_END) return '';
  return html`<div class="now-line" style="top:${((m - DAY_START) / SLOT) * ROW_PX}px"></div>`;
}

const toMin = (stamp) => Number(stamp.slice(11, 13)) * 60 + Number(stamp.slice(14, 16));
const minToTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function nextSlot(date) {
  if (date !== ymd()) return '10:00';
  const n = new Date(); const m = n.getHours() * 60 + n.getMinutes();
  return minToTime(Math.min(Math.max(DAY_START, Math.ceil(m / SLOT) * SLOT), DAY_END - SLOT));
}
function timeOptions(selected) {
  const out = [];
  for (let m = DAY_START; m < DAY_END; m += 5) {
    const t = minToTime(m);
    if (m % SLOT === 0 || t === selected) out.push(html`<option ${t === selected ? 'selected' : ''}>${t}</option>`);
  }
  return out;
}
const statusLabel = (s) => ({ booked: 'Booked', walk_in: 'Walk-in', completed: 'Seen', cancelled: 'Cancelled' }[s]);
const bindClose = () => $$('[data-close]', dlg).forEach((b) => b.addEventListener('click', () => dlg.close()));
const errorBox = (el, e) => { el.innerHTML = String(html`<p class="error-text">${e.message}</p>`); };

// ------------------------------------------------------------------ booking dialog
function openBooking({ appointment, date, doctor_id, time, walkIn, patient }) {
  const a = appointment;
  const st = {
    patient: a ? { patient_id: a.patient_id, name: a.patient_name, name_ar: a.patient_name_ar, phone: a.patient_phone } : patient || null,
    newPatient: false,
  };
  const d0 = a ? a.starts_at.slice(0, 10) : date;
  const t0 = a ? fmtTime(a.starts_at) : time;
  const dur0 = a ? a.duration_min : 15;
  const locked = a && (a.status === 'cancelled' || a.status === 'completed');
  const title = a ? 'Appointment' : walkIn ? 'Add walk-in' : 'New appointment';

  dlg.innerHTML = String(html`
    <form id="bk">
      <div class="dlg-head"><h2>${title}</h2>${a ? html`<span class="pill ${a.status}">${statusLabel(a.status)}</span>` : ''}
        <div class="spacer"></div><button type="button" class="btn ghost" data-close aria-label="Close">${icon.x}</button></div>
      <div class="dlg-body stack">
        ${a && a.status === 'cancelled' ? html`<div class="warn">Cancelled by <b>${a.cancelled_by || '—'}</b> on ${a.cancelled_at ? `${fmtDate(a.cancelled_at)} at ${a.cancelled_at.slice(11)}` : '—'} · Reason: <b>${a.cancel_reason || '—'}</b></div>` : ''}
        <div id="pt-slot"></div>
        <div class="grid2">
          <label class="field"><span>Doctor</span>
            <select name="doctor_id" ${locked ? 'disabled' : ''}>${S.clinic.doctors.map((d) => html`<option value="${d.doctor_id}" ${d.doctor_id === (a ? a.doctor_id : doctor_id) ? 'selected' : ''}>${d.name}</option>`)}</select></label>
          <label class="field"><span>Reason</span><input type="text" name="reason" dir="auto" value="${a ? a.reason || '' : ''}" ${locked ? 'disabled' : ''} placeholder="e.g. Blood pressure check / متابعة ضغط"></label>
        </div>
        <div class="grid3">
          <label class="field"><span>Date</span><input type="date" name="date" value="${d0}" required ${locked ? 'disabled' : ''}></label>
          <label class="field"><span>Time</span><select name="time" ${locked ? 'disabled' : ''}>${timeOptions(t0)}</select></label>
          <label class="field"><span>Duration</span><select name="duration_min" ${locked ? 'disabled' : ''}>${[10, 15, 20, 30, 45, 60].map((m) => html`<option value="${m}" ${m === dur0 ? 'selected' : ''}>${m} min</option>`)}</select></label>
        </div>
        <div id="cancel-box" hidden>
          <span class="field-label">Why is it being cancelled?</span>
          <div class="chips">${CANCEL_REASONS.map((r) => html`<button type="button" class="chip" data-reason="${r}">${r}</button>`)}</div>
        </div>
        <div id="bk-msg"></div>
      </div>
      <div class="dlg-foot">
        ${a ? html`
          ${a.status === 'cancelled'
            ? html`<button type="button" class="btn" id="bk-restore">Restore booking</button>`
            : a.status !== 'completed' ? html`<button type="button" class="btn danger" id="bk-cancel">Cancel appointment</button>` : ''}
          <a class="btn" href="#/patient/${a.patient_id}" data-close>${icon.file} Open record</a>
          ${isDoctor() && !locked ? html`<a class="btn" href="#/visit/${a.patient_id}?appt=${a.appointment_id}" data-close>Start visit</a>` : ''}
          <div class="spacer"></div>
          ${locked ? '' : html`<button type="submit" class="btn primary">Save changes</button>`}`
        : html`<div class="spacer"></div><button type="button" class="btn" data-close>Close</button>
               <button type="submit" class="btn primary">${walkIn ? 'Add walk-in' : 'Book appointment'}</button>`}
      </div>
    </form>`);

  const form = $('#bk', dlg);
  const msg = $('#bk-msg', dlg);
  const slot = $('#pt-slot', dlg);
  const renderPatient = () => {
    if (st.patient) {
      slot.innerHTML = String(html`<span class="field-label">Patient</span><div class="chosen">
        <div><strong>${nameHtml(st.patient.name, st.patient.name_ar)}</strong><div class="small muted num">${st.patient.phone}</div></div>
        <div class="spacer"></div>${a ? '' : html`<button type="button" class="linkish" id="pt-change">Change</button>`}</div>`);
      $('#pt-change', slot)?.addEventListener('click', () => { st.patient = null; renderPatient(); });
    } else if (st.newPatient) {
      slot.innerHTML = String(html`<div class="newpt"><div class="head">New patient — registered at ${S.clinic.name}<div class="spacer"></div>
          <button type="button" class="linkish" id="np-back">Search instead</button></div>
        ${newPatientFields(st.newPatient.name)}</div>`);
      $('#np-back', slot).onclick = () => { st.newPatient = false; renderPatient(); };
      if (st.newPatient.phone) $('[name=np_phone]', slot).value = st.newPatient.phone;
      $('[name=np_name]', slot).focus();
    } else {
      slot.innerHTML = String(html`<label class="field patient-pick"><span>Patient</span>
        <input type="search" id="pt-q" dir="auto" autocomplete="off" placeholder="Type 3 letters of the name, or a phone number">
        <div class="results" id="pt-res" hidden></div></label>`);
      patientSearch($('#pt-q', slot), $('#pt-res', slot), {
        onPick: (p) => { st.patient = p; renderPatient(); },
        onNew: (typed) => { st.newPatient = /\d/.test(typed) ? { name: '', phone: typed } : { name: typed }; renderPatient(); },
      });
      setTimeout(() => $('#pt-q', slot)?.focus(), 30);
    }
  };
  renderPatient();

  form.onsubmit = async (e) => {
    e.preventDefault();
    msg.innerHTML = '';
    const f = new FormData(form);
    const body = {
      doctor_id: Number(f.get('doctor_id')), reason: f.get('reason'),
      starts_at: `${f.get('date')} ${f.get('time')}`, duration_min: Number(f.get('duration_min')),
    };
    try {
      if (a) {
        await api('PATCH', `/api/clinic/appointments/${a.appointment_id}`, body);
        toast('Appointment updated');
        dlg.close();
      } else {
        if (st.newPatient) body.new_patient = readNewPatient(slot);
        else if (st.patient) body.patient_id = st.patient.patient_id;
        else throw new Error('Choose a patient, or add a new one');
        if (walkIn) body.status = 'walk_in';
        const r = await api('POST', '/api/clinic/appointments', body);
        toast(walkIn ? 'Walk-in added' : 'Appointment booked');
        dlg.close();
        if (r.pin) showPin(r.patient, r.pin);
      }
      go(`#/day?d=${f.get('date')}`);
    } catch (err) { errorBox(msg, err); }
  };

  $('#bk-cancel', dlg)?.addEventListener('click', () => {
    $('#cancel-box', dlg).hidden = false;
    $('#bk-cancel', dlg).hidden = true;
  });
  $$('[data-reason]', dlg).forEach((b) => (b.onclick = async () => {
    try {
      await api('PATCH', `/api/clinic/appointments/${a.appointment_id}`, { status: 'cancelled', cancel_reason: b.dataset.reason });
      toast('Cancelled — the slot is free, the booking stays visible');
      dlg.close(); route();
    } catch (err) { errorBox(msg, err); }
  }));
  $('#bk-restore', dlg)?.addEventListener('click', async () => {
    try {
      await api('PATCH', `/api/clinic/appointments/${a.appointment_id}`, { status: 'booked' });
      toast('Booking restored'); dlg.close(); route();
    } catch (err) { errorBox(msg, err); }
  });
  bindClose();
  dlg.showModal();
}

function newPatientFields(name = '') {
  return html`<div class="stack">
    <label class="field"><span>Full name — Arabic or English</span><input type="text" name="np_name" dir="auto" value="${name}" required placeholder="e.g. Hoda Kamal  /  هدى كمال"></label>
    <div class="grid3">
      <label class="field"><span>Phone</span><input type="tel" name="np_phone" inputmode="tel" required placeholder="010…"></label>
      <label class="field"><span>Date of birth</span><input type="date" name="np_dob" max="${ymd()}"></label>
      <div><span class="field-label">Sex</span><div class="seg" id="np-sex" role="group" aria-label="Sex">
        <button type="button" data-sex="F" aria-pressed="false">Female</button><button type="button" data-sex="M" aria-pressed="false">Male</button></div></div>
    </div></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('#np-sex [data-sex]');
  if (!b) return;
  $$('[data-sex]', b.parentElement).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
});
function readNewPatient(root) {
  const sex = $('#np-sex [aria-pressed="true"]', root);
  return {
    name: $('[name=np_name]', root).value, phone: $('[name=np_phone]', root).value,
    date_of_birth: $('[name=np_dob]', root).value || null, sex: sex ? sex.dataset.sex : null,
  };
}

// The patient's login for the patient app — shown once, at registration or on reset.
function showPin(p, pin) {
  dlg.innerHTML = String(html`<div class="dlg-head"><h2>Patient app login</h2></div>
    <div class="dlg-body stack">
      <p>Give this to <b>${nameHtml(p.name, p.name_ar)}</b> so they can open their record and generate access codes in the Ma’ak patient app.</p>
      <div class="pin-box"><div><span class="field-label">Phone</span><b class="num">${p.phone}</b></div><div><span class="field-label">PIN</span><b class="pin num">${pin}</b></div></div>
      <p class="muted small">The PIN is shown only now. It can be reset from the patient’s record.</p>
    </div>
    <div class="dlg-foot"><div class="spacer"></div><button class="btn primary" data-close>Done</button></div>`);
  bindClose();
  dlg.showModal();
}

function patientSearch(input, box, { onPick, onNew }) {
  let seq = 0, items = [], active = -1;
  const draw = (q) => {
    const enough = q.replace(/\D/g, '').length >= 3 || q.length >= 3;
    box.hidden = !q;
    box.innerHTML = String(html`
      ${items.map((p, i) => html`<button type="button" data-i="${i}" class="${i === active ? 'active' : ''}">
        <strong>${nameHtml(p.name, p.name_ar)}</strong><span class="muted num small">${p.phone}</span>
        <span class="spacer"></span><span class="muted small">${p.date_of_birth ? `${age(p.date_of_birth)} y` : ''}</span></button>`)}
      ${!enough ? html`<button type="button" disabled class="muted">Keep typing — 3 letters or digits</button>` : ''}
      ${enough && !items.length ? html`<button type="button" disabled class="muted">No patient found at this clinic</button>` : ''}
      <button type="button" data-new class="new">${icon.plus} New patient${q && !/\d/.test(q) ? html` “<bdi>${q}</bdi>”` : ''}</button>`);
  };
  input.addEventListener('input', async () => {
    const q = input.value.trim(); const my = ++seq; active = -1;
    items = q.length >= 3 || q.replace(/\D/g, '').length >= 3 ? await api('GET', `/api/clinic/patients?q=${encodeURIComponent(q)}`) : [];
    if (my === seq) draw(q);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(items.length - 1, active + 1); draw(input.value.trim()); e.preventDefault(); }
    if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); draw(input.value.trim()); e.preventDefault(); }
    if (e.key === 'Enter') { e.preventDefault(); if (items[active]) onPick(items[active]); else if (items.length === 1) onPick(items[0]); }
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.hasAttribute('data-new')) onNew(input.value.trim()); else onPick(items[Number(b.dataset.i)]);
  });
}

// ================================================================== PATIENTS
async function viewPatients(_, q) {
  const initial = q.get('q') || '';
  main.innerHTML = String(html`
    <div class="page-head"><h1>Patients</h1><span class="sub">Search by 3 letters of a name (Arabic or English) or a phone number</span>
      <div class="spacer"></div><button class="btn primary" id="btn-reg">${icon.plus} Register patient</button></div>
    <div class="search-big"><input type="search" id="q" dir="auto" autocomplete="off" value="${initial}" placeholder="e.g. Ahm, فاط, 0122…" aria-label="Search patients"></div>
    <div class="plist card" id="plist" hidden></div>
    <p class="muted small" style="margin-top:14px;max-width:640px">Only patients this clinic has registered, seen or booked — or who gave this clinic an access code — can be found here.</p>`);
  const input = $('#q'), list = $('#plist');
  let seq = 0;
  const run = async () => {
    const v = input.value.trim(); const my = ++seq;
    history.replaceState(null, '', `#/patients${v ? `?q=${encodeURIComponent(v)}` : ''}`);
    if (v.length < 3 && v.replace(/\D/g, '').length < 3) { list.hidden = true; return; }
    const rows = await api('GET', `/api/clinic/patients?q=${encodeURIComponent(v)}`);
    if (my !== seq) return;
    list.hidden = false;
    list.innerHTML = rows.length ? String(html`${rows.map((p) => html`<a href="#/patient/${p.patient_id}">
        <span class="nm">${nameHtml(p.name, p.name_ar)}</span>
        <span class="num">${p.phone}</span>
        <span class="muted">${p.sex === 'F' ? 'Female' : p.sex === 'M' ? 'Male' : ''}${p.date_of_birth ? ` · ${age(p.date_of_birth)} y` : ''}</span>
        <span class="muted small">${p.last_visit ? `Last visit ${fmtDate(p.last_visit)}` : 'No visits here yet'}</span></a>`)}`)
      : String(html`<div class="empty">No match. <button class="linkish" id="reg-inline">Register “${v}”</button></div>`);
    $('#reg-inline')?.addEventListener('click', () => openRegister(v));
  };
  input.addEventListener('input', run);
  $('#btn-reg').onclick = () => openRegister(input.value.trim());
  input.focus();
  if (initial) run();
}

function openRegister(typed = '') {
  const isPhone = /\d{3,}/.test(typed);
  dlg.innerHTML = String(html`<form id="reg">
    <div class="dlg-head"><h2>Register patient</h2><div class="spacer"></div><button type="button" class="btn ghost" data-close aria-label="Close">${icon.x}</button></div>
    <div class="dlg-body">${newPatientFields(isPhone ? '' : typed)}<div id="reg-msg" style="margin-top:12px"></div></div>
    <div class="dlg-foot"><div class="spacer"></div><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Register</button></div></form>`);
  if (isPhone) $('[name=np_phone]', dlg).value = typed;
  $('#reg', dlg).onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('POST', '/api/clinic/patients', readNewPatient(dlg));
      dlg.close();
      location.hash = `#/patient/${r.patient.patient_id}`;
      showPin(r.patient, r.pin);
    } catch (err) { errorBox($('#reg-msg', dlg), err); }
  };
  bindClose();
  dlg.showModal();
  $('[name=np_name]', dlg).focus();
}

// ------------------------------------------------------------------ patient page
async function viewPatient([pid]) {
  let last = '';
  const draw = async (poll) => {
    let data;
    try { data = await api('GET', `/api/clinic/patients/${pid}${poll ? '?poll=1' : ''}`); }
    catch (e) {
      if (e.code !== 'no_access') throw e;
      clearInterval(S.timer);
      main.innerHTML = String(html`<div class="card" style="padding:28px 32px;max-width:760px">
        <div class="banner revoked" style="margin-top:0">${icon.lock}<div><strong>No access to this patient.</strong><br>
        ${S.clinic.name} has no visits of its own for this patient and holds no active access code. If the patient revoked access, the shared history is gone from this clinic.</div></div>
        <div class="row" style="margin-top:18px"><a class="btn" href="#/patients">Back to patients</a><a class="btn" href="#/redeem">Redeem a code</a></div></div>`);
      last = '403';
      return;
    }
    const sig = JSON.stringify(data);
    if (sig === last) return;
    const wasShown = last && last !== '403';
    last = sig;
    renderPatient(data);
    if (wasShown) toast('Record updated');
  };
  await draw(false);
  S.timer = setInterval(() => draw(true).catch(() => {}), 4000); // reflects a patient revoking access live
}

function renderPatient({ patient: p, access, visits, appointments }) {
  const own = visits.filter((v) => !v.shared).length;
  const shared = visits.length - own;
  main.innerHTML = String(html`
    <div class="card pt-head">
      <div>
        <h1>${nameHtml(p.name, p.name_ar)}</h1>
        <div class="facts">
          <span><b class="num">${p.phone}</b></span>
          <span>${p.sex === 'F' ? 'Female' : p.sex === 'M' ? 'Male' : 'Sex not recorded'}</span>
          <span>${p.date_of_birth ? html`Born ${fmtDate(p.date_of_birth)} · <b>${age(p.date_of_birth)} years</b>` : 'Date of birth not recorded'}</span>
          <span class="muted">Registered at ${p.home_clinic_name}</span>
        </div>
        ${access.via_grant ? html`<div class="banner shared">${icon.share}<div><strong>Shared record.</strong> The patient gave ${S.clinic.name} an access code on ${fmtDate(access.since.slice(0, 10))}.
          You see other clinics’ shareable summaries and prescriptions — never their private notes. The patient can revoke this at any time.</div></div>` : ''}
        ${appointments.length ? html`<div class="upcoming">${appointments.map((a) => html`<span class="pill ${a.status}">${fmtDay(a.starts_at)} ${fmtTime(a.starts_at)} · ${a.doctor_name}</span>`)}</div>` : ''}
      </div>
      <div class="row wrap" style="justify-content:flex-end">
        <button class="btn" id="btn-pin" title="Issue a new PIN for the patient app">${icon.key} App PIN</button>
        <button class="btn" id="btn-book-pt">${icon.calendar} Book</button>
        ${isDoctor() ? html`<a class="btn primary" href="#/visit/${p.patient_id}">${icon.plus} New visit</a>`
          : html`<span class="btn" aria-disabled="true" title="Visits are written by a doctor — sign in as a doctor">${icon.lock} Visits: doctors only</span>`}
      </div>
    </div>
    <div class="section-title"><h2>Visits</h2><span class="muted">${own} from this clinic${shared ? html` · <span class="pill shared">${shared} shared from other clinics</span>` : ''}</span></div>
    ${visits.length ? visits.map(visitCard) : html`<div class="card empty">No visits yet.${isDoctor() ? html` <a href="#/visit/${p.patient_id}">Write the first visit</a>.` : ''}</div>`}
  `);
  $('#btn-book-pt').onclick = () => openBooking({ date: ymd(), doctor_id: S.me.doctor_id || S.clinic.doctors[0].doctor_id, time: nextSlot(ymd()), patient: p });
  $('#btn-pin').onclick = async () => {
    if (!confirm(`Issue a new patient-app PIN for ${p.name}? Their old PIN stops working.`)) return;
    try { const r = await api('POST', `/api/clinic/patients/${p.patient_id}/pin`); showPin(p, r.pin); } catch (e) { toast(e.message); }
  };
  $$('[data-print]').forEach((b) => (b.onclick = () => window.open(`/clinic/print.html?visit=${b.dataset.print}`, '_blank')));
}

function visitCard(v) {
  if (v.shared) {
    return html`<article class="card visit is-shared">
      <div class="visit-top"><span class="visit-date">${fmtDate(v.visit_date)}</span>
        <span class="pill shared">Shared from ${v.clinic_name}</span>
        <span class="muted">${v.doctor_name} · ${v.doctor_specialty}</span></div>
      <div class="note-share"><div class="note-head">${icon.share} Shareable summary</div><p dir="auto">${v.shareable_summary || '— No summary was written for this visit.'}</p></div>
      ${rxTable(v.prescriptions)}
      <div class="withheld">${icon.lock} Private note and clinical details stay with ${v.clinic_name}.</div>
    </article>`;
  }
  return html`<article class="card visit">
    <div class="visit-top"><span class="visit-date">${fmtDate(v.visit_date)}</span><span class="muted">${v.doctor_name} · ${v.doctor_specialty}</span>
      <div class="spacer"></div>${v.follow_up_due ? html`<span class="pill neutral">Follow-up ${fmtDate(v.follow_up_due)}</span>` : ''}
      ${v.prescriptions.length ? html`<button class="btn" data-print="${v.visit_id}">${icon.print} Print prescription</button>` : ''}</div>
    <dl class="kv"><dt>Complaint</dt><dd dir="auto">${v.complaint || '—'}</dd><dt>Diagnosis</dt><dd dir="auto">${v.diagnosis || '—'}</dd></dl>
    <div class="notes2">
      <div class="note-private"><div class="note-head">${icon.lock} Private clinical note — stays in this clinic</div><p dir="auto">${v.private_note || '—'}</p></div>
      <div class="note-share"><div class="note-head">${icon.share} Shareable summary — what another clinic sees</div><p dir="auto">${v.shareable_summary || '—'}</p></div>
    </div>
    ${rxTable(v.prescriptions)}
  </article>`;
}

function rxTable(rx) {
  if (!rx.length) return html`<p class="muted small rx-block">No prescription.</p>`;
  return html`<div class="rx-block"><span class="field-label">Prescription</span><table class="rx">
    <thead><tr><th>Drug</th><th>Dose</th><th>Frequency</th><th>Days</th></tr></thead>
    <tbody>${rx.map((r) => html`<tr><td dir="auto"><b>${r.drug}</b></td><td dir="auto">${r.dose || '—'}</td><td dir="auto">${r.frequency || '—'}</td><td class="num">${r.days || '—'}</td></tr>`)}</tbody></table></div>`;
}

// ================================================================== VISIT EDITOR (doctors)
const FU = [
  { key: 'none', label: 'No follow-up' },
  { key: '1w', label: '1 week', f: (d) => addDays(d, 7) },
  { key: '2w', label: '2 weeks', f: (d) => addDays(d, 14) },
  { key: '3w', label: '3 weeks', f: (d) => addDays(d, 21) },
  { key: '1m', label: '1 month', f: (d) => addMonths(d, 1) },
  { key: '3m', label: '3 months', f: (d) => addMonths(d, 3) },
];
const FREQUENCIES = ['Once daily', 'Twice daily', 'Three times daily', 'Every 8 hours', 'Every 6 hours if needed', 'At night', 'Before breakfast', 'With meals'];

async function viewVisit([pid], q) {
  if (!isDoctor()) {
    main.innerHTML = String(html`<div class="card empty"><h2>Visits are written by a doctor</h2>
      <p class="muted" style="margin-top:8px">You are signed in as front desk. Sign out and sign in as a doctor of ${S.clinic.name} to record a visit.</p></div>`);
    return;
  }
  const data = await api('GET', `/api/clinic/patients/${pid}?poll=1`);
  const p = data.patient;
  const apptId = Number(q.get('appt')) || null;
  const appt = apptId ? (await api('GET', `/api/clinic/appointments?date=${ymd()}`)).find((a) => a.appointment_id === apptId) || null : null;
  const me = S.clinic.doctors.find((d) => d.doctor_id === S.me.doctor_id);
  const st = { fu: 'none' };

  main.innerHTML = String(html`
    <form class="editor" id="vf" autocomplete="off">
      <div class="page-head"><a class="btn ghost" href="#/patient/${p.patient_id}">${icon.left} Back</a>
        <h1>New visit — ${nameHtml(p.name, p.name_ar)}</h1>${appt ? html`<span class="pill booked">From ${fmtTime(appt.starts_at)} appointment</span>` : ''}</div>
      <div class="card">
        <div class="grid3" style="grid-template-columns: 1.2fr 0.8fr 2fr">
          <label class="field"><span>Doctor</span><input type="text" value="${me ? me.name : S.me.display_name}" disabled></label>
          <label class="field"><span>Visit date</span><input type="date" name="visit_date" value="${ymd()}" max="${ymd()}"></label>
          <label class="field"><span>Complaint</span><input type="text" name="complaint" dir="auto" value="${appt ? appt.reason || '' : ''}" placeholder="What the patient came in with"></label>
        </div>
        <label class="field" style="margin-top:14px"><span>Diagnosis</span><input type="text" name="diagnosis" dir="auto"></label>
      </div>
      <div class="notes2">
        <label class="note-private">
          <div class="note-head">${icon.lock} Private clinical note — stays in this clinic</div>
          <div class="note-help">Never shown to the patient or to any other clinic, even one holding an access code.</div>
          <textarea name="private_note" dir="auto" placeholder="Working impressions, social context, anything for this clinic only"></textarea>
        </label>
        <label class="note-share">
          <div class="note-head">${icon.share} Shareable summary — what another clinic sees</div>
          <div class="note-help">Shown to the patient, and to any clinic the patient gives an access code.</div>
          <textarea name="shareable_summary" dir="auto" placeholder="Findings, diagnosis and plan in words another doctor can rely on"></textarea>
        </label>
      </div>
      <div class="card">
        <div class="row" style="margin-bottom:6px"><h3>Prescription</h3><span class="muted small">Type exactly what you prescribe. The system never suggests doses.</span></div>
        <table class="rx-edit"><thead><tr><th>Drug</th><th>Dose</th><th>Frequency</th><th>Days</th><th></th></tr></thead><tbody id="rx-rows"></tbody></table>
        <datalist id="freqs">${FREQUENCIES.map((f) => html`<option value="${f}">`)}</datalist>
        <button type="button" class="btn" id="rx-add">${icon.plus} Add line</button>
      </div>
      <div class="card">
        <h3 style="margin-bottom:12px">Follow-up</h3>
        <div class="seg fu-seg" role="group" aria-label="Follow-up interval">${FU.map((f) => html`<button type="button" data-fu="${f.key}" aria-pressed="${f.key === st.fu}">${f.label}</button>`)}</div>
        <div class="fu-result" id="fu-result"></div>
      </div>
      <div id="vf-msg"></div>
      <div class="save-bar"><button class="btn primary lg">${icon.check} Save visit</button><a class="btn lg" href="#/patient/${p.patient_id}">Discard</a></div>
    </form>`);

  const rows = $('#rx-rows');
  const addRow = () => {
    const tr = document.createElement('tr');
    tr.innerHTML = String(html`<td><input type="text" data-k="drug" dir="auto" placeholder="Drug"></td>
      <td><input type="text" data-k="dose" dir="auto" placeholder="Dose"></td>
      <td><input type="text" data-k="frequency" dir="auto" list="freqs" placeholder="Frequency"></td>
      <td class="days"><input type="number" data-k="days" min="1" max="365" step="1" placeholder="Days"></td>
      <td><button type="button" class="btn ghost" aria-label="Remove line">${icon.x}</button></td>`);
    $('button', tr).onclick = () => tr.remove();
    rows.append(tr);
    return tr;
  };
  addRow();
  $('#rx-add').onclick = () => $('input', addRow()).focus();

  const form = $('#vf');
  const fuDate = () => { const f = FU.find((x) => x.key === st.fu); return f.f ? f.f(form.visit_date.value || ymd()) : null; };
  const drawFu = () => {
    $$('[data-fu]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fu === st.fu)));
    const d = fuDate();
    $('#fu-result').innerHTML = d
      ? String(html`Follow-up due <b>${fmtLong(d)}</b> <span class="muted">(${daysBetween(form.visit_date.value || ymd(), d)} days)</span>`)
      : '<span class="muted">No follow-up will be set.</span>';
  };
  $$('[data-fu]').forEach((b) => (b.onclick = () => { st.fu = b.dataset.fu; drawFu(); }));
  form.visit_date.onchange = drawFu;
  drawFu();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const prescriptions = $$('tr', rows).map((tr) => Object.fromEntries($$('input', tr).map((i) => [i.dataset.k, i.value.trim()])));
    try {
      await api('POST', `/api/clinic/patients/${p.patient_id}/visits`, {
        visit_date: f.get('visit_date'), complaint: f.get('complaint'), diagnosis: f.get('diagnosis'),
        private_note: f.get('private_note'), shareable_summary: f.get('shareable_summary'),
        follow_up_due: fuDate(), prescriptions, appointment_id: apptId,
      });
      toast('Visit saved');
      refreshFollowupCount();
      go(`#/patient/${p.patient_id}`);
    } catch (err) {
      $('#vf-msg').innerHTML = String(html`<p class="error-text" style="margin:10px 0">${err.message}</p>`);
    }
  };
}

// ================================================================== FOLLOW-UPS
async function viewFollowups() {
  const data = await api('GET', '/api/clinic/followups');
  const items = data.items;
  const open = items.filter((i) => !i.called_at).length;
  main.innerHTML = String(html`
    <div class="page-head"><h1>Follow-up calls</h1>
      <span class="sub">Due this week — ${fmtDate(data.today, { year: undefined })} to ${fmtDate(data.week_end, { year: undefined })} — plus anything overdue</span></div>
    <p class="muted" style="margin:-10px 0 18px">${open} to call. Patients with a future appointment at ${S.clinic.name} drop off automatically.</p>
    ${items.length ? html`<div class="card"><table class="fu-table">
      <thead><tr><th style="width:64px">Called</th><th>Patient</th><th>Phone</th><th>Due</th><th>Reason</th><th>Doctor</th><th></th></tr></thead>
      <tbody>${items.map((i) => {
        const n = daysBetween(data.today, i.follow_up_due);
        return html`<tr class="${i.called_at ? 'called' : ''}">
          <td><button type="button" class="tick" data-tick="${i.visit_id}" aria-pressed="${!!i.called_at}" aria-label="Mark ${i.name} as called">${icon.check}</button></td>
          <td class="nm">${nameHtml(i.name, i.name_ar)}${i.called_at ? html`<div class="small muted">Called ${i.called_at.slice(11)} by ${i.called_by || '—'}</div>` : ''}</td>
          <td class="num"><a href="tel:${i.phone.replace(/\s/g, '')}">${i.phone}</a></td>
          <td class="due ${n < 0 ? 'due-over' : n === 0 ? 'due-today' : ''}">${fmtDay(i.follow_up_due)}<div class="small ${n < 0 ? '' : 'muted'}">${n < 0 ? `Overdue ${-n} day${n === -1 ? '' : 's'}` : relDay(i.follow_up_due, data.today)}</div></td>
          <td dir="auto">${i.reason || '—'}</td>
          <td class="muted small doc">${i.doctor_name}</td>
          <td><button type="button" class="btn" data-book="${i.patient_id}">Book</button></td></tr>`;
      })}</tbody></table></div>`
    : html`<div class="card empty">Nobody to call this week.</div>`}`);

  $$('[data-tick]').forEach((b) => (b.onclick = async () => {
    const called = b.getAttribute('aria-pressed') !== 'true';
    await api('POST', `/api/clinic/followups/${b.dataset.tick}/called`, { called });
    viewFollowups(); refreshFollowupCount();
  }));
  $$('[data-book]').forEach((b) => (b.onclick = () => {
    const i = items.find((x) => x.patient_id === Number(b.dataset.book));
    openBooking({ date: i.follow_up_due < data.today ? data.today : i.follow_up_due, doctor_id: S.me.doctor_id || S.clinic.doctors[0].doctor_id, time: '10:00',
      patient: { patient_id: i.patient_id, name: i.name, name_ar: i.name_ar, phone: i.phone } });
  }));
}

async function refreshFollowupCount() {
  try {
    const { items } = await api('GET', '/api/clinic/followups');
    const n = items.filter((i) => !i.called_at).length;
    const el = $('#fu-count'); el.hidden = !n; el.textContent = n;
  } catch { /* ignore */ }
}

// ================================================================== REDEEM
async function viewRedeem() {
  main.innerHTML = String(html`
    <div class="page-head"><h1>Redeem a patient code</h1></div>
    <form class="card redeem" id="rf">
      <p style="margin-bottom:18px">The patient reads out a 6-character code from the Ma’ak app. Redeeming it lets <b>${S.clinic.name}</b> read that patient’s
        shareable summaries and prescriptions from every clinic — never another clinic’s private notes. Each code works once, for one clinic.</p>
      <label class="field"><span>Code</span><input type="text" class="code-input" name="code" maxlength="7" autocomplete="off" spellcheck="false" placeholder="ABC 234" aria-describedby="rf-msg"></label>
      <button class="btn primary lg block" style="margin-top:16px">${icon.key} Redeem</button>
      <div id="rf-msg" style="margin-top:14px"></div>
    </form>`);
  const input = $('[name=code]');
  input.focus();
  input.oninput = () => {
    const v = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    input.value = v.length > 3 ? `${v.slice(0, 3)} ${v.slice(3)}` : v;
  };
  $('#rf').onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('#rf-msg');
    try {
      const r = await api('POST', '/api/clinic/redeem', { code: input.value });
      msg.innerHTML = String(html`<div class="redeem-ok"><strong>Access granted.</strong> ${S.clinic.name} can now read the shared record of
        <b>${nameHtml(r.name, r.name_ar)}</b>.<div style="margin-top:12px"><a class="btn primary" href="#/patient/${r.patient_id}">Open record</a></div></div>`);
      input.value = '';
    } catch (err) { errorBox(msg, err); }
  };
}

// ================================================================== misc
async function showPhoneQr() {
  const c = await api('GET', '/api/clinic/connect');
  dlg.innerHTML = String(html`
    <div class="dlg-head"><h2>Open the patient app on a phone</h2><div class="spacer"></div><button type="button" class="btn ghost" data-close aria-label="Close">${icon.x}</button></div>
    <div class="dlg-body"><div class="qr-box">${raw(c.svg)}<div class="stack">
        <p>Scan with the phone’s camera, or type:</p><p><code>${c.url}</code></p>
        <p class="muted small">Sign in with the patient’s phone number and PIN. On a phone, “Add to Home Screen” installs it as an app.</p></div></div></div>
    <div class="dlg-foot"><div class="spacer"></div><button class="btn" data-close>Close</button></div>`);
  bindClose();
  dlg.showModal();
}

store.set('seen', true);
