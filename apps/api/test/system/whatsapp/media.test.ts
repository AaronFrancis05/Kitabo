// B20 D9, SEC-08, SEC-32, V84, V93: media metadata → allowlisted download → sha256 check.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EnvError } from "../../../src/env.ts";
import { loadMediaEnv } from "../../../src/system/env.ts";
import { LIMITS } from "../../../src/system/files/sniff.ts";
import { isAllowedMediaUrl, MediaError, MediaFetcher, type MediaRefusal } from "../../../src/system/whatsapp/media.ts";

const HOST = "media.fixture.test"; // a fixture: the real host is read live in step 13 (Q42)
const TOKEN = "t".repeat(40);
const ID = "1234567890123456";
const PDF = new TextEncoder().encode("%PDF-1.4\n% fixture statement\n%%EOF\n");
const hex = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

type Call = { url: string; init: RequestInit };
type Step = (call: Call) => Response | Promise<Response>;

/** A fetch that answers each call with the next step, recording every call. */
function script(...steps: Step[]) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    const step = steps[calls.length - 1];
    if (!step) throw new Error(`unexpected call ${calls.length}: ${url}`);
    return step(call);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const metaOk = (over: Record<string, unknown> = {}): Step => () =>
  Response.json({
    messaging_product: "whatsapp",
    id: ID,
    url: `https://${HOST}/v/t62/abc?ccb=1&oh=x`,
    mime_type: "application/pdf",
    sha256: hex(PDF),
    file_size: PDF.length,
    ...over,
  });
const bytesOk = (b: Uint8Array = PDF, headers: Record<string, string> = {}): Step => () =>
  new Response(b, { status: 200, headers: { "content-type": "application/octet-stream", ...headers } });

const fetcher = (f: typeof fetch, hosts: readonly string[] = [HOST]) =>
  new MediaFetcher({ accessToken: TOKEN, graphVersion: "v27.0", allowedHosts: hosts, fetch: f });

async function refusal(p: Promise<unknown>): Promise<MediaRefusal> {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(MediaError);
  return (err as MediaError).reason;
}

