import prisma from '../config/db.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { fuelAndCost, maintenanceAndCompliance, punctuality } from '../services/analytics.js';

const DAY_MS = 24 * 3600 * 1000;

// GET /admin/analytics/operations — the staff dashboard's charts:
// on-time performance (12 weeks), fuel and cost (6 months) and maintenance
// and compliance. Everything comes from the organisation's own records
// through the tenant client, so row-level security applies.
export const getOperationsAnalytics = asyncHandler(async (req, res) => {
  const now = new Date();
  const runsSince = new Date(now.getTime() - 13 * 7 * DAY_MS);
  // One extra month of fuel so the first month's distance has a previous
  // odometer reading to measure from.
  const fuelSince = new Date(now.getTime() - 7 * 31 * DAY_MS);
  const servicesSince = new Date(now.getTime() - 6 * 31 * DAY_MS);

  const [runs, fuel, services, buses, documents, drivers, defects] = await Promise.all([
    prisma.tripRun.findMany({
      where: { scheduledStart: { gte: runsSince } },
      select: {
        routeId: true, status: true, scheduledStart: true, scheduledArrival: true, actualArrival: true,
        route: { select: { name: true } },
      },
    }),
    prisma.fuelRecord.findMany({
      where: { filledAt: { gte: fuelSince } },
      select: {
        busId: true, litres: true, pricePerLitre: true, totalCost: true, odometer: true, filledAt: true,
        bus: { select: { licensePlate: true } },
      },
    }),
    prisma.serviceRecord.findMany({
      where: { servicedAt: { gte: servicesSince } },
      select: { type: true, servicedAt: true, partsCost: true, labourCost: true, totalCost: true },
    }),
    prisma.bus.findMany({
      where: { archivedAt: null },
      select: { odometerKm: true, maintenanceSchedules: { where: { active: true } } },
    }),
    prisma.document.findMany({ where: { expiresAt: { not: null } }, select: { expiresAt: true } }),
    prisma.driver.findMany({ where: { status: 'ACTIVE' }, select: { licenseExpiry: true } }),
    prisma.defectReport.findMany({ select: { severity: true, status: true, resolvedAt: true } }),
  ]);

  res.json({
    generatedAt: now.toISOString(),
    punctuality: punctuality(runs, now),
    fuel: fuelAndCost(fuel, now),
    maintenance: maintenanceAndCompliance({ services, buses, documents, drivers, defects }, now),
  });
});

// Aggregates payment data into figures the admin billing dashboard can
// render directly: total revenue, revenue by month, tier breakdown, and
// counts by status. All computed from the Payment table — no new tables
// needed for this scope addition.
export const getBillingOverview = asyncHandler(async (req, res) => {
  const payments = await prisma.payment.findMany({
    where: { status: 'PAID' },
    include: { student: { select: { paymentTier: true } } },
  });

  const totalRevenue = payments.reduce((sum, p) => sum + Number(p.amount), 0);

  const byMonth = {};
  for (const p of payments) {
    const key = p.createdAt.toISOString().slice(0, 7); // YYYY-MM
    byMonth[key] = (byMonth[key] || 0) + Number(p.amount);
  }
  const revenueByMonth = Object.entries(byMonth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, revenue]) => ({ month, revenue }));

  const byTier = { TOWN: 0, LAVINGTON: 0, ADAMS: 0 };
  // The tier each payment was for; older payments, recorded before payments
  // kept their tier, fall back to the student's current tier.
  for (const p of payments) {
    const tier = p.tier || p.student?.paymentTier;
    if (tier && tier in byTier) byTier[tier] += Number(p.amount);
  }
  const revenueByTier = Object.entries(byTier).map(([tier, revenue]) => ({ tier, revenue }));

  const [paidCount, pendingCount, failedCount] = await Promise.all([
    prisma.payment.count({ where: { status: 'PAID' } }),
    prisma.payment.count({ where: { status: 'PENDING' } }),
    prisma.payment.count({ where: { status: 'FAILED' } }),
  ]);

  res.json({
    totalRevenue,
    revenueByMonth,
    revenueByTier,
    counts: { paid: paidCount, pending: pendingCount, failed: failedCount },
  });
});
