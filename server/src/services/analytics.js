// Dashboard analytics: on-time performance, fuel and cost, and maintenance
// and compliance, computed from an organisation's own records. Pure
// functions over plain rows so they are easy to test; the controller loads
// the rows through the tenant client.
import { expiryStatus, scheduleStatus } from './fleet.js';

const DAY_MS = 24 * 3600 * 1000;
// Buckets follow Kenyan local time (EAT, UTC+3, no daylight saving), so a
// 06:30 run belongs to the right day and week.
const EAT_MS = 3 * 3600 * 1000;
// A run is on time when it arrives at most this many minutes late.
export const OTP_GRACE_MINUTES = 5;
export const SERVICE_TYPES = ['SERVICE', 'REPAIR', 'TYRES', 'INSPECTION', 'OTHER'];
const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

const local = (d) => new Date(new Date(d).getTime() + EAT_MS);
export const dayKey = (d) => local(d).toISOString().slice(0, 10);
export const monthKey = (d) => local(d).toISOString().slice(0, 7);

// Monday (local) of the week containing `d`, as YYYY-MM-DD.
export function weekKey(d) {
  const l = local(d);
  const back = (l.getUTCDay() + 6) % 7;
  return new Date(l.getTime() - back * DAY_MS).toISOString().slice(0, 10);
}

// The last `n` week keys (oldest first), ending with the current week.
function lastWeeks(now, n) {
  const current = new Date(`${weekKey(now)}T00:00:00Z`).getTime();
  return Array.from({ length: n }, (_, i) => new Date(current - (n - 1 - i) * 7 * DAY_MS).toISOString().slice(0, 10));
}

// The last `n` month keys (oldest first), ending with the current month.
function lastMonths(now, n) {
  const l = local(now);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth() - (n - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

const round = (n, dp = 0) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** dp) / 10 ** dp);
const pct = (part, whole) => (whole ? round((part / whole) * 100, 1) : null);
const num = (v) => (v == null ? 0 : Number(v));

// Minutes late at arrival (negative when early); null if not measurable.
export function lateMinutes(run) {
  if (run.status !== 'COMPLETED' || !run.actualArrival || !run.scheduledArrival) return null;
  return (new Date(run.actualArrival) - new Date(run.scheduledArrival)) / 60000;
}

function summariseRuns(runs) {
  let measured = 0;
  let onTime = 0;
  let delaySum = 0;
  let cancelled = 0;
  for (const r of runs) {
    if (r.status === 'CANCELLED') { cancelled += 1; continue; }
    const late = lateMinutes(r);
    if (late == null) continue;
    measured += 1;
    if (late <= OTP_GRACE_MINUTES) onTime += 1;
    delaySum += Math.max(0, late);
  }
  return {
    runs: measured,
    onTime,
    cancelled,
    otpPct: pct(onTime, measured),
    avgDelayMin: measured ? round(delaySum / measured, 1) : null,
  };
}

// ── On-time performance ────────────────────────────────────────────────────
export function punctuality(runs, now = new Date(), { weeks = 12 } = {}) {
  const keys = lastWeeks(now, weeks);
  const byWeek = new Map(keys.map((k) => [k, []]));
  for (const r of runs) byWeek.get(weekKey(r.scheduledStart))?.push(r);
  const trend = keys.map((week) => ({ week, ...summariseRuns(byWeek.get(week)) }));

  const since = (days) => now.getTime() - days * DAY_MS;
  const last30 = runs.filter((r) => new Date(r.scheduledStart).getTime() >= since(30));
  const prev30 = runs.filter((r) => {
    const t = new Date(r.scheduledStart).getTime();
    return t >= since(60) && t < since(30);
  });

  const routes = new Map();
  for (const r of last30) {
    if (!routes.has(r.routeId)) routes.set(r.routeId, { routeId: r.routeId, routeName: r.route?.name || `Route ${r.routeId}`, rows: [] });
    routes.get(r.routeId).rows.push(r);
  }
  const byRoute = [...routes.values()]
    .map(({ rows, ...route }) => ({ ...route, ...summariseRuns(rows) }))
    .filter((r) => r.runs > 0)
    .sort((a, b) => a.otpPct - b.otpPct);

  return {
    graceMinutes: OTP_GRACE_MINUTES,
    trend,
    last30: summariseRuns(last30),
    previous30: summariseRuns(prev30),
    byRoute,
  };
}

