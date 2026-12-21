"use client";

import { useEffect, useRef, useState } from "react";
import { AcidCheckResult, AuditSnapshot, runAcidChecks } from "@/lib/acid-validator";
import { apiClient, InventoryItem } from "@/lib/api-client";

interface StreamEvent {
  type: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4000/ws";

export default function DashboardPage() {
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [jwtToken, setJwtToken] = useState("");
  const [concurrency, setConcurrency] = useState(10);
  const [amount, setAmount] = useState(1);
  const [useIdempotency, setUseIdempotency] = useState(true);
  const [running, setRunning] = useState(false);
  const [lastRunSummary, setLastRunSummary] = useState<string | null>(null);
  const [auditChecks, setAuditChecks] = useState<AcidCheckResult[]>([]);
  const [events, setEvents] = useState<StreamEvent[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const beforeSnapshot = useRef<AuditSnapshot | null>(null);

  async function refreshData() {
    try {
      const items = await apiClient.listInventory();
      setInventory(items);
      if (!selectedId && items.length > 0) {
        setSelectedId(items[0].id);
      }
    } catch {
      // Backend may be offline during static preview
    }
  }

  useEffect(() => {
    void refreshData();
    const ws = new WebSocket(WS_URL);
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as StreamEvent;
        setEvents((prev) => [parsed, ...prev].slice(0, 100));
      } catch {
        // ignore malformed frames
      }
    };
    return () => ws.close();
  }, []);

  async function runStressTest() {
    if (!selectedId) return;
    setRunning(true);
    setLastRunSummary(null);

    try {
      beforeSnapshot.current = await apiClient.getAudit();
      const sharedKey = `burst-${Date.now()}`;

      const tasks = Array.from({ length: concurrency }, (_, i) =>
        apiClient.allocate(
          {
            inventory_id: selectedId,
            user_id: `dashboard-sim-${i}`,
            amount,
          },
          {
            token: jwtToken || undefined,
            idempotencyKey: useIdempotency ? `${sharedKey}-${i}` : undefined,
          }
        )
      );

      const results = await Promise.allSettled(tasks);
      const ok = results.filter((r) => r.status === "fulfilled").length;
      const fail = results.length - ok;
      setLastRunSummary(`${ok} committed, ${fail} rejected (${results.length} total)`);

      const afterSnapshot = await apiClient.getAudit();
      if (beforeSnapshot.current) {
        setAuditChecks(runAcidChecks(beforeSnapshot.current, afterSnapshot));
      }
      await refreshData();
    } catch (err) {
      setLastRunSummary(err instanceof Error ? err.message : "Stress test failed");
    } finally {
      setRunning(false);
    }
  }

  const passedCount = auditChecks.filter((c) => c.passed).length;

  return (
    <main className="mx-auto max-w-7xl px-6 py-8">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Overlock <span className="text-cyan-400">Core State Ledger</span>
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            PostgreSQL row-locking · Redis idempotency shield · TSOA contract-first API
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${
            wsConnected
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-slate-700 bg-slate-800/60 text-slate-400"
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              wsConnected ? "bg-emerald-400" : "bg-slate-500"
            }`}
          />
          {wsConnected ? "WebSocket Live" : "WebSocket Offline"}
        </span>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Concurrency Controller */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-1">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-cyan-400">
            Concurrency Controller
          </h2>
          <div className="mt-4 space-y-4 text-sm">
            <div>
              <label className="mb-1 block text-slate-400">Inventory SKU</label>
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-200"
              >
                {inventory.length === 0 && <option value="">No inventory loaded</option>}
                {inventory.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} (avail: {item.available_stock})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-slate-400">Concurrent Writes</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={concurrency}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-200"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Amount / Req</label>
                <input
                  type="number"
                  min={1}
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-200"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-slate-400">JWT Bearer Token</label>
              <input
                type="password"
                placeholder="Paste signed JWT for writes"
                value={jwtToken}
                onChange={(e) => setJwtToken(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-200"
              />
            </div>

            <label className="flex items-center gap-2 text-slate-300">
              <input
                type="checkbox"
                checked={useIdempotency}
                onChange={(e) => setUseIdempotency(e.target.checked)}
                className="rounded border-slate-600 bg-slate-950"
              />
              Enable <code className="text-xs text-cyan-300">X-Idempotency-Key</code>
            </label>

            <button
              onClick={() => void runStressTest()}
              disabled={running || !selectedId}
              className="w-full rounded-lg bg-cyan-500 px-4 py-2.5 font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {running ? "Executing Burst..." : `Fire ${concurrency} Concurrent Allocations`}
            </button>

            {lastRunSummary && (
              <p className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-300">
                {lastRunSummary}
              </p>
            )}
          </div>
        </section>

        {/* Ledger Invariant Checks */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-cyan-400">
              Ledger Invariant Checks (7 Sanity Checks)
            </h2>
            {auditChecks.length > 0 && (
              <span className="font-mono text-xs text-emerald-400">
                {passedCount}/{auditChecks.length} passed
              </span>
            )}
          </div>
          {auditChecks.length === 0 ? (
            <p className="mt-6 text-sm text-slate-500">
              Run a concurrency burst to capture before/after snapshots and verify all 7 ledger
              invariant sanity checks.
            </p>
          ) : (
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {auditChecks.map((check) => (
                <div
                  key={check.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-3"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-200">{check.name}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono ${
                        check.passed
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-rose-500/15 text-rose-400"
                      }`}
                    >
                      {check.passed ? "PASS" : "FAIL"}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-slate-400">
                    [{check.property}] {check.detail}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Real-Time Event Stream */}
      <section className="mt-6 rounded-xl border border-slate-800 bg-slate-950 p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-cyan-400">
            Real-Time Event Stream
          </h2>
          <button
            onClick={() => setEvents([])}
            className="text-xs text-slate-400 hover:text-slate-200"
          >
            Clear
          </button>
        </div>
        <div className="max-h-72 space-y-1.5 overflow-y-auto font-mono text-xs">
          {events.length === 0 ? (
            <p className="text-slate-600">Waiting for ledger events on {WS_URL}...</p>
          ) : (
            events.map((ev, idx) => (
              <div
                key={`${ev.timestamp}-${idx}`}
                className="flex gap-3 border-b border-slate-900 pb-1 text-slate-300"
              >
                <span className="shrink-0 text-slate-500">
                  {new Date(ev.timestamp).toLocaleTimeString()}
                </span>
                <span className="shrink-0 text-cyan-400">{ev.type}</span>
                <span className="truncate text-slate-400">{JSON.stringify(ev.payload)}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </main>
  );
}
