// A stand-in for Supabase Auth and apps/api, so `pnpm test:web` needs no Docker (F04 step 4). It
// answers the few calls F04 makes, in the shapes measured on the real ones (V120, V252), and its API
// answers go through the real contracts. The real chain is tested in step 11.
// Tests run in parallel: each makes its own person, and changes only them, through /test/*.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { AccountSetupRequest, AccountSetupResponse, ConnectStartRequest, ConnectStartResponse, ConnectStatusResponse, type ErrorCode, ErrorResponse, MeResponse } from "@kitabo/contracts";

type Mail = { type: "signup" | "recovery"; token: string; challenge: string; redirectTo: string };
export type Person = {
  id: string;
  email: string;
  password: string;
  confirmed: boolean;
  shops: MeResponse["shops"];
  phone: string | null;
  /** What Auth does to this person's calls: `busy` is 429, `down` is 503. */
  auth: "ok" | "busy" | "down" | "no-mail";
  api: "ok" | "down" | "slow";
  /** How old their sign-in counts as, for the 15-minute rule. */
  signedInAgoS: number;
  /** Seconds an access token lasts. */
  tokenS: number;
  connect: { id: string; status: ConnectStatusResponse["status"]; left: number } | null;
  /** Codes they may still ask for. */
  codesLeft: number;
  mail: Mail[];
  /** Calls made for them, as "POST /signup". */
  calls: string[];
};
type Session = { email: string; refresh: string; access: string; amr: string; at: number };

const people = new Map<string, Person>();
const sessions = new Map<string, Session>(); // by session id
const codes = new Map<string, { email: string; challenge: string; amr: string }>();
const TTL_S = 600;

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const nowS = () => Math.floor(Date.now() / 1000);
const userOf = (p: Person) => ({ id: p.id, aud: "authenticated", role: "authenticated", email: p.email, identities: [{ provider: "email" }], app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });

function person(email: string, over: Partial<Person> = {}): Person {
  const p: Person = {
    id: randomUUID(), email, password: "Kitabo-2026!", confirmed: true, shops: [], phone: null, auth: "ok", api: "ok",
    signedInAgoS: 0, tokenS: 3600, connect: null, codesLeft: 5, mail: [], calls: [], ...over,
  };
  people.set(email, p);
  return p;
}

function newSession(p: Person, amr: string, sid: string = randomUUID(), at = nowS()) {
  const exp = nowS() + p.tokenS;
  const access = `${b64({ alg: "ES256" })}.${b64({ sub: p.id, session_id: sid, exp, email: p.email, jti: randomUUID(), amr: [{ method: amr, timestamp: at - p.signedInAgoS }] })}.${randomBytes(12).toString("base64url")}`;
  const refresh = randomBytes(9).toString("base64url");
  sessions.set(sid, { email: p.email, refresh, access, amr, at });
  return { access_token: access, refresh_token: refresh, token_type: "bearer", expires_in: p.tokenS, expires_at: exp, user: userOf(p) };
}

/** Only a token this server gave out, unchanged and not run out, counts. */
function bearer(req: IncomingMessage) {
  const token = req.headers.authorization?.replace("Bearer ", "");
  for (const [sid, s] of sessions) {
    if (s.access !== token) continue;
    const { exp } = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as { exp: number };
    return exp > nowS() ? { sid, session: s, person: people.get(s.email)! } : null;
  }
  return null;
}

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };
const json = (status: number, body: unknown): Reply => ({ status, body });
const refuse = (status: number, code: string): Reply => json(status, { code, message: code });
const apiError = (status: number, code: ErrorCode): Reply => json(status, ErrorResponse.parse({ code, message: code, request_id: randomUUID() }));
const goTo = (address: string, query: Record<string, string>): Reply => {
  const url = new URL(address);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return { status: 303, headers: { Location: url.href } };
};
const trouble = (p?: Person) => (p?.auth === "busy" ? refuse(429, "over_request_rate_limit") : p?.auth === "down" ? refuse(503, "unexpected_failure") : null);

