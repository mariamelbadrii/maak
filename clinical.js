'use strict';
// Routes added in schema version 4: orders, results and images; templates and specialties; fees,
// receipts and reports; notifications; scoped sharing; scheduling extras; the clinic managing its own
// staff; password resets. Every handler gets `t`, a transaction already SET ROLE-d to the caller, so
// PostgreSQL Row Level Security decides what each query returns. Role lists below only decide which
// screens may call a route; they never protect data.

const crypto = require('crypto');

// Image types are decided by the file's first bytes, never by what the browser says.
const MAGIC = [[[0xFF, 0xD8, 0xFF], 'image/jpeg'], [[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], 'image/png']];
const sniff = (b) => (Buffer.isBuffer(b) && b.length > 8 ? (MAGIC.find(([sig]) => sig.every((x, i) => b[i] === x)) || [])[1] || null : null);
const CATEGORIES = ['visits', 'prescriptions', 'orders', 'results', 'profile'];
const RESET_MINUTES = 30;

module.exports = function register(ctx) {
  const { mineDoc, route, db, HttpError, bad, str, opt, id, isDate, ymd, addDays, created, STAFF_ROLES, auth, patientOr403, tsLocal, demo, assertFree, doctorOf } = ctx;
  const notFound = (en, ar) => new HttpError(404, en, { code: 'not_found', ar });
  const money = (v) => { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 1e6) throw bad('Enter an amount in pounds', 'أدخل المبلغ بالجنيه'); return Math.round(n * 100) / 100; };

  // ================================================================ reference lists
  route('get', '/api/specialties', 'public', 'The controlled list of specialties (English and Arabic), used for clinics, doctors, templates and referrals.', async (req, d) =>
    d.all('SELECT specialty_id, code, label, label_ar FROM specialty ORDER BY label'));

  route('get', '/api/order-types', 'signed in', 'Kinds of order: lab test (تحاليل), imaging (أشعة), ECG (رسم قلب), echo (إيكو), operation (عملية).', async (req, t) =>
    t.all('SELECT * FROM order_type ORDER BY sort'));

  route('get', '/api/templates', ['doctor'], 'The consultation template for ?specialty= (or my own specialty): pick-lists that fill complaint, examination, diagnosis and plan.', async (req, t) => {
    let sid = id(req.query.specialty);
    if (!sid) sid = (await t.get('SELECT specialty_id FROM doctor WHERE doctor_id = @d', { d: req.user.doctor_id }))?.specialty_id || 0;
    const tpl = (await t.get('SELECT * FROM consult_template WHERE specialty_id = @s', { s: sid }))
      || (await t.get('SELECT * FROM consult_template WHERE specialty_id IS NULL ORDER BY template_id LIMIT 1'));
    if (!tpl) return null;
    tpl.fields = await t.all('SELECT * FROM template_field WHERE template_id = @t ORDER BY sort', { t: tpl.template_id });
    return tpl;
  });

  // ================================================================ the order catalogue (round three §5)
  // Specialty decides what is put in front of a doctor, never what they may order: the search below covers
  // the whole catalogue for everyone, and a test not in it can still be typed.
  const CAT_COLS = 'c.catalogue_id, c.type_code, c.name, c.name_ar, c.needs_site, c.default_site, c.is_general';
  route('get', '/api/ref/orders/suggested', ['doctor'], 'The order catalogue as a doctor first sees it: "mine" (common in my specialty) and "general" (every clinic orders these).', async (req, t) => {
    const sp = await t.get(`SELECT s.specialty_id, s.code, s.label, s.label_ar FROM doctor d JOIN specialty s ON s.specialty_id = d.specialty_id WHERE d.doctor_id = @d`, { d: req.user.doctor_id });
    const mine = sp ? await t.all(`SELECT ${CAT_COLS} FROM order_catalogue c JOIN catalogue_specialty cs ON cs.catalogue_id = c.catalogue_id
                                   WHERE cs.specialty_id = @s AND NOT c.is_general ORDER BY c.catalogue_id`, { s: sp.specialty_id }) : [];
    const general = await t.all(`SELECT ${CAT_COLS} FROM order_catalogue c WHERE c.is_general ORDER BY c.catalogue_id`);
    return { specialty: sp || null, mine, general };
  });
  route('get', '/api/ref/orders', ['doctor'], 'Search the whole order catalogue by ?q= (English or Arabic, any word).', async (req, t) => {
    const q = str(req.query.q, 60).toLowerCase();
    if (!q) return [];
    return t.all(`SELECT ${CAT_COLS}, (SELECT string_agg(s.label, ', ' ORDER BY s.label) FROM catalogue_specialty cs JOIN specialty s ON s.specialty_id = cs.specialty_id
                                      WHERE cs.catalogue_id = c.catalogue_id) AS specialties
                  FROM order_catalogue c WHERE c.search_key LIKE @q OR c.name_ar LIKE @qa ORDER BY (c.search_key LIKE @p) DESC, c.name LIMIT 20`,
    { q: `%${q}%`, qa: `%${str(req.query.q, 60)}%`, p: `${q}%` });
  });

  // ================================================================ orders and results (doctors)
  async function orderOr404(t, oid) {
    const o = await t.get('SELECT o.*, v.clinic_id, v.patient_id, v.status AS visit_status FROM clinic_order o JOIN visit v ON v.visit_id = o.visit_id WHERE o.order_id = @o', { o: id(oid) });
    if (!o) throw notFound('Order not found', 'الطلب غير موجود');
    return o;
  }

  route('post', '/api/visits/:id/orders', ['doctor'], 'Add an order to my draft consultation: {type_code, name, body_site, urgent, instructions, performed_on}.', async (req, t) => {
    const b = req.body || {};
    const ty = await t.get('SELECT * FROM order_type WHERE code = @c', { c: str(b.type_code, 20) });
    if (!ty) throw bad('Choose the type of order', 'اختر نوع الطلب');
    const name = str(b.name, 160);
    if (!name) throw bad('Write what is ordered', 'اكتب المطلوب');
    if (ty.needs_site && !str(b.body_site)) throw bad('Write the body part to image', 'اكتب الجزء المطلوب تصويره');
    const performed = ty.code === 'operation' ? opt(b.performed_on, 10) : null;
    if (performed && (!isDate(performed) || performed > ymd())) throw bad('The operation date is not valid', 'تاريخ العملية غير صحيح');
    const row = await t.get(`INSERT INTO clinic_order (visit_id, type_code, name, body_site, urgent, instructions, ordered_on, performed_on)
                             VALUES (@v, @ty, @n, @site, @u, @i, @on, @p) RETURNING *`,
    { v: id(req.params.id), ty: ty.code, n: name, site: opt(b.body_site, 80), u: b.urgent === true, i: opt(b.instructions, 300), on: ymd(), p: performed });
    return created(row);
  });

  route('patch', '/api/orders/:id', ['doctor'], 'Change an order of my clinic (name, body part, urgent, instructions, operation date).', async (req, t) => {
    const o = await orderOr404(t, req.params.id);
    const b = req.body || {};
    const r = await t.get(`UPDATE clinic_order SET name = @n, body_site = @site, urgent = @u, instructions = @i, performed_on = @p
                           WHERE order_id = @o RETURNING *`,
    { o: o.order_id, n: str(b.name ?? o.name, 160) || o.name, site: b.body_site !== undefined ? opt(b.body_site, 80) : o.body_site,
      u: b.urgent !== undefined ? b.urgent === true : o.urgent, i: b.instructions !== undefined ? opt(b.instructions, 300) : o.instructions,
      p: b.performed_on !== undefined ? opt(b.performed_on, 10) : o.performed_on });
    if (!r) throw new HttpError(403, 'Only a doctor of the clinic that ordered it can change it', { code: 'rls', ar: 'يعدّل الطلب أطباء العيادة التي طلبته فقط' });
    return r;
  });

  route('delete', '/api/orders/:id', ['doctor'], 'Remove an order from my draft consultation.', async (req, t) => {
    const r = await t.run('DELETE FROM clinic_order WHERE order_id = @o', { o: id(req.params.id) });
    if (!r.changes) throw new HttpError(409, 'Only an order on a draft consultation of mine can be removed', { code: 'final', ar: 'لا يُحذف إلا طلب في مسودة استشارتي' });
  });

  route('put', '/api/orders/:id/result', ['doctor'], 'File the result against its order: {value, report, abnormal}. Any doctor of the ordering clinic, even after the visit is final.', async (req, t) => {
    const o = await orderOr404(t, req.params.id);
    const b = req.body || {};
    const value = opt(b.value, 1000), report = opt(b.report, 4000);
    if (!value && !report) throw bad('Write the result or the report', 'اكتب النتيجة أو التقرير');
    const abnormal = b.abnormal === true ? true : b.abnormal === false ? false : null;
    await t.run(`INSERT INTO order_result (order_id, value, report, abnormal, recorded_on, recorded_by) VALUES (@o, @v, @r, @a, @on, @by)
                 ON CONFLICT (order_id) DO UPDATE SET value = EXCLUDED.value, report = EXCLUDED.report, abnormal = EXCLUDED.abnormal,
                   recorded_on = EXCLUDED.recorded_on, recorded_by = EXCLUDED.recorded_by`,
    { o: o.order_id, v: value, r: report, a: abnormal, on: ymd(), by: req.user.user_id });
    return t.get('SELECT * FROM order_result WHERE order_id = @o', { o: o.order_id });
  });

  // ================================================================ images
  route('post', '/api/orders/:id/media', ['doctor', 'patient', 'assistant'],
    'Attach a photo or scan (JPEG/PNG, up to 3 MB, raw bytes) to the order it answers. Doctor: own clinic. Patient: own finalised record. Front desk: files it without seeing the visit.', async (req, t) => {
      const bytes = req.body;
      const type = sniff(bytes);
      if (!type) throw new HttpError(415, 'Only JPEG or PNG images can be attached', { code: 'bad_image', ar: 'يمكن إرفاق صور JPEG أو PNG فقط' });
      const caption = opt(req.query.caption, 200);
      const oid = id(req.params.id);
      let aid;
      if (req.user.role === 'assistant') {
        aid = (await t.get('SELECT maak_desk_attach(@o, @ty, @b, @c) AS a', { o: oid, ty: type, b: bytes, c: caption })).a;
        if (!aid) throw notFound('Order not found at this clinic', 'الطلب غير موجود في هذه العيادة');
      } else {
        aid = (await t.get(`INSERT INTO order_attachment (order_id, content_type, bytes, byte_size, caption, source, uploaded_by)
                            VALUES (@o, @ty, @b, @n, @c, @src, @u) RETURNING attachment_id`,
        { o: oid, ty: type, b: bytes, n: bytes.length, c: caption, src: req.user.role === 'patient' ? 'patient' : 'clinic', u: req.user.user_id })).attachment_id;
      }
      return created({ attachment_id: aid, content_type: type, byte_size: bytes.length });
    });

  route('get', '/api/media/:id', ['doctor', 'assistant', 'patient'],
    'The image itself, only for someone who may see its order’s results. Sent with the Bearer token, so a copied link opens nothing.', async (req, t) => {
      const m = await t.get('SELECT content_type, bytes FROM order_attachment WHERE attachment_id = @a', { a: id(req.params.id) });
      if (!m) throw notFound('Image not found', 'الصورة غير موجودة');
      return { __binary: { type: m.content_type, bytes: m.bytes } };
    });

  route('delete', '/api/media/:id', ['patient'], 'Remove an image from my own record (it may show more than the result: an ID card, other tests).', async (req, t) => {
    const r = await t.run('DELETE FROM order_attachment WHERE attachment_id = @a', { a: id(req.params.id) });
    if (!r.changes) throw notFound('Image not found', 'الصورة غير موجودة');
  });

  route('get', '/api/clinic/orders', ['doctor'], 'Doctor: my clinic’s tests and imaging from the last 120 days, results still waiting first.', async (req, t) => {
    const rows = await t.all(`
      SELECT o.*, ot.label AS type_label, ot.label_ar AS type_label_ar, v.patient_id, p.name AS patient_name, p.name_ar AS patient_name_ar, p.mrn,
             r.value AS result_value, r.report AS result_report, r.abnormal AS result_abnormal, r.recorded_on AS result_on, (r.order_id IS NOT NULL) AS has_result
      FROM clinic_order o JOIN order_type ot ON ot.code = o.type_code JOIN visit v ON v.visit_id = o.visit_id JOIN patient p ON p.patient_id = v.patient_id
      LEFT JOIN order_result r ON r.order_id = o.order_id
      WHERE v.clinic_id = @c AND o.type_code <> 'operation' AND o.ordered_on >= @since AND (@doc = 0 OR v.doctor_id = @doc)
      ORDER BY (r.order_id IS NOT NULL), o.urgent DESC, o.ordered_on DESC LIMIT 100`, { c: req.user.clinic_id, since: addDays(ymd(), -120), doc: mineDoc(req) });
    const media = rows.length ? await t.all(`SELECT attachment_id, order_id, content_type, byte_size, caption, source FROM order_attachment WHERE order_id = ANY(@o::int[]) ORDER BY attachment_id`,
      { o: `{${rows.map((o) => o.order_id).join(',')}}` }) : [];
    for (const o of rows) o.media = media.filter((m) => m.order_id === o.order_id);
    return rows;
  });

  route('get', '/api/clinic/desk/orders', ['assistant'], 'Front desk: tests ordered at my clinic (what, for whom, when, whether a result is in) so paper results can be attached. No clinical content.', async (req, t) =>
    t.all('SELECT * FROM maak_desk_orders()'));

  // ================================================================ the record, filtered by type (US-6.5, US-2.4)
  route('get', '/api/clinic/patients/:id/record', ['doctor'],
    'Past tests, imaging, ECGs, echos and operations as I may see them, newest first, grouped by type. ?types=lab,imaging filters.', async (req, t) => {
      const p = await patientOr403(t, req.params.id);
      const types = str(req.query.types).split(',').map((x) => x.trim()).filter(Boolean);
      const rows = await t.all(`
        SELECT o.*, ot.label AS type_label, ot.label_ar AS type_label_ar, ot.sort AS type_sort,
               v.visit_date, v.clinic_id, c.name AS clinic_name, c.name_ar AS clinic_name_ar, d.name AS doctor_name,
               r.value AS result_value, r.report AS result_report, r.abnormal AS result_abnormal, r.recorded_on AS result_on, (r.order_id IS NOT NULL) AS has_result
        FROM clinic_order o JOIN order_type ot ON ot.code = o.type_code JOIN visit v ON v.visit_id = o.visit_id
        JOIN clinic c ON c.clinic_id = v.clinic_id JOIN doctor d ON d.doctor_id = v.doctor_id
        LEFT JOIN order_result r ON r.order_id = o.order_id
        WHERE v.patient_id = @p AND (cardinality(@types::text[]) = 0 OR o.type_code = ANY(@types::text[]))
        ORDER BY coalesce(o.performed_on, o.ordered_on) DESC, o.order_id DESC`, { p: p.patient_id, types: `{${types.join(',')}}` });
      const media = rows.length ? await t.all(`SELECT attachment_id, order_id, content_type, byte_size, caption, source FROM order_attachment
                                               WHERE order_id = ANY(@o::int[]) ORDER BY attachment_id`, { o: `{${rows.map((o) => o.order_id).join(',')}}` }) : [];
      for (const o of rows) { o.media = media.filter((m) => m.order_id === o.order_id); o.shared = o.clinic_id !== req.user.clinic_id; }
      const groups = [];
      for (const o of rows) {
        let g = groups.find((x) => x.type_code === o.type_code);
        if (!g) groups.push(g = { type_code: o.type_code, label: o.type_label, label_ar: o.type_label_ar, sort: o.type_sort, orders: [] });
        g.orders.push(o);
      }
      groups.sort((a, b) => a.sort - b.sort);
      return { groups };
    });

  route('get', '/api/clinic/patients/:id/drug-check', ['doctor'], 'Before prescribing ?drug= (&drug_id= when picked from the register): coded allergies matched by drug class and ingredient against the Egyptian drug register, older typed allergies, current medicines and medicines prescribed in the last 90 days that I may see. Not a licensed interaction database.', async (req, t) => {
    const p = await patientOr403(t, req.params.id);
    return ctx.drugWarnings(t, p.patient_id, [{ drug: str(req.query.drug, 120), drug_id: id(req.query.drug_id) || null }], id(req.query.visit) || null);
  });

  // ================================================================ fees and receipts (never shared with another clinic)
  async function chargeOr404(t, vid) {
    const c = await t.get(`SELECT ch.*, p.name AS patient_name, p.name_ar AS patient_name_ar, p.mrn FROM visit_charge ch
                           LEFT JOIN patient p ON p.patient_id = ch.patient_id WHERE ch.visit_id = @v`, { v: id(vid) });
    if (!c) throw notFound('No fee recorded for this consultation', 'لا توجد رسوم مسجلة لهذه الاستشارة');
    return c;
  }

  route('get', '/api/clinic/charges', STAFF_ROLES, 'Fees: ?status=unpaid (default) or ?date=YYYY-MM-DD. My clinic only.', async (req, t) => {
    const date = isDate(str(req.query.date)) ? str(req.query.date) : null;
    return t.all(`SELECT ch.*, p.name AS patient_name, p.name_ar AS patient_name_ar, p.mrn, r.number AS receipt_number
                  FROM visit_charge ch LEFT JOIN patient p ON p.patient_id = ch.patient_id LEFT JOIN receipt r ON r.visit_id = ch.visit_id
                  WHERE ch.clinic_id = @c AND ${date ? 'ch.visit_date = @d' : 'NOT ch.paid'}
                  ORDER BY ch.visit_date DESC, ch.visit_id DESC LIMIT 200`, { c: req.user.clinic_id, d: date });
  });

  route('put', '/api/visits/:id/charge', STAFF_ROLES, 'Record or change the consultation fee: {kind: first | follow_up, amount, paid}. The doctor sets it when finalising; the front desk marks it paid.', async (req, t) => {
    const b = req.body || {};
    const vid = id(req.params.id);
    const cur = await t.get('SELECT * FROM visit_charge WHERE visit_id = @v', { v: vid });
    const kind = ['first', 'follow_up'].includes(b.kind) ? b.kind : cur ? cur.kind : 'first';
    const fees = await t.get('SELECT fee_first, fee_follow_up FROM clinic WHERE clinic_id = @c', { c: req.user.clinic_id });
    const amount = b.amount !== undefined && b.amount !== '' ? money(b.amount)
      : cur && b.kind === undefined ? Number(cur.amount) : Number((kind === 'follow_up' ? fees.fee_follow_up : fees.fee_first) || 0);
    const paid = b.paid !== undefined ? b.paid === true : cur ? cur.paid : false;
    if (cur) {
      if (cur.paid && (kind !== cur.kind || amount !== Number(cur.amount)) && (await t.get('SELECT 1 AS x FROM receipt WHERE visit_id = @v', { v: vid }))) {
        throw new HttpError(409, 'A receipt has been issued: the fee can no longer change', { code: 'receipted', ar: 'صدر إيصال: لا يمكن تغيير الرسوم' });
      }
      await t.run(`UPDATE visit_charge SET kind = @k, amount = @a, paid = @paid, paid_at = CASE WHEN @paid THEN coalesce(paid_at, now()) END WHERE visit_id = @v`,
        { v: vid, k: kind, a: amount, paid });
    } else {
      const v = await t.get('SELECT patient_id, visit_date FROM visit WHERE visit_id = @v AND clinic_id = @c', { v: vid, c: req.user.clinic_id });
      if (!v) throw notFound('Consultation not found at this clinic', 'الاستشارة غير موجودة في هذه العيادة');
      await t.run(`INSERT INTO visit_charge (visit_id, clinic_id, patient_id, visit_date, kind, amount, paid, paid_at)
                   VALUES (@v, @c, @p, @d, @k, @a, @paid, CASE WHEN @paid THEN now() END)`,
      { v: vid, c: req.user.clinic_id, p: v.patient_id, d: v.visit_date, k: kind, a: amount, paid });
    }
    return chargeOr404(t, vid);
  });

  async function receiptOut(t, r) {
    const c = await t.get('SELECT name, name_ar, area, phone FROM clinic WHERE clinic_id = @c', { c: r.clinic_id });
    const p = await t.get('SELECT name, name_ar, mrn FROM patient WHERE patient_id = @p', { p: r.patient_id });
    const ch = await t.get('SELECT kind, visit_date FROM visit_charge WHERE visit_id = @v', { v: r.visit_id });
    return { ...r, issued_local: r.issued_local, clinic: c, patient: p, kind: ch && ch.kind, visit_date: ch && ch.visit_date, issued_by_name: await ctx.staffName(t, r.issued_by) };
  }

  route('post', '/api/visits/:id/receipt', STAFF_ROLES, 'Issue the receipt for a paid fee (once; asking again returns the same receipt).', async (req, t) => {
    const ch = await chargeOr404(t, req.params.id);
    if (!ch.paid) throw new HttpError(409, 'Mark the fee as paid first', { code: 'unpaid', ar: 'سجّل دفع الرسوم أولًا' });
    let r = await t.get(`SELECT *, ${tsLocal('issued_at')} AS issued_local FROM receipt WHERE visit_id = @v`, { v: ch.visit_id });
    if (!r) {
      const number = (await t.get('SELECT maak_next_receipt_no(@c) AS n', { c: req.user.clinic_id })).n;
      r = await t.get(`INSERT INTO receipt (visit_id, clinic_id, patient_id, number, amount, issued_by) VALUES (@v, @c, @p, @n, @a, @u)
                       RETURNING *, ${tsLocal('issued_at')} AS issued_local`, { v: ch.visit_id, c: req.user.clinic_id, p: ch.patient_id, n: number, a: ch.amount, u: req.user.user_id });
    }
    return receiptOut(t, r);
  });

  route('get', '/api/receipts/:id', [...STAFF_ROLES, 'patient'], 'A receipt, for printing: my clinic’s, or my own as a patient.', async (req, t) => {
    const r = await t.get(`SELECT *, ${tsLocal('issued_at')} AS issued_local FROM receipt WHERE receipt_id = @r`, { r: id(req.params.id) });
    if (!r) throw notFound('Receipt not found', 'الإيصال غير موجود');
    return receiptOut(t, r);
  });

  route('get', '/api/me/receipts', ['patient'], 'My receipts.', async (req, t) =>
    t.all(`SELECT r.receipt_id, r.number, r.amount, ${tsLocal('r.issued_at')} AS issued_local, c.name AS clinic_name, c.name_ar AS clinic_name_ar
           FROM receipt r JOIN clinic c ON c.clinic_id = r.clinic_id WHERE r.patient_id = @p ORDER BY r.issued_at DESC`, { p: req.user.patient_id }));

  // ================================================================ dashboard and reports
  route('get', '/api/clinic/dashboard', STAFF_ROLES, 'Today’s numbers for my role: appointments, waiting, seen, follow-ups, fees, results to file, access requests.', async (req, t) => {
    const c = req.user.clinic_id, today = ymd();
    const a = await t.get(`SELECT count(*) FILTER (WHERE status <> 'cancelled')::int AS booked,
                                  count(*) FILTER (WHERE status = 'checked_in')::int AS waiting,
                                  count(*) FILTER (WHERE status = 'completed')::int AS seen,
                                  count(*) FILTER (WHERE status = 'booked')::int AS expected,
                                  count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
                           FROM appointment WHERE clinic_id = @c AND substr(starts_at, 1, 10) = @d`, { c, d: today });
    const f = await t.get(`SELECT count(*) FILTER (WHERE due_date < @d)::int AS overdue, count(*) FILTER (WHERE due_date >= @d)::int AS due
                           FROM follow_up WHERE clinic_id = @c AND status IN ('open', 'no_answer') AND due_date <= @w`, { c, d: today, w: addDays(today, 7) });
    const fees = await t.get(`SELECT count(*) FILTER (WHERE NOT paid)::int AS unpaid, coalesce(sum(amount) FILTER (WHERE NOT paid), 0)::float AS unpaid_amount,
                                     coalesce(sum(amount) FILTER (WHERE paid AND to_char(paid_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') = @d), 0)::float AS taken_today
                              FROM visit_charge WHERE clinic_id = @c`, { c, d: today });
    const requests = (await t.get(`SELECT count(*)::int AS n FROM access_request WHERE clinic_id = @c AND status = 'pending'`, { c })).n;
    // Counts every staff role may see: appointments are clinic data, not clinical content.
    const wk = await t.get(`SELECT count(*) FILTER (WHERE status = 'checked_in')::int AS waiting, count(*) FILTER (WHERE status <> 'cancelled')::int AS today
                            FROM appointment WHERE clinic_id = @c AND substr(starts_at, 1, 10) = @d AND is_walk_in`, { c, d: today });
    const docs = await t.get(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM appointment a WHERE a.doctor_id = d.doctor_id AND substr(a.starts_at, 1, 10) = @d AND a.status <> 'cancelled'))::int AS "in"
      FROM doctor d WHERE d.clinic_id = @c`, { c, d: today, now: `${today} ${new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' })}` });
    // Patients seen per day over the last seven days, for the "This week" bars.
    const from = addDays(today, -6);
    const seenRows = await t.all(`SELECT substr(starts_at, 1, 10) AS day, count(*)::int AS n FROM appointment
                                  WHERE clinic_id = @c AND status = 'completed' AND substr(starts_at, 1, 10) BETWEEN @f AND @d ${req.user.role === 'doctor' ? 'AND doctor_id = @doc' : ''}
                                  GROUP BY 1`, { c, f: from, d: today, doc: req.user.doctor_id });
    const week = Array.from({ length: 7 }, (_, i) => { const day = addDays(from, i); return { day, n: (seenRows.find((r) => r.day === day) || {}).n || 0 }; });
    const out = { date: today, appointments: a, follow_ups: f, fees, access_requests_pending: requests,
      walkins_waiting: wk.waiting, walkins_today: wk.today, doctors: docs, week, seen_week: week.reduce((x, d) => x + d.n, 0) };
    if (req.user.role === 'doctor') {
      out.my_today = (await t.get(`SELECT count(*) FILTER (WHERE status IN ('booked', 'checked_in'))::int AS left, count(*) FILTER (WHERE status = 'checked_in')::int AS waiting
                                   FROM appointment WHERE clinic_id = @c AND doctor_id = @doc AND substr(starts_at, 1, 10) = @d`, { c, doc: req.user.doctor_id, d: today }));
      out.drafts = (await t.get(`SELECT count(*)::int AS n FROM visit WHERE clinic_id = @c AND doctor_id = @doc AND status = 'draft'`, { c, doc: req.user.doctor_id })).n;
      const mf = await t.get(`SELECT count(*)::int AS n, count(*) FILTER (WHERE due_date < @d)::int AS overdue FROM follow_up
                              WHERE clinic_id = @c AND doctor_id = @doc AND status IN ('open', 'no_answer') AND due_date <= @w`,
      { c, doc: req.user.doctor_id, d: today, w: addDays(today, 7) });
      out.my_followups = mf.n; out.my_followups_overdue = mf.overdue;
      out.results_waiting = (await t.get(`SELECT count(*)::int AS n FROM clinic_order o JOIN visit v ON v.visit_id = o.visit_id
                                          WHERE v.clinic_id = @c AND v.doctor_id = @doc AND o.type_code <> 'operation' AND NOT EXISTS (SELECT 1 FROM order_result r WHERE r.order_id = o.order_id)`, { c, doc: req.user.doctor_id })).n;
      out.urgent_waiting = (await t.get(`SELECT count(*)::int AS n FROM clinic_order o JOIN visit v ON v.visit_id = o.visit_id
                                         WHERE v.clinic_id = @c AND v.doctor_id = @doc AND o.urgent AND NOT EXISTS (SELECT 1 FROM order_result r WHERE r.order_id = o.order_id)`, { c, doc: req.user.doctor_id })).n;
    } else {
      out.desk_orders_waiting = (await t.get('SELECT count(*) FILTER (WHERE NOT has_result)::int AS n FROM maak_desk_orders()')).n;
    }
    return out;
  });

  // Reports and takings are the clinic administrator's (round four §2). The flag is read from the
  // database for the signed-in account, never taken from the browser.
  async function adminOnly(t) {
    if (!(await t.get('SELECT maak_is_clinic_admin() AS a')).a) {
      throw new HttpError(403, 'Only the clinic’s administrator can see this', { code: 'clinic_admin', ar: 'يراها مسؤول العيادة فقط' });
    }
  }
  const range = (req, back) => {
    const to = isDate(str(req.query.to)) ? str(req.query.to) : ymd();
    const from = isDate(str(req.query.from)) ? str(req.query.from) : addDays(to, -back);
    if (from > to) throw bad('The start date is after the end date', 'تاريخ البداية بعد تاريخ النهاية');
    return { from, to };
  };

  route('get', '/api/clinic/reports/takings', STAFF_ROLES, 'Fees taken per day between ?from and ?to (default: last 30 days), first visits and follow-ups separately.', async (req, t) => {
    await adminOnly(t);
    const { from, to } = range(req, 29);
    const days = await t.all(`
      SELECT to_char(paid_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS day, count(*)::int AS n,
             coalesce(sum(amount) FILTER (WHERE kind = 'first'), 0)::float AS first, coalesce(sum(amount) FILTER (WHERE kind = 'follow_up'), 0)::float AS follow_up,
             sum(amount)::float AS total
      FROM visit_charge WHERE clinic_id = @c AND paid AND to_char(paid_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') BETWEEN @f AND @t
      GROUP BY 1 ORDER BY 1 DESC`, { c: req.user.clinic_id, f: from, t: to });
    const unpaid = await t.get(`SELECT count(*)::int AS n, coalesce(sum(amount), 0)::float AS amount FROM visit_charge WHERE clinic_id = @c AND NOT paid`, { c: req.user.clinic_id });
    return { from, to, days, total: days.reduce((s, d) => s + d.total, 0), visits: days.reduce((s, d) => s + d.n, 0), unpaid };
  });

  route('get', '/api/clinic/reports/seen', STAFF_ROLES, 'Patients seen (finalised consultations) between ?from and ?to (default: the last 7 days), per doctor.', async (req, t) => {
    await adminOnly(t);
    const { from, to } = range(req, 6);
    const rows = await t.all(`
      SELECT v.visit_id, v.visit_date, v.patient_id, p.name AS patient_name, p.name_ar AS patient_name_ar, p.mrn, d.name AS doctor_name, vc.diagnosis
      FROM visit v JOIN patient p ON p.patient_id = v.patient_id JOIN doctor d ON d.doctor_id = v.doctor_id LEFT JOIN visit_clinical vc ON vc.visit_id = v.visit_id
      WHERE v.clinic_id = @c AND v.status = 'final' AND v.visit_date BETWEEN @f AND @t ORDER BY v.visit_date DESC, v.visit_id DESC`, { c: req.user.clinic_id, f: from, t: to });
    const byDoctor = {};
    for (const r of rows) byDoctor[r.doctor_name] = (byDoctor[r.doctor_name] || 0) + 1;
    return { from, to, visits: rows, patients: new Set(rows.map((r) => r.patient_id)).size, by_doctor: byDoctor };
  });

  route('get', '/api/clinic/reports/missed', STAFF_ROLES, 'Missed follow-ups: overdue and not rebooked, declined, and appointments marked no-show in the last 60 days.', async (req, t) => {
    await adminOnly(t);
    const c = req.user.clinic_id, today = ymd();
    const followUps = await t.all(`
      SELECT f.follow_up_id, f.due_date, f.reason, f.status, f.outcome_note, p.patient_id, p.name AS patient_name, p.name_ar AS patient_name_ar, p.phone, d.name AS doctor_name
      FROM follow_up f JOIN patient p ON p.patient_id = f.patient_id JOIN doctor d ON d.doctor_id = f.doctor_id
      WHERE f.clinic_id = @c AND ((f.status IN ('open', 'no_answer') AND f.due_date < @d) OR f.status = 'declined')
      ORDER BY f.due_date`, { c, d: today });
    const noShows = await t.all(`
      SELECT a.appointment_id, a.starts_at, a.reason, p.patient_id, p.name AS patient_name, p.name_ar AS patient_name_ar, p.phone, d.name AS doctor_name
      FROM appointment a JOIN patient p ON p.patient_id = a.patient_id JOIN doctor d ON d.doctor_id = a.doctor_id
      WHERE a.clinic_id = @c AND a.status = 'no_show' AND a.starts_at >= @since ORDER BY a.starts_at DESC`, { c, since: `${addDays(today, -60)} 00:00` });
    return { follow_ups: followUps, no_shows: noShows };
  });

  // ================================================================ notifications (US-4.4)
  route('get', '/api/me/notifications', 'signed in', 'My notifications, newest first, and how many are unread.', async (req, t) => {
    const list = await t.all(`SELECT notification_id, kind, title, title_ar, body, body_ar, link, ${tsLocal('created_at')} AS created_local, read_at IS NOT NULL AS read
                              FROM notification ORDER BY created_at DESC LIMIT 50`);
    return { unread: list.filter((n) => !n.read).length, items: list };
  });
  route('post', '/api/me/notifications/:id/read', 'signed in', 'Mark one notification as read.', async (req, t) => {
    await t.run('UPDATE notification SET read_at = now() WHERE notification_id = @n AND read_at IS NULL', { n: id(req.params.id) });
  });
  route('post', '/api/me/notifications/read-all', 'signed in', 'Mark all my notifications as read.', async (req, t) => {
    await t.run('UPDATE notification SET read_at = now() WHERE read_at IS NULL');
  });

  // ================================================================ scoped sharing (US-5.5)
  route('put', '/api/me/grants/:id/scope', ['patient'], 'Choose what a clinic with access may see: {categories: any non-empty subset of visits, prescriptions, orders, results, profile}. To share nothing, revoke.', async (req, t) => {
    const cats = [...new Set((Array.isArray((req.body || {}).categories) ? req.body.categories : []).filter((c) => CATEGORIES.includes(c)))];
    if (!cats.length) {
      throw bad('Choose at least one thing to share. To share nothing with this clinic, revoke its access instead.',
        'اختر شيئًا واحدًا على الأقل للمشاركة. لعدم مشاركة أي شيء مع هذه العيادة، ألغِ صلاحيتها.', 'no_categories');
    }
    const r = await t.get('SELECT maak_set_grant_scope(@g, @c::text[]) AS r', { g: id(req.params.id), c: `{${cats.join(',')}}` });
    if (r.r === 'not_found') throw notFound('Access not found', 'الصلاحية غير موجودة');
    return { grant_id: id(req.params.id), scope_mode: r.r, categories: CATEGORIES.filter((c) => cats.includes(c)), full: r.r === 'all' };
  });

  // ================================================================ scheduling extras (US-1.4, US-1.5)
  route('get', '/api/clinic/appointments/:id/changes', STAFF_ROLES, 'How this appointment was moved: from, to, why, by whom.', async (req, t) =>
    t.all(`SELECT ch.*, ${tsLocal('ch.changed_at')} AS changed_local, maak_staff_name(ch.changed_by) AS changed_by_name,
                  fd.name AS from_doctor, td.name AS to_doctor
           FROM appointment_change ch LEFT JOIN doctor fd ON fd.doctor_id = ch.from_doctor_id LEFT JOIN doctor td ON td.doctor_id = ch.to_doctor_id
           WHERE ch.appointment_id = @a ORDER BY ch.changed_at DESC`, { a: id(req.params.id) }));

  // ================================================================ the clinic manages itself (US-7.4, US-9.1, US-9.2)
  route('get', '/api/clinic/settings', STAFF_ROLES, 'My clinic: profile, working hours, specialty, fees, whether I am its administrator, and (for the administrator) its staff.', async (req, t) => {
    const c = await t.get(`SELECT clinic_id, name, name_ar, area, address, phone, facility_type, opens_at, closes_at, specialty_id, fee_first, fee_follow_up, lat, lng
                           FROM clinic WHERE clinic_id = @c`, { c: req.user.clinic_id });
    const admin = (await t.get('SELECT maak_is_clinic_admin() AS a')).a;
    const me = req.user.doctor_id ? await t.get('SELECT specialty_id, syndicate_no FROM doctor WHERE doctor_id = @d', { d: req.user.doctor_id }) : null;
    return { clinic: c, admin, owner: admin, me, staff: admin ? await t.all('SELECT * FROM maak_clinic_staff()') : [] };
  });

  const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
  route('put', '/api/clinic/profile', STAFF_ROLES, 'Clinic administrator: the clinic profile {name, name_ar, area, address, phone, specialty_id, opens_at, closes_at}.', async (req, t) => {
    const b = req.body || {};
    const name = str(b.name, 160);
    if (name.length < 3) throw bad('Enter the clinic’s name', 'أدخل اسم العيادة');
    const opens = str(b.opens_at, 5) || null, closes = str(b.closes_at, 5) || null;
    if ((opens && !HHMM.test(opens)) || (closes && !HHMM.test(closes))) throw bad('Use a time like 09:00', 'اكتب الوقت بصيغة 09:00');
    if (opens && closes && opens >= closes) throw bad('The clinic must close after it opens', 'يجب أن يكون وقت الإغلاق بعد وقت الفتح');
    const r = (await t.get('SELECT maak_set_clinic_profile(@n, @na, @area, @addr, @ph, @o, @c) AS r',
      { n: name, na: opt(b.name_ar, 160), area: opt(b.area, 160), addr: opt(b.address, 300), ph: opt(b.phone, 40), o: opens, c: closes })).r;
    if (r !== 'ok') throw new HttpError(403, 'Only the clinic’s administrator can change this', { code: 'clinic_admin', ar: 'يغيّر هذا مسؤول العيادة فقط' });
    const cur = await t.get('SELECT fee_first, fee_follow_up FROM clinic WHERE clinic_id = @c', { c: req.user.clinic_id });
    await t.get('SELECT maak_set_clinic(@s, @f1, @f2) AS r', { s: id(b.specialty_id) || null, f1: cur.fee_first, f2: cur.fee_follow_up });
  });

  route('post', '/api/clinic/staff/:id/active', STAFF_ROLES, 'Clinic administrator: deactivate ({active:false}) or reactivate a colleague’s login. Their sessions end at once.', async (req, t) => {
    const r = (await t.get('SELECT maak_set_staff_active(@u, @a) AS r', { u: id(req.params.id), a: (req.body || {}).active === true })).r;
    if (r === 'forbidden') throw new HttpError(403, 'Only the clinic’s administrator can do this, and not for their own login', { code: 'clinic_admin', ar: 'لمسؤول العيادة فقط، وليس لحسابه هو' });
    if (r !== 'ok') throw notFound('Colleague not found', 'الزميل غير موجود');
  });

  route('put', '/api/clinic/settings', STAFF_ROLES, 'Clinic administrator: set the fees (first visit كشف, follow-up إعادة), and the specialty if given.', async (req, t) => {
    const b = req.body || {};
    const sid = b.specialty_id === undefined ? (await t.get('SELECT specialty_id FROM clinic WHERE clinic_id = @c', { c: req.user.clinic_id })).specialty_id : (id(b.specialty_id) || null);
    const f1 = b.fee_first === '' || b.fee_first == null ? null : money(b.fee_first);
    const f2 = b.fee_follow_up === '' || b.fee_follow_up == null ? null : money(b.fee_follow_up);
    const r = (await t.get('SELECT maak_set_clinic(@s, @f1, @f2) AS r', { s: sid, f1, f2 })).r;
    if (r !== 'ok') throw new HttpError(403, 'Only the clinic’s administrator can change this', { code: 'clinic_admin', ar: 'يغيّر هذا مسؤول العيادة فقط' });
  });

  route('put', '/api/clinic/me/specialty', ['doctor'], 'Set my own specialty from the controlled list. Everything that shows it (side bar, template, order list, the patient’s clinic search) reads it live.', async (req, t) => {
    const r = (await t.get('SELECT maak_set_my_specialty(@s) AS r', { s: id((req.body || {}).specialty_id) || null })).r;
    if (r === 'not_found') throw bad('Choose a specialty from the list', 'اختر تخصصًا من القائمة');
    if (r !== 'ok') throw new HttpError(403, 'Only a doctor sets their own specialty', { code: 'forbidden', ar: 'يحدد الطبيب تخصصه بنفسه' });
    return t.get(`SELECT d.specialty_id, s.label, s.label_ar FROM doctor d LEFT JOIN specialty s ON s.specialty_id = d.specialty_id WHERE d.doctor_id = @d`, { d: req.user.doctor_id });
  });

  // ================================================================ my preferences (December 2026)
  // What a doctor sets once (usual appointment length, usual follow-up, favourite complaints, diagnoses,
  // advice, medicines) and what the system notices on its own (the doctor's most used entries, counted
  // from their own finalised consultations). Both feed the consultation screen as one-tap shortcuts.
  const DURATIONS = [10, 15, 20, 30, 45, 60];
  const PREF_DEFAULT = { default_duration: 15, follow_up_days: null, complaints: [], diagnoses: [], advice: [], medicines: [], show_frequent: true };
  const prefsOf = async (t, doctorId) => ({ ...PREF_DEFAULT, ...((await t.get('SELECT * FROM doctor_preference WHERE doctor_id = @d', { d: doctorId })) || {}) });
  async function frequentFor(t, doctorId) {
    const top = (sql) => t.all(sql, { d: doctorId });
    // Only finalised consultations count, and only the last 365 days, so the list follows current habits.
    const recent = `v.doctor_id = @d AND v.status = 'final' AND v.visit_date >= (CURRENT_DATE - 365)::text`;
    return {
      complaints: await top(`SELECT c.complaint AS text, count(*)::int AS n FROM visit v JOIN visit_clinical c ON c.visit_id = v.visit_id
                             WHERE ${recent} AND coalesce(c.complaint, '') <> '' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 8`),
      diagnoses: await top(`SELECT c.diagnosis AS text, count(*)::int AS n FROM visit v JOIN visit_clinical c ON c.visit_id = v.visit_id
                            WHERE ${recent} AND coalesce(c.diagnosis, '') <> '' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 8`),
      medicines: await top(`SELECT x.drug, x.dose, x.route, x.frequency, x.duration, max(x.instructions) AS instructions, count(*)::int AS n
                            FROM visit v JOIN prescription x ON x.visit_id = v.visit_id WHERE ${recent}
                            GROUP BY x.drug, x.dose, x.route, x.frequency, x.duration ORDER BY n DESC, x.drug LIMIT 8`),
      orders: await top(`SELECT o.type_code, o.name, o.body_site, count(*)::int AS n FROM visit v JOIN clinic_order o ON o.visit_id = v.visit_id
                         WHERE ${recent} GROUP BY 1, 2, 3 ORDER BY 4 DESC, 2 LIMIT 8`),
      follow_up_days: (await t.get(`SELECT mode() WITHIN GROUP (ORDER BY (f.due_date::date - v.visit_date::date)) AS d
                                    FROM visit v JOIN follow_up f ON f.visit_id = v.visit_id WHERE ${recent}`, { d: doctorId }))?.d || null,
      durations: await top(`SELECT a.duration_min AS minutes, count(*)::int AS n FROM appointment a
                            WHERE a.doctor_id = @d AND a.status = 'completed' GROUP BY 1 ORDER BY 2 DESC LIMIT 3`),
      visits: (await t.get(`SELECT count(*)::int AS n FROM visit v WHERE ${recent}`, { d: doctorId })).n,
    };
  }
  route('get', '/api/clinic/me/preferences', ['doctor'], 'My preferences and the entries I use most (counted from my own finalised consultations of the last year).', async (req, t) => {
    const prefs = await prefsOf(t, req.user.doctor_id);
    return { prefs, frequent: await frequentFor(t, req.user.doctor_id), durations: DURATIONS };
  });
  const lines = (v, max = 20, len = 200) => [...new Set((Array.isArray(v) ? v : String(v || '').split('\n')).map((x) => str(x, len)).filter(Boolean))].slice(0, max);
  route('put', '/api/clinic/me/preferences', ['doctor'], 'Save my preferences {default_duration, follow_up_days, complaints[], diagnoses[], advice[], medicines[], show_frequent}.', async (req, t) => {
    const b = req.body || {};
    const dur = Number(b.default_duration);
    if (!DURATIONS.includes(dur)) throw bad('Choose an appointment length from the list', 'اختر مدة الموعد من القائمة');
    const fu = b.follow_up_days === '' || b.follow_up_days == null ? null : Number(b.follow_up_days);
    if (fu !== null && !(Number.isInteger(fu) && fu >= 1 && fu <= 365)) throw bad('Follow-up is between 1 and 365 days', 'المتابعة بين يوم و365 يومًا');
    const meds = (Array.isArray(b.medicines) ? b.medicines : []).slice(0, 20).map((m) => ({
      drug: str(m && m.drug, 160), dose: str(m && m.dose, 80), route: str(m && m.route, 40), frequency: str(m && m.frequency, 80),
      duration: str(m && m.duration, 80), instructions: str(m && m.instructions, 200) })).filter((m) => m.drug);
    const row = { d: req.user.doctor_id, dur, fu, c: JSON.stringify(lines(b.complaints)), dx: JSON.stringify(lines(b.diagnoses)),
      a: JSON.stringify(lines(b.advice, 20, 300)), m: JSON.stringify(meds), sf: b.show_frequent !== false };
    await t.run(`INSERT INTO doctor_preference (doctor_id, default_duration, follow_up_days, complaints, diagnoses, advice, medicines, show_frequent, updated_at)
                 VALUES (@d, @dur, @fu, ARRAY(SELECT jsonb_array_elements_text(@c::jsonb)), ARRAY(SELECT jsonb_array_elements_text(@dx::jsonb)),
                         ARRAY(SELECT jsonb_array_elements_text(@a::jsonb)), @m::jsonb, @sf, now())
                 ON CONFLICT (doctor_id) DO UPDATE SET default_duration = EXCLUDED.default_duration, follow_up_days = EXCLUDED.follow_up_days,
                   complaints = EXCLUDED.complaints, diagnoses = EXCLUDED.diagnoses, advice = EXCLUDED.advice, medicines = EXCLUDED.medicines,
                   show_frequent = EXCLUDED.show_frequent, updated_at = now()`, row);
    return prefsOf(t, req.user.doctor_id);
  });
  route('get', '/api/clinic/doctor-durations', STAFF_ROLES, 'Each of my clinic’s doctors’ usual appointment length (minutes), for booking.', async (req, t) => {
    const rows = await t.all(`SELECT d.doctor_id, coalesce(p.default_duration, 15) AS minutes FROM doctor d LEFT JOIN doctor_preference p ON p.doctor_id = d.doctor_id
                              WHERE d.clinic_id = @c`, { c: req.user.clinic_id });
    return Object.fromEntries(rows.map((r) => [r.doctor_id, r.minutes]));
  });

  route('put', '/api/clinic/location', STAFF_ROLES, 'Clinic administrator: move the clinic’s pin on the map {lat, lng} (or clear it with nulls).', async (req, t) => {
    const b = req.body || {};
    const lat = b.lat === null || b.lat === '' ? null : Number(b.lat), lng = b.lng === null || b.lng === '' ? null : Number(b.lng);
    if ((lat !== null && !Number.isFinite(lat)) || (lng !== null && !Number.isFinite(lng))) throw bad('Choose a place on the map', 'اختر مكانًا على الخريطة');
    const r = (await t.get('SELECT maak_set_clinic_location(@lat, @lng) AS r', { lat, lng })).r;
    if (r === 'bad') throw bad('Choose a place on the map', 'اختر مكانًا على الخريطة');
    if (r !== 'ok') throw new HttpError(403, 'Only the clinic’s administrator can change this', { code: 'clinic_admin', ar: 'يغيّر هذا مسؤول العيادة فقط' });
    return t.get('SELECT lat, lng FROM clinic WHERE clinic_id = @c', { c: req.user.clinic_id });
  });

  route('post', '/api/clinic/staff', STAFF_ROLES, 'Clinic administrator: add a doctor or front-desk login {role, name, email, specialty_id, syndicate_no}. The password is shown once.', async (req, t) => {
    const b = req.body || {};
    const email = str(b.email, 160).toLowerCase();
    if (!auth.EMAIL.test(email)) throw bad('Enter a valid email address', 'أدخل بريدًا إلكترونيًا صحيحًا');
    const name = str(b.name, 120);
    if (name.length < 2) throw bad('Enter the full name', 'أدخل الاسم الكامل');
    const password = auth.newPassword();
    const r = (await t.get('SELECT maak_add_staff(@r, @n, @na, @e, @h, @s, @syn) AS r',
      { r: str(b.role), n: name, na: opt(b.name_ar, 120), e: email, h: auth.hashPassword(password), s: id(b.specialty_id) || null, syn: opt(b.syndicate_no, 60) })).r;
    const err = { forbidden: [403, 'Only the clinic’s administrator can add staff', 'يضيف الموظفين مسؤول العيادة فقط'], bad_role: [400, 'Choose doctor or front desk', 'اختر طبيب أو استقبال'],
      email_taken: [409, 'This email already has an account', 'هذا البريد له حساب بالفعل'], missing_syndicate: [400, 'A doctor needs a Medical Syndicate number', 'الطبيب يحتاج رقم عضوية النقابة'] }[r];
    if (err) throw new HttpError(err[0], err[1], { code: r, ar: err[2] });
    return created({ login: { email, password, role: b.role, name } });
  });

  // Nobody resets another account's password (the instructor's rule). This route used to let the clinic
  // administrator give a colleague a new password and read it; it now only says so.
  route('post', '/api/clinic/staff/:id/password', STAFF_ROLES, 'Retired: nobody resets another account’s password. Colleagues use “Forgot password?”; if they cannot, they ask the clinic administrator to authorise it (see /api/clinic/resets).', async () => {
    throw new HttpError(403, 'Nobody resets another account’s password. Your colleague uses “Forgot password?” on the sign-in page, or asks you to authorise a reset.',
      { code: 'own_password', ar: 'لا يعيد أحد ضبط كلمة مرور حساب آخر. يستخدم زميلك "نسيت كلمة المرور؟" في صفحة الدخول، أو يطلب منك اعتماد إعادة الضبط.' });
  });

  // Help requests from this clinic's doctors and front desk who cannot use self-service. The administrator
  // authorises by typing the reference the colleague reads out; the token stays in the colleague's browser.
  route('get', '/api/clinic/resets', STAFF_ROLES, 'Clinic administrator: colleagues asking for a password reset they cannot do themselves (name and time; never a token).', async (req, t) =>
    t.all(`SELECT reset_id, display_name, email, role, ${tsLocal('requested_at')} AS requested_local FROM maak_clinic_resets()`));
  route('post', '/api/clinic/resets/:id/approve', STAFF_ROLES, 'Clinic administrator: authorise a colleague’s reset with the reference they read out: {reference}. Returns no password and no link.', async (req, t) => {
    const r = (await t.get('SELECT maak_clinic_approve_reset(@r, @h) AS r', { r: id(req.params.id), h: sha(normRef((req.body || {}).reference)) })).r;
    if (r === 'forbidden') throw new HttpError(403, 'Only the clinic administrator can authorise this', { code: 'clinic_admin', ar: 'لمسؤول العيادة فقط' });
    if (r === 'not_found') throw notFound('Request not found', 'الطلب غير موجود');
    if (r === 'bad_reference') throw bad('That reference does not match. Ask your colleague to read it again from their screen.', 'المرجع غير مطابق. اطلب من زميلك قراءته مجددًا من شاشته.', 'bad_reference');
    return { ok: true };
  });

  // ================================================================ patients find clinics (US-9.3)
  route('get', '/api/clinics', ['patient'], 'Clinics on Ma’ak, filtered by ?specialty= (a specialty id), with their doctors’ specialties.', async (req, t) => {
    const sid = id(req.query.specialty);
    const clinics = await t.all(`
      SELECT c.clinic_id, c.name, c.name_ar, c.area, c.address, c.phone, c.lat, c.lng, c.facility_type, s.label AS specialty, s.label_ar AS specialty_ar
      FROM clinic c LEFT JOIN specialty s ON s.specialty_id = c.specialty_id
      WHERE @s = 0 OR c.specialty_id = @s OR EXISTS (SELECT 1 FROM doctor d WHERE d.clinic_id = c.clinic_id AND d.specialty_id = @s)
      ORDER BY c.name`, { s: sid });
    const docs = await t.all(`SELECT d.clinic_id, d.name, d.name_ar, s.label AS specialty, s.label_ar AS specialty_ar
                              FROM doctor d LEFT JOIN specialty s ON s.specialty_id = d.specialty_id ORDER BY d.doctor_id`);
    for (const c of clinics) c.doctors = docs.filter((d) => d.clinic_id === c.clinic_id);
    return clinics;
  });

  // ================================================================ passwords (US-7.1, US-7.2, US-7.3)
  // US-7.1 as the instructor allowed it: no email is sent and the front desk is not involved. The reset
  // link is shown on screen ("in production this is emailed"). Only the SHA-256 of the token is stored;
  // it is single-use and expires after 30 minutes. Admin and examiner accounts are never reset this way.
  const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
  // US-7.3: a person who cannot use self-service asks an administrator. The reference is what they read out;
  // only its hash is stored, and the approver must type it, so approving proves they spoke to the requester.
  const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const ESCALATION_MINUTES = 60;
  const normRef = (x) => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const newRef = () => { const b = crypto.randomBytes(6); let r = ''; for (const x of b) r += REF_ALPHABET[x % 32]; return `${r.slice(0, 3)}-${r.slice(3)}`; };

  route('post', '/api/auth/forgot', 'public', 'Forgotten password: {email}. Creates a single-use reset link valid 30 minutes. In this demo the link is shown on screen instead of emailed.', async (req, d) => {
    const email = str((req.body || {}).email, 160).toLowerCase();
    if (!auth.EMAIL.test(email)) throw bad('Enter your email address', 'أدخل بريدك الإلكتروني');
    const out = { ok: true, emailed: false, minutes: RESET_MINUTES };
    await d.tx(async (t) => {
      const u = await t.get(`SELECT user_id, role, deactivated_at FROM user_account WHERE email = @e`, { e: email });
      if (!u || ['admin', 'examiner'].includes(u.role) || u.deactivated_at) return;
      const recent = (await t.get(`SELECT count(*)::int AS n FROM password_reset WHERE user_id = @u AND requested_at > now() - interval '1 hour'`, { u: u.user_id })).n;
      if (recent >= 5) return;
      const token = crypto.randomBytes(32).toString('base64url');
      await t.run(`INSERT INTO password_reset (user_id, token_hash, expires_at) VALUES (@u, @h, now() + make_interval(mins => @m))`,
        { u: u.user_id, h: sha(token), m: RESET_MINUTES });
      if (demo) out.demo_link = `/signin/reset.html#token=${token}`;
    });
    return out; // the same answer whether or not the email exists (apart from the demo link)
  });

  route('post', '/api/auth/escalate', 'public',
    'I cannot use my email: {email}. Returns a reference to read out to the administrator and a token that stays in this browser; the token works only after the administrator types the reference.', async (req, d) => {
      const email = str((req.body || {}).email, 160).toLowerCase();
      if (!auth.EMAIL.test(email)) throw bad('Enter your email address', 'أدخل بريدك الإلكتروني');
      const token = crypto.randomBytes(32).toString('base64url');
      const reference = newRef();
      await d.tx(async (t) => {
        const u = await t.get(`SELECT user_id, role, deactivated_at FROM user_account WHERE email = @e`, { e: email });
        if (!u || ['admin', 'examiner'].includes(u.role) || u.deactivated_at) return;
        const recent = (await t.get(`SELECT count(*)::int AS n FROM password_reset WHERE user_id = @u AND requested_at > now() - interval '1 hour'`, { u: u.user_id })).n;
        if (recent >= 5) return;
        await t.run(`INSERT INTO password_reset (user_id, token_hash, expires_at, via_admin, reference_hash)
                     VALUES (@u, @h, now() + make_interval(mins => @m), true, @rh)`, { u: u.user_id, h: sha(token), m: ESCALATION_MINUTES, rh: sha(normRef(reference)) });
      });
      // The same answer whether or not the account exists: an unknown email simply never gets approved.
      return { reference, token, minutes: ESCALATION_MINUTES };
    });
  route('post', '/api/auth/escalate/status', 'public', 'Has an administrator authorised my request? {token}. Answers waiting, approved or expired; never who or what account.', async (req, d) => {
    const r = await d.get('SELECT approved_at, used_at, expires_at FROM password_reset WHERE token_hash = @h AND via_admin', { h: sha(String((req.body || {}).token || '')) });
    if (r && r.approved_at && !r.used_at && new Date(r.expires_at) > new Date()) return { status: 'approved' };
    if (r && (r.used_at || new Date(r.expires_at) <= new Date())) return { status: 'expired' };
    return { status: 'waiting' };
  });

  route('post', '/api/auth/reset', 'public', 'Set a new password with a reset token: {token, password}. Single use; every session of the account ends.', async (req, d) => {
    const b = req.body || {};
    const pw = String(b.password || '');
    if (pw.length < 8 || pw.length > 200) throw bad('The new password needs at least 8 characters', 'كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف', 'weak_password');
    return d.tx(async (t) => {
      const r = await t.get(`SELECT * FROM password_reset WHERE token_hash = @h FOR UPDATE`, { h: sha(String(b.token || '')) });
      if (!r || r.used_at || new Date(r.expires_at) < new Date()) {
        throw new HttpError(400, 'This reset link has expired or was already used. Ask for a new one.', { code: 'bad_token', ar: 'انتهت صلاحية رابط إعادة التعيين أو استُخدم من قبل. اطلب رابطًا جديدًا.' });
      }
      if (r.via_admin && !r.approved_at) throw new HttpError(409, 'An administrator has not authorised this reset yet', { code: 'awaiting_approval', ar: 'لم يعتمد المسؤول إعادة الضبط بعد' });
      await t.run('UPDATE password_reset SET used_at = now() WHERE reset_id = @r', { r: r.reset_id });
      await t.run('UPDATE password_reset SET used_at = now() WHERE user_id = @u AND used_at IS NULL', { u: r.user_id }); // older links die too
      await t.run('UPDATE user_account SET password_hash = @h WHERE user_id = @u', { h: auth.hashPassword(pw), u: r.user_id });
      await t.run('DELETE FROM user_session WHERE user_id = @u', { u: r.user_id });
      return { ok: true };
    });
  });

  // US-7.3: patients and clinic administrators escalate to the platform administrator.
  const PLATFORM_PENDING = `FROM password_reset r JOIN user_account u ON u.user_id = r.user_id
    WHERE r.via_admin AND r.approved_at IS NULL AND r.used_at IS NULL AND r.expires_at > now() AND u.deactivated_at IS NULL
      AND (u.role = 'patient' OR u.is_clinic_admin)`;
  route('get', '/api/admin/resets', 'admin', 'Patients and clinic administrators asking for a reset they cannot do themselves (name and time; never a token).', async (req, t) =>
    t.all(`SELECT r.reset_id, u.display_name, u.email, u.role, u.is_clinic_admin, ${tsLocal('r.requested_at')} AS requested_local ${PLATFORM_PENDING} ORDER BY r.requested_at`));
  route('post', '/api/admin/resets/:id/approve', 'admin', 'Authorise a reset with the reference the person reads out: {reference}. Returns no password and no link.', async (req, t) => {
    const r = await t.get(`SELECT r.reset_id, r.reference_hash ${PLATFORM_PENDING} AND r.reset_id = @r`, { r: id(req.params.id) });
    if (!r) throw notFound('Request not found', 'الطلب غير موجود');
    if (r.reference_hash !== sha(normRef((req.body || {}).reference))) {
      throw bad('That reference does not match. Ask the person to read it again from their screen.', 'المرجع غير مطابق. اطلب من الشخص قراءته مجددًا من شاشته.', 'bad_reference');
    }
    await t.run('UPDATE password_reset SET approved_at = now(), approved_by = @u WHERE reset_id = @r', { r: r.reset_id, u: req.user.user_id });
    return { ok: true };
  });

  route('get', '/api/admin/audit', 'admin', 'The audit trail: the latest 200 changes to clinical and account data (who, what table, which row, when). Append-only.', async (req, t) =>
    t.all(`SELECT e.event_id, e.action, e.table_name, e.row_id, ${tsLocal('e.at')} AS at_local, u.display_name, u.role
           FROM audit_event e LEFT JOIN user_account u ON u.user_id = e.user_id ORDER BY e.event_id DESC LIMIT 200`));
};
