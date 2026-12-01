import { Link } from 'react-router-dom';
import { BusFront } from 'lucide-react';
import ThemeToggle from '../common/ThemeToggle';

// Wordmark for the public pages: bus mark and spaced lettering in the primary blue.
export function PublicLogo() {
  return (
    <span className="flex items-center gap-2.5">
      <BusFront size={24} strokeWidth={2.25} className="shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
      <span className="text-base sm:text-lg font-semibold tracking-[0.12em] sm:tracking-[0.25em] text-primary-700 dark:text-primary-400">
        TRANSTRACK
      </span>
    </span>
  );
}

// Floating pill navigation shared by the home page and the legal pages.
export default function PublicNav() {
  return (
    <header className="fixed inset-x-0 top-0 z-30 px-3 sm:px-6" style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}>
      <div className="mx-auto max-w-5xl flex items-center gap-2 h-16 pl-4 sm:pl-5 pr-2.5 rounded-full border
                      border-slate-900/10 bg-white/70 dark:border-white/10 dark:bg-white/[0.04] backdrop-blur-md">
        <Link to="/" aria-label="Transtrack Kenya home" className="mr-auto rounded-full"><PublicLogo /></Link>
        <ThemeToggle className="!rounded-full border border-slate-900/10 dark:border-white/10" />
        <Link to="/login" className="public-btn h-11 px-5 sm:px-7">Login</Link>
      </div>
    </header>
  );
}
