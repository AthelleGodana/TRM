import ButtonSelect from '../common/ButtonSelect';

// Chooses a vehicle: buttons for a small fleet, a drop-down once there
// are too many vehicles for a row of buttons to stay readable.
export const VEHICLE_BUTTON_LIMIT = 6;

export default function VehiclePicker({
  id, label, vehicles, value, onChange, allowClear = false, clearLabel = 'None', error,
}) {
  const options = vehicles.map((v) => ({ value: String(v.id), label: v.licensePlate }));
  const errorId = error ? `${id}-error` : undefined;

  if (options.length > VEHICLE_BUTTON_LIMIT) {
    return (
      <div>
        <label htmlFor={id} className="field-label">{label}</label>
        <select id={id} className="input-field" value={value} onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(error)} aria-describedby={errorId}>
          <option value="">{allowClear ? clearLabel : 'Choose a vehicle'}</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {error && <p id={errorId} role="alert" className="field-error">{error}</p>}
      </div>
    );
  }
  return (
    <div>
      <p className="field-label">{label}</p>
      <ButtonSelect ariaLabel={label} size="sm" options={options} value={value} onChange={onChange}
        allowClear={allowClear} clearLabel={clearLabel} />
      {error && <p id={errorId} role="alert" className="field-error">{error}</p>}
    </div>
  );
}
