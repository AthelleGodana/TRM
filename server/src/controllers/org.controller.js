import prisma, { systemPrisma, tenantTransaction } from '../config/db.js';
import { env } from '../config/env.js';
import { isRoleAllowed, rolesForProfile } from '../config/roles.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { addMember } from '../services/membership.service.js';
import { clearPassword, passwordProblem, setPassword } from '../services/password.service.js';
import { revokeAllSessions } from '../services/session.service.js';

// Organisation administration for ORG_ADMIN: members, invitations, access
// requests and branding. All reads and writes of tenant tables go through
// the tenant client, so ids from another organisation are simply not found.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const userFields = { select: { id: true, name: true, firstName: true, lastName: true, email: true, picture: true, googleSub: true, passwordSetAt: true } };

function requireAllowedRole(req, res) {
  const role = req.body?.role;
  if (!isRoleAllowed(req.org.profile, role)) {
    res.status(400).json({ error: 'That role is not available for this organisation.' });
    return null;
  }
  return role;
}

function presentMember(m) {
  const { googleSub, passwordSetAt, ...user } = m.user;
  return {
    id: m.id, role: m.role, createdAt: m.createdAt, lastUsedAt: m.lastUsedAt,
    user: { ...user, googleLinked: Boolean(googleSub), hasPassword: Boolean(passwordSetAt) },
  };
}

// ── Organisation settings ─────────────────────────────────────────────
export const getOrganization = asyncHandler(async (req, res) => {
  const org = req.org;
  res.json({
    organization: {
      id: org.id, name: org.name, slug: org.slug, profile: org.profile, status: org.status,
      branding: org.branding, roles: rolesForProfile(org.profile),
      features: { fuelHub: org.fuelHubEnabled, aiFuelAnalytics: org.aiFuelAnalyticsEnabled },
      listedInSearch: org.listedInSearch,
    },
  });
});

// PATCH /org/search-listing — { listedInSearch }. Whether people can find
// this organisation by searching when they ask for access. Hidden, they
// join with the organisation code or an invitation.
export const updateSearchListing = asyncHandler(async (req, res) => {
  const value = req.body?.listedInSearch;
  if (typeof value !== 'boolean') return res.status(400).json({ error: 'listedInSearch must be true or false.' });
  const org = await systemPrisma.organization.update({ where: { id: req.org.id }, data: { listedInSearch: value } });
  res.json({ listedInSearch: org.listedInSearch });
});

// Branding only; profile, status and feature flags are platform decisions.
export const updateBranding = asyncHandler(async (req, res) => {
  const { displayName, primaryColor, logoUrl } = req.body || {};
  if (primaryColor && !/^#[0-9a-fA-F]{6}$/.test(primaryColor)) {
    return res.status(400).json({ error: 'primaryColor must be a hex colour like #1d4ed8.' });
  }
  if (logoUrl && !/^https:\/\//.test(logoUrl)) {
    return res.status(400).json({ error: 'logoUrl must be an https URL.' });
  }
  const branding = {
    ...(req.org.branding || {}),
    ...(displayName !== undefined ? { displayName: String(displayName).slice(0, 80) } : {}),
    ...(primaryColor !== undefined ? { primaryColor } : {}),
    ...(logoUrl !== undefined ? { logoUrl } : {}),
  };
  const org = await systemPrisma.organization.update({ where: { id: req.org.id }, data: { branding } });
  res.json({ branding: org.branding });
});

// GET /org/summary — counts for the admin's navigation badges (in-app
// notice instead of email).
export const getSummary = asyncHandler(async (req, res) => {
  const [pendingAccessRequests, pendingInvitations] = await Promise.all([
    prisma.accessRequest.count({ where: { status: 'PENDING' } }),
    prisma.invitation.count({ where: { status: 'PENDING', expiresAt: { gt: new Date() } } }),
  ]);
  res.json({ pendingAccessRequests, pendingInvitations });
});

// ── Members ───────────────────────────────────────────────────────────
export const listMembers = asyncHandler(async (req, res) => {
  const members = await prisma.membership.findMany({ include: { user: userFields }, orderBy: { createdAt: 'asc' } });
  res.json({ members: members.map(presentMember) });
});

async function countAdmins(tx) {
  return tx.membership.count({ where: { role: 'ORG_ADMIN' } });
}

export const updateMemberRole = asyncHandler(async (req, res) => {
  const role = requireAllowedRole(req, res);
  if (!role) return;
  const member = await prisma.membership.findUnique({ where: { id: Number(req.params.id) || 0 } });
  if (!member) return res.status(404).json({ error: 'Member not found.' });
  if (member.role === 'ORG_ADMIN' && role !== 'ORG_ADMIN' && (await countAdmins(prisma)) <= 1) {
    return res.status(400).json({ error: 'An organisation needs at least one admin.' });
  }
  const updated = await addMember({ organizationId: req.org.id, userId: member.userId, role });
  res.json({ member: updated });
});

