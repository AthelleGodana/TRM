import bcrypt from 'bcryptjs';
import { systemPrisma as db } from '../config/db.js';

// Email + password sign-in. Organisation admins set a member's password
// (and tell them it); people change their own after signing in. Google
// sign-in keeps working alongside.

export const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128;
const ROUNDS = 12;
// Compared against when the email is unknown, so the response takes the
// same time whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', ROUNDS);

export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    return `Use at least ${MIN_PASSWORD} characters.`;
  }
  if (password.length > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters.`;
  return null;
}

export async function setPassword(userId, password) {
  const hash = await bcrypt.hash(password, ROUNDS);
  await db.user.update({ where: { id: userId }, data: { password: hash, passwordSetAt: new Date() } });
}

export async function clearPassword(userId) {
  await db.user.update({ where: { id: userId }, data: { password: null, passwordSetAt: null } });
}

// The user if the email and password match a password set for email
// sign-in, else null.
export async function verifyEmailPassword(email, password) {
  const user = await db.user.findUnique({ where: { email } });
  const usable = Boolean(user?.passwordSetAt && user.password);
  const ok = await bcrypt.compare(String(password), usable ? user.password : DUMMY_HASH);
  return usable && ok ? user : null;
}

export async function passwordMatches(user, password) {
  if (!user?.passwordSetAt || !user.password) return false;
  return bcrypt.compare(String(password), user.password);
}

// Failed sign-in attempts, counted per email and per client address over a
// 15-minute window (in memory: one API instance).
const WINDOW_MS = 15 * 60 * 1000;
const LIMITS = { email: 5, ip: 30 };
const failures = new Map();

function recent(key) {
  const now = Date.now();
  const list = (failures.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length) failures.set(key, list); else failures.delete(key);
  return list;
}

export function isLockedOut(email, ip) {
  return recent(`e:${email}`).length >= LIMITS.email || recent(`i:${ip}`).length >= LIMITS.ip;
}

export function recordFailure(email, ip) {
  for (const key of [`e:${email}`, `i:${ip}`]) failures.set(key, [...recent(key), Date.now()]);
}

export function clearFailures(email) {
  failures.delete(`e:${email}`);
}

export function resetLockouts() {
  failures.clear();
}
