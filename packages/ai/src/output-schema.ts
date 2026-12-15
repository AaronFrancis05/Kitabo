// One schema style for both providers (D10). Groq's strict mode needs every property in
// `required` (optional = a null union) and `additionalProperties: false` on every object (V67);
// Claude needs the same and no recursion (V12). defineOutputSchema() rejects anything else at
// definition time, so a schema that works on one provider works on the other. Bounds the
// providers don't enforce still run in our own safeParse after every call.
import { z } from "zod";

export interface OutputSchema<T> {
  /** `name@version`, matched against the prompt's front matter. */
  id: string;
  /** Provider-safe name: `fixture_echo@1` → `fixture_echo_v1`. */
  name: string;
  zod: z.ZodType<T>;
  /** Wire schema for Groq's response_format (Claude uses zodOutputFormat on `zod`). */
  jsonSchema: Record<string, unknown>;
}

export class OutputSchemaError extends Error {
  constructor(id: string, reason: string) {
    super(`output schema ${id}: ${reason}`);
    this.name = "OutputSchemaError";
  }
}

const ID = /^([a-z][a-z0-9_]*)@([1-9][0-9]*)$/;
// Constraints we strip from the wire schema and enforce ourselves (V12; Q33 for Groq).
const STRIP = new Set([
  "$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf",
  "minLength", "maxLength", "minItems", "maxItems", "pattern", "format",
]);

function check(id: string, node: unknown, path: string): void {
  if (Array.isArray(node)) {
    node.forEach((n, i) => check(id, n, `${path}[${i}]`));
    return;
  }
  if (node === null || typeof node !== "object") return;
  const o = node as Record<string, unknown>;
  if ("$ref" in o || "$defs" in o || "definitions" in o) throw new OutputSchemaError(id, `${path}: recursive or referenced schemas are not supported`);
  if (o.type === "object" || "properties" in o) {
    const props = Object.keys((o.properties as Record<string, unknown> | undefined) ?? {});
    const required = new Set((o.required as string[] | undefined) ?? []);
    for (const p of props) {
      if (!required.has(p)) throw new OutputSchemaError(id, `${path}.${p} is optional; use .nullable() instead of .optional()`);
    }
    if (o.additionalProperties !== false) throw new OutputSchemaError(id, `${path}: objects must not allow extra keys`);
  }
  for (const [k, v] of Object.entries(o)) check(id, v, `${path}.${k}`);
}

function strip(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strip);
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node as Record<string, unknown>)
      .filter(([k]) => !STRIP.has(k))
      .map(([k, v]) => [k, k === "properties" ? Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, strip(pv)])) : strip(v)]),
  );
}

export function defineOutputSchema<S extends z.ZodObject>(id: string, schema: S): OutputSchema<z.infer<S>> {
  const m = ID.exec(id);
  if (!m) throw new OutputSchemaError(id, "id must be name@version");
  let json: Record<string, unknown>;
  try {
    json = z.toJSONSchema(schema, { io: "output" }) as Record<string, unknown>;
  } catch (err) {
    throw new OutputSchemaError(id, `not representable as JSON Schema (${err instanceof Error ? err.name : "error"})`);
  }
  check(id, json, "$");
  return { id, name: `${m[1]}_v${m[2]}`, zod: schema as unknown as z.ZodType<z.infer<S>>, jsonSchema: strip(json) as Record<string, unknown> };
}
