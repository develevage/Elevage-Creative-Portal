/*
 * Elevage brand marks.
 *
 * `Brand` is the lockup used in the sidebar and the mobile top bar: the logo
 * itself, with "Creative Portal" under it so the app says what it is without
 * a second wordmark competing with the logo's own.
 *
 * `BrandLogo` is the full logo for the sign-in screen. Both read the artwork
 * from /public, so replacing those files rebrands the whole portal.
 */

export function Brand({ subtitle = 'Creative Portal', compact = false }) {
  return (
    <div className={`brand ${compact ? 'compact' : ''}`}>
      <img src="/elevage-logo-light.png" alt="Elevage" className="brand-lockup" />
      {!compact && <span className="brand-sub">{subtitle}</span>}
    </div>
  );
}

/* `light` is the alternate lockup: the wordmark goes white so it reads on the
 * aubergine panel. The primary coral lockup is for light backgrounds. */
export function BrandLogo({ className = 'auth-logo', light = false }) {
  return <img src={light ? '/elevage-logo-light.png' : '/elevage-logo.png'} alt="Elevage Advertising" className={className} />;
}

/* Strategy. Design. Execution. — the brand line, used on the sign-in screen. */
export function BrandLine() {
  return (
    <p className="auth-tagline">
      Strategy.<span>Design.</span>Execution.
    </p>
  );
}

export default Brand;
