import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ChevronDown, KeyRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import ErrorMessage from '../components/common/ErrorMessage';
import LoadingSpinner from '../components/common/LoadingSpinner';
import ThemeToggle from '../components/common/ThemeToggle';
import GoogleSignInButton from '../components/auth/GoogleSignInButton';
import PasswordField from '../components/auth/PasswordField';
import Brand from '../components/layout/Brand';
import { getAuthConfig, getDemoAccounts } from '../services/auth.service';
import LegalLinks from '../components/legal/LegalLinks';
import { rememberNext, safeDestination } from '../config/roles';

// Errors the server can hand back after a redirect-mode sign-in.
const REDIRECT_ERRORS = {
  ORG_PENDING: 'Your organisation is awaiting approval by the Transtrack team. You can sign in once it is approved.',
  ORG_SUSPENDED: 'Your organisation has been suspended. Contact your administrator.',
  GOOGLE: 'Google sign-in failed. Please try again.',
  CSRF: 'Your sign-in could not be verified. Please try again.',
};

// Signed in but no organisation session yet (see Onboarding).
const ONBOARDING_STATUSES = ['NEEDS_ONBOARDING', 'ACCESS_PENDING', 'ACCESS_REJECTED'];

const ROLE_NAMES = {
  ORG_ADMIN: 'Organisation admin', FLEET_MANAGER: 'Transport officer', DRIVER: 'Driver', STUDENT: 'Student', PARENT: 'Parent',
};
const DEMO_DOMAIN = '@demo.transtrack.local';

const Spinner = () => (
  <span className="inline-block w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin" aria-hidden="true" />
);

function SubmitButton({ pending, disabled, className, children }) {
  return (
    <button type="submit" disabled={disabled || pending} aria-busy={pending} className={`${className} inline-flex items-center justify-center gap-2`}>
      {pending ? <><Spinner /> Signing in...</> : children}
    </button>
  );
}

// Email + password, for people whose organisation admin set them a
// password (or who set one themselves after signing in). Wrong-password
// errors show here, next to the fields, and focus returns to the password.
function PasswordSignInForm({ onSubmit, pending, locked, serverError, clearServerError }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});

  // After a failed attempt: empty the password and put the cursor back in it.
  useEffect(() => {
    if (!serverError) return;
    setPassword('');
    document.getElementById('login-password')?.focus();
  }, [serverError]);

  const submit = (e) => {
    e.preventDefault();
    const found = {};
    if (!email.trim()) found.email = 'Enter your email address.';
    if (!password) found.password = 'Enter your password.';
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(found.email ? 'login-email' : 'login-password')?.focus();
      return;
    }
    onSubmit(email.trim(), password);
  };

  return (
    <section aria-label="Sign in with email">
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <div>
          <label htmlFor="login-email" className="field-label">Email</label>
          <input
            id="login-email" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false}
            className="input-field" aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'login-email-error' : undefined}
            value={email} onChange={(e) => { setEmail(e.target.value); setErrors((x) => ({ ...x, email: '' })); clearServerError(); }}
          />
          {errors.email && <p id="login-email-error" role="alert" className="field-error">{errors.email}</p>}
        </div>
        <PasswordField
          id="login-password" label="Password" value={password} error={errors.password}
          onChange={(v) => { setPassword(v); setErrors((x) => ({ ...x, password: '' })); clearServerError(); }}
        />
        {serverError && <ErrorMessage message={serverError} />}
        <SubmitButton pending={pending} disabled={locked} className="btn-primary">Sign in</SubmitButton>
      </form>
    </section>
  );
}

