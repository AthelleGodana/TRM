import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { CircleCheck, CircleX, Smartphone } from 'lucide-react';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import ErrorMessage from '../../components/common/ErrorMessage';
import StatusBadge from '../../components/common/StatusBadge';
import ButtonSelect from '../../components/common/ButtonSelect';
import { getPaymentHistory, getPaymentStatus, initiatePayment } from '../../services/payment.service';
import { formatDateTime, formatMoney } from '../../utils/format';
import PageHeader from '../../components/layout/PageHeader';

const TIER_NAMES = { TOWN: 'Town', LAVINGTON: 'Lavington', ADAMS: 'Adams' };
const STATUS_VARIANT = { PAID: 'success', PENDING: 'warning', FAILED: 'danger' };
const STATUS_LABEL = { PAID: 'Paid', PENDING: 'Waiting', FAILED: 'Failed' };
// How often, and for how long, to check a payment after the PIN prompt.
const POLL_MS = 4000;
const POLL_FOR_MS = 3 * 60 * 1000;

// Where the latest payment stands, shown above the form.
function PaymentProgress({ payment, message }) {
  if (!payment) return null;
  if (payment.status === 'PENDING') {
    return (
      <div className="glass-card p-4 mb-4 flex items-start gap-3 border-amber-300 dark:border-amber-500/40" role="status" aria-live="polite">
        <Smartphone size={22} className="shrink-0 text-amber-700 dark:text-amber-400 animate-pulse" aria-hidden="true" />
        <div>
          <p className="text-sm font-semibold text-foreground">Check your phone</p>
          <p className="text-sm text-muted-foreground">{message || 'Enter your M-Pesa PIN to complete the payment.'} This page updates by itself.</p>
        </div>
      </div>
    );
  }
  const paid = payment.status === 'PAID';
  const Icon = paid ? CircleCheck : CircleX;
  return (
    <div className={`glass-card p-4 mb-4 flex items-start gap-3 ${paid ? 'border-emerald-300 dark:border-emerald-500/40' : 'border-red-300 dark:border-red-500/40'}`}
      role="status" aria-live="polite">
      <Icon size={22} className={`shrink-0 ${paid ? 'text-emerald-600 dark:text-emerald-400' : 'text-danger'}`} aria-hidden="true" />
      <div>
        <p className="text-sm font-semibold text-foreground">{paid ? 'Payment received' : 'Payment not completed'}</p>
        <p className="text-sm text-muted-foreground">
          {paid
            ? `KES ${Number(payment.amount).toLocaleString('en-KE')} paid${payment.mpesaReceipt ? `, M-Pesa receipt ${payment.mpesaReceipt}` : ''}.`
            : `${payment.resultDesc || 'The payment was cancelled or timed out.'} You can try again.`}
        </p>
      </div>
    </div>
  );
}

