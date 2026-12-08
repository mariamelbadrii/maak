// One sign-in page for everyone. "Sign in as" picks Patient, Front desk or Doctor;
// the server checks that the account really has that role, then the right app opens.
import { t, lang, setLang, api, useSession, session, html, raw, $, $$, formData, showError, nameHtml, icon, demoAccounts, openDialog, msg } from '/shared.js';

const ROLES = [
  { id: 'patient', icon: icon.users, app: 'patient', go: '/patient/' },
  { id: 'assistant', icon: icon.calendar, app: 'clinic', go: '/clinic/' },
  { id: 'doctor', icon: icon.stethoscope, app: 'clinic', go: '/clinic/' },
];
const valid = (r) => ROLES.some((x) => x.id === r);
let role = new URLSearchParams(location.search).get('as');
if (!valid(role)) { try { role = localStorage.getItem('maak.signin.as'); } catch { role = null; } }
if (!valid(role)) role = 'patient';
let demo = null;

render();

async function render(email = '') {
  document.title = `${t('si.title')} — Ma'ak`;
  $('#root').innerHTML = html`<main class="login-page"><div class="login-box card" aria-labelledby="si-h">
    <div class="row"><a class="brand" href="/"><span class="mark" aria-hidden="true">معك</span><span>Ma'ak</span></a><span class="spacer"></span>
      <button type="button" class="btn ghost lang-btn" id="lang" lang="${lang === 'ar' ? 'en' : 'ar'}">${icon.globe}${lang === 'ar' ? 'English' : 'العربية'}</button></div>
    <h1 id="si-h">${t('si.title')}</h1>
    <form id="sf" class="stack" novalidate style="margin-top:1rem">
      <fieldset class="roles"><legend>${t('si.as')}</legend>
        ${ROLES.map((r) => html`<label class="role"><input type="radio" name="role" value="${r.id}" ${r.id === role ? raw('checked') : ''}>
          <span>${r.icon}${t(`si.${r.id}`)}<small>${t(`si.${r.id}.d`)}</small></span></label>`)}
      </fieldset>
      <div class="field"><label for="email">${t('email')}</label><input id="email" name="email" type="email" autocomplete="username" dir="ltr" required value="${email}"></div>
      <div class="field"><label for="password">${t('password')}</label><input id="password" name="password" type="password" autocomplete="current-password" dir="ltr" required></div>
      <div id="sf-err"></div>
      <button class="btn primary big block" type="submit" id="go">${t('si.go', { role: t(`si.${role}`) })}</button>
      <button type="button" class="btn ghost" id="forgot">${t('pw.forgot')}</button>
    </form>
    <p class="small muted" style="margin-top:.9rem">${t('si.noreg')}</p>
    <p class="small" style="margin-top:.5rem"><a href="/join/">${t('j.link')}</a></p>
    <details style="margin-top:1rem" id="demo-d"><summary>${t('demo.accounts')}</summary><div id="demo" class="demo-list"></div></details>
  </div></main>`.s;

  $('#lang').onclick = () => { setLang(lang === 'ar' ? 'en' : 'ar'); render($('#email').value); };
  $$('input[name=role]').forEach((r) => {
    r.onchange = () => {
      role = r.value;
      try { localStorage.setItem('maak.signin.as', role); } catch { /* private mode */ }
      $('#go').textContent = t('si.go', { role: t(`si.${role}`) });
      $('#sf-err').innerHTML = '';
      fillDemo();
    };
  });
  $('#sf').onsubmit = submit;
  $('#forgot').onclick = forgotDialog;
  if (!demo) demo = await demoAccounts();
  fillDemo();
}

function fillDemo() {
  const box = $('#demo');
  if (!box) return;
  if (!demo || !demo.password) { $('#demo-d').hidden = true; return; }
  const list = role === 'patient'
    ? demo.patients.map((p) => ({ email: p.email, label: nameHtml(p.name, p.name_ar), sub: '' }))
    : demo.staff.filter((s) => s.role === role).map((s) => ({ email: s.email, label: s.display_name, sub: s.clinic_name }));
  box.innerHTML = html`<p class="small muted">${t('demo.password')} <code dir="ltr">${demo.password}</code></p>
    ${list.map((a) => html`<button type="button" class="btn" data-email="${a.email}"><span><b>${a.label}</b>${a.sub ? html`<br><span class="small muted">${a.sub}</span>` : ''}</span></button>`)}`.s;
  $$('[data-email]', box).forEach((b) => { b.onclick = () => { $('#email').value = b.dataset.email; $('#password').value = demo.password; $('#go').focus(); }; });
}

