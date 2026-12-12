// Ma'ak clinic app, version 4 screens: orders, results and images; templates, vitals and referrals in the
// consultation; dashboard; fees and receipts; reports; consultations; the clinic administrator's screens;
// the front desk's results tray; notifications. As everywhere, the server (PostgreSQL RLS) decides what
// each account may see: a hidden button here is only convenience.
import {
  t, lang, pick, api, html, raw, $, $$, ymd, addDays, fmtDate, fmtLong, fmtTime, fmtStamp, nameHtml, toast, msg, tag,
  openDialog, confirmDialog, showError, formData, icon, mediaThumbs, wireMedia, attachButton, wireAttach, money,
  typeKey, typeChip, typeMark, typeIcon, picker , authoriseResetDialog, changePasswordDialog } from '/shared.js';

let C; // context from clinic.js: { main, me, route, setTitle, isDoctor, isAdmin, myName }
export function init(ctx) { C = ctx; }
const ME = () => C.me();
const typeLabel = (o) => pick(o.type_label, o.type_label_ar) || o.type_code;
const typeOf = (code) => ME().lists.order_types.find((x) => x.code === code) || { label: code };
const specLabel = (id) => { const s = ME().lists.specialties.find((x) => x.specialty_id === id); return s ? pick(s.label, s.label_ar) : ''; };
const specOptions = (sel, blank = true) => html`${blank ? html`<option value="">—</option>` : ''}${ME().lists.specialties.map((s) => html`<option value="${s.specialty_id}" ${s.specialty_id === sel ? raw('selected') : ''}>${pick(s.label, s.label_ar)}</option>`)}`;

// ================================================================ orders on a visit (US-6.1 … US-6.8)
// One order with its result and images. `own` = my clinic ordered it, so a doctor may file the result
// and attach photos; a shared clinic only reads.
export function orderBlock(o, { own = false } = {}) {
  const doctor = C.isDoctor();
  const isOp = o.type_code === 'operation';
  return html`<div class="order t-${typeKey(o.type_code)}" id="order-${o.order_id}">
    <div class="order-head">
      ${typeChip(o.type_code, typeLabel(o))}
      <b>${o.name}${o.body_site ? html` <span class="muted">— ${o.body_site}</span>` : ''}</b>
      ${o.urgent ? tag('overdue', t('ord.urgent'), icon.alert) : ''}
      ${isOp ? (o.performed_on ? html`<span class="small muted">${t('ord.performed')} ${fmtDate(o.performed_on)}</span>` : '')
    : o.has_result ? tag('final', t('ord.resulted'), icon.check) : tag('due', t('ord.waiting'), icon.clock)}
    </div>
    ${o.instructions ? html`<p class="small muted">${o.instructions}</p>` : ''}
    ${o.has_result ? html`<div class="result ${o.result_abnormal ? 'abnormal' : ''}">
      ${o.result_abnormal ? html`<b>${t('res.abnormal')}.</b> ` : ''}${o.result_value ? html`<b>${o.result_value}</b>` : ''}${o.result_report ? html`<div>${o.result_report}</div>` : ''}
      <div class="small muted">${t('res.on', { date: fmtDate(o.result_on) })}</div></div>` : ''}
    ${mediaThumbs(o.media)}
    ${own && doctor && !isOp ? html`<div class="row" style="margin-top:.5rem;gap:.4rem">
      <button type="button" class="btn small" data-result="${o.order_id}">${icon.edit}${o.has_result ? t('res.edit') : t('res.add')}<span class="sr-only"> — ${o.name}</span></button>
      ${attachButton(o.order_id)}</div>` : ''}
  </div>`;
}
export function ordersSection(orders, opts) {
  if (!orders || !orders.length) return '';
  return html`<div class="orders" style="margin-top:.8rem"><div class="small" style="font-weight:600">${icon.flask} ${t('ord.h')}</div>${orders.map((o) => orderBlock(o, opts))}</div>`;
}
export function wireOrders(root, orders, refresh) {
  wireMedia(root);
  wireAttach(root, refresh);
  $$('[data-result]', root).forEach((b) => {
    b.onclick = () => resultDialog(orders.find((o) => o.order_id === Number(b.dataset.result)), refresh);
  });
}
function resultDialog(o, refresh) {
  const dlg = openDialog({
    title: t('res.h', { name: o.name }), wide: true,
    body: html`<form id="resf" class="stack" novalidate>
      <div class="field"><label for="res-v">${t('res.value')}</label><input id="res-v" name="value" type="text" value="${o.result_value || ''}" aria-describedby="res-vh"><span class="hint" id="res-vh">${t('res.value.hint')}</span></div>
      <div class="field"><label for="res-r">${t('res.report')}</label><textarea id="res-r" name="report" rows="4">${o.result_report || ''}</textarea></div>
      <label class="check"><input type="checkbox" name="abnormal" ${o.result_abnormal ? raw('checked') : ''}> ${t('res.abnormal')}</label>
      <p class="hint">${t('res.photo.hint')}</p>
      <div id="resf-err"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="resf" class="btn primary">${t('save')}</button>`,
  });
  $('#resf', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = formData(ev.target);
    try { await api('PUT', `/api/orders/${o.order_id}/result`, { value: f.value, report: f.report, abnormal: !!f.abnormal }); dlg.close(); toast(t('res.saved')); refresh(); }
    catch (e) { showError($('#resf-err', dlg), e); }
  };
}

export const vitalsLine = (v) => (v ? html`<div class="vitals small" aria-label="${t('vit.h')}">
  <b>${t('vit.h')}:</b>
  ${v.bp_systolic ? html`<span>${t('vit.bp')} <b class="ltr">${v.bp_systolic}/${v.bp_diastolic || '?'}</b></span>` : ''}
  ${v.pulse ? html`<span>${t('vit.pulse')} <b>${v.pulse}</b></span>` : ''}
  ${v.temp_c ? html`<span>${t('vit.temp')} <b><bdi>${v.temp_c} °C</bdi></b></span>` : ''}
  ${v.weight_kg ? html`<span>${t('vit.weight')} <b>${v.weight_kg} ${t('unit.kg')}</b></span>` : ''}
  ${v.height_cm ? html`<span>${t('vit.height')} <b>${v.height_cm} ${t('unit.cm')}</b></span>` : ''}
  ${v.weight_kg && v.height_cm ? html`<span>${t('vit.bmi')} <b>${(v.weight_kg / ((v.height_cm / 100) ** 2)).toFixed(1)}</b></span>` : ''}
</div>` : '');
export const referralLines = (refs) => (refs && refs.length ? refs.map((r) => html`<p class="small" style="margin-top:.5rem"><b>${t('ref.h')}:</b> ${pick(r.specialty, r.specialty_ar)} — ${r.reason}</p>`) : '');

// ================================================================ tests & imaging on the patient record (US-6.5, US-2.4)
export async function recordPanel(el, patientId, types, keep = null) {
  const r = await api('GET', `/api/clinic/patients/${patientId}/record${types ? `?types=${types}` : ''}`);
  // keep: the visits the specialty filter leaves on screen (null = all). It only hides; it never widens the request.
  if (keep) r.groups = r.groups.map((g) => ({ ...g, orders: g.orders.filter((o) => keep.has(o.visit_id)) })).filter((g) => g.orders.length);
  el.innerHTML = r.groups.length ? html`${r.groups.map((g) => html`<section class="card" style="margin-bottom:1rem" aria-labelledby="g-${g.type_code}">
    <div class="group-h t-${typeKey(g.type_code)}">${typeMark(g.type_code)}<h3 id="g-${g.type_code}">${pick(g.label, g.label_ar)}</h3><span class="count">${t('count.n', { n: g.orders.length })}</span></div>
    ${g.orders.map((o) => html`<div><p class="small muted" style="margin-top:.6rem">${fmtDate(o.performed_on || o.ordered_on)} · ${pick(o.clinic_name, o.clinic_name_ar)} · ${o.doctor_name}
      ${o.shared ? tag('shared', t('shared.short'), icon.share) : ''}</p>${orderBlock(o, { own: !o.shared })}</div>`)}
  </section>`)}`.s : html`<div class="card empty">${t('rec.none')}</div>`.s;
  wireOrders(el, r.groups.flatMap((g) => g.orders), () => recordPanel(el, patientId, types, keep));
}

// ================================================================ consultation extras (template, vitals, orders, referral, fee)
// "My shortcuts" starts closed (it would push the form below the fold); each doctor's choice is remembered.
const scKey = () => `maak.sc.open.${ME().user.user_id}`;
const scOpen = () => { try { return localStorage.getItem(scKey()) === '1'; } catch { return false; } };
// A chip wrote into a field: bring the field into view, flash it, and say where the text went (one line, replaced each tap).
export function landed(chip, el, where) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  if (!calm) { el.classList.remove('landed'); void el.offsetWidth; el.classList.add('landed'); setTimeout(() => el.classList.remove('landed'), 650); }
  const line = chip.closest('details')?.querySelector('.chip-where');
  if (line) line.textContent = t('sc.where', { field: where });
  else toast(t('sc.where', { field: where }));
}
const fieldName = (el) => { const l = el.id && document.querySelector(`label[for="${el.id}"]`); return l ? (l.firstChild && l.firstChild.nodeType === 3 ? l.firstChild.textContent : l.textContent).trim() : ''; };

