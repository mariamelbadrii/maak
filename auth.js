'use strict';
// Sign-in and sessions. This is the only code that reads user_account and user_session
// with full rights (like an authentication service); everything after sign-in runs under
// Row Level Security as the user (db.as).
//
// Passwords are hashed with scrypt. A session is a random 256-bit token the browser sends as
// "Authorization: Bearer <token>"; the database stores only its SHA-256.

const crypto = require('crypto');

const SESSION_DAYS = 14;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

// A first password for a patient registered at the front desk, shown once. No 0/O/1/l/I.
function newPassword() {
  const A = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 10; i++) s += A[crypto.randomInt(A.length)];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const DUMMY = hashPassword('timing-equaliser');

async function login(db, email, password) {
  const e = String(email || '').trim().toLowerCase();
  if (!EMAIL.test(e) || !password) return null;
  const u = await db.get('SELECT * FROM user_account WHERE email = @e', { e });
  const ok = checkPassword(password, u ? u.password_hash : DUMMY); // same work whether or not the email exists
  return u && ok && !u.deactivated_at ? u : null; // a deactivated login cannot sign in
}

async function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.run(`INSERT INTO user_session (token_hash, user_id, expires_at)
                VALUES (@h, @u, now() + make_interval(days => @d))`, { h: sha(token), u: userId, d: SESSION_DAYS });
  return token;
}

async function userForToken(db, token) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  return (await db.get(`
    SELECT u.user_id, u.email, u.role, u.display_name, u.clinic_id, u.doctor_id, u.patient_id
    FROM user_session s JOIN user_account u ON u.user_id = s.user_id
    WHERE s.token_hash = @h AND s.expires_at > now() AND u.deactivated_at IS NULL`, { h: sha(token) })) || null;
}

async function endSession(db, token) {
  if (token) await db.run('DELETE FROM user_session WHERE token_hash = @h', { h: sha(token) });
}

// New password for an account; every other session of that account ends.
async function setPassword(db, userId, password, keepToken) {
  await db.run('UPDATE user_account SET password_hash = @h WHERE user_id = @u', { h: hashPassword(password), u: userId });
  await db.run('DELETE FROM user_session WHERE user_id = @u AND token_hash <> @k', { u: userId, k: keepToken ? sha(keepToken) : '' });
}

module.exports = { setPassword, hashPassword, checkPassword, newPassword, login, createSession, userForToken, endSession, EMAIL };
