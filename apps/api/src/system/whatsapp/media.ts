// Fetches one WhatsApp media file by its media id (B20 D9, SEC-08, SEC-32, V84, V93).
// 1. `GET /{media-id}` on the fixed Graph host gives `url`, `mime_type`, `sha256`, `file_size`.
// 2. The URL is downloaded only if it is https on a host listed in WA_MEDIA_HOSTS. The download
//    carries our access token (V93), so an unlisted host would receive it: the allowlist is what
//    stops a forged or changed URL from leaking the token or pulling from inside our network.
// 3. Redirects are refused; the size is capped from Meta's `file_size` before and while streaming;
//    Meta's `sha256` must equal ours. The bytes then go to checkUpload (sniff.ts) for the type.
// No bytes, URLs or tokens are logged here; errors carry a reason and an HTTP status only.
import { createHash } from "node:crypto";
import { declaredClass, maxBytes } from "../files/sniff.ts";
import { GRAPH_BASE } from "./messenger.ts";

export type MediaRefusal =
  | "bad_media_id"
  | "graph_error" // GET /{media-id} failed or timed out
  | "bad_metadata" // the metadata didn't have the shape V84 documents
  | "unsupported_type" // Meta's mime_type is no class we accept (sniff.ts)
  | "host_not_allowed" // SEC-08: not https, or a host off WA_MEDIA_HOSTS
  | "redirect"
  | "unauthorized" // 401 on the download (V93: renew the token)
  | "expired" // 404 on the download twice (V93: the URL lives 5 minutes)
  | "download_error"
  | "too_large" // over our cap for the class (SEC-32)
  | "size_mismatch" // the bytes disagree with Meta's file_size
  | "sha_mismatch";

export class MediaError extends Error {
  readonly reason: MediaRefusal;
  /** HTTP status when there was one, else 0. */
  readonly status: number;
  constructor(reason: MediaRefusal, status = 0) {
    super(`media: ${reason}${status === 0 ? "" : ` (${status})`}`);
    this.name = "MediaError";
    this.reason = reason;
    this.status = status;
  }
}

export interface DownloadedMedia {
  bytes: Uint8Array;
  /** Our sha256 of the bytes, lowercase hex: the `sources.sha256` value. */
  sha256: string;
  /** Meta's `mime_type`, for checkUpload's declared-vs-bytes check. Not trusted on its own. */
  declaredMime: string;
}

export interface MediaFetchOptions {
  accessToken: string;
  graphVersion: string;
  /** WA_MEDIA_HOSTS, from loadMediaEnv: exact lowercase host names, no wildcards. */
  allowedHosts: readonly string[];
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Media ids are opaque to us; this keeps one from changing the Graph path. */
const MEDIA_ID = /^[A-Za-z0-9_-]{1,128}$/;

interface Metadata {
  url: URL;
  mime: string;
  size: number;
  sha256: Buffer;
}

/** Meta's sha256 as bytes. V84 doesn't say hex or base64, so both are read (recorded in step 13). */
function shaBytes(s: unknown): Buffer | null {
  if (typeof s !== "string") return null;
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, "hex");
  if (/^[A-Za-z0-9+/]{43}=$/.test(s)) return Buffer.from(s, "base64");
  return null;
}

/** True when this URL may receive our token (SEC-08). Exported for the break test (step 12a). */
export function isAllowedMediaUrl(url: URL, allowedHosts: readonly string[]): boolean {
  return (
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.port === "" &&
    allowedHosts.includes(url.hostname.toLowerCase())
  );
}

export class MediaFetcher {
  readonly #o: Required<MediaFetchOptions>;
  constructor(o: MediaFetchOptions) {
    if (!/^v[0-9]{1,3}\.[0-9]$/.test(o.graphVersion)) throw new Error("media: bad graph version");
    if (o.allowedHosts.length === 0) throw new Error("media: no allowed hosts");
    this.#o = { fetch: globalThis.fetch.bind(globalThis), timeoutMs: 20_000, ...o };
  }

