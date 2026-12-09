import { systemPrisma as db } from '../config/db.js';
import { env } from '../config/env.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { verifyGoogleIdToken } from '../services/google.service.js';
import { signInWithGoogle, resolveSignInOutcome } from '../services/signin.service.js';
import { activeMemberships } from '../services/membership.service.js';
import {
  clearFailures, isLockedOut, passwordMatches, passwordProblem, recordFailure, setPassword, verifyEmailPassword,
} from '../services/password.service.js';
import {
  REFRESH_COOKIE, clearRefreshCookie, describeSession, issueSession, membershipForRefresh,
  revokeFamily, rotateRefreshToken, signOnboardingToken, SessionError, superAdminMembership,
} from '../services/session.service.js';

const OUTCOME_ERRORS = {
  ORG_PENDING: 'Your organisation is awaiting approval by the Transtrack team. You can sign in once it is approved.',
  ORG_SUSPENDED: 'Your organisation has been suspended. Contact your administrator.',
};

// Outcomes without an organisation session. The onboarding token lets the
// person request access (again, or elsewhere) or register an organisation.
const ONBOARDING_OUTCOMES = ['NEEDS_ONBOARDING', 'ACCESS_PENDING', 'ACCESS_REJECTED'];

// Turns a sign-in outcome into { status, httpStatus, body }. A refresh
// cookie is set only for a successful session.
export async function respondToOutcome(res, outcome) {
  if (outcome.status === 'PLATFORM' || outcome.status === 'ACTIVE') {
    const { accessToken, session } = await issueSession(res, outcome);
    return { status: 'ACTIVE', httpStatus: 200, body: { status: 'ACTIVE', accessToken, session } };
  }
  if (ONBOARDING_OUTCOMES.includes(outcome.status)) {
    return {
      status: outcome.status,
      httpStatus: 200,
      body: {
        status: outcome.status,
        onboardingToken: signOnboardingToken(outcome.user.id),
        user: { name: outcome.user.name, email: outcome.user.email, picture: outcome.user.picture },
        ...(outcome.organizations ? { organizations: outcome.organizations } : {}),
      },
    };
  }
  return {
    status: outcome.status,
    httpStatus: 403,
    body: { status: outcome.status, code: outcome.status, error: OUTCOME_ERRORS[outcome.status] },
  };
}

async function completeGoogleSignIn(res, credential) {
  const profile = await verifyGoogleIdToken(credential);
  return respondToOutcome(res, await signInWithGoogle(profile));
}

// POST /auth/google — { credential } from Google Identity Services (popup / One Tap).
export const googleSignIn = asyncHandler(async (req, res) => {
  const result = await completeGoogleSignIn(res, req.body?.credential);
  res.status(result.httpStatus).json(result.body);
});

// POST /auth/google/redirect — Google's redirect-mode form post, used where
// popups are unreliable (e.g. an installed iOS PWA). Google sets a
// g_csrf_token cookie and posts the same value; both must match.
export const googleRedirect = asyncHandler(async (req, res) => {
  const cookieToken = req.cookies?.g_csrf_token;
  if (!cookieToken || cookieToken !== req.body?.g_csrf_token) {
    return res.redirect(303, `${env.clientUrl}/login?error=CSRF`);
  }
  try {
    const result = await completeGoogleSignIn(res, req.body?.credential);
    if (result.status === 'ACTIVE') return res.redirect(303, `${env.clientUrl}/auth/callback`);
    if (ONBOARDING_OUTCOMES.includes(result.status)) {
      // The fragment never reaches a server or logs.
      const fragment = `token=${encodeURIComponent(result.body.onboardingToken)}&status=${result.status}`;
      return res.redirect(303, `${env.clientUrl}/onboarding#${fragment}`);
    }
    return res.redirect(303, `${env.clientUrl}/login?error=${result.status}`);
  } catch (err) {
    if (err.status === 401) return res.redirect(303, `${env.clientUrl}/login?error=GOOGLE`);
    throw err;
  }
});

// Cookie-authenticated endpoints also require this header. Cross-site forms
// cannot send custom headers, which adds CSRF protection on top of SameSite.
export function requireAppHeader(req, res, next) {
  if (req.get('X-Transtrack-Request') !== '1') {
    return res.status(403).json({ error: 'Missing request header.' });
  }
  next();
}

function sendSessionError(res, err) {
  clearRefreshCookie(res);
  return res.status(err.status).json({ error: err.message, code: err.code });
}

