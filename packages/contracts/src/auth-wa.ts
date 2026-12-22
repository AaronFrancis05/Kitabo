import { z } from "zod";

// B23 · web sign-in that starts in WhatsApp (ADR-0022). F04 uses these; apps/api validates with them.

/** 8 Crockford base32 characters shown as XXXX-XXXX (no I, L, O or U). */
export const WaSigninCode = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
/** 32 random bytes, base64url without padding. */
export const WaSigninSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** `POST /v1/auth/wa/start` takes no body. */
export const WaSigninStartResponse = z.object({
  signin_id: z.uuid(),
  code: WaSigninCode,
  /** Opens WhatsApp with the code typed in. */
  wa_me_url: z.url({ protocol: /^https$/ }),
  /** Kept by this browser only (F04: an HttpOnly cookie); sent back on status and redeem. */
  browser_secret: WaSigninSecret,
  expires_at: z.iso.datetime({ offset: true }),
});
export type WaSigninStartResponse = z.infer<typeof WaSigninStartResponse>;

export const WaSigninStatusRequest = z.object({ signin_id: z.uuid(), browser_secret: WaSigninSecret }).strict();
export type WaSigninStatusRequest = z.infer<typeof WaSigninStatusRequest>;
/** A wrong secret also reads `expired`, so status reveals nothing to another browser. */
export const WaSigninStatusResponse = z.object({ status: z.enum(["waiting", "link_sent", "expired"]) });
export type WaSigninStatusResponse = z.infer<typeof WaSigninStatusResponse>;

export const WaSigninRedeemRequest = z.object({ link_token: WaSigninSecret, browser_secret: WaSigninSecret }).strict();
export type WaSigninRedeemRequest = z.infer<typeof WaSigninRedeemRequest>;
/** Pass to Supabase `auth.verifyOtp({ token_hash, type })` within 60 s (V111). */
export const WaSigninRedeemResponse = z.object({ token_hash: z.string().min(1).max(256), type: z.literal("magiclink") });
export type WaSigninRedeemResponse = z.infer<typeof WaSigninRedeemResponse>;
