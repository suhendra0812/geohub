import { useBranding } from '../branding';
import { APP_VERSION } from '../config/version';

/** Bottom of the home page: the product name and the version of this web build. */
export function HomeFooter() {
  const { appName } = useBranding();
  return (
    <footer className="home-footer">
      <span>{appName}</span>
      <span className="home-footer-version" title="Web version">
        v{APP_VERSION}
      </span>
    </footer>
  );
}
