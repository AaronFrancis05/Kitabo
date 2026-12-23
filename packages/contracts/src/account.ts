import { z } from "zod";

/** A wallet the shop uses besides cash, which is always created (ADR-0023). */
export const SetupWallet = z.enum(["mtn", "airtel", "bank"]);
export type SetupWallet = z.infer<typeof SetupWallet>;

/**
 * The shop's name, trimmed: 1–80 characters, no control characters, no links. The same rules as
 * `private.account_setup` (migration 20261224100001), checked here first so a bad name is a 400.
 */
export const ShopName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((s) => !/\p{Cc}/u.test(s), "no control characters")
  .refine((s) => !/(https?:\/\/|www\.)/i.test(s), "no links");

/**
 * Body of `POST /v1/account/setup`. The person is never in the body: the API takes them from the
 * verified JWT (invariant 1). Unknown keys, such as a `user_id`, are dropped, never read.
 */
export const AccountSetupRequest = z.object({
  shop_name: ShopName,
  /** Besides cash. Empty means cash only. */
  wallets: z.array(SetupWallet).max(3).refine((w) => new Set(w).size === w.length, "no repeats"),
  /** The terms, privacy, AI-processing and WhatsApp-template consents, at the API's CONSENT_VERSION. */
  agree: z.literal(true),
});
export type AccountSetupRequest = z.infer<typeof AccountSetupRequest>;

/** Body of a 201 from `POST /v1/account/setup`. A second call answers 409 `already_set_up`. */
export const AccountSetupResponse = z.object({
  business_id: z.uuid(),
});
export type AccountSetupResponse = z.infer<typeof AccountSetupResponse>;