  /**
   * Downloads a media file. A 404 on the download means the 5-minute URL expired (V93): the
   * metadata is fetched again once for a fresh URL, then a second 404 is `expired`.
   */
  async fetch(mediaId: string): Promise<DownloadedMedia> {
    if (!MEDIA_ID.test(mediaId)) throw new MediaError("bad_media_id");
    for (let attempt = 0; ; attempt++) {
      const meta = await this.#metadata(mediaId);
      try {
        return await this.#download(meta);
      } catch (err) {
        if (err instanceof MediaError && err.reason === "expired" && attempt === 0) continue;
        throw err;
      }
    }
  }

  async #metadata(mediaId: string): Promise<Metadata> {
    let res: Response;
    try {
      res = await this.#o.fetch(`${GRAPH_BASE}/${this.#o.graphVersion}/${mediaId}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${this.#o.accessToken}` },
        signal: AbortSignal.timeout(this.#o.timeoutMs),
        redirect: "error",
      });
    } catch {
      throw new MediaError("graph_error");
    }
    if (!res.ok) throw new MediaError("graph_error", res.status);
    let json: Record<string, unknown>;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      throw new MediaError("bad_metadata", res.status);
    }
    if (json === null || typeof json !== "object" || Array.isArray(json)) throw new MediaError("bad_metadata");
    const size = typeof json.file_size === "string" ? Number(json.file_size) : json.file_size;
    const sha256 = shaBytes(json.sha256);
    if (
      json.id !== mediaId ||
      typeof json.url !== "string" || json.url.length > 4096 ||
      typeof json.mime_type !== "string" || json.mime_type.length > 255 ||
      typeof size !== "number" || !Number.isSafeInteger(size) || size < 1 ||
      sha256 === null
    ) {
      throw new MediaError("bad_metadata");
    }
    let url: URL;
    try {
      url = new URL(json.url);
    } catch {
      throw new MediaError("bad_metadata");
    }
    return { url, mime: json.mime_type, size, sha256 };
  }

  async #download(meta: Metadata): Promise<DownloadedMedia> {
    const cls = declaredClass(meta.mime);
    if (cls === null) throw new MediaError("unsupported_type");
    // Our cap first, so an oversized file is refused without a byte downloaded (SEC-32).
    if (meta.size > maxBytes(cls)) throw new MediaError("too_large");
    if (!isAllowedMediaUrl(meta.url, this.#o.allowedHosts)) throw new MediaError("host_not_allowed");

    let res: Response;
    try {
      res = await this.#o.fetch(meta.url.href, {
        method: "GET",
        headers: { Authorization: `Bearer ${this.#o.accessToken}` },
        signal: AbortSignal.timeout(this.#o.timeoutMs),
        redirect: "error",
      });
    } catch (err) {
      // undici rejects a redirect under `redirect: "error"` with a TypeError naming it.
      const text = `${String((err as Error)?.message)} ${String((err as { cause?: Error })?.cause?.message)}`;
      throw new MediaError(/redirect/i.test(text) ? "redirect" : "download_error");
    }
    // Belt and braces for a runtime that hands back a 3xx anyway.
    if (res.redirected || (res.status >= 300 && res.status < 400)) throw new MediaError("redirect", res.status);
    if (res.status === 401) throw new MediaError("unauthorized", 401);
    if (res.status === 404) throw new MediaError("expired", 404);
    if (!res.ok || res.body === null) throw new MediaError("download_error", res.status);

    const declaredLength = res.headers.get("content-length");
    if (declaredLength !== null && Number(declaredLength) > meta.size) throw new MediaError("size_mismatch");

    // Stream with a hard stop at Meta's file_size: a body that runs on is cut, not buffered.
    const hash = createHash("sha256");
    const bytes = new Uint8Array(meta.size);
    let got = 0;
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (got + value.length > meta.size) throw new MediaError("size_mismatch");
        bytes.set(value, got);
        hash.update(value);
        got += value.length;
      }
    } catch (err) {
      if (err instanceof MediaError) throw err;
      throw new MediaError("download_error");
    } finally {
      reader.cancel().catch(() => {});
    }
    if (got !== meta.size) throw new MediaError("size_mismatch");

    const ours = hash.digest();
    if (!ours.equals(meta.sha256)) throw new MediaError("sha_mismatch");
    return { bytes, sha256: ours.toString("hex"), declaredMime: meta.mime };
  }
}