export default function Payments() {
  const [payments, setPayments] = useState([]);
  const [currentTier, setCurrentTier] = useState(null);
  const [prices, setPrices] = useState({});
  const [available, setAvailable] = useState(true);
  const [tier, setTier] = useState('TOWN');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [active, setActive] = useState(null); // { payment, message }
  const poll = useRef(null);

  const loadHistory = () => getPaymentHistory()
    .then((data) => {
      setPayments(data.payments);
      setCurrentTier(data.currentTier);
      setPrices(data.prices || {});
      setAvailable(data.mpesaAvailable !== false);
      return data;
    })
    .catch((err) => setError(err.response?.data?.error || 'Failed to load payment history.'))
    .finally(() => setLoading(false));

  const stopPolling = () => { clearTimeout(poll.current); poll.current = null; };

  // Checks the payment until it is settled or the time runs out.
  const watch = (paymentId, startedAt = Date.now()) => {
    stopPolling();
    poll.current = setTimeout(async () => {
      try {
        const { payment } = await getPaymentStatus(paymentId);
        setActive((a) => (a?.payment.id === paymentId ? { ...a, payment } : a));
        if (payment.status !== 'PENDING') { loadHistory(); return; }
      } catch { /* try again on the next tick */ }
      if (Date.now() - startedAt < POLL_FOR_MS) watch(paymentId, startedAt);
    }, POLL_MS);
  };

  useEffect(() => {
    loadHistory().then((data) => {
      // Pick up a payment still waiting from a previous visit.
      const waiting = data?.payments?.find((p) => p.status === 'PENDING' && Date.now() - new Date(p.createdAt) < POLL_FOR_MS);
      if (waiting) { setActive({ payment: waiting }); watch(waiting.id, new Date(waiting.createdAt).getTime()); }
    });
    return stopPolling;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePay = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const data = await initiatePayment({ tier, phoneNumber });
      setActive({ payment: data.payment, message: data.message });
      loadHistory();
      if (data.payment.status === 'PENDING') watch(data.payment.id);
    } catch (err) {
      const waiting = err.response?.status === 409 && err.response.data?.payment;
      if (waiting) { setActive({ payment: waiting }); watch(waiting.id); }
      setError(err.response?.data?.error || 'Payment could not be started.');
    } finally {
      setSubmitting(false);
    }
  };

  const tiers = Object.keys(TIER_NAMES).map((value) => ({
    value, label: prices[value] ? `${TIER_NAMES[value]} · ${formatMoney(prices[value])}` : TIER_NAMES[value],
  }));
  const waiting = active?.payment.status === 'PENDING';

  const header = <PageHeader title="Payments" subtitle="Pay your transport fee with M-Pesa." />;
  if (loading) return <div className="page-narrow">{header}<LoadingSpinner label="Loading payments..." /></div>;

  return (
    <div className="page-narrow">
      {header}
      <ErrorMessage message={error} />
      <PaymentProgress payment={active?.payment} message={active?.message} />

      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass-card p-4 mb-4 flex items-center justify-between">
        <span className="text-sm text-muted-foreground">Current tier</span>
        <StatusBadge variant={currentTier === 'ADAMS' ? 'info' : currentTier === 'LAVINGTON' ? 'warning' : 'neutral'}>{TIER_NAMES[currentTier] || currentTier}</StatusBadge>
      </motion.div>

      {available ? (
        <form onSubmit={handlePay} className="glass-card p-5 flex flex-col gap-3 mb-4">
          <p className="field-label mb-0">Tier</p>
          <ButtonSelect ariaLabel="Select payment tier" options={tiers} value={tier} onChange={setTier} />
          <div>
            <label htmlFor="mpesa-phone" className="field-label">M-Pesa phone number</label>
            <input id="mpesa-phone" type="tel" inputMode="tel" autoComplete="tel" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)}
              placeholder="0712 345 678" required aria-describedby="mpesa-hint" className="input-field" />
            <p id="mpesa-hint" className="field-hint">You will get a prompt on this phone to enter your M-Pesa PIN. We never see your PIN.</p>
          </div>
          <button type="submit" className="btn-primary" disabled={submitting || waiting}>
            {submitting ? 'Sending…' : waiting ? 'Waiting for your PIN…' : 'Pay with M-Pesa'}
          </button>
        </form>
      ) : (
        <p className="glass-card p-4 mb-4 text-sm text-muted-foreground">
          M-Pesa payments are not available yet. Please contact your transport office to pay your fee.
        </p>
      )}

      <h2 className="section-title mb-2">Payment history</h2>
      <div className="glass-card divide-y divide-border">
        {payments.length === 0 && <p className="p-4 text-sm text-muted-foreground">No payments yet.</p>}
        {payments.map((p) => (
          <div key={p.id} className="p-3.5 text-sm flex justify-between items-center gap-3">
            <span className="min-w-0">
              <span className="block font-medium text-foreground tabular-nums">
                {formatMoney(p.amount)}{p.tier ? ` · ${TIER_NAMES[p.tier] || p.tier}` : ''}
              </span>
              <span className="block text-xs text-muted-foreground truncate">
                {formatDateTime(p.paidAt || p.createdAt)}{p.mpesaReceipt ? ` · ${p.mpesaReceipt}` : ''}{p.phone ? ` · ${p.phone}` : ''}
              </span>
            </span>
            <StatusBadge variant={STATUS_VARIANT[p.status]}>{STATUS_LABEL[p.status] || p.status}</StatusBadge>
          </div>
        ))}
      </div>
    </div>
  );
}
