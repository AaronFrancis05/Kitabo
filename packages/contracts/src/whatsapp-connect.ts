import { z } from "zod";

/**
 * Body of `POST /v1/whatsapp/connect`: the shop the number will feed. The person is never in the
 * body: the API takes them from the verified JWT and checks their role in this shop (invariant 1).
 */
export const ConnectStartRequest = z.object({
  business_id: z.uuid(),
});
export type ConnectStartRequest = z.infer<typeof ConnectStartRequest>;

/**
 * Body of a 201 from `POST /v1/whatsapp/connect`. The only place the plain code ever appears: show
 * it, never store or log it (invariant 12). A newer start makes this one read `expired`.
 */
export const ConnectStartResponse = z.object({
  connect_id: z.uuid(),
  /** XXXX-XXXX in Crockford base32 (no I, L, O or U). */
  code: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/),
  /** Opens WhatsApp at the bot with the code already typed. */
  wa_me_url: z.url({ protocol: /^https$/, hostname: /^wa\.me$/ }),
  expires_at: z.iso.datetime(),
});
export type ConnectStartResponse = z.infer<typeof ConnectStartResponse>;

/** Path params of `GET /v1/whatsapp/connect/:id`. */
export const ConnectParams = z.object({ id: z.uuid() });
export type ConnectParams = z.infer<typeof ConnectParams>;

/**
 * waiting: no number has sent the code yet. confirming: one has, and the Yes/No message is out.
 * expired also covers a replaced code and an id that isn't the caller's.
 */
export const ConnectStatus = z.enum(["waiting", "confirming", "connected", "declined", "expired"]);
export type ConnectStatus = z.infer<typeof ConnectStatus>;

/** Body of `GET /v1/whatsapp/connect/:id`. */
export const ConnectStatusResponse = z.object({ status: ConnectStatus });
export type ConnectStatusResponse = z.infer<typeof ConnectStatusResponse>;

/** Body of `DELETE /v1/whatsapp/connection`. Safe to repeat: the second answer is `not_connected`. */
export const DisconnectResponse = z.object({ status: z.enum(["disconnected", "not_connected"]) });
export type DisconnectResponse = z.infer<typeof DisconnectResponse>;
