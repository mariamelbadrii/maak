'use strict';
// Logins and sessions. Passwords are hashed with scrypt; a session is a random
// 256-bit token sent by the browser as "Authorization: Bearer <token>".

const crypto = require('crypto');
const { stamp } = require('./time');

const SESSION_DAYS = 14;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(password), salt, 32);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

function checkPassword(password, stored) {
  const [alg, saltHex, keyHex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 32);
  return crypto.timingSafeEqual(key, Buffer.from(keyHex, 'hex'));
}

// Patients sign in with phone number + a 6-digit PIN the clinic gives them.
function newPin() {
  return String(crypto.randomInt(0, 1e6)).padStart(6, '0');
}

const digits = (s) => String(s || '').replace(/\D/g, '');

async function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
  await db.run('INSERT INTO user_session (token, user_id, created_at, expires_at) VALUES (@t, @u, @c, @e)',
    { t: token, u: userId, c: stamp(), e: stamp(expires) });
  return token;
}

async function userForToken(db, token) {
  if (!token) return null;
  return (await db.get(`
    SELECT u.user_id, u.username, u.role, u.display_name, u.clinic_id, u.doctor_id, u.patient_id
    FROM user_session s JOIN user_account u ON u.user_id = s.user_id
    WHERE s.token = @t AND s.expires_at > @now
  `, { t: token, now: stamp() })) || null;
}

async function loginStaff(db, username, password) {
  const u = await db.get(`SELECT * FROM user_account WHERE lower(username) = lower(@n) AND role <> 'patient'`, { n: String(username || '').trim() });
  return u && checkPassword(password, u.password_hash) ? u : null;
}

async function loginPatient(db, phone, pin) {
  const d = digits(phone);
  if (d.length < 6) return null;
  const rows = await db.all(`
    SELECT u.* FROM user_account u JOIN patient p ON p.patient_id = u.patient_id
    WHERE u.role = 'patient' AND regexp_replace(p.phone, '\\D', '', 'g') = @d
  `, { d });
  return rows.find((u) => checkPassword(String(pin || '').trim(), u.password_hash)) || null;
}

// Creates (or resets) the login of a patient. Returns the new PIN — shown once.
async function issuePatientPin(db, patient, pin = newPin()) {
  const hash = hashPassword(pin);
  await db.run(`
    INSERT INTO user_account (username, password_hash, role, display_name, patient_id)
    VALUES (@u, @h, 'patient', @n, @p)
    ON CONFLICT (patient_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, display_name = EXCLUDED.display_name
  `, { u: `patient-${patient.patient_id}`, h: hash, n: patient.name, p: patient.patient_id });
  return pin;
}

module.exports = { hashPassword, checkPassword, newPin, createSession, userForToken, loginStaff, loginPatient, issuePatientPin, digits };
