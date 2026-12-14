import { z } from "zod";

/** Body of `GET /health` on apps/api. */
export const HealthResponse = z.object({
  status: z.literal("ok"),
  env: z.enum(["development", "test", "preview", "production"]),
  version: z.string(),
  region: z.string().nullable(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
