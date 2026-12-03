import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { clearTokenCache, darajaTimestamp, maskPhone, normalizePhone } from '../src/services/mpesa.js';
import { PENDING_TIMEOUT_MS, reconcilePending } from '../src/services/payments.js';
import { bearer, createMember, createOrg, db, truncateAll } from './helpers.js';

// M-Pesa (Daraja STK push) payments. Safaricom is never called: fetch is
// replaced by a fake Daraja whose answers each test controls.
const app = createApp();
const SECRET = 'test-callback-secret-0123456789abcdef';
const CONFIG = {
  environment: 'sandbox', consumerKey: 'key', consumerSecret: 'secret', shortcode: '174379', passkey: 'passkey',
  transactionType: 'CustomerPayBillOnline', partyB: '174379', callbackUrl: 'https://transtrack.example/api/payments/mpesa/callback',
  callbackSecret: SECRET, accountReference: 'TRANSTRACK', timeoutMs: 2000, configured: true,
};
const original = { ...env.mpesa };

let org, student, otherStudent, admin;
let daraja; // { push, query } answers; calls are recorded
let calls;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function fakeDaraja() {
  calls = [];
  daraja = {
    push: { ResponseCode: '0', CheckoutRequestID: 'ws_CO_1', MerchantRequestID: 'mr_1', CustomerMessage: 'Success' },
    query: { ResultCode: '0', ResultDesc: 'The service request is processed successfully.' },
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), body });
    if (String(url).includes('/oauth/')) return json({ access_token: 'token', expires_in: '3599' });
    if (String(url).includes('/stkpush/v1/processrequest')) return typeof daraja.push === 'function' ? daraja.push(body) : json(daraja.push);
    if (String(url).includes('/stkpushquery/')) return daraja.query.status ? json(daraja.query.body, daraja.query.status) : json(daraja.query);
    throw new Error(`unexpected fetch ${url}`);
  });
}

const as = (member) => ({
  get: (path) => request(app).get(path).set('Authorization', bearer(member)),
  post: (path, body) => request(app).post(path).set('Authorization', bearer(member)).send(body),
});

const callback = (checkoutId, { code = 0, amount = 1500, receipt = 'SLK4H2ABCD', secret = SECRET } = {}) => request(app)
  .post(`/api/payments/mpesa/callback/${secret}`)
  .send({
    Body: {
      stkCallback: {
        MerchantRequestID: 'mr_1', CheckoutRequestID: checkoutId, ResultCode: code,
        ResultDesc: code === 0 ? 'The service request is processed successfully.' : 'Request cancelled by user',
        ...(code === 0 ? {
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: amount }, { Name: 'MpesaReceiptNumber', Value: receipt },
              { Name: 'TransactionDate', Value: 20261201101500 }, { Name: 'PhoneNumber', Value: 254712345678 },
            ],
          },
        } : {}),
      },
    },
  });

let checkoutSeq = 0;
async function startPayment(member = student, tier = 'TOWN') {
  checkoutSeq += 1;
  daraja.push = { ...daraja.push, CheckoutRequestID: `ws_CO_${checkoutSeq}` };
  const res = await as(member).post('/api/payments/initiate', { tier, phoneNumber: '0712 345 678' });
  return { res, checkoutId: `ws_CO_${checkoutSeq}` };
}

beforeAll(async () => {
  await truncateAll();
  org = await createOrg({ profile: 'UNIVERSITY' });
  student = await createMember(org, 'STUDENT');
  otherStudent = await createMember(org, 'STUDENT');
  admin = await createMember(org, 'ORG_ADMIN');
});
beforeEach(async () => {
  Object.assign(env.mpesa, CONFIG);
  clearTokenCache();
  fakeDaraja();
  await db.payment.deleteMany({});
  await db.student.updateMany({ data: { paymentTier: 'TOWN' } });
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  Object.assign(env.mpesa, original);
  await db.$disconnect();
});

describe('Daraja helpers', () => {
  it('normalises Kenyan mobile numbers and rejects anything else', () => {
    for (const n of ['0712345678', '0712 345 678', '+254712345678', '254712345678', '712345678', '0110 123 456']) {
      expect(normalizePhone(n)).toMatch(/^254[17]\d{8}$/);
    }
    for (const n of ['', '12345', '0812345678', '25471234567', '+1 202 555 0100', 'abc']) {
      expect(normalizePhone(n)).toBeNull();
    }
    expect(maskPhone('254712345678')).toBe('0712 *** 678');
  });

  it('builds the timestamp in Kenyan time', () => {
    expect(darajaTimestamp(new Date('2026-12-01T21:30:05Z'))).toBe('20261202003005');
  });
});

