// The FileStore adapter (ADR-0002): private object storage for uploaded sources (SEC-30).
// Supabase Storage now; the VPS move swaps this adapter, not the handlers. Paths are always
// `<business_id>/<uuid>.<ext>`, built here and never taken from a user (same rule as the
// `sources.storage_path` CHECK, B04). Bytes are never logged.
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface FileStore {
  /** Stores new bytes. Never overwrites: an existing path is an error. */
  put(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(path: string): Promise<Uint8Array>;
  remove(path: string): Promise<void>;
}

export class FileStoreError extends Error {
  readonly op: "put" | "get" | "remove";
  constructor(message: string, op: "put" | "get" | "remove") {
    super(message);
    this.name = "FileStoreError";
    this.op = op;
  }
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PATH = new RegExp(`^(${UUID})/${UUID}\\.[a-z0-9]{1,5}$`);

/** A fresh, unguessable object path for one business. */
export function sourcePath(businessId: string, ext: string, id: string = randomUUID()): string {
  const path = `${businessId}/${id}.${ext}`;
  if (!PATH.test(path)) throw new FileStoreError("invalid source path", "put");
  return path;
}

function checkPath(path: string, op: FileStoreError["op"]): void {
  if (!PATH.test(path)) throw new FileStoreError("invalid source path", op);
}

/** Supabase Storage with the secret-key client (V95: it bypasses Storage RLS). */
export class SupabaseFileStore implements FileStore {
  readonly #db: SupabaseClient;
  readonly #bucket: string;
  constructor(db: SupabaseClient, bucket = "sources") {
    this.#db = db;
    this.#bucket = bucket;
  }

  async put(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
    checkPath(path, "put");
    const { error } = await this.#db.storage.from(this.#bucket).upload(path, bytes, { contentType, upsert: false });
    if (error) throw new FileStoreError(`upload failed: ${error.name}`, "put");
  }

  async get(path: string): Promise<Uint8Array> {
    checkPath(path, "get");
    const { data, error } = await this.#db.storage.from(this.#bucket).download(path);
    if (error || !data) throw new FileStoreError(`download failed: ${error?.name ?? "no data"}`, "get");
    return new Uint8Array(await data.arrayBuffer());
  }

  async remove(path: string): Promise<void> {
    checkPath(path, "remove");
    const { error } = await this.#db.storage.from(this.#bucket).remove([path]);
    if (error) throw new FileStoreError(`remove failed: ${error.name}`, "remove");
  }
}

/** In-memory store for tests and local runs. Copies bytes in and out, like a real store. */
export class MemoryFileStore implements FileStore {
  readonly objects = new Map<string, { bytes: Uint8Array; contentType: string }>();

  async put(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
    checkPath(path, "put");
    if (this.objects.has(path)) throw new FileStoreError("object exists", "put");
    this.objects.set(path, { bytes: bytes.slice(), contentType });
  }

  async get(path: string): Promise<Uint8Array> {
    checkPath(path, "get");
    const o = this.objects.get(path);
    if (!o) throw new FileStoreError("not found", "get");
    return o.bytes.slice();
  }

  async remove(path: string): Promise<void> {
    checkPath(path, "remove");
    this.objects.delete(path);
  }
}
