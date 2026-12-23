// B23 · POST /v1/account/setup (ADR-0023 §1): consent, the shop name and the wallets, in one
// transaction (`private.account_setup`, migration 20261224100001). Mounted under /v1 after the JWT
// check. The person is `user.id` from the verified token only, never the body (invariant 1); the
// wrapper is service_role only, so the call goes through the system client.
import { Hono } from "hono";
import { validateCategoryPack } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { AccountSetupRequest, AccountSetupResponse, type SetupWallet } from "@kitabo/contracts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { AppEnv } from "../../context.ts";
import type { UserDbFactory } from "../../db.ts";
import { ApiError } from "../../errors.ts";
import { rateLimitUser } from "../../middleware/rate-limit.ts";
import { userDb } from "../../middleware/user-db.ts";

/** The UG pack's categories in the shape `seed_categories` takes. New shops are UG-only (country_pack 'ug'). */
const UG_CATEGORY_SEED = validateCategoryPack(ugCategories).seed;

export interface SetupInput {
  shopName: string;
  wallets: readonly SetupWallet[];
}

export type SetupResult = { result: "ok" | "already_set_up"; businessId: string };

/** The one database call. `userId` must come from the verified JWT. */
export interface AccountSetupStore {
  setup(userId: string, input: SetupInput): Promise<SetupResult>;
}

export class AccountSetupStoreError extends Error {
  override name = "AccountSetupStoreError";
  readonly pgCode: string | null;
  constructor(message: string, pgCode: string | null) {
    super(message);
    this.pgCode = pgCode;
  }
}

const Answer = z.object({ result: z.enum(["ok", "already_set_up"]), business_id: z.uuid() });

export function createAccountSetupStore(db: SupabaseClient, consentVersion: string): AccountSetupStore {
  return {
    async setup(userId, input) {
      const { data, error } = await db.rpc("account_setup", {
        p_user_id: userId,
        p_consent_version: consentVersion,
        p_name: input.shopName,
        p_wallets: [...input.wallets],
        p_category_pack: UG_CATEGORY_SEED,
      });
      if (error) throw new AccountSetupStoreError(`account_setup: ${error.code ?? "-"}`, error.code ?? null);
      const parsed = Answer.safeParse(data);
      if (!parsed.success) throw new AccountSetupStoreError("account_setup: bad shape", null);
      return { result: parsed.data.result, businessId: parsed.data.business_id };
    },
  };
}

export interface AccountRouteDeps {
  store: AccountSetupStore;
  /** The user's own client, for the per-user write budget (SEC-04). */
  userDb: UserDbFactory;
  rateLimitKeySecret: string;
}

/** Mounted at /v1/account, after auth(). No role check: the person has no shop yet. */
export function accountRoutes(deps: AccountRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.post("/setup", userDb(deps.userDb), rateLimitUser(deps.rateLimitKeySecret, "write"), async (c) => {
    c.header("Cache-Control", "no-store");
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      throw new ApiError("invalid_request", { detail: "setup: body is not JSON" });
    }
    const body = AccountSetupRequest.safeParse(raw);
    if (!body.success) throw new ApiError("invalid_request", { detail: `setup: ${body.error.issues.map((i) => i.path.join(".")).join(",")}` });

    let out: SetupResult;
    try {
      out = await deps.store.setup(c.get("user").id, { shopName: body.data.shop_name, wallets: body.data.wallets });
    } catch (err) {
      // 22023: the database refused an input the contract let through. Still the caller's 400.
      if (err instanceof AccountSetupStoreError && err.pgCode === "22023") throw new ApiError("invalid_request", { detail: err.message, cause: err });
      throw err;
    }
    if (out.result === "already_set_up") throw new ApiError("already_set_up", { detail: "setup: owns a shop" });
    const res: AccountSetupResponse = AccountSetupResponse.parse({ business_id: out.businessId });
    return c.json(res, 201);
  });

  return app;
}
