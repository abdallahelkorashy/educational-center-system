'use strict';
/*
 * Authentication helpers.
 *
 * Passwords: PBKDF2-SHA256 with a random salt, from Node's built-in crypto.
 * The requirements document names bcrypt; bcrypt is a third-party native module
 * that needs a compiler on Windows, so the demo uses the standard-library
 * equivalent. Same property that matters: the database never holds a plain
 * password, and every password has its own salt.
 *
 * Sessions: a signed token in the shape of a JWT (header.payload.signature,
 * HS256, base64url). The frontend sends it back as `Authorization: Bearer ...`.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ITERATIONS = 120000;
const KEY_LENGTH = 32;
const DIGEST = 'sha256';
const TOKEN_TTL_SECONDS = 8 * 60 * 60;

const KEY_FILE = path.join(__dirname, '..', 'data', 'session.key');
let cachedSecret = null;

function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (cachedSecret) return cachedSecret;
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  if (!fs.existsSync(KEY_FILE)) {
    fs.writeFileSync(KEY_FILE, crypto.randomBytes(32).toString('hex'), 'utf8');
  }
  cachedSecret = fs.readFileSync(KEY_FILE, 'utf8').trim();
  return cachedSecret;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(String(password), salt, ITERATIONS, KEY_LENGTH, DIGEST).toString('hex');
  return `pbkdf2$${ITERATIONS}$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  const salt = parts[2];
  const expected = Buffer.from(parts[3], 'hex');
  const actual = crypto.pbkdf2Sync(String(password), salt, iterations, expected.length, DIGEST);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(input) {
  return Buffer.from(String(input).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function sign(data) {
  return base64url(crypto.createHmac('sha256', sessionSecret()).update(data).digest());
}

function createToken(payload) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  // jti names this one session. The server keeps a row per session so that
  // logout can end it: a signed token that is no longer in the session table is
  // refused, which is what makes "sign out" mean something on the server too.
  const body = base64url(JSON.stringify({
    ...payload,
    jti: payload.jti || crypto.randomUUID(),
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  }));
  const unsigned = `${header}.${body}`;
  return `${unsigned}.${sign(unsigned)}`;
}

function readToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const unsigned = `${parts[0]}.${parts[1]}`;
  const expected = sign(unsigned);
  const given = Buffer.from(parts[2]);
  const want = Buffer.from(expected);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
  let payload;
  try {
    payload = JSON.parse(fromBase64url(parts[1]));
  } catch {
    return null;
  }
  if (!payload.exp || payload.exp * 1000 < Date.now()) return null;
  return payload;
}

module.exports = { hashPassword, verifyPassword, createToken, readToken, TOKEN_TTL_SECONDS };

