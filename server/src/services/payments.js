// Transport fee payments with M-Pesa STK push.
//
// A payment is created PENDING before the PIN prompt is sent, and becomes
// PAID or FAILED only from Safaricom's own answer: an STK callback that is
// confirmed with an STK query, or the query alone (status checks and the
// reconcile job). Applying an outcome only ever moves a PENDING payment,
// so repeated callbacks and checks are harmless.
import prisma, { asTenant, systemPrisma, tenantTransaction } from '../config/db.js';
import { stkQuery } from './mpesa.js';

// Fee per tier (KES).
export const TIER_PRICES = { TOWN: 1500, LAVINGTON: 2500, ADAMS: 4000 };
const tierForAmount = (amount) => Object.keys(TIER_PRICES).find((t) => TIER_PRICES[t] === Number(amount)) || null;

// The payer has about a minute to answer the prompt; after this a payment
// that Safaricom still reports as unanswered is treated as failed.
export const PENDING_TIMEOUT_MS = 10 * 60 * 1000;
// Don't ask Safaricom about the same payment more often than this.
export const RECHECK_INTERVAL_MS = 15 * 1000;

// Moves a PENDING payment to PAID or FAILED (inside the tenant context).
// Returns the payment as it now stands.
export async function applyOutcome(paymentId, { state, resultCode = null, resultDesc = null, receipt = null }) {
  return tenantTransaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.status !== 'PENDING' || state === 'PENDING') return payment;

    const data = { status: state, resultCode, resultDesc, lastCheckedAt: new Date() };
    if (state === 'PAID') {
      data.paidAt = new Date();
      if (receipt) data.mpesaReceipt = receipt;
    }
    const moved = await tx.payment.updateMany({ where: { id: paymentId, status: 'PENDING' }, data });
    if (moved.count === 0) return tx.payment.findUnique({ where: { id: paymentId } });

    if (state === 'PAID') {
      const tier = payment.tier || tierForAmount(payment.amount);
      if (tier) await tx.student.update({ where: { id: payment.studentId }, data: { paymentTier: tier } });
    }
    return tx.payment.findUnique({ where: { id: paymentId } });
  });
}

// Asks Safaricom about a pending payment and applies the answer. Payments
// still unanswered after PENDING_TIMEOUT_MS are failed. Runs inside the
// tenant context.
export async function reconcile(payment, now = new Date()) {
  if (payment.status !== 'PENDING' || !payment.checkoutRequestId) return payment;
  await prisma.payment.update({ where: { id: payment.id }, data: { lastCheckedAt: now } });
  const result = await stkQuery(payment.checkoutRequestId);
  if (result.state === 'PENDING') {
    if (now - new Date(payment.createdAt) > PENDING_TIMEOUT_MS) {
      return applyOutcome(payment.id, { state: 'FAILED', resultCode: 1037, resultDesc: 'No response from the phone in time.' });
    }
    return prisma.payment.findUnique({ where: { id: payment.id } });
  }
  return applyOutcome(payment.id, result);
}

// Handles a (secret-URL) STK callback. A success is only accepted when an
// STK query confirms it and the amount matches; the callback contributes
// the receipt number, which the query does not return.
export async function handleCallback(cb) {
  const found = await systemPrisma.payment.findUnique({
    where: { checkoutRequestId: cb.checkoutRequestId },
    select: { id: true, organizationId: true },
  });
  if (!found) return { found: false };

  return asTenant(found.organizationId, async () => {
    const payment = await prisma.payment.findUnique({ where: { id: found.id } });
    if (payment.status !== 'PENDING') return { found: true, payment, duplicate: true };

    const confirmed = await stkQuery(payment.checkoutRequestId);
    if (confirmed.state === 'PENDING') {
      await prisma.payment.update({ where: { id: payment.id }, data: { lastCheckedAt: new Date() } });
      return { found: true, payment, deferred: true };
    }
    if (confirmed.state === 'PAID') {
      const amountOk = cb.amount == null || Math.round(cb.amount) === Math.round(Number(payment.amount));
      if (cb.resultCode !== 0 || !amountOk) {
        console.warn(`M-Pesa callback for payment ${payment.id} disagrees with the STK query (callback ${cb.resultCode}, amount ${cb.amount}); left pending for review.`);
        return { found: true, payment, mismatch: true };
      }
      const receiptTaken = cb.receipt && await systemPrisma.payment.findFirst({ where: { mpesaReceipt: cb.receipt, NOT: { id: payment.id } }, select: { id: true } });
      if (receiptTaken) {
        console.warn(`M-Pesa receipt ${cb.receipt} is already recorded on another payment; payment ${payment.id} left pending for review.`);
        return { found: true, payment, mismatch: true };
      }
      return { found: true, payment: await applyOutcome(payment.id, { ...confirmed, receipt: cb.receipt }) };
    }
    return { found: true, payment: await applyOutcome(payment.id, confirmed) };
  });
}

// Background reconcile: checks pending payments whose callback may have
// been missed. Uses the system connection to find them across tenants, then
// works on each inside its own tenant context.
export async function reconcilePending(now = new Date(), { minAgeMs = 60 * 1000, limit = 50 } = {}) {
  const due = await systemPrisma.payment.findMany({
    where: {
      status: 'PENDING',
      checkoutRequestId: { not: null },
      createdAt: { lte: new Date(now.getTime() - minAgeMs) },
      OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lte: new Date(now.getTime() - RECHECK_INTERVAL_MS) } }],
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: { id: true, organizationId: true },
  });
  const results = { checked: 0, paid: 0, failed: 0, errors: 0 };
  for (const { id, organizationId } of due) {
    try {
      const after = await asTenant(organizationId, async () => reconcile(await prisma.payment.findUnique({ where: { id } }), now));
      results.checked += 1;
      if (after?.status === 'PAID') results.paid += 1;
      if (after?.status === 'FAILED') results.failed += 1;
    } catch (err) {
      results.errors += 1;
      console.error(`M-Pesa reconcile failed for payment ${id}:`, err.message);
    }
  }
  return results;
}
