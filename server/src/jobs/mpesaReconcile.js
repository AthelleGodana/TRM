import { env } from '../config/env.js';
import { reconcilePending } from '../services/payments.js';

const INTERVAL_MS = 60 * 1000;

// Every minute, asks Safaricom about M-Pesa payments still pending (in case
// a callback was lost) and fails those left unanswered. Only runs when
// M-Pesa is configured.
export function startMpesaReconcileJob() {
  if (!env.mpesa.configured) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await reconcilePending();
      if (r.checked) console.log(`M-Pesa reconcile: ${r.checked} checked, ${r.paid} paid, ${r.failed} failed, ${r.errors} errors.`);
    } catch (err) {
      console.error('M-Pesa reconcile failed:', err.message);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
