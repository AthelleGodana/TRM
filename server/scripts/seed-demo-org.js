// Demo organisation: "Demo Academy", a SCHOOL with routes, vehicles,
// drivers, pupils and about three months of operating history (runs with
// on-time data, fuel, services, defects and documents), so the staff
// dashboard and fleet pages show what Transtrack does.
//
//   node scripts/seed-demo-org.js                       (uses DIRECT_DATABASE_URL)
//   DEMO_ADMIN_EMAIL=someone@gmail.com node scripts/seed-demo-org.js
//
// Safe to re-run: it deletes and rebuilds only the organisation with the
// slug "demo-academy" (dates are relative to today, so a re-run refreshes
// the history). Demo accounts have @demo.transtrack.local emails; they can
// sign in by email when the server runs with DEMO_LOGIN=true (for
// presentations). DEMO_ADMIN_EMAIL is made ORG_ADMIN so a real Google
// account can sign in too.
// Runs as the owner connection, so row-level security does not apply.
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

dotenv.config();

const SLUG = 'demo-academy';
const DEMO = '@demo.transtrack.local';
const DAY = 24 * 3600 * 1000;
const EAT = 3 * 3600 * 1000;
const WEEKS = 13;
const ADMIN_EMAIL = (process.env.DEMO_ADMIN_EMAIL || '').trim().toLowerCase();

const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL } },
});

// Deterministic randomness: the same history on every run.
function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261201);
const between = (a, b) => a + (b - a) * rnd();
const pick = (list) => list[Math.floor(rnd() * list.length)];

const now = new Date();
const daysAgo = (n) => new Date(now.getTime() - n * DAY);
const daysAhead = (n) => new Date(now.getTime() + n * DAY);
// Midnight (Nairobi) of the day `n` days ago, as a UTC Date.
function localMidnight(n) {
  const l = new Date(now.getTime() + EAT - n * DAY);
  return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()) - EAT);
}
const at = (midnight, hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(midnight.getTime() + (h * 60 + m) * 60000);
};

const ROUTES = [
  {
    name: 'Westlands Loop', arrival: '07:30', departure: '16:00', minutes: 50, trafficPenalty: 0,
    stops: [['Sarit Centre', 'TOWN', -1.2606, 36.8028], ['ABC Place', 'LAVINGTON', -1.2575, 36.7745], ['Kangemi', 'ADAMS', -1.2650, 36.7470]],
  },
  {
    name: 'Karen – Langata', arrival: '07:30', departure: '16:00', minutes: 55, trafficPenalty: 0.04,
    stops: [['Karen Shopping Centre', 'TOWN', -1.3196, 36.7071], ['Galleria Mall', 'LAVINGTON', -1.3365, 36.7700], ['Nairobi West', 'ADAMS', -1.3089, 36.8212]],
  },
  {
    name: 'Eastlands Express', arrival: '07:30', departure: '16:00', minutes: 60, trafficPenalty: 0.1,
    stops: [['Buruburu', 'TOWN', -1.2870, 36.8780], ['Donholm', 'LAVINGTON', -1.2965, 36.8900], ['Umoja', 'ADAMS', -1.2830, 36.9010]],
  },
];

const VEHICLES = [
  { plate: 'KDA 412B', type: 'BUS', make: 'Isuzu', model: 'NQR', year: 2021, capacity: 33, odo: 84200, lPer100: 24, route: 0, status: 'OPERATIONAL' },
  { plate: 'KDB 118C', type: 'BUS', make: 'Toyota', model: 'Coaster', year: 2022, capacity: 29, odo: 61500, lPer100: 18, route: 0, status: 'OPERATIONAL' },
  { plate: 'KCZ 905M', type: 'BUS', make: 'Nissan', model: 'Civilian', year: 2019, capacity: 26, odo: 142300, lPer100: 19, route: 1, status: 'OPERATIONAL' },
  { plate: 'KDC 330A', type: 'BUS', make: 'Isuzu', model: 'FRR', year: 2023, capacity: 51, odo: 38900, lPer100: 28, route: 1, status: 'IN_SERVICE' },
  { plate: 'KDE 271K', type: 'MINIBUS', make: 'Toyota', model: 'HiAce', year: 2024, capacity: 14, odo: 22100, lPer100: 12, route: 2, status: 'OPERATIONAL' },
  { plate: 'KCX 777P', type: 'BUS', make: 'Scania', model: 'K250', year: 2018, capacity: 62, odo: 198700, lPer100: 33, route: 2, status: 'IN_MAINTENANCE' },
];

