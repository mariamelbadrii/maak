// "Join Ma'ak": a clinic or hospital applies. No account is created here; the platform admin
// checks the licences first (see /admin/). Applicants can check their status with reference + email.
import { t, lang, setLang, api, html, $, formData, showError, msg, icon, tag, LOCALE } from '/shared.js';
const when = (ts) => new Date(ts).toLocaleString(LOCALE(), { dateStyle: 'medium', timeStyle: 'short' });

const TYPES = ['clinic', 'polyclinic', 'centre', 'hospital'];
const field = (id, label, { type = 'text', req = true, auto = '', ltr = false, hint = '' } = {}) => html`
  <div class="field"><label for="${id}">${label}</label>
    <input id="${id}" name="${id}" type="${type}" ${req ? html`required aria-required="true"` : ''} ${auto ? html`autocomplete="${auto}"` : ''} ${ltr ? html`dir="ltr"` : ''} ${hint ? html`aria-describedby="${id}-h"` : ''}>
    ${hint ? html`<span class="small muted" id="${id}-h">${hint}</span>` : ''}</div>`;

let draft = {};
render();

function render() {
  document.title = `${t('j.title')} — Ma'ak`;
  $('#root').innerHTML = html`<a class="skip" href="#main">${t('skip')}</a>
  <div class="page">
    <header class="page-head"><a class="brand" href="/"><span class="mark" aria-hidden="true">معك</span><span>Ma'ak</span></a><span class="spacer"></span>
      <button type="button" class="btn ghost" id="lang" lang="${lang === 'ar' ? 'en' : 'ar'}">${icon.globe}${lang === 'ar' ? 'English' : 'العربية'}</button></header>
    <main id="main" tabindex="-1">
      <h1>${t('j.title')}</h1>
      <p class="lead">${t('j.lead')}</p>
      <section class="card" style="margin-top:1.2rem" aria-labelledby="how-h"><h2 id="how-h" style="margin:0">${t('j.how')}</h2>
        <ol class="steps"><li>${t('j.step1')}</li><li>${t('j.step2')}</li><li>${t('j.step3')}</li></ol></section>

      <div id="out" class="section">
      <form id="jf" class="stack" novalidate>
        <fieldset><legend>${t('j.facility')}</legend><div class="stack">
          <div class="field"><span class="label" id="type-l">${t('j.type')}</span>
            <div class="types" role="radiogroup" aria-labelledby="type-l">${TYPES.map((x) => html`<label class="opt"><input type="radio" name="facility_type" value="${x}" required>${t(`j.type.${x}`)}</label>`)}</div></div>
          <div class="grid2">${field('facility_name', t('j.name'), { auto: 'organization' })}${field('facility_name_ar', t('j.name_ar'), { req: false })}</div>
          <div class="grid2">${field('city', t('j.city'), { auto: 'address-level2' })}${field('phone', t('j.phone'), { type: 'tel', auto: 'tel', ltr: true })}</div>
          ${field('address', t('j.address'), { auto: 'street-address' })}
        </div></fieldset>
        <fieldset><legend>${t('j.licences')}</legend><p class="hint small muted">${t('j.lic.hint')}</p><div class="grid2">
          ${field('moh_licence_no', t('j.moh'), { ltr: true })}${field('syndicate_reg_no', t('j.syn'), { ltr: true })}</div></fieldset>
        <fieldset><legend>${t('j.director')}</legend><p class="hint small muted">${t('j.director.hint')}</p><div class="stack">
          <div class="grid2">${field('director_name', t('j.dname'))}${field('director_name_ar', t('j.dname_ar'), { req: false })}</div>
          <div class="grid2">${field('director_syndicate_no', t('j.dsyn'), { ltr: true })}<div class="field"><label for="specialty_id">${t('set.spec')}</label><select id="specialty_id" name="specialty_id"><option value="">—</option></select></div></div>
        </div></fieldset>
        <fieldset><legend>${t('j.contact')}</legend><div class="stack">
          <div class="opts">
            <label class="opt"><input type="radio" name="contact_is_director" value="yes" checked>${t('j.contact.dir')}</label>
            <label class="opt"><input type="radio" name="contact_is_director" value="no">${t('j.contact.desk')}</label></div>
          <div id="cname-wrap" hidden>${field('contact_name', t('j.cname'), { auto: 'name' })}</div>
          <div class="grid2">${field('contact_email', t('j.cemail'), { type: 'email', auto: 'email', ltr: true })}${field('contact_phone', t('j.cphone'), { type: 'tel', auto: 'tel', ltr: true })}</div>
        </div></fieldset>
        <label class="opt"><input type="checkbox" name="agree" value="yes" required>${t('j.agree')}</label>
        <div id="jf-err"></div>
        <button class="btn primary big" type="submit">${t('j.send')}</button>
      </form></div>

      <section class="section card" aria-labelledby="st-h"><h2 id="st-h" style="margin-top:0">${t('j.status')}</h2>
        <form id="sf" class="stack" novalidate><div class="grid2">
          ${field('s_ref', t('j.ref'), { ltr: true })}${field('s_email', t('email'), { type: 'email', auto: 'email', ltr: true })}</div>
          <div id="sf-out" aria-live="polite"></div>
          <button class="btn" type="submit">${t('j.check')}</button></form></section>
      <p style="margin-top:1.5rem"><a href="/signin/">${t('j.signin')}</a></p>
    </main>
  </div>`.s;

  const f = $('#jf');
  for (const [k, v] of Object.entries(draft)) {
    const el = f.elements[k];
    if (!el) continue;
    if (el instanceof RadioNodeList) [...el].forEach((r) => { r.checked = r.value === v; });
    else if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
  }
  const syncContact = () => { $('#cname-wrap').hidden = f.elements.contact_is_director.value !== 'no'; };
  [...f.elements.contact_is_director].forEach((r) => { r.onchange = syncContact; });
  syncContact();
  $('#lang').onclick = () => { draft = formData(f); setLang(lang === 'ar' ? 'en' : 'ar'); render(); };
  f.onsubmit = submit;
  $('#sf').onsubmit = checkStatus;
}

