import { Prisma } from '@prisma/client';
import { systemPrisma as db } from '../config/db.js';

// Platform-wide metrics for the super admin dashboard: counts and time
// series across every organisation. Only aggregates leave this module,
// never tenant records.

export const RANGES = {
  '24h': { ms: 24 * 3600e3, bucket: 'hour' },
  '7d': { ms: 7 * 86400e3, bucket: 'day' },
  '30d': { ms: 30 * 86400e3, bucket: 'day' },
  '90d': { ms: 90 * 86400e3, bucket: 'day' },
};

// Bucket keys in UTC, matching date_trunc on timestamp-without-time-zone.
function bucketKeys(from, to, bucket) {
  const keys = [];
  const d = new Date(from);
  if (bucket === 'hour') d.setUTCMinutes(0, 0, 0); else d.setUTCHours(0, 0, 0, 0);
  const step = bucket === 'hour' ? 3600e3 : 86400e3;
  for (let t = d.getTime(); t <= to.getTime(); t += step) keys.push(new Date(t).toISOString());
  return keys;
}

const num = (v) => (v == null ? 0 : Number(v));
const toKey = (d) => new Date(d).toISOString();

// Rows of { bucket, ...values } → a full series with zeros for gaps.
function fill(keys, rows, fields) {
  const byKey = new Map(rows.map((r) => [toKey(r.bucket), r]));
  return keys.map((k) => {
    const r = byKey.get(k) || {};
    return { t: k, ...Object.fromEntries(fields.map((f) => [f, num(r[f])])) };
  });
}

async function seriesFor(from, to, bucket) {
  const unit = Prisma.raw(`'${bucket}'`);
  const [active, signups, orgs, trips, pings, revenue] = await Promise.all([
    // Each sign-in and token refresh writes a row: distinct people per bucket.
    db.$queryRaw`SELECT date_trunc(${unit}, "createdAt") AS bucket, COUNT(DISTINCT "userId") AS users
      FROM "RefreshToken" WHERE "createdAt" >= ${from} AND "createdAt" < ${to} GROUP BY 1`,
    db.$queryRaw`SELECT date_trunc(${unit}, "createdAt") AS bucket, COUNT(*) AS users
      FROM "User" WHERE "createdAt" >= ${from} AND "createdAt" < ${to} GROUP BY 1`,
    db.$queryRaw`SELECT date_trunc(${unit}, "createdAt") AS bucket, COUNT(*) AS organizations
      FROM "Organization" WHERE "createdAt" >= ${from} AND "createdAt" < ${to} GROUP BY 1`,
    db.$queryRaw`SELECT date_trunc(${unit}, "scheduledStart") AS bucket,
        COUNT(*) FILTER (WHERE "status"::text = 'COMPLETED') AS completed,
        COUNT(*) FILTER (WHERE "status"::text = 'CANCELLED') AS cancelled
      FROM "TripRun" WHERE "scheduledStart" >= ${from} AND "scheduledStart" < ${to} GROUP BY 1`,
    db.$queryRaw`SELECT date_trunc(${unit}, "recordedAt") AS bucket, COUNT(*) AS pings
      FROM "GpsLog" WHERE "recordedAt" >= ${from} AND "recordedAt" < ${to} GROUP BY 1`,
    db.$queryRaw`SELECT date_trunc(${unit}, "paidAt") AS bucket, COALESCE(SUM("amount"), 0) AS amount, COUNT(*) AS payments
      FROM "Payment" WHERE "status"::text = 'PAID' AND "paidAt" >= ${from} AND "paidAt" < ${to} GROUP BY 1`,
  ]);
  const keys = bucketKeys(from, new Date(to.getTime() - 1), bucket);
  const signupRows = new Map(signups.map((r) => [toKey(r.bucket), r]));
  return {
    activeUsers: fill(keys, active, ['users']),
    growth: fill(keys, orgs, ['organizations']).map((p) => ({ ...p, users: num(signupRows.get(p.t)?.users) })),
    trips: fill(keys, trips, ['completed', 'cancelled']),
    pings: fill(keys, pings, ['pings']),
    revenue: fill(keys, revenue, ['amount', 'payments']),
  };
}

// Totals for one window, used for "this period" and "previous period".
async function windowTotals(from, to) {
  const [[active], users, orgs, [trips], pings, [paid]] = await Promise.all([
    db.$queryRaw`SELECT COUNT(DISTINCT "userId") AS n FROM "RefreshToken" WHERE "createdAt" >= ${from} AND "createdAt" < ${to}`,
    db.user.count({ where: { createdAt: { gte: from, lt: to } } }),
    db.organization.count({ where: { createdAt: { gte: from, lt: to } } }),
    db.$queryRaw`SELECT COUNT(*) AS n FROM "TripRun" WHERE "scheduledStart" >= ${from} AND "scheduledStart" < ${to}`,
    db.gpsLog.count({ where: { recordedAt: { gte: from, lt: to } } }),
    db.$queryRaw`SELECT COALESCE(SUM("amount"), 0) AS amount FROM "Payment"
      WHERE "status"::text = 'PAID' AND "paidAt" >= ${from} AND "paidAt" < ${to}`,
  ]);
  return {
    activeUsers: num(active.n), newUsers: users, newOrganizations: orgs, trips: num(trips.n), pings, revenue: num(paid.amount),
  };
}