export async function consultExtras(v) {
  const [tpl, pr] = await Promise.all([api('GET', '/api/templates').catch(() => null), api('GET', '/api/clinic/me/preferences').catch(() => null)]);
  // My shortcuts: what I chose on my preferences page, then (if I allow it) what I use most, without repeats.
  const P = pr ? pr.prefs : null, F = pr && pr.prefs.show_frequent ? pr.frequent : null;
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  const sc = P ? {
    complaints: uniq([...P.complaints, ...(F ? F.complaints.map((x) => x.text) : [])]).slice(0, 12),
    diagnoses: uniq([...P.diagnoses, ...(F ? F.diagnoses.map((x) => x.text) : [])]).slice(0, 12),
    advice: P.advice.slice(0, 12),
  } : null;
  const meds = [];
  if (P) for (const m of [...P.medicines, ...(F ? F.medicines : [])]) if (!meds.some((x) => x.drug === m.drug && (x.dose || '') === (m.dose || ''))) meds.push(m);
  meds.splice(10);
  const ords = F ? F.orders.slice(0, 8) : [];
  const scRow = (label, target, kind, items) => (items.length ? html`<div role="group" aria-label="${label}" class="sc-row">
      <div class="small" style="font-weight:600">${label} <span class="muted">→ ${t(`tpl.to.${target}`)}</span></div>
      <div class="tpl-pick">${items.map((o) => html`<button type="button" class="btn small" data-tpl="${target}" data-kind="${kind}">${o}</button>`)}</div></div>` : '');
  const anyShortcut = sc && (sc.complaints.length || sc.diagnoses.length || sc.advice.length || meds.length || ords.length);
  const vt = (v && v.vitals) || {};
  const ref = v && v.referrals && v.referrals[0];
  const opts = (f) => (pick(f.options, f.options_ar) || '').split('\n').filter(Boolean);
  return {
    meds, ords, followUpDays: P ? P.follow_up_days : null,
    shortcuts: anyShortcut ? html`<details class="card shortcuts" id="sc-panel" ${scOpen() ? raw('open') : ''}><summary><b>${t('sc.h')}</b></summary>
      <p class="hint">${t('sc.hint')} <a href="#/prefs" class="sc-edit">${t('sc.edit.long')}</a></p>
      ${scRow(t('pref.complaints'), 'complaint', 'multi', sc.complaints)}
      ${scRow(t('pref.diagnoses'), 'diagnosis', 'pick', sc.diagnoses)}
      ${scRow(t('pref.advice'), 'treatment_plan', 'multi', sc.advice)}
      ${meds.length ? html`<div role="group" aria-label="${t('pref.meds')}" class="sc-row"><div class="small" style="font-weight:600">${t('pref.meds')} <span class="muted">→ ${t('rx.h')}</span></div>
        <div class="tpl-pick">${meds.map((m, i) => html`<button type="button" class="btn small" data-rxfav="${i}">${icon.pill}${m.drug}${m.dose ? ` ${m.dose}` : ''}</button>`)}</div></div>` : ''}
      ${ords.length ? html`<div role="group" aria-label="${t('pref.orders')}" class="sc-row"><div class="small" style="font-weight:600">${t('pref.orders')} <span class="muted">→ ${t('ord.h')}</span></div>
        <div class="tpl-pick">${ords.map((o, i) => html`<button type="button" class="btn small" data-ordfav="${i}">${typeIcon(o.type_code)}${o.name}${o.body_site ? ` — ${o.body_site}` : ''}</button>`)}</div></div>` : ''}
      <p class="small chip-where" role="status"></p>
    </details>` : '',
    template: tpl && tpl.fields.length ? html`<details class="card" open><summary><b>${t('tpl.h', { name: pick(tpl.name, tpl.name_ar) })}</b></summary>
      <p class="hint">${t('tpl.hint')}</p>
      ${tpl.fields.map((f) => html`<div role="group" aria-label="${pick(f.label, f.label_ar)}" style="margin-top:.6rem">
        <div class="small" style="font-weight:600">${pick(f.label, f.label_ar)} <span class="muted">→ ${t(`tpl.to.${f.target}`)}</span></div>
        <div class="tpl-pick">${opts(f).map((o) => html`<button type="button" class="btn small" data-tpl="${f.target}" data-kind="${f.kind}">${o}</button>`)}</div></div>`)}
      <p class="small chip-where" role="status"></p>
    </details>` : '',
    vitals: html`<fieldset><legend>${t('vit.h')}</legend><div class="vitals-grid">
      <div class="field"><label for="vt-sys">${t('vit.sys')}</label><input id="vt-sys" name="vt_bp_systolic" type="number" inputmode="numeric" min="50" max="300" value="${vt.bp_systolic ?? ''}"></div>
      <div class="field"><label for="vt-dia">${t('vit.dia')}</label><input id="vt-dia" name="vt_bp_diastolic" type="number" inputmode="numeric" min="20" max="200" value="${vt.bp_diastolic ?? ''}"></div>
      <div class="field"><label for="vt-pulse">${t('vit.pulse')}</label><input id="vt-pulse" name="vt_pulse" type="number" inputmode="numeric" min="20" max="250" value="${vt.pulse ?? ''}"></div>
      <div class="field"><label for="vt-temp">${t('vit.temp')} (°C)</label><input id="vt-temp" name="vt_temp_c" type="number" inputmode="decimal" step="0.1" min="30" max="45" value="${vt.temp_c ?? ''}"></div>
      <div class="field"><label for="vt-w">${t('vit.weight')} (kg)</label><input id="vt-w" name="vt_weight_kg" type="number" inputmode="decimal" step="0.1" min="1" max="400" value="${vt.weight_kg ?? ''}"></div>
      <div class="field"><label for="vt-h">${t('vit.height')} (cm)</label><input id="vt-h" name="vt_height_cm" type="number" inputmode="numeric" min="30" max="250" value="${vt.height_cm ?? ''}"></div>
    </div></fieldset>`,
    orders: html`<fieldset><legend>${t('ord.h')}</legend>
      <p class="hint">${t('ord.hint')}</p>
      <div id="ord-cat" class="ord-cat"></div>
      <div id="ord-rows"></div>
      <button type="button" class="btn small" id="ord-add" style="margin-top:.6rem">${icon.plus}${t('ord.add.typed')}</button>
    </fieldset>`,
    referral: html`<fieldset><legend>${t('ref.h')}</legend><div class="grid2">
      <div class="field"><label for="ref-s">${t('ref.to')}</label><select id="ref-s" name="ref_specialty">${specOptions(ref ? ref.to_specialty_id : null)}</select></div>
      <div class="field"><label for="ref-r">${t('ref.reason')}</label><input id="ref-r" name="ref_reason" type="text" maxlength="1000" value="${ref ? ref.reason : ''}"></div>
    </div></fieldset>`,
    fee: html`<fieldset><legend>${t('fee.h')}</legend>
      <div class="chips" role="radiogroup" aria-label="${t('fee.kind')}">
        <label><input type="radio" name="charge_kind" value="" checked> ${t('fee.auto')}</label>
        <label><input type="radio" name="charge_kind" value="first"> ${t('fee.first')}${ME().clinic.fee_first ? ` (${money(ME().clinic.fee_first)})` : ''}</label>
        <label><input type="radio" name="charge_kind" value="follow_up"> ${t('fee.follow_up')}${ME().clinic.fee_follow_up ? ` (${money(ME().clinic.fee_follow_up)})` : ''}</label>
      </div><p class="hint">${t('fee.hint')}</p></fieldset>`,
    orders0: (v && v.orders) || [],
  };
}
export function wireConsultExtras(form, orders0, favOrders = []) {
  const rows = $('#ord-rows', form);
  const renumber = () => $$('.order-row', rows).forEach((row, i) => {
    row.setAttribute('aria-label', t('ord.line', { n: i + 1 }));
    row.querySelector('.ord-del').setAttribute('aria-label', t('ord.remove', { n: i + 1 }));
  });
  const addRow = (o = {}) => {
    const div = document.createElement('div');
    div.className = 'order-row';
    div.setAttribute('role', 'group');
    div.dataset.orderId = o.order_id || '';
    div.innerHTML = html`
      <label class="field"><span class="ord-type-l">${t('ord.type')}</span><select name="type_code">${ME().lists.order_types.map((x) => html`<option value="${x.code}" ${o.type_code === x.code ? raw('selected') : ''}>${pick(x.label, x.label_ar)}</option>`)}</select></label>
      <label class="field">${t('ord.name')}<input name="name" type="text" value="${o.name || ''}" maxlength="160"></label>
      <label class="field ord-site">${t('ord.site')}<input name="body_site" type="text" value="${o.body_site || ''}" maxlength="80"></label>
      <label class="check"><input type="checkbox" name="urgent" ${o.urgent ? raw('checked') : ''}> ${t('ord.urgent')}</label>
      <button type="button" class="btn small ghost ord-del">${icon.trash}</button>
      <label class="field ord-when" style="grid-column:1/-1" hidden>${t('ord.performed')}<input name="performed_on" type="date" max="${ymd()}" value="${o.performed_on || ''}"></label>
      <label class="field" style="grid-column:1/-1">${t('ord.instr')}<input name="instructions" type="text" value="${o.instructions || ''}" maxlength="300"></label>`.s;
    const sync = () => {
      const code = div.querySelector('[name=type_code]').value;
      div.className = `order-row t-${typeKey(code)}`;
      div.querySelector('.ord-when').hidden = code !== 'operation';
      div.querySelector('.ord-site input').required = !!typeOf(code).needs_site;
    };
    div.querySelector('[name=type_code]').onchange = sync;
    sync();
    div.querySelector('.ord-del').onclick = () => { div.remove(); renumber(); $('#ord-add', form).focus(); };
    rows.append(div);
    renumber();
    return div;
  };
  orders0.forEach((o) => addRow(o));
  $('#ord-add', form).onclick = () => addRow().querySelector('[name=name]').focus();
  // Round three §5: the catalogue. Common in my specialty, then general, then a search over everything.
  const fromCat = (c) => {
    const row = addRow({ type_code: c.type_code, name: pick(c.name, c.name_ar), body_site: c.default_site || '' });
    const site = row.querySelector('[name=body_site]');
    (site.required && !site.value ? site : row.querySelector('[name=urgent]')).focus();
    toast(t('ord.cat.added', { name: pick(c.name, c.name_ar) }));
  };
  const catBtn = (c, i, g) => html`<button type="button" class="btn small t-${typeKey(c.type_code)}" data-cat="${g}:${i}">${typeIcon(c.type_code)}${pick(c.name, c.name_ar)}</button>`;
  api('GET', '/api/ref/orders/suggested').then((cat) => {
    const box = $('#ord-cat', form);
    if (!box) return;
    const groups = [];
    if (cat.mine.length) groups.push(['mine', t('ord.cat.mine', { spec: pick(cat.specialty.label, cat.specialty.label_ar) }), cat.mine]);
    if (cat.general.length) groups.push(['general', t('ord.cat.general'), cat.general]);
    box.innerHTML = html`${groups.map(([g, h, list]) => html`<div role="group" aria-labelledby="oc-${g}" class="ord-cat-g">
        <p id="oc-${g}" class="small ord-cat-h">${h}</p><div class="tpl-pick">${list.map((c, i) => catBtn(c, i, g))}</div></div>`)}
      <div class="field ord-cat-q"><label for="oc-q">${t('ord.cat.search')}</label><input id="oc-q" type="search" maxlength="60"></div>
      <p class="hint">${t('ord.cat.hint')}</p>`;
    const lists = { mine: cat.mine, general: cat.general };
    $$('[data-cat]', box).forEach((b) => { b.onclick = () => { const [g, i] = b.dataset.cat.split(':'); fromCat(lists[g][Number(i)]); }; });
    const q = $('#oc-q', box);
    picker(q, {
      search: (text) => api('GET', `/api/ref/orders?q=${encodeURIComponent(text)}`),
      label: (c) => html`${typeIcon(c.type_code)}${pick(c.name, c.name_ar)}${c.default_site ? html` <span class="muted">· ${c.default_site}</span>` : ''}`,
      onPick: (c) => { if (c.free_text) { const row = addRow({ name: c.free_text }); row.querySelector('[name=type_code]').focus(); } else fromCat(c); q.value = ''; },
    });
  }).catch(() => { /* typing an order still works */ });
  // A frequent order: one tap adds the line, as the doctor usually writes it.
  $$('[data-ordfav]', form).forEach((b) => {
    b.onclick = () => {
      const o = favOrders[Number(b.dataset.ordfav)]; if (!o) return;
      const row = addRow({ type_code: o.type_code, name: o.name, body_site: o.body_site || '' });
      b.setAttribute('aria-pressed', 'true'); landed(b, row, t('ord.h'));
    };
  });
  // Template: a click writes the option into its field (pick = replace a matching line, multi = add).
  $$('[data-tpl]', form).forEach((b) => {
    b.onclick = () => {
      const el = form.querySelector(`[name=${b.dataset.tpl}]`);
      if (!el) return;
      const val = b.textContent.trim();
      const cur = el.value.trim();
      if (el.tagName === 'INPUT') el.value = b.dataset.kind === 'multi' && cur ? `${cur}; ${val}` : val;
      else el.value = cur ? `${cur}${cur.endsWith('.') ? '' : ';'} ${val}` : val;
      b.setAttribute('aria-pressed', 'true');
      landed(b, el, fieldName(el));
    };
  });
  const scp = $('#sc-panel', form);
  if (scp) scp.addEventListener('toggle', () => { try { localStorage.setItem(scKey(), scp.open ? '1' : '0'); } catch { /* private window */ } });
}
export function readConsultExtras(form) {
  const f = formData(form);
  const orders = $$('.order-row', form).map((row) => ({
    order_id: Number(row.dataset.orderId) || undefined,
    type_code: row.querySelector('[name=type_code]').value, name: row.querySelector('[name=name]').value,
    body_site: row.querySelector('[name=body_site]').value, urgent: row.querySelector('[name=urgent]').checked,
    performed_on: row.querySelector('[name=performed_on]').value, instructions: row.querySelector('[name=instructions]').value,
  })).filter((o) => o.name.trim() || o.order_id);
  const vitals = {};
  for (const k of ['bp_systolic', 'bp_diastolic', 'pulse', 'temp_c', 'weight_kg', 'height_cm']) vitals[k] = f[`vt_${k}`];
  return {
    orders, vitals,
    referral: f.ref_specialty ? { to_specialty_id: Number(f.ref_specialty), reason: f.ref_reason } : null,
    charge_kind: f.charge_kind || undefined,
  };
}

