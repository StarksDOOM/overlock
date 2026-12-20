import { broadcastEvent } from "../../realtime/ws.server";

export type AnomalyKind =
  | "INSUFFICIENT_STOCK"
  | "HIGH_CONTENTION"
  | "REPLAY_BURST"
  | "MANUAL_NOTE";

export interface AnomalyRecord {
  id: string;
  kind: AnomalyKind;
  timestamp: string;
  metadata: Record<string, unknown>;
}

const MAX_RECORDS = 200;

export class AnomalyService {
  private readonly records: AnomalyRecord[] = [];
  private counter = 0;

  public record(kind: AnomalyKind, metadata: Record<string, unknown> = {}): AnomalyRecord {
    this.counter += 1;
    const entry: AnomalyRecord = {
      id: `anom_${this.counter}`,
      kind,
      timestamp: new Date().toISOString(),
      metadata,
    };

    this.records.unshift(entry);
    if (this.records.length > MAX_RECORDS) {
      this.records.length = MAX_RECORDS;
    }

    broadcastEvent({
      type: "ANOMALY_DETECTED",
      timestamp: entry.timestamp,
      payload: { ...entry },
    });

    return entry;
  }

  public list(limit = 50): AnomalyRecord[] {
    const safeLimit = Math.max(1, Math.min(limit, MAX_RECORDS));
    return this.records.slice(0, safeLimit);
  }

  public summary(): { total: number; by_kind: Record<string, number> } {
    const byKind: Record<string, number> = {};
    for (const r of this.records) {
      byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
    }
    return {
      total: this.records.length,
      by_kind: byKind,
    };
  }

  public clear(): void {
    this.records.length = 0;
  }
}

export const anomalyService = new AnomalyService();
