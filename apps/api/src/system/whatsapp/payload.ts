// Meta's `messages` webhook (V81, V82), parsed only after the signature check (invariant 11).
// Strict on the fields we read, loose on the rest, because Meta adds fields. A shape we don't
// use is ignored (200), never rejected, so Meta doesn't retry it for 7 days (D4, V80).
import { z } from "zod";

const WAMID = z.string().min(1).max(256);
const UNIX_S = z.string().regex(/^[0-9]{1,12}$/);

export const WaMessage = z.looseObject({
  id: WAMID,
  timestamp: UNIX_S,
  type: z.string().min(1).max(64),
  from: z.string().max(64).optional(),
  from_user_id: z.string().max(200).optional(),
});
export type WaMessage = z.infer<typeof WaMessage>;

export const WaStatus = z.looseObject({
  id: WAMID,
  status: z.string().min(1).max(32),
  recipient_id: z.string().max(64).optional(),
  recipient_user_id: z.string().max(200).optional(),
  pricing: z.looseObject({ type: z.string().max(64).optional(), category: z.string().max(64).optional() }).optional(),
  errors: z.array(z.looseObject({ code: z.union([z.number(), z.string()]).optional() })).max(50).optional(),
});
export type WaStatus = z.infer<typeof WaStatus>;

export const WaContact = z.looseObject({
  wa_id: z.string().max(64).optional(),
  user_id: z.string().max(200).optional(),
});

export const WaMessagesValue = z.looseObject({
  metadata: z.looseObject({ phone_number_id: z.string().regex(/^[0-9]{1,32}$/) }),
  contacts: z.array(WaContact).max(1000).optional(),
  messages: z.array(z.unknown()).max(1000).optional(),
  statuses: z.array(z.unknown()).max(1000).optional(),
});
export type WaMessagesValue = z.infer<typeof WaMessagesValue>;

export const WaWebhook = z.looseObject({
  object: z.literal("whatsapp_business_account"),
  entry: z
    .array(
      z.looseObject({
        changes: z.array(z.looseObject({ field: z.string().max(64), value: z.unknown() })).max(1000),
      }),
    )
    .max(1000),
});
export type WaWebhook = z.infer<typeof WaWebhook>;