describe('starting a payment', () => {
  it('sends an STK push for the tier price and records it pending', async () => {
    const { res, checkoutId } = await startPayment(student, 'ADAMS');
    expect(res.status).toBe(201);
    expect(res.body.payment).toMatchObject({ status: 'PENDING', tier: 'ADAMS', phone: '0712 *** 678' });

    const push = calls.find((c) => c.url.includes('processrequest')).body;
    expect(push).toMatchObject({
      Amount: 4000, PartyA: '254712345678', PhoneNumber: '254712345678', BusinessShortCode: '174379', PartyB: '174379',
      TransactionType: 'CustomerPayBillOnline', CallBackURL: `${CONFIG.callbackUrl}/${SECRET}`,
    });
    expect(push.Timestamp).toMatch(/^\d{14}$/);
    const row = await db.payment.findFirst({ where: { checkoutRequestId: checkoutId } });
    expect(row).toMatchObject({ status: 'PENDING', phoneNumber: '254712345678', merchantRequestId: 'mr_1' });
  });

  it('ignores any amount sent by the client and rejects bad input', async () => {
    const tampered = await as(student).post('/api/payments/initiate', { tier: 'TOWN', phoneNumber: '0712345678', amount: 1 });
    expect(tampered.status).toBe(201);
    expect(calls.find((c) => c.url.includes('processrequest')).body.Amount).toBe(1500);

    await db.payment.deleteMany({});
    expect((await as(student).post('/api/payments/initiate', { tier: 'GOLD', phoneNumber: '0712345678' })).status).toBe(400);
    expect((await as(student).post('/api/payments/initiate', { tier: 'TOWN', phoneNumber: '12345' })).status).toBe(400);
  });

  it('refuses a second request while one is waiting on the phone', async () => {
    await startPayment();
    const again = await startPayment();
    expect(again.res.status).toBe(409);
  });

  it('marks the payment failed and explains when Safaricom rejects the push', async () => {
    daraja.push = () => json({ requestId: 'x', errorCode: '400.002.02', errorMessage: 'Bad Request - Invalid PhoneNumber' }, 400);
    const res = await as(student).post('/api/payments/initiate', { tier: 'TOWN', phoneNumber: '0712345678' });
    expect(res.status).toBe(502);
    expect(res.body.error).toContain('Invalid PhoneNumber');
    expect((await db.payment.findFirst()).status).toBe('FAILED');
  });

  it('says payments are unavailable instead of faking one when M-Pesa is not configured', async () => {
    Object.assign(env.mpesa, { configured: false });
    const res = await as(student).post('/api/payments/initiate', { tier: 'TOWN', phoneNumber: '0712345678' });
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(0);
    expect(await db.payment.count()).toBe(0);
  });

  it('is only for students', async () => {
    expect((await as(admin).post('/api/payments/initiate', { tier: 'TOWN', phoneNumber: '0712345678' })).status).toBe(403);
  });
});

