import { z } from "zod";

export const MemberRole = z.enum(["owner", "staff", "accountant", "sacco_viewer"]);
export type MemberRole = z.infer<typeof MemberRole>;

/** Body of `GET /v1/me`: what every signed-in page needs to know first (F04). */
export const MeResponse = z.object({
  /** Oldest membership first. Empty until the person sets up or joins a shop. */
  shops: z.array(z.object({ business_id: z.uuid(), name: z.string(), role: MemberRole })),
  /** The person's own number, masked (invariant 12), or null when none is connected. */
  whatsapp: z.object({ phone_masked: z.string().nullable() }),
});
export type MeResponse = z.infer<typeof MeResponse>;
