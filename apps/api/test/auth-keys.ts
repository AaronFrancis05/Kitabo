// Local ES256 keys and token minting for unit tests. Nothing here touches the network.
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import type { JwksGetter } from "../src/middleware/auth.ts";
import { TEST_ENV_SOURCE } from "./helpers.ts";

export const ISSUER = `${TEST_ENV_SOURCE.SUPABASE_URL}/auth/v1`;
export const USER_ID = "8c3f1e2a-5b6d-4c7e-9f80-1a2b3c4d5e6f";

const KID = "test-es256";
const { publicKey, privateKey } = await generateKeyPair("ES256", { extractable: true });
const other = await generateKeyPair("ES256");
const jwk = { ...(await exportJWK(publicKey)), kid: KID, alg: "ES256", use: "sig" };

export const localJwks: JwksGetter = createLocalJWKSet({ keys: [jwk] });

export async function mint(opts: { claims?: JWTPayload; key?: "good" | "other"; exp?: string | number; omitExp?: boolean } = {}): Promise<string> {
  // Defaults first, then the test's overrides, so a test can set a wrong iss, aud or sub.
  const jwt = new SignJWT({ sub: USER_ID, iss: ISSUER, aud: "authenticated", role: "authenticated", ...opts.claims })
    .setProtectedHeader({ alg: "ES256", kid: KID, typ: "JWT" })
    .setIssuedAt();
  if (!opts.omitExp) jwt.setExpirationTime(opts.exp ?? "5m");
  return jwt.sign(opts.key === "other" ? other.privateKey : privateKey);
}

export async function mintHs256(): Promise<string> {
  return new SignJWT({ role: "authenticated" })
    .setProtectedHeader({ alg: "HS256", kid: KID, typ: "JWT" })
    .setSubject(USER_ID)
    .setIssuer(ISSUER)
    .setAudience("authenticated")
    .setExpirationTime("5m")
    .sign(new TextEncoder().encode("super-secret-jwt-token-with-at-least-32-characters-long"));
}