// US-3.5 / US-3.6: a flagged medicine needs the doctor's reason. Resolves to the reasons, or null.
export function drugWarningDialog(warnings, rx) {
  return new Promise((resolve) => {
    let out = null;
    const byLine = {};
    for (const w of warnings) (byLine[w.index] = byLine[w.index] || []).push(w);
    const dlg = openDialog({
      title: t('dw.h'), wide: true,
      body: html`<form id="dwf" class="stack" novalidate>
        ${msg('warn', t('dw.lead'))}
        ${Object.entries(byLine).map(([i, ws]) => html`<fieldset><legend>${rx[i].drug}</legend>
          <ul>${ws.map((w) => html`<li><b>${w.kind === 'allergy' ? (w.severity === 'severe' ? t('dw.allergy.severe') : t('dw.allergy')) : t('dw.duplicate')}</b>: ${pick(w.detail, w.detail_ar || w.detail)}${w.register ? html`<div class="small muted">${t('dw.register', { name: w.register.trade_name, ingr: w.register.ingredients || '—', cls: w.register.drug_class || '—' })}</div>` : ''}</li>`)}</ul>
          <div class="field"><label for="dw-${i}">${t('dw.reason')}</label><input id="dw-${i}" name="r${i}" type="text" maxlength="300" required></div>
        </fieldset>`)}
        <p class="hint">${t('dw.notdb')}</p>
        <div id="dwf-err"></div></form>`,
      foot: html`<button type="button" class="btn" data-close>${t('dw.back')}</button><button type="submit" form="dwf" class="btn danger">${t('dw.continue')}</button>`,
      onClose: () => resolve(out),
    });
    $('#dwf', dlg).onsubmit = (ev) => {
      ev.preventDefault();
      const f = formData(ev.target);
      const missing = Object.keys(byLine).filter((i) => !(f[`r${i}`] || '').trim());
      if (missing.length) { missing.forEach((i) => $(`#dw-${i}`, dlg).setAttribute('aria-invalid', 'true')); return showError($('#dwf-err', dlg), new Error(t('dw.need'))); }
      out = Object.fromEntries(Object.keys(byLine).map((i) => [i, f[`r${i}`].trim()]));
      dlg.close();
    };
  });
}

// ================================================================ dashboard (US-8.6, brief §12.1)
// Three bands: four stat tiles; today as a timeline strip; "Needs attention" and "This week".
// Every number here is one the role may see: the front desk's are all counts, never clinical content.
export async function viewDashboard() {
  C.setTitle(t('nav.home'));
  const [d, appts] = await Promise.all([api('GET', '/api/clinic/dashboard'), api('GET', `/api/clinic/appointments?date=${ymd()}`)]);
  const doctor = C.isDoctor();
  const tiles = doctor ? [
    tile(d.appointments.booked, t('dash.t.appts'), '#/today', 'visit', icon.calendar, t('dash.c.mine', { n: d.my_today.left })),
    tile(d.seen_week, t('dash.t.seenweek'), '#/consultations', 'rx', icon.users, t('dash.c.today', { n: d.appointments.seen })),
    tile(d.results_waiting, t('dash.t.results'), '#/results', 'lab', icon.flask, d.urgent_waiting ? t('dash.c.urgent', { n: d.urgent_waiting }) : t('ctx.results')),
    C.isAdmin() ? tile(money(d.fees.taken_today), t('dash.taken'), '#/reports', 'money', icon.receipt, t('ctx.unpaid', { amount: money(d.fees.unpaid_amount) }))
      : tile(d.my_followups, t('nav.myfollowups'), '#/followups', 'lab', icon.phone, t('ctx.overdue', { n: d.my_followups_overdue })),
  ] : [
    tile(d.appointments.booked, t('dash.t.appts'), '#/today', 'visit', icon.calendar, t('dash.c.expected', { n: d.appointments.expected })),
    tile(d.walkins_waiting, t('dash.t.walkins'), '#/today', 'img', icon.walk, t('dash.c.walkins', { n: d.walkins_today })),
    tile(d.doctors.in, t('dash.t.doctors'), '#/today', 'heart', icon.stethoscope, t('dash.c.doctors', { n: d.doctors.total })),
    tile(d.follow_ups.overdue + d.follow_ups.due, t('dash.calls'), '#/followups', 'lab', icon.phone, t('ctx.overdue', { n: d.follow_ups.overdue })),
  ];
  const attention = [
    doctor ? [d.results_waiting, t('dash.a.results'), '#/results', 'lab', icon.flask] : [d.desk_orders_waiting, t('dash.desk'), '#/results', 'lab', icon.flask],
    [doctor ? d.my_followups_overdue : d.follow_ups.overdue, t(doctor ? 'dash.a.myoverdue' : 'dash.a.overdue'), '#/followups', 'alert', icon.phone],
    [d.access_requests_pending, t('dash.requests'), '#/access', 'visit', icon.key],
    !doctor || C.isAdmin() ? [d.fees.unpaid, t('dash.unpaid_n'), doctor ? '#/reports' : '#/fees', 'money', icon.receipt] : null,
    doctor && d.drafts ? [d.drafts, t('dash.drafts'), '#/patients', 'rx', icon.edit] : null,
  ].filter((r) => r && r[0] > 0);  // a row with nothing in it is not something that needs attention
  const max = Math.max(1, ...d.week.map((x) => x.n));
  C.main().innerHTML = html`<div class="page-head"><div><h1>${t('dash.h', { name: C.myName() })}</h1><p class="sub">${fmtLong(d.date)} · ${t('sub.home')}</p></div>
      <a class="btn primary" href="#/today">${icon.calendar}${t('nav.today')}</a></div>
    <h2 class="sr-only">${t('dash.numbers')}</h2>
    <div class="stat-grid four">${tiles}</div>
    <section class="card" aria-labelledby="strip-h"><div class="section-head"><h2 id="strip-h">${t('dash.strip')}</h2><a href="#/today">${t('dash.open.schedule')}</a></div>
      ${dayStrip(appts)}</section>
    <div class="dash-two">
      <section class="card" aria-labelledby="att-h"><h2 id="att-h">${t('dash.attention')}</h2>
        ${attention.length ? html`<ul class="plain att">${attention.map(([n, label, href, type, ic]) => html`<li class="list-row">${typeMark(type, ic)}
          <span class="main"><b>${label}</b></span><span class="num big-n">${n}</span><a class="btn small" href="${href}">${t('open')}<span class="sr-only"> — ${label}</span></a></li>`)}</ul>`
    : html`<p class="att-clear">${icon.check}${t('dash.att.none')}</p>`}</section>
      <section class="card" aria-labelledby="wk-h"><h2 id="wk-h">${t(doctor ? 'dash.week.mine' : 'dash.week')}</h2>
        ${d.seen_week ? html`<p class="small muted">${t('dash.week.sub', { n: d.seen_week })}</p>
        <div class="bars" role="img" aria-label="${d.week.map((x) => `${fmtDate(x.day, { weekday: 'long', year: undefined })}: ${x.n}`).join(', ')}">
          ${d.week.map((x) => html`<div class="bar ${x.day === d.date ? 'today' : ''}"><span class="bar-n">${x.n}</span><span class="bar-f" style="block-size:${Math.round((x.n / max) * 100)}%"></span>
            <span class="bar-l">${fmtDate(x.day, { weekday: 'short', day: undefined, month: undefined, year: undefined })}</span></div>`)}</div>`
    : html`<p class="muted empty-week">${t('dash.week.none')}</p>`}</section>
    </div>`.s;
  layoutStrips(C.main());
}

