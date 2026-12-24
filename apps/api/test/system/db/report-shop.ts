// Seeds one shop with payments on the LOCAL stack, for the report tests (B25). Never remote: it runs psql in the local container.
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { validateCategoryPack } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";

export function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-q", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], { input: query, encoding: "utf8" }).trim();
}
export function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

export type Payment = [wallet: "mobile_money" | "cash", kind: string, dir: string, amount: number, date: string, status?: string];
/** A shop with MTN and cash. MTN's statement started it on 1 November with 100,000. */
export function shop(payments: Payment[]): string {
  const biz = randomUUID();
  const seed = JSON.stringify(validateCategoryPack(ugCategories).seed);
  const values = payments.map(([w, k, d, a, day, st = "confirmed"]) => `('${w}', '${k}', '${d}', ${a}, '${day}', '${st}')`).join(", ");
  sql(`insert into public.businesses (id, name) values ('${biz}', 'Reports ${randomBytes(4).toString("hex")}');
       insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'mobile_money', 'mtn_momo', 'MTN'), ('${biz}', 'cash', null, 'Cash');
       update public.accounts set opening_balance_minor = 100000, opening_balance_date = '2026-11-01' where business_id = '${biz}' and kind = 'mobile_money';
       select private.seed_categories('${biz}', $j$${seed}$j$::jsonb);
       with src as (
         insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, received_via)
         values ('${biz}', 'receipt_image', '${biz}/${randomUUID()}.jpg', '${randomBytes(32).toString("hex")}', 'image/jpeg', 1, 'whatsapp') returning id
       ), t as (
         insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at, category_id, confidence_bp, status, extractor_version, prompt_version)
         select '${biz}', a.id, v.kind::public.txn_kind, v.dir::public.txn_direction, v.amount, 'UGX', (v.day || ' 12:00+03')::timestamptz,
                (select c.id from public.categories c where c.business_id = '${biz}' and v.kind = any (c.allowed_kinds::text[]) order by c.code limit 1),
                case v.st when 'confirmed' then 9500 else 5000 end, v.st::public.txn_status, 'it@1', 'none'
           from (values ${values}) v(wallet, kind, dir, amount, day, st)
           join public.accounts a on a.business_id = '${biz}' and a.kind::text = v.wallet returning id
       )
       insert into public.transaction_sources (business_id, transaction_id, source_id, locator) select '${biz}', t.id, src.id, '{"page": 1, "line": 1}' from t, src;`);
  return biz;
}
