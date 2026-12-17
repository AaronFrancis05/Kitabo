// B20 step 3 · the FileStore adapter: fixed path shape (SEC-30), no overwrite, copies in and out.
import { describe, expect, it } from "vitest";
import { FileStoreError, MemoryFileStore, sourcePath, SupabaseFileStore } from "../../../src/system/files/file-store.ts";
import type { SupabaseClient } from "@supabase/supabase-js";

const BIZ = "11111111-2222-4333-8444-555555555555";

describe("sourcePath", () => {
  it("builds <business_id>/<uuid>.<ext>", () => {
    expect(sourcePath(BIZ, "pdf")).toMatch(new RegExp(`^${BIZ}/[0-9a-f-]{36}\\.pdf$`));
  });

  it("refuses anything else", () => {
    expect(() => sourcePath("../etc", "pdf")).toThrow(FileStoreError);
    expect(() => sourcePath(BIZ, "pdf/../x")).toThrow(FileStoreError);
    expect(() => sourcePath(BIZ, "pdf", "not-a-uuid")).toThrow(FileStoreError);
  });
});

describe("MemoryFileStore", () => {
  it("stores, returns a copy, and never overwrites", async () => {
    const store = new MemoryFileStore();
    const path = sourcePath(BIZ, "pdf");
    const data = Uint8Array.from([1, 2, 3]);
    await store.put(path, data, "application/pdf");
    data[0] = 9;
    const back = await store.get(path);
    expect([...back]).toEqual([1, 2, 3]);
    await expect(store.put(path, data, "application/pdf")).rejects.toThrow(FileStoreError);
    await store.remove(path);
    await expect(store.get(path)).rejects.toThrow(FileStoreError);
  });

  it("refuses a path a user could have chosen", async () => {
    await expect(new MemoryFileStore().get(`${BIZ}/../other/x.pdf`)).rejects.toThrow(FileStoreError);
  });
});

describe("SupabaseFileStore", () => {
  function fakeClient() {
    const calls: { op: string; bucket: string; path: unknown; opts?: unknown }[] = [];
    const db = {
      storage: {
        from: (bucket: string) => ({
          upload: async (path: string, _b: Uint8Array, opts: unknown) => { calls.push({ op: "upload", bucket, path, opts }); return { data: { path }, error: null }; },
          download: async (path: string) => { calls.push({ op: "download", bucket, path }); return { data: new Blob([Uint8Array.from([7])]), error: null }; },
          remove: async (paths: string[]) => { calls.push({ op: "remove", bucket, path: paths }); return { data: [], error: null }; },
        }),
      },
    } as unknown as SupabaseClient;
    return { db, calls };
  }

  it("uploads to the private sources bucket without upsert", async () => {
    const { db, calls } = fakeClient();
    const store = new SupabaseFileStore(db);
    const path = sourcePath(BIZ, "jpg");
    await store.put(path, Uint8Array.from([1]), "image/jpeg");
    expect([...(await store.get(path))]).toEqual([7]);
    await store.remove(path);
    expect(calls).toEqual([
      { op: "upload", bucket: "sources", path, opts: { contentType: "image/jpeg", upsert: false } },
      { op: "download", bucket: "sources", path },
      { op: "remove", bucket: "sources", path: [path] },
    ]);
  });

  it("turns a storage error into FileStoreError without its message", async () => {
    const db = { storage: { from: () => ({ upload: async () => ({ data: null, error: { name: "StorageApiError", message: "secret detail" } }) }) } } as unknown as SupabaseClient;
    const err = await new SupabaseFileStore(db).put(sourcePath(BIZ, "pdf"), Uint8Array.from([1]), "application/pdf").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FileStoreError);
    expect(String((err as Error).message)).not.toContain("secret detail");
  });
});