// POST /auth/refresh — rotates the refresh cookie and returns a new access token.
export const refresh = asyncHandler(async (req, res) => {
  try {
    const record = await rotateRefreshToken(req.cookies?.[REFRESH_COOKIE]);
    const membership = await membershipForRefresh(record);
    const result = await issueSession(res, { user: record.user, membership, familyId: record.familyId });
    res.json(result);
  } catch (err) {
    if (err instanceof SessionError) return sendSessionError(res, err);
    throw err;
  }
});

// POST /auth/switch-org — { organizationId }. The requested organisation is
// only used after checking the caller's own active memberships; data
// queries never take an organisation from the request. Super admins can
// open any organisation (as its admin), and { organizationId: null }
// takes them back to the platform console.
export const switchOrganization = asyncHandler(async (req, res) => {
  const raw = req.body?.organizationId;
  let membership;
  if (req.user.superAdmin) {
    membership = raw == null ? null : await superAdminMembership(Number(raw));
    if (raw != null && !membership) return res.status(404).json({ error: 'Organisation not found.' });
  } else {
    const organizationId = Number(raw);
    membership = (await activeMemberships(req.user.id)).find((m) => m.organizationId === organizationId);
    if (!membership) return res.status(404).json({ error: 'Organisation not found.' });
  }

  try {
    const record = await rotateRefreshToken(req.cookies?.[REFRESH_COOKIE]);
    if (record.userId !== req.user.id) throw new SessionError('Session mismatch.');
    const user = await db.user.findUnique({ where: { id: req.user.id } });
    res.json(await issueSession(res, { user, membership, familyId: record.familyId }));
  } catch (err) {
    if (err instanceof SessionError) return sendSessionError(res, err);
    throw err;
  }
});

// POST /auth/logout — revokes every refresh token from this sign-in.
export const logout = asyncHandler(async (req, res) => {
  const value = req.cookies?.[REFRESH_COOKIE];
  if (value) {
    const record = await rotateRefreshToken(value).catch(() => null);
    if (record) await revokeFamily(record.familyId);
  }
  clearRefreshCookie(res);
  res.json({ message: 'Signed out.' });
});

// GET /auth/me — the current session description.
export const me = asyncHandler(async (req, res) => {
  const user = await db.user.findUnique({ where: { id: req.user.id } });
  let membership;
  if (req.user.superAdmin) {
    membership = req.user.organizationId == null ? null : await superAdminMembership(req.user.organizationId);
  } else {
    membership = (await activeMemberships(req.user.id)).find((m) => m.organizationId === req.user.organizationId);
  }
  res.json({ session: await describeSession(user, membership) });
});

// ── Development-only demo login ───────────────────────────────────────
// Lets developers sign in as seeded demo users without a Google client.
// Hidden (404) unless DEV_LOGIN=true outside production, and limited to
// @demo.transtrack.local accounts, so it can never reach a real account.
export const DEMO_EMAIL_DOMAIN = '@demo.transtrack.local';
const devLoginEnabled = () => env.devLogin && env.nodeEnv !== 'production';

export function requireDevLogin(req, res, next) {
  if (!devLoginEnabled()) return res.status(404).json({ error: `Route ${req.method} ${req.originalUrl} not found.` });
  next();
}

// GET /auth/dev-accounts — the seeded demo users to choose from.
export const listDevAccounts = asyncHandler(async (req, res) => {
  const users = await db.user.findMany({
    where: { email: { endsWith: DEMO_EMAIL_DOMAIN } },
    include: { memberships: { include: { organization: { select: { name: true, status: true } } } } },
    orderBy: { email: 'asc' },
  });
  res.json({
    accounts: users.map((u) => ({
      email: u.email,
      name: u.name || `${u.firstName} ${u.lastName}`.trim(),
      superAdmin: u.isSuperAdmin,
      memberships: u.memberships.map((m) => ({ organization: m.organization.name, role: m.role })),
    })),
  });
});

// POST /auth/dev-login — { email } of a demo user. Same session handling
// (cookie, rotation, pending/suspended checks) as Google sign-in.
export const devLogin = asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!email.endsWith(DEMO_EMAIL_DOMAIN)) {
    return res.status(403).json({ error: 'Only demo accounts can use development sign-in.' });
  }
  const user = await db.user.findUnique({ where: { email } });
  if (!user) return res.status(404).json({ error: 'Demo account not found. Run npm run db:seed.' });
  const result = await respondToOutcome(res, await resolveSignInOutcome(user));
  res.status(result.httpStatus).json(result.body);
});

