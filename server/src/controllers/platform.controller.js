import { systemPrisma as db } from '../config/db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { findDuplicateGroups, mergeOrganizations, MergeError, previewMerge } from '../services/orgMerge.service.js';
import { platformMetrics } from '../services/platformMetrics.service.js';

// Platform administration for SUPER_ADMIN. Works across organisations, so
// it uses the system client; none of these routes return tenant data
// beyond organisation metadata and counts.

const STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED'];

export const listOrganizations = asyncHandler(async (req, res) => {
  const { status } = req.query;
  const organizations = await db.organization.findMany({
    where: { mergedIntoId: null, ...(STATUSES.includes(status) ? { status } : {}) },
    include: {
      _count: { select: { memberships: true, buses: true } },
      memberships: {
        where: { role: 'ORG_ADMIN' },
        select: { user: { select: { name: true, email: true } } },
        take: 3,
      },
    },
    orderBy: { createdAt: 'desc' },
  });
  res.json({
    organizations: organizations.map(({ memberships, _count, ...org }) => ({
      ...org,
      admins: memberships.map((m) => m.user),
      memberCount: _count.memberships,
      busCount: _count.buses,
    })),
  });
});

function setStatus(status, extra = {}) {
  return asyncHandler(async (req, res) => {
    const id = Number(req.params.id) || 0;
    const org = await db.organization.findUnique({ where: { id } });
    if (!org) return res.status(404).json({ error: 'Organisation not found.' });
    if (org.mergedIntoId) return res.status(409).json({ error: 'This organisation was merged into another one.' });
    const updated = await db.organization.update({ where: { id }, data: { status, ...extra(org) } });
    res.json({ organization: updated });
  });
}

export const approveOrganization = setStatus('ACTIVE', (org) => (org.approvedAt ? {} : { approvedAt: new Date() }));
export const suspendOrganization = setStatus('SUSPENDED', () => ({}));
export const reactivateOrganization = setStatus('ACTIVE', () => ({}));

export const updateFeatures = asyncHandler(async (req, res) => {
  const id = Number(req.params.id) || 0;
  const data = {};
  for (const key of ['fuelHubEnabled', 'aiFuelAnalyticsEnabled']) {
    if (typeof req.body?.[key] === 'boolean') data[key] = req.body[key];
  }
  const org = await db.organization.findUnique({ where: { id } });
  if (!org) return res.status(404).json({ error: 'Organisation not found.' });
  res.json({ organization: await db.organization.update({ where: { id }, data }) });
});

// GET /platform/metrics?range=24h|7d|30d|90d — dashboard figures.
export const getMetrics = asyncHandler(async (req, res) => {
  res.json(await platformMetrics(String(req.query.range || '7d'), { fresh: req.query.fresh === '1' }));
});

// GET /platform/organizations/duplicates — organisations with the same
// normalised name ("USIU" and "usiu"), for merging.
export const listDuplicates = asyncHandler(async (req, res) => {
  res.json({ groups: await findDuplicateGroups() });
});

function sendMergeError(res, err) {
  if (err instanceof MergeError) return res.status(err.status).json({ error: err.message, conflicts: err.details });
  throw err;
}

// GET /platform/organizations/:id/merge-preview?intoId= — what would move.
export const mergePreview = asyncHandler(async (req, res) => {
  try {
    res.json(await previewMerge(Number(req.params.id) || 0, Number(req.query.intoId) || 0));
  } catch (err) {
    sendMergeError(res, err);
  }
});

// POST /platform/organizations/:id/merge — { intoId, confirmName }.
// Moves everything to `intoId` and retires organisation :id. The target's
// name must be typed to confirm.
export const mergeOrganization = asyncHandler(async (req, res) => {
  const sourceId = Number(req.params.id) || 0;
  const targetId = Number(req.body?.intoId) || 0;
  const target = targetId ? await db.organization.findUnique({ where: { id: targetId } }) : null;
  if (target && String(req.body?.confirmName || '').trim() !== target.name) {
    return res.status(400).json({ error: `Type "${target.name}" to confirm the merge.` });
  }
  try {
    res.json(await mergeOrganizations(sourceId, targetId));
  } catch (err) {
    sendMergeError(res, err);
  }
});
