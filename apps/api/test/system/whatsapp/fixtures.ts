// Invented WhatsApp webhook payloads shaped like Meta's docs (V81, V82). No real people:
// phones use the 256 7XX 345 123 pattern and BSUIDs are made up.
export const PHONE_NUMBER_ID = "1234567890";
export const PHONE = "256712345123";
export const BSUID = "UG.Abc123xyz";
export const TS = "1765872000"; // 2025-12-16T08:00:00Z

export function hook(value: Record<string, unknown>, field = "messages") {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "WABA_ID", changes: [{ field, value: { messaging_product: "whatsapp", metadata: { display_phone_number: "256700000000", phone_number_id: PHONE_NUMBER_ID }, ...value } }] }],
  };
}

const contact = { profile: { name: "Nakato Example", username: "nakato" }, wa_id: PHONE, user_id: BSUID };

export function message(type: string, body: Record<string, unknown>, id = "wamid.TEXT1") {
  return hook({ contacts: [contact], messages: [{ from: PHONE, from_user_id: BSUID, id, timestamp: TS, type, ...body }] });
}

export const text = (id = "wamid.TEXT1") => message("text", { text: { body: "Sold 3 sodas 4500" } }, id);
export const image = () => message("image", { image: { id: "MEDIA_IMG_1", mime_type: "image/jpeg", sha256: "abc", caption: "receipt" } }, "wamid.IMG1");
export const document = () => message("document", { document: { id: "MEDIA_DOC_1", mime_type: "application/pdf", filename: "statement.pdf" } }, "wamid.DOC1");
export const audio = () => message("audio", { audio: { id: "MEDIA_AUD_1", mime_type: "audio/ogg", voice: true } }, "wamid.AUD1");
export const reply = () => message("text", { text: { body: "yes" }, context: { from: "256700000000", id: "wamid.OUT1" } }, "wamid.REPLY1");
export const sharedContact = () =>
  message("contacts", { contacts: [{ name: { formatted_name: "Mukasa Traders" }, phones: [{ phone: "+256772000111", wa_id: "256772000111", type: "CELL" }] }] }, "wamid.CONTACT1");

/** A username-only user: no `from`, no `wa_id` (V82). */
export const usernameOnly = () =>
  hook({
    contacts: [{ profile: { name: "Anon", username: "anon_shop" }, user_id: "UG.NoPhone42" }],
    messages: [{ from_user_id: "UG.NoPhone42", id: "wamid.NOPHONE", timestamp: TS, type: "text", text: { body: "hi" } }],
  });

/** A number change: Meta regenerates the BSUID (V82). */
export const userChanged = () =>
  hook({
    contacts: [{ user_id: "UG.NewId99" }],
    messages: [{ from_user_id: "UG.NewId99", id: "wamid.SYS1", timestamp: TS, type: "system", system: { body: "User changed number", type: "user_changed_user_id", previous_user_id: BSUID, user_id: "UG.NewId99" } }],
  });

export function status(status: string, id = "wamid.OUT1", extra: Record<string, unknown> = {}) {
  return hook({ statuses: [{ id, status, timestamp: TS, recipient_id: PHONE, recipient_user_id: BSUID, ...extra }] });
}
export const sentWithPricing = () => status("sent", "wamid.OUT1", { pricing: { type: "free_customer_service", category: "service", pricing_model: "PMP" } });
export const failed = () => status("failed", "wamid.OUT1", { errors: [{ code: 131047, title: "Re-engagement message" }] });

export const unknownField = () => hook({ some: "thing" }, "account_update");
