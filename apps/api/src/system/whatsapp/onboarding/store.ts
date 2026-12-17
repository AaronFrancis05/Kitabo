// B19 · The database side of onboarding (plan D8, D9). One method per definer function in
// migration 20261217100002, each through its service_role wrapper (ADR-0018). Every result is
// Zod-checked; business_id is only ever read back from the row, never sent (SEC-26).
import { validateCategoryPack } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { WaStoreError } from "../store.ts";
import { STATES, type Step } from "./machine.ts";

/** The UG pack's categories in the shape `seed_categories` takes. WhatsApp onboarding is UG-only (country_pack 'ug'). */
const UG_CATEGORY_SEED = validateCategoryPack(ugCategories).seed;

const State = z.enum(STATES);
const Uuid = z.string().uuid();

/** The onboarding row as `wa_ob_row` builds it. */
export const OnboardingRow = z.object({
  state: State,
  prev_state: State.nullable(),
  last_inbound_id: Uuid.nullable(),
  auth_user_id: Uuid.nullable(),
  business_id: Uuid.nullable(),
  wallets_pending: z.enum(["mtn", "airtel", "both"]).nullable(),
  asks: z.number().int().min(0).max(3),
  has_phone: z.boolean(),
});
export type OnboardingRow = z.infer<typeof OnboardingRow>;

/**
 * What a transition answered: `ok` (applied), `replay` (this message already applied it),
 * `stale` (the state moved on) or `phone_taken` (agree only; nothing written). `row` is null only
 * when there is no onboarding row at all.
 */
export type StepResult = { result: "ok" | "replay" | "stale" | "phone_taken"; row: OnboardingRow | null };

const StepAnswer = z.object({ result: z.enum(["ok", "replay", "stale", "phone_taken"]) }).passthrough();

/** The inbound row as `wa_inbound_get` returns it. */
export const InboundRow = z.object({
  id: Uuid,
  wa_message_id: z.string().min(1),
  wa_user_id: z.string().min(1),
  type: z.string().min(1),
  sent_at: z.string().nullable(),
  payload: z.unknown(),
  status: z.enum(["received", "parked", "processed", "failed"]),
});
export type InboundRow = z.infer<typeof InboundRow>;

export interface OnboardingStore {
  inboundGet(id: string): Promise<InboundRow | null>;
  inboundSetStatus(id: string, status: "processed" | "parked" | "failed"): Promise<boolean>;
  get(waUserId: string): Promise<OnboardingRow | null>;
  /** [*] → new_number; returns the existing row unchanged when there is one. */
  start(waUserId: string): Promise<OnboardingRow>;
  /** The Auth user id for "I agree", made once in consent_pending (D3); null outside it. */
  authUser(waUserId: string): Promise<string | null>;
  /** Applies one machine step with its definer function. `none` applies nothing. */
  apply(waUserId: string, inboundId: string, step: Step, consentVersion: string): Promise<StepResult | null>;
  /** B20: the contact's parked message ids, oldest first; empty until the contact can upload. */
  parked(waUserId: string): Promise<string[]>;
}

export function createOnboardingStore(db: SupabaseClient): OnboardingStore {
  async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new WaStoreError(fn, error.code ?? null);
    return data;
  }
  function row(fn: string, data: unknown): OnboardingRow {
    const parsed = OnboardingRow.safeParse(data);
    if (!parsed.success) throw new WaStoreError(fn, "shape");
    return parsed.data;
  }
  async function step(fn: string, args: Record<string, unknown>): Promise<StepResult> {
    const data = await call(fn, args);
    const answer = StepAnswer.safeParse(data);
    if (!answer.success) throw new WaStoreError(fn, "shape");
    // wa_ob_skip with no row returns only {result}.
    const hasRow = typeof (data as Record<string, unknown>).state === "string";
    return { result: answer.data.result, row: hasRow ? row(fn, data) : null };
  }

  return {
    async inboundGet(id) {
      const data = await call("wa_inbound_get", { p_id: id });
      if (data === null) return null;
      const parsed = InboundRow.safeParse(data);
      if (!parsed.success) throw new WaStoreError("wa_inbound_get", "shape");
      return parsed.data;
    },
    async inboundSetStatus(id, status) {
      return (await call("wa_inbound_set_status", { p_id: id, p_status: status })) === true;
    },
    async get(waUserId) {
      const data = await call("wa_onboarding_get", { p_wa_user_id: waUserId });
      return data === null ? null : row("wa_onboarding_get", data);
    },
    async start(waUserId) {
      return row("wa_onboarding_start", await call("wa_onboarding_start", { p_wa_user_id: waUserId }));
    },
    async authUser(waUserId) {
      const data = await call("wa_onboarding_auth_user", { p_wa_user_id: waUserId });
      if (data === null) return null;
      const parsed = Uuid.safeParse(data);
      if (!parsed.success) throw new WaStoreError("wa_onboarding_auth_user", "shape");
      return parsed.data;
    },
    async apply(waUserId, inboundId, s, consentVersion) {
      const base = { p_wa_user_id: waUserId, p_inbound_id: inboundId };
      switch (s.kind) {
        case "greet":
          return step("wa_onboarding_greet", base);
        case "decline":
          return step("wa_onboarding_decline", base);
        case "agree":
          // The business is created here, so its categories are seeded here too, from pack data (invariant 14).
          return step("wa_onboarding_agree", { ...base, p_consent_version: consentVersion, p_category_pack: UG_CATEGORY_SEED });
        case "name":
          return step("wa_onboarding_name", { ...base, p_name: s.name });
        case "wallets":
          return step("wa_onboarding_wallets", { ...base, p_choice: s.choice });
        case "bank":
          return step("wa_onboarding_bank", { ...base, p_bank: s.bank });
        case "reask":
          return step("wa_onboarding_reask", { ...base, p_expected: s.expected });
        case "none":
          return null;
      }
    },
    async parked(waUserId) {
      const parsed = z.array(Uuid).safeParse(await call("wa_inbound_parked", { p_wa_user_id: waUserId }));
      if (!parsed.success) throw new WaStoreError("wa_inbound_parked", "shape");
      return parsed.data;
    },
  };
}
