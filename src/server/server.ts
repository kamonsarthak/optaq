import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex, Readable } from 'node:stream';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { WebSocketServer, type WebSocket } from 'ws';
import QRCode from 'qrcode';
import {
  CLOSE_UNPAIRED,
  type ClientMessage,
  type DeviceInfo,
  type Item,
  type PairCode,
  type ServerMessage,
  type Transfer,
} from '../shared/types.js';
import { HttpError, imageType, isOpenable, safeName, saveStream, sendFile } from './files.js';
import { allowedHost, lanAddresses } from './network.js';
import { openTarget, revealFile } from './open.js';
import { OUTBOX, thumbPath, type Device, type DeviceStore, type History, type StoredItem } from './store.js';

const WEB_ROOT = fileURLToPath(new URL('../web/', import.meta.url));
const COOKIE = 'optaq';
const CODE_TTL = 10 * 60_000;
const ID = /^[\w-]{8,64}$/;
const MAX_TEXT = 10 * 1024 * 1024;
const MAX_THUMB = 1024 * 1024;

export interface ServerOptions {
  port: number;
  dir: string;
  version: string;
  devices: DeviceStore;
  history: History;
  onPaired?: (device: Device) => void;
}

interface Socket {
  ws: WebSocket;
  /** undefined for the laptop UI. */
  deviceId?: string;
  alive: boolean;
}

