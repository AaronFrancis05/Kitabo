/**
 * The web app's Content-Security-Policy (SEC-12). Scripts and styles run only with this request's
 * nonce, so text from a statement or receipt can never become code, even if escaping fails.
 * A `style="…"` attribute sent by the server is blocked too; lint bans the prop (F01 D13).
 */
export function contentSecurityPolicy(o: { nonce: string; apiOrigin: string; dev: boolean }): string {
  return [
    `default-src 'self'`,
    // React uses eval in development only, for error stacks (Next's CSP guide).
    `script-src 'self' 'nonce-${o.nonce}' 'strict-dynamic'${o.dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${o.dev ? "'unsafe-inline'" : `'nonce-${o.nonce}'`}`,
    `img-src 'self' data:`,
    `font-src 'self'`,
    `connect-src 'self' ${o.apiOrigin}${o.dev ? " ws:" : ""}`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
  ].join("; ");
}
