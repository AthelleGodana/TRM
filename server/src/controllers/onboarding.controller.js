import { systemPrisma as db } from '../config/db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { verifyOnboardingToken } from '../services/session.service.js';
import { requestableRoles } from '../config/roles.js';
import {
  findOrgWithSameName, MIN_SEARCH_LENGTH, orgNameKey, searchOrganizations as search,
} from '../services/orgName.service.js';
import { createRateLimiter } from '../utils/rateLimit.js';
import { resolveSignInOutcome } from '../services/signin.service.js';
import { respondToOutcome } from './session.controller.js';

const PROFILES = ['UNIVERSITY', 'SCHOOL', 'COMPANY'];

// Authenticates a Google user who has no organisation yet, using the
// short-lived onboarding token returned by /auth/google.
export function requireOnboardingToken(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  try {
    req.onboardingUserId = verifyOnboardingToken(token).userId;
    next();
  } catch {
    res.status(401).json({ error: 'Your sign-in timed out. Please sign in again.', code: 'ONBOARDING_EXPIRED' });
  }
}

function slugify(name) {
  return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'org';
}

async function uniqueSlug(name) {
  const base = slugify(name);
  for (let i = 0; i < 50; i += 1) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    if (!(await db.organization.findUnique({ where: { slug } }))) return slug;
  }
  return `${base}-${Date.now()}`;
}

// The active organisation behind a code. A code of an organisation that
// was merged into another one leads to the organisation it was merged into.
const activeOrgByCode = async (value) => {
  const code = String(value || '').trim().toLowerCase();
  if (!code) return null;
  let org = await db.organization.findUnique({ where: { slug: code } });
  for (let hops = 0; org?.mergedIntoId && hops < 5; hops += 1) {
    org = await db.organization.findUnique({ where: { id: org.mergedIntoId } });
  }
  return org?.status === 'ACTIVE' ? org : null;
};

// Searching is for finding your own organisation, not for listing every
// customer: 30 searches a minute per person is plenty for typing.
export const searchLimiter = createRateLimiter({ limit: 30, windowMs: 60e3 });

// Open (pending) access requests one person may have at a time.
export const MAX_OPEN_REQUESTS = 3;

// GET /onboarding/organizations?q=usiu[&purpose=register] — organisations
// to choose from while typing (name, code or acronym; at least 3
// characters; at most 5 results). Organisations that turned "Show in
// search" off are not listed. With purpose=register, organisations
// awaiting approval are included too, and a hidden organisation appears
// only when its exact name is typed, so it is not registered again.
export const searchOrganizations = asyncHandler(async (req, res) => {
  if (!searchLimiter.take(`onboarding:${req.onboardingUserId}`)) {
    return res.status(429).json({ error: 'Too many searches. Wait a minute and try again.' });
  }
  const q = String(req.query.q || '').slice(0, 80);
  const registering = req.query.purpose === 'register';
  const orgs = await search(q, {
    statuses: registering ? ['ACTIVE', 'PENDING'] : ['ACTIVE'],
    exactUnlisted: registering,
    limit: 5,
  });
  res.json({
    minLength: MIN_SEARCH_LENGTH,
    organizations: orgs.map((o) => ({
      name: o.name,
      profile: o.profile,
      status: o.status,
      // A hidden organisation's code is not given out; its members share it.
      ...(o.listedInSearch ? { slug: o.slug } : { hidden: true }),
      roles: o.status === 'ACTIVE' && o.listedInSearch ? requestableRoles(o.profile) : [],
    })),
  });
});

// POST /onboarding/status — signs the person in once an administrator has
// approved them (the "Check again" button), or reports where they stand.
export const checkStatus = asyncHandler(async (req, res) => {
  const user = await db.user.findUnique({ where: { id: req.onboardingUserId } });
  if (!user) return res.status(401).json({ error: 'Your sign-in timed out. Please sign in again.', code: 'ONBOARDING_EXPIRED' });
  const result = await respondToOutcome(res, await resolveSignInOutcome(user));
  res.status(result.httpStatus).json(result.body);
});

// GET /onboarding/organizations/:code — the organisation behind a code and
// the roles a requester may ask for there (e.g. Parent at a school). The
// code is the secret the transport office shares, so this reveals nothing
// a request would not.
export const lookupOrganization = asyncHandler(async (req, res) => {
  const org = await activeOrgByCode(req.params.code);
  if (!org) return res.status(404).json({ error: 'No active organisation uses that code.' });
  res.json({ organization: { name: org.name, profile: org.profile, slug: org.slug }, roles: requestableRoles(org.profile) });
});