export const removeMember = asyncHandler(async (req, res) => {
  const member = await prisma.membership.findUnique({ where: { id: Number(req.params.id) || 0 } });
  if (!member) return res.status(404).json({ error: 'Member not found.' });
  if (member.userId === req.user.id) return res.status(400).json({ error: 'You cannot remove yourself.' });
  if (member.role === 'ORG_ADMIN' && (await countAdmins(prisma)) <= 1) {
    return res.status(400).json({ error: 'An organisation needs at least one admin.' });
  }
  await tenantTransaction(async (tx) => {
    await tx.student.deleteMany({ where: { userId: member.userId } });
    await tx.driver.deleteMany({ where: { userId: member.userId } });
    await tx.passengerGuardian.deleteMany({ where: { userId: member.userId } });
    await tx.membership.delete({ where: { id: member.id } });
  });
  res.json({ message: 'Member removed.' });
});

// Lets an admin attach an email to a migrated account that has no Google
// sign-in yet, so its owner's first Google sign-in claims it. Only allowed
// for users who belong to this organisation alone, so an admin can never
// take over an account that another organisation relies on.
export const setLegacyMemberEmail = asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });

  const member = await prisma.membership.findUnique({ where: { id: Number(req.params.id) || 0 } });
  if (!member) return res.status(404).json({ error: 'Member not found.' });

  const user = await systemPrisma.user.findUnique({
    where: { id: member.userId },
    include: { memberships: { select: { organizationId: true } } },
  });
  if (user.googleSub) return res.status(409).json({ error: 'This person already signs in with Google.' });
  if (user.memberships.some((m) => m.organizationId !== req.org.id)) {
    return res.status(409).json({ error: 'This person also belongs to another organisation; ask them to sign in with Google directly.' });
  }
  if (await systemPrisma.user.findUnique({ where: { email } })) {
    return res.status(409).json({ error: 'That email is already used by another account.' });
  }
  await systemPrisma.user.update({ where: { id: user.id }, data: { email } });
  res.json({ message: 'Email saved. They can now sign in with that Google account.' });
});

// A member whose sign-in this organisation's admin may manage: not the
// admin themselves, not a super admin, and in no other organisation (so an
// admin can never gain access to another organisation through them).
async function passwordTarget(req, res) {
  const member = await prisma.membership.findUnique({ where: { id: Number(req.params.id) || 0 } });
  if (!member) { res.status(404).json({ error: 'Member not found.' }); return null; }
  if (member.userId === req.user.id) {
    res.status(400).json({ error: 'Change your own password from your account menu.' });
    return null;
  }
  const user = await systemPrisma.user.findUnique({
    where: { id: member.userId },
    include: { memberships: { select: { organizationId: true } } },
  });
  if (user.isSuperAdmin) { res.status(403).json({ error: 'A platform admin manages their own password.' }); return null; }
  if (user.memberships.some((m) => m.organizationId !== req.org.id)) {
    res.status(409).json({ error: 'This person also belongs to another organisation, so only they can set their password.' });
    return null;
  }
  if (!user.email) { res.status(400).json({ error: 'Add their email first; they sign in with it.' }); return null; }
  return user;
}

// PUT /org/members/:id/password — { password }. Sets the member's password
// for email sign-in; tell them it. Signs them out everywhere.
export const setMemberPassword = asyncHandler(async (req, res) => {
  const problem = passwordProblem(req.body?.password);
  if (problem) return res.status(400).json({ error: problem });
  const user = await passwordTarget(req, res);
  if (!user) return;
  await setPassword(user.id, req.body.password);
  await revokeAllSessions(user.id);
  res.json({ message: `Password set. ${user.email} can now sign in with it.` });
});

// DELETE /org/members/:id/password — turns off password sign-in for them.
export const clearMemberPassword = asyncHandler(async (req, res) => {
  const user = await passwordTarget(req, res);
  if (!user) return;
  await clearPassword(user.id);
  await revokeAllSessions(user.id);
  res.json({ message: 'Password sign-in turned off for them.' });
});

// ── Invitations ───────────────────────────────────────────────────────
export const listInvitations = asyncHandler(async (req, res) => {
  const invitations = await prisma.invitation.findMany({
    where: { status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
  });
  res.json({
    invitations: invitations.map((i) => ({ ...i, expired: i.expiresAt < new Date() })),
  });
});

export const createInvitation = asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const role = requireAllowedRole(req, res);
  if (!role) return;

  const member = await prisma.membership.findFirst({ where: { user: { email } } });
  if (member) return res.status(409).json({ error: 'That person is already a member.' });

  const invitation = await tenantTransaction(async (tx) => {
    // Re-inviting replaces any pending invitation for the same email.
    await tx.invitation.updateMany({ where: { email, status: 'PENDING' }, data: { status: 'REVOKED' } });
    return tx.invitation.create({
      data: {
        email, role, invitedById: req.user.id,
        expiresAt: new Date(Date.now() + env.invitationTtlDays * 24 * 60 * 60 * 1000),
      },
    });
  });
  res.status(201).json({ invitation });
});

