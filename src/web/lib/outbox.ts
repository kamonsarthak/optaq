import { useSyncExternalStore } from 'react';
import type { Item, Kind } from '../../shared/types';
import { finalName, isImage, type Draft } from './drafts';
import { newId } from './format';

export interface Outgoing {
  id: string;
  batch: string;
  kind: Kind;
  text?: string;
  file?: File;
  thumb?: Promise<Blob | undefined>;
  name?: string;
  size?: number;
  preview?: string;
  to?: string;
  createdAt: number;
  status: 'queued' | 'sending' | 'sent' | 'failed';
  /** 0 to 1. */
  progress: number;
  error?: string;
  /** Failed because the laptop was out of reach, so it is sent again on reconnecting. */
  lost?: boolean;
}

const AT_ONCE = 2;
const UNSENT_KEY = 'optaq-unsent';

class LostConnection extends Error {}

/** Sends things one or two at a time and remembers what failed, so it can be retried. */
export class Outbox {
  private entries: Outgoing[] = [];
  private listeners = new Set<() => void>();
  private aborts = new Map<string, () => void>();
  private saved = '[]';

  constructor(private api: string) {
    // Text that never made it out survives a reload. Browsers don't allow that for picked files.
    try {
      this.saved = localStorage.getItem(UNSENT_KEY) ?? '[]';
      this.entries = (JSON.parse(this.saved) as Outgoing[]).map((e) => ({
        ...e,
        ...{ status: 'failed', progress: 0, lost: true, error: 'Not sent yet' },
      }));
    } catch {}
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  snapshot = () => this.entries;

  private set(entries: Outgoing[]) {
    this.entries = entries;
    this.saveUnsent();
    for (const fn of this.listeners) fn();
  }
  private patch(id: string, change: Partial<Outgoing>) {
    this.set(this.entries.map((e) => (e.id === id ? { ...e, ...change } : e)));
  }
  private saveUnsent() {
    const unsent = this.entries
      .filter((e) => e.kind === 'text' && e.status !== 'sent')
      .map(({ id, batch, kind, text, to, createdAt }) => ({ id, batch, kind, text, to, createdAt }));
    const json = JSON.stringify(unsent);
    if (json === this.saved) return;
    this.saved = json;
    try {
      localStorage.setItem(UNSENT_KEY, json);
    } catch {} // Full. It is still sent, just not remembered.
  }

  sendText(text: string, to?: string) {
    const id = newId();
    this.enqueue([{ id, batch: id, kind: 'text', text, to, createdAt: Date.now(), status: 'queued', progress: 0 }]);
  }

  sendFiles(drafts: Draft[], to?: string) {
    const batch = newId();
    this.enqueue(
      drafts.map((d) => ({
        ...{ id: d.id, batch, kind: isImage(d.file) ? 'image' : 'file', file: d.file, thumb: d.thumb, preview: d.preview },
        ...{ name: finalName(d), size: d.file.size, to, createdAt: Date.now(), status: 'queued', progress: 0 },
      })),
    );
  }

  retry(id: string) {
    // Same id: if the first try did get through, the server won't store it twice.
    this.patch(id, { status: 'queued', progress: 0, error: undefined, lost: undefined });
    this.pump();
  }

  /** Call when the laptop is back in reach. */
  resume() {
    for (const e of this.entries) if (e.status === 'failed' && e.lost) this.retry(e.id);
  }

  dismiss(id: string) {
    this.aborts.get(id)?.();
    const entry = this.entries.find((e) => e.id === id);
    if (entry?.preview) URL.revokeObjectURL(entry.preview);
    this.set(this.entries.filter((e) => e.id !== id));
    this.pump();
  }

  private enqueue(entries: Outgoing[]) {
    this.set([...entries.reverse(), ...this.entries]);
    this.pump();
  }

  private pump() {
    let busy = this.entries.filter((e) => e.status === 'sending').length;
    // Entries are newest first; send in the order they were added.
    for (const entry of [...this.entries].reverse()) {
      if (busy >= AT_ONCE) return;
      if (entry.status !== 'queued') continue;
      busy++;
      this.patch(entry.id, { status: 'sending' });
      void this.transmit(entry)
        .then(
          () => this.patch(entry.id, { status: 'sent', progress: 1, file: undefined, thumb: undefined }),
          (err: Error) => this.patch(entry.id, { status: 'failed', error: err.message, lost: err instanceof LostConnection }),
        )
        .finally(() => {
          this.aborts.delete(entry.id);
          this.pump();
        });
    }
  }

  private async transmit(entry: Outgoing): Promise<Item> {
    const stop = new AbortController();
    this.aborts.set(entry.id, () => stop.abort());

    const thumb = await entry.thumb;
    if (thumb) {
      if (!entry.preview) this.patch(entry.id, { preview: URL.createObjectURL(thumb) });
      // A preview is nice to have. Whatever goes wrong here, send the picture.
      await fetch(`${this.api}/items/${entry.id}/thumb`, {
        method: 'POST',
        headers: { 'content-type': 'image/jpeg' },
        body: thumb,
        signal: stop.signal,
      }).catch(() => {});
    }
    if (stop.signal.aborted) throw new Error('Cancelled');

    const query = new URLSearchParams({ id: entry.id, batch: entry.batch });
    if (entry.to) query.set('to', entry.to);
    if (entry.file) {
      query.set('name', entry.name!);
      query.set('mime', entry.file.type);
    }
    // fetch() can't report upload progress, XMLHttpRequest can.
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      stop.signal.addEventListener('abort', () => xhr.abort());
      xhr.open('POST', `${this.api}/${entry.file ? 'upload' : 'text'}?${query}`);
      xhr.setRequestHeader('content-type', entry.file ? 'application/octet-stream' : 'application/json');
      let last = 0;
      xhr.upload.onprogress = (e) => {
        const now = performance.now();
        if (!e.total || now - last < 80) return;
        last = now;
        this.patch(entry.id, { progress: e.loaded / e.total });
      };
      xhr.onload = () => {
        let body: (Item & { error?: string }) | undefined;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {}
        if (xhr.status === 200 && body) resolve(body);
        else reject(new Error(body?.error ?? 'The laptop could not save this'));
      };
      xhr.onerror = () => reject(new LostConnection('Lost the connection'));
      xhr.onabort = () => reject(new Error('Cancelled'));
      xhr.send(entry.file ?? JSON.stringify({ id: entry.id, text: entry.text }));
    });
  }
}

export const useOutbox = (outbox: Outbox) => useSyncExternalStore(outbox.subscribe, outbox.snapshot);

/** Read files from a drop or paste. Folders can't be streamed, so they are reported instead. */
export function filesFrom(data: DataTransfer | null): { files: File[]; folders: number } {
  const files: File[] = [];
  let folders = 0;
  for (const entry of data?.items ?? []) {
    if (entry.kind !== 'file') continue;
    if (entry.webkitGetAsEntry?.()?.isDirectory) folders++;
    else {
      const file = entry.getAsFile();
      if (file) files.push(file);
    }
  }
  return { files, folders };
}
