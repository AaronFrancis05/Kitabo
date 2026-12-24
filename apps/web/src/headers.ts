/** Sent with every response, static files included (SEC-46). The CSP is per request: proxy.ts. */
export const SECURITY_HEADERS = [
  // No `preload` until the domain is chosen (Q51): it is hard to undo.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];