// Today as a strip, one row per doctor. Each appointment is a block placed by time, at least 72px wide,
// with the time and the patient's first name inside; the four statuses differ by fill AND icon, so the
// legend is not needed to read it. The strip spans only the hours in use (at least six).
const SLOT_IC = { booked: 'clock', checked_in: 'walk', completed: 'check', no_show: 'x' };
const toMin = (st) => Number(st.slice(11, 13)) * 60 + Number(st.slice(14, 16));
const toMinHM = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export function dayStrip(appts, date = ymd()) {
  const live = appts.filter((a) => a.status !== 'cancelled');
  if (!live.length) return html`<p class="muted" style="margin-top:.6rem">${t('dash.strip.none')}</p>`;
  let open = Math.min(...live.map((a) => Math.floor(toMin(a.starts_at) / 60) * 60)) - 60;
  let close = Math.max(...live.map((a) => Math.ceil((toMin(a.starts_at) + a.duration_min) / 60) * 60)) + 60;
  if (close - open < 360) { const add = 360 - (close - open); open -= Math.floor(add / 120) * 60; close = open + 360; }
  open = Math.max(0, open); close = Math.min(24 * 60, Math.max(close, open + 360));
  const now = new Date(); const nowM = now.getHours() * 60 + now.getMinutes();
  const showNow = date === ymd() && nowM >= open && nowM <= close;
  const pct = (m) => `${(((m - open) / (close - open)) * 100).toFixed(2)}%`;
  const docs = [...new Map(live.map((a) => [a.doctor_id, a])).values()];
  const hours = []; for (let h = open; h <= close; h += 60) hours.push(h);
  // Outside the working day (clinic profile), shaded so a booking there stands out.
  const cl = (C && C.me && C.me() && C.me().clinic) || {};
  const shade = [];
  if (cl.opens_at && toMinHM(cl.opens_at) > open) shade.push([open, Math.min(close, toMinHM(cl.opens_at))]);
  if (cl.closes_at && toMinHM(cl.closes_at) < close) shade.push([Math.max(open, toMinHM(cl.closes_at)), close]);
  const offHours = shade.filter(([a, b]) => b > a).map(([a, b]) => html`<li class="off" aria-hidden="true" style="inset-inline-start:${pct(a)};inline-size:${(((b - a) / (close - open)) * 100).toFixed(2)}%"></li>`);
  return html`<div class="strip" data-open="${open}" data-close="${close}">
    ${showNow ? html`<div class="strip-row strip-nowrow" aria-hidden="true"><span class="strip-doc"></span><div class="strip-track bare"><span class="now-l" style="inset-inline-start:${pct(nowM)}">${t('dash.now')} ${hhmm(nowM)}</span></div></div>` : ''}
    ${docs.map((dc) => html`<div class="strip-row"><span class="strip-doc" id="sd-${dc.doctor_id}">${pick(dc.doctor_name, dc.doctor_name_ar)}</span>
      <ul class="strip-track" aria-labelledby="sd-${dc.doctor_id}">
        ${offHours}
        ${live.filter((a) => a.doctor_id === dc.doctor_id).map((a) => {
    const first = (pick(a.patient_name, a.patient_name_ar) || '').split(' ')[0];
    const label = `${fmtTime(a.starts_at)} ${pick(a.patient_name, a.patient_name_ar)} — ${t(`appt.${a.status}`)}`;
    return html`<li><a class="slot s-${a.status}" href="#/patient/${a.patient_id}" data-start="${toMin(a.starts_at)}" data-dur="${a.duration_min}" aria-label="${label}" title="${label}">
      ${icon[SLOT_IC[a.status]]}<b class="num">${fmtTime(a.starts_at)}</b><span class="nm">${first}</span></a></li>`;
  })}
        ${showNow ? html`<li class="now" aria-hidden="true" style="inset-inline-start:${pct(nowM)}"></li>` : ''}
      </ul></div>`)}
    <div class="strip-row strip-axis" aria-hidden="true"><span class="strip-doc"></span><div class="strip-track bare">${hours.map((h) => html`<span class="tick" style="inset-inline-start:${pct(h)}">${hhmm(h)}</span>`)}</div></div>
    <p class="strip-key small">${['booked', 'checked_in', 'completed', 'no_show'].map((k) => html`<span class="slot-key s-${k}">${icon[SLOT_IC[k]]}${t(`appt.${k}`)}</span>`)}${shade.length ? html`<span class="slot-key off-key">${t('strip.closed')}</span>` : ''}</p>
  </div>`;
}

// Place the blocks in pixels once the strip is on screen: at least 72px wide, and in a second lane when
// two would overlap. Narrow blocks show the time; the name appears on hover and focus.
export function layoutStrips(root = document) {
  for (const strip of root.querySelectorAll('.strip[data-open]')) {
    const open = Number(strip.dataset.open), span = Number(strip.dataset.close) - open;
    for (const track of strip.querySelectorAll('ul.strip-track')) {
      const W = track.clientWidth; if (!W) continue;
      const ppm = W / span, LANE = 34;
      const slots = [...track.querySelectorAll('.slot')].sort((x, y) => x.dataset.start - y.dataset.start);
      // Wide enough for the name if that fits in two lanes; otherwise 72px, with the name on hover/focus.
      const pack = (minW) => {
        const lanes = [];
        const placed = slots.map((s) => {
          const w = Math.max(minW, Number(s.dataset.dur) * ppm - 2);
          const x = Math.max(0, Math.min((Number(s.dataset.start) - open) * ppm, W - w));  // kept inside the track
          let lane = lanes.findIndex((end) => end <= x);
          if (lane < 0) { lane = lanes.length; lanes.push(0); }
          lanes[lane] = x + w + 3;
          return { s, x, w, lane };
        });
        return { placed, lanes: Math.max(1, lanes.length) };
      };
      let res = pack(124);
      if (res.lanes > 2) res = pack(72);
      for (const { s, x, w, lane } of res.placed) {
        s.style.insetInlineStart = `${x}px`;
        s.style.inlineSize = `${w}px`;
        s.style.top = `${4 + lane * LANE}px`;
        s.classList.toggle('narrow', w < 118);
      }
      const lanes = { length: res.lanes };
      track.style.blockSize = `${8 + Math.max(1, lanes.length) * LANE}px`;
    }
    // Hour labels: every other one when an hour is narrower than a label.
    const axis = strip.querySelector('.strip-axis .strip-track');
    if (axis) {
      const ticks = [...axis.querySelectorAll('.tick')];
      const every = axis.clientWidth / Math.max(1, ticks.length - 1) < 64 ? 2 : 1;
      ticks.forEach((tk, i) => { tk.hidden = i % every !== 0 && i !== ticks.length - 1; });
      if (every === 2 && (ticks.length - 1) % 2 === 1 && ticks.length > 2) ticks[ticks.length - 2].hidden = true;
    }
  }
}
window.addEventListener('resize', () => layoutStrips());

function tile(n, label, href, type, ic, ctx) {
  return html`<a class="stat" href="${href}"><span class="top"><span class="l">${label}</span>${typeMark(type, ic)}</span><span class="n">${n}</span><span class="ctx">${ctx}</span></a>`;
}

// A stat tile: label with an icon at the inline end, a big number, one grey line of context.
function stat(n, label, href, ic, ctx, cls = '') {
  const body = html`<span class="top"><span class="l">${label}</span>${ic || ''}</span><span class="n">${n}</span>${ctx ? html`<span class="ctx">${ctx}</span>` : ''}`;
  return href ? html`<a class="stat ${cls}" href="${href}">${body}</a>` : html`<div class="stat ${cls}">${body}</div>`;
}

// ================================================================ results tray: doctor (unfiled) and front desk (US-7.5)
export async function viewResults(q = new URLSearchParams()) {
  if (!C.isDoctor()) return viewDesk();
  const all = q.get('all') === '1';
  C.setTitle(t('nav.myresults'));
  const list = await api('GET', `/api/clinic/orders${all ? '' : '?mine=1'}`);
  const waiting = list.filter((o) => !o.has_result).length;
  C.main().innerHTML = html`<div class="page-head"><div><h1>${t('nav.myresults')}</h1><p class="sub">${t('sub.results')}</p></div>
      ${mineToggle('#/results', all)}</div>
    <p class="muted">${t(all ? 'res.tray.lead.all' : 'res.tray.lead', { n: waiting })}</p>
    ${list.length ? list.map((o) => html`<div style="margin-top:.8rem"><p class="small"><a href="#/patient/${o.patient_id}">${nameHtml(o.patient_name, o.patient_name_ar)}</a> <span class="muted ltr">${o.mrn}</span> · ${fmtDate(o.ordered_on)}</p>${orderBlock(o, { own: true })}</div>`)
    : html`<div class="card empty">${t('desk.none')}</div>`}`.s;
  wireOrders(C.main(), list, () => C.route());
}
async function viewDesk() {
  C.setTitle(t('nav.paper'));
  const list = await api('GET', '/api/clinic/desk/orders');
  // Find the patient at the desk: search by name (Arabic or English) or record number, among the rows already
  // loaded; waiting-for-result first. Nothing new is fetched, so the desk still sees only what it saw before.
  const waiting = list.filter((o) => !o.has_result).length;
  C.main().innerHTML = html`<div class="page-head"><div><h1>${t('nav.paper')}</h1><p class="sub">${t('sub.desk')}</p></div></div>
    <p class="muted">${t('desk.lead')}</p>
    ${list.length ? html`<div class="rec-filters" style="margin-top:1rem">
      <div class="field" style="max-width:26rem;margin:0"><label for="dk-q">${t('desk.search')}</label><input id="dk-q" type="search" autocomplete="off" placeholder="${t('desk.search.ph')}"></div>
      <div class="chips rec-filter" role="group" aria-label="${t('desk.show')}">
        <button type="button" data-dk="waiting" aria-pressed="true">${icon.clock}${t('desk.waiting')} <span class="count">${waiting}</span></button>
        <button type="button" data-dk="all" aria-pressed="false">${icon.file}${t('desk.all')} <span class="count">${list.length}</span></button></div>
      <p class="small muted filter-now" id="dk-n" role="status"></p></div>
    <div class="table-wrap"><table class="data">
      <thead><tr><th scope="col">${t('date')}</th><th scope="col">${t('patient')}</th><th scope="col">${t('ord.h')}</th><th scope="col">${t('status')}</th><th scope="col"><span class="sr-only">${t('actions')}</span></th></tr></thead>
      <tbody>${list.map((o) => html`<tr data-wait="${o.has_result ? '' : '1'}" data-find="${[o.patient_name, o.patient_name_ar, o.mrn].filter(Boolean).join(' ').toLowerCase()}"><td>${fmtDate(o.ordered_on)}</td>
        <td>${nameHtml(o.patient_name, o.patient_name_ar)}<div class="small muted ltr">${o.mrn}</div></td>
        <td>${pick(typeOf(o.type_code).label, typeOf(o.type_code).label_ar)}: <b>${o.name}</b> ${o.urgent ? tag('overdue', t('ord.urgent'), icon.alert) : ''}</td>
        <td>${o.has_result ? tag('final', t('ord.resulted'), icon.check) : tag('due', t('ord.waiting'), icon.clock)}${o.images ? html` <span class="small muted">${t('desk.images', { n: o.images })}</span>` : ''}</td>
        <td>${attachButton(o.order_id, t('desk.attach'))}</td></tr>`)}</tbody></table></div>
    <div class="card empty" id="dk-empty" hidden>${t('desk.nomatch')}</div>` : html`<div class="card empty">${t('desk.none')}</div>`}`.s;
  wireAttach(C.main(), () => C.route());
  if (!list.length) return;
  let mode = 'waiting';
  // Arabic search forgives the usual spelling variants (hamza forms, taa marbuta, alif maqsura, diacritics).
  const fold = (x) => x.toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  const apply = () => {
    const q = fold($('#dk-q').value.trim());
    let n = 0;
    for (const tr of $$('tbody tr[data-find]', C.main())) {
      const show = (mode === 'all' || tr.dataset.wait) && (!q || fold(tr.dataset.find).includes(q));
      tr.hidden = !show; if (show) n++;
    }
    $('#dk-empty').hidden = n > 0;
    $('#dk-n').textContent = t('desk.shown', { n, total: list.length });
  };
  $$('[data-dk]', C.main()).forEach((b) => { b.onclick = () => { mode = b.dataset.dk; $$('[data-dk]', C.main()).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); apply(); }; });
  $('#dk-q').oninput = apply;
  apply();
}