describe('the callback', () => {
  it('marks the payment paid and applies the tier once Safaricom confirms it', async () => {
    const { checkoutId } = await startPayment(student, 'LAVINGTON');
    const res = await callback(checkoutId, { amount: 2500 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ResultCode: 0, ResultDesc: 'Accepted' });

    const row = await db.payment.findFirst({ where: { checkoutRequestId: checkoutId } });
    expect(row).toMatchObject({ status: 'PAID', mpesaReceipt: 'SLK4H2ABCD', resultCode: 0 });
    expect(row.paidAt).not.toBeNull();
    expect((await db.student.findUnique({ where: { id: student.profile.id } })).paymentTier).toBe('LAVINGTON');
    // The success was checked with Safaricom, not taken from the callback.
    expect(calls.some((c) => c.url.includes('stkpushquery') && c.body.CheckoutRequestID === checkoutId)).toBe(true);
  });

  it('ignores requests without the secret', async () => {
    const { checkoutId } = await startPayment();
    expect((await callback(checkoutId, { secret: 'wrong-secret-wrong-secret-wrong' })).status).toBe(404);
    // The old address without a secret is no longer a callback at all.
    expect([401, 404]).toContain((await request(app).post('/api/payments/mpesa/callback').send({})).status);
    expect((await db.payment.findFirst()).status).toBe('PENDING');
  });

  it('does not trust a forged success that Safaricom does not confirm', async () => {
    const { checkoutId } = await startPayment();
    daraja.query = { ResultCode: '1032', ResultDesc: 'Request cancelled by user' };
    await callback(checkoutId);
    const row = await db.payment.findFirst();
    expect(row).toMatchObject({ status: 'FAILED', resultCode: 1032, mpesaReceipt: null });
    expect((await db.student.findUnique({ where: { id: student.profile.id } })).paymentTier).toBe('TOWN');
  });

  it('leaves a payment pending when the callback amount does not match', async () => {
    const { checkoutId } = await startPayment(student, 'ADAMS');
    await callback(checkoutId, { amount: 1 });
    expect((await db.payment.findFirst()).status).toBe('PENDING');
  });

  it('handles a repeated callback once', async () => {
    const { checkoutId } = await startPayment();
    await callback(checkoutId);
    const queries = calls.filter((c) => c.url.includes('stkpushquery')).length;
    const again = await callback(checkoutId);
    expect(again.status).toBe(200);
    expect(calls.filter((c) => c.url.includes('stkpushquery')).length).toBe(queries);
    expect(await db.payment.count({ where: { status: 'PAID' } })).toBe(1);
  });

  it('never credits the same receipt twice', async () => {
    const first = await startPayment(student);
    await callback(first.checkoutId, { receipt: 'SLKDUPLICATE' });
    const second = await startPayment(otherStudent);
    await callback(second.checkoutId, { receipt: 'SLKDUPLICATE' });
    expect((await db.payment.findFirst({ where: { checkoutRequestId: second.checkoutId } })).status).toBe('PENDING');
  });

  it('records a cancelled payment as failed', async () => {
    const { checkoutId } = await startPayment();
    daraja.query = { ResultCode: '1032', ResultDesc: 'Request cancelled by user' };
    await callback(checkoutId, { code: 1032 });
    expect((await db.payment.findFirst()).status).toBe('FAILED');
  });
});

describe('checking status and reconciling', () => {
  it('lets the payer see their own payment and asks Safaricom while it is pending', async () => {
    const { res } = await startPayment();
    daraja.query = { status: 500, body: { errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' } };
    const pending = await as(student).get(`/api/payments/${res.body.payment.id}`);
    expect(pending.body.payment.status).toBe('PENDING');

    await db.payment.update({ where: { id: res.body.payment.id }, data: { lastCheckedAt: null } });
    daraja.query = { ResultCode: '0', ResultDesc: 'ok' };
    const paid = await as(student).get(`/api/payments/${res.body.payment.id}`);
    expect(paid.body.payment.status).toBe('PAID');

    expect((await as(otherStudent).get(`/api/payments/${res.body.payment.id}`)).status).toBe(404);
  });

  it('settles payments whose callback never came, and fails stale unanswered ones', async () => {
    const answered = await startPayment(student);
    const unanswered = await startPayment(otherStudent);
    const later = new Date(Date.now() + 2 * 60 * 1000);

    daraja.query = { ResultCode: '0', ResultDesc: 'ok' };
    await db.payment.update({ where: { checkoutRequestId: unanswered.checkoutId }, data: { lastCheckedAt: later } });
    const first = await reconcilePending(later);
    expect(first).toMatchObject({ checked: 1, paid: 1 });
    expect((await db.payment.findFirst({ where: { checkoutRequestId: answered.checkoutId } })).status).toBe('PAID');

    daraja.query = { status: 500, body: { errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' } };
    const stale = new Date(Date.now() + PENDING_TIMEOUT_MS + 60 * 1000);
    const second = await reconcilePending(stale);
    expect(second).toMatchObject({ checked: 1, failed: 1 });
    expect((await db.payment.findFirst({ where: { checkoutRequestId: unanswered.checkoutId } })).status).toBe('FAILED');
  });

  it('counts revenue under the tier each payment was for', async () => {
    for (const [tier, amount] of [['TOWN', 1500], ['LAVINGTON', 2500]]) {
      await db.payment.create({ data: { organizationId: org.id, studentId: student.profile.id, amount, tier, status: 'PAID', paidAt: new Date() } });
    }
    const res = await as(admin).get('/api/admin/billing/overview');
    expect(res.status).toBe(200);
    expect(res.body.revenueByTier).toEqual([
      { tier: 'TOWN', revenue: 1500 }, { tier: 'LAVINGTON', revenue: 2500 }, { tier: 'ADAMS', revenue: 0 },
    ]);
  });

  it('lists the payer\'s history without exposing the full phone number', async () => {
    await startPayment();
    const res = await as(student).get('/api/payments/history');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mpesaAvailable: true, prices: { TOWN: 1500, LAVINGTON: 2500, ADAMS: 4000 } });
    expect(res.body.payments[0].phone).toBe('0712 *** 678');
    expect(JSON.stringify(res.body)).not.toContain('254712345678');
  });
});
