import { useEffect, useId, useRef, useState } from 'react';
import { Building2, CircleCheck, GraduationCap, School, X } from 'lucide-react';

// The server also needs 3 characters: finding your organisation, not browsing.
const MIN_LENGTH = 3;

const PROFILE = {
  UNIVERSITY: { Icon: GraduationCap, label: 'University' },
  SCHOOL: { Icon: School, label: 'School' },
  COMPANY: { Icon: Building2, label: 'Company' },
};

// Choose an organisation by typing part of its name, code or acronym
// (at least 3 characters; organisations can choose not to be listed)
// (WAI-ARIA combobox with a list box). `search(q)` resolves to a list of
// { name, slug, profile }. Once chosen, the organisation shows as a chip
// with a button to change it.
export default function OrgPicker({ id, label, search, value, onChange, error, hint }) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [state, setState] = useState('idle'); // idle | loading | done | error | limited
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef(null);

  useEffect(() => {
    const q = query.trim();
    if (value || q.length < MIN_LENGTH) { setResults([]); setState('idle'); return undefined; }
    setState('loading');
    const timer = setTimeout(() => {
      search(q)
        .then((list) => { setResults(list); setState('done'); setActive(list.length ? 0 : -1); setOpen(true); })
        .catch((err) => setState(err?.response?.status === 429 ? 'limited' : 'error'));
    }, 250);
    return () => clearTimeout(timer);
  }, [query, value, search]);

  const choose = (org) => {
    onChange(org);
    setOpen(false);
    setQuery('');
  };
  const clear = () => {
    onChange(null);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const onKeyDown = (e) => {
    if (!open || !results.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % results.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + results.length) % results.length); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(results[active]); }
    else if (e.key === 'Escape') setOpen(false);
  };

  const describedBy = error ? `${id}-error` : `${id}-hint`;

  if (value) {
    const profile = PROFILE[value.profile] || PROFILE.COMPANY;
    return (
      <div>
        <p className="field-label">{label}</p>
        <div className="flex items-center gap-3 rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 px-3 py-2.5">
          <CircleCheck size={18} className="shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-foreground truncate">{value.name}</span>
            <span className="block text-xs text-muted-foreground">{profile.label} · code <span className="font-mono">{value.slug}</span></span>
          </span>
          <button type="button" className="icon-btn" onClick={clear} aria-label={`Change organisation (${value.name})`}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {error && <p id={`${id}-error`} role="alert" className="field-error">{error}</p>}
      </div>
    );
  }

  const showList = open && state === 'done' && results.length > 0;
  return (
    <div className="relative">
      <label htmlFor={id} className="field-label">{label}</label>
      <input
        id={id} ref={inputRef} className="input-field" autoComplete="off" autoCapitalize="none" spellCheck={false}
        role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={Boolean(error)} aria-describedby={describedBy}
        placeholder="Start typing, e.g. USIU or Strathmore"
        value={query} onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={onKeyDown} onFocus={() => results.length && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {showList && (
        <ul id={listId} role="listbox" aria-label={label}
          className="absolute z-20 mt-1 w-full max-h-72 overflow-auto rounded-lg border border-border bg-card shadow-lg py-1">
          {results.map((org, i) => {
            const profile = PROFILE[org.profile] || PROFILE.COMPANY;
            return (
              <li key={org.slug} id={`${listId}-${i}`} role="option" aria-selected={i === active}
                className={`flex items-center gap-3 px-3 py-2.5 cursor-pointer text-sm ${i === active ? 'bg-muted' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); choose(org); }} onMouseEnter={() => setActive(i)}>
                <profile.Icon size={18} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block font-medium text-foreground truncate">{org.name}</span>
                  <span className="block text-xs text-muted-foreground">{profile.label}{org.status === 'PENDING' ? ' · awaiting approval' : ''}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {error ? <p id={`${id}-error`} role="alert" className="field-error">{error}</p> : (
        <p id={`${id}-hint`} className="field-hint" aria-live="polite">
          {state === 'loading' ? 'Searching...'
            : state === 'error' ? 'Could not search right now. Try again.'
              : state === 'limited' ? 'Too many searches. Wait a minute and try again.'
              : state === 'done' && results.length === 0 ? `No organisation matches “${query.trim()}”. ${hint || ''}`
                : 'Type at least 3 letters of its name, or its code.'}
        </p>
      )}
    </div>
  );
}
