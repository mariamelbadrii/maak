// Shared helpers for the clinic and patient apps. Plain ES module, no build step.
import { STRINGS } from '/i18n.js';

// ---------------------------------------------------------------- language (EN / AR, LTR / RTL)
const LANG_KEY = 'maak.lang';
export let lang = (() => { try { return localStorage.getItem(LANG_KEY) || 'en'; } catch { return 'en'; } })();
export function applyLang() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}
export function setLang(l) {
  lang = l === 'ar' ? 'ar' : 'en';
  try { localStorage.setItem(LANG_KEY, lang); } catch { /* private mode */ }
  applyLang();
}
// t('key', {name}) → translated string with {name} filled in. Falls back to English, then the key.
export function t(key, vars) {
  const e = STRINGS[key];
  let s = e ? (e[lang] ?? e.en) : key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v);
  return s;
}
// Pick the Arabic or English variant of a value pair from the server.
export const pick = (en, ar) => (lang === 'ar' && ar ? ar : en || ar || '');
export const LOCALE = () => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');
applyLang();

// A wide table that scrolls sideways (phones) must be reachable by keyboard and named for screen readers.
// Tables already marked up keep their own label; this only fills in the rest, and only when they really scroll.
let tableTick = 0;
const markScrollingTables = () => {
  tableTick = 0;
  for (const w of document.querySelectorAll('.table-wrap:not([tabindex])')) {
    if (w.scrollWidth <= w.clientWidth + 1) continue;
    const cap = w.querySelector('caption');
    let h = w.previousElementSibling; while (h && !/^H[1-4]$/.test(h.tagName)) h = h.previousElementSibling;
    const name = (cap || h || w.closest('section')?.querySelector('h2,h3') || {}).textContent;
    w.tabIndex = 0; w.setAttribute('role', 'group');
    if (name && name.trim()) w.setAttribute('aria-label', name.trim().replace(/\s+/g, ' '));
  }
};
if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
  const watch = () => new MutationObserver(() => { if (!tableTick) tableTick = setTimeout(markScrollingTables, 60); })
    .observe(document.body, { childList: true, subtree: true });
  if (document.body) watch(); else document.addEventListener('DOMContentLoaded', watch);
  addEventListener('resize', () => { if (!tableTick) tableTick = setTimeout(markScrollingTables, 150); });
}

// ---------------------------------------------------------------- session + API
let TOKEN_KEY = 'maak.token';
export function useSession(app) { TOKEN_KEY = `maak.token.${app}`; }
export const session = {
  get() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set(v) { try { v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ } },
};

export async function api(method, path, body) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  const tok = session.get();
  if (tok) headers.authorization = `Bearer ${tok}`;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    const e = new Error(t('err.offline')); e.offline = true; throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (lang === 'ar' && data.ar) ? data.ar : (data.error || `Request failed (${res.status})`);
    const e = new Error(msg);
    e.status = res.status; e.code = data.code; e.data = data;
    if (res.status === 401 && data.code === 'auth') window.dispatchEvent(new CustomEvent('maak:signedout'));
    throw e;
  }
  return data;
}

// ---------------------------------------------------------------- safe HTML templating
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => (v === null || v === undefined ? '' : String(v)).replace(/[&<>"']/g, (c) => ESC[c]);
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s);
function render(v) {
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  if (v === false || v === null || v === undefined) return '';
  return esc(v);
}
// Tagged template: every interpolation is escaped unless it is itself html`` or raw().
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += render(vals[i]); });
  return new Raw(out);
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------------------------------------------------------------- dates ('YYYY-MM-DD', 'YYYY-MM-DD HH:MM', clinic local time)
const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDate = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return ymd(d); };
export const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);
export const fmtDate = (s, o = {}) => (s ? parseDate(s).toLocaleDateString(LOCALE(), { day: 'numeric', month: 'short', year: 'numeric', ...o }) : '');
export const fmtLong = (s) => fmtDate(s, { weekday: 'long', month: 'long' });
export const fmtTime = (st) => (st ? st.slice(11, 16) : '');
export const fmtStamp = (st) => (st ? `${fmtDate(st)} ${fmtTime(st)}` : '');
export function relDay(s, today = ymd()) {
  const n = daysBetween(today, s);
  if (n === 0) return t('rel.today');
  if (n === 1) return t('rel.tomorrow');
  if (n === -1) return t('rel.yesterday');
  return n > 0 ? t('rel.in', { n }) : t('rel.ago', { n: -n });
}
export function age(dob) {
  if (!dob) return null;
  const b = parseDate(dob), now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) a--;
  return a;
}
export function nameHtml(name, nameAr) {
  const main = pick(name, nameAr);
  const other = main === name ? nameAr : name;
  return html`<bdi>${main}</bdi>${other && other !== main ? html` <span class="muted small"><bdi>${other}</bdi></span>` : ''}`;
}

