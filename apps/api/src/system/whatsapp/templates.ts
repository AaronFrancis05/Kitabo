// WhatsApp templates as data (B24 D11, ADR-0050): checks the country pack's templates against Meta's limits
// (V202, V204, V206, V210) and our own 600-character rule, builds the message to send, and builds and
// compares what Meta holds (used by the wa:template command). Pure: no clock, no env, no I/O.
import { z } from "zod";
import { NOT_ONE_LINE, type TemplateMessage } from "./messenger.ts";
import { MAX_REPLY_CHARS } from "./send.ts";

const chars = (s: string) => [...s].length;
const PARAM = /\{\{([^{}]*)\}\}/g;

const Param = z.object({
  /** Lowercase letters and underscores (V210). */
  name: z.string().regex(/^[a-z_]{1,64}$/),
  example: z.string().min(1),
  /** The longest value the sender may give. */
  max_chars: z.number().int().min(1).max(200),
}).strict();

const Template = z.object({
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/),
  category: z.literal("utility"),
  /** Undelivered messages expire after this: 30 s to 12 h for utility (V206). */
  message_send_ttl_seconds: z.number().int().min(30).max(43_200),
  body: z.string().min(1).refine((s) => chars(s) <= 1024, "body over 1,024 characters"),
  footer: z.string().min(1).refine((s) => chars(s) <= 60 && !/[{}]/.test(s), "footer over 60 characters or with a parameter"),
  buttons: z.array(z.string().min(1).refine((s) => chars(s) <= 40, "label over 40 characters")).min(1).max(3),
  params: z.array(Param).min(1),
}).strict().superRefine((t, ctx) => {
  const bad = (message: string) => ctx.addIssue({ code: "custom", message: `${t.name}: ${message}` });
  const used = [...t.body.matchAll(PARAM)].map((m) => m[1]!);
  const names = t.params.map((p) => p.name);
  if (new Set(names).size !== names.length) bad("a parameter is declared twice");
  if ([...used].sort().join() !== [...names].sort().join()) bad("the body must use each declared parameter exactly once");
  if (/[{}]/.test(t.body.replace(PARAM, ""))) bad("stray braces in the body");
  if (/^\s*\{\{|\}\}\s*$/.test(t.body)) bad("the body can't start or end with a parameter (V202)");
  if (new Set(t.buttons).size !== t.buttons.length) bad("two buttons share a label");
  for (const p of t.params) {
    if (p.example.trim() === "" || NOT_ONE_LINE.test(p.example) || chars(p.example) > p.max_chars) bad(`bad example for ${p.name}`);
  }
  if (longest(t) > MAX_REPLY_CHARS) bad(`up to ${longest(t)} characters when filled, over ${MAX_REPLY_CHARS}`);
});
export type WhatsAppTemplate = z.infer<typeof Template>;

const Pack = z.object({ checked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), source: z.string().min(1), templates: z.array(Template).min(1) }).strict();

/** Characters of the message with every value at its longest, footer included. */
function longest(t: Pick<WhatsAppTemplate, "body" | "footer" | "params">): number {
  return chars(t.body.replace(PARAM, "")) + t.params.reduce((n, p) => n + p.max_chars, 0) + chars(t.footer);
}

/** The pack's templates by name. Throws on anything Meta or our own rules would refuse. */
export function validateTemplates(raw: unknown): ReadonlyMap<string, WhatsAppTemplate> {
  const pack = Pack.parse(raw);
  const map = new Map(pack.templates.map((t) => [t.name, t]));
  if (map.size !== pack.templates.length) throw new Error("templates: a name is used twice");
  return map;
}

/** The message to send. Throws, naming the parameter but never its value, when one is missing, extra or too long. */
export function templateMessage(t: WhatsAppTemplate, values: Readonly<Record<string, string>>): TemplateMessage {
  const extra = Object.keys(values).find((k) => !t.params.some((p) => p.name === k));
  if (extra !== undefined) throw new Error(`template ${t.name}: unknown parameter ${extra}`);
  return {
    name: t.name,
    language: t.language,
    params: t.params.map((p) => {
      const text = values[p.name];
      if (text === undefined || text.trim() === "" || chars(text) > p.max_chars) throw new Error(`template ${t.name}: bad value for ${p.name}`);
      return { name: p.name, text };
    }),
  };
}

/** The text a person reads, footer included. */
export function renderTemplate(t: WhatsAppTemplate, m: TemplateMessage): string {
  const values = new Map(m.params.map((p) => [p.name, p.text]));
  return `${t.body.replace(PARAM, (_, name: string) => values.get(name) ?? "")}\n${t.footer}`;
}

// ---------------------------------------------------------------- what Meta holds (V210)

/** The body of `POST /<WABA-ID>/message_templates`. */
export function createRequest(t: WhatsAppTemplate) {
  return {
    name: t.name,
    language: t.language,
    category: t.category,
    parameter_format: "named",
    message_send_ttl_seconds: t.message_send_ttl_seconds,
    components: [
      { type: "body", text: t.body, example: { body_text_named_params: t.params.map((p) => ({ param_name: p.name, example: p.example })) } },
      { type: "footer", text: t.footer },
      { type: "buttons", buttons: t.buttons.map((text) => ({ type: "quick_reply", text })) },
    ],
  };
}

/** One template as Meta lists it. Unknown fields are ignored. */
export const RemoteTemplate = z.object({
  name: z.string(),
  language: z.string(),
  status: z.string(),
  category: z.string(),
  parameter_format: z.string().optional(),
  message_send_ttl_seconds: z.coerce.number().optional(),
  rejected_reason: z.string().optional(),
  components: z.array(z.object({
    type: z.string(),
    text: z.string().optional(),
    buttons: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
  })).default([]),
});
export type RemoteTemplate = z.infer<typeof RemoteTemplate>;

/** The parts of Meta's copy that differ from ours. Empty means the owner gets exactly our words, at our price class. */
export function templateDiff(t: WhatsAppTemplate, r: RemoteTemplate): string[] {
  const part = (type: string) => r.components.find((c) => c.type.toLowerCase() === type);
  const out: string[] = [];
  if (r.language !== t.language) out.push("language");
  if (r.category.toLowerCase() !== t.category) out.push("category");
  if (r.parameter_format?.toLowerCase() !== "named") out.push("parameter_format");
  if (r.message_send_ttl_seconds !== t.message_send_ttl_seconds) out.push("message_send_ttl_seconds");
  if (part("body")?.text !== t.body) out.push("body");
  if (part("footer")?.text !== t.footer) out.push("footer");
  const buttons = (part("buttons")?.buttons ?? []).map((b) => `${b.type.toLowerCase()} ${b.text}`);
  if (buttons.join("\n") !== t.buttons.map((b) => `quick_reply ${b}`).join("\n")) out.push("buttons");
  if (r.components.some((c) => !["body", "footer", "buttons"].includes(c.type.toLowerCase()))) out.push("extra component");
  return out;
}
