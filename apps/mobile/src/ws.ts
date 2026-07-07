import { getBaseUrl, getToken } from "./api/client";

/**
 * Realtime events: single WebSocket per session, simple listener registry.
 * Reconnects with a fixed backoff while the app is open.
 */

export interface RealtimeEvent {
  type: string;
  payload: Record<string, unknown>;
}

type Listener = (event: RealtimeEvent) => void;

const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let enabled = false;

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function connectRealtime(): void {
  enabled = true;
  openSocket();
}

export function disconnectRealtime(): void {
  enabled = false;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  socket?.close();
  socket = null;
}

function openSocket(): void {
  const token = getToken();
  if (!enabled || !token) return;
  const url = `${getBaseUrl().replace(/^http/, "ws")}/ws?token=${encodeURIComponent(token)}`;
  socket = new WebSocket(url);

  socket.onmessage = (e) => {
    try {
      const event = JSON.parse(String(e.data)) as RealtimeEvent;
      for (const l of listeners) l(event);
    } catch {
      // malformed frame — ignore
    }
  };
  socket.onclose = () => {
    socket = null;
    if (enabled) {
      reconnectTimer = setTimeout(openSocket, 2000);
    }
  };
  socket.onerror = () => {
    socket?.close();
  };
}
