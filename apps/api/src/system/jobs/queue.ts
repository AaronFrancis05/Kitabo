// The Queue adapter (ADR-0002, ADR-0003). Handlers and the drain see only this interface.
// PgmqQueue calls our SQL job_* functions through the system client; it never touches pgmq
// directly (ADR-0003 §3). MemoryQueue mirrors the same semantics for unit tests.
import type { SupabaseClient } from "@supabase/supabase-js";

/** Drain order (D14): alerts first, then the owner-facing pipeline, then the rest. */
export const QUEUES = ["notify", "ingest", "extract", "payments", "scheduled"] as const;
export type QueueName = (typeof QUEUES)[number];

export interface JobMessage {
  queue: QueueName;
  /** pgmq msg_id. A per-queue counter, far below 2^53, so a number is exact. */
  msgId: number;
  /** How many times this message has been read, this read included. */
  readCt: number;
  type: string;
  /** Unvalidated: the drain parses it with the job type's Zod schema. */
  payload: unknown;
}

export interface Queue {
  send(queue: QueueName, type: string, payload: Record<string, unknown>, delayS?: number): Promise<number>;
  read(queue: QueueName, vtS: number, qty: number): Promise<JobMessage[]>;
  /** Done: removes the message. False if it was already gone. */
  delete(queue: QueueName, msgId: number): Promise<boolean>;
  /** Failed, retryable: visible again after delayS. */
  retryLater(queue: QueueName, msgId: number, delayS: number): Promise<boolean>;
  /** Failed for good: archive, record, alert. Idempotent; returns the failure id. */
  deadLetter(queue: QueueName, msgId: number, errorCode: string, errorDetail: string | null): Promise<string | null>;
  /** Must wait: re-send with delayS and read_ct 0, delete the original. Null if it was gone. */
  defer(queue: QueueName, msgId: number, delayS: number): Promise<number | null>;
}

/** A queue call failed. Carries the SQL error code only: messages can hold data (SEC-14). */
export class QueueError extends Error {
  readonly op: string;
  readonly pgCode: string | null;
  constructor(op: string, pgCode: string | null) {
    super(`queue ${op} failed${pgCode ? ` (${pgCode})` : ""}`);
    this.name = "QueueError";
    this.op = op;
    this.pgCode = pgCode;
  }
}

type RpcRow = { msg_id: number; read_ct: number; job_type: string | null; payload: unknown };

export class PgmqQueue implements Queue {
  private readonly db: SupabaseClient;
  constructor(db: SupabaseClient) {
    this.db = db;
  }

  private async call<T>(op: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.db.rpc(op, args);
    if (error) throw new QueueError(op, error.code ?? null);
    return data as T;
  }

  send(queue: QueueName, type: string, payload: Record<string, unknown>, delayS = 0): Promise<number> {
    return this.call<number>("job_enqueue", { p_queue: queue, p_type: type, p_payload: payload, p_delay_s: delayS });
  }

  async read(queue: QueueName, vtS: number, qty: number): Promise<JobMessage[]> {
    const rows = await this.call<RpcRow[] | null>("job_read", { p_queue: queue, p_vt: vtS, p_qty: qty });
    return (rows ?? []).map((r) => ({ queue, msgId: r.msg_id, readCt: r.read_ct, type: r.job_type ?? "", payload: r.payload }));
  }

  delete(queue: QueueName, msgId: number): Promise<boolean> {
    return this.call<boolean>("job_ack", { p_queue: queue, p_msg_id: msgId });
  }

  retryLater(queue: QueueName, msgId: number, delayS: number): Promise<boolean> {
    return this.call<boolean>("job_retry_later", { p_queue: queue, p_msg_id: msgId, p_delay_s: delayS });
  }

  deadLetter(queue: QueueName, msgId: number, errorCode: string, errorDetail: string | null): Promise<string | null> {
    return this.call<string | null>("job_dead_letter", {
      p_queue: queue,
      p_msg_id: msgId,
      p_error_code: errorCode,
      p_error_detail: errorDetail,
    });
  }

