'use strict';
// Local-time date helpers. Everything is stored as local clinic time strings.
// Clinic time is Cairo unless the host says otherwise (Render runs in UTC).
if (!process.env.TZ) process.env.TZ = 'Africa/Cairo';

const pad = (n) => String(n).padStart(2, '0');

function ymd(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function stamp(d = new Date()) {
  return `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
}

module.exports = { ymd, stamp, addDays, pad };
