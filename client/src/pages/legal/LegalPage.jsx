import { Link } from 'react-router-dom';
import PublicNav from '../../components/layout/PublicNav';
import { usePageTitle } from '../../hooks/usePageTitle';

// Shared layout for the public legal pages, styled like the home page.
export default function LegalPage({ title, updated, children }) {
  usePageTitle(title);
  return (
    <div className="public-page min-h-dvh flex flex-col">
      <PublicNav />
      <main id="main" className="flex-1 px-4 pt-32 pb-16">
        <article className="mx-auto max-w-3xl rounded-3xl border border-slate-900/10 bg-white p-6 sm:p-10
                            dark:border-white/10 dark:bg-white/[0.03] legal-prose">
          <h1 className="font-extrabold uppercase tracking-tighter text-3xl sm:text-4xl text-slate-900 dark:text-white">{title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">Last updated {updated}</p>
          {children}
        </article>
      </main>
      <footer className="px-4 pb-8">
        <nav aria-label="Legal" className="mx-auto max-w-3xl flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-bold uppercase tracking-[0.12em]">
          <Link to="/" className="public-link">Home</Link>
          <Link to="/privacy" className="public-link">Privacy policy</Link>
          <Link to="/terms" className="public-link">Terms of service</Link>
          <span className="ml-auto font-medium normal-case tracking-normal text-slate-500">© {new Date().getFullYear()} Transtrack Kenya</span>
        </nav>
      </footer>
    </div>
  );
}