describe("MediaFetcher", () => {
  it("reads the metadata, downloads from the listed host with the token, and returns bytes + sha256", async () => {
    const { fetch, calls } = script(metaOk(), bytesOk());
    const got = await fetcher(fetch).fetch(ID);
    expect(got.bytes).toEqual(PDF);
    expect(got.sha256).toBe(hex(PDF));
    expect(got.declaredMime).toBe("application/pdf");
    expect(calls.map((c) => c.url)).toEqual([`https://graph.facebook.com/v27.0/${ID}`, `https://${HOST}/v/t62/abc?ccb=1&oh=x`]);
    for (const c of calls) {
      expect(c.init.method).toBe("GET");
      expect(c.init.redirect).toBe("error");
      expect((c.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    }
  });

  it("accepts Meta's sha256 as upper-case hex or base64 (V84 names no format)", async () => {
    const upper = script(metaOk({ sha256: hex(PDF).toUpperCase() }), bytesOk());
    await expect(fetcher(upper.fetch).fetch(ID)).resolves.toMatchObject({ sha256: hex(PDF) });
    const b64 = script(metaOk({ sha256: createHash("sha256").update(PDF).digest("base64") }), bytesOk());
    await expect(fetcher(b64.fetch).fetch(ID)).resolves.toMatchObject({ sha256: hex(PDF) });
  });

  it("accepts file_size sent as a string", async () => {
    const { fetch } = script(metaOk({ file_size: String(PDF.length) }), bytesOk());
    await expect(fetcher(fetch).fetch(ID)).resolves.toMatchObject({ sha256: hex(PDF) });
  });

  describe("SEC-08: the token goes only to a listed https host", () => {
    const refused = [
      ["an unknown host", `https://evil.example.com/x`],
      ["a look-alike suffix", `https://${HOST}.evil.example.com/x`],
      ["a look-alike prefix", `https://evil-${HOST}/x`],
      ["plain http", `http://${HOST}/x`],
      ["a non-default port", `https://${HOST}:8443/x`],
      ["user info in the URL", `https://user:pw@${HOST}/x`],
      ["an internal address", `https://169.254.169.254/latest/meta-data`],
      ["a file URL", `file:///etc/passwd`],
    ] as const;
    for (const [what, url] of refused) {
      it(`refuses ${what} and never calls it`, async () => {
        const { fetch, calls } = script(metaOk({ url }));
        expect(await refusal(fetcher(fetch).fetch(ID))).toBe("host_not_allowed");
        expect(calls).toHaveLength(1); // the Graph call only
      });
    }
    it("matches the host case-insensitively", () => {
      expect(isAllowedMediaUrl(new URL(`https://MEDIA.Fixture.TEST/x`), [HOST])).toBe(true);
    });
    it("refuses an empty allowlist at construction", () => {
      expect(() => fetcher(script().fetch, [])).toThrow("no allowed hosts");
    });
  });

  it("refuses a redirect that fetch rejects under redirect: error", async () => {
    const redirect: Step = () => {
      throw new TypeError("fetch failed", { cause: new Error("unexpected redirect") });
    };
    const { fetch } = script(metaOk(), redirect);
    expect(await refusal(fetcher(fetch).fetch(ID))).toBe("redirect");
  });

  it("refuses a 3xx that a runtime hands back anyway", async () => {
    const { fetch } = script(metaOk(), () => new Response(null, { status: 302, headers: { location: "https://evil.example.com/" } }));
    expect(await refusal(fetcher(fetch).fetch(ID))).toBe("redirect");
  });

  it("maps other network failures to download_error", async () => {
    const { fetch } = script(metaOk(), () => {
      throw new TypeError("fetch failed", { cause: new Error("ECONNRESET") });
    });
    expect(await refusal(fetcher(fetch).fetch(ID))).toBe("download_error");
  });

  describe("size", () => {
    it("refuses a body longer than Meta's file_size", async () => {
      const longer = new Uint8Array([...PDF, 0x20, 0x20]);
      const { fetch } = script(metaOk(), bytesOk(longer));
      expect(await refusal(fetcher(fetch).fetch(ID))).toBe("size_mismatch");
    });
    it("refuses a Content-Length over file_size before reading", async () => {
      const { fetch } = script(metaOk(), bytesOk(PDF, { "content-length": String(PDF.length + 1) }));
      expect(await refusal(fetcher(fetch).fetch(ID))).toBe("size_mismatch");
    });
    it("refuses a body shorter than file_size", async () => {
      const { fetch } = script(metaOk(), bytesOk(PDF.subarray(0, PDF.length - 3)));
      expect(await refusal(fetcher(fetch).fetch(ID))).toBe("size_mismatch");
    });
    it("refuses a file_size over our cap without downloading (SEC-32: PDF 10 MB, image 5 MB)", async () => {
      const pdf = script(metaOk({ file_size: LIMITS.pdfBytes + 1 }));
      expect(await refusal(fetcher(pdf.fetch).fetch(ID))).toBe("too_large");
      expect(pdf.calls).toHaveLength(1);
      const img = script(metaOk({ mime_type: "image/jpeg", file_size: LIMITS.imageBytes + 1 }));
      expect(await refusal(fetcher(img.fetch).fetch(ID))).toBe("too_large");
      expect(img.calls).toHaveLength(1);
    });
  });

  it("refuses bytes whose sha256 differs from Meta's", async () => {
    const { fetch } = script(metaOk({ sha256: "0".repeat(64) }), bytesOk());
    expect(await refusal(fetcher(fetch).fetch(ID))).toBe("sha_mismatch");
  });

  it("refuses a type we don't take, without downloading", async () => {
    const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const { fetch, calls } = script(metaOk({ mime_type: mime }));
    expect(await refusal(fetcher(fetch).fetch(ID))).toBe("unsupported_type");
    expect(calls).toHaveLength(1);
  });

  describe("expired URL (V93: 404, URLs live 5 minutes)", () => {
    it("fetches the metadata once more for a fresh URL", async () => {
      const { fetch, calls } = script(metaOk(), () => new Response(null, { status: 404 }), metaOk(), bytesOk());
      await expect(fetcher(fetch).fetch(ID)).resolves.toMatchObject({ sha256: hex(PDF) });
      expect(calls).toHaveLength(4);
    });
    it("gives up as expired after the second 404", async () => {
      const notFound: Step = () => new Response(null, { status: 404 });
      const { fetch, calls } = script(metaOk(), notFound, metaOk(), notFound);
      expect(await refusal(fetcher(fetch).fetch(ID))).toBe("expired");
      expect(calls).toHaveLength(4);
    });
  });

  it("maps a 401 on the download to unauthorized", async () => {
    const { fetch } = script(metaOk(), () => new Response(null, { status: 401 }));
    expect(await refusal(fetcher(fetch).fetch(ID))).toBe("unauthorized");
  });

  describe("metadata", () => {
    it("refuses a media id that could change the Graph path, without a call", async () => {
      const { fetch, calls } = script();
      for (const id of ["", "../me", "123/messages", "1?x=1", "a".repeat(129)]) {
        expect(await refusal(fetcher(fetch).fetch(id))).toBe("bad_media_id");
      }
      expect(calls).toHaveLength(0);
    });
    it("maps a Graph error to graph_error with its status", async () => {
      const { fetch } = script(() => Response.json({ error: { code: 100 } }, { status: 400 }));
      const err = await fetcher(fetch).fetch(ID).catch((e: unknown) => e);
      expect(err).toMatchObject({ reason: "graph_error", status: 400 });
    });
    const bad: [string, Step][] = [
      ["a different id", metaOk({ id: "999" })],
      ["no url", metaOk({ url: undefined })],
      ["an unparseable url", metaOk({ url: "not a url" })],
      ["a zero file_size", metaOk({ file_size: 0 })],
      ["a fractional file_size", metaOk({ file_size: 1.5 })],
      ["a malformed sha256", metaOk({ sha256: "abc" })],
      ["a JSON null body", () => Response.json(null)],
      ["a JSON array body", () => Response.json([])],
      ["a non-JSON body", () => new Response("<html>", { status: 200 })],
    ];
    for (const [what, step] of bad) {
      it(`refuses ${what} as bad_metadata`, async () => {
        const { fetch, calls } = script(step);
        expect(await refusal(fetcher(fetch).fetch(ID))).toBe("bad_metadata");
        expect(calls).toHaveLength(1);
      });
    }
  });

  it("puts no URL, token or bytes in its error message", async () => {
    const { fetch } = script(metaOk({ url: "https://evil.example.com/secret-path" }));
    const err = (await fetcher(fetch).fetch(ID).catch((e: unknown) => e)) as Error;
    expect(err.message).toBe("media: host_not_allowed");
  });
});

describe("loadMediaEnv (Q42: required, no default)", () => {
  const keys = (src: Record<string, string | undefined>) => {
    try {
      loadMediaEnv(src);
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      return [...(err as EnvError).keys];
    }
    throw new Error("expected EnvError");
  };
  it("parses a comma-separated host list", () => {
    expect(loadMediaEnv({ WA_MEDIA_HOSTS: ` ${HOST} , cdn.fixture.test ` }).WA_MEDIA_HOSTS).toEqual([HOST, "cdn.fixture.test"]);
  });
  it("is required: unset or blank fails", () => {
    expect(keys({})).toEqual(["WA_MEDIA_HOSTS"]);
    expect(keys({ WA_MEDIA_HOSTS: " , " })).toEqual(["WA_MEDIA_HOSTS"]);
  });
  for (const v of ["*.fixture.test", "https://media.fixture.test", "Media.Fixture.Test", "media.fixture.test:443", "localhost", "10.0.0.1", `${HOST},${HOST}`]) {
    it(`refuses ${JSON.stringify(v)}`, () => {
      expect(keys({ WA_MEDIA_HOSTS: v })).toEqual(["WA_MEDIA_HOSTS"]);
    });
  }
  it("refuses more than 10 hosts", () => {
    const many = Array.from({ length: 11 }, (_, i) => `h${i}.fixture.test`).join(",");
    expect(keys({ WA_MEDIA_HOSTS: many })).toEqual(["WA_MEDIA_HOSTS"]);
  });
});
