import { useEffect, useRef, useState } from 'react';
import { CircleCheck, Plus, Trash2 } from 'lucide-react';
import ErrorMessage from '../../../components/common/ErrorMessage';
import ButtonSelect from '../../../components/common/ButtonSelect';
import StatusBadge from '../../../components/common/StatusBadge';
import VehiclePicker from '../../../components/fleet/VehiclePicker';
import { listBuses } from '../../../services/admin.service';
import { createFuelRecord, deleteFuelRecord, listFuelCards, listFuelRecords } from '../../../services/fuel.service';
import { formatMoney } from '../../../utils/format';
import { formatDate } from '../../../config/fleet';

const kes = (v) => formatMoney(v, { cents: true });

// "Now" in the format a datetime-local input expects (local time).
function nowLocal() {
  const d = new Date();
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const emptyForm = (busId = '') => ({
  busId, litres: '', pricePerLitre: '', totalCost: '', odometer: '', station: '', filledAt: nowLocal(), fuelCardId: '',
});

// What the server will work out from litres and price or total.
function derived(form) {
  const litres = Number(form.litres);
  if (!(litres > 0)) return '';
  if (form.pricePerLitre && !form.totalCost) return `≈ ${kes(litres * Number(form.pricePerLitre))} total`;
  if (form.totalCost && !form.pricePerLitre) return `≈ ${kes(Number(form.totalCost) / litres)} per litre`;
  return '';
}

export default function FuelRecords() {
  const [records, setRecords] = useState(null);
  const [buses, setBuses] = useState([]);
  const [cards, setCards] = useState([]);
  const [busFilter, setBusFilter] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [fieldErrors, setFieldErrors] = useState({});
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);
  const litresRef = useRef(null);

  // Vehicles and cards load once; records reload when the filter changes.
  useEffect(() => {
    Promise.all([listBuses(), listFuelCards()])
      .then(([b, c]) => { setBuses(b.buses); setCards(c.cards.filter((x) => x.status === 'ACTIVE')); })
      .catch(() => setError('Could not load vehicles and fuel cards.'));
  }, []);

  const loadRecords = () => {
    setRefreshing(true);
    return listFuelRecords(busFilter ? { busId: busFilter } : {})
      .then((r) => setRecords(r.records))
      .catch(() => setError('Could not load fuel records.'))
      .finally(() => setRefreshing(false));
  };
  useEffect(() => { loadRecords(); }, [busFilter]); // eslint-disable-line react-hooks/exhaustive-deps -- reload only when the filter changes

  const set = (key) => (e) => {
    setForm({ ...form, [key]: e.target.value });
    setFieldErrors((x) => ({ ...x, [key]: '' }));
    setSaved('');
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const found = {};
    if (!form.busId) found.busId = 'Choose a vehicle.';
    if (!(Number(form.litres) > 0)) found.litres = 'Enter the litres filled.';
    setFieldErrors(found);
    if (Object.keys(found).length) return;

    const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v !== ''));
    if (body.filledAt) body.filledAt = new Date(body.filledAt).toISOString();
    setSaving(true);
    try {
      await createFuelRecord(body);
      const plate = buses.find((b) => String(b.id) === form.busId)?.licensePlate;
      setSaved(`Saved ${form.litres} L for ${plate || 'the vehicle'}.`);
      // Keep the form open with the same vehicle, ready for the next fill-up.
      setForm(emptyForm(form.busId));
      litresRef.current?.focus();
      loadRecords();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the record.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id) => {
    try {
      await deleteFuelRecord(id);
      setConfirmDelete(null);
      setRecords((rs) => rs.filter((r) => r.id !== id));
    } catch (err) {
      setError(err.response?.data?.error || 'Could not delete the record.');
    }
  };

  const closeForm = () => { setAdding(false); setSaved(''); setFieldErrors({}); setForm(emptyForm()); };
  const hint = derived(form);

  return (
    <div className="flex flex-col gap-4">
      <ErrorMessage message={error} />

      {adding ? (
        <form onSubmit={submit} noValidate className="glass-card p-4 flex flex-col gap-3">
          <h2 className="section-title">New fill-up</h2>
          {saved && (
            <p role="status" className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
              <CircleCheck size={16} aria-hidden="true" /> {saved} Add another, or close the form.
            </p>
          )}
          <VehiclePicker id="fuel-bus" label="Vehicle" vehicles={buses} value={form.busId} error={fieldErrors.busId}
            onChange={(busId) => { setForm({ ...form, busId }); setFieldErrors((x) => ({ ...x, busId: '' })); }} />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fuel-litres" className="field-label">Litres</label>
              <input id="fuel-litres" ref={litresRef} type="number" inputMode="decimal" step="0.01" min="0.01" className="input-field"
                aria-invalid={Boolean(fieldErrors.litres)} aria-describedby={fieldErrors.litres ? 'fuel-litres-error' : undefined}
                value={form.litres} onChange={set('litres')} />
              {fieldErrors.litres && <p id="fuel-litres-error" role="alert" className="field-error">{fieldErrors.litres}</p>}
            </div>
            <div>
              <label htmlFor="fuel-when" className="field-label">Filled at</label>
              <input id="fuel-when" type="datetime-local" className="input-field" value={form.filledAt} onChange={set('filledAt')} />
            </div>
            <div>
              <label htmlFor="fuel-ppl" className="field-label">Price per litre (KES)</label>
              <input id="fuel-ppl" type="number" inputMode="decimal" step="0.01" min="0.01" className="input-field" value={form.pricePerLitre} onChange={set('pricePerLitre')} />
            </div>
            <div>
              <label htmlFor="fuel-total" className="field-label">Total cost (KES)</label>
              <input id="fuel-total" type="number" inputMode="decimal" step="0.01" min="0.01" className="input-field" value={form.totalCost} onChange={set('totalCost')} />
            </div>
            <div>
              <label htmlFor="fuel-odo" className="field-label">Odometer (km)</label>
              <input id="fuel-odo" type="number" inputMode="numeric" min="0" className="input-field" value={form.odometer} onChange={set('odometer')} />
            </div>
            <div>
              <label htmlFor="fuel-station" className="field-label">Station</label>
              <input id="fuel-station" className="input-field" value={form.station} onChange={set('station')} />
            </div>
          </div>
          <p className="field-hint mt-0" aria-live="polite">
            {hint || 'Enter the price per litre or the total; the other is worked out.'}
          </p>
          {cards.length > 0 && (
            <div>
              <p className="field-label">Fuel card</p>
              <ButtonSelect ariaLabel="Fuel card" size="sm" allowClear clearLabel="No card"
                options={cards.map((c) => ({ value: String(c.id), label: `${c.label} ••${c.last4}` }))}
                value={form.fuelCardId} onChange={(fuelCardId) => setForm({ ...form, fuelCardId })} />
            </div>
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={saving} aria-busy={saving} className="btn-primary flex-1">{saving ? 'Saving...' : 'Save'}</button>
            <button type="button" onClick={closeForm} className="btn-secondary flex-1">{saved ? 'Done' : 'Cancel'}</button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="btn-primary self-start"><Plus size={18} aria-hidden="true" /> Record a fill-up</button>
      )}

      {buses.length > 1 && (
        <VehiclePicker id="fuel-filter" label="Show records for" vehicles={buses} value={busFilter} onChange={setBusFilter}
          allowClear clearLabel="All vehicles" />
      )}

      {records === null ? (
        <div className="glass-card p-4" aria-hidden="true"><div className="skeleton h-40" /></div>
      ) : (
        <div className={`glass-card divide-y divide-border transition-opacity ${refreshing ? 'opacity-60' : ''}`} aria-busy={refreshing}>
          {records.length === 0 && <p className="p-4 text-sm text-muted-foreground">No fuel records yet.</p>}
          {records.map((r) => (
            <div key={r.id} className="p-3.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground tabular-nums">{r.bus?.licensePlate} · {Number(r.litres)} L</span>
                <span className="text-foreground tabular-nums">{kes(r.totalCost)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 mt-1 text-xs text-muted-foreground">
                <span>
                  {new Date(r.filledAt).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' })}
                  {r.station ? ` · ${r.station}` : ''}{r.odometer != null ? ` · ${r.odometer.toLocaleString()} km` : ''}
                </span>
                <span className="flex items-center gap-2">
                  {r.source === 'FUEL_CARD' && <StatusBadge variant="info">Card ••{r.fuelCard?.last4}</StatusBadge>}
                  {confirmDelete === r.id ? (
                    <>
                      <button type="button" className="btn-ghost btn-sm text-danger" onClick={() => remove(r.id)}>Delete<span className="sr-only"> this fuel record</span></button>
                      <button type="button" className="btn-ghost btn-sm" onClick={() => setConfirmDelete(null)}>Keep</button>
                    </>
                  ) : (
                    <button type="button" className="icon-btn text-danger" onClick={() => setConfirmDelete(r.id)} aria-label={`Delete fuel record: ${r.bus?.licensePlate || 'vehicle'}, ${formatDate(r.filledAt)}`}>
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                  )}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
