import type { AiLogger, SpentToday, UsageRow, UsageStore } from "../src/caps.ts";

export class MemoryUsageStore implements UsageStore {
  readonly rows: UsageRow[] = [];
  readonly sinces: Date[] = [];
  spent: SpentToday = { business: 0n, global: 0n };
  failRecord = false;
  failSpent = false;

  async spentToday(_businessId: string, since: Date): Promise<SpentToday> {
    this.sinces.push(since);
    if (this.failSpent) throw new Error("db down");
    return this.spent;
  }

  async record(row: UsageRow): Promise<void> {
    if (this.failRecord) throw new Error("insert failed");
    this.rows.push(row);
  }
}

export interface LogLine {
  level: "info" | "warn" | "error";
  event: string;
  fields: Record<string, unknown>;
}

export function memoryLog(): AiLogger & { lines: LogLine[] } {
  const lines: LogLine[] = [];
  const at = (level: LogLine["level"]) => (event: string, fields: Record<string, unknown> = {}) => void lines.push({ level, event, fields });
  return { lines, info: at("info"), warn: at("warn"), error: at("error") };
}
