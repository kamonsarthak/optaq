import { useEffect, useReducer, useRef } from 'react';
import { CLOSE_UNPAIRED, type DeviceInfo, type Item, type ServerMessage, type Transfer } from '../../shared/types';

export interface Live {
  connected: boolean;
  /** True once the first snapshot has arrived. */
  ready: boolean;
  items: Item[];
  devices: DeviceInfo[];
  transfers: Transfer[];
  dir?: string;
  me?: DeviceInfo;
}

/**
 * Ids that should appear without a slide-in: what was there when the page
 * loaded, and uploads whose progress card is already on screen.
 */
export const settled = new Set<string>();

const EMPTY: Live = { connected: false, ready: false, items: [], devices: [], transfers: [] };

function reduce(s: Live, msg: ServerMessage | { type: 'offline' }): Live {
  switch (msg.type) {
    case 'offline':
      return { ...s, connected: false, transfers: [] };
    case 'hello':
      return { connected: true, ready: true, items: msg.items, devices: msg.devices, transfers: msg.transfers, dir: msg.dir, me: msg.me };
    case 'item': {
      const known = s.items.some((i) => i.id === msg.item.id);
      return {
        ...s,
        items: known ? s.items.map((i) => (i.id === msg.item.id ? msg.item : i)) : [msg.item, ...s.items],
        // Swap the progress card for the finished one in the same step, so both never show at once.
        transfers: s.transfers.filter((t) => t.id !== msg.item.id),
      };
    }
    case 'remove':
      return { ...s, items: s.items.filter((i) => !msg.ids.includes(i.id)) };
    case 'devices':
      return { ...s, devices: msg.devices };
    case 'transfer': {
      const known = s.transfers.some((t) => t.id === msg.transfer.id);
      return {
        ...s,
        transfers: known ? s.transfers.map((t) => (t.id === msg.transfer.id ? msg.transfer : t)) : [msg.transfer, ...s.transfers],
      };
    }
    case 'transfer-end':
      return { ...s, transfers: s.transfers.filter((t) => t.id !== msg.id) };
    case 'ping':
      return s;
  }
}

/** Keeps a WebSocket open, reconnecting whenever the phone wakes or the Wi-Fi returns. */
export function useLive(path: string, onUnpaired?: () => void): Live {
  const [state, dispatch] = useReducer(reduce, EMPTY);
  const unpaired = useRef(onUnpaired);
  unpaired.current = onUnpaired;

  useEffect(() => {
    let ws: WebSocket | undefined;
    let retry = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let heard = 0;
    const arriving = new Set<string>();

    const connect = () => {
      clearTimeout(retryTimer);
      const socket = new WebSocket(`ws://${location.host}${path}`);
      ws = socket;
      const listen = (patience = 25_000) => {
        heard = Date.now();
        clearTimeout(silence);
        // The server speaks every 10 s. Silence means the link is dead.
        silence = setTimeout(() => lost(), patience);
      };
      const lost = (code?: number) => {
        if (ws !== socket || disposed) return;
        ws = undefined;
        clearTimeout(silence);
        socket.close();
        dispatch({ type: 'offline' });
        if (code === CLOSE_UNPAIRED) return unpaired.current?.();
        retryTimer = setTimeout(connect, Math.min(5000, 400 * 2 ** retry++));
      };
      listen(6000);
      socket.onmessage = (e) => {
        if (ws !== socket) return;
        listen();
        retry = 0;
        const msg = JSON.parse(e.data) as ServerMessage;
        if (msg.type === 'hello') for (const i of msg.items) settled.add(i.id);
        if (msg.type === 'transfer') arriving.add(msg.transfer.id);
        if (msg.type === 'item' && arriving.delete(msg.item.id)) settled.add(msg.item.id);
        dispatch(msg);
        const arrived = msg.type === 'hello' ? msg.items : msg.type === 'item' ? [msg.item] : [];
        const ids = arrived.filter((i) => i.to.length && i.delivered.length < i.to.length).map((i) => i.id);
        if (ids.length && path.startsWith('/m/')) socket.send(JSON.stringify({ type: 'ack', ids }));
      };
      socket.onclose = (e) => lost(e.code);
    };

    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      if (ws) {
        if (Date.now() - heard < 12_000) return;
        // Timers stop while a phone sleeps, so a dead link still looks alive.
        const dead = ws;
        ws = undefined;
        dead.close();
        dispatch({ type: 'offline' });
      }
      retry = 0;
      connect();
    };
    connect();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', wake);
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      clearTimeout(silence);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('pageshow', wake);
      ws?.close();
    };
  }, [path]);

  return state;
}