const DRIVERS = [
  ['Peter', 'Otieno'], ['Grace', 'Wanjiku'], ['Samuel', 'Kiprono'], ['Mary', 'Achieng'], ['John', 'Mwangi'], ['Faith', 'Njeri'],
];
const PUPIL_FIRST = ['Baraka', 'Zawadi', 'Imani', 'Neema', 'Amani', 'Wanjiru', 'Kamau', 'Akinyi', 'Ochieng', 'Chebet', 'Mutua', 'Nyokabi', 'Kipchoge', 'Atieno', 'Mumbua', 'Juma'];
const PUPIL_LAST = ['Odhiambo', 'Kariuki', 'Mutiso', 'Wambui', 'Kiplagat', 'Omondi', 'Njoroge', 'Chepkoech', 'Maina', 'Owino'];
const STATIONS = ['Rubis Westlands', 'TotalEnergies Ngong Road', 'Shell Langata Road', 'Ola Energy Jogoo Road', 'Rubis Karen'];
const GARAGES = ['CMC Motors Workshop', 'Toyota Kenya Service Centre', 'Kenya Coach Industries', 'Tyre Express Industrial Area'];

// Diesel pump price (KES per litre) by months ago, roughly tracking EPRA reviews.
const DIESEL = [186.4, 188.9, 191.2, 189.7, 184.3, 182.8, 185.6, 187.1];

async function demoUser(email, firstName, lastName) {
  return prisma.user.upsert({
    where: { email },
    update: { firstName, lastName, name: `${firstName} ${lastName}` },
    create: { email, firstName, lastName, name: `${firstName} ${lastName}` },
  });
}

