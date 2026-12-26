import { randomUUID } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import { BACKEND } from "../../../playwright.config.ts";
import type { Person } from "./backend.ts";
import { SIGNED_IN_PAGES } from "./pages.ts";

export const PASSWORD = "Kitabo-2026!";
export const SHOP: Person["shops"][number] = { business_id: "0b8f7f3e-6a55-4c3e-9b54-3f6f0a1f8f10", name: "Sample Shop", role: "owner" };

type Change = Omit<Partial<Person>, "connect"> & { connect?: Partial<NonNullable<Person["connect"]>> };
type Seen = Person & { sessions: number };

async function ask(method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`${BACKEND}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return response.json();
}

export const newEmail = () => `nakato-${randomUUID().slice(0, 8)}@example.test`;

/** Someone at the stand-in for Auth and the API (backend.ts), who may not have an account yet. */
export function at(email: string) {
  const query = `?email=${encodeURIComponent(email)}`;
  const now = async () => (await ask("GET", `/test/person${query}`)) as Seen;
  return {
    email,
    now,
    change: (over: Change) => ask("PATCH", `/test/person${query}`, over),
    endSessions: () => ask("DELETE", `/test/sessions${query}`),
    /** The link in the newest email, as Supabase writes it. */
    async link() {
      const mail = (await now()).mail.at(-1);
      if (!mail) throw new Error("no email was sent");
      return `${BACKEND}/auth/v1/verify?token=${mail.token}&type=${mail.type}&redirect_to=${encodeURIComponent(mail.redirectTo)}`;
    },
  };
}

/** A person of this test's own, with an account. */
export async function newPerson(over: Partial<Person> = {}) {
  const email = newEmail();
  await ask("POST", "/test/person", { ...over, email });
  return at(email);
}

type Tokens = { access_token: string; refresh_token: string; expires_at: number };

/** Signs them in without the form, for tests of the pages behind it. */
export async function signedIn(context: BrowserContext, baseURL: string, email: string): Promise<Tokens> {
  const { access_token, refresh_token, expires_at } = (await ask("POST", "/auth/v1/token?grant_type=password", { email, password: PASSWORD })) as Tokens;
  const value = `base64-${Buffer.from(JSON.stringify({ access_token, refresh_token, expires_at })).toString("base64url")}`;
  await context.addCookies([{ name: "kitabo-session", value, url: baseURL, httpOnly: true, secure: true, sameSite: "Lax" }]);
  return { access_token, refresh_token, expires_at };
}

/** Signs a new owner in, when the page needs it. On Set up, one who has no shop yet. */
export async function signInFor(path: string, context: BrowserContext, baseURL: string | undefined) {
  if (SIGNED_IN_PAGES.includes(path)) await signedIn(context, baseURL!, (await newPerson({ shops: path === "/setup" ? [] : [SHOP] })).email);
}

export const sessionCookie = async (page: Page) => (await page.context().cookies()).find((c) => c.name === "kitabo-session");

export async function fillSignIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