// ================================================================ fees and receipts (US-8.1, US-8.2, US-8.3)
export async function viewFees(q) {
  C.setTitle(t('nav.fees'));
  const date = q.get('date') || '';
  const list = await api('GET', `/api/clinic/charges${date ? `?date=${date}` : ''}`);
  C.main().innerHTML = html`<div class="page-head"><div><h1>${t('nav.fees')}</h1><p class="sub">${t('sub.fees')}</p></div>
    <form class="row" id="fee-day"><label for="fee-d">${t('fee.day')}</label><input id="fee-d" type="date" value="${date}" max="${ymd()}" style="width:auto">
      <button class="btn" type="submit">${t('fee.show')}</button>${date ? html`<a class="btn" href="#/fees">${t('fee.unpaid')}</a>` : ''}</form></div>
    <p class="muted">${date ? t('fee.lead.day', { date: fmtLong(date) }) : t('fee.lead')}</p>
    ${list.length ? html`<div class="table-wrap" style="margin-top:1rem"><table class="data">
      <thead><tr><th scope="col">${t('date')}</th><th scope="col">${t('patient')}</th><th scope="col">${t('fee.kind')}</th><th scope="col">${t('fee.amount')}</th><th scope="col">${t('status')}</th><th scope="col"><span class="sr-only">${t('actions')}</span></th></tr></thead>
      <tbody>${list.map((c) => html`<tr><td>${fmtDate(c.visit_date)}</td>
        <td>${c.patient_id ? html`<a href="#/patient/${c.patient_id}">${nameHtml(c.patient_name, c.patient_name_ar)}</a>` : '—'}<div class="small muted ltr">${c.mrn || ''}</div></td>
        <td>${t(`fee.${c.kind}`)}</td><td class="num"><b>${money(c.amount)}</b></td>
        <td>${c.paid ? tag('final', t('fee.paid'), icon.check) : tag('due', t('fee.notpaid'), icon.clock)}${c.receipt_number ? html`<div class="small ltr">${c.receipt_number}</div>` : ''}</td>
        <td><div class="row" style="gap:.4rem">
          ${!c.paid ? html`<button type="button" class="btn small" data-fee-edit="${c.visit_id}">${icon.edit}${t('fee.change')}</button><button type="button" class="btn small primary" data-pay="${c.visit_id}">${t('fee.markpaid')}<span class="sr-only"> — ${c.patient_name}</span></button>` : ''}
          ${c.paid ? html`<button type="button" class="btn small" data-receipt="${c.visit_id}">${icon.print}${c.receipt_number ? t('rc.print') : t('rc.issue')}<span class="sr-only"> — ${c.patient_name}</span></button>` : ''}
        </div></td></tr>`)}</tbody></table></div>` : html`<div class="card empty" style="margin-top:1rem">${t('fee.none')}</div>`}`.s;
  $('#fee-day').onsubmit = (ev) => { ev.preventDefault(); location.hash = `#/fees?date=${$('#fee-d').value}`; };
  $$('[data-pay]').forEach((b) => { b.onclick = async () => { try { await api('PUT', `/api/visits/${b.dataset.pay}/charge`, { paid: true }); toast(t('fee.done')); C.route(); } catch (e) { toast(e.message); } }; });
  $$('[data-receipt]').forEach((b) => { b.onclick = async () => {
    try { const r = await api('POST', `/api/visits/${b.dataset.receipt}/receipt`); window.open(`/clinic/receipt.html?id=${r.receipt_id}&app=clinic&lang=${lang}`, '_blank'); C.route(); } catch (e) { toast(e.message); }
  }; });
  $$('[data-fee-edit]').forEach((b) => { b.onclick = () => feeDialog(list.find((c) => c.visit_id === Number(b.dataset.feeEdit))); });
}
function feeDialog(c) {
  const dlg = openDialog({
    title: t('fee.change'),
    body: html`<form id="ff" class="stack" novalidate>
      <fieldset><legend>${t('fee.kind')}</legend><div class="chips">
        <label><input type="radio" name="kind" value="first" ${c.kind === 'first' ? raw('checked') : ''}> ${t('fee.first')}</label>
        <label><input type="radio" name="kind" value="follow_up" ${c.kind === 'follow_up' ? raw('checked') : ''}> ${t('fee.follow_up')}</label></div></fieldset>
      <div class="field"><label for="ff-a">${t('fee.amount')} (${t('egp')})</label><input id="ff-a" name="amount" type="number" inputmode="decimal" min="0" step="0.5" value="${c.amount}"></div>
      <p class="hint">${t('fee.change.hint')}</p><div id="ff-err"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="ff" class="btn primary">${t('save')}</button>`,
  });
  $('#ff', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = formData(ev.target);
    try { await api('PUT', `/api/visits/${c.visit_id}/charge`, { kind: f.kind, amount: f.amount }); dlg.close(); toast(t('saved')); C.route(); } catch (e) { showError($('#ff-err', dlg), e); }
  };
}

// ================================================================ reports (US-8.4, US-8.7, US-8.8)
export async function viewReports(q) {
  C.setTitle(t('nav.reports'));
  if (!C.isAdmin()) { C.main().innerHTML = msg('error', t('rep.adminonly')).s; return; }
  const tab = q.get('tab') || 'takings';
  const tabs = ['takings', 'seen', 'missed'];
  const head = html`<div class="page-head"><div><h1>${t('nav.reports.takings')}</h1><p class="sub">${t('sub.reports')}</p></div></div>
    <nav class="row" aria-label="${t('nav.reports')}" style="margin-bottom:1rem">${tabs.map((x) => html`<a class="btn ${x === tab ? 'primary' : ''}" href="#/reports?tab=${x}" ${x === tab ? raw('aria-current="page"') : ''}>${t(`rep.${x}`)}</a>`)}</nav>`;
  if (tab === 'takings') {
    const r = await api('GET', '/api/clinic/reports/takings');
    C.main().innerHTML = html`${head}<p class="muted">${t('rep.range', { from: fmtDate(r.from), to: fmtDate(r.to) })}</p>
      <div class="stat-grid">${stat(money(r.total), t('rep.total.l'), '', icon.money, t('rep.total', { n: r.visits }))}
        ${stat(money(r.unpaid.amount), t('rep.unpaid.l'), '', icon.clock, t('rep.unpaid', { n: r.unpaid.n }))}</div>
      ${r.days.length ? html`<div class="table-wrap" tabindex="0" role="region" aria-label="${t('rep.takings')}"><table class="data"><caption class="sr-only">${t('rep.takings')}</caption>
        <thead><tr><th scope="col">${t('date')}</th><th scope="col">${t('rep.visits')}</th><th scope="col">${t('fee.first')}</th><th scope="col">${t('fee.follow_up')}</th><th scope="col">${t('rep.sum')}</th></tr></thead>
        <tbody>${r.days.map((d) => html`<tr><td>${fmtDate(d.day)}</td><td class="num">${d.n}</td><td class="num">${money(d.first)}</td><td class="num">${money(d.follow_up)}</td><td class="num"><b>${money(d.total)}</b></td></tr>`)}</tbody></table></div>`
    : html`<div class="card empty">${t('rep.none')}</div>`}`.s;
  } else if (tab === 'seen') {
    const r = await api('GET', '/api/clinic/reports/seen');
    C.main().innerHTML = html`${head}<p class="muted">${t('rep.range', { from: fmtDate(r.from), to: fmtDate(r.to) })}</p>
      <div class="stat-grid">${stat(r.patients, t('rep.patients'), '', icon.users, t('ctx.period'))}
        ${stat(r.visits.length, t('rep.consults'), '', icon.stethoscope, t('ctx.period'))}
        ${Object.entries(r.by_doctor).map(([d, n]) => stat(n, d, '', icon.stethoscope, t('rep.consults')))}</div>
      ${r.visits.length ? html`<div class="table-wrap" tabindex="0" role="region" aria-label="${t('rep.seen')}"><table class="data"><caption class="sr-only">${t('rep.seen')}</caption>
        <thead><tr><th scope="col">${t('date')}</th><th scope="col">${t('patient')}</th><th scope="col">${t('doctor')}</th><th scope="col">${t('c.diagnosis')}</th></tr></thead>
        <tbody>${r.visits.map((v) => html`<tr><td>${fmtDate(v.visit_date)}</td><td><a href="#/patient/${v.patient_id}">${nameHtml(v.patient_name, v.patient_name_ar)}</a></td><td>${v.doctor_name}</td><td>${v.diagnosis || ''}</td></tr>`)}</tbody></table></div>`
    : html`<div class="card empty">${t('rep.none')}</div>`}`.s;
  } else {
    const r = await api('GET', '/api/clinic/reports/missed');
    C.main().innerHTML = html`${head}<p class="muted">${t('rep.missed.lead')}</p>
      <h2 class="section-title">${t('rep.missed.fu')} (${r.follow_ups.length})</h2>
      ${r.follow_ups.length ? html`<div class="table-wrap"><table class="data"><thead><tr><th scope="col">${t('fu.due')}</th><th scope="col">${t('patient')}</th><th scope="col">${t('phone')}</th><th scope="col">${t('status')}</th><th scope="col">${t('reason')}</th></tr></thead>
        <tbody>${r.follow_ups.map((f) => html`<tr><td>${fmtDate(f.due_date)}</td><td><a href="#/patient/${f.patient_id}">${nameHtml(f.patient_name, f.patient_name_ar)}</a></td><td class="ltr">${f.phone}</td>
          <td>${f.status === 'declined' ? tag('declined', t('fu.declined')) : tag('overdue', t('fu.overdue'), icon.alert)}</td><td>${f.reason || ''}${f.outcome_note ? html`<div class="small muted">${f.outcome_note}</div>` : ''}</td></tr>`)}</tbody></table></div>` : html`<div class="card empty">${t('rep.none')}</div>`}
      <h2 class="section-title">${t('rep.missed.ns')} (${r.no_shows.length})</h2>
      ${r.no_shows.length ? html`<div class="table-wrap"><table class="data"><thead><tr><th scope="col">${t('date')}</th><th scope="col">${t('patient')}</th><th scope="col">${t('phone')}</th><th scope="col">${t('doctor')}</th></tr></thead>
        <tbody>${r.no_shows.map((a) => html`<tr><td>${fmtStamp(a.starts_at)}</td><td><a href="#/patient/${a.patient_id}">${nameHtml(a.patient_name, a.patient_name_ar)}</a></td><td class="ltr">${a.phone}</td><td>${a.doctor_name}</td></tr>`)}</tbody></table></div>` : html`<div class="card empty">${t('rep.none')}</div>`}`.s;
  }
}

