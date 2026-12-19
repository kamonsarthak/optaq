import { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, Plus, Send, Smartphone, Unplug } from 'lucide-react';
import type { DeviceInfo, Item } from '../../shared/types';
import { useDrafts } from '../lib/drafts';
import { when } from '../lib/format';
import { useLive } from '../lib/live';
import { filesFrom, Outbox, useOutbox } from '../lib/outbox';
import { Paged, SideTabs, useSides } from '../ui/history';
import { Arrive, Button, IconButton, StatusDot, ThemeToggle, useNow, useToast, Wordmark } from '../ui/parts';
import { api } from './api';
import { FeedCard, PendingCard, TransferCard } from './cards';
import { Lightbox } from './Lightbox';
import { PairDialog, PairPanel } from './Pairing';
import { useRemoval } from './removal';
import { SendPanel } from './SendPanel';

const outbox = new Outbox('/api');

interface Group {
  key: string;
  items: Item[];
}

/** Images that were picked together become one card. */
function groupItems(items: Item[]): Group[] {
  const groups: Group[] = [];
  const albums = new Map<string, Group>();
  for (const item of items) {
    const album = item.kind === 'image' ? albums.get(item.batch) : undefined;
    if (album) {
      album.items.push(item);
      continue;
    }
    const group = { key: item.kind === 'image' ? `album-${item.batch}` : item.id, items: [item] };
    groups.push(group);
    if (item.kind === 'image') albums.set(item.batch, group);
  }
  return groups;
}

export function App() {
  const live = useLive('/ws');
  const entries = useOutbox(outbox);
  const now = useNow();
  const [toastView, toast] = useToast();
  const [pairing, setPairing] = useState(false);
  const [preview, setPreview] = useState<{ key: string; index: number }>();
  const [target, setTarget] = useState('');

  const drafts = useDrafts();
  const { hidden, remove } = useRemoval(toast);

  const { received, sent } = useMemo(() => {
    const visible = live.items.filter((i) => !hidden.has(i.id));
    return { received: visible.filter((i) => i.from !== 'laptop'), sent: visible.filter((i) => i.from === 'laptop') };
  }, [live.items, hidden]);
  const { side, show, unseen } = useSides(received, 'received');
  const feed = useMemo(() => groupItems(side === 'sent' ? sent : received), [side, sent, received]);
  // Once the server has an item, its own copy takes over.
  const pending = useMemo(() => {
    const known = new Set(live.items.map((i) => i.id));
    return side === 'sent' ? entries.filter((e) => e.status !== 'sent' && !known.has(e.id)) : [];
  }, [side, entries, live.items]);
  const transfers = side === 'received' ? live.transfers : [];
  const started = live.items.length > 0 || live.devices.length > 0;
  const paired = live.devices.length > 0;
  const to = live.devices.some((d) => d.id === target) ? target : '';
  const previewed = preview && feed.find((g) => g.key === preview.key);

  useEffect(() => {
    if (live.connected) outbox.resume();
  }, [live.connected]);

  const dragging = useDropAnywhere((data) => {
    const { files, folders } = filesFrom(data);
    if (!files.length && !folders) return false;
    if (!paired) toast('Pair a phone first');
    else if (folders) toast("Folders can't be sent. Zip it first.");
    if (paired && files.length) drafts.add(files);
    return true;
  });

  return (
    <div className="mx-auto max-w-[1120px] px-5 pb-20 sm:px-8">
      <header className="flex h-20 items-center gap-2 sm:gap-3">
        <Wordmark className="mt-1.5 mr-auto h-8" />
        {live.ready && !live.connected ? (
          <span className="flex items-center gap-2 text-sm font-medium text-coral-ink" role="status">
            <span className="size-2 rounded-full bg-coral" /> optaq has stopped
          </span>
        ) : (
          paired && <Devices devices={live.devices} now={now} toast={toast} />
        )}
        <Button onClick={() => setPairing(true)} aria-label="Pair new device">
          <Plus size={16} /> <span className="max-sm:hidden">Pair new device</span>
        </Button>
        <ThemeToggle />
      </header>

      {live.ready && (
        <main className="grid items-start gap-8 pt-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-10">
          <section aria-labelledby="feed-title" className="min-w-0 max-lg:order-2">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              {started ? (
                <>
                  <h1 id="feed-title" className="sr-only">
                    History
                  </h1>
                  <SideTabs side={side} onChange={show} unseen={unseen} />
                </>
              ) : (
                <h1 id="feed-title" className="text-[28px] leading-tight font-bold tracking-tight">
                  Scan to pair your phone
                </h1>
              )}
              {started && side === 'received' && (
                <button
                  type="button"
                  onClick={() => api.openFolder().catch((err: Error) => toast(err.message))}
                  className="press flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-soft hover:bg-sunken hover:text-ink"
                  title="Open this folder"
                >
                  <FolderOpen size={15} className="shrink-0" />
                  <span className="truncate">Saved to {live.dir}</span>
                </button>
              )}
            </div>

            <div id="history" key={side} className="fade">
              {pending.map((entry) => (
                <Arrive key={entry.id} id={entry.id}>
                  <div className="pb-3">
                    <PendingCard entry={entry} outbox={outbox} />
                  </div>
                </Arrive>
              ))}
              {transfers.map((t) => (
                <Arrive key={t.id} id={t.id}>
                  <div className="pb-3">
                    <TransferCard transfer={t} />
                  </div>
                </Arrive>
              ))}
              <Paged rows={feed}>
                {({ key, items }) => (
                  <Arrive key={key} id={items[0]!.id}>
                    <div className="pb-3">
                      <FeedCard
                        {...{ items, now, toast, devices: live.devices, onRemove: remove }}
                        onPreview={(index) => setPreview({ key, index })}
                      />
                    </div>
                  </Arrive>
                )}
              </Paged>

              {feed.length + transfers.length + pending.length === 0 && (
                <div className="card px-6 py-12">
                  {started ? (
                    <div className="flex flex-col items-center text-center">
                      <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-brand-wash text-brand-ink">
                        {side === 'sent' ? <Send size={24} /> : <Smartphone size={26} />}
                      </span>
                      <p className="text-lg font-semibold">{side === 'sent' ? 'Nothing sent yet' : 'Ready when you are'}</p>
                      <p className="mt-1 max-w-xs text-pretty text-soft">
                        {side === 'sent'
                          ? 'Drop a file or type in the box, and it goes to your phone.'
                          : 'Send a link, a photo or a file from your phone and it lands here.'}
                      </p>
                    </div>
                  ) : (
                    <PairPanel />
                  )}
                </div>
              )}
            </div>
          </section>

          <div className="lg:sticky lg:top-6 max-lg:order-1">
            <SendPanel
              devices={live.devices}
              files={drafts}
              onSent={() => show('sent')}
              {...{ outbox, dragging, target: to, setTarget }}
            />
          </div>
        </main>
      )}

      {pairing && <PairDialog devices={live.devices} onClose={() => setPairing(false)} />}
      {preview && previewed && (
        <Lightbox items={previewed.items} start={preview.index} onClose={() => setPreview(undefined)} toast={toast} />
      )}
      {toastView}
    </div>
  );
}