  defer(queue: QueueName, msgId: number, delayS: number): Promise<number | null> {
    return this.call<number | null>("job_defer", { p_queue: queue, p_msg_id: msgId, p_delay_s: delayS });
  }
}

interface MemoryMessage {
  queue: QueueName;
  msgId: number;
  readCt: number;
  vtMs: number;
  type: string;
  payload: unknown;
}

export interface MemoryFailure {
  id: string;
  queue: QueueName;
  msgId: number;
  type: string;
  readCt: number;
  errorCode: string;
  errorDetail: string | null;
}

/** In-memory Queue with the SQL functions' semantics, for unit tests. The clock is injected. */
export class MemoryQueue implements Queue {
  readonly messages: MemoryMessage[] = [];
  readonly archived: MemoryMessage[] = [];
  readonly failures: MemoryFailure[] = [];
  private nextId = 1;

  private readonly now: () => number;
  constructor(now: () => number) {
    this.now = now;
  }

  /** Test helper: put a raw message, e.g. one with a payload no schema accepts. */
  put(queue: QueueName, type: string, payload: unknown, opts: { readCt?: number; delayS?: number } = {}): number {
    const msgId = this.nextId++;
    this.messages.push({ queue, msgId, readCt: opts.readCt ?? 0, vtMs: this.now() + (opts.delayS ?? 0) * 1000, type, payload });
    return msgId;
  }

  find(queue: QueueName, msgId: number): MemoryMessage | undefined {
    return this.messages.find((m) => m.queue === queue && m.msgId === msgId);
  }

  private take(queue: QueueName, msgId: number): MemoryMessage | undefined {
    const i = this.messages.findIndex((m) => m.queue === queue && m.msgId === msgId);
    return i < 0 ? undefined : this.messages.splice(i, 1)[0];
  }

  async send(queue: QueueName, type: string, payload: Record<string, unknown>, delayS = 0): Promise<number> {
    return this.put(queue, type, payload, { delayS });
  }

  async read(queue: QueueName, vtS: number, qty: number): Promise<JobMessage[]> {
    const now = this.now();
    const out: JobMessage[] = [];
    for (const m of this.messages) {
      if (out.length >= qty) break;
      if (m.queue !== queue || m.vtMs > now) continue;
      m.readCt += 1;
      m.vtMs = now + vtS * 1000;
      out.push({ queue, msgId: m.msgId, readCt: m.readCt, type: m.type, payload: structuredClone(m.payload) });
    }
    return out;
  }

  async delete(queue: QueueName, msgId: number): Promise<boolean> {
    return this.take(queue, msgId) !== undefined;
  }

  async retryLater(queue: QueueName, msgId: number, delayS: number): Promise<boolean> {
    const m = this.find(queue, msgId);
    if (!m) return false;
    m.vtMs = this.now() + delayS * 1000;
    return true;
  }

  async deadLetter(queue: QueueName, msgId: number, errorCode: string, errorDetail: string | null): Promise<string | null> {
    const existing = this.failures.find((f) => f.queue === queue && f.msgId === msgId);
    const m = this.take(queue, msgId);
    if (!m) return existing?.id ?? null;
    if (existing) {
      this.archived.push(m);
      return existing.id;
    }
    const failure: MemoryFailure = {
      id: `failure-${this.failures.length + 1}`,
      queue,
      msgId,
      type: m.type,
      readCt: m.readCt,
      errorCode,
      errorDetail: errorDetail === null ? null : errorDetail.slice(0, 500),
    };
    this.failures.push(failure);
    if (m.type !== "admin_alert") this.put("notify", "admin_alert", { failure_id: failure.id });
    this.archived.push(m);
    return failure.id;
  }

  async defer(queue: QueueName, msgId: number, delayS: number): Promise<number | null> {
    const m = this.take(queue, msgId);
    if (!m) return null;
    return this.put(queue, m.type, m.payload, { delayS });
  }
}