// ================================================================ appointment history (US-1.4)
export async function historyDialog(a) {
  const list = await api('GET', `/api/clinic/appointments/${a.appointment_id}/changes`).catch(() => []);
  openDialog({
    title: t('hist.h'),
    body: html`<p>${nameHtml(a.patient_name, a.patient_name_ar)}</p>${list.length ? html`<ul class="plain">${list.map((c) => html`<li>
      <b>${fmtStamp(c.from_starts_at)}</b> → <b>${fmtStamp(c.to_starts_at)}</b>${c.from_doctor !== c.to_doctor ? html` <span class="muted">(${c.from_doctor} → ${c.to_doctor})</span>` : ''}
      <div class="small muted">${t('hist.by', { who: c.changed_by_name || '—', when: fmtStamp(c.changed_local) })}${c.reason ? ` · ${c.reason}` : ''}</div></li>`)}</ul>` : html`<p class="muted">${t('hist.none')}</p>`}`,
    foot: html`<button type="button" class="btn primary" data-close>${t('close')}</button>`,
  });
}

// "Mine" or "the whole clinic", for a doctor's lists.
export const mineToggle = (base, all) => html`<div class="row seg" role="group" aria-label="${t('mine.whose')}">
  <a class="btn small ${all ? '' : 'primary'}" href="${base}" ${all ? '' : raw('aria-current="true"')}>${t('mine.mine')}</a>
  <a class="btn small ${all ? 'primary' : ''}" href="${base}?all=1" ${all ? raw('aria-current="true"') : ''}>${t('mine.all')}</a></div>`;

// ================================================================ consultations: a doctor's own (round four §3)
export async function viewConsultations(q) {
  const all = q.get('all') === '1';
  C.setTitle(t('nav.consults'));
  const list = await api('GET', `/api/clinic/visits${all ? '?all=1' : ''}`);
  const drafts = list.filter((v) => v.status === 'draft');
  const done = list.filter((v) => v.status !== 'draft');
  const row = (v) => html`<li class="list-row">${typeMark('visit', v.status === 'draft' ? icon.edit : icon.check)}
    <span class="main"><a href="#/${v.status === 'draft' ? `visit/${v.visit_id}` : `patient/${v.patient_id}`}"><b>${nameHtml(v.patient_name, v.patient_name_ar)}</b></a>
      <span class="small muted"> · ${fmtDate(v.visit_date)}${all ? ` · ${pick(v.doctor_name, v.doctor_name_ar)}` : ''}</span>
      <div class="small">${v.diagnosis || v.complaint || html`<span class="muted">${t('cons.nodx')}</span>`}</div></span>
    ${v.status === 'draft' ? html`<a class="btn small primary" href="#/visit/${v.visit_id}">${t('cons.continue')}<span class="sr-only"> — ${v.patient_name}</span></a>` : tag('final', t('final'), icon.check)}</li>`;
  C.main().innerHTML = html`<div class="page-head"><div><h1>${t('nav.consults')}</h1><p class="sub">${t('sub.consults')}</p></div>${mineToggle('#/consultations', all)}</div>
    <section class="card" aria-labelledby="dr-h"><h2 id="dr-h">${t('cons.drafts')} (${drafts.length})</h2>
      ${drafts.length ? html`<ul class="plain att">${drafts.map(row)}</ul>` : html`<p class="muted" style="margin-top:.5rem">${t('cons.nodrafts')}</p>`}</section>
    <section class="card" aria-labelledby="fin-h" style="margin-top:var(--sp-5)"><h2 id="fin-h">${t('cons.recent')}</h2>
      ${done.length ? html`<ul class="plain att">${done.map(row)}</ul>` : html`<div class="empty">${t('cons.none')}</div>`}</section>`.s;
}

// ================================================================ clinic administration (round four §2)
// Shown only to an account with the clinic-administrator flag. The database checks the flag again
// on every write (maak_is_clinic_admin), so hiding the screens is convenience, not the protection.
const adminGuard = () => { if (C.isAdmin()) return true; C.main().innerHTML = msg('error', t('rep.adminonly')).s; return false; };
const adminHead = (title, sub) => html`<div class="page-head"><div><p class="eyebrow">${t('nav.admin')}</p><h1>${title}</h1><p class="sub">${sub}</p></div></div>`;

// A doctor's Arabic name lives on the doctor row; front-desk accounts have one name only.
const staffName = (u) => { const d = u.role === 'doctor' ? ((ME().clinic && ME().clinic.doctors) || []).find((x) => x.name === u.display_name) : null; return nameHtml(u.display_name, d && d.name_ar); };

export async function viewStaff() {
  C.setTitle(t('nav.staff'));
  if (!adminGuard()) return;
  const s = await api('GET', '/api/clinic/settings');
  const resets = await api('GET', '/api/clinic/resets').catch(() => []);
  C.main().innerHTML = html`${adminHead(t('nav.staff'), t('sub.staff'))}
    <section class="card" aria-labelledby="st-h">
      <div class="row"><h2 id="st-h" style="flex:1">${pick(s.clinic.name, s.clinic.name_ar)}</h2><button class="btn primary small" type="button" id="st-add">${icon.plus}${t('staff.add')}</button></div>
      <div class="table-wrap"><table class="data"><thead><tr><th scope="col">${t('name.full')}</th><th scope="col">${t('email')}</th><th scope="col">${t('ad.role')}</th><th scope="col">${t('status')}</th><th scope="col"><span class="sr-only">${t('actions')}</span></th></tr></thead>
      <tbody>${s.staff.map((u) => html`<tr class="${u.deactivated_at ? 'dim' : ''}"><td>${staffName(u)}${u.is_clinic_admin ? html` ${tag('active', t('staff.admin'))}` : ''}${u.specialty_id ? html`<div class="small muted">${specLabel(u.specialty_id)}</div>` : ''}</td>
        <td class="ltr">${u.email}</td><td>${t(`role.${u.role}`)}</td>
        <td>${u.deactivated_at ? tag('cancelled', t('staff.off')) : tag('final', t('staff.on'), icon.check)}</td>
        <td>${u.user_id !== ME().user.user_id ? html`<div class="row" style="gap:.4rem">
          <button type="button" class="btn small ${u.deactivated_at ? '' : 'danger'}" data-staff-active="${u.user_id}" data-on="${u.deactivated_at ? '1' : ''}">${t(u.deactivated_at ? 'staff.reactivate' : 'staff.deactivate')}<span class="sr-only"> — ${staffName(u)}</span></button></div>`
    : html`<span class="small muted">${t('staff.you')}</span>`}</td></tr>`)}</tbody></table></div>
      <p class="hint" style="margin-top:.6rem">${t('staff.hint')}</p>
    </section>
    <section class="card" aria-labelledby="help-h" style="margin-top:1rem">
      <h2 id="help-h">${t('help.h')}</h2>
      <p class="small muted" style="margin:.3rem 0 .7rem">${t('help.clinic.lead')}</p>
      ${resets.length ? html`<ul class="plain">${resets.map((r) => html`<li class="row" style="gap:.6rem;padding:.4rem 0"><div style="flex:1"><b>${r.display_name}</b> <span class="small muted">· ${t(`role.${r.role}`)} · ${t('help.asked', { when: r.requested_local })}</span></div>
        <button type="button" class="btn small primary" data-help="${r.reset_id}">${t('help.authorise')}<span class="sr-only"> — ${r.display_name}</span></button></li>`)}</ul>`
    : html`<p class="muted">${t('help.none')}</p>`}
    </section>`.s;
  $$('[data-help]').forEach((b) => { b.onclick = () => {
    const r = resets.find((x) => x.reset_id === Number(b.dataset.help));
    authoriseResetDialog(r, `/api/clinic/resets/${r.reset_id}/approve`, () => C.route());
  }; });
  $('#st-add').onclick = staffDialog;
  $$('[data-staff-active]').forEach((b) => { b.onclick = async () => {
    const u = s.staff.find((x) => x.user_id === Number(b.dataset.staffActive));
    const on = !!b.dataset.on;
    if (!on && !(await confirmDialog({ title: t('staff.deactivate'), text: t('staff.deactivate.text', { name: u.display_name }), ok: t('staff.deactivate'), danger: true }))) return;
    try { await api('POST', `/api/clinic/staff/${u.user_id}/active`, { active: on }); toast(t(on ? 'staff.reactivated' : 'staff.deactivated', { name: u.display_name })); C.route(); } catch (e) { toast(e.message); }
  }; });
}

export async function viewFeesSetup() {
  C.setTitle(t('nav.feesetup'));
  if (!adminGuard()) return;
  const { clinic: c } = await api('GET', '/api/clinic/settings');
  C.main().innerHTML = html`${adminHead(t('nav.feesetup'), t('sub.feesetup'))}
    <form id="csf" class="card stack" novalidate style="max-width:40rem">
      <div class="grid2">
        <div class="field"><label for="cs-f1">${t('fee.first')} (${t('egp')})</label><input id="cs-f1" name="fee_first" type="number" inputmode="decimal" min="0" step="5" value="${c.fee_first ?? ''}"></div>
        <div class="field"><label for="cs-f2">${t('fee.follow_up')} (${t('egp')})</label><input id="cs-f2" name="fee_follow_up" type="number" inputmode="decimal" min="0" step="5" value="${c.fee_follow_up ?? ''}"></div>
      </div><p class="hint">${t('set.fees.hint')}</p>
      <div id="csf-err"></div><div><button class="btn primary" type="submit">${t('save')}</button></div></form>`.s;
  $('#csf').onsubmit = async (ev) => { ev.preventDefault(); try { await api('PUT', '/api/clinic/settings', formData(ev.target)); toast(t('saved')); await C.reloadMe(); } catch (e) { showError($('#csf-err'), e); } };
}

