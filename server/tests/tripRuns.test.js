import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { atLocal, presentTrip, runSchedule } from '../src/services/tripRuns.js';
import { bearer, createMember, createOrg, db, truncateAll } from './helpers.js';

// "Start run" and "Arrived" in the driver app: recording operated runs for
// on-time performance.
const app = createApp();
const as = (member) => ({
  get: (path) => request(app).get(path).set('Authorization', bearer(member)),
  post: (path, body = {}) => request(app).post(path).set('Authorization', bearer(member)).send(body),
});

// "HH:MM" in Nairobi, `offsetMin` from now (clamped to the same day).
function eatTime(offsetMin) {
  const d = new Date(Date.now() + 3 * 3600e3 + offsetMin * 60e3);
  const now = new Date(Date.now() + 3 * 3600e3);
  if (d.getUTCDate() !== now.getUTCDate()) return null;
  return d.toISOString().slice(11, 16);
}

let org, admin, driver, otherDriver, route, bus, otherBus, runA, runB, laterRun, foreignRun;

beforeAll(async () => {
  await truncateAll();
  org = await createOrg({ profile: 'UNIVERSITY' });
  admin = await createMember(org, 'ORG_ADMIN');
  driver = await createMember(org, 'DRIVER');
  otherDriver = await createMember(org, 'DRIVER');
  route = await db.route.create({
    data: {
      organizationId: org.id, name: 'Route A', schoolArrival: '23:59',
      pickupPoints: { create: [{ organizationId: org.id, name: 'Sarit', tier: 'TOWN', order: 0 }] },
    },
  });
  bus = await db.bus.create({ data: { organizationId: org.id, licensePlate: 'KDA 100A', driverId: driver.profile.id, routeId: route.id } });
  otherBus = await db.bus.create({ data: { organizationId: org.id, licensePlate: 'KDA 200B', driverId: otherDriver.profile.id, routeId: route.id } });
  const everyDay = [1, 2, 3, 4, 5, 6, 7];
  const slot = (time, busId, label, direction = 'PICKUP') => db.pickupSlot.create({
    data: { organizationId: org.id, routeId: route.id, busId, time, label, direction, daysOfWeek: everyDay },
  });
  const earlier = eatTime(-5) || '00:00';
  runA = await slot(earlier, bus.id, 'Morning run');
  runB = await slot(earlier, bus.id, 'Second run', 'DROPOFF');
  laterRun = eatTime(150) && await slot(eatTime(150), bus.id, 'Evening run');
  foreignRun = await slot(earlier, otherBus.id, 'Other bus run');
});
afterAll(() => db.$disconnect());

describe('run schedule', () => {
  const r = { schoolArrival: '07:30', durationSeconds: 3000, pickupPoints: [] };
  it('is due at the campus for pickups and at the last stop for drop-offs', () => {
    const pickup = runSchedule(r, { time: '06:30', direction: 'PICKUP' }, '2026-12-01');
    expect(pickup.scheduledStart.toISOString()).toBe('2026-12-01T03:30:00.000Z');
    expect(pickup.arrivalTime).toBe('07:30');
    const dropoff = runSchedule({ ...r, pickupPoints: [] }, { time: '16:00', direction: 'DROPOFF' }, '2026-12-01');
    expect(dropoff.arrivalTime).toBe('16:50'); // no stops: start + route travel time
  });

  it('reports lateness against the scheduled arrival', () => {
    const scheduledArrival = atLocal('2026-12-01', '07:30');
    expect(presentTrip({ id: 1, scheduledArrival, actualStart: scheduledArrival, actualArrival: new Date(scheduledArrival.getTime() + 4 * 60e3) }))
      .toMatchObject({ status: 'ARRIVED', lateMinutes: 4, onTime: true });
    expect(presentTrip({ id: 1, scheduledArrival, actualStart: scheduledArrival, actualArrival: new Date(scheduledArrival.getTime() + 9 * 60e3) }))
      .toMatchObject({ lateMinutes: 9, onTime: false });
  });
});

describe('start run and arrived', () => {
  it('shows today\'s runs as not started', async () => {
    const res = await as(driver).get('/api/drivers/runs/today');
    expect(res.status).toBe(200);
    const a = res.body.runs.find((r) => r.id === runA.id);
    expect(a).toMatchObject({ trip: null, arrivalTime: '23:59' });
  });

  it('starts a run, marks the vehicle on a trip, and refuses a second start', async () => {
    const res = await as(driver).post(`/api/drivers/runs/${runA.id}/start`);
    expect(res.status).toBe(201);
    expect(res.body.trip).toMatchObject({ status: 'IN_PROGRESS', actualArrival: null });
    expect((await db.bus.findUnique({ where: { id: bus.id } })).status).toBe('IN_SERVICE');

    const again = await as(driver).post(`/api/drivers/runs/${runA.id}/start`);
    expect(again.status).toBe(409);
    expect(await db.tripRun.count({ where: { slotId: runA.id } })).toBe(1);
  });

  it('allows one run at a time', async () => {
    const res = await as(driver).post(`/api/drivers/runs/${runB.id}/start`);
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('Morning run');
  });

  it('records the arrival, frees the vehicle and shows the result', async () => {
    const res = await as(driver).post(`/api/drivers/runs/${runA.id}/arrive`);
    expect(res.status).toBe(200);
    expect(res.body.trip.status).toBe('ARRIVED');
    expect(typeof res.body.trip.lateMinutes).toBe('number');
    expect((await db.bus.findUnique({ where: { id: bus.id } })).status).toBe('OPERATIONAL');

    expect((await as(driver).post(`/api/drivers/runs/${runA.id}/arrive`)).status).toBe(409);
    const today = await as(driver).get('/api/drivers/runs/today');
    expect(today.body.runs.find((r) => r.id === runA.id).trip.status).toBe('ARRIVED');
  });

  it('needs a start before an arrival', async () => {
    expect((await as(driver).post(`/api/drivers/runs/${runB.id}/arrive`)).status).toBe(409);
  });

  it('refuses a run more than an hour before it starts', async () => {
    if (!laterRun) return; // too close to midnight in Nairobi to schedule one
    const res = await as(driver).post(`/api/drivers/runs/${laterRun.id}/start`);
    expect(res.status).toBe(409);
  });

  it('only lets drivers start runs of their own vehicle', async () => {
    expect((await as(driver).post(`/api/drivers/runs/${foreignRun.id}/start`)).status).toBe(404);
    expect((await as(driver).post('/api/drivers/runs/999999/start')).status).toBe(404);
    expect((await as(admin).post(`/api/drivers/runs/${runA.id}/start`)).status).toBe(403);
  });

  it('feeds the on-time performance chart', async () => {
    const res = await as(admin).get('/api/admin/analytics/operations');
    expect(res.body.punctuality.last30.runs).toBe(1);
  });
});
