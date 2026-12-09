import { Prisma } from '@prisma/client';
import { systemPrisma as db } from '../config/db.js';
import { orgNameKey } from './orgName.service.js';

// Merging duplicate organisations (super admin). Everything that belongs
// to the source organisation moves to the target in one transaction; the
// source is then suspended and marked as merged, so its old code leads to
// the target.
//
// The models to move are read from the Prisma schema (every model with an
// organizationId), so a model added later is included automatically.

export class MergeError extends Error {
  constructor(message, status = 400, details = undefined) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const delegate = (model) => model[0].toLowerCase() + model.slice(1);

export const ORG_SCOPED_MODELS = Prisma.dmmf.datamodel.models
  .filter((m) => m.name !== 'Organization' && m.fields.some((f) => f.name === 'organizationId'))
  .map((m) => m.name);

// Handled one by one below, before the bulk move.
const SPECIAL = new Set(['Membership', 'AccessRequest', 'RefreshToken']);

// Higher wins when a person belongs to both organisations.
const ROLE_RANK = { ORG_ADMIN: 5, FLEET_MANAGER: 4, DRIVER: 3, STUDENT: 2, PARENT: 2 };

async function loadPair(sourceId, targetId) {
  if (!sourceId || !targetId) throw new MergeError('Choose the organisation to keep.');
  if (sourceId === targetId) throw new MergeError('Choose two different organisations.');
  const [source, target] = await Promise.all([
    db.organization.findUnique({ where: { id: sourceId } }),
    db.organization.findUnique({ where: { id: targetId } }),
  ]);
  if (!source || !target) throw new MergeError('Organisation not found.', 404);
  if (source.mergedIntoId) throw new MergeError(`${source.name} has already been merged.`, 409);
  if (target.mergedIntoId) throw new MergeError(`${target.name} has been merged into another organisation; choose that one.`, 409);
  return { source, target };
}

// Records that cannot be combined automatically. A super admin resolves
// them (e.g. removes the duplicate vehicle) before merging.
async function findConflicts(client, sourceId, targetId) {
  const conflicts = [];
  const [sourceBuses, targetBuses] = await Promise.all([
    client.bus.findMany({ where: { organizationId: sourceId }, select: { licensePlate: true, vin: true } }),
    client.bus.findMany({ where: { organizationId: targetId }, select: { licensePlate: true, vin: true } }),
  ]);
  const plates = new Set(targetBuses.map((b) => b.licensePlate));
  const vins = new Set(targetBuses.map((b) => b.vin).filter(Boolean));
  for (const b of sourceBuses) {
    if (plates.has(b.licensePlate)) conflicts.push({ type: 'VEHICLE', label: `Vehicle ${b.licensePlate} is in both organisations.` });
    else if (b.vin && vins.has(b.vin)) conflicts.push({ type: 'VEHICLE', label: `A vehicle with VIN ${b.vin} is in both organisations.` });
  }

  for (const [model, kind] of [['student', 'Passenger'], ['driver', 'Driver']]) {
    const [inSource, inTarget] = await Promise.all([
      client[model].findMany({ where: { organizationId: sourceId }, select: { userId: true, user: { select: { email: true } } } }),
      client[model].findMany({ where: { organizationId: targetId }, select: { userId: true } }),
    ]);
    const ids = new Set(inTarget.map((r) => r.userId).filter((id) => id != null));
    for (const r of inSource) {
      if (r.userId != null && ids.has(r.userId)) conflicts.push({ type: kind.toUpperCase(), label: `${kind} ${r.user?.email || `#${r.userId}`} has a record in both organisations.` });
    }
  }
  return conflicts;
}

// What a merge would move, and anything blocking it.
export async function previewMerge(sourceId, targetId) {
  const { source, target } = await loadPair(sourceId, targetId);
  const counts = {};
  for (const model of ORG_SCOPED_MODELS) {
    if (model === 'RefreshToken') continue;
    const n = await db[delegate(model)].count({ where: { organizationId: sourceId } });
    if (n) counts[model] = n;
  }
  return {
    source: { id: source.id, name: source.name, slug: source.slug, status: source.status },
    target: { id: target.id, name: target.name, slug: target.slug, status: target.status },
    counts,
    conflicts: await findConflicts(db, sourceId, targetId),
  };
}

export async function mergeOrganizations(sourceId, targetId) {
  const { source, target } = await loadPair(sourceId, targetId);

  return db.$transaction(async (tx) => {
    const conflicts = await findConflicts(tx, sourceId, targetId);
    if (conflicts.length) {
      throw new MergeError('Some records are in both organisations. Resolve them first.', 409, conflicts);
    }

    // Memberships: one per person; keep the more senior role.
    const memberships = await tx.membership.findMany({ where: { organizationId: sourceId } });
    for (const m of memberships) {
      const existing = await tx.membership.findUnique({
        where: { userId_organizationId: { userId: m.userId, organizationId: targetId } },
      });
      if (!existing) {
        await tx.membership.update({ where: { id: m.id }, data: { organizationId: targetId } });
      } else {
        if ((ROLE_RANK[m.role] || 0) > (ROLE_RANK[existing.role] || 0)) {
          await tx.membership.update({ where: { id: existing.id }, data: { role: m.role } });
        }
        await tx.membership.delete({ where: { id: m.id } });
      }
    }

    // Access requests: drop the source one when the person is already a
    // member of the target, or already asked it.
    const requests = await tx.accessRequest.findMany({ where: { organizationId: sourceId } });
    for (const r of requests) {
      const [member, asked] = await Promise.all([
        tx.membership.findUnique({ where: { userId_organizationId: { userId: r.userId, organizationId: targetId } } }),
        tx.accessRequest.findUnique({ where: { organizationId_userId: { organizationId: targetId, userId: r.userId } } }),
      ]);
      if (member || asked) await tx.accessRequest.delete({ where: { id: r.id } });
      else await tx.accessRequest.update({ where: { id: r.id }, data: { organizationId: targetId } });
    }

    // Sessions in the source organisation end; people sign in again and
    // land in the target.
    await tx.refreshToken.updateMany({ where: { organizationId: sourceId, revokedAt: null }, data: { revokedAt: new Date() } });

    const moved = {};
    for (const model of ORG_SCOPED_MODELS) {
      if (SPECIAL.has(model)) continue;
      const { count } = await tx[delegate(model)].updateMany({ where: { organizationId: sourceId }, data: { organizationId: targetId } });
      if (count) moved[model] = count;
    }
    moved.Membership = memberships.length;
    moved.AccessRequest = requests.length;

    // The target takes the shared name key; the source is retired.
    await tx.organization.update({
      where: { id: sourceId },
      data: { status: 'SUSPENDED', nameKey: null, mergedIntoId: targetId, mergedAt: new Date() },
    });
    const key = orgNameKey(target.name);
    const keyHolder = await tx.organization.findUnique({ where: { nameKey: key } });
    if (!keyHolder) await tx.organization.update({ where: { id: targetId }, data: { nameKey: key } });

    return { source: { id: source.id, name: source.name }, target: { id: target.id, name: target.name }, moved };
  }, { timeout: 120000 });
}

// Groups of organisations that look like the same one: identical
// normalised names (any status), not yet merged.
export async function findDuplicateGroups() {
  const orgs = await db.organization.findMany({
    where: { mergedIntoId: null },
    include: { _count: { select: { memberships: true, buses: true, students: true, tripRuns: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const groups = new Map();
  for (const o of orgs) {
    const key = orgNameKey(o.name);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      id: o.id, name: o.name, slug: o.slug, profile: o.profile, status: o.status, createdAt: o.createdAt,
      members: o._count.memberships, vehicles: o._count.buses, passengers: o._count.students, trips: o._count.tripRuns,
    });
  }
  return [...groups.entries()].filter(([, list]) => list.length > 1).map(([key, organizations]) => ({ key, organizations }));
}