export async function viewClinicProfile() {
  C.setTitle(t('nav.clinicprofile'));
  if (!adminGuard()) return;
  const { clinic: c } = await api('GET', '/api/clinic/settings');
  C.main().innerHTML = html`${adminHead(t('nav.clinicprofile'), t('sub.clinicprofile'))}
    <form id="cpf" class="card stack" novalidate style="max-width:52rem">
      <div class="grid2">
        <div class="field"><label for="cp-n">${t('cp.name')}</label><input id="cp-n" name="name" type="text" required value="${c.name}"></div>
        <div class="field"><label for="cp-na">${t('cp.name_ar')}</label><input id="cp-na" name="name_ar" type="text" dir="rtl" lang="ar" value="${c.name_ar || ''}"></div>
        <div class="field"><label for="cp-area">${t('cp.area')}</label><input id="cp-area" name="area" type="text" value="${c.area || ''}"></div>
        <div class="field"><label for="cp-addr">${t('cp.address')}</label><input id="cp-addr" name="address" type="text" value="${c.address || ''}"></div>
        <div class="field"><label for="cp-ph">${t('phone')}</label><input id="cp-ph" name="phone" type="tel" dir="ltr" value="${c.phone || ''}"></div>
        <div class="field"><label for="cp-spec">${t('set.spec')}</label><select id="cp-spec" name="specialty_id">${specOptions(c.specialty_id)}</select></div>
      </div>
      <fieldset><legend>${t('cp.hours')}</legend><div class="grid2">
        <div class="field"><label for="cp-o">${t('cp.opens')}</label><input id="cp-o" name="opens_at" type="time" step="900" value="${c.opens_at || ''}"></div>
        <div class="field"><label for="cp-c">${t('cp.closes')}</label><input id="cp-c" name="closes_at" type="time" step="900" value="${c.closes_at || ''}"></div>
      </div><p class="hint">${t('cp.hours.hint')}</p></fieldset>
      <div id="cpf-err"></div><div><button class="btn primary" type="submit">${t('save')}</button></div></form>
    <section class="card stack" style="max-width:52rem;margin-top:1rem" aria-labelledby="loc-h">
      <h2 id="loc-h">${icon.pin}${t('loc.h')}</h2>
      <p class="hint">${t('loc.hint')}</p>
      <form id="loc-find" class="row loc-find" role="search"><label class="sr-only" for="loc-q">${t('loc.search')}</label>
        <input id="loc-q" type="search" placeholder="${t('loc.search.ph')}" autocomplete="off"><button class="btn" type="submit">${icon.search}${t('loc.search')}</button>
        <button class="btn" type="button" id="loc-me">${icon.pin}${t('loc.mine')}</button></form>
      <div id="loc-res" aria-live="polite"></div>
      <div id="loc-map" class="loc-map" role="application" aria-label="${t('loc.map')}"></div>
      <form id="loc-f" class="stack" novalidate>
        <div class="grid2">
          <div class="field"><label for="loc-lat">${t('loc.lat')}</label><input id="loc-lat" name="lat" type="number" step="0.000001" min="-90" max="90" dir="ltr" value="${c.lat ?? ''}"></div>
          <div class="field"><label for="loc-lng">${t('loc.lng')}</label><input id="loc-lng" name="lng" type="number" step="0.000001" min="-180" max="180" dir="ltr" value="${c.lng ?? ''}"></div>
        </div>
        <div id="loc-err"></div>
        <div class="row"><button class="btn primary" type="submit">${icon.check}${t('loc.save')}</button>
          <a class="btn ghost" id="loc-open" target="_blank" rel="noopener" href="#">${t('loc.open')}</a></div>
      </form>
    </section>`.s;
  $('#cpf').onsubmit = async (ev) => { ev.preventDefault(); try { await api('PUT', '/api/clinic/profile', formData(ev.target)); toast(t('saved')); await C.reloadMe(); C.rerender(); } catch (e) { showError($('#cpf-err'), e); } };
  locationPicker(c);
}