/** Accept drops and pastes on the whole page. `take` returns true if it used the data. */
function useDropAnywhere(take: (data: DataTransfer | null) => boolean) {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(take);
  latest.current = take;

  useEffect(() => {
    let depth = 0;
    const stop = new AbortController();
    const on = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) =>
      window.addEventListener(type, fn, { signal: stop.signal });
    const hasFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'));

    on('dragenter', (e) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    });
    on('dragleave', (e) => {
      if (!hasFiles(e) || --depth > 0) return;
      depth = 0;
      setDragging(false);
    });
    on('dragover', (e) => hasFiles(e) && e.preventDefault());
    on('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      latest.current(e.dataTransfer);
    });
    on('paste', (e) => {
      if (latest.current(e.clipboardData)) return e.preventDefault();
      if ((e.target as HTMLElement).closest?.('textarea, input')) return;
      // Pasted text goes in the box, ready to check and send.
      const text = e.clipboardData?.getData('text/plain');
      const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Text to send"]');
      if (!text || !field || field.disabled) return;
      e.preventDefault();
      field.focus();
      document.execCommand('insertText', false, text);
    });
    return () => stop.abort();
  }, []);

  return dragging;
}

function Devices({ devices, now, toast }: { devices: DeviceInfo[]; now: number; toast: (text: string) => void }) {
  const online = devices.filter((d) => d.online).length;
  const label =
    devices.length === 1 ? `${devices[0]!.name} ${online ? 'online' : 'offline'}` : `${online} of ${devices.length} online`;
  const unpair = (d: DeviceInfo) => {
    if (!confirm(`Unpair ${d.name}? It will need to scan a QR code to connect again.`)) return;
    api.unpair(d.id).catch((err: Error) => toast(err.message));
  };
  return (
    <>
      <button
        type="button"
        popoverTarget="devices"
        className="press flex h-9 items-center gap-2 rounded-xl px-3 text-sm font-medium hover:bg-sunken"
      >
        <StatusDot on={online > 0} /> {label}
      </button>
      <div
        id="devices"
        popover="auto"
        className="card pop fixed inset-auto top-16 right-[max(1.25rem,calc(50vw-528px))] m-0 w-72 p-2 text-ink shadow-xl!"
      >
        {devices.map((d) => (
          <div key={d.id} className="flex items-center gap-3 rounded-xl py-1.5 pr-1.5 pl-3">
            <StatusDot on={d.online} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{d.name}</p>
              <p className="text-[13px] text-soft">{d.online ? 'Online' : `Last seen ${when(d.lastSeen, now).toLowerCase()}`}</p>
            </div>
            <IconButton label={`Unpair ${d.name}`} onClick={() => unpair(d)}>
              <Unplug size={16} />
            </IconButton>
          </div>
        ))}
      </div>
    </>
  );
}
