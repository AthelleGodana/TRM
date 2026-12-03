// Live-location latency: how long a driver's GPS reading takes to reach a
// transport officer's live map through the API's Socket.IO server.
//
// Usage (from the server folder, with the API running on the seeded
// database and DEV_LOGIN=true):
//   node ../eval/latency.mjs . 30
//   API_URL=http://localhost:5055 node ../eval/latency.mjs . 30
//
// Arguments: the server folder (socket.io-client is loaded from its
// node_modules) and how many readings to send. Readings are 2.1 s apart
// because the server broadcasts a bus at most every 2 s (GPS.BROADCAST_MS
// in src/services/gpsIngest.js); faster readings are dropped by design.
// Signs in the demo driver (uni-driver) and transport officer (uni-officer)
// with the development-only demo sign-in. Each reading moves the bus about
// 60 m, like a bus in traffic. Latency is measured on one
// clock: from just before the driver emits until the officer receives it.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [serverDir = '.', secondsArg = '30'] = process.argv.slice(2);
const READINGS = Math.max(1, Number(secondsArg) || 30);
const INTERVAL_MS = 2100;
const API = (process.env.API_URL || 'http://localhost:5000').replace(/\/$/, '');
const require = createRequire(resolve(serverDir, 'package.json'));
const { io } = require('socket.io-client');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function token(email) {
  const res = await fetch(`${API}/api/auth/dev-login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.accessToken) throw new Error(`Sign-in failed for ${email}: ${res.status} ${body.error || ''}`);
  return body.accessToken;
}

function connect(accessToken) {
  return new Promise((ok, fail) => {
    const socket = io(API, { auth: { token: accessToken }, transports: ['websocket'], reconnection: false });
    socket.once('connect', () => ok(socket));
    socket.once('connect_error', (err) => fail(err));
  });
}

const call = (socket, event, payload) => new Promise((ok) => socket.emit(event, payload, ok));
const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];

console.log(`API ${API} · ${READINGS} readings, ${INTERVAL_MS / 1000} s apart`);
const [driverToken, officerToken] = await Promise.all([token('uni-driver@demo.transtrack.local'), token('uni-officer@demo.transtrack.local')]);
const [driver, officer] = await Promise.all([connect(driverToken), connect(officerToken)]);
const joined = await call(driver, 'driver:join', {});
if (!joined?.ok) throw new Error('The demo driver has no vehicle. Run npm run db:seed first.');

const sentAt = new Map();   // reading timestamp -> performance.now() at send
const latencies = [];
officer.on('bus:location', (update) => {
  const at = new Date(update.recordedAt ?? update.at ?? 0).getTime();
  const t0 = sentAt.get(at);
  if (t0 != null) { latencies.push(performance.now() - t0); sentAt.delete(at); }
});

// Start at Town Stage and head west ~60 m per reading.
let lat = -1.2864;
let lng = 36.8172;
let sent = 0;
for (let i = 0; i < READINGS; i += 1) {
  lng -= 0.00055;
  lat += (i % 2 ? 1 : -1) * 0.00005;
  const at = Date.now();
  sentAt.set(at, performance.now());
  driver.emit('driver:location', { lat, lng, at, accuracy: 8, speed: 12 }, () => {});
  sent += 1;
  await sleep(INTERVAL_MS);
}
await sleep(1500); // let the last broadcasts arrive

const sorted = [...latencies].sort((a, b) => a - b);
const fmt = (n) => (n == null ? '-' : `${n.toFixed(1)} ms`);
console.log(`sent ${sent}, received ${sorted.length}, median ${fmt(sorted.length ? percentile(sorted, 50) : null)}, p95 ${fmt(sorted.length ? percentile(sorted, 95) : null)}`
  + (sorted.length ? `, max ${fmt(sorted[sorted.length - 1])}` : ''));
driver.close();
officer.close();
process.exit(sorted.length === sent ? 0 : 1);