// Demo Academy accounts, used when presenting (DEMO_LOGIN=true, or
// DEV_LOGIN in development). Type the account email, or the part before
// the @; the browser suggests the accounts as you type.
function DemoSignInForm({ onSubmit, pending, locked }) {
  const [accounts, setAccounts] = useState([]);
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState('');
  useEffect(() => { getDemoAccounts().then((d) => setAccounts(d.accounts)).catch(() => {}); }, []);

  const describe = (a) => (a.superAdmin ? 'Platform admin'
    : a.memberships.map((m) => `${ROLE_NAMES[m.role] || m.role} · ${m.organization}`).join(', '));

  const submit = (e) => {
    e.preventDefault();
    const value = email.trim().toLowerCase();
    if (!value) { setFieldError('Enter a demo account email.'); return; }
    setFieldError('');
    onSubmit(value.includes('@') ? value : `${value}${DEMO_DOMAIN}`);
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <KeyRound size={14} aria-hidden="true" /> Demo accounts
      </h3>
      <div>
        <label htmlFor="dev-email" className="field-label">Demo account email</label>
        <input
          id="dev-email" type="text" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false}
          list="dev-accounts" placeholder={`transport.officer${DEMO_DOMAIN}`} className="input-field"
          aria-invalid={Boolean(fieldError)} aria-describedby={fieldError ? 'dev-email-error' : 'dev-email-hint'}
          value={email} onChange={(e) => { setEmail(e.target.value); setFieldError(''); }}
        />
        <datalist id="dev-accounts">
          {accounts.map((a) => <option key={a.email} value={a.email} label={describe(a)} />)}
        </datalist>
        {fieldError
          ? <p id="dev-email-error" role="alert" className="field-error">{fieldError}</p>
          : (
            <p id="dev-email-hint" className="field-hint">
              For example <code>admin</code>, <code>transport.officer</code>, <code>parent</code> or <code>peter.otieno</code>.
            </p>
          )}
      </div>
      <SubmitButton pending={pending} disabled={locked} className="btn-secondary">Sign in to demo</SubmitButton>
    </form>
  );
}

// Legacy username login, offered only while LEGACY_PASSWORD_LOGIN is on.
function LegacyPasswordForm({ onSubmit, pending, locked }) {
  const [form, setForm] = useState({ username: '', password: '' });
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(form.username, form.password); }} className="flex flex-col gap-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Username (older accounts)</h3>
      <div>
        <label htmlFor="legacy-username" className="field-label">Username</label>
        <input id="legacy-username" name="username" required autoComplete="username" className="input-field"
          value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
      </div>
      <div>
        <label htmlFor="legacy-password" className="field-label">Password</label>
        <input id="legacy-password" name="password" type="password" required autoComplete="current-password" className="input-field"
          value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
      </div>
      <SubmitButton pending={pending} disabled={locked} className="btn-secondary">Sign in with username</SubmitButton>
    </form>
  );
}

