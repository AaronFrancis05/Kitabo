// The drain signing test vector (SEC-36). Mirrors supabase/tests/helpers/drain-vector.psql:
// change both together, or SQL signing and TS verifying may silently disagree.
export const DRAIN_VECTOR = {
  ts: 1765700000,
  nonce: "00112233445566778899aabbccddeeff",
  body: "{}",
  secret: "test-drain-secret-xxxxxxxxxxxxxxxxxxxxxxxx",
  sig: "2623673ac3d68c291b03682a4aeddbc3289549a57a7a55f2abc6461db118de8b",
} as const;