/** The real rule, as local and hosted Auth answer it. */
function badPassword(password = ""): Reply | null {
  if (Buffer.byteLength(password) > 72) return refuse(400, "validation_failed");
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[!@#$%^&*()_+\-=[\]{};'\\:"|<>?,./`~]/];
  return password.length >= 8 && kinds.every((k) => k.test(password)) ? null : refuse(422, "weak_password");
}

type Body = Record<string, string | undefined>;

function authCall(route: string, url: URL, body: Body, req: IncomingMessage): Reply {
  const p = people.get(body.email ?? "");
  const redirectTo = url.searchParams.get("redirect_to") ?? "";
  const post = (type: Mail["type"], to: Person) => to.mail.push({ type, token: randomUUID(), challenge: body.code_challenge ?? "", redirectTo });
  p?.calls.push(route);

  switch (route) {
    case "POST /token": {
      const grant = url.searchParams.get("grant_type");
      if (grant === "password") {
        if (trouble(p)) return trouble(p)!;
        if (!p || p.password !== body.password) return refuse(400, "invalid_credentials");
        return p.confirmed ? json(200, newSession(p, "password")) : refuse(400, "email_not_confirmed");
      }
      if (grant === "refresh_token") {
        const found = [...sessions].find(([, s]) => s.refresh === body.refresh_token);
        if (!found) return refuse(400, "refresh_token_not_found");
        const [sid, s] = found;
        const owner = people.get(s.email)!;
        owner.calls.push("refresh");
        return trouble(owner) ?? json(200, newSession({ ...owner, tokenS: 3600 }, s.amr, sid, s.at));
      }
      const code = codes.get(body.auth_code ?? "");
      if (!code) return refuse(404, "flow_state_not_found");
      if (createHash("sha256").update(body.code_verifier ?? "").digest("base64url") !== code.challenge) return refuse(400, "bad_code_verifier");
      codes.delete(body.auth_code!);
      return json(200, newSession(people.get(code.email)!, code.amr));
    }
    case "POST /signup": {
      if (p?.auth === "no-mail") return refuse(429, "over_email_send_rate_limit");
      if (trouble(p)) return trouble(p)!;
      if (badPassword(body.password)) return badPassword(body.password)!;
      // As hosted Auth answers for a known address (Q52): 200, and no mail.
      if (p?.confirmed) return json(200, { ...userOf(p), id: randomUUID(), identities: [] });
      const made = p ?? person(body.email!, { confirmed: false, password: body.password });
      if (!p) made.calls.push(route);
      post("signup", made);
      return json(200, userOf(made));
    }
    case "POST /resend":
    case "POST /recover":
      if (p?.auth === "no-mail") return refuse(429, "over_email_send_rate_limit");
      if (trouble(p)) return trouble(p)!;
      if (p && (route === "POST /recover" || !p.confirmed)) post(route === "POST /recover" ? "recovery" : "signup", p);
      return json(200, {});
    case "GET /verify": {
      const owner = [...people.values()].find((x) => x.mail.some((m) => m.token === url.searchParams.get("token")));
      if (!owner) return goTo(redirectTo, { error: "access_denied", error_code: "otp_expired" });
      const mail = owner.mail.find((m) => m.token === url.searchParams.get("token"))!;
      owner.mail = owner.mail.filter((m) => m !== mail);
      owner.confirmed = true;
      const code = randomUUID();
      codes.set(code, { email: owner.email, challenge: mail.challenge, amr: mail.type === "signup" ? "email/signup" : "recovery" });
      return goTo(redirectTo, { code });
    }
    case "GET /authorize": {
      // Google's own page, answered at once: the person is named in a cookie the test sets.
      const email = /google-as=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
      if (!email) return goTo(redirectTo, { error: "access_denied", error_description: "the person said no" });
      if (!people.has(email)) person(email, { password: "" });
      const code = randomUUID();
      codes.set(code, { email, challenge: url.searchParams.get("code_challenge") ?? "", amr: "oauth" });
      return goTo(redirectTo, { code });
    }
  }

  const who = bearer(req);
  if (!who) return refuse(403, "bad_jwt");
  who.person.calls.push(route);
  if (trouble(who.person)) return trouble(who.person)!;
  switch (route) {
    case "GET /user":
      return json(200, userOf(who.person));
    case "PUT /user":
      if (body.password === who.person.password) return refuse(422, "same_password");
      if (badPassword(body.password)) return badPassword(body.password)!;
      who.person.password = body.password!;
      for (const [sid, s] of sessions) if (s.email === who.person.email && sid !== who.sid) sessions.delete(sid);
      return json(200, userOf(who.person));
    case "POST /logout":
      sessions.delete(who.sid);
      return { status: 204 };
  }
  return refuse(404, "not_found");
}

async function apiCall(route: string, body: unknown, req: IncomingMessage): Promise<Reply> {
  const who = bearer(req);
  if (!who) return apiError(401, "unauthorized");
  const { person: p, session } = who;
  p.calls.push(route);
  if (p.api === "slow") await new Promise((done) => setTimeout(done, 1500));
  if (p.api === "down") return apiError(500, "internal");

  if (route === "GET /v1/me") return json(200, MeResponse.parse({ shops: p.shops, whatsapp: { phone_masked: p.phone } }));
  if (route === "POST /v1/account/setup") {
    const setup = AccountSetupRequest.safeParse(body);
    if (!setup.success) return apiError(400, "invalid_request");
    if (p.shops.length > 0) return apiError(409, "already_set_up");
    const business_id = randomUUID();
    p.shops.push({ business_id, name: setup.data.shop_name, role: "owner" });
    return json(201, AccountSetupResponse.parse({ business_id }));
  }
  if (route === "POST /v1/whatsapp/connect") {
    if (nowS() - session.at + p.signedInAgoS > 900) return apiError(401, "reauth_required");
    if (p.codesLeft-- <= 0) return apiError(429, "rate_limited");
    const start = ConnectStartRequest.safeParse(body);
    if (!start.success) return apiError(400, "invalid_request");
    if (!p.shops.some((s) => s.business_id === start.data.business_id)) return apiError(404, "not_found");
    if (p.phone) return apiError(409, "already_connected");
    const code = [...randomBytes(8)].map((b) => "0123456789ABCDEFGHJKMNPQRSTVWXYZ"[b % 32]).join("").replace(/^.{4}/, "$&-");
    p.connect = { id: randomUUID(), status: "waiting", left: p.connect?.left ?? TTL_S };
    return json(201, ConnectStartResponse.parse({
      connect_id: p.connect.id,
      code,
      wa_me_url: `https://wa.me/256700000000?text=${encodeURIComponent(`Connect ${code}`)}`,
      expires_at: new Date(Date.now() + p.connect.left * 1000).toISOString(),
    }));
  }
  const asked = /^GET \/v1\/whatsapp\/connect\/(.+)$/.exec(route)?.[1];
  if (asked) return json(200, ConnectStatusResponse.parse({ status: p.connect?.id === asked ? p.connect.status : "expired" }));
  return apiError(404, "not_found");
}

/** What the tests use: make a person, change them, look at them. */
function testCall(route: string, url: URL, body: unknown): Reply {
  const email = url.searchParams.get("email") ?? "";
  if (route === "POST /test/person") return json(201, person((body as Person).email, body as Partial<Person>));
  const p = people.get(email);
  if (!p) return json(404, null);
  if (route === "PATCH /test/person") {
    const { connect, ...rest } = body as Partial<Person>;
    Object.assign(p, rest);
    if (connect) p.connect = { ...(p.connect ?? { id: "", status: "waiting", left: TTL_S }), ...connect };
  }
  if (route === "DELETE /test/sessions") for (const [sid, s] of sessions) if (s.email === email) sessions.delete(sid);
  return json(200, { ...p, sessions: [...sessions.values()].filter((s) => s.email === email).length });
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  let text = "";
  for await (const chunk of req) text += String(chunk);
  return text ? JSON.parse(text) : {};
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");
  // The browser sends the password here from another origin, as it does to Supabase.
  // Like Supabase, it names its API version and lets the browser read that: without it auth-js finds no error code.
  const cors = {
    "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*",
    "Access-Control-Expose-Headers": "X-Supabase-Api-Version", "X-Supabase-Api-Version": "2024-01-01",
  };
  let reply: Reply;
  if (req.method === "OPTIONS") reply = { status: 204 };
  else {
    const body = await readBody(req);
    if (url.pathname.startsWith("/auth/v1/")) reply = authCall(`${req.method} ${url.pathname.slice("/auth/v1".length)}`, url, body as Body, req);
    else if (url.pathname.startsWith("/v1/")) reply = await apiCall(`${req.method} ${url.pathname}`, body, req);
    else if (url.pathname.startsWith("/test/")) reply = testCall(`${req.method} ${url.pathname}`, url, body);
    else reply = json(200, "stand-in"); // /health and the legal pages
  }
  res.writeHead(reply.status, { ...cors, ...(reply.body === undefined ? {} : { "Content-Type": "application/json" }), ...reply.headers });
  res.end(reply.body === undefined ? undefined : JSON.stringify(reply.body));
}

const port = Number(process.argv[2]);
createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    console.error("stand-in:", error);
    res.writeHead(500).end();
  });
}).listen(port);