async function submit(ev) {
  ev.preventDefault();
  const { email, password } = formData($('#sf'));
  const err = $('#sf-err');
  $('#email').setAttribute('aria-invalid', String(!email));
  $('#password').setAttribute('aria-invalid', String(!password));
  if (!email || !password) return showError(err, new Error(t('login.missing')));
  const r = ROLES.find((x) => x.id === role);
  try {
    const out = await api('POST', '/api/auth/login', { email, password, role });
    useSession(r.app);
    session.set(out.token);
    location.href = r.go;
  } catch (e) {
    if (e.code === 'wrong_role') $('#email').removeAttribute('aria-invalid');
    showError(err, e);
  }
}

// US-7.3: I cannot use my email. The person gets a reference to read out to the right administrator; the
// token stays in this page. Once the administrator types the reference, this page offers the reset link.
function escalateDialog(email) {
  let timer = null;
  const dlg = openDialog({
    title: t('esc.h'),
    body: html`<form id="es" class="stack" novalidate>
      <p>${t('esc.lead')}</p>
      <div class="field"><label for="es-e">${t('email')}</label><input id="es-e" name="email" type="email" dir="ltr" autocomplete="username" required value="${email || ''}"></div>
      <div id="es-out" aria-live="polite"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('close')}</button><button type="submit" form="es" class="btn primary" id="es-go">${t('esc.send')}</button>`,
    onClose: () => clearInterval(timer),
  });
  $('#es', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    const out = $('#es-out', dlg);
    try {
      const r = await api('POST', '/api/auth/escalate', { email: $('#es-e', dlg).value });
      $('#es-go', dlg).hidden = true;
      out.innerHTML = html`<p style="margin-top:.6rem">${t('esc.ref')}</p>
        <p class="ref-code" id="es-ref" dir="ltr" tabindex="-1" aria-label="${r.reference.split('').join(' ')}">${r.reference}</p>
        <p class="small">${t('esc.who')}</p>
        <p class="small muted" id="es-state">${t('esc.wait')}</p>`.s;
      $('#es-ref', dlg).focus();
      timer = setInterval(async () => {
        const st = await api('POST', '/api/auth/escalate/status', { token: r.token }).catch(() => null);
        if (!st || st.status === 'waiting') return;
        clearInterval(timer);
        $('#es-state', dlg).innerHTML = st.status === 'approved'
          ? html`${msg('ok', t('esc.ok'))}<a class="btn primary" id="es-set" href="/signin/reset.html#token=${r.token}">${t('esc.set')}</a>`.s
          : msg('error', t('esc.expired')).s;
        const a = $('#es-set', dlg); if (a) a.focus();
      }, 3000);
    } catch (e) { showError(out, e); }
  };
}

// US-7.1: reset by email, without the front desk. There is no mail server in this demo, so the
// one-time link is shown here, labelled plainly; in production it is emailed and never shown.
function forgotDialog() {
  const dlg = openDialog({
    title: t('pw.forgot'),
    body: html`<form id="fg" class="stack" novalidate>
      <p>${t('rs.lead')}</p>
      <div class="field"><label for="fg-e">${t('email')}</label><input id="fg-e" name="email" type="email" dir="ltr" autocomplete="username" required value="${$('#email').value}"></div>
      <div id="fg-out" aria-live="polite"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('close')}</button><button type="submit" form="fg" class="btn primary" id="fg-go">${t('rs.send')}</button>`,
  });
  $('#fg', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    const out = $('#fg-out', dlg);
    try {
      const r = await api('POST', '/api/auth/forgot', { email: $('#fg-e', dlg).value });
      out.innerHTML = html`${msg('ok', t('rs.sent', { n: r.minutes }))}
        ${r.demo_link ? html`<div class="msg warn" role="note" style="margin-top:.7rem">${icon.info}<div><b>${t('rs.demo.h')}</b><br>${t('rs.demo')}<br>
          <a href="${r.demo_link}">${t('rs.open')}</a></div></div>` : ''}
        <p class="small muted" style="margin-top:.5rem">${t('pw.forgot.staff')}</p>
        <button type="button" class="btn small" id="fg-esc">${t('esc.btn')}</button>`.s;
      $('#fg-esc', dlg).onclick = () => { const e = $('#fg-e', dlg).value; dlg.close(); escalateDialog(e); };
      $('#fg-go', dlg).hidden = true;
      const a = $('a', out); if (a) a.focus();
    } catch (e) { showError(out, e); }
  };
}
