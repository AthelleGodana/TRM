// Safaricom Daraja client for Lipa na M-Pesa Online (STK push).
//
// - Sandbox or production base URL from MPESA_ENV.
// - The OAuth token is cached until shortly before it expires.
// - Every request has a timeout and errors become MpesaError with a message
//   that is safe to show to the payer.
// Settings are read from env.mpesa on each call so tests can change them.
import { env } from '../config/env.js';

const BASE_URL = {
  sandbox: 'https://sandbox.safaricom.co.ke',
  production: 'https://api.safaricom.co.ke',
};
const EAT_MS = 3 * 3600 * 1000;

export class MpesaError extends Error {
  constructor(message, { status = 502, code, details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const mpesaConfigured = () => env.mpesa.configured;
const baseUrl = () => BASE_URL[env.mpesa.environment] || BASE_URL.sandbox;

// Daraja expects the timestamp in Kenyan time: YYYYMMDDHHmmss.
export function darajaTimestamp(date = new Date()) {
  return new Date(date.getTime() + EAT_MS).toISOString().replace(/\D/g, '').slice(0, 14);
}

// Accepts 07XXXXXXXX, 01XXXXXXXX, 7XXXXXXXX, 1XXXXXXXX, 2547..., +254 7...
// (spaces and dashes allowed) and returns 2547XXXXXXXX / 2541XXXXXXXX, or
// null when it is not a Kenyan mobile number.
export function normalizePhone(input) {
  const digits = String(input ?? '').replace(/[\s\-().]/g, '').replace(/^\+/, '');
  if (!/^\d+$/.test(digits)) return null;
  let local;
  if (/^254[17]\d{8}$/.test(digits)) local = digits.slice(3);
  else if (/^0[17]\d{8}$/.test(digits)) local = digits.slice(1);
  else if (/^[17]\d{8}$/.test(digits)) local = digits;
  else return null;
  return `254${local}`;
}

// "254712345678" -> "0712 *** 678", for showing back to the payer.
export const maskPhone = (msisdn) => (msisdn ? `0${msisdn.slice(3, 6)} *** ${msisdn.slice(-3)}` : null);

async function request(path, { method = 'GET', headers = {}, body } = {}) {
  let res;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(env.mpesa.timeoutMs),
    });
  } catch (err) {
    throw new MpesaError('M-Pesa is not responding right now. Please try again in a moment.', {
      status: 504, code: err.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK', details: err.message,
    });
  }
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 300) }; }
  return { ok: res.ok, status: res.status, data };
}

let cachedToken = null; // { value, expiresAt }

export function clearTokenCache() {
  cachedToken = null;
}

export async function getAccessToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.value;
  const { consumerKey, consumerSecret } = env.mpesa;
  const auth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
  const { ok, status, data } = await request('/oauth/v1/generate?grant_type=client_credentials', {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!ok || !data.access_token) {
    throw new MpesaError('M-Pesa payments are unavailable right now. Please try again later.', {
      status: 502, code: 'AUTH', details: { status, error: data.errorMessage || data.error_description || data },
    });
  }
  const ttl = Math.max(60, Number(data.expires_in) || 3599);
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (ttl - 60) * 1000 };
  return cachedToken.value;
}

function password(timestamp) {
  const { shortcode, passkey } = env.mpesa;
  return Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');
}

// Sends the PIN prompt to the payer's phone. Resolves with Daraja's request
// identifiers; throws MpesaError when Safaricom does not accept it.
export async function stkPush({ phone, amount, accountReference, description }) {
  const cfg = env.mpesa;
  const token = await getAccessToken();
  const timestamp = darajaTimestamp();
  const { ok, status, data } = await request('/mpesa/stkpush/v1/processrequest', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: {
      BusinessShortCode: cfg.shortcode,
      Password: password(timestamp),
      Timestamp: timestamp,
      TransactionType: cfg.transactionType,
      Amount: Math.round(Number(amount)),
      PartyA: phone,
      PartyB: cfg.partyB,
      PhoneNumber: phone,
      CallBackURL: `${cfg.callbackUrl}/${cfg.callbackSecret}`,
      AccountReference: (accountReference || cfg.accountReference).slice(0, 12),
      TransactionDesc: (description || 'Transport fee').slice(0, 13),
    },
  });
  if (status === 401) clearTokenCache();
  if (!ok || String(data.ResponseCode) !== '0' || !data.CheckoutRequestID) {
    throw new MpesaError(
      data.errorMessage ? `M-Pesa could not start the payment: ${data.errorMessage}` : 'M-Pesa could not start the payment. Please try again.',
      { status: 502, code: data.errorCode || 'STK_REJECTED', details: data },
    );
  }
  return {
    checkoutRequestId: data.CheckoutRequestID,
    merchantRequestId: data.MerchantRequestID,
    customerMessage: data.CustomerMessage,
  };
}

// Asks Safaricom for the outcome of an STK push. This is the authoritative
// check: the request is ours, made with our credentials, so a forged
// callback cannot fake its answer.
// Returns { state: 'PAID' | 'FAILED' | 'PENDING', resultCode, resultDesc }.
export async function stkQuery(checkoutRequestId) {
  const cfg = env.mpesa;
  const token = await getAccessToken();
  const timestamp = darajaTimestamp();
  const { ok, status, data } = await request('/mpesa/stkpushquery/v1/query', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: { BusinessShortCode: cfg.shortcode, Password: password(timestamp), Timestamp: timestamp, CheckoutRequestID: checkoutRequestId },
  });
  if (status === 401) clearTokenCache();

  // While the payer has not answered, Daraja replies with an error such as
  // 500.001.1001 "The transaction is being processed".
  if (!ok || data.ResultCode == null) {
    if (data.errorCode || status >= 500) {
      return { state: 'PENDING', resultCode: null, resultDesc: data.errorMessage || 'Waiting for the payer' };
    }
    throw new MpesaError('Could not check the payment with M-Pesa.', { status: 502, code: 'QUERY_FAILED', details: data });
  }
  const resultCode = Number(data.ResultCode);
  return {
    state: resultCode === 0 ? 'PAID' : 'FAILED',
    resultCode,
    resultDesc: data.ResultDesc || null,
  };
}

// Pulls the fields we use out of an STK callback body.
export function parseCallback(body) {
  const cb = body?.Body?.stkCallback;
  if (!cb || !cb.CheckoutRequestID) return null;
  const items = Object.fromEntries((cb.CallbackMetadata?.Item || []).map((i) => [i.Name, i.Value]));
  return {
    checkoutRequestId: String(cb.CheckoutRequestID),
    merchantRequestId: cb.MerchantRequestID ? String(cb.MerchantRequestID) : null,
    resultCode: Number(cb.ResultCode),
    resultDesc: cb.ResultDesc || null,
    amount: items.Amount != null ? Number(items.Amount) : null,
    receipt: items.MpesaReceiptNumber ? String(items.MpesaReceiptNumber) : null,
    phone: items.PhoneNumber != null ? String(items.PhoneNumber) : null,
  };
}