async function main() {
  const existing = await prisma.organization.findUnique({ where: { slug: SLUG } });
  if (existing) {
    await prisma.organization.delete({ where: { id: existing.id } });
    console.log(`Removed the previous ${existing.name} (id ${existing.id}).`);
  }

  const org = await prisma.organization.create({
    data: {
      slug: SLUG, name: 'Demo Academy', profile: 'SCHOOL', status: 'ACTIVE', approvedAt: now,
      fuelHubEnabled: true, branding: { displayName: 'Demo Academy' },
    },
  });
  const O = { organizationId: org.id };

  // ── People ───────────────────────────────────────────────────────────────
  if (ADMIN_EMAIL) {
    const admin = await prisma.user.upsert({
      where: { email: ADMIN_EMAIL },
      update: {},
      create: { email: ADMIN_EMAIL, firstName: 'Demo', lastName: 'Admin' },
    });
    await prisma.membership.create({ data: { ...O, userId: admin.id, role: 'ORG_ADMIN' } });
  }
  const demoAdmin = await demoUser(`admin${DEMO}`, 'Daniel', 'Mutai');
  await prisma.membership.create({ data: { ...O, userId: demoAdmin.id, role: 'ORG_ADMIN' } });
  const officer = await demoUser(`transport.officer${DEMO}`, 'Ruth', 'Kendi');
  await prisma.membership.create({ data: { ...O, userId: officer.id, role: 'FLEET_MANAGER' } });

  const drivers = [];
  for (const [i, [first, last]] of DRIVERS.entries()) {
    const user = await demoUser(`${first.toLowerCase()}.${last.toLowerCase()}${DEMO}`, first, last);
    await prisma.membership.create({ data: { ...O, userId: user.id, role: 'DRIVER' } });
    // One licence already expired and one expiring soon, for the compliance chart.
    const licenseExpiry = i === 4 ? daysAgo(12) : i === 2 ? daysAhead(18) : daysAhead(200 + i * 90);
    drivers.push(await prisma.driver.create({
      data: {
        ...O, userId: user.id, phone: `+2547${String(10000000 + i * 1234567).slice(0, 8)}`,
        employeeNo: `DA-${101 + i}`, licenseNumber: `DL-${480000 + i * 731}`, licenseClass: 'BCE',
        licenseExpiry, hireDate: daysAgo(400 + i * 120), status: 'ACTIVE',
      },
    }));
  }

  // ── Routes, stops and runs ───────────────────────────────────────────────
  const routes = [];
  for (const r of ROUTES) {
    const route = await prisma.route.create({
      data: { ...O, name: r.name, schoolArrival: r.arrival, schoolDeparture: r.departure, durationSeconds: r.minutes * 60 },
    });
    const points = [];
    for (const [order, [name, tier, lat, lng]] of r.stops.entries()) {
      points.push(await prisma.pickupPoint.create({ data: { ...O, routeId: route.id, name, tier, lat, lng, order } }));
    }
    routes.push({ ...r, route, points });
  }

  // ── Vehicles ─────────────────────────────────────────────────────────────
  const buses = [];
  for (const [i, v] of VEHICLES.entries()) {
    const bus = await prisma.bus.create({
      data: {
        ...O, licensePlate: v.plate, vehicleType: v.type, make: v.make, model: v.model, year: v.year,
        capacity: v.capacity, fuelType: 'DIESEL', ownership: i === 5 ? 'LEASED' : 'OWNED', status: v.status,
        routeId: routes[v.route].route.id, driverId: drivers[i].id, acquiredAt: daysAgo(365 * (2026 - v.year) + 30),
        odometerKm: v.odo,
      },
    });
    await prisma.vehicleAssignment.create({ data: { ...O, busId: bus.id, driverId: drivers[i].id, startedAt: daysAgo(180) } });
    buses.push({ ...v, bus, driver: drivers[i], odometer: v.odo });
  }

  // Each route: a morning pickup and an afternoon drop-off on its first
  // vehicle; Westlands has a second morning run on its second vehicle.
  const slots = [];
  for (const [ri, r] of routes.entries()) {
    const [first, second] = buses.filter((b) => b.route === ri);
    slots.push({ r, bus: first, direction: 'PICKUP', time: '06:30', label: 'Morning run', minutes: r.minutes });
    slots.push({ r, bus: first, direction: 'DROPOFF', time: r.departure, label: 'Afternoon run', minutes: r.minutes - 5 });
    if (ri === 0 && second) slots.push({ r, bus: second, direction: 'PICKUP', time: '06:45', label: 'Morning run 2', minutes: r.minutes - 10 });
  }
  for (const s of slots) {
    s.slot = await prisma.pickupSlot.create({
      data: {
        ...O, routeId: s.r.route.id, busId: s.bus.bus.id, direction: s.direction, time: s.time, label: s.label,
        capacity: s.bus.capacity, daysOfWeek: [1, 2, 3, 4, 5],
      },
    });
  }

  // ── Pupils and their bookings ────────────────────────────────────────────
  const pupilsPerRoute = [34, 30, 12];
  let pupils = 0;
  const westlandsPupils = [];
  for (const [ri, r] of routes.entries()) {
    const morning = slots.filter((s) => s.r === r && s.direction === 'PICKUP');
    const afternoon = slots.find((s) => s.r === r && s.direction === 'DROPOFF');
    for (let i = 0; i < pupilsPerRoute[ri]; i += 1) {
      const point = r.points[i % r.points.length];
      const student = await prisma.student.create({
        data: {
          ...O, firstName: pick(PUPIL_FIRST), lastName: pick(PUPIL_LAST), paymentTier: point.tier,
          routeId: r.route.id, arrivePickupPointId: point.id, departPickupPointId: point.id,
        },
      });
      const run = morning[i % morning.length];
      await prisma.rideBooking.create({ data: { ...O, studentId: student.id, direction: 'PICKUP', slotId: run.slot.id, pickupPointId: point.id } });
      await prisma.rideBooking.create({ data: { ...O, studentId: student.id, direction: 'DROPOFF', slotId: afternoon.slot.id, pickupPointId: point.id } });
      pupils += 1;
      if (ri === 0 && westlandsPupils.length < 2) westlandsPupils.push(student);
    }
  }

  // A parent account following two Westlands pupils.
  const parent = await demoUser(`parent${DEMO}`, 'Esther', 'Wairimu');
  await prisma.membership.create({ data: { ...O, userId: parent.id, role: 'PARENT' } });
  for (const pupil of westlandsPupils) {
    await prisma.passengerGuardian.create({ data: { ...O, studentId: pupil.id, userId: parent.id } });
  }

  // ── Operated runs with on-time data (weekdays, last 13 weeks) ────────────
  // Punctuality improves over the quarter as routes are re-timed, with one
  // wet week of heavy traffic; Eastlands is hit hardest by congestion.
  const runRows = [];
  const wetWeek = 6;
  for (let d = WEEKS * 7; d >= 0; d -= 1) {
    const midnight = localMidnight(d);
    const weekday = new Date(midnight.getTime() + EAT).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const week = Math.floor((WEEKS * 7 - d) / 7);
    for (const s of slots) {
      if (s.bus.status === 'IN_MAINTENANCE') continue;
      const scheduledStart = at(midnight, s.time);
      const scheduledArrival = new Date(scheduledStart.getTime() + s.minutes * 60000);
      if (scheduledArrival > now) continue;
      const base = { ...O, routeId: s.r.route.id, slotId: s.slot.id, busId: s.bus.bus.id, driverId: s.bus.driver.id, direction: s.direction, scheduledStart, scheduledArrival };
      if (rnd() < 0.015) { runRows.push({ ...base, status: 'CANCELLED' }); continue; }
      let onTimeChance = 0.76 + week * 0.014 - s.r.trafficPenalty - (weekday === 1 ? 0.03 : 0) - (week === wetWeek ? 0.2 : 0);
      if (s.direction === 'DROPOFF') onTimeChance -= 0.04;
      const late = rnd() < onTimeChance ? between(-4, 4.5) : between(6, week === wetWeek ? 38 : 24);
      const startLag = Math.max(-2, late * 0.4 + between(-1.5, 1.5));
      runRows.push({
        ...base, status: 'COMPLETED',
        actualStart: new Date(scheduledStart.getTime() + startLag * 60000),
        actualArrival: new Date(scheduledArrival.getTime() + late * 60000),
      });
    }
  }
  await prisma.tripRun.createMany({ data: runRows });

  // ── Fuel (two or three fill-ups a week per operating vehicle) ────────────
  const fuelRows = [];
  for (const b of buses) {
    // Start the odometer far enough back that it ends at today's reading.
    const dailyKm = between(120, 175);
    let odo = b.odo - Math.round(dailyKm * 7 * 31 * 0.86);
    let d = 7 * 31;
    while (d > 0) {
      const gap = pick([2, 3, 3, 4]);
      d -= gap;
      if (d < 0) break;
      const driven = Math.round(dailyKm * gap * between(0.75, 1.05));
      odo += driven;
      if (b.status === 'IN_MAINTENANCE' && d < 9) break;
      const litres = Math.round((driven * b.lPer100 / 100) * between(0.94, 1.08) * 10) / 10;
      const price = DIESEL[Math.min(DIESEL.length - 1, Math.floor(d / 30))];
      fuelRows.push({
        ...O, busId: b.bus.id, driverId: b.driver.id, litres, pricePerLitre: price,
        totalCost: Math.round(litres * price * 100) / 100, odometer: odo, station: pick(STATIONS),
        filledAt: new Date(at(localMidnight(d), '05:40').getTime() + between(0, 50) * 60000), source: 'MANUAL',
      });
    }
    b.odometer = odo;
    await prisma.bus.update({ where: { id: b.bus.id }, data: { odometerKm: odo } });
  }
  await prisma.fuelRecord.createMany({ data: fuelRows });

  // ── Maintenance schedules, service history, defects ──────────────────────
  for (const [i, b] of buses.entries()) {
    // Engine oil every 10,000 km: KDB 118C is overdue, KCZ 905M is due soon.
    const sinceOil = i === 1 ? 10650 : i === 2 ? 9450 : Math.round(between(2500, 7000));
    const oil = await prisma.maintenanceSchedule.create({
      data: { ...O, busId: b.bus.id, name: 'Engine oil and filter', intervalKm: 10000, lastDoneOdometer: b.odometer - sinceOil, lastDoneAt: daysAgo(Math.round(sinceOil / 150)) },
    });
    // Brakes every 90 days: KDC 330A is due within the fortnight.
    const brakes = await prisma.maintenanceSchedule.create({
      data: { ...O, busId: b.bus.id, name: 'Brake inspection', intervalDays: 90, lastDoneAt: daysAgo(i === 3 ? 80 : Math.round(between(10, 60))) },
    });
    await prisma.maintenanceSchedule.create({
      data: { ...O, busId: b.bus.id, name: 'NTSA annual inspection', intervalDays: 365, lastDoneAt: daysAgo(i === 5 ? 372 : Math.round(between(40, 300))) },
    });

    // Service history over six months.
    const services = [];
    for (let m = 5; m >= 0; m -= 1) {
      const when = daysAgo(m * 30 + Math.round(between(3, 25)));
      if (when > now) continue;
      if (rnd() < 0.7) {
        const parts = Math.round(between(9000, 21000));
        const labour = Math.round(between(4000, 9000));
        services.push({ ...O, busId: b.bus.id, scheduleId: oil.id, type: 'SERVICE', description: 'Routine service: oil, filters and checks', servicedAt: when, vendor: pick(GARAGES.slice(0, 3)), partsCost: parts, labourCost: labour, totalCost: parts + labour });
      }
      if (rnd() < 0.35) {
        const cost = Math.round(between(6000, 48000));
        services.push({ ...O, busId: b.bus.id, scheduleId: rnd() < 0.5 ? brakes.id : null, type: 'REPAIR', description: pick(['Brake pads replaced', 'Alternator repair', 'Suspension bushes', 'Door mechanism fixed', 'Clutch adjustment']), servicedAt: daysAgo(m * 30 + Math.round(between(1, 28))), vendor: pick(GARAGES), totalCost: cost });
      }
    }
    if (i % 2 === 0) {
      services.push({ ...O, busId: b.bus.id, type: 'TYRES', description: 'Four rear tyres', servicedAt: daysAgo(Math.round(between(20, 150))), vendor: GARAGES[3], partsCost: 96000, labourCost: 4000, totalCost: 100000 });
    }
    services.push({ ...O, busId: b.bus.id, type: 'INSPECTION', description: 'NTSA inspection and speed governor check', servicedAt: daysAgo(Math.round(between(15, 170))), vendor: 'NTSA Likoni Road', totalCost: 3500 });
    await prisma.serviceRecord.createMany({ data: services.filter((s) => s.servicedAt <= now) });
  }

  const defectRows = [
    [5, 'Brake fluid leak at the rear axle', 'CRITICAL', 'IN_PROGRESS', 6],
    [2, 'Front left tyre worn close to the limit', 'HIGH', 'OPEN', 3],
    [0, 'Emergency exit buzzer not working', 'HIGH', 'OPEN', 2],
    [3, 'Rattling from the rear door', 'MEDIUM', 'OPEN', 9],
    [4, 'Air conditioning weak', 'MEDIUM', 'OPEN', 5],
    [1, 'Seat belt on row 4 not retracting', 'MEDIUM', 'IN_PROGRESS', 4],
    [2, 'Interior light flickering', 'LOW', 'OPEN', 11],
    [0, 'Wiper blade streaking', 'LOW', 'OPEN', 1],
    [1, 'Indicator bulb out', 'LOW', 'RESOLVED', 20],
    [3, 'Mirror loose', 'MEDIUM', 'RESOLVED', 16],
    [4, 'Fuel cap seal cracked', 'LOW', 'RESOLVED', 25],
    [0, 'Horn intermittent', 'HIGH', 'RESOLVED', 40],
  ];
  for (const [bi, description, severity, status, ago] of defectRows) {
    await prisma.defectReport.create({
      data: {
        ...O, busId: buses[bi].bus.id, driverId: buses[bi].driver.id, description, severity, status,
        createdAt: daysAgo(ago),
        ...(status === 'RESOLVED' ? { resolvedAt: daysAgo(ago - 3), resolutionNote: 'Fixed at the depot.' } : {}),
      },
    });
  }

  // ── Compliance documents ─────────────────────────────────────────────────
  const docs = [];
  for (const [i, b] of buses.entries()) {
    docs.push({ ...O, entityType: 'VEHICLE', busId: b.bus.id, kind: 'INSURANCE', title: 'Comprehensive insurance', number: `POL-${77100 + i}`, issuedAt: daysAgo(300), expiresAt: i === 1 ? daysAhead(21) : daysAhead(65 + i * 30) });
    docs.push({ ...O, entityType: 'VEHICLE', busId: b.bus.id, kind: 'INSPECTION_CERT', title: 'NTSA inspection certificate', number: `INS-${5520 + i}`, issuedAt: daysAgo(200), expiresAt: i === 5 ? daysAgo(7) : daysAhead(120 + i * 25) });
    docs.push({ ...O, entityType: 'VEHICLE', busId: b.bus.id, kind: 'ROAD_LICENSE', title: 'PSV road service licence', number: `RSL-${3300 + i}`, issuedAt: daysAgo(150), expiresAt: i === 3 ? daysAhead(12) : daysAhead(210) });
  }
  for (const [i, d] of drivers.entries()) {
    docs.push({ ...O, entityType: 'DRIVER', driverId: d.id, kind: 'PSV_BADGE', title: 'PSV driver badge', number: `PSV-${9100 + i}`, issuedAt: daysAgo(330), expiresAt: i === 0 ? daysAgo(3) : daysAhead(90 + i * 40) });
    docs.push({ ...O, entityType: 'DRIVER', driverId: d.id, kind: 'MEDICAL', title: 'Medical certificate', number: `MED-${410 + i}`, issuedAt: daysAgo(180), expiresAt: i === 5 ? daysAhead(25) : daysAhead(185) });
  }
  await prisma.document.createMany({ data: docs });

  console.log(`Demo Academy (id ${org.id}): ${routes.length} routes, ${buses.length} vehicles, ${drivers.length} drivers, ${pupils} pupils, `
    + `${runRows.length} runs, ${fuelRows.length} fill-ups, ${docs.length} documents.`);
  console.log(ADMIN_EMAIL ? `Admin (Google): ${ADMIN_EMAIL}` : 'No DEMO_ADMIN_EMAIL set.');
  console.log(`Demo accounts (DEMO_LOGIN=true): admin${DEMO}, transport.officer${DEMO}, parent${DEMO}, `
    + `${DRIVERS.map(([f, l]) => `${f.toLowerCase()}.${l.toLowerCase()}`).join(', ')} (${DEMO}).`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