// POST /org/invitations/bulk — { rows: [{ email, role, childFirstName?, childLastName? }] }
// The browser parses the CSV, so no upload handling is needed here. Valid
// rows become invitations; the rest come back in `skipped` with a reason.
// A PARENT row may name a child: the pupil is created and linked when the
// parent first signs in. Several rows for the same parent add children.
export const MAX_BULK_ROWS = 500;

export const bulkCreateInvitations = asyncHandler(async (req, res) => {
  const rows = req.body?.rows;
  if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ error: 'No rows to import.' });
  if (rows.length > MAX_BULK_ROWS) {
    return res.status(400).json({ error: `Import at most ${MAX_BULK_ROWS} rows at a time.` });
  }

  const members = await prisma.membership.findMany({ select: { user: { select: { email: true } } } });
  const memberEmails = new Set(members.map((m) => m.user.email).filter(Boolean));

  const drafts = new Map();
  const skipped = [];
  rows.forEach((raw, index) => {
    const row = index + 1;
    const email = String(raw?.email || '').trim().toLowerCase();
    const role = String(raw?.role || '').trim().toUpperCase();
    const childFirstName = String(raw?.childFirstName || '').trim().slice(0, 80);
    const childLastName = String(raw?.childLastName || '').trim().slice(0, 80);
    const skip = (reason) => skipped.push({ row, email, reason });

    if (!EMAIL.test(email)) return skip('Invalid email address.');
    if (!isRoleAllowed(req.org.profile, role)) return skip('That role is not available for this organisation.');
    if (memberEmails.has(email)) return skip('Already a member.');
    const hasChild = Boolean(childFirstName || childLastName);
    if (hasChild && role !== 'PARENT') return skip('Only PARENT rows can name a child.');
    if (hasChild && !(childFirstName && childLastName)) return skip("Give both the child's first and last name.");

    const existing = drafts.get(email);
    if (existing && (existing.role !== role || !hasChild)) return skip('Duplicate row.');
    const draft = existing || { email, role, children: [] };
    if (hasChild) draft.children.push({ firstName: childFirstName, lastName: childLastName });
    drafts.set(email, draft);
  });

  const expiresAt = new Date(Date.now() + env.invitationTtlDays * 24 * 60 * 60 * 1000);
  const emails = [...drafts.keys()];
  if (emails.length) {
    await tenantTransaction(async (tx) => {
      // Re-importing replaces pending invitations for the same people.
      await tx.invitation.updateMany({ where: { email: { in: emails }, status: 'PENDING' }, data: { status: 'REVOKED' } });
      for (const draft of drafts.values()) {
        await tx.invitation.create({
          data: {
            email: draft.email, role: draft.role, invitedById: req.user.id, expiresAt,
            metadata: draft.children.length ? { children: draft.children } : {},
          },
        });
      }
    });
  }
  res.status(201).json({ created: emails.length, skipped });
});

export const revokeInvitation = asyncHandler(async (req, res) => {
  const result = await prisma.invitation.updateMany({
    where: { id: Number(req.params.id) || 0, status: 'PENDING' },
    data: { status: 'REVOKED' },
  });
  if (result.count === 0) return res.status(404).json({ error: 'Invitation not found.' });
  res.json({ message: 'Invitation revoked.' });
});

// ── Access requests ───────────────────────────────────────────────────
export const listAccessRequests = asyncHandler(async (req, res) => {
  const requests = await prisma.accessRequest.findMany({
    where: { status: 'PENDING' },
    include: { user: { select: { name: true, email: true, picture: true } } },
    orderBy: { createdAt: 'asc' },
  });
  res.json({ requests });
});

// POST /org/access-requests/:id/approve — { role? }. Uses the role the
// requester asked for unless the admin chooses another.
export const approveAccessRequest = asyncHandler(async (req, res) => {
  const request = await prisma.accessRequest.findFirst({ where: { id: Number(req.params.id) || 0, status: 'PENDING' } });
  if (!request) return res.status(404).json({ error: 'Request not found.' });
  if (req.body?.role == null && request.requestedRole) req.body = { ...req.body, role: request.requestedRole };
  const role = requireAllowedRole(req, res);
  if (!role) return;

  await addMember({ organizationId: req.org.id, userId: request.userId, role });
  await prisma.accessRequest.update({
    where: { id: request.id },
    data: { status: 'APPROVED', reviewedById: req.user.id, reviewedAt: new Date() },
  });
  res.json({ message: 'Access approved.' });
});

export const rejectAccessRequest = asyncHandler(async (req, res) => {
  const result = await prisma.accessRequest.updateMany({
    where: { id: Number(req.params.id) || 0, status: 'PENDING' },
    data: { status: 'REJECTED', reviewedById: req.user.id, reviewedAt: new Date() },
  });
  if (result.count === 0) return res.status(404).json({ error: 'Request not found.' });
  res.json({ message: 'Request rejected.' });
});