// ── Demo-account sign-in (for presentations) ──────────────────────────
// DEMO_LOGIN=true lets anyone sign in to the Demo Academy demo accounts by
// typing the email, including in production. Only @demo.transtrack.local
// users whose every membership is in the demo organisation qualify: never
// a real account, a super admin or a member of another organisation.
// With DEV_LOGIN on (development), every demo account qualifies.
export const DEMO_ORG_SLUG = 'demo-academy';
const demoLoginAllowed = () => env.demoLogin || devLoginEnabled();

export function requireDemoLogin(req, res, next) {
  if (!demoLoginAllowed()) return res.status(404).json({ error: `Route ${req.method} ${req.originalUrl} not found.` });
  next();
}

// The users demo sign-in may use, with their memberships.
async function demoAccounts(where = {}) {
  const users = await db.user.findMany({
    where: { ...where, email: { ...(where.email || {}), endsWith: DEMO_EMAIL_DOMAIN } },
    include: { memberships: { include: { organization: { select: { name: true, slug: true } } } } },
    orderBy: { email: 'asc' },
  });
  if (devLoginEnabled()) return users;
  return users.filter((u) => !u.isSuperAdmin && u.memberships.length > 0
    && u.memberships.every((m) => m.organization.slug === DEMO_ORG_SLUG));
}

// GET /auth/demo-accounts — the accounts the sign-in page suggests.
export const listDemoAccounts = asyncHandler(async (req, res) => {
  const users = await demoAccounts();
  res.json({
    accounts: users.map((u) => ({
      email: u.email,
      name: u.name || `${u.firstName} ${u.lastName}`.trim(),
      superAdmin: u.isSuperAdmin,
      memberships: u.memberships.map((m) => ({ organization: m.organization.name, role: m.role })),
    })),
  });
});

// POST /auth/demo-login — { email } of a demo account; just the part before
// the @ also works. Same session handling as Google sign-in.
export const demoLogin = asyncHandler(async (req, res) => {
  let email = String(req.body?.email || '').trim().toLowerCase();
  if (email && !email.includes('@')) email += DEMO_EMAIL_DOMAIN;
  if (!email.endsWith(DEMO_EMAIL_DOMAIN)) {
    return res.status(403).json({ error: 'Only demo accounts can sign in this way. Use Google for your own account.' });
  }
  const [user] = await demoAccounts({ email: { equals: email } });
  if (!user) return res.status(404).json({ error: 'No demo account with that email.' });
  const result = await respondToOutcome(res, await resolveSignInOutcome(user));
  res.status(result.httpStatus).json(result.body);
});

// ── Email + password sign-in ──────────────────────────────────────────
// Passwords are set by an organisation admin (People & Access) or by the
// user. Same outcomes and session handling as Google sign-in. Repeated
// failures for an email or client address are refused for 15 minutes.
const clientAddress = (req) => req.get('CF-Connecting-IP') || req.ip;
const WRONG = 'That email and password do not match.';

// POST /auth/password-login — { email, password }
export const passwordLogin = asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = req.body?.password;
  if (!email || !password) return res.status(400).json({ error: 'Enter your email and password.' });
  const ip = clientAddress(req);
  if (isLockedOut(email, ip)) {
    return res.status(429).json({ error: 'Too many attempts. Wait 15 minutes, or sign in with Google.' });
  }
  const user = await verifyEmailPassword(email, password);
  if (!user) {
    recordFailure(email, ip);
    return res.status(401).json({ error: WRONG });
  }
  clearFailures(email);
  const result = await respondToOutcome(res, await resolveSignInOutcome(user));
  res.status(result.httpStatus).json(result.body);
});

// PUT /auth/password — { currentPassword?, newPassword }. The signed-in
// user sets or changes their own password. Changing an existing password
// needs the current one.
export const changeOwnPassword = asyncHandler(async (req, res) => {
  const user = await db.user.findUnique({ where: { id: req.user.id } });
  const problem = passwordProblem(req.body?.newPassword);
  if (problem) return res.status(400).json({ error: problem });
  if (user.passwordSetAt && !(await passwordMatches(user, req.body?.currentPassword))) {
    return res.status(400).json({ error: 'Your current password is not right.' });
  }
  await setPassword(user.id, req.body.newPassword);
  res.json({ message: 'Password saved. You can now sign in with your email and this password.' });
});

// GET /auth/config — public settings the sign-in page needs.
export const publicConfig = (req, res) => {
  res.json({
    googleClientId: env.googleClientId,
    legacyPasswordLogin: env.legacyPasswordLogin,
    devLogin: devLoginEnabled(),
    demoLogin: demoLoginAllowed(),
  });
};
