import crypto from 'crypto';
import prisma from '../config/db.js';
import { env } from '../config/env.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { MpesaError, maskPhone, mpesaConfigured, normalizePhone, parseCallback, stkPush } from '../services/mpesa.js';
import { RECHECK_INTERVAL_MS, TIER_PRICES, handleCallback, reconcile } from '../services/payments.js';

// A new request is refused while one sent this recently is still waiting
// on the payer's phone.
const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;
// Development only, without Daraja credentials: this number completes
// instantly so the flow can be tried locally.
const DEV_TEST_NUMBER = '254700000000';

const publicPayment = (p) => ({
  id: p.id,
  amount: p.amount,
  tier: p.tier,
  status: p.status,
  method: p.method,
  phone: maskPhone(p.phoneNumber),
  mpesaReceipt: p.mpesaReceipt,
  resultDesc: p.status === 'FAILED' ? p.resultDesc : null,
  createdAt: p.createdAt,
  paidAt: p.paidAt,
});

const ownStudent = (userId) => prisma.student.findFirst({ where: { userId } });

// POST /payments/initiate — { tier, phoneNumber }. Sends an M-Pesa PIN
// prompt for the tier's fee. The amount is always taken from the server.
export const initiatePayment = asyncHandler(async (req, res) => {
  const { tier } = req.body || {};
  const amount = TIER_PRICES[tier];
  if (!amount) return res.status(400).json({ error: 'Choose a valid fee tier.' });
  const phone = normalizePhone(req.body?.phoneNumber);
  if (!phone) return res.status(400).json({ error: 'Enter a Safaricom number such as 0712 345 678.' });

  const student = await ownStudent(req.user.id);
  if (!student) return res.status(404).json({ error: 'Student profile not found.' });

  const waiting = await prisma.payment.findFirst({
    where: { studentId: student.id, status: 'PENDING', createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) } },
  });
  if (waiting) {
    return res.status(409).json({ error: 'A payment request is already waiting on your phone. Complete or cancel it first.', payment: publicPayment(waiting) });
  }

  if (!mpesaConfigured()) {
    if (env.nodeEnv !== 'production' && phone === DEV_TEST_NUMBER) {
      const payment = await prisma.payment.create({
        data: {
          studentId: student.id, routeId: student.routeId, amount, tier, phoneNumber: phone, method: 'MPESA', status: 'PAID',
          paidAt: new Date(), resultCode: 0, resultDesc: 'Development test payment',
          checkoutRequestId: `DEV-${crypto.randomUUID()}`, mpesaReceipt: `DEV${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        },
      });
      await prisma.student.update({ where: { id: student.id }, data: { paymentTier: tier } });
      return res.status(201).json({ message: 'Development test payment completed.', payment: publicPayment(payment), testMode: true });
    }
    return res.status(503).json({ error: 'M-Pesa payments are not available yet. Please contact your transport office.' });
  }

  const payment = await prisma.payment.create({
    data: { studentId: student.id, routeId: student.routeId, amount, tier, phoneNumber: phone, method: 'MPESA', status: 'PENDING' },
  });
  try {
    const stk = await stkPush({ phone, amount, accountReference: `TT${student.id}`, description: `${tier} fee` });
    const sent = await prisma.payment.update({
      where: { id: payment.id },
      data: { checkoutRequestId: stk.checkoutRequestId, merchantRequestId: stk.merchantRequestId },
    });
    return res.status(201).json({
      message: `Check your phone (${maskPhone(phone)}) and enter your M-Pesa PIN to pay KES ${amount.toLocaleString('en-KE')}.`,
      payment: publicPayment(sent),
    });
  } catch (err) {
    if (!(err instanceof MpesaError)) throw err;
    console.error(`M-Pesa STK push failed for payment ${payment.id}:`, err.code, JSON.stringify(err.details));
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED', resultDesc: err.message.slice(0, 250) } });
    return res.status(err.status).json({ error: err.message });
  }
});

// GET /payments/:id — one of the caller's own payments. While it is
// pending, Safaricom is asked for the outcome (at most every 15 seconds),
// so the page can show the result even if the callback is slow.
export const getPaymentStatus = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const student = await ownStudent(req.user.id);
  let payment = Number.isInteger(id) && student
    ? await prisma.payment.findFirst({ where: { id, studentId: student.id } })
    : null;
  if (!payment) return res.status(404).json({ error: 'Payment not found.' });

  const due = !payment.lastCheckedAt || Date.now() - new Date(payment.lastCheckedAt) >= RECHECK_INTERVAL_MS;
  if (payment.status === 'PENDING' && payment.checkoutRequestId && mpesaConfigured() && due) {
    try {
      payment = await reconcile(payment);
    } catch (err) {
      if (!(err instanceof MpesaError)) throw err;
      console.error(`M-Pesa status check failed for payment ${payment.id}:`, err.code);
    }
  }
  res.json({ payment: publicPayment(payment) });
});

export const getMyPayments = asyncHandler(async (req, res) => {
  const student = await ownStudent(req.user.id);
  if (!student) return res.status(404).json({ error: 'Student profile not found.' });
  const payments = await prisma.payment.findMany({ where: { studentId: student.id }, orderBy: { createdAt: 'desc' } });
  res.json({ payments: payments.map(publicPayment), currentTier: student.paymentTier, prices: TIER_PRICES, mpesaAvailable: mpesaConfigured() });
});

function secretMatches(given) {
  const expected = env.mpesa.callbackSecret;
  if (!expected || typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

// POST /payments/mpesa/callback/:secret — Safaricom's STK result. Only the
// secret URL given to Daraja is accepted, and the result is confirmed with
// an STK query before anything is marked paid (see services/payments.js).
// Safaricom always gets a 200 for a well-formed request so it does not
// retry; anything that could not be applied is retried by the reconcile
// job.
export const mpesaCallback = asyncHandler(async (req, res) => {
  if (!mpesaConfigured() || !secretMatches(req.params.secret)) return res.status(404).json({ error: 'Not found.' });
  const cb = parseCallback(req.body);
  if (!cb) return res.status(400).json({ ResultCode: 1, ResultDesc: 'Invalid callback payload.' });

  try {
    const result = await handleCallback(cb);
    if (!result.found) console.warn(`M-Pesa callback for an unknown checkout request ${cb.checkoutRequestId}.`);
  } catch (err) {
    // Left pending; the reconcile job will pick it up.
    console.error(`M-Pesa callback for ${cb.checkoutRequestId} could not be processed:`, err.message);
  }
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});
