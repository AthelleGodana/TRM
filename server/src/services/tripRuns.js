// Recording operated runs ("Start run" / "Arrived" in the driver app).
import { stopTimes, TIME_RE, toMinutes, fromMinutes } from './timetable.js';
import { OTP_GRACE_MINUTES } from './analytics.js';

// Run times are Kenyan local time (EAT, UTC+3, no daylight saving).
export const atLocal = (day, hhmm) => new Date(`${day}T${hhmm}:00+03:00`);

// A run may be started at most this long before its scheduled start.
export const EARLIEST_START_MINUTES = 60;

// When a run is due to start and to arrive on `day` (YYYY-MM-DD).
// Drop-offs are due at their last stop. Pickups are due at the campus: the
// route's arrival time when it is set and not before the last stop,
// otherwise the last stop. Without stops, the route's travel time is used.
export function runSchedule(route, slot, day, opts) {
  const startMin = toMinutes(slot.time);
  const stops = stopTimes(route, slot, opts);
  const lastStop = stops.length ? stops[stops.length - 1].minutes : null;

  let arrivalMin = lastStop;
  if (slot.direction !== 'DROPOFF' && TIME_RE.test(route.schoolArrival || '')) {
    const campus = toMinutes(route.schoolArrival);
    if (lastStop == null || campus >= lastStop) arrivalMin = campus;
  }
  if (arrivalMin == null || arrivalMin < startMin) {
    arrivalMin = startMin + Math.round((route.durationSeconds || 45 * 60) / 60);
  }
  return {
    scheduledStart: atLocal(day, slot.time),
    scheduledArrival: atLocal(day, fromMinutes(Math.min(arrivalMin, 23 * 60 + 59))),
    arrivalTime: fromMinutes(Math.min(arrivalMin, 23 * 60 + 59)),
  };
}

// The driver-facing view of a recorded run.
export function presentTrip(trip) {
  if (!trip) return null;
  const late = trip.actualArrival
    ? Math.round((new Date(trip.actualArrival) - new Date(trip.scheduledArrival)) / 60000)
    : null;
  return {
    id: trip.id,
    status: trip.actualArrival ? 'ARRIVED' : trip.actualStart ? 'IN_PROGRESS' : 'NOT_STARTED',
    actualStart: trip.actualStart,
    actualArrival: trip.actualArrival,
    scheduledArrival: trip.scheduledArrival,
    lateMinutes: late,
    onTime: late == null ? null : late <= OTP_GRACE_MINUTES,
  };
}
