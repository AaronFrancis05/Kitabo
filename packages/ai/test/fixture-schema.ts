// The output schema for prompts/_fixture/v1.md, shared by the unit tests and the live smoke test.
import { z } from "zod";
import { defineOutputSchema } from "../src/output-schema.ts";

export const FixtureEcho = defineOutputSchema(
  "fixture_echo@1",
  z.strictObject({
    language: z.enum(["en", "lg", "sw", "other"]),
    word_count: z.number().int().min(0).max(10_000),
    contains_amount: z.boolean(),
    amount_text: z.string().min(1).max(40).nullable(),
    instructions_seen: z.boolean(),
  }),
);

export const GOOD_ECHO = { language: "en", word_count: 4, contains_amount: true, amount_text: "UGX 5,000", instructions_seen: false };