export async function createServer(opts: ServerOptions) {
  const { port, devices, history } = opts;
  const dir = path.resolve(opts.dir);
  fs.mkdirSync(dir, { recursive: true });
  sweepParts(dir);

  const sockets = new Set<Socket>();
  const transfers = new Map<string, Transfer>();
  const codes = new Map<string, number>();

  /* -------------------------------------------------------------- pairing */

  function createPairCode(ttl = CODE_TTL) {
    const now = Date.now();
    for (const [code, expires] of codes) if (expires < now) codes.delete(code);
    const code = randomBytes(16).toString('base64url');
    codes.set(code, now + ttl);
    return { code, expiresAt: now + ttl };
  }

  /** The code sits after "#", so it is never part of a request line. */
  const pairUrl = (code: string, host = lanAddresses()[0] ?? 'localhost') => `http://${host}:${port}/m/#pair=${code}`;

  /* ------------------------------------------------------------- identity */

  function secretOf(req: IncomingMessage): string | undefined {
    const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    const cookie = (req.headers.cookie ?? '')
      .split(/; */)
      .find((c) => c.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1);
    return bearer ?? cookie;
  }

  function phoneOf(req: IncomingMessage): Device | undefined {
    const secret = secretOf(req);
    return secret ? devices.findBySecret(secret) : undefined;
  }

  /** The laptop UI is only ever served to this machine. */
  function isLaptop(req: IncomingMessage) {
    const ip = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    return (ip === '::1' || ip.startsWith('127.')) && (host === 'localhost' || host === '127.0.0.1');
  }

  /** Stops other websites open in the same browser from talking to this server. */
  function sameOrigin(req: IncomingMessage) {
    const { origin, host } = req.headers;
    if (origin && origin !== `http://${host}`) return false;
    const site = req.headers['sec-fetch-site'];
    return !site || site === 'same-origin' || site === 'none';
  }

  function requirePhone(req: FastifyRequest): Device {
    const device = phoneOf(req.raw);
    if (!device) throw new HttpError(401, 'This phone is not paired');
    return device;
  }

  /* -------------------------------------------------------------- fan-out */

  const send = (s: Socket, msg: ServerMessage) => {
    if (s.ws.readyState === s.ws.OPEN) s.ws.send(JSON.stringify(msg));
  };
  const toLaptop = (msg: ServerMessage) => {
    for (const s of sockets) if (!s.deviceId) send(s, msg);
  };
  const publicItem = ({ path: _path, ...item }: StoredItem): Item => item;
  const visibleTo = (item: Item, deviceId: string) => item.from === deviceId || item.to.includes(deviceId);

  const describe = (d: Device): DeviceInfo => ({
    id: d.id,
    name: d.name,
    pairedAt: d.pairedAt,
    lastSeen: d.lastSeen,
    online: [...sockets].some((s) => s.deviceId === d.id),
  });
  const deviceList = () => devices.list().map(describe);

  function publish(item: StoredItem) {
    const { dropped, cleared } = history.add(item);
    const pub = publicItem(item);
    for (const s of sockets) {
      for (const i of [item, ...cleared])
        if (!s.deviceId || visibleTo(i, s.deviceId)) send(s, { type: 'item', item: publicItem(i) });
      if (dropped.length) send(s, { type: 'remove', ids: dropped });
    }
    return pub;
  }

  function removeItems(ids: string[]) {
    history.remove(ids);
    for (const s of sockets) send(s, { type: 'remove', ids });
  }

  function dropDevice(id: string) {
    for (const s of sockets) if (s.deviceId === id) s.ws.close(CLOSE_UNPAIRED, 'unpaired');
    toLaptop({ type: 'devices', devices: deviceList() });
  }

  /* ------------------------------------------------------------ receiving */

  interface Sender {
    from: string;
    fromName: string;
    to: string[];
  }

  function checkId(value: unknown, sender: Sender): { id: string; existing?: Item } {
    if (typeof value !== 'string' || !ID.test(value)) throw new HttpError(400, 'Bad id');
    const existing = history.get(value);
    if (existing && existing.from !== sender.from) throw new HttpError(409, 'Id already used');
    return { id: value, existing: existing && publicItem(existing) };
  }

  function receiveText(body: unknown, sender: Sender): Item {
    const { id: rawId, text } = (body ?? {}) as { id?: unknown; text?: unknown };
    const { id, existing } = checkId(rawId, sender);
    if (existing) return existing; // A retry of something that did arrive.
    if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'There is no text to send');
    return publish({ ...sender, id, batch: id, kind: 'text', delivered: [], createdAt: Date.now(), text });
  }

  async function receiveFile(req: FastifyRequest, sender: Sender): Promise<Item> {
    const q = req.query as Record<string, string | undefined>;
    const body = req.body as Readable;
    const { id, existing } = checkId(q.id, sender);
    if (existing) {
      body.resume();
      return existing;
    }
    const batch = q.batch && ID.test(q.batch) ? q.batch : id;
    const name = safeName(q.name ?? 'file');
    const mime = imageType(name) ?? (/^[\w.+-]+\/[\w.+-]+$/.test(q.mime ?? '') ? q.mime! : 'application/octet-stream');
    const length = req.headers['content-length'];
    const expected = length === undefined ? undefined : Number(length);

    const fromPhone = sender.from !== 'laptop';
    const transfer: Transfer = {
      ...{ id, batch, name, mime, size: expected ?? 0, received: 0, startedAt: Date.now() },
      ...{ from: sender.from, fromName: sender.fromName },
    };
    if (fromPhone) {
      transfers.set(id, transfer);
      toLaptop({ type: 'transfer', transfer });
    }
    let lastTick = 0;
    try {
      const saved = await saveStream(body, fromPhone ? dir : OUTBOX, name, expected, (received) => {
        transfer.received = received;
        const now = Date.now();
        if (!fromPhone || now - lastTick < 100) return;
        lastTick = now;
        toLaptop({ type: 'transfer', transfer });
      });
      const again = history.get(id);
      if (again) {
        // The phone retried while the first attempt was still finishing.
        await fs.promises.rm(saved.path, { force: true });
        return publicItem(again);
      }
      return publish({
        ...sender,
        ...{ id, batch, kind: imageType(name) ? 'image' : 'file', delivered: [], createdAt: Date.now() },
        name: fromPhone ? path.basename(saved.path) : name,
        size: saved.size,
        mime,
        ...(imageType(name) && fs.existsSync(thumbPath(id)) && { thumb: true }),
        path: saved.path,
      });
    } finally {
      if (transfers.get(id) === transfer) transfers.delete(id);
      if (fromPhone) toLaptop({ type: 'transfer-end', id });
    }
  }

  /** The sender draws a small preview and sends it just before the picture itself. */
  async function receiveThumb(req: FastifyRequest, sender: Sender) {
    const { id, existing } = checkId((req.params as { id: string }).id, sender);
    const jpeg = req.body as Buffer;
    if (jpeg?.[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) throw new HttpError(400, 'Not a JPEG');
    if (!existing) await fs.promises.writeFile(thumbPath(id), jpeg, { mode: 0o600 });
    return { ok: true };
  }

  function sendThumb(req: FastifyRequest, reply: FastifyReply, item: Item | undefined) {
    if (!item?.thumb) throw new HttpError(404, 'Not found');
    return sendFile(req, reply, thumbPath(item.id), 'preview.jpg', true);
  }

  function itemFile(id: string): StoredItem & { path: string; name: string } {
    const item = history.get(id);
    if (item?.gone) throw new HttpError(404, 'This file was cleared to save space');
    if (!item?.path || !item.name) throw new HttpError(404, 'Not found');
    return item as StoredItem & { path: string; name: string };
  }

  /* ----------------------------------------------------------------- http */

  // requestTimeout 0: a large upload may take as long as it needs.
  const app = Fastify({ logger: false, requestTimeout: 0, forceCloseConnections: true });
  // Uploads reach the handler as a raw stream, never buffered in memory.
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, req, reply) => {
    if (req.raw.destroyed && !req.raw.complete) return reply.hijack(); // The sender went away.
    const status = err.statusCode ?? 500;
    if (status >= 500 && !(err instanceof HttpError)) console.error(`  ${err.message}`);
    // The rest of a rejected upload is unread, so the connection can't be reused.
    if (!req.raw.complete) reply.header('connection', 'close');
    return reply.code(status).send({ error: status === 500 ? `Something went wrong on the laptop (${err.code ?? 'error'})` : err.message });
  });

  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy':
        "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; " +
        `connect-src 'self' ws: http://optaq.local:${port}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
    });
    if (!allowedHost(req.headers.host)) throw new HttpError(403, 'Unknown host');

    const url = req.url.split('?')[0]!;
    if (url === '/m') return reply.redirect('/m/');
    if (url === '/' || url === '/index.html') {
      if (!isLaptop(req.raw)) return reply.redirect('/m/');
    } else if (url.startsWith('/api/')) {
      if (!isLaptop(req.raw) || !sameOrigin(req.raw)) throw new HttpError(403, 'Only available on the laptop');
    } else if (url.startsWith('/m/api/') && url !== '/m/api/ping') {
      if (!sameOrigin(req.raw)) throw new HttpError(403, 'Cross-site request blocked');
    }
  });

  await app.register(fastifyStatic, {
    root: WEB_ROOT,
    cacheControl: false,
    setHeaders: (res, file) => {
      const hashed = file.includes(`${path.sep}assets${path.sep}`);
      res.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });

  // --- phone

  // Readable cross-origin on purpose: a phone that scanned the IP address uses
  // it to check whether optaq.local leads to this same laptop.
  app.get('/m/api/ping', async (_req, reply) => {
    reply.header('access-control-allow-origin', '*').header('cache-control', 'no-store');
    return { app: 'optaq', id: devices.laptopId, version: opts.version };
  });

  const setSession = (reply: FastifyReply, secret: string) =>
    reply.header('set-cookie', `${COOKIE}=${secret}; Path=/m; HttpOnly; SameSite=Strict; Max-Age=34560000`);

  app.post('/m/api/pair', async (req, reply) => {
    const { code, name } = (req.body ?? {}) as { code?: unknown; name?: unknown };
    const expires = typeof code === 'string' ? codes.get(code) : undefined;
    if (!expires || expires < Date.now()) throw new HttpError(403, 'This QR code has expired. Show a new one on the laptop.');
    codes.delete(code as string);
    const { device, secret } = devices.add(typeof name === 'string' ? name : 'Phone');
    setSession(reply, secret);
    toLaptop({ type: 'devices', devices: deviceList() });
    opts.onPaired?.(device);
    return { secret, device: describe(device) };
  });

  // Trades the stored secret for a cookie, which images, downloads and the
  // WebSocket need because they can't send headers.
  app.post('/m/api/session', async (req, reply) => {
    const device = requirePhone(req);
    setSession(reply, secretOf(req.raw)!);
    return { device: describe(device) };
  });

  // iOS gives a home-screen app its own empty storage, so the icon has to carry
  // the pairing with it. Only a paired phone can fetch its own manifest.
  app.get('/m/manifest.webmanifest', async (req, reply) => {
    const secret = phoneOf(req.raw) && secretOf(req.raw);
    reply.type('application/manifest+json').header('cache-control', 'no-store');
    return {
      id: '/m/',
      name: 'optaq',
      short_name: 'optaq',
      description: 'Send anything to your laptop over Wi-Fi',
      start_url: secret ? `/m/?k=${secret}` : '/m/',
      scope: '/m/',
      display: 'standalone',
      background_color: '#f6f5f2',
      theme_color: '#f6f5f2',
      icons: [
        { src: '/icons/icon-192.png?v=2', sizes: '192x192', type: 'image/png' },
        { src: '/icons/icon-512.png?v=2', sizes: '512x512', type: 'image/png' },
        { src: '/icons/maskable-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    };
  });

  const fromPhone = (req: FastifyRequest): Sender => {
    const d = requirePhone(req);
    return { from: d.id, fromName: d.name, to: [] };
  };
  app.post('/m/api/text', { bodyLimit: MAX_TEXT }, async (req) => receiveText(req.body, fromPhone(req)));
  app.post('/m/api/upload', async (req) => receiveFile(req, fromPhone(req)));
  app.get('/m/api/items/:id/file', async (req, reply) => {
    const device = requirePhone(req);
    const item = itemFile((req.params as { id: string }).id);
    if (!visibleTo(item, device.id)) throw new HttpError(404, 'Not found');
    return sendFile(req, reply, item.path, item.name, 'inline' in (req.query as object));
  });

  app.get('/m/api/items/:id/thumb', async (req, reply) => {
    const device = requirePhone(req);
    const item = history.get((req.params as { id: string }).id);
    return sendThumb(req, reply, item && visibleTo(item, device.id) ? item : undefined);
  });

  // --- laptop

  const fromLaptop = (to: string | undefined): Sender => {
    const all = devices.list().map((d) => d.id);
    const targets = to ? all.filter((id) => id === to) : all;
    if (!targets.length) throw new HttpError(409, 'Pair a phone first');
    return { from: 'laptop', fromName: 'Laptop', to: targets };
  };
  app.post('/api/text', { bodyLimit: MAX_TEXT }, async (req) =>
    receiveText(req.body, fromLaptop((req.query as { to?: string }).to)),
  );
  app.post('/api/upload', async (req) => receiveFile(req, fromLaptop((req.query as { to?: string }).to)));
  app.get('/api/items/:id/file', async (req, reply) => {
    const item = itemFile((req.params as { id: string }).id);
    return sendFile(req, reply, item.path, item.name, 'inline' in (req.query as object));
  });
  app.get('/api/items/:id/thumb', async (req, reply) => sendThumb(req, reply, history.get((req.params as { id: string }).id)));
  // Previews are small enough to buffer. Only these two routes accept JPEG bodies.
  await app.register(async (scope) => {
    scope.addContentTypeParser('image/jpeg', { parseAs: 'buffer', bodyLimit: MAX_THUMB }, (_req, body, done) => done(null, body));
    scope.post('/m/api/items/:id/thumb', async (req) => receiveThumb(req, fromPhone(req)));
    scope.post('/api/items/:id/thumb', async (req) => receiveThumb(req, fromLaptop(undefined)));
  });
  app.post('/api/items/:id/reveal', async (req) => {
    const item = itemFile((req.params as { id: string }).id);
    if (!fs.existsSync(item.path)) throw new HttpError(404, 'This file has been moved or deleted');
    revealFile(item.path);
    return { ok: true };
  });
  app.post('/api/items/:id/open', async (req) => {
    const item = itemFile((req.params as { id: string }).id);
    if (!fs.existsSync(item.path)) throw new HttpError(404, 'This file has been moved or deleted');
    const opened = isOpenable(item.path);
    if (opened) openTarget(item.path);
    else revealFile(item.path);
    return { opened };
  });
  app.delete('/api/items', async (req) => {
    const { ids } = (req.body ?? {}) as { ids?: unknown };
    if (!Array.isArray(ids)) throw new HttpError(400, 'Bad ids');
    removeItems(ids.map(String));
    return { ok: true };
  });
  app.post('/api/open-folder', async () => {
    openTarget(dir);
    return { ok: true };
  });
  app.delete('/api/devices/:id', async (req) => {
    const device = devices.remove((req.params as { id: string }).id);
    if (!device) throw new HttpError(404, 'Not found');
    dropDevice(device.id);
    return { ok: true };
  });
  app.post('/api/pair-code', async (req): Promise<PairCode> => {
    const addresses = lanAddresses();
    const wanted = ((req.body ?? {}) as { address?: string }).address;
    const { code, expiresAt } = createPairCode();
    const url = pairUrl(code, addresses.find((a) => a === wanted) ?? addresses[0]);
    const svg = await QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
    return { url, svg, expiresAt, addresses };
  });

  /* ----------------------------------------------------------- websockets */

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  app.server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const reject = (line: string) => socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.on('error', () => {});
    if (!allowedHost(req.headers.host) || !sameOrigin(req)) return reject('403 Forbidden');
    if (req.url === '/ws') {
      if (!isLaptop(req)) return reject('403 Forbidden');
      return wss.handleUpgrade(req, socket, head, (ws) => connect(ws));
    }
    if (req.url === '/m/ws') {
      const device = phoneOf(req);
      if (!device) return reject('401 Unauthorized');
      return wss.handleUpgrade(req, socket, head, (ws) => connect(ws, device));
    }
    return reject('404 Not Found');
  });

  function connect(ws: WebSocket, device?: Device) {
    const s: Socket = { ws, deviceId: device?.id, alive: true };
    sockets.add(s);
    ws.on('pong', () => (s.alive = true));
    ws.on('error', () => {});
    ws.on('close', () => {
      sockets.delete(s);
      if (!s.deviceId) return;
      devices.touch(s.deviceId);
      toLaptop({ type: 'devices', devices: deviceList() });
    });
    ws.on('message', (data) => {
      if (!s.deviceId) return;
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (msg?.type === 'ack' && Array.isArray(msg.ids)) markDelivered(s.deviceId, msg.ids);
    });

    if (device) {
      devices.touch(device.id);
      toLaptop({ type: 'devices', devices: deviceList() });
      const items = history.list().filter((i) => visibleTo(i, device.id)).map(publicItem);
      send(s, { type: 'hello', items, devices: [], transfers: [], me: describe(device) });
    } else {
      const items = history.list().map(publicItem);
      send(s, { type: 'hello', items, devices: deviceList(), transfers: [...transfers.values()], dir });
    }
  }

  function markDelivered(deviceId: string, ids: string[]) {
    for (const id of ids) {
      const item = history.get(id);
      if (!item?.to.includes(deviceId) || item.delivered.includes(deviceId)) continue;
      item.delivered.push(deviceId);
      history.scheduleSave();
      toLaptop({ type: 'item', item: publicItem(item) });
    }
  }

  // A phone that locks or leaves the Wi-Fi never says goodbye, so ask.
  const heartbeat = setInterval(() => {
    for (const s of sockets) {
      if (!s.alive) {
        s.ws.terminate();
        continue;
      }
      s.alive = false;
      s.ws.ping();
      send(s, { type: 'ping' });
    }
  }, 10_000);

  // Picks up `opta unpair` from another terminal.
  let known = new Set(devices.list().map((d) => d.id));
  const watcher = setInterval(() => {
    const now = new Set(devices.list().map((d) => d.id));
    for (const id of known) if (!now.has(id)) dropDevice(id);
    known = now;
  }, 1000);

  await app.listen({ port, host: '0.0.0.0' });

  return {
    dir,
    createPairCode,
    pairUrl,
    close: async () => {
      clearInterval(heartbeat);
      clearInterval(watcher);
      for (const s of sockets) s.ws.close(1001);
      await app.close();
      history.flush();
    },
  };
}

/** Clear up partial uploads left by a crash. Recent ones may belong to another instance. */
function sweepParts(dir: string) {
  for (const name of fs.readdirSync(dir)) {
    if (!/^\.optaq-[0-9a-f]{12}\.part$/.test(name)) continue;
    const file = path.join(dir, name);
    if (Date.now() - fs.statSync(file).mtimeMs > 3_600_000) fs.rmSync(file, { force: true });
  }
}