// ---------------------------------------------------------------- UI bits
export function toast(msg) {
  let el = $('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.append(el); }
  el.textContent = '';
  setTimeout(() => { el.textContent = msg; el.classList.add('show'); }, 30);
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 4000);
}
export const msg = (kind, text) => html`<div class="msg ${kind}" role="${kind === 'error' ? 'alert' : 'status'}">${kind === 'error' ? icon.alert : kind === 'ok' ? icon.check : icon.info}<div>${text}</div></div>`;
export const tag = (kind, label, ic) => html`<span class="tag ${kind}">${ic || ''}${label}</span>`;
export const formatCode = (c) => (c ? `${c.slice(0, 3)} ${c.slice(3)}` : '');

// Modal dialog on a shared <dialog id="dlg">. Returns the dialog element.
// Focus moves into the dialog; Esc closes it; focus returns to the opener on close.
export function openDialog({ title, body, foot, wide = false, onClose }) {
  const dlg = $('#dlg');
  const opener = document.activeElement;
  dlg.className = wide ? 'wide' : '';
  dlg.setAttribute('aria-labelledby', 'dlg-title');
  dlg.innerHTML = html`<div class="dlg-head"><h2 id="dlg-title">${title}</h2>
    <button type="button" class="btn ghost small" data-close aria-label="${t('close')}">${icon.x}</button></div>
    <div class="dlg-body">${body}</div>${foot ? html`<div class="dlg-foot">${foot}</div>` : ''}`.s;
  $$('[data-close]', dlg).forEach((b) => { b.onclick = () => dlg.close(); });
  dlg.onclose = () => { if (onClose) onClose(); if (opener && opener.focus && document.contains(opener)) opener.focus(); };
  if (!dlg.open) dlg.showModal();
  const first = dlg.querySelector('[autofocus]') || dlg.querySelector('.dlg-body input, .dlg-body select, .dlg-body textarea, .dlg-body button');
  if (first) first.focus();
  return dlg;
}
// US-7.3: authorise someone's password reset. The approver types the reference the person reads out from
// their own screen; the response carries no password and no link, which stay with the account holder.
export function authoriseResetDialog(r, url, done) {
  const dlg = openDialog({
    title: t('help.authorise.h', { name: r.display_name }),
    body: html`<form id="hf" class="stack" novalidate><p>${t('help.authorise.lead', { name: r.display_name })}</p>
      <div class="field"><label for="hf-ref">${t('help.ref')}</label><input id="hf-ref" name="reference" dir="ltr" autocomplete="off" autocapitalize="characters" spellcheck="false" required placeholder="ABC-234"></div>
      <div id="hf-err" aria-live="polite"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="hf" class="btn primary">${icon.check}${t('help.authorise')}</button>`,
  });
  $('#hf', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    try { await api('POST', url, { reference: $('#hf-ref', dlg).value }); dlg.close(); toast(t('help.done', { name: r.display_name })); done(); }
    catch (e) { $('#hf-ref', dlg).setAttribute('aria-invalid', 'true'); showError($('#hf-err', dlg), e); }
  };
}
export function confirmDialog({ title, text, ok, danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const dlg = openDialog({
      title, body: html`<p>${text}</p>`,
      foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" id="dlg-ok">${ok}</button>`,
      onClose: () => resolve(answer),
    });
    $('#dlg-ok', dlg).onclick = () => { answer = true; dlg.close(); };
  });
}

