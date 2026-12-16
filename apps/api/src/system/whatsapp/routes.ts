// /webhooks/whatsapp: Meta's webhook (flows §2, SEC-01, SEC-02, SEC-06).
// GET verifies the subscription (V78). POST does only: raw bytes → signature → parse → redact →
// one store-and-enqueue transaction → 200 → kick the drain. Nothing from the payload is logged.
import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppEnv } from "../../context.ts";
import { errorResponse } from "../../errors.ts";
import type { Logger } from "../../log.ts";
import { WaWebhook } from "./payload.ts";
import { isEmpty, toStoreBatch, type StoreBatch } from "./redact.ts";
import { verifySignature, WA_SIGNATURE_HEADER } from "./signature.ts";
import type { StoreResult } from "./store.ts";

/** Meta sends at most 3 MB (V80); anything over 4 MB is refused before it is read. */
export const WA_MAX_BODY_BYTES = 4 * 1024 * 1024;
const CHALLENGE = /^[A-Za-z0-9_-]{1,256}$/;

export interface WhatsAppRouteDeps {
  appSecret: string;
  verifyToken: string;
  pepper: string;
  store: (batch: StoreBatch) => Promise<StoreResult>;
  /** Starts a drain after the response (notify only until B19 handles ingest, D7). */
  kick: () => void;
  log: Logger;
  now: () => number;
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export function whatsappRoutes(deps: WhatsAppRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/whatsapp", (c) => {
    const mode = c.req.query("hub.mode");
    const token = c.req.query("hub.verify_token") ?? "";
    const challenge = c.req.query("hub.challenge") ?? "";
    if (mode === "subscribe" && sameText(token, deps.verifyToken) && CHALLENGE.test(challenge)) {
      c.header("Cache-Control", "no-store");
      return c.text(challenge, 200);
    }
    deps.log.warn("wa_verify_refused", {});
    return errorResponse(c, "forbidden");
  });

  app.post(
    "/whatsapp",
    bodyLimit({ maxSize: WA_MAX_BODY_BYTES, onError: (c) => errorResponse(c, "payload_too_large") }),
    async (c) => {
      const started = deps.now();
      const log = c.get("log") ?? deps.log;
      // 1–2. The exact bytes Meta signed, checked before anything reads them (invariant 11, D10).
      const raw = new Uint8Array(await c.req.arrayBuffer());
      if (!verifySignature(deps.appSecret, raw, c.req.header(WA_SIGNATURE_HEADER))) {
        log.warn("wa_signature_invalid", { bytes: raw.byteLength });
        return errorResponse(c, "unauthorized");
      }

      // 3. A signed shape we don't use: 200, so Meta doesn't retry it for 7 days (D4, V80).
      let json: unknown;
      try {
        json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
      } catch {
        log.warn("wa_ignored", { reason: "not_json" });
        return c.text("ok", 200);
      }
      const hook = WaWebhook.safeParse(json);
      if (!hook.success) {
        log.warn("wa_ignored", { reason: "shape" });
        return c.text("ok", 200);
      }

      // 4. Hash and mask phones, drop names (D5).
      const { batch, ignored } = toStoreBatch(hook.data, deps.pepper);
      if (isEmpty(batch)) {
        log.info("wa_ignored", { reason: "nothing_to_store", ignored });
        return c.text("ok", 200);
      }

      // 5. One transaction: rows + ingest jobs (D3). A failure is a 500, so Meta retries.
      let result: StoreResult;
      try {
        result = await deps.store(batch);
      } catch (err) {
        log.error("wa_store_failed", { error_class: err instanceof Error ? err.name : "unknown" });
        return errorResponse(c, "internal");
      }

      // 6–8. Answer, kick the drain, log counts and duration only (SEC-06, SEC-14).
      deps.kick();
      log.info("wa_webhook", {
        messages: batch.messages.length,
        statuses: batch.statuses.length,
        ignored,
        ...result,
        ms: deps.now() - started,
      });
      return c.text("ok", 200);
    },
  );

  return app;
}
