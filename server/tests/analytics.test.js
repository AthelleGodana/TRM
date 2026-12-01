import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { fuelAndCost, maintenanceAndCompliance, punctuality, weekKey } from '../src/services/analytics.js';
import { bearer, createMember, createOrg, db, truncateAll } from './helpers.js';

// Staff dashboard analytics: on-time performance, fuel and cost, and
// maintenance and compliance.
const NOW = new Date('2026-12-01T09:00:00Z'); // a Tuesday, 12:00 in Nairobi
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

const run = (daysAgo, lateMin, extra = {}) => {
  const scheduledArrival = new Date(NOW.getTime() - daysAgo * DAY);
  return {
    routeId: 1, route: { name: 'Route A' }, status: 'COMPLETED',
    scheduledStart: new Date(scheduledArrival.getTime() - 45 * MIN),
    scheduledArrival,
    actualArrival: new Date(scheduledArrival.getTime() + lateMin * MIN),
    ...extra,
  };
};

describe('punctuality', () => {
  it('counts a run as on time up to five minutes late', () => {
    const result = punctuality([run(1, -2), run(1, 5), run(1, 5.5), run(1, 20)], NOW);
    expect(result.last30).toMatchObject({ runs: 4, onTime: 2, otpPct: 50 });
    // Early arrivals count as zero delay.
    expect(result.last30.avgDelayMin).toBe(round((5 + 5.5 + 20) / 4));
  });

  it('leaves cancelled runs out of OTP but reports them', () => {
    const result = punctuality([run(2, 0), run(2, 0, { status: 'CANCELLED', actualArrival: null })], NOW);
    expect(result.last30).toMatchObject({ runs: 1, cancelled: 1, otpPct: 100 });
  });

  it('buckets twelve Monday-based weeks in Nairobi time, oldest first', () => {
    const result = punctuality([run(0, 0), run(7, 30)], NOW);
    expect(result.trend).toHaveLength(12);
    expect(result.trend.at(-1)).toMatchObject({ week: '2026-11-30', runs: 1, otpPct: 100 });
    expect(result.trend.at(-2)).toMatchObject({ week: '2026-11-23', runs: 1, otpPct: 0 });
    expect(result.trend[0].otpPct).toBeNull();
    // 22:30 UTC on Sunday is already Monday 01:30 in Nairobi.
    expect(weekKey(new Date('2026-11-29T22:30:00Z'))).toBe('2026-11-30');
  });

  it('ranks routes from least to most punctual', () => {
    const result = punctuality([
      run(1, 0), run(1, 0, { routeId: 2, route: { name: 'Route B' } }), run(2, 30, { routeId: 2, route: { name: 'Route B' } }),
    ], NOW);
    expect(result.byRoute.map((r) => [r.routeName, r.otpPct])).toEqual([['Route B', 50], ['Route A', 100]]);
  });
});

describe('fuel and cost', () => {
  it('measures distance from odometer gaps and works out cost per km', () => {
    const fill = (daysAgo, odometer, litres, price = 200) => ({
      busId: 1, bus: { licensePlate: 'KDA 001A' }, litres, pricePerLitre: price, totalCost: null, odometer,
      filledAt: new Date(NOW.getTime() - daysAgo * DAY),
    });
    const result = fuelAndCost([fill(20, 10000, 50), fill(10, 10400, 40), fill(2, 10800, 40)], NOW);
    expect(result.last30).toMatchObject({ litres: 130, cost: 26000, km: 800, costPerKm: 32.5, kmPerLitre: 6.2 });
    expect(result.monthly).toHaveLength(6);
    expect(result.byVehicle[0]).toMatchObject({ licensePlate: 'KDA 001A', km: 800 });
  });
});

describe('maintenance and compliance', () => {
  it('splits monthly cost by type and counts compliance and open defects', () => {
    const result = maintenanceAndCompliance({
      services: [
        { type: 'SERVICE', servicedAt: new Date(NOW.getTime() - 3 * DAY), totalCost: 12000 },
        { type: 'TYRES', servicedAt: new Date(NOW.getTime() - 5 * DAY), partsCost: 30000, labourCost: 2000 },
      ],
      buses: [{ odometerKm: 20000, maintenanceSchedules: [{ intervalKm: 5000, lastDoneOdometer: 14000 }, { intervalKm: 5000, lastDoneOdometer: 19500 }] }],
      documents: [{ expiresAt: new Date(NOW.getTime() - DAY) }, { expiresAt: new Date(NOW.getTime() + 10 * DAY) }],
      drivers: [{ licenseExpiry: new Date(NOW.getTime() + 300 * DAY) }],
      defects: [{ severity: 'HIGH', status: 'OPEN' }, { severity: 'LOW', status: 'RESOLVED', resolvedAt: new Date(NOW.getTime() - DAY) }],
    }, NOW);
    const thisMonth = result.monthlyCost.find((m) => m.month === '2026-11');
    expect(thisMonth).toMatchObject({ SERVICE: 12000, TYRES: 32000, total: 44000 });
    expect(result.schedules).toEqual({ ok: 1, dueSoon: 0, overdue: 1 });
    expect(result.compliance).toMatchObject({ valid: 1, expiring: 1, expired: 1, compliantPct: 33.3 });
    expect(result.defects).toMatchObject({ open: 1, resolvedLast30: 1 });
  });
});

describe('GET /api/admin/analytics/operations', () => {
  const app = createApp();
  let school, admin, driver, other, otherAdmin;

  beforeAll(async () => {
    await truncateAll();
    school = await createOrg({ profile: 'SCHOOL' });
    admin = await createMember(school, 'ORG_ADMIN');
    driver = await createMember(school, 'DRIVER');
    other = await createOrg({ profile: 'SCHOOL' });
    otherAdmin = await createMember(other, 'ORG_ADMIN');

    const now = Date.now();
    for (const [org, late] of [[school, 0], [school, 12], [other, 0]]) {
      const route = await db.route.create({ data: { organizationId: org.id, name: `Route ${org.id}` } });
      await db.tripRun.create({
        data: {
          organizationId: org.id, routeId: route.id,
          scheduledStart: new Date(now - DAY - 45 * MIN), scheduledArrival: new Date(now - DAY),
          actualArrival: new Date(now - DAY + late * MIN),
        },
      });
    }
  });
  afterAll(() => db.$disconnect());

  it('gives staff their own organisation\'s figures only', async () => {
    const res = await request(app).get('/api/admin/analytics/operations').set('Authorization', bearer(admin));
    expect(res.status).toBe(200);
    expect(res.body.punctuality.last30).toMatchObject({ runs: 2, onTime: 1, otpPct: 50 });
    expect(res.body.fuel.monthly).toHaveLength(6);
    expect(res.body.maintenance.monthlyCost).toHaveLength(6);

    const theirs = await request(app).get('/api/admin/analytics/operations').set('Authorization', bearer(otherAdmin));
    expect(theirs.body.punctuality.last30).toMatchObject({ runs: 1, otpPct: 100 });
  });

  it('is not available to drivers', async () => {
    const res = await request(app).get('/api/admin/analytics/operations').set('Authorization', bearer(driver));
    expect(res.status).toBe(403);
  });
});

function round(n) {
  return Math.round(n * 10) / 10;
}