// Show a server/validation error next to a form, and move focus to it.
export function showError(container, err) {
  container.innerHTML = msg('error', err.message || String(err)).s;
  container.tabIndex = -1;
  container.focus();
}

// Read a <form> into a plain object (empty strings kept).
export const formData = (form) => Object.fromEntries(new FormData(form).entries());

// ---------------------------------------------------------------- icons (Lucide paths, ISC licence; inline SVG, currentColor)
const I = (d) => raw(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`);
export const icon = {
  lock: I('<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
  share: I('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>'),
  calendar: I('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'),
  users: I('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>'),
  phone: I('<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>'),
  pin: I('<path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
  key: I('<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  left: I('<path d="m15 18-6-6 6-6"/>'),
  right: I('<path d="m9 18 6-6-6-6"/>'),
  check: I('<path d="M20 6 9 17l-5-5"/>'),
  x: I('<path d="M18 6 6 18M6 6l12 12"/>'),
  file: I('<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M16 13H8M16 17H8M10 9H8"/>'),
  bell: I('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>'),
  shield: I('<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>'),
  logout: I('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'),
  print: I('<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>'),
  clock: I('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
  alert: I('<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>'),
  info: I('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>'),
  search: I('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
  stethoscope: I('<path d="M11 2v2M5 2v2M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1"/><path d="M8 15a6 6 0 0 0 12 0v-3"/><circle cx="20" cy="10" r="2"/>'),
  pill: I('<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7ZM8.5 8.5l7 7"/>'),
  home: I('<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  walk: I('<circle cx="13" cy="4" r="2"/><path d="m9 20 3-6 3 3v4M6 12l3-4 4 1 3 3h3"/>'),
  edit: I('<path d="M12 20h9M16.4 3.6a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z"/>'),
  globe: I('<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>'),
  trash: I('<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'),
  camera: I('<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>'),
  flask: I('<path d="M10 2v7.5L4.5 19A2 2 0 0 0 6.2 22h11.6a2 2 0 0 0 1.7-3L14 9.5V2M8.5 2h7M7 16h10"/>'),
  chart: I('<path d="M3 3v18h18M18 17V9M13 17V5M8 17v-3"/>'),
  money: I('<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>'),
  settings: I('<circle cx="12" cy="12" r="3"/><path d="M12 1v3M12 20v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M1 12h3M20 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'),
  grid: I('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'),
  ban: I('<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>'),
  download: I('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>'),
  eye: I('<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'),
  scan: I('<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><rect x="7" y="7" width="10" height="10" rx="1"/><path d="M12 9v6M10 12h4"/>'),
  heart: I('<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/><path d="M3.2 12h4.3l1.5-3 3 6 1.5-3h7.3"/>'),
  scalpel: I('<path d="M3 21 15.5 8.5a3 3 0 0 1 4.2 0l.3.3a1.5 1.5 0 0 1 0 2.1L12.5 18.4"/><path d="m3 21 4-4M12.5 18.4 9 15"/>'),
  receipt: I('<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 17.5v-11"/>'),
};

// One colour and one icon per record type, defined once (tokens in shared.css) and used everywhere the
// type appears: filter chips, group headings, order rows, dashboard tiles. The label always goes with them.
const TYPE_KEY = { visit: 'visit', rx: 'rx', lab: 'lab', imaging: 'img', ecg: 'heart', echo: 'heart', operation: 'op', money: 'money', alert: 'alert' };
const TYPE_IC = { visit: 'stethoscope', rx: 'pill', lab: 'flask', img: 'scan', heart: 'heart', op: 'scalpel', money: 'receipt', alert: 'alert' };
export const typeKey = (code) => TYPE_KEY[code] || 'visit';
export const typeIcon = (code) => icon[TYPE_IC[typeKey(code)]];
// A small labelled chip ("🧪 Lab test") and a square icon tile, both in the type's soft/strong pair.
export const typeChip = (code, label) => html`<span class="tchip t-${typeKey(code)}">${typeIcon(code)}${label}</span>`;
export const typeMark = (code, ic) => html`<span class="tmark t-${typeKey(code)}" aria-hidden="true">${ic || typeIcon(code)}</span>`;
// "Maadi, Cairo · 21 Road 233, Degla"
export const place = (o) => [o.area || o.clinic_area, o.address || o.clinic_address].filter(Boolean).join(' · ');

export async function demoAccounts() {
  try { return await api('GET', '/api/demo-accounts'); } catch { return { staff: [], patients: [] }; }
}

// "Change password" for any signed-in account (patient, front desk, doctor).
export function changePasswordDialog() {
  const dlg = openDialog({
    title: t('pw.change'),
    body: html`<form id="pw-f" class="stack" novalidate>
      <div class="field"><label for="pw-cur">${t('pw.current')}</label><input id="pw-cur" name="current" type="password" autocomplete="current-password" dir="ltr" required></div>
      <div class="field"><label for="pw-new">${t('pw.new')}</label><input id="pw-new" name="next" type="password" autocomplete="new-password" dir="ltr" minlength="8" required aria-describedby="pw-hint"><span class="hint small muted" id="pw-hint">${t('pw.hint')}</span></div>
      <div class="field"><label for="pw-new2">${t('pw.again')}</label><input id="pw-new2" name="again" type="password" autocomplete="new-password" dir="ltr" required></div>
      <div id="pw-err"></div>
    </form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="pw-f" class="btn primary">${t('pw.save')}</button>`,
  });
  $('#pw-f', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = formData(ev.target);
    const err = $('#pw-err', dlg);
    if (!f.current || !f.next) return showError(err, new Error(t('login.missing')));
    if (f.next.length < 8) return showError(err, new Error(t('pw.hint')));
    if (f.next !== f.again) return showError(err, new Error(t('pw.mismatch')));
    try {
      await api('POST', '/api/auth/password', { current: f.current, next: f.next });
      $('.dlg-body', dlg).innerHTML = html`<p role="status">${t('pw.done')}</p>`.s;
      $('.dlg-foot', dlg).innerHTML = html`<button type="button" class="btn primary" data-close>${t('close')}</button>`.s;
      $('[data-close]', $('.dlg-foot', dlg)).onclick = () => dlg.close();
      $('.dlg-foot [data-close]', dlg).focus();
    } catch (e) { showError(err, e); }
  };
}

// ---------------------------------------------------------------- images (US-6.7, US-6.8)
// Images are never public URLs: they are fetched with the Bearer token and shown as blob: URLs,
// so a copied link opens nothing and a revoked clinic loses them at once.
async function authFetch(method, path, body, type) {
  const headers = {};
  const tok = session.get();
  if (tok) headers.authorization = `Bearer ${tok}`;
  if (type) headers['content-type'] = type;
  let res;
  try { res = await fetch(path, { method, headers, body }); } catch { const e = new Error(t('err.offline')); e.offline = true; throw e; }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const e = new Error((lang === 'ar' && data.ar) ? data.ar : (data.error || `Request failed (${res.status})`));
    e.status = res.status; e.code = data.code;
    if (res.status === 401 && data.code === 'auth') window.dispatchEvent(new CustomEvent('maak:signedout'));
    throw e;
  }
  return res;
}
const blobCache = new Map();
export async function apiBlob(path) {
  if (blobCache.has(path)) return blobCache.get(path);
  const url = URL.createObjectURL(await (await authFetch('GET', path)).blob());
  blobCache.set(path, url);
  return url;
}
export function forgetBlobs() { for (const u of blobCache.values()) URL.revokeObjectURL(u); blobCache.clear(); }
window.addEventListener('maak:signedout', forgetBlobs);
export async function apiUpload(path, blob) {
  return (await authFetch('POST', path, blob, blob.type || 'image/jpeg')).json();
}
// Phone photos are large and often rotated: draw them upright onto a canvas no wider than `max`
// pixels and re-encode as JPEG, so uploads stay well under the 3 MB limit.
export async function shrink(file, max = 1600, quality = 0.82) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { return file; }
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  if (bmp.close) bmp.close();
  return new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', quality));
}
// Fill every <img data-media="ID"> inside root with its image.
export function loadMedia(root = document) {
  $$('img[data-media]', root).forEach(async (img) => {
    try { img.src = await apiBlob(`/api/media/${img.dataset.media}`); } catch {
      const s = document.createElement('span'); s.className = 'small muted'; s.textContent = t('img.gone'); img.replaceWith(s);
    }
  });
}
// Thumbnails for an order's images; a click opens the full image in a dialog.
export const mediaThumbs = (media, { removable = false } = {}) => (media && media.length ? html`<div class="thumbs">${media.map((m) => html`
  <figure class="thumb"><button type="button" class="thumb-btn" data-open-media="${m.attachment_id}" aria-label="${t('img.open')}${m.caption ? `: ${m.caption}` : ''}">
    <img data-media="${m.attachment_id}" alt="${m.caption || t('img.alt')}"></button>
    <figcaption class="small muted">${m.source === 'patient' ? t('img.bypatient') : ''}${m.caption ? ` ${m.caption}` : ''}</figcaption>
    ${removable ? html`<button type="button" class="btn small ghost" data-del-media="${m.attachment_id}">${icon.trash}${t('img.remove')}</button>` : ''}
  </figure>`)}</div>` : '');
export function wireMedia(root, { onRemoved } = {}) {
  loadMedia(root);
  $$('[data-open-media]', root).forEach((b) => {
    b.onclick = async () => {
      const src = await apiBlob(`/api/media/${b.dataset.openMedia}`).catch(() => null);
      if (!src) return;
      openDialog({ title: t('img.h'), wide: true, body: html`<img src="${src}" alt="${b.querySelector('img') ? b.querySelector('img').alt : t('img.alt')}" class="full-img">`, foot: html`<button type="button" class="btn primary" data-close>${t('close')}</button>` });
    };
  });
  $$('[data-del-media]', root).forEach((b) => {
    b.onclick = async () => {
      if (!(await confirmDialog({ title: t('img.remove.h'), text: t('img.remove.text'), ok: t('img.remove'), danger: true }))) return;
      try { await api('DELETE', `/api/media/${b.dataset.delMedia}`); toast(t('img.removed')); if (onRemoved) onRemoved(); } catch (e) { toast(e.message); }
    };
  });
}
// A camera/file button that attaches a photo to an order. `capture` opens the back camera on phones.
export const attachButton = (orderId, label) => html`<label class="btn small attach-btn">${icon.camera}${label || t('img.attach')}<input type="file" accept="image/*" capture="environment" class="sr-only" data-attach="${orderId}"></label>`;
export function wireAttach(root, onDone) {
  $$('input[data-attach]', root).forEach((inp) => {
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      const lbl = inp.closest('label');
      lbl.classList.add('busy'); lbl.setAttribute('aria-busy', 'true');
      try { await apiUpload(`/api/orders/${inp.dataset.attach}/media`, await shrink(f)); toast(t('img.added')); if (onDone) onDone(); }
      catch (e) { toast(e.message); }
      finally { lbl.classList.remove('busy'); lbl.removeAttribute('aria-busy'); inp.value = ''; }
    };
  });
}
// Money in Egyptian pounds.
export const money = (n) => (n === null || n === undefined || n === '' ? '—' : `${Number(n).toLocaleString(LOCALE(), { maximumFractionDigits: 2 })} ${t('egp')}`);
// Notification bell with unread count, for both apps' top bars.
export const bellButton = (n) => html`<a class="btn ghost bell" href="#/notifications" aria-label="${n ? t('notif.unread', { n }) : t('notif.h')}">${icon.bell}${n ? html`<span class="badge" aria-hidden="true">${n}</span>` : ''}</a>`;

// ---------------------------------------------------------------- allergies: three different facts
// 'recorded' is the only one that warns (amber, named). 'unknown' is a neutral prompt to ask, because
// "not asked" and "none" mean different things to a prescriber. 'none' raises nothing.
export const allergyStatus = (prof) => (prof && prof.allergy_status) || 'unknown';
// Coded entries (round three §3) carry a label from the list, or the text typed when it was not on it.
export const codedName = (x) => pick(x.label || x.trade_name || x.free_text, x.label_ar || x.free_text);
const codedAllergies = (prof) => (prof && prof.coded && prof.coded.allergies) || [];
export const allergyLine = (a) => html`<span class="allergy-item${a.severity === 'severe' ? ' severe' : ''}">${codedName(a)}${a.severity ? html` <span class="sev">(${t(`sev.${a.severity}`)}${a.reaction ? `, ${a.reaction}` : ''})</span>` : a.reaction ? ` (${a.reaction})` : ''}</span>`;
export const allergyText = (prof) => {
  const st = allergyStatus(prof);
  if (st !== 'recorded') return st === 'none' ? t('allergy.none') : t('allergy.unknown');
  const list = codedAllergies(prof);
  return html`${list.map((a, i) => html`${i ? '; ' : ''}${allergyLine(a)}`)}${prof.allergies ? html`${list.length ? '; ' : ''}${prof.allergies}` : ''}`;
};
export const allergyBanner = (prof) => {
  const st = allergyStatus(prof);
  if (st === 'recorded') return html`<div class="msg warn" role="note">${icon.alert}<div><b>${t('profile.allergies')}:</b> ${allergyText(prof)}</div></div>`;
  if (st === 'unknown') return html`<div class="msg neutral" role="note">${icon.info}<div><b>${t('allergy.unknown')}.</b> ${t('allergy.ask')}</div></div>`;
  return '';
};


// ---------------------------------------------------------------- pick from a list (round three §3)
// An ARIA 1.2 combobox: the input owns a listbox; arrow keys move aria-activedescendant, Enter picks,
// Escape closes. The last option is always "Not in the list — add as text", because a clinician who
// cannot find a term and has no way out will put it in the wrong field.
//   picker(input, { search: async (q) => items, label: (item) => html, onPick: (item | {free_text}) => void })
let pickerSeq = 0;
export function picker(input, { search, label, onPick, minChars = 1, free = true }) {
  const n = ++pickerSeq;
  const list = document.createElement('ul');
  list.id = `pk-${n}`;
  list.className = 'picker-list';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  if (input.labels && input.labels[0]) list.setAttribute('aria-labelledby', input.labels[0].id || (input.labels[0].id = `pkl-${n}`));
  input.after(list);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('autocomplete', 'off');
  let items = []; let active = -1; let seq = 0; let timer = null;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
  const opts = () => $$('[role=option]', list);
  const setActive = (i) => {
    const o = opts(); if (!o.length) return;
    active = (i + o.length) % o.length;
    o.forEach((x, j) => x.setAttribute('aria-selected', j === active ? 'true' : 'false'));
    input.setAttribute('aria-activedescendant', o[active].id);
    o[active].scrollIntoView({ block: 'nearest' });
  };
  const choose = (i) => {
    const q = input.value.trim();
    const it = i < items.length ? items[i] : { free_text: q };
    if (!it.free_text || q) onPick(it);
    close();
  };
  const render = () => {
    const q = input.value.trim();
    list.innerHTML = html`${items.map((it, i) => html`<li role="option" id="pk-${n}-${i}" aria-selected="false" data-i="${i}">${label(it)}</li>`)}${free && q
      ? html`<li role="option" id="pk-${n}-free" aria-selected="false" class="pk-free" data-i="${items.length}">${t('pick.free', { q })}</li>` : ''}`;
    list.hidden = !list.children.length;
    input.setAttribute('aria-expanded', list.hidden ? 'false' : 'true');
    active = -1;
  };
  const run = async () => {
    const q = input.value.trim(); const my = ++seq;
    if (q.length < minChars) { items = []; render(); return; }
    try { const r = await search(q); if (my === seq) { items = r || []; render(); } } catch { /* the free-text option still works */ }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 160); });
  input.addEventListener('focus', () => { if (minChars === 0 && !input.value) run(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) run(); else setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Enter' && !list.hidden && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
  });
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => { const li = e.target.closest('[role=option]'); if (li) choose(Number(li.dataset.i)); });
  input.addEventListener('blur', () => setTimeout(close, 120));
  return { close };
}


// ---------------------------------------------------------------- clinics on a map (round three §1)
// Links, not an embedded Google map: a Maps URL needs no key, and nothing reaches Google until the
// patient taps it (an embed would tell Google which clinic they were looking at the moment the screen
// opened). The optional map is OpenStreetMap, loaded only after "Show map" is pressed.
const coords = (o) => {
  const lat = Number(o && (o.lat ?? o.clinic_lat)); const lng = Number(o && (o.lng ?? o.clinic_lng));
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? [lat, lng] : null;
};
const directionsUrl = (o, name) => {
  const c = coords(o);
  const dest = c ? `${c[0]},${c[1]}` : encodeURIComponent([name, o.address || o.clinic_address, o.area || o.clinic_area].filter(Boolean).join(', '));
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
};
const telOf = (o) => String((o && (o.phone || o.clinic_phone)) || '').replace(/[^\d+]/g, '');
// Two small links where a clinic is named on a visit, a grant or a request.
export const placeLinks = (o, name) => {
  if (!o || (!coords(o) && !place(o) && !telOf(o))) return '';
  return html`<p class="place-links small">${coords(o) || place(o) ? html`<a href="${directionsUrl(o, name)}" target="_blank" rel="noopener noreferrer">${icon.pin || ''}${t('map.directions')}<span class="sr-only"> — ${name} (${t('map.newtab')})</span></a>` : ''}
    ${telOf(o) ? html`<a href="tel:${telOf(o)}">${icon.phone}${t('map.call')}<span class="sr-only"> — ${name}</span></a>` : ''}</p>`;
};
// The clinic card's two actions, and "Show map" when the clinic has coordinates.
export const placeActions = (o, name, key) => {
  if (!o) return '';
  const c = coords(o);
  return html`<div class="place-actions">
    ${c || place(o) ? html`<a class="btn small primary" href="${directionsUrl(o, name)}" target="_blank" rel="noopener noreferrer">${icon.pin || ''}${t('map.directions')}<span class="sr-only"> — ${name} (${t('map.newtab')})</span></a>` : ''}
    ${telOf(o) ? html`<a class="btn small" href="tel:${telOf(o)}">${icon.phone}${t('map.call')}<span class="sr-only"> — ${name}</span></a>` : ''}
    ${c ? html`<button type="button" class="btn small ghost" data-map="${c[0]},${c[1]}" data-map-name="${name}" aria-expanded="false" aria-controls="map-${key}">${t('map.show')}<span class="sr-only"> — ${name}</span></button>` : ''}
  </div>${c ? html`<div class="map-box" id="map-${key}" hidden></div>` : ''}`;
};
export function wireMaps(root = document) {
  $$('[data-map]', root).forEach((b) => { b.onclick = () => {
    const box = document.getElementById(b.getAttribute('aria-controls'));
    const open = b.getAttribute('aria-expanded') === 'true';
    if (open) { box.hidden = true; box.innerHTML = ''; b.setAttribute('aria-expanded', 'false'); b.firstChild.textContent = t('map.show'); return; }
    const [lat, lng] = b.dataset.map.split(',').map(Number);
    const bbox = [lng - 0.008, lat - 0.005, lng + 0.008, lat + 0.005].map((x) => x.toFixed(5)).join(',');
    box.innerHTML = html`<iframe title="${t('map.frame', { name: b.dataset.mapName })}" loading="lazy" referrerpolicy="no-referrer"
      src="https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat},${lng}"></iframe>
      <p class="small muted">${t('map.osm')}</p>`.s;
    box.hidden = false; b.setAttribute('aria-expanded', 'true'); b.firstChild.textContent = t('map.hide');
  }; });
}