// POST /onboarding/access-requests — { organizationCode, role, message }
// Asks an existing organisation for access as `role` (a passenger role or
// driver). An administrator approves it and can choose a different role.
// The organisation code is the slug its administrator shares; there is no
// public directory.
export const requestAccess = asyncHandler(async (req, res) => {
  const message = req.body?.message ? String(req.body.message).slice(0, 500) : null;
  const org = await activeOrgByCode(req.body?.organizationCode);
  if (!org) return res.status(404).json({ error: 'No active organisation uses that code.' });
  const allowed = requestableRoles(org.profile);
  const requestedRole = req.body?.role;
  if (!allowed.some((r) => r.role === requestedRole)) {
    return res.status(400).json({
      error: `Choose how you will use Transtrack: ${allowed.map((r) => r.label).join(' or ')}.`,
      roles: allowed,
    });
  }

  // A few open requests at a time; asking the same organisation again is fine.
  const open = await db.accessRequest.count({
    where: { userId: req.onboardingUserId, status: 'PENDING', organizationId: { not: org.id } },
  });
  if (open >= MAX_OPEN_REQUESTS) {
    return res.status(429).json({
      error: `You already have ${open} requests waiting. Wait for an answer before asking another organisation.`,
    });
  }

  await db.accessRequest.upsert({
    where: { organizationId_userId: { organizationId: org.id, userId: req.onboardingUserId } },
    update: { status: 'PENDING', message, requestedRole, reviewedAt: null, reviewedById: null },
    create: { organizationId: org.id, userId: req.onboardingUserId, message, requestedRole },
  });
  res.status(201).json({ message: `Your request was sent to ${org.name}. You can sign in once an administrator approves it.` });
});

function alreadyRegistered(org) {
  const error = org.status === 'ACTIVE'
    ? `${org.name} is already on Transtrack. Request access to it instead.`
    : org.status === 'PENDING'
      ? `${org.name} is already registered and awaiting approval. Ask the person who registered it to invite you, or request access once it is approved.`
      : `${org.name} is already registered. Contact the Transtrack team if you need help.`;
  const listed = org.listedInSearch && org.status === 'ACTIVE';
  return {
    code: 'ORG_EXISTS',
    error: org.listedInSearch ? error : `${org.name} is already registered. Ask its transport office for an invitation or its code.`,
    existing: {
      name: org.name, profile: org.profile, status: org.status,
      ...(org.listedInSearch ? { slug: org.slug } : { hidden: true }),
      roles: listed ? requestableRoles(org.profile) : [],
    },
  };
}

// POST /onboarding/organizations — { name, profile }
// Registers a new organisation. It stays PENDING (and its creator cannot
// sign in to it) until a SUPER_ADMIN approves it.
export const registerOrganization = asyncHandler(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const profile = req.body?.profile;
  if (name.length < 3 || name.length > 120) {
    return res.status(400).json({ error: 'Organisation name must be 3 to 120 characters.' });
  }
  if (!PROFILES.includes(profile)) {
    return res.status(400).json({ error: 'Choose University, School or Company.' });
  }

  // One organisation per name: "USIU", "Usiu" and "U.S.I.U." are the same.
  const sameName = await findOrgWithSameName(name);
  if (sameName) return res.status(409).json(alreadyRegistered(sameName));

  let org;
  try {
    org = await db.$transaction(async (tx) => {
      const created = await tx.organization.create({
        data: { name, nameKey: orgNameKey(name), profile, slug: await uniqueSlug(name), status: 'PENDING' },
      });
      await tx.membership.create({
        data: { organizationId: created.id, userId: req.onboardingUserId, role: 'ORG_ADMIN' },
      });
      return created;
    });
  } catch (err) {
    // Two people registering the same name at the same moment.
    if (err.code === 'P2002' && String(err.meta?.target).includes('nameKey')) {
      const existing = await findOrgWithSameName(name);
      if (existing) return res.status(409).json(alreadyRegistered(existing));
    }
    throw err;
  }

  res.status(201).json({
    status: 'ORG_PENDING',
    organization: { name: org.name, slug: org.slug, profile: org.profile },
    message: 'Thanks! Your organisation is awaiting approval. We will let you in as soon as it is approved.',
  });
});
