// The drain signing test vector (SEC-36). Mirrors supabase/tests/helpers/drain-vector.psql:
// change both together, or SQL signing and TS verifying may silently disagree.
export const DRAIN_VECTOR = {
  ts: 1765700000,
  nonce: "00112233445566778899aabbccddeeff",
  body: "{}",
  secret: "kitabo-test-drain-secret-0123456789abcdef",
  sig: "f05d4f12f909eb94da820391bfb28c288240f550638338de69c0b0c29e31152c",
} as const;
