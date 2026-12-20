import http from "http";
import { WebSocketServer, WebSocket } from "ws";

export interface LedgerEvent {
  type:
    | "ALLOCATION_CREATED"
    | "ALLOCATION_SETTLED"
    | "ALLOCATION_RELEASED"
    | "ALLOCATION_FAILED"
    | "IDEMPOTENCY_HIT"
    | "ANOMALY_DETECTED"
    | "INVENTORY_CREATED";
  timestamp: string;
  payload: Record<string, unknown>;
}

let wss: WebSocketServer | null = null;

export function attachWebSocketServer(server: http.Server): WebSocketServer {
  wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (socket) => {
    const welcome: LedgerEvent = {
      type: "ALLOCATION_CREATED",
      timestamp: new Date().toISOString(),
      payload: { message: "Connected to Overlock real-time event stream" },
    };
    socket.send(JSON.stringify(welcome));
  });

  return wss;
}

export function broadcastEvent(event: LedgerEvent): void {
  if (!wss) return;
  const serialized = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(serialized);
    }
  }
}

export function closeWebSocketServer(): Promise<void> {
  if (!wss) return Promise.resolve();
  return new Promise((resolve) => {
    wss?.close(() => {
      wss = null;
      resolve();
    });
  });
}