// ── Fuel and cost ──────────────────────────────────────────────────────────
// Distance comes from odometer readings: each fill-up's distance is the gap
// to the same vehicle's previous reading, credited to the later fill-up.
export function fuelAndCost(records, now = new Date(), { months = 6 } = {}) {
  const keys = lastMonths(now, months);
  const monthly = new Map(keys.map((k) => [k, { month: k, litres: 0, cost: 0, km: 0 }]));
  const since90 = now.getTime() - 90 * DAY_MS;
  const since30 = now.getTime() - 30 * DAY_MS;
  const vehicles = new Map();
  const last30 = { litres: 0, cost: 0, km: 0 };

  const byBus = new Map();
  for (const r of records) {
    if (!byBus.has(r.busId)) byBus.set(r.busId, []);
    byBus.get(r.busId).push(r);
  }
  for (const rows of byBus.values()) {
    rows.sort((a, b) => new Date(a.filledAt) - new Date(b.filledAt));
    let prevOdo = null;
    for (const r of rows) {
      const litres = num(r.litres);
      const cost = r.totalCost != null ? num(r.totalCost) : litres * num(r.pricePerLitre);
      const km = r.odometer != null && prevOdo != null && r.odometer > prevOdo ? r.odometer - prevOdo : 0;
      if (r.odometer != null) prevOdo = Math.max(prevOdo ?? 0, r.odometer);

      const m = monthly.get(monthKey(r.filledAt));
      if (m) { m.litres += litres; m.cost += cost; m.km += km; }
      const t = new Date(r.filledAt).getTime();
      if (t >= since30) { last30.litres += litres; last30.cost += cost; last30.km += km; }
      if (t >= since90) {
        if (!vehicles.has(r.busId)) {
          vehicles.set(r.busId, { busId: r.busId, licensePlate: r.bus?.licensePlate || `#${r.busId}`, litres: 0, cost: 0, km: 0 });
        }
        const v = vehicles.get(r.busId);
        v.litres += litres; v.cost += cost; v.km += km;
      }
    }
  }

  const finish = (x) => ({
    ...x,
    litres: round(x.litres),
    cost: round(x.cost),
    km: round(x.km),
    costPerKm: x.km ? round(x.cost / x.km, 1) : null,
    kmPerLitre: x.litres && x.km ? round(x.km / x.litres, 1) : null,
  });
  return {
    monthly: keys.map((k) => finish(monthly.get(k))),
    last30: finish(last30),
    byVehicle: [...vehicles.values()].map(finish).sort((a, b) => b.cost - a.cost),
  };
}

// ── Maintenance and compliance ─────────────────────────────────────────────
export function maintenanceAndCompliance({ services, buses, documents, drivers, defects }, now = new Date(), { months = 6 } = {}) {
  const keys = lastMonths(now, months);
  const monthly = new Map(keys.map((k) => [k, { month: k, ...Object.fromEntries(SERVICE_TYPES.map((t) => [t, 0])), total: 0 }]));
  for (const s of services) {
    const m = monthly.get(monthKey(s.servicedAt));
    if (!m) continue;
    const cost = s.totalCost != null ? num(s.totalCost) : num(s.partsCost) + num(s.labourCost);
    const type = SERVICE_TYPES.includes(s.type) ? s.type : 'OTHER';
    m[type] += cost;
    m.total += cost;
  }

  const schedules = { ok: 0, dueSoon: 0, overdue: 0 };
  for (const b of buses) {
    for (const s of b.maintenanceSchedules || []) {
      const { status } = scheduleStatus(s, b.odometerKm, now);
      if (status === 'OVERDUE') schedules.overdue += 1;
      else if (status === 'DUE_SOON') schedules.dueSoon += 1;
      else schedules.ok += 1;
    }
  }

  const compliance = { valid: 0, expiring: 0, expired: 0 };
  const count = (date) => {
    const st = expiryStatus(date, now);
    if (st === 'VALID') compliance.valid += 1;
    else if (st === 'EXPIRING') compliance.expiring += 1;
    else if (st === 'EXPIRED') compliance.expired += 1;
  };
  for (const d of documents) count(d.expiresAt);
  for (const d of drivers) count(d.licenseExpiry);
  const tracked = compliance.valid + compliance.expiring + compliance.expired;

  const openDefects = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  let resolved30 = 0;
  for (const d of defects) {
    if (d.status !== 'RESOLVED') openDefects[d.severity] = (openDefects[d.severity] || 0) + 1;
    else if (d.resolvedAt && new Date(d.resolvedAt).getTime() >= now.getTime() - 30 * DAY_MS) resolved30 += 1;
  }

  return {
    monthlyCost: keys.map((k) => {
      const m = monthly.get(k);
      return Object.fromEntries(Object.entries(m).map(([key, v]) => [key, typeof v === 'number' ? round(v) : v]));
    }),
    schedules,
    compliance: { ...compliance, tracked, compliantPct: pct(compliance.valid, tracked) },
    defects: {
      open: Object.values(openDefects).reduce((a, b) => a + b, 0),
      bySeverity: SEVERITIES.map((severity) => ({ severity, count: openDefects[severity] })),
      resolvedLast30: resolved30,
    },
  };
}