async function submit(ev) {
  ev.preventDefault();
  const f = ev.target;
  const d = formData(f);
  const err = $('#jf-err');
  const missing = [...f.querySelectorAll('[required]')].filter((el) => !el.closest('[hidden]') && (el.type === 'radio' ? !f.elements[el.name].value : el.type === 'checkbox' ? !el.checked : !el.value.trim()));
  f.querySelectorAll('input').forEach((el) => el.removeAttribute('aria-invalid'));
  missing.forEach((el) => el.setAttribute('aria-invalid', 'true'));
  if (missing.length) {
    const first = missing[0];
    const label = first.type === 'radio' ? t('j.type') : first.type === 'checkbox' ? t('j.agree') : f.querySelector(`label[for="${first.id}"]`).textContent;
    return showError(err, new Error(`${lang === 'ar' ? 'يرجى إدخال:' : 'Please fill in:'} ${label}`));
  }
  try {
    const r = await api('POST', '/api/join', { ...d, contact_is_director: d.contact_is_director === 'yes', agree: d.agree === 'yes' });
    draft = {};
    $('#out').innerHTML = html`<div class="card" tabindex="-1" id="done"><h2 style="margin-top:0">${icon.check} ${t('j.sent')}</h2>
      <p>${t('j.ref')}:</p><div class="refbox" dir="ltr">${r.ref}</div>
      <p>${t('j.keep')}</p>${msg('info', t('j.next', { phone: d.phone }))}</div>`.s;
    $('#s_ref').value = r.ref; $('#s_email').value = d.contact_email;
    $('#done').focus();
  } catch (e) { showError(err, e); }
}

async function checkStatus(ev) {
  ev.preventDefault();
  const out = $('#sf-out');
  const ref = $('#s_ref').value.trim(), email = $('#s_email').value.trim();
  if (!ref || !email) return showError(out, new Error(lang === 'ar' ? 'أدخل الرقم المرجعي والبريد الإلكتروني.' : 'Enter the reference and the email.'));
  try {
    const a = await api('POST', '/api/join/status', { ref, email });
    out.innerHTML = html`<div class="card"><p style="margin:0"><b>${a.facility_name}</b> ${tag(a.status, t(`status.${a.status}`))}</p>
      <p class="small muted">${t('j.submitted')}: ${when(a.submitted_at)}</p>
      <p>${t(`j.st.${a.status}`)}${a.status === 'rejected' ? html` <b>${a.decision_note}</b>` : ''}</p></div>`.s;
  } catch (e) { showError(out, e); }
}

// The clinic's specialty comes from the same controlled list as doctors' and referrals'.
api('GET', '/api/specialties').then((list) => {
  const fill = () => {
    const sel = document.getElementById('specialty_id');
    if (!sel || sel.options.length > 1) return;
    for (const x of list) { const o = document.createElement('option'); o.value = x.specialty_id; o.textContent = lang === 'ar' ? x.label_ar : x.label; sel.append(o); }
  };
  fill();
  new MutationObserver(fill).observe(document.getElementById('root'), { childList: true, subtree: true });
}).catch(() => {});
