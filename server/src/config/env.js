import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
dotenv.config();

const nodeEnv = process.env.NODE_ENV || 'development';

if (nodeEnv === 'production' && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be set in production.');
}

const bool = (value, fallback) => (value == null || value === '' ? fallback : value === 'true');
const int = (value, fallback) => (value ? Number.parseInt(value, 10) : fallback);
const lower = (value) => (value ? value.trim().toLowerCase() : null);

if (nodeEnv === 'production' && process.env.DEV_LOGIN === 'true') {
  throw new Error('DEV_LOGIN must not be enabled in production.');
}

export const env = {
  port: process.env.PORT || 5000,
  nodeEnv,
  jwtSecret: process.env.JWT_SECRET || 'dev_secret_change_me',
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || '15m',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',

  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  refreshTokenTtlDays: int(process.env.REFRESH_TOKEN_TTL_DAYS, 30),
  // A refresh token presented again within this window after rotation is
  // treated as a concurrent refresh (e.g. two tabs), not as theft.
  refreshReuseGraceSeconds: int(process.env.REFRESH_REUSE_GRACE_SECONDS, 10),
  cookieSecure: bool(process.env.COOKIE_SECURE, true),
  invitationTtlDays: int(process.env.INVITATION_TTL_DAYS, 14),
  superAdminEmail: lower(process.env.SUPER_ADMIN_EMAIL),
  defaultOrgAdminEmail: lower(process.env.DEFAULT_ORG_ADMIN_EMAIL),
  legacyPasswordLogin: bool(process.env.LEGACY_PASSWORD_LOGIN, false),
  // Development-only "sign in as a demo user" for seeded @demo.transtrack.local
  // accounts. Refused in production (see the check below).
  devLogin: bool(process.env.DEV_LOGIN, false),
  // Sign-in to the Demo Academy demo accounts by email, for presentations.
  // Allowed in production; only ever reaches @demo.transtrack.local users
  // of the demo organisation (see session.controller.js).
  demoLogin: bool(process.env.DEMO_LOGIN, false),
  // GPS points older than this are deleted daily; 0 keeps them forever.
  gpsRetentionDays: int(process.env.GPS_RETENTION_DAYS, 90),

  // Road routing (OSRM) for route lines and ETAs, computed when a route is
  // saved. Defaults to the free public OSRM server; set ROUTING_URL to a
  // self-hosted OSRM in production, or to an empty string to turn it off.
  routing: {
    url: (process.env.ROUTING_URL ?? 'https://router.project-osrm.org').replace(/\/+$/, ''),
    profile: process.env.ROUTING_PROFILE || 'driving',
    timeoutMs: int(process.env.ROUTING_TIMEOUT_MS, 10000),
  },
  // Place search for adding stops (OpenStreetMap Nominatim). Empty turns it off.
  geocoding: {
    url: (process.env.GEOCODING_URL ?? 'https://nominatim.openstreetmap.org').replace(/\/+$/, ''),
    countryCodes: process.env.GEOCODING_COUNTRY_CODES ?? 'ke',
    contactEmail: process.env.GEOCODING_CONTACT_EMAIL || '',
  },

  // Uploaded vehicle/driver documents. Files are stored here (one folder per
  // organisation) and only served through the authenticated API.
  uploadDir: process.env.UPLOAD_DIR || fileURLToPath(new URL('../../uploads/', import.meta.url)),
  uploadMaxBytes: int(process.env.UPLOAD_MAX_BYTES, 10 * 1024 * 1024),

  rides: {
    // Seconds a vehicle waits at each stop, added to the road travel time
    // when working out stop times for a run.
    stopDwellSeconds: int(process.env.STOP_DWELL_SECONDS, 60),
    // Passengers can change a day's ride until this many minutes before the
    // run reaches their stop.
    bookingCutoffMinutes: int(process.env.BOOKING_CUTOFF_MINUTES, 60),
    // How many days ahead passengers can see and change.
    horizonDays: int(process.env.RIDES_HORIZON_DAYS, 14),
  },

  fuel: {
    // 'null' (default) or 'http'. 'http' is only used for organisations
    // with aiFuelAnalyticsEnabled; everyone else gets the null provider.
    provider: (process.env.FUEL_ANALYTICS_PROVIDER || 'null').toLowerCase(),
    serviceUrl: process.env.AI_FUEL_SERVICE_URL || '',
    serviceSecret: process.env.AI_FUEL_SERVICE_SECRET || '',
    timeoutMs: int(process.env.AI_FUEL_SERVICE_TIMEOUT_MS, 30000),
    jobEnabled: bool(process.env.FUEL_ANALYSIS_JOB_ENABLED, false),
    jobIntervalMinutes: int(process.env.FUEL_ANALYSIS_INTERVAL_MINUTES, 1440),
    lookbackDays: int(process.env.FUEL_ANALYSIS_LOOKBACK_DAYS, 90),
  },

  mpesa: mpesaConfig(),
};

