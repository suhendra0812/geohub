import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LogIn } from 'lucide-react';
import { ThemeToggle } from '../theme';
import { Logo } from '../components/ui';
import { useBranding } from '../branding';
import { tx } from '../i18n';

/** Header and page frame for visitors who are not signed in: the brand on the left, Sign in on the right. */
export function PublicLayout({ children, next }: { children: ReactNode; next?: string }) {
  const { appName } = useBranding();
  return (
    <div className="shell">
      <header className="shell-header">
        <div className="shell-left">
          <Link to="/" className="shell-brand" aria-label={appName}>
            <Logo />
          </Link>
        </div>
        <div className="shell-actions">
          <ThemeToggle className="shell-theme" />
          <Link className="gh-btn" to={next ? `/login?next=${encodeURIComponent(next)}` : '/login'}>
            <LogIn size={15} strokeWidth={1.75} /> {tx('Masuk', 'Sign in')}
          </Link>
        </div>
      </header>
      <main className="shell-main">{children}</main>
    </div>
  );
}