// The clinic's pin: drag it, click the map, search an address, or use this device's location. The map is
// OpenStreetMap through Leaflet, served from this app (free; no key). The two number fields are the same
// value for anyone who cannot use a map.
let leafletLoading;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletLoading) {
    leafletLoading = new Promise((resolve, reject) => {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/vendor/leaflet/leaflet.css'; document.head.append(css);
      const js = document.createElement('script'); js.src = '/vendor/leaflet/leaflet.js'; js.onload = () => resolve(window.L); js.onerror = reject; document.head.append(js);
    });
  }
  return leafletLoading;
}
function locationPicker(c) {
  const lat = $('#loc-lat'), lng = $('#loc-lng');
  const CAIRO = [30.0444, 31.2357];
  const openLink = () => { $('#loc-open').href = lat.value && lng.value ? `https://www.openstreetmap.org/?mlat=${lat.value}&mlon=${lng.value}#map=17/${lat.value}/${lng.value}` : 'https://www.openstreetmap.org/'; };
  openLink();
  let map, pin;
  const put = (la, ln, { pan = true } = {}) => {
    lat.value = Number(la).toFixed(6); lng.value = Number(ln).toFixed(6); openLink();
    if (!map) return;
    if (!pin) { pin = window.L.marker([la, ln], { draggable: true, keyboard: true, title: t('loc.pin') }).addTo(map); pin.on('dragend', () => { const p = pin.getLatLng(); put(p.lat, p.lng, { pan: false }); }); }
    else pin.setLatLng([la, ln]);
    if (pan) map.setView([la, ln], Math.max(map.getZoom(), 16));
  };
  loadLeaflet().then((L) => {
    if (!$('#loc-map')) return;
    L.Icon.Default.imagePath = '/vendor/leaflet/images/';
    const start = c.lat != null && c.lng != null ? [Number(c.lat), Number(c.lng)] : CAIRO;
    map = L.map('loc-map', { scrollWheelZoom: false }).setView(start, c.lat != null ? 16 : 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    if (c.lat != null && c.lng != null) put(c.lat, c.lng, { pan: false });
    map.on('click', (e) => put(e.latlng.lat, e.latlng.lng, { pan: false }));
  }).catch(() => { $('#loc-map').innerHTML = msg('warn', t('loc.nomap')).s; });
  const typed = () => { if (lat.value && lng.value) put(lat.value, lng.value); };
  lat.onchange = typed; lng.onchange = typed;
  $('#loc-me').onclick = () => {
    if (!navigator.geolocation) { toast(t('loc.nogeo')); return; }
    navigator.geolocation.getCurrentPosition((p) => put(p.coords.latitude, p.coords.longitude), () => toast(t('loc.nogeo')), { enableHighAccuracy: true, timeout: 10000 });
  };
  // Address search: OpenStreetMap's free geocoder, asked only when the administrator presses Search.
  $('#loc-find').onsubmit = async (ev) => {
    ev.preventDefault();
    const q = $('#loc-q').value.trim(); const out = $('#loc-res');
    if (q.length < 3) return;
    out.innerHTML = html`<p class="small muted">${t('loading')}</p>`.s;
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=eg&accept-language=${lang}&q=${encodeURIComponent(q)}`);
      const list = res.ok ? await res.json() : [];
      out.innerHTML = list.length ? html`<ul class="pick-list">${list.map((x, i) => html`<li><button type="button" class="btn small" data-loc="${i}">${t('choose')}</button> <span class="small">${x.display_name}</span></li>`)}</ul>`.s
        : html`<p class="small muted">${t('loc.none')}</p>`.s;
      $$('[data-loc]', out).forEach((b) => { b.onclick = () => { const x = list[Number(b.dataset.loc)]; put(Number(x.lat), Number(x.lon)); out.innerHTML = ''; toast(t('loc.moved')); }; });
    } catch { out.innerHTML = msg('warn', t('loc.searchfail')).s; }
  };
  $('#loc-f').onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      const body = { lat: lat.value === '' ? null : Number(lat.value), lng: lng.value === '' ? null : Number(lng.value) };
      await api('PUT', '/api/clinic/location', body); toast(t('loc.saved')); await C.reloadMe();
    } catch (e) { showError($('#loc-err'), e); }
  };
}

// A doctor's own details (from the account menu): specialty from the controlled list (US-9.2).
export async function viewMe() {
  C.setTitle(t('set.me'));
  const s = await api('GET', '/api/clinic/settings');
  const u = ME().user;
  const doc = u.doctor_id ? ((ME().clinic && ME().clinic.doctors) || []).find((d) => d.doctor_id === u.doctor_id) : null;
  const nameEn = doc ? doc.name : u.display_name, nameAr = doc ? doc.name_ar : null;
  const w = String(nameEn || '').replace(/^(dr\.?|د\.)\s*/i, '').split(/\s+/).filter(Boolean);
  const ini = ((w[0] || '?')[0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
  const syn = (s.me && s.me.syndicate_no) || (doc && doc.syndicate_no);
  // Only what the account really holds: a missing value leaves its row out.
  const rows = [
    [t('me.clinic'), s.clinic ? html`<bdi>${pick(s.clinic.name, s.clinic.name_ar)}</bdi>` : ''],
    [t('ad.role'), html`${t(`role.${u.role}`)}${C.isAdmin() ? html` ${tag('active', t('staff.admin'))}` : ''}`],
    [t('staff.syndicate'), syn ? html`<span class="ltr">${syn}</span>` : ''],
    [t('email'), u.email ? html`<span class="ltr">${u.email}</span>` : ''],
  ].filter((r) => r[1]);
  C.main().innerHTML = html`<div class="page-head"><div><h1>${t('set.me')}</h1><p class="sub">${t('sub.me')}</p></div></div>
    <section class="card stack me-card" style="max-width:40rem" aria-labelledby="me-name">
      <div class="me-head"><span class="initials" aria-hidden="true">${ini}</span>
        <div><h2 id="me-name">${nameHtml(nameEn, nameAr)}</h2>${doc && doc.specialty_id ? html`<p class="small muted">${specLabel(doc.specialty_id)}</p>` : ''}</div></div>
      <dl class="kv">${rows.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>
      <div class="row"><button class="btn" type="button" id="me-pw">${icon.key || ''}${t('pw.change')}</button>
        ${C.isDoctor() ? html`<a class="btn" href="#/prefs">${icon.settings}${t('nav.prefs')}</a>` : ''}</div>
    </section>
    ${C.isDoctor() ? html`<section class="card stack" style="max-width:40rem;margin-top:var(--sp-4)" aria-labelledby="me-spec-h">
      <form id="mef" class="stack"><div class="field"><label for="me-spec" id="me-spec-h">${t('set.myspec')}</label><select id="me-spec" name="specialty_id">${specOptions(s.me && s.me.specialty_id)}</select></div>
        <p class="hint">${t('set.myspec.hint')}</p>
        <div><button class="btn primary" type="submit">${t('save')}</button></div></form></section>` : ''}`.s;
  $('#me-pw').onclick = () => changePasswordDialog();
  // A new specialty shows everywhere at once: the side bar and account menu are drawn again from the
  // fresh account, and the template, order list and patients' clinic search read it from the server.
  if ($('#mef')) $('#mef').onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      const r = await api('PUT', '/api/clinic/me/specialty', formData(ev.target));
      await C.reloadMe(); C.rerender();
      toast(r && r.label ? t('set.myspec.done', { spec: pick(r.label, r.label_ar) }) : t('saved'));
    } catch (e) { toast(e.message); }
  };
}

// ================================================================ my preferences (doctors)
const linesOf = (v) => String(v || '').split('\n').map((x) => x.trim()).filter(Boolean);
export async function viewPrefs() {
  C.setTitle(t('nav.prefs'));
  if (!C.isDoctor()) { C.main().innerHTML = msg('error', t('consult.doctoronly')).s; return; }
  const { prefs: p, frequent: f, durations } = await api('GET', '/api/clinic/me/preferences');
  const medLine = (m) => [m.drug, m.dose, m.frequency, m.duration].filter(Boolean).join(' · ');
  const freqList = (rows, label, kind) => html`<div class="freq"><h3>${label}</h3>${rows.length ? html`<ol class="freq-list">${rows.map((r, i) => html`<li>
      <span class="freq-text">${kind === 'med' ? medLine(r) : kind === 'ord' ? `${r.name}${r.body_site ? ` — ${r.body_site}` : ''}` : r.text}</span>
      <span class="count" aria-label="${t('pref.times', { n: r.n })}">×${r.n}</span>
      ${kind === 'ord' ? '' : html`<button type="button" class="btn small" data-keep="${kind}" data-i="${i}">${icon.plus}${t('pref.keep')}<span class="sr-only"> ${kind === 'med' ? r.drug : r.text}</span></button>`}</li>`)}</ol>` : html`<p class="small muted">${t('pref.freq.none')}</p>`}</div>`;
  C.main().innerHTML = html`<div class="page-head"><div><h1>${t('nav.prefs')}</h1><p class="sub">${t('sub.prefs')}</p></div></div>
    <div class="prefs-grid">
    <form id="prf" class="card stack" novalidate>
      <h2>${icon.settings}${t('pref.mine')}</h2>
      <div class="grid2">
        <div class="field"><label for="pr-dur">${t('pref.duration')}</label><select id="pr-dur" name="default_duration">${durations.map((m) => html`<option value="${m}" ${p.default_duration === m ? raw('selected') : ''}>${m} ${t('min')}</option>`)}</select>
          <span class="hint">${t('pref.duration.hint')}</span></div>
        <div class="field"><label for="pr-fu">${t('pref.fu')}</label><select id="pr-fu" name="follow_up_days"><option value="">${t('pref.fu.none')}</option>
          ${[3, 5, 7, 10, 14, 21, 30, 60, 90, 180].map((d) => html`<option value="${d}" ${p.follow_up_days === d ? raw('selected') : ''}>${t('pref.days', { n: d })}</option>`)}</select>
          <span class="hint">${t('pref.fu.hint')}</span></div>
      </div>
      <div class="field"><label for="pr-c">${t('pref.complaints')}</label><textarea id="pr-c" name="complaints" rows="5" aria-describedby="pr-lines">${p.complaints.join('\n')}</textarea></div>
      <div class="field"><label for="pr-dx">${t('pref.diagnoses')}</label><textarea id="pr-dx" name="diagnoses" rows="5" aria-describedby="pr-lines">${p.diagnoses.join('\n')}</textarea></div>
      <div class="field"><label for="pr-a">${t('pref.advice')}</label><textarea id="pr-a" name="advice" rows="4" aria-describedby="pr-lines">${p.advice.join('\n')}</textarea></div>
      <p class="hint" id="pr-lines">${t('pref.lines')}</p>
      <fieldset><legend>${t('pref.meds')}</legend><p class="hint">${t('pref.meds.hint')}</p>
        <ul class="plain pref-meds" id="pr-meds">${p.medicines.map((m, i) => html`<li class="row"><span style="flex:1">${medLine(m)}</span><button type="button" class="btn small ghost" data-delmed="${i}">${icon.trash}<span class="sr-only">${t('pref.remove', { what: m.drug })}</span></button></li>`)}</ul>
        <div class="grid3 pref-med-add">
          <div class="field"><label for="pm-d">${t('rx.drug')}</label><input id="pm-d" type="text" maxlength="160"></div>
          <div class="field"><label for="pm-dose">${t('rx.dose')}</label><input id="pm-dose" type="text" maxlength="80"></div>
          <div class="field"><label for="pm-f">${t('rx.freq')}</label><input id="pm-f" type="text" maxlength="80"></div>
          <div class="field"><label for="pm-du">${t('rx.duration')}</label><input id="pm-du" type="text" maxlength="80"></div>
        </div>
        <div><button type="button" class="btn small" id="pm-add">${icon.plus}${t('pref.meds.add')}</button></div>
      </fieldset>
      <label class="check"><input type="checkbox" name="show_frequent" ${p.show_frequent ? raw('checked') : ''}> ${t('pref.showfreq')}</label>
      <div id="prf-err"></div>
      <div><button class="btn primary" type="submit">${icon.check}${t('save')}</button></div>
    </form>
    <section class="card stack" aria-labelledby="freq-h">
      <h2 id="freq-h">${icon.chart}${t('pref.freq.h')}</h2>
      <p class="hint">${t('pref.freq.hint', { n: f.visits })}</p>
      ${f.durations.length || f.follow_up_days ? html`<p class="small">${f.durations.length ? t('pref.freq.dur', { n: f.durations[0].minutes }) : ''}${f.follow_up_days ? ` ${t('pref.freq.fu', { n: f.follow_up_days })}` : ''}
        <button type="button" class="btn small" id="use-usual">${t('pref.use')}</button></p>` : ''}
      ${freqList(f.complaints, t('pref.complaints'), 'c')}
      ${freqList(f.diagnoses, t('pref.diagnoses'), 'dx')}
      ${freqList(f.medicines, t('pref.meds'), 'med')}
      ${freqList(f.orders, t('pref.orders'), 'ord')}
    </section>
    </div>`.s;
  let meds = p.medicines.slice();
  const drawMeds = () => {
    $('#pr-meds').innerHTML = html`${meds.map((m, i) => html`<li class="row"><span style="flex:1">${medLine(m)}</span><button type="button" class="btn small ghost" data-delmed="${i}">${icon.trash}<span class="sr-only">${t('pref.remove', { what: m.drug })}</span></button></li>`)}`.s;
    $$('[data-delmed]').forEach((b) => { b.onclick = () => { meds.splice(Number(b.dataset.delmed), 1); drawMeds(); $('#pm-d').focus(); }; });
  };
  drawMeds();
  $('#pm-add').onclick = () => {
    const drug = $('#pm-d').value.trim(); if (!drug) { $('#pm-d').focus(); return; }
    meds.push({ drug, dose: $('#pm-dose').value.trim(), frequency: $('#pm-f').value.trim(), duration: $('#pm-du').value.trim() });
    ['#pm-d', '#pm-dose', '#pm-f', '#pm-du'].forEach((x) => { $(x).value = ''; });
    drawMeds(); $('#pm-d').focus();
  };
  const addLine = (sel, text) => { const el = $(sel); const cur = linesOf(el.value); if (!cur.includes(text)) el.value = [...cur, text].join('\n'); };
  $$('[data-keep]').forEach((b) => {
    b.onclick = () => {
      const i = Number(b.dataset.i);
      if (b.dataset.keep === 'c') addLine('#pr-c', f.complaints[i].text);
      if (b.dataset.keep === 'dx') addLine('#pr-dx', f.diagnoses[i].text);
      if (b.dataset.keep === 'med') { const m = f.medicines[i]; if (!meds.some((x) => x.drug === m.drug && x.dose === m.dose)) meds.push({ drug: m.drug, dose: m.dose, route: m.route, frequency: m.frequency, duration: m.duration, instructions: m.instructions }); drawMeds(); }
      b.disabled = true; toast(t('pref.kept'));
    };
  });
  if ($('#use-usual')) $('#use-usual').onclick = () => {
    if (f.durations.length && durations.includes(f.durations[0].minutes)) $('#pr-dur').value = String(f.durations[0].minutes);
    if (f.follow_up_days && $(`#pr-fu option[value="${f.follow_up_days}"]`)) $('#pr-fu').value = String(f.follow_up_days);
    toast(t('pref.used'));
  };
  $('#prf').onsubmit = async (ev) => {
    ev.preventDefault();
    const x = formData(ev.target);
    try {
      await api('PUT', '/api/clinic/me/preferences', { default_duration: Number(x.default_duration), follow_up_days: x.follow_up_days ? Number(x.follow_up_days) : null,
        complaints: linesOf(x.complaints), diagnoses: linesOf(x.diagnoses), advice: linesOf(x.advice), medicines: meds, show_frequent: $('[name=show_frequent]').checked });
      toast(t('saved'));
    } catch (e) { showError($('#prf-err'), e); }
  };
}
function showLogin(login) {
  openDialog({
    title: t('login.created'),
    body: html`<div class="stack"><p>${login.name}</p><dl class="kv"><dt>${t('email')}</dt><dd class="ltr"><b>${login.email}</b></dd><dt>${t('password')}</dt><dd class="ltr"><b class="code-like">${login.password}</b></dd></dl>${msg('warn', t('login.created.once'))}</div>`,
    foot: html`<button type="button" class="btn primary" data-close autofocus>${t('done')}</button>`,
  });
}
function staffDialog() {
  const dlg = openDialog({
    title: t('staff.add'), wide: true,
    body: html`<form id="sf" class="stack" novalidate>
      <fieldset><legend>${t('ad.role')}</legend><div class="chips">
        <label><input type="radio" name="role" value="assistant" checked> ${t('role.assistant')}</label>
        <label><input type="radio" name="role" value="doctor"> ${t('role.doctor')}</label></div></fieldset>
      <div class="grid2">
        <div class="field"><label for="sf-n">${t('name.full')}</label><input id="sf-n" name="name" type="text" required autocomplete="off"></div>
        <div class="field"><label for="sf-na">${t('name.ar')}</label><input id="sf-na" name="name_ar" type="text" dir="rtl" lang="ar" autocomplete="off"></div>
        <div class="field"><label for="sf-e">${t('email')}</label><input id="sf-e" name="email" type="email" dir="ltr" required autocomplete="off"></div>
        <div class="field sf-doc" hidden><label for="sf-syn">${t('staff.syndicate')}</label><input id="sf-syn" name="syndicate_no" type="text" dir="ltr" autocomplete="off"></div>
        <div class="field sf-doc" hidden><label for="sf-sp">${t('set.myspec')}</label><select id="sf-sp" name="specialty_id">${specOptions(null)}</select></div>
      </div><div id="sf-err"></div></form>`,
    foot: html`<button type="button" class="btn" data-close>${t('cancel')}</button><button type="submit" form="sf" class="btn primary">${t('ad.add')}</button>`,
  });
  $$('[name=role]', dlg).forEach((r) => { r.onchange = () => $$('.sf-doc', dlg).forEach((x) => { x.hidden = r.value !== 'doctor' || !r.checked; }); });
  $('#sf', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    try { const r = await api('POST', '/api/clinic/staff', formData(ev.target)); dlg.close(); showLogin(r.login); setTimeout(() => C.route(), 50); } catch (e) { showError($('#sf-err', dlg), e); }
  };
}

// ================================================================ notifications (US-4.4) — for staff too
export async function viewNotifications() {
  C.setTitle(t('notif.h'));
  const n = await api('GET', '/api/me/notifications');
  C.main().innerHTML = html`<div class="page-head"><div><h1>${t('notif.h')}</h1><p class="sub">${t('sub.notif')}</p></div>${n.unread ? html`<button class="btn" id="n-all" type="button">${icon.check}${t('notif.readall')}</button>` : ''}</div>
    ${n.items.length ? html`<div class="card">${n.items.map((x) => html`<div class="notif ${x.read ? 'read' : 'unread'}"><span class="dot" aria-hidden="true"></span>
      <div style="flex:1"><b>${pick(x.title, x.title_ar)}</b>${!x.read ? html`<span class="sr-only"> (${t('notif.new')})</span>` : ''}${x.body ? html`<div>${pick(x.body, x.body_ar)}</div>` : ''}<div class="small muted">${fmtStamp(x.created_local)}</div></div></div>`)}</div>`
    : html`<div class="card empty">${t('notif.none')}</div>`}`.s;
  if ($('#n-all')) $('#n-all').onclick = async () => { await api('POST', '/api/me/notifications/read-all'); C.route(); C.refreshBell(); };
}
