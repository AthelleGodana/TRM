import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Building2, CircleAlert, GraduationCap, Hourglass, RefreshCw, School, ShieldX } from 'lucide-react';
import ErrorMessage from '../components/common/ErrorMessage';
import ThemeToggle from '../components/common/ThemeToggle';
import ButtonSelect from '../components/common/ButtonSelect';
import OrgPicker from '../components/common/OrgPicker';
import Brand from '../components/layout/Brand';
import { useAuth } from '../context/AuthContext';
import { homeForRole } from '../config/roles';
import { registerOrganization, requestAccess, searchOrganizations } from '../services/auth.service';

const PROFILE_OPTIONS = [
  { value: 'UNIVERSITY', label: <span className="inline-flex items-center gap-1.5"><GraduationCap size={16} aria-hidden="true" /> University</span> },
  { value: 'SCHOOL', label: <span className="inline-flex items-center gap-1.5"><School size={16} aria-hidden="true" /> School</span> },
  { value: 'COMPANY', label: <span className="inline-flex items-center gap-1.5"><Building2 size={16} aria-hidden="true" /> Company</span> },
];
const PROFILE_LABEL = { UNIVERSITY: 'University', SCHOOL: 'School', COMPANY: 'Company' };

// Example messages for the administrator, by the role being asked for.
const MESSAGE_HINTS = {
  STUDENT: "e.g. I'm a second-year student on the Westlands route",
  PARENT: "e.g. My daughter Zawadi is in Grade 4 and takes the Karen bus",
  DRIVER: "e.g. I drive KDA 412B on the Westlands route",
};