export default function Login() {
  const { signInWithGoogle, demoLogin, loginWithEmail, loginWithPassword, session, loading } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next');
  const [config, setConfig] = useState(null);
  // { message, source }: password errors show by the form, the rest on top.
  const [error, setError] = useState(() => ({ message: REDIRECT_ERRORS[params.get('error')] || '', source: 'top' }));
  // Which method is signing in right now: google | password | demo | legacy.
  const [pending, setPending] = useState(null);

  useEffect(() => {
    getAuthConfig().then(setConfig).catch(() => setError({ message: 'Cannot reach the server. Please try again shortly.', source: 'top' }));
  }, []);

  // Kept for redirect-mode Google sign-in, which returns via /auth/callback.
  useEffect(() => { rememberNext(next); }, [next]);

  // Someone who is already signed in goes straight to their area.
  useEffect(() => {
    if (session && !pending) navigate(safeDestination(next, session.role), { replace: true });
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the session appears

  const showTopError = (message) => setError({ message, source: 'top' });

  const complete = (source) => async (signIn) => {
    setError({ message: '', source: 'top' });
    setPending(source);
    try {
      const result = await signIn();
      if (result.status === 'ACTIVE') {
        rememberNext(null);
        navigate(safeDestination(next, result.session.role), { replace: true });
        return;
      }
      if (ONBOARDING_STATUSES.includes(result.status)) {
        navigate('/onboarding', {
          state: { token: result.onboardingToken, user: result.user, status: result.status, organizations: result.organizations },
        });
        return;
      }
      setError({ message: result.error || REDIRECT_ERRORS[result.status] || 'You cannot sign in right now.', source });
    } catch (err) {
      setError({ message: err.response?.data?.error || 'Sign-in failed. Please try again.', source });
    } finally {
      setPending(null);
    }
  };

  const handleCredential = (credential) => complete('google')(() => signInWithGoogle(credential));
  const handlePassword = (email, password) => complete('password')(() => loginWithEmail(email, password));
  const handleDemo = (email) => complete('demo')(() => demoLogin(email));
  const handleLegacy = (username, password) => complete('legacy')(async () => ({
    status: 'ACTIVE', session: await loginWithPassword(username, password),
  }));

  // While the saved session is checked, or on the way to the user's area,
  // show a spinner rather than flashing the form.
  if (loading || (session && !pending)) return <LoadingSpinner label="Signing you in..." />;

  const errorFor = (source) => (error.source === source ? error.message : '');
  const topError = ['top', 'google'].includes(error.source) ? error.message : '';
  const locked = pending !== null;
  const hasOtherWays = config?.demoLogin || config?.legacyPasswordLogin;

  return (
    <div className="min-h-dvh flex flex-col bg-background">
      <header className="flex items-center justify-between px-4 sm:px-6 h-16" style={{ marginTop: 'env(safe-area-inset-top)' }}>
        <Link to="/" aria-label="Transtrack Kenya home" className="rounded-lg"><Brand /></Link>
        <ThemeToggle />
      </header>

      <main className="flex-1 flex items-start sm:items-center justify-center px-4 pb-10 pt-4">
        <motion.div
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: 'easeOut' }}
          className="w-full max-w-sm glass-card p-6 sm:p-7"
        >
          <h1 className="text-xl font-bold tracking-tight text-foreground">Sign in</h1>
          <p className="text-sm text-muted-foreground mt-1 mb-5">Transport and live tracking for universities, schools and companies.</p>

          {params.get('expired') === '1' && !topError && (
            <p role="status" className="text-sm text-foreground bg-muted border border-border rounded-lg px-3.5 py-2.5 mb-4">
              Your session ended. Sign in again to carry on where you left off.
            </p>
          )}
          <ErrorMessage message={topError} />

          {!config ? (
            <div className="h-11 rounded-full skeleton" aria-hidden="true" />
          ) : config.googleClientId ? (
            <GoogleSignInButton clientId={config.googleClientId} onCredential={handleCredential} onError={showTopError} />
          ) : (
            <p className="text-sm text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-3.5 py-2.5">
              Google sign-in isn't set up on this server yet. Set GOOGLE_CLIENT_ID (see README: “Creating the Google OAuth client”).
            </p>
          )}
          {pending === 'google' && (
            <p role="status" className="flex items-center justify-center gap-2 text-sm text-muted-foreground mt-3"><Spinner /> Signing you in with Google...</p>
          )}

          <div className="flex items-center gap-3 my-5 text-xs text-muted-foreground" aria-hidden="true">
            <span className="h-px flex-1 bg-border" /> or sign in with email <span className="h-px flex-1 bg-border" />
          </div>
          <PasswordSignInForm
            onSubmit={handlePassword} pending={pending === 'password'} locked={locked}
            serverError={errorFor('password')} clearServerError={() => error.source === 'password' && setError({ message: '', source: 'top' })}
          />

          <p className="text-sm text-muted-foreground mt-5 leading-relaxed">
            Use the Google account or email your organisation invited. No password yet? Ask your admin to set one, or use Google.
          </p>

          {hasOtherWays && (
            <details className="group mt-5 pt-4 border-t border-border">
              <summary className="flex items-center justify-between cursor-pointer list-none text-sm font-medium text-muted-foreground hover:text-foreground min-h-11">
                Other ways to sign in
                <ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="flex flex-col gap-6 mt-3">
                {config.demoLogin && (
                  <div>
                    <DemoSignInForm onSubmit={handleDemo} pending={pending === 'demo'} locked={locked} />
                    <ErrorMessage message={errorFor('demo')} />
                  </div>
                )}
                {config.legacyPasswordLogin && (
                  <div>
                    <LegacyPasswordForm onSubmit={handleLegacy} pending={pending === 'legacy'} locked={locked} />
                    <ErrorMessage message={errorFor('legacy')} />
                  </div>
                )}
              </div>
            </details>
          )}
        </motion.div>
      </main>
      <footer className="px-4 pb-6 text-sm text-muted-foreground flex justify-center">
        <LegalLinks />
      </footer>
    </div>
  );
}
