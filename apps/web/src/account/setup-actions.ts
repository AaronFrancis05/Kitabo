"use server";

import { AccountSetupResponse, SetupWallet, ShopName } from "@kitabo/contracts";
import { redirect } from "next/navigation";
import { callApi } from "../server/api.ts";
import { endSession } from "../server/auth.ts";
import { getCode } from "../server/connect-code.ts";
import { paths, signInThen } from "./paths.ts";
import type { FormState } from "./use-form.ts";
import { words } from "./words.ts";

const { errors } = words;

/** Makes the shop, then the first connect code, so Connect opens ready to use. */
export async function setUpShop(_: FormState, data: FormData): Promise<FormState> {
  const typed = String(data.get("shop") ?? "");
  const shop = ShopName.safeParse(typed);
  const wallets = SetupWallet.options.filter((w) => data.getAll("wallet").includes(w));
  const agreed = data.get("agree") === "on";
  const back = { values: { shop: typed }, wallets };
  if (!shop.success || !agreed) {
    return { ...back, errors: { shop: shop.success ? undefined : typed.trim() ? errors.shopName : errors.shop, consent: agreed ? undefined : errors.consent } };
  }

  const made = await callApi("/v1/account/setup", AccountSetupResponse, { method: "POST", body: { shop_name: shop.data, wallets, agree: true } });
  if (made.ok) {
    await getCode(made.data.business_id); // if this fails, Connect offers "Get a code"
    redirect(paths.connect);
  }
  if (made.code === "already_set_up") redirect(paths.home); // a second tap
  if (made.code === "signed_out") redirect(signInThen(paths.setup));
  return { ...back, problem: made.code === "unavailable" ? errors.offline : errors.busy };
}

export async function signOut() {
  await endSession();
  redirect(paths.signIn);
}
