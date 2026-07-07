/** App-wide state: toasts, cached lookups, and the WebSocket connection. */

import type { ClientWsMessage, ServerWsMessage } from '../../shared/types';
import { getIdentity } from './wallet';

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

export function toast(message: string, isError = false): void {
  const el = document.createElement('div');
  el.className = 'toast-msg' + (isError ? ' error' : '');
  el.textContent = message;
  document.getElementById('toast')!.appendChild(el);
  setTimeout(() => el.remove(), isError ? 6000 : 3500);
}

export function toastError(err: unknown): void {
  toast(err instanceof Error ? err.message : String(err), true);
}

// ---------------------------------------------------------------------------
// WebSocket (lazy singleton)
// ---------------------------------------------------------------------------

type Handler = (msg: ServerWsMessage) => void;

class WsClient {
  private ws: WebSocket | null = null;
  private handlers = new Set<Handler>();
  private helloSent = false;

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      this.sayHello();
      return;
    }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.helloSent = false;
    this.ws.onopen = () => this.sayHello();
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as ServerWsMessage;
        for (const h of [...this.handlers]) h(msg);
      } catch {
        /* ignore malformed frames */
      }
    };
    this.ws.onclose = () => {
      this.ws = null;
      this.helloSent = false;
    };
  }

  private sayHello(): void {
    const identity = getIdentity();
    if (!identity || this.helloSent || this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'HELLO', player_id: identity.player_id }));
    this.helloSent = true;
  }

  send(msg: ClientWsMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else {
      toast('not connected - reconnecting…', true);
      this.connect();
    }
  }

  /** Subscribe; returns an unsubscribe function (call it when a view unmounts). */
  on(handler: Handler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }
}

export const ws = new WsClient();

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}

export const fmtTime = (ts: number) => new Date(ts).toLocaleString();
