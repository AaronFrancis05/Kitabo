// `wa:template submit|check` (B24 step 8): sends the country pack's templates to Meta for review, and
// compares what Meta holds with ours (V202, V203, V210). Run by hand, never by the API. Errors carry Graph's
// codes only: its messages can repeat a bad token (SEC-14).
import { z } from "zod";
import { createRequest, RemoteTemplate, templateDiff, type WhatsAppTemplate } from "./templates.ts";

const TIMEOUT_MS = 20_000;
const PAGE_SIZE = 100;
const PAGES_MAX = 20;

export class TemplateAdminError extends Error {
  override name = "TemplateAdminError";
}

export interface TemplateAdminDeps {
  accessToken: string;
  businessAccountId: string;
  graphVersion: string;
  fetch?: typeof globalThis.fetch;
}

const GraphError = z.object({ error: z.object({ code: z.number().optional(), error_subcode: z.number().optional() }) });
const Created = z.object({ id: z.string(), status: z.string(), category: z.string() });
const Page = z.object({
  data: z.array(RemoteTemplate),
  paging: z.object({ cursors: z.object({ after: z.string() }).partial().optional(), next: z.string().optional() }).optional(),
});

async function graph<T>(deps: TemplateAdminDeps, shape: z.ZodType<T>, init: RequestInit, query = ""): Promise<T> {
  let res: Response;
  let body: unknown;
  try {
    res = await (deps.fetch ?? globalThis.fetch)(`https://graph.facebook.com/${deps.graphVersion}/${deps.businessAccountId}/message_templates${query}`, {
      ...init,
      headers: { authorization: `Bearer ${deps.accessToken}`, "content-type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await res.json().catch(() => null);
  } catch {
    throw new TemplateAdminError("no answer from Meta");
  }
  if (!res.ok) {
    const e = GraphError.safeParse(body).data?.error;
    const taken = e?.error_subcode === 2388024 ? " (this name already exists: run check, or raise the version)" : "";
    throw new TemplateAdminError(`Meta refused: HTTP ${res.status}, code ${e?.code ?? "-"}, subcode ${e?.error_subcode ?? "-"}${taken}`);
  }
  const parsed = shape.safeParse(body);
  if (!parsed.success) throw new TemplateAdminError("Meta's answer has an unexpected shape");
  return parsed.data;
}

/** Sends one template for review. One line for the terminal. */
export async function submitTemplate(deps: TemplateAdminDeps, t: WhatsAppTemplate): Promise<string> {
  const r = await graph(deps, Created, { method: "POST", body: JSON.stringify(createRequest(t)) });
  const category = r.category.toLowerCase() === t.category ? "" : `, NOT ${t.category}`;
  return `${t.name} ${t.language}: sent for review, status ${r.status}, category ${r.category}${category}`;
}

/** Every template Meta holds. The list has no name filter, so it is paged and filtered here (V210). */
async function remoteTemplates(deps: TemplateAdminDeps): Promise<RemoteTemplate[]> {
  const out: RemoteTemplate[] = [];
  let after: string | undefined;
  for (let page = 0; page < PAGES_MAX; page++) {
    const query = new URLSearchParams({
      fields: "name,language,status,category,parameter_format,message_send_ttl_seconds,rejected_reason,components",
      limit: String(PAGE_SIZE),
      ...(after === undefined ? {} : { after }),
    });
    const r = await graph(deps, Page, { method: "GET" }, `?${query}`);
    out.push(...r.data);
    // `next` is only a flag here: the URL itself is never followed or shown, as Graph puts the token in it.
    const cursor = r.paging?.next === undefined ? undefined : r.paging.cursors?.after;
    if (cursor === undefined) return out;
    after = cursor;
  }
  throw new TemplateAdminError(`more than ${PAGES_MAX * PAGE_SIZE} templates`);
}

/** Compares each of ours with Meta's copy. `ready` only when all are APPROVED and identical. */
export async function checkTemplates(deps: TemplateAdminDeps, templates: Iterable<WhatsAppTemplate>): Promise<{ ready: boolean; lines: string[] }> {
  const remote = await remoteTemplates(deps);
  const lines: string[] = [];
  let ready = true;
  for (const t of templates) {
    const r = remote.find((x) => x.name === t.name && x.language === t.language);
    if (r === undefined) {
      ready = false;
      lines.push(`${t.name} ${t.language}: not on Meta, run submit`);
      continue;
    }
    const diff = templateDiff(t, r);
    if (r.status.toUpperCase() !== "APPROVED" || diff.length > 0) ready = false;
    const reason = r.rejected_reason === undefined || r.rejected_reason.toUpperCase() === "NONE" ? "" : `, reason ${r.rejected_reason}`;
    lines.push(`${t.name} ${t.language}: status ${r.status}, category ${r.category}${reason}, ${diff.length === 0 ? "same as ours" : `differs in: ${diff.join(", ")}`}`);
  }
  return { ready, lines };
}
