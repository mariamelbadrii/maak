'use strict';
// /db — a read-only database explorer for the examiner.
// Sign-in: HTTP Basic with an account whose role is 'examiner'.
// Every query runs inside a READ ONLY transaction, so nothing can be changed
// from here except the explicit "Reset demo data" action.

const express = require('express');
const auth = require('./auth');

const HIDDEN = { user_session: ['token_hash'], user_account: ['password_hash'] }; // never print secrets

function router(db, { onReset }) {
  const r = express.Router();

  r.use(async (req, res, next) => {
    const h = req.get('authorization') || '';
    if (h.startsWith('Basic ')) {
      const [u, ...p] = Buffer.from(h.slice(6), 'base64').toString().split(':');
      const user = await auth.login(db, u, p.join(':'));
      if (user && user.role === 'examiner') return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="Ma\'ak database (examiner)", charset="UTF-8"');
    res.status(401).type('html').send(`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/shared.css">
      <body style="padding:40px"><h1>Database explorer</h1><p style="margin-top:10px">Sign in as <code>examiner@maak.example</code>. The password is on the <a href="/">home page</a>.</p>
      <p><a class="btn" href="/db">Try again</a></p></body>`);
  });

  const tables = async () => db.all(`
    SELECT t.table_name AS name,
           (SELECT json_agg(json_build_object('name', c.column_name, 'type', c.data_type, 'nullable', c.is_nullable = 'YES') ORDER BY c.ordinal_position)
              FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = t.table_name) AS columns
    FROM information_schema.tables t
    WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
    ORDER BY array_position(ARRAY['clinic','doctor','patient','patient_profile','appointment','visit','visit_clinical','visit_private_note',
                                  'prescription','follow_up','access_code','code_attempt','access_request','access_grant','access_log',
                                  'user_account','user_session','maak_meta']::text[], t.table_name::text), t.table_name`);

  const keys = async () => db.all(`
    SELECT tc.table_name AS tbl, kcu.column_name AS col, tc.constraint_type AS kind,
           ccu.table_name AS ref_table, ccu.column_name AS ref_col
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
    LEFT JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND tc.constraint_type = 'FOREIGN KEY'
    WHERE tc.table_schema = 'public' AND tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY')`);

  r.get('/api/schema', async (req, res) => {
    const [t, k] = await Promise.all([tables(), keys()]);
    for (const tb of t) {
      tb.rows = (await db.get(`SELECT COUNT(*)::int AS n FROM "${tb.name}"`)).n;
      for (const c of tb.columns || []) {
        c.pk = k.some((x) => x.tbl === tb.name && x.col === c.name && x.kind === 'PRIMARY KEY');
        const fk = k.find((x) => x.tbl === tb.name && x.col === c.name && x.kind === 'FOREIGN KEY');
        c.fk = fk ? `${fk.ref_table}.${fk.ref_col}` : null;
      }
    }
    res.json({ engine: db.engine, tables: t });
  });

  r.get('/api/table/:name', async (req, res) => {
    const t = (await tables()).find((x) => x.name === req.params.name);
    if (!t) return res.status(404).json({ error: 'No such table' });
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const pk = t.columns[0].name;
    const rows = await db.all(`SELECT * FROM "${t.name}" ORDER BY 1 LIMIT ${limit} OFFSET ${offset}`);
    for (const row of rows) for (const col of HIDDEN[t.name] || []) row[col] = '•••• hidden';
    res.json({ name: t.name, pk, limit, offset, total: (await db.get(`SELECT COUNT(*)::int AS n FROM "${t.name}"`)).n, rows });
  });

  r.post('/api/query', express.json(), async (req, res) => {
    const sql = String((req.body && req.body.sql) || '').trim().replace(/;\s*$/, '');
    if (!sql) return res.status(400).json({ error: 'Type a query' });
    if (sql.includes(';')) return res.status(400).json({ error: 'One statement at a time' });
    if (/\buser_session\b|password_hash/i.test(sql)) return res.status(400).json({ error: 'Passwords and session tokens are not shown here' });
    try {
      const out = await db.readOnly(sql, req.body.as_user);
      const rows = (out.rows || []).slice(0, 500);
      res.json({ rows, fields: (out.fields || []).map((f) => f.name), truncated: (out.rows || []).length > 500 });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  r.get('/api/users', async (req, res) => {
    res.json(await db.all(`SELECT user_id, email, role, display_name FROM user_account WHERE role <> 'examiner' ORDER BY user_id`));
  });

  r.post('/api/reset', async (req, res) => {
    await onReset();
    res.json({ ok: true });
  });

  r.get(['/', ''], (req, res) => res.type('html').send(PAGE));
  return r;
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ma'ak — Database</title><link rel="icon" href="/patient/icons/icon-192.png"><link rel="stylesheet" href="/shared.css">
<style>
  body{padding:0} .top{display:flex;align-items:center;gap:18px;padding:14px 24px;border-bottom:1px solid var(--line);background:var(--surface-2)}
  .wrap{display:grid;grid-template-columns:270px 1fr;min-height:calc(100vh - 63px)} .side{border-right:1px solid var(--line);padding:16px 10px;overflow:auto}
  .side button{display:flex;width:100%;justify-content:space-between;gap:8px;padding:9px 12px;border:0;background:none;border-radius:8px;cursor:pointer;font-size:15px;text-align:left}
  .side button:hover{background:rgba(0,0,0,.04)} .side button[aria-current]{background:var(--surface);box-shadow:var(--shadow);color:var(--teal-ink);font-weight:600}
  .side .grp{font-size:13px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;padding:14px 12px 6px} main{padding:22px 26px;min-width:0}
  .cols{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 18px} .col{font-size:13px;padding:4px 10px;border-radius:8px;background:var(--surface);border:1px solid var(--line)}
  .col b{font-weight:600} .col .k{color:var(--teal);font-weight:700} .col .f{color:#7a4c0c}
  .grid{overflow:auto;max-height:62vh;border:1px solid var(--line);border-radius:12px;background:var(--surface)}
  table{border-collapse:collapse;font-size:14px;min-width:100%} th,td{padding:7px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;max-width:360px}
  th{position:sticky;top:0;background:var(--surface-2);font-size:13px;white-space:nowrap} td{white-space:pre-wrap;word-break:break-word} td.null{color:#a0a8aa;font-style:italic}
  textarea{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px;min-height:90px} .bar{display:flex;gap:10px;align-items:center;margin:10px 0}
</style></head><body>
<div class="top"><a class="brand" href="/"><span class="mark">معك</span><span>Ma'ak</span></a><strong>Database explorer</strong>
  <span class="muted small" id="eng"></span><span class="spacer"></span>
  <button class="btn" id="reset">Reset demo data</button></div>
<div class="wrap"><nav class="side" id="side"></nav><main id="main"></main></div>
<script>
const $=(s)=>document.querySelector(s); const esc=(v)=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ER=['clinic','doctor','patient','patient_profile','appointment','visit','visit_clinical','visit_private_note','prescription','follow_up','access_code','access_request','access_grant'];
let schema, users=[];
async function j(u,o){const r=await fetch(u,o);const d=await r.json();if(!r.ok)throw new Error(d.error||r.status);return d}
function grid(rows,fields){fields=fields||(rows[0]?Object.keys(rows[0]):[]);if(!rows.length)return '<p class="muted" style="padding:14px">No rows.</p>';
  return '<div class="grid"><table><thead><tr>'+fields.map(f=>'<th>'+esc(f)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+fields.map(f=>r[f]===null||r[f]===undefined?'<td class="null">null</td>':'<td dir="auto">'+esc(typeof r[f]==='object'?JSON.stringify(r[f]):r[f])+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'}
function side(cur){const it=(t)=>'<button data-t="'+t.name+'" '+(cur===t.name?'aria-current="true"':'')+'><span>'+t.name+'</span><span class="muted">'+t.rows+'</span></button>';
  $('#side').innerHTML='<button data-t="" '+(!cur?'aria-current="true"':'')+'><span>Overview &amp; SQL</span></button><div class="grp">ER diagram entities</div>'+schema.tables.filter(t=>ER.includes(t.name)).map(it).join('')+
  '<div class="grp">System tables</div>'+schema.tables.filter(t=>!ER.includes(t.name)).map(it).join('');
  document.querySelectorAll('#side [data-t]').forEach(b=>b.onclick=()=>show(b.dataset.t))}
function cols(t){return '<div class="cols">'+t.columns.map(c=>'<span class="col">'+(c.pk?'<span class="k">PK </span>':'')+'<b>'+esc(c.name)+'</b> <span class="muted">'+esc(c.type)+'</span>'+(c.fk?' <span class="f">→ '+esc(c.fk)+'</span>':'')+'</span>').join('')+'</div>'}
async function show(name,offset=0){side(name);location.hash=name;
  if(!name){$('#main').innerHTML='<h1 style="font-size:24px">Overview</h1><p class="muted" style="margin:6px 0 16px">'+schema.tables.length+' tables. Click one on the left to browse it. PK = primary key, → = foreign key.</p>'+
    schema.tables.map(t=>'<h3 style="margin-top:14px">'+t.name+' <span class="muted small">'+t.rows+' rows</span></h3>'+cols(t)).join('')+
    '<h2 style="margin-top:26px">Run a read-only query</h2><label for="sql" class="small">SQL</label><textarea id="sql">SELECT v.visit_id, v.visit_date, c.name AS clinic, v.shareable_summary, n.note AS private_note\\nFROM visit v JOIN clinic c USING (clinic_id) LEFT JOIN visit_private_note n USING (visit_id)\\nWHERE v.patient_id = 1 ORDER BY v.visit_date DESC</textarea><div class="bar"><label for="as" class="small">Run as</label><select id="as" style="max-width:340px"><option value="">Database owner (sees everything)</option>'+users.map(u=>'<option value="'+u.user_id+'">'+esc(u.display_name+' — '+u.role)+'</option>').join('')+'</select><button class="btn primary" id="run">Run</button><span class="muted small">READ ONLY transaction. “Run as” applies the same Row Level Security the app uses — try Dr. Hesham (Shams) on the query above.</span></div><div id="out"></div>';
    $('#run').onclick=async()=>{try{const d=await j('/db/api/query',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sql:$('#sql').value,as_user:$('#as').value})});$('#out').innerHTML='<p class="small muted">'+d.rows.length+' rows'+(d.truncated?' (first 500)':'')+'</p>'+grid(d.rows,d.fields)}catch(e){$('#out').innerHTML='<p class="error-text">'+esc(e.message)+'</p>'}};return}
  const t=schema.tables.find(x=>x.name===name);const d=await j('/db/api/table/'+name+'?offset='+offset);
  $('#main').innerHTML='<h1 style="font-size:24px">'+esc(name)+'</h1>'+cols(t)+'<div class="bar"><span class="muted small">Rows '+(d.total?offset+1:0)+'–'+(offset+d.rows.length)+' of '+d.total+'</span><span class="spacer"></span>'+
    (offset>0?'<button class="btn" id="prev">Previous</button>':'')+(offset+d.limit<d.total?'<button class="btn" id="next">Next</button>':'')+'</div>'+grid(d.rows);
  $('#prev')&&($('#prev').onclick=()=>show(name,offset-d.limit));$('#next')&&($('#next').onclick=()=>show(name,offset+d.limit))}
async function load(){schema=await j('/db/api/schema');users=await j('/db/api/users');$('#eng').textContent=schema.engine==='postgres'?'PostgreSQL':'PostgreSQL (embedded, PGlite)';show(decodeURIComponent(location.hash.slice(1)))}
$('#reset').onclick=async()=>{if(!confirm('Reset all data to the demo starting point? Everything entered since will be lost.'))return;await j('/db/api/reset',{method:'POST'});await load();alert('Demo data reset.')};
load();
</script></body></html>`;

module.exports = { router };