const listNames = (names = []) => (names.length <= 1 ? names[0] || ''
  : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// The onboarding token and status come from the sign-in page (popup mode)
// or from the URL fragment (redirect mode); the fragment is never sent to
// a server.
function useOnboardingState() {
  const location = useLocation();
  const hash = new URLSearchParams(location.hash.slice(1));
  return {
    token: location.state?.token || hash.get('token'),
    user: location.state?.user,
    status: location.state?.status || hash.get('status') || 'NEEDS_ONBOARDING',
    organizations: location.state?.organizations || [],
  };
}

function StatusPanel({ tone, icon: Icon, title, children }) {
  const tones = {
    pending: 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-200',
    rejected: 'bg-red-50 border-red-200 text-red-900 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-200',
  };
  return (
    <div role="status" className={`flex gap-3 rounded-lg border p-4 ${tones[tone]}`}>
      <Icon size={22} className="shrink-0 mt-0.5" aria-hidden="true" />
      <div className="text-sm min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        <div className="mt-1 opacity-90">{children}</div>
      </div>
    </div>
  );
}

// "Already on Transtrack": shown while registering a name that exists.
function ExistingOrgNotice({ orgs, onRequest }) {
  if (!orgs.length) return null;
  return (
    <div role="status" className="rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
      <p className="font-semibold flex items-center gap-1.5"><CircleAlert size={16} aria-hidden="true" /> Already on Transtrack?</p>
      <ul className="mt-2 flex flex-col gap-2">
        {orgs.map((o) => (
          <li key={o.slug || o.name} className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="font-medium">{o.name}</span>
              <span className="block text-xs opacity-80">{PROFILE_LABEL[o.profile]}{o.status === 'PENDING' ? ' · awaiting approval' : ''}</span>
            </span>
            {o.hidden
              ? <span className="text-xs shrink-0 text-right">Ask its transport office for an invitation or its code</span>
              : o.status === 'ACTIVE'
              ? <button type="button" className="btn-secondary btn-sm shrink-0" onClick={() => onRequest(o)}>Request access</button>
              : <span className="text-xs shrink-0">Ask whoever registered it to invite you</span>}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs opacity-80">If yours is listed, join it instead of registering it again, so everyone shares the same records.</p>
    </div>
  );
}

// Shown to someone signed in without an organisation session: request
// access by choosing an organisation, register a new one, or see where an
// earlier request stands. Nobody gets in without an administrator's approval.
export default function Onboarding() {
  const initial = useOnboardingState();
  const { token, user } = initial;
  const { resumeFromOnboarding } = useAuth();
  const navigate = useNavigate();
  const [expired, setExpired] = useState(!token);
  const [status, setStatus] = useState(initial.status);
  const [organizations, setOrganizations] = useState(initial.organizations);
  const [showForm, setShowForm] = useState(initial.status === 'NEEDS_ONBOARDING');
  const [mode, setMode] = useState('request');
  const [chosen, setChosen] = useState(null); // { name, slug, profile, roles }
  const [form, setForm] = useState({ role: '', message: '', name: '', profile: '' });
  const [similar, setSimilar] = useState([]); // existing organisations like the name being registered
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkNote, setCheckNote] = useState('');

  const handleExpiry = (err) => {
    if (err.response?.status === 401) { setExpired(true); return true; }
    return false;
  };

  const search = useCallback((q) => searchOrganizations(token, q).then((d) => d.organizations).catch((err) => {
    if (err.response?.status === 401) setExpired(true);
    throw err;
  }), [token]);

  // While registering, look for organisations with a similar name.
  useEffect(() => {
    const name = form.name.trim();
    if (mode !== 'register' || name.length < 3 || !token) { setSimilar([]); return undefined; }
    const timer = setTimeout(() => {
      searchOrganizations(token, name, { registering: true })
        .then((d) => setSimilar(d.organizations.slice(0, 3)))
        .catch(() => setSimilar([]));
    }, 400);
    return () => clearTimeout(timer);
  }, [form.name, mode, token]);

  const choose = (org) => {
    setChosen(org);
    setErrors((x) => ({ ...x, organization: '', role: '' }));
    const roles = org?.roles || [];
    setForm((f) => ({ ...f, role: roles.length === 1 ? roles[0].role : roles.some((r) => r.role === f.role) ? f.role : '' }));
  };

  // From the "already on Transtrack" notice: switch to requesting access.
  const requestInstead = (org) => {
    setMode('request');
    setError('');
    setErrors({});
    choose(org);
  };

  const update = (key) => (e) => {
    setForm({ ...form, [key]: e.target.value });
    if (errors[key]) setErrors({ ...errors, [key]: '' });
  };

  const validate = () => {
    const next = {};
    if (mode === 'request' && !chosen) next.organization = 'Choose your organisation from the list.';
    else if (mode === 'request' && chosen.roles?.length && !form.role) next.role = 'Choose how you will use Transtrack.';
    if (mode === 'register') {
      if (form.name.trim().length < 3) next.name = 'Enter at least 3 characters.';
      if (!form.profile) next.profile = 'Choose the type of organisation.';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!validate()) return;
    setSubmitting(true);
    try {
      const result = mode === 'request'
        ? await requestAccess(token, { organizationCode: chosen.slug, role: form.role, message: form.message })
        : await registerOrganization(token, { name: form.name.trim(), profile: form.profile });
      setDone(result.message);
      setShowForm(false);
      if (mode === 'request') { setStatus('ACCESS_PENDING'); setOrganizations([chosen.name]); }
    } catch (err) {
      if (handleExpiry(err)) return;
      const data = err.response?.data || {};
      const message = data.error || 'Something went wrong. Please try again.';
      if (mode === 'register' && data.code === 'ORG_EXISTS') {
        setSimilar([data.existing]);
        setErrors({ name: message });
      } else if (mode === 'request' && err.response?.status === 404) {
        setChosen(null);
        setErrors({ organization: message });
      } else if (mode === 'request' && data.roles) {
        setChosen((c) => ({ ...c, roles: data.roles }));
        setErrors({ role: message });
      } else setError(message);
    } finally {
      setSubmitting(false);
    }
  };

  // "Check again": signs in straight away if an administrator approved.
  const checkAgain = async () => {
    setChecking(true);
    setCheckNote('');
    try {
      const result = await resumeFromOnboarding(token);
      if (result.status === 'ACTIVE') { navigate(homeForRole(result.session.role), { replace: true }); return; }
      setStatus(result.status);
      if (result.organizations) setOrganizations(result.organizations);
      setCheckNote(result.status === 'ACCESS_PENDING' ? 'Still waiting for approval.' : result.error || '');
      if (result.status === 'ACCESS_REJECTED') setDone('');
    } catch (err) {
      if (!handleExpiry(err)) setCheckNote('Could not check right now. Try again shortly.');
    } finally {
      setChecking(false);
    }
  };

  const firstName = user?.name?.split(' ')[0];
  const roles = chosen?.roles || [];

  return (
    <div className="min-h-dvh flex flex-col bg-background">
      <header className="flex items-center justify-between px-4 sm:px-6 h-16" style={{ marginTop: 'env(safe-area-inset-top)' }}>
        <Link to="/" aria-label="Transtrack Kenya home" className="rounded-lg"><Brand /></Link>
        <ThemeToggle />
      </header>
      <main className="flex-1 flex items-start sm:items-center justify-center px-4 pb-10 pt-4">
        <motion.div
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: 'easeOut' }}
          className="w-full max-w-md glass-card p-6 sm:p-7"
        >
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            {firstName ? `Hi ${firstName}` : 'Welcome to Transtrack'}
          </h1>
          <p className="text-sm text-muted-foreground mt-1 mb-5">
            Your organisation's administrators decide who can use Transtrack.
          </p>

          {expired ? (
            <div className="flex flex-col gap-4">
              <StatusPanel tone="pending" icon={Hourglass} title="Your sign-in timed out">
                For your security this page only stays open for a short while. Sign in again to carry on.
              </StatusPanel>
              <Link to="/login" className="btn-primary text-center">Sign in again</Link>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {done && status !== 'ACCESS_PENDING' && (
                <StatusPanel tone="pending" icon={Hourglass} title="Registration received">{done}</StatusPanel>
              )}
              {status === 'ACCESS_PENDING' && (
                <StatusPanel tone="pending" icon={Hourglass} title="Your request is waiting for approval">
                  {done || <>An administrator at {listNames(organizations) || 'your organisation'} needs to approve it.</>}
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <button type="button" className="btn-secondary btn-sm" onClick={checkAgain} disabled={checking} aria-busy={checking}>
                      <RefreshCw size={14} className={checking ? 'animate-spin' : ''} aria-hidden="true" /> {checking ? 'Checking...' : 'Check again'}
                    </button>
                    {checkNote && <span role="status" className="text-xs">{checkNote}</span>}
                  </div>
                </StatusPanel>
              )}
              {status === 'ACCESS_REJECTED' && !done && (
                <StatusPanel tone="rejected" icon={ShieldX} title="Your request was not approved">
                  {listNames(organizations) || 'The organisation'} declined your request. Contact the transport office if you think
                  this is a mistake, or ask again below.
                </StatusPanel>
              )}

              {!showForm ? (
                <button type="button" className="btn-secondary" onClick={() => { setShowForm(true); setDone(''); }}>
                  {status === 'ACCESS_REJECTED' ? 'Request access again' : 'Request access to another organisation'}
                </button>
              ) : (
                <>
                  <ButtonSelect
                    ariaLabel="What would you like to do?"
                    options={[
                      { value: 'request', label: 'Join my organisation' },
                      { value: 'register', label: 'Register a new one' },
                    ]}
                    value={mode}
                    onChange={(v) => { setMode(v); setError(''); setErrors({}); }}
                  />
                  <ErrorMessage message={error} />
                  <form onSubmit={submit} noValidate className="flex flex-col gap-4">
                    {mode === 'request' ? (
                      <>
                        <OrgPicker id="org-picker" label="Your organisation" search={search} value={chosen} onChange={choose}
                          error={errors.organization}
                          hint="Some organisations are not listed. Enter the code your transport office gave you, or register it if it is not on Transtrack yet." />
                        {chosen && roles.length > 0 && (
                          <fieldset>
                            <legend className="field-label">I'm joining as</legend>
                            <ButtonSelect ariaLabel="I'm joining as" value={form.role}
                              options={roles.map((r) => ({ value: r.role, label: r.label }))}
                              onChange={(role) => { setForm({ ...form, role }); setErrors({ ...errors, role: '' }); }} />
                            {errors.role
                              ? <p role="alert" className="field-error">{errors.role}</p>
                              : <p className="field-hint">An administrator approves your request and can change the role.</p>}
                          </fieldset>
                        )}
                        {chosen && (
                          <div>
                            <label className="field-label" htmlFor="org-message">Message for the administrator <span className="font-normal text-muted-foreground">(optional)</span></label>
                            <textarea id="org-message" className="input-field" rows={3} maxLength={500}
                              placeholder={MESSAGE_HINTS[form.role] || MESSAGE_HINTS.STUDENT}
                              value={form.message} onChange={update('message')} />
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div>
                          <label className="field-label" htmlFor="org-name">Organisation name</label>
                          <input id="org-name" className="input-field" maxLength={120} autoComplete="organization"
                            aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'org-name-error' : 'org-name-hint'}
                            value={form.name} onChange={update('name')} />
                          {errors.name
                            ? <p id="org-name-error" role="alert" className="field-error">{errors.name}</p>
                            : <p id="org-name-hint" className="field-hint">Its full official name, e.g. United States International University.</p>}
                        </div>
                        <ExistingOrgNotice orgs={similar} onRequest={requestInstead} />
                        <fieldset>
                          <legend className="field-label">Type of organisation</legend>
                          <ButtonSelect ariaLabel="Type of organisation" options={PROFILE_OPTIONS} value={form.profile}
                            onChange={(profile) => { setForm({ ...form, profile }); setErrors({ ...errors, profile: '' }); }} />
                          {errors.profile
                            ? <p role="alert" className="field-error">{errors.profile}</p>
                            : <p className="field-hint">The Transtrack team reviews new organisations before anyone can sign in.</p>}
                        </fieldset>
                      </>
                    )}
                    <button type="submit" disabled={submitting} aria-busy={submitting} className="btn-primary">
                      {submitting ? 'Sending...' : mode === 'request' ? 'Send request' : 'Register organisation'}
                    </button>
                  </form>
                </>
              )}
            </div>
          )}
          <p className="text-sm text-center mt-6">
            <Link to="/login" className="font-medium text-link hover:underline">Back to sign in</Link>
          </p>
        </motion.div>
      </main>
    </div>
  );
}
