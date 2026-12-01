import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { homeForRole } from '../config/roles';
import PublicNav from '../components/layout/PublicNav';
import { usePageTitle } from '../hooks/usePageTitle';

const CONTACT = 'mailto:support@transtrack.online?subject=Transtrack%20for%20our%20organisation';

// Plain facts about the product, not traffic numbers.
const FACTS = [
  ['Live', 'GPS tracking'],
  ['M-Pesa', 'Payments'],
  ['3', 'Organisation types'],
  ['Google', 'Secure sign-in'],
];

// Public home page: one screen. Signed-in people go straight to their area.
export default function Landing() {
  usePageTitle('');
  const { session } = useAuth();
  if (session) return <Navigate to={homeForRole(session.role)} replace />;

  return (
    <div className="public-page relative min-h-dvh flex flex-col overflow-hidden">
      {/* Soft glow behind the headline (decorative). */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0
        bg-[radial-gradient(60%_45%_at_50%_42%,rgba(37,99,235,0.12),transparent_70%)]
        dark:bg-[radial-gradient(60%_45%_at_50%_42%,rgba(59,130,246,0.14),transparent_70%)]" />

      <PublicNav />

      <main id="main" className="relative flex-1 flex flex-col items-center justify-center text-center px-4 pt-32 pb-12">
        <h1 className="font-extrabold uppercase tracking-tighter leading-[0.92] text-[clamp(1.9rem,9vw,6.5rem)]">
          <span className="block text-slate-900 dark:text-white">The future of</span>
          <span className="block text-primary-600 dark:text-primary-400">Fleet intelligence</span>
        </h1>

        <p className="mt-7 max-w-xl text-base sm:text-lg font-semibold text-slate-600 dark:text-slate-200">
          Live tracking, routes, M-Pesa payments and fuel records for universities, schools and companies
          across Kenya.
        </p>

        <div className="mt-10 flex flex-col sm:flex-row gap-4 w-full sm:w-auto">
          <Link to="/login" className="public-btn h-14 px-10">Login to system</Link>
          <a href={CONTACT} className="public-btn-outline h-14 px-10">Contact sales</a>
        </div>

        <nav aria-label="Legal" className="mt-8 flex items-center gap-5 text-xs font-bold uppercase tracking-[0.12em]">
          <Link to="/privacy" className="public-link">Privacy policy</Link>
          <span aria-hidden="true" className="h-4 w-px bg-slate-400 dark:bg-slate-500" />
          <Link to="/terms" className="public-link">Terms</Link>
        </nav>

        <dl className="mt-16 w-full max-w-4xl border-t border-slate-900/10 dark:border-white/10 pt-10
                       grid grid-cols-2 md:grid-cols-4 gap-y-8">
          {FACTS.map(([value, label]) => (
            <div key={label} className="flex flex-col-reverse items-center gap-1.5">
              <dt className="text-xs font-semibold uppercase tracking-[0.2em] text-primary-700 dark:text-primary-400">{label}</dt>
              <dd className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">{value}</dd>
            </div>
          ))}
        </dl>
      </main>

      <footer className="relative pb-6 text-center text-xs text-slate-500 dark:text-slate-500">
        © {new Date().getFullYear()} Transtrack Kenya
      </footer>
    </div>
  );
}
