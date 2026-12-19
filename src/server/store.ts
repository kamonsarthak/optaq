import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import type { Item } from '../shared/types.js';

export const HOME = process.env.OPTAQ_HOME || path.join(os.homedir(), '.optaq');
export const OUTBOX = path.join(HOME, 'outbox');
const THUMBS = path.join(HOME, 'thumbs');
const DEVICES_FILE = path.join(HOME, 'devices.json');
const HISTORY_FILE = path.join(HOME, 'history.json');
const CONFIG_FILE = path.join(HOME, 'config.json');
const MAX_HISTORY = 5000;
/** Files sent from the laptop are copies. The oldest copies go once they take up this much. */
const MAX_OUTBOX_BYTES = Number(process.env.OPTAQ_OUTBOX_BYTES) || 5e9;

export const thumbPath = (id: string) => path.join(THUMBS, `${id}.jpg`);

export function ensureHome() {
  for (const dir of [OUTBOX, THUMBS]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

/** Write to a sibling file first so a crash never leaves half a file behind. */
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readJson<T>(file: string): T | undefined {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    // Keep the unreadable file around rather than overwriting it.
    fs.renameSync(file, `${file}.broken-${Date.now()}`);
    return undefined;
  }
}

export function readConfig(): { port?: number; dir?: string } {
  return readJson(CONFIG_FILE) ?? {};
}

/* ---------------------------------------------------------------- devices */

export interface Device {
  id: string;
  name: string;
  /** SHA-256 of the phone's secret. The secret itself only lives on the phone. */
  secretHash: string;
  pairedAt: number;
  lastSeen: number;
}

interface DevicesFile {
  laptopId: string;
  devices: Device[];
}

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');

/**
 * devices.json is the source of truth and is re-read whenever it changes, so
 * `opta unpair` in another terminal takes effect on a running server.
 */
export class DeviceStore {
  private data: DevicesFile = { laptopId: '', devices: [] };
  private mtime = -1;

  private refresh() {
    let mtime = 0;
    try {
      mtime = fs.statSync(DEVICES_FILE).mtimeMs;
    } catch {}
    if (mtime === this.mtime) return;
    this.data = readJson<DevicesFile>(DEVICES_FILE) ?? { laptopId: '', devices: [] };
    this.mtime = mtime;
  }

  private save() {
    writeJson(DEVICES_FILE, this.data);
    this.mtime = fs.statSync(DEVICES_FILE).mtimeMs;
  }

  get laptopId() {
    this.refresh();
    if (!this.data.laptopId) {
      this.data.laptopId = randomBytes(8).toString('hex');
      this.save();
    }
    return this.data.laptopId;
  }

  list(): Device[] {
    this.refresh();
    return this.data.devices;
  }

  get(id: string) {
    return this.list().find((d) => d.id === id);
  }

  findBySecret(secret: string) {
    const h = hash(secret);
    return this.list().find((d) => d.secretHash === h);
  }

  add(baseName: string): { device: Device; secret: string } {
    const taken = new Set(this.list().map((d) => d.name.toLowerCase()));
    const base = baseName.replace(/[^\p{L}\p{N} ._'()-]/gu, '').trim().slice(0, 40) || 'Phone';
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    const secret = randomBytes(32).toString('base64url');
    const now = Date.now();
    const device = { id: randomBytes(6).toString('hex'), name, secretHash: hash(secret), pairedAt: now, lastSeen: now };
    this.data.devices.push(device);
    this.save();
    return { device, secret };
  }

  touch(id: string) {
    const device = this.get(id);
    if (!device) return;
    device.lastSeen = Date.now();
    this.save();
  }

  remove(idOrName: string): Device | undefined {
    const key = idOrName.toLowerCase();
    const device = this.list().find((d) => d.id === key || d.name.toLowerCase() === key);
    if (!device) return undefined;
    this.data.devices = this.data.devices.filter((d) => d !== device);
    this.save();
    return device;
  }
}

/* ---------------------------------------------------------------- history */

export interface StoredItem extends Item {
  /** Where the file lives on this laptop. Never sent to a client. */
  path?: string;
}

export class History {
  private items: StoredItem[];
  private timer?: NodeJS.Timeout;

  constructor() {
    this.items = readJson<StoredItem[]>(HISTORY_FILE) ?? [];
    this.sweep();
  }

  list() {
    return this.items;
  }

  get(id: string) {
    return this.items.find((i) => i.id === id);
  }

  /** Returns the ids of old items that fell off the end, and items whose file copy was cleared. */
  add(item: StoredItem): { dropped: string[]; cleared: StoredItem[] } {
    this.items.unshift(item);
    const dropped = this.items.slice(MAX_HISTORY).map((i) => i.id);
    this.remove(dropped);
    const cleared = this.trimOutbox();
    this.scheduleSave();
    return { dropped, cleared };
  }

  /** Keeps the newest copies. What was sent stays in the history either way. */
  private trimOutbox(): StoredItem[] {
    const copies = this.items.filter((i) => i.from === 'laptop' && i.path);
    const cleared: StoredItem[] = [];
    let total = 0;
    copies.forEach((item, i) => {
      total += item.size ?? 0;
      if (i === 0 || total <= MAX_OUTBOX_BYTES) return;
      this.dropOutboxCopy(item);
      delete item.path;
      item.gone = true;
      cleared.push(item);
    });
    return cleared;
  }

  remove(ids: string[]) {
    if (!ids.length) return;
    const gone = new Set(ids);
    for (const item of this.items) {
      if (!gone.has(item.id)) continue;
      this.dropOutboxCopy(item);
      if (item.thumb) fs.rm(thumbPath(item.id), { force: true }, () => {});
    }
    this.items = this.items.filter((i) => !gone.has(i.id));
    this.scheduleSave();
  }

  scheduleSave() {
    this.timer ??= setTimeout(() => this.flush(), 300);
  }

  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    writeJson(HISTORY_FILE, this.items);
  }

  /** Files for the phone are temporary copies; files from the phone are the user's. */
  private dropOutboxCopy(item: StoredItem) {
    if (item.from !== 'laptop' || !item.path) return;
    if (path.dirname(item.path) !== OUTBOX) return;
    fs.rm(item.path, { force: true }, () => {});
  }

  /** Clears copies and previews that no item uses, such as those of a cancelled upload. */
  private sweep() {
    const used = new Set(this.items.flatMap((i) => [i.path, i.thumb && thumbPath(i.id)]));
    for (const dir of [OUTBOX, THUMBS])
      for (const name of fs.readdirSync(dir)) {
        const file = path.join(dir, name);
        if (!used.has(file)) fs.rm(file, { force: true }, () => {});
      }
  }
}