async function topOrganizations(from, to) {
  const rows = await db.$queryRaw`
    SELECT o.id, o.name, o.slug, o.profile, o.status::text AS status,
      (SELECT COUNT(DISTINCT r."userId") FROM "RefreshToken" r WHERE r."organizationId" = o.id AND r."createdAt" >= ${from} AND r."createdAt" < ${to}) AS "activeUsers",
      (SELECT COUNT(*) FROM "TripRun" t WHERE t."organizationId" = o.id AND t."scheduledStart" >= ${from} AND t."scheduledStart" < ${to}) AS trips,
      (SELECT COUNT(*) FROM "GpsLog" g WHERE g."organizationId" = o.id AND g."recordedAt" >= ${from} AND g."recordedAt" < ${to}) AS pings,
      (SELECT COALESCE(SUM(p."amount"), 0) FROM "Payment" p WHERE p."organizationId" = o.id AND p."status"::text = 'PAID' AND p."paidAt" >= ${from} AND p."paidAt" < ${to}) AS revenue,
      (SELECT COUNT(*) FROM "Membership" m WHERE m."organizationId" = o.id) AS members,
      (SELECT COUNT(*) FROM "Bus" b WHERE b."organizationId" = o.id) AS vehicles,
      (SELECT MAX(r."createdAt") FROM "RefreshToken" r WHERE r."organizationId" = o.id) AS "lastActiveAt"
    FROM "Organization" o
    WHERE o."mergedIntoId" IS NULL AND o.status::text = 'ACTIVE'`;
  return rows
    .map((r) => ({
      id: r.id, name: r.name, slug: r.slug, profile: r.profile, status: r.status,
      activeUsers: num(r.activeUsers), trips: num(r.trips), pings: num(r.pings), revenue: num(r.revenue),
      members: num(r.members), vehicles: num(r.vehicles), lastActiveAt: r.lastActiveAt,
    }))
    .sort((a, b) => b.activeUsers - a.activeUsers || b.trips - a.trips || b.pings - a.pings);
}

async function snapshot() {
  const [byStatus, byProfile, totalUsers, vehicles, waitingRequests] = await Promise.all([
    db.organization.groupBy({ by: ['status'], where: { mergedIntoId: null }, _count: true }),
    db.organization.groupBy({ by: ['profile'], where: { mergedIntoId: null, status: 'ACTIVE' }, _count: true }),
    db.user.count(),
    db.bus.count(),
    db.accessRequest.count({ where: { status: 'PENDING', createdAt: { lt: new Date(Date.now() - 3 * 86400e3) } } }),
  ]);
  const status = Object.fromEntries(byStatus.map((r) => [r.status, r._count]));
  return {
    organizations: { active: status.ACTIVE || 0, pending: status.PENDING || 0, suspended: status.SUSPENDED || 0 },
    byProfile: Object.fromEntries(byProfile.map((r) => [r.profile, r._count])),
    totalUsers,
    vehicles,
    accessRequestsWaiting3d: waitingRequests,
  };
}

const cache = new Map();
const CACHE_MS = 60e3;

export async function platformMetrics(range = '7d', { now = new Date(), fresh = false } = {}) {
  const r = RANGES[range] ? range : '7d';
  const hit = cache.get(r);
  if (!fresh && hit && now.getTime() - hit.at < CACHE_MS) return hit.data;

  const to = now;
  const from = new Date(to.getTime() - RANGES[r].ms);
  const prevFrom = new Date(from.getTime() - RANGES[r].ms);
  const [current, previous, series, top, totals] = await Promise.all([
    windowTotals(from, to),
    windowTotals(prevFrom, from),
    seriesFor(from, to, RANGES[r].bucket),
    topOrganizations(from, to),
    snapshot(),
  ]);
  const idleSince = new Date(to.getTime() - 14 * 86400e3);
  const data = {
    range: r,
    bucket: RANGES[r].bucket,
    from: from.toISOString(),
    to: to.toISOString(),
    totals,
    kpis: { current, previous },
    series,
    topOrganizations: top.slice(0, 10),
    idleOrganizations: top.filter((o) => !o.lastActiveAt || new Date(o.lastActiveAt) < idleSince)
      .map(({ id, name, slug, lastActiveAt }) => ({ id, name, slug, lastActiveAt })),
  };
  cache.set(r, { at: now.getTime(), data });
  return data;
}