// M-Pesa (Daraja STK push). Configured only when every required value is
// set; a partial configuration is a mistake, so it stops the server rather
// than failing on the first payment.
function mpesaConfig() {
  const e = process.env;
  const trim = (v) => (v == null ? '' : String(v).trim());
  const cfg = {
    environment: trim(e.MPESA_ENV).toLowerCase() || 'sandbox',
    consumerKey: trim(e.MPESA_CONSUMER_KEY),
    consumerSecret: trim(e.MPESA_CONSUMER_SECRET),
    // Business short code: the paybill, or for Buy Goods the store number.
    shortcode: trim(e.MPESA_SHORTCODE),
    passkey: trim(e.MPESA_PASSKEY),
    // CustomerPayBillOnline (paybill) or CustomerBuyGoodsOnline (till).
    transactionType: trim(e.MPESA_TRANSACTION_TYPE) || 'CustomerPayBillOnline',
    // Who receives the money: the paybill (default) or the till number.
    partyB: trim(e.MPESA_PARTY_B) || trim(e.MPESA_SHORTCODE),
    // Public URL of POST /api/payments/mpesa/callback (without the secret).
    callbackUrl: trim(e.MPESA_CALLBACK_URL).replace(/\/+$/, ''),
    // Appended to the callback URL; requests without it are ignored.
    callbackSecret: trim(e.MPESA_CALLBACK_SECRET),
    accountReference: (trim(e.MPESA_ACCOUNT_REFERENCE) || 'TRANSTRACK').slice(0, 12),
    timeoutMs: int(e.MPESA_TIMEOUT_MS, 15000),
  };
  const required = ['consumerKey', 'consumerSecret', 'shortcode', 'passkey', 'callbackUrl', 'callbackSecret'];
  const missing = required.filter((k) => !cfg[k]);
  cfg.configured = missing.length === 0;
  const anySet = missing.length < required.length;

  if (anySet && !cfg.configured) {
    throw new Error(`M-Pesa is partly configured; also set: ${missing.map((k) => 'MPESA_' + k.replace(/[A-Z]/g, (c) => '_' + c).toUpperCase()).join(', ')}.`);
  }
  if (!['sandbox', 'production'].includes(cfg.environment)) {
    throw new Error('MPESA_ENV must be "sandbox" or "production".');
  }
  if (!['CustomerPayBillOnline', 'CustomerBuyGoodsOnline'].includes(cfg.transactionType)) {
    throw new Error('MPESA_TRANSACTION_TYPE must be CustomerPayBillOnline or CustomerBuyGoodsOnline.');
  }
  if (cfg.configured) {
    if (cfg.callbackSecret.length < 24) throw new Error('MPESA_CALLBACK_SECRET must be at least 24 characters.');
    if (nodeEnv === 'production' && !cfg.callbackUrl.startsWith('https://')) {
      throw new Error('MPESA_CALLBACK_URL must use https in production.');
    }
  }
  return cfg;
}
