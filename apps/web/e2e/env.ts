/** Where the stand-in for Supabase Auth and the API runs (backend.ts). */
export const BACKEND_PORT = 3190;
export const BACKEND = `http://localhost:${BACKEND_PORT}`;

/** What the web app is built and run with for its browser tests. No real address, and no real key. */
export const WEB_ENV = {
  NEXT_PUBLIC_API_URL: BACKEND,
  NEXT_PUBLIC_SUPABASE_URL: BACKEND,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_stand_in",
  NEXT_TELEMETRY_DISABLED: "1",
};
