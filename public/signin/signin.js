// One sign-in page for everyone. "Sign in as" picks Patient, Front desk or Doctor;
// the server checks that the account really has that role, then the right app opens.
import { t, lang, setLang, api, useSession, session, html, raw, $, $$, formData, showError, nameHtml, icon, demoAccounts, openDialog } from '/shared.js';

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
  $('#forgot').onclick = () => openDialog({
    title: t('pw.forgot'),
    body: html`<p>${t(role === 'patient' ? 'pw.forgot.patient' : 'pw.forgot.staff')}</p><p class="small muted">${t('pw.forgot.why')}</p>`,
    foot: html`<button type="button" class="btn primary" data-close>${t('close')}</button>`,
  });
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
