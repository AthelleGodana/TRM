import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

// Password input with a show/hide button. The button's label says what
// pressing it does; the input's state is announced through aria-pressed.
export default function PasswordField({
  id, label, value, onChange, error, hint, autoComplete = 'current-password', required = true, ...rest
}) {
  const [visible, setVisible] = useState(false);
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div>
      <label htmlFor={id} className="field-label">{label}</label>
      <div className="relative">
        <input
          id={id} type={visible ? 'text' : 'password'} autoComplete={autoComplete} required={required}
          autoCapitalize="none" spellCheck={false} className="input-field pr-12"
          aria-invalid={Boolean(error)} aria-describedby={describedBy}
          value={value} onChange={(e) => onChange(e.target.value)} {...rest}
        />
        <button
          type="button" onClick={() => setVisible((v) => !v)} aria-pressed={visible}
          aria-label={visible ? 'Hide password' : 'Show password'} title={visible ? 'Hide password' : 'Show password'}
          className="absolute inset-y-0 right-0 w-11 flex items-center justify-center text-muted-foreground hover:text-foreground rounded-r-lg"
        >
          {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
      {error
        ? <p id={`${id}-error`} role="alert" className="field-error">{error}</p>
        : hint && <p id={`${id}-hint`} className="field-hint">{hint}</p>}
    </div>
  );
}
