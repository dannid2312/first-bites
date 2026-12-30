import { HttpError, json } from "./http.js";

/*
 * Passwords never reach the server. The browser stretches the password with
 * PBKDF2 (600,000 rounds, see public/password.js) and sends the 256-bit result.
 * We store a salted hash of that. The slow part runs in the browser because the
 * Workers Free plan allows only 10 ms of CPU time per request.
 */

const SESSION_DAYS = 30;
const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60;
const WINDOW_SECONDS = 15 * 60;
const MAX_FAILED_LOGINS = 10; // per username, per window
const MAX_REGISTRATIONS = 10; // per IP address, per window

const STARTER_MENUS = [
  ["Chicken, Broccoli & White Rice Bowl", "Mince", ["Chicken", "Broccoli", "White Rice", "Canola Oil"]],
  ["Salmon, Zucchini & Oat Porridge", "Puree", ["Salmon", "Zucchini", "Oat", "Salmon Oil"]],
  ["Banana & Ricotta Finger Strips", "Finger Food", ["Banana", "Ricotta"]],
];

const encoder = new TextEncoder();
const nowSeconds = () => Math.floor(Date.now() / 1000);
const toHex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const randomHex = length => toHex(crypto.getRandomValues(new Uint8Array(length)));

async function sha256Hex(text) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text))));
}

function equalHex(a, b) {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y);
}

function readKey(value) {
  const key = String(value || "");
  if (!/^[0-9a-f]{64}$/.test(key)) throw new HttpError(400, "Enter your password.");
  return key;
}

function readCredentials(data) {
  const username = String(data.username || "").trim().toLowerCase();
  const isUsername = /^[a-z0-9._-]{3,30}$/.test(username);
  const isEmail = username.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username);
  if (!isUsername && !isEmail) {
    throw new HttpError(400, "Use an email address, or a username of 3 to 30 letters, numbers, dots, dashes or underscores.");
  }
  return { username, key: readKey(data.password_key) };
}

const passwordHash = (salt, key) => sha256Hex(`${salt}:${key}`);

// Returns the user when the key is right. Failed tries count towards the limit.
async function checkPassword(db, username, key, wrongMessage) {
  const attemptKey = `login:${username}`;
  if ((await countAttempts(db, attemptKey)) >= MAX_FAILED_LOGINS) {
    throw new HttpError(429, "Too many failed attempts. Try again in 15 minutes.");
  }

  const user = await db
    .prepare("SELECT id, salt, password_hash FROM users WHERE email = ?")
    .bind(username)
    .first();
  const actual = await passwordHash(user?.salt ?? "", key);
  if (!user || !equalHex(actual, user.password_hash)) {
    await recordAttempt(db, attemptKey);
    throw new HttpError(400, wrongMessage);
  }

  await db.prepare("DELETE FROM attempts WHERE key = ?").bind(attemptKey).run();
  return user;
}

async function countAttempts(db, key) {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM attempts WHERE key = ? AND at > ?")
    .bind(key, nowSeconds() - WINDOW_SECONDS)
    .first();
  return row.n;
}

async function recordAttempt(db, key) {
  const now = nowSeconds();
  await db.batch([
    db.prepare("DELETE FROM attempts WHERE at <= ?").bind(now - WINDOW_SECONDS),
    db.prepare("INSERT INTO attempts (key, at) VALUES (?, ?)").bind(key, now),
  ]);
}

function sessionCookie(url, token, maxAge) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function sessionToken(request) {
  const match = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)session=([0-9a-f]{64})(?:;|$)/);
  return match ? match[1] : null;
}

async function startSession(db, url, userId, status, message) {
  const token = randomHex(32);
  const now = nowSeconds();
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    db
      .prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256Hex(token), userId, now + SESSION_SECONDS),
  ]);
  return json({ status: "ok", message }, status, {
    "Set-Cookie": sessionCookie(url, token, SESSION_SECONDS),
  });
}

export async function sessionUser(request, db) {
  const token = sessionToken(request);
  if (!token) return null;
  return db
    .prepare(
      `SELECT users.id, users.email AS username FROM sessions
       JOIN users ON users.id = sessions.user_id
       WHERE sessions.token_hash = ? AND sessions.expires_at > ?`
    )
    .bind(await sha256Hex(token), nowSeconds())
    .first();
}

export async function register({ request, db, url, body }) {
  const { username, key } = readCredentials(await body());

  const ipKey = `register:${await sha256Hex(request.headers.get("CF-Connecting-IP") || "local")}`;
  if ((await countAttempts(db, ipKey)) >= MAX_REGISTRATIONS) {
    throw new HttpError(429, "Too many new accounts from this network. Try again in 15 minutes.");
  }
  await recordAttempt(db, ipKey);

  const salt = randomHex(16);
  const createdAt = new Date().toISOString();
  const user = await db
    .prepare(
      `INSERT INTO users (email, salt, password_hash, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (email) DO NOTHING RETURNING id`
    )
    .bind(username, salt, await passwordHash(salt, key), createdAt)
    .first();
  if (!user) throw new HttpError(409, "That username is already taken.");

  await db.batch([
    db.prepare("INSERT INTO baby_profile (user_id) VALUES (?)").bind(user.id),
    ...STARTER_MENUS.map(([title, texture, components]) =>
      db
        .prepare(
          `INSERT INTO future_menus (user_id, menu_title, texture, components_json, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .bind(user.id, title, texture, JSON.stringify(components), createdAt)
    ),
  ]);
  return startSession(db, url, user.id, 201, "Account created.");
}

export async function login({ db, url, body }) {
  const { username, key } = readCredentials(await body());
  const user = await checkPassword(db, username, key, "Wrong username or password.");
  return startSession(db, url, user.id, 200, "Signed in.");
}

export async function changePassword({ db, url, user, body }) {
  const data = await body();
  const newKey = readKey(data.new_password_key);
  await checkPassword(db, user.username, readKey(data.password_key), "Your current password is wrong.");

  // Sign out every device, then start a fresh session for this one.
  const salt = randomHex(16);
  await db.batch([
    db
      .prepare("UPDATE users SET salt = ?, password_hash = ? WHERE id = ?")
      .bind(salt, await passwordHash(salt, newKey), user.id),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
  ]);
  return startSession(db, url, user.id, 200, "Password changed. Other devices were signed out.");
}

export async function logout({ request, db, url }) {
  const token = sessionToken(request);
  if (token) {
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  }
  return json({ status: "ok", message: "Signed out." }, 200, {
    "Set-Cookie": sessionCookie(url, "", 0),
  });
}
