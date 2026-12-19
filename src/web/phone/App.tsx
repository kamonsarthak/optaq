import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Download, ExternalLink, Images, Laptop, Paperclip, QrCode, RotateCw, Send, Share, X } from 'lucide-react';
import type { Item } from '../../shared/types';
import { useDrafts } from '../lib/drafts';
import { bytes, firstLink, when } from '../lib/format';
import { useLive } from '../lib/live';
import { filesFrom, Outbox, useOutbox, type Outgoing } from '../lib/outbox';
import { FileTray } from '../ui/FileTray';
import { Paged, SideTabs, useSides } from '../ui/history';
import {
  Arrive,
  Button,
  buttonClass,
  CopyButton,
  FileIcon,
  IconButton,
  Progress,
  StatusDot,
  TextIcon,
  TextPreview,
  ThemeToggle,
  Thumb,
  Tick,
  useNow,
  useToast,
  Wordmark,
} from '../ui/parts';
import { forget, startSession, type Session } from './session';

const outbox = new Outbox('/m/api');
const fileUrl = (id: string, inline = false) => `/m/api/items/${id}/file${inline ? '?inline' : ''}`;
/** Without a preview, only small pictures are worth loading just to fill a tiny square. */
const thumbUrl = (item: Item) => {
  if (item.thumb) return `/m/api/items/${item.id}/thumb`;
  return !item.gone && (item.size ?? 0) < 1_000_000 ? fileUrl(item.id, true) : undefined;
};
const DRAFT_KEY = 'optaq-draft';

export function App() {
  const [session, setSession] = useState<Session>({ state: 'connecting' });
  const start = useCallback(() => void startSession().then(setSession), []);

  useEffect(() => {
    start();
    // Scanning a new code while this page is open only changes the "#".
    const rescan = () => location.hash.includes('pair=') && start();
    window.addEventListener('hashchange', rescan);
    return () => window.removeEventListener('hashchange', rescan);
  }, [start]);

  useEffect(() => {
    if (session.state !== 'offline') return;
    const t = setTimeout(start, 3000);
    return () => clearTimeout(t);
  }, [session, start]);

  if (session.state !== 'ready') return <Waiting session={session} />;
  return (
    <Home
      onUnpaired={() => {
        forget();
        setSession({ state: 'unpaired', message: 'This phone was unpaired on the laptop.' });
      }}
    />
  );
}

function Waiting({ session }: { session: Session }) {
  const { state } = session;
  return (
    <div className="flex min-h-dvh flex-col px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-10">
      <Wordmark className="h-7 self-start" />
      <div className="fade m-auto flex max-w-xs flex-col items-center text-center" key={state}>
        <span className="mb-5 grid size-16 place-items-center rounded-2xl bg-brand-wash text-brand-ink">
          {state === 'unpaired' ? <QrCode size={30} /> : <Laptop size={30} />}
        </span>
        <h1 className="text-2xl font-bold tracking-tight">
          {state === 'connecting' ? 'Connecting…' : state === 'offline' ? "Can't find your laptop" : 'Scan the QR code'}
        </h1>
        {state === 'offline' && (
          <p className="mt-2 text-pretty text-soft">
            Check that both are on the same Wi-Fi and that <b className="font-semibold text-ink">opta</b> is running. This page keeps
            trying.
          </p>
        )}
        {state === 'unpaired' && (
          <p className="mt-2 text-pretty text-soft">
            {session.message ?? "This phone isn't paired yet."} Click <b className="font-semibold text-ink">Pair new device</b> on the
            laptop, then point your camera at the code.
          </p>
        )}
      </div>
    </div>
  );
}

function Home({ onUnpaired }: { onUnpaired: () => void }) {
  const live = useLive('/m/ws', onUnpaired);
  const entries = useOutbox(outbox);
  const now = useNow();
  const [toastView, toast] = useToast();
  // Phones drop background tabs to save memory, so what was typed is kept.
  const [text, setText] = useState(() => localStorage.getItem(DRAFT_KEY) ?? '');
  const picked = useDrafts();
  const count = picked.drafts.length;
  const empty = !text.trim() && !count;
  const photos = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      if (text) localStorage.setItem(DRAFT_KEY, text);
      else localStorage.removeItem(DRAFT_KEY);
    } catch {}
  }, [text]);
  useEffect(() => {
    if (live.connected) outbox.resume();
  }, [live.connected]);

  const received = useMemo(() => live.items.filter((i) => i.from === 'laptop'), [live.items]);
  const { side, show, unseen } = useSides(received, 'sent');

  const send = () => {
    if (empty) return;
    if (text.trim()) outbox.sendText(text);
    if (count) outbox.sendFiles(picked.drafts);
    setText('');
    picked.clear();
    show('sent');
  };
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    picked.add([...(e.target.files ?? [])]);
    e.target.value = '';
  };

  // What the laptop hasn't confirmed yet stays on top, whatever the phone's clock says.
  const sent = useMemo(() => {
    const local = new Map(entries.map((e) => [e.id, e]));
    const known = new Set(live.items.map((i) => i.id));
    const pending = entries.filter((e) => !known.has(e.id) && (e.status !== 'sent' || !live.connected));
    return [
      ...pending.map((entry) => ({ id: entry.id, entry, item: undefined })),
      ...live.items.filter((i) => i.from !== 'laptop').map((item) => ({ id: item.id, entry: local.get(item.id), item })),
    ];
  }, [entries, live.items, live.connected]);

  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col px-4 pt-[env(safe-area-inset-top)] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <header className="flex h-16 items-center">
        <Wordmark className="mt-1 h-7" />
        <span className="ml-auto flex items-center gap-2 text-sm font-medium text-soft" role="status">
          <StatusDot on={live.connected} />
          {live.connected ? 'Connected' : live.ready ? 'Reconnecting…' : 'Connecting…'}
        </span>
        <ThemeToggle className="-mr-2 ml-1 size-11" />
      </header>

      <section aria-label="Send to laptop" className="card p-3">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const pasted = filesFrom(e.clipboardData).files;
            if (!pasted.length) return;
            e.preventDefault();
            picked.add(pasted);
          }}
          aria-label="Text to send"
          placeholder="Type or paste anything"
          className={`block w-full resize-none bg-transparent px-2 py-1.5 text-[17px] leading-relaxed outline-none placeholder:text-soft ${
            count ? 'h-16' : 'h-[24dvh] max-h-72 min-h-32'
          }`}
        />
        <FileTray files={picked} onSubmit={send} big />
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button size="lg" onClick={() => photos.current?.click()}>
            <Images size={20} className="text-sky-ink" /> Photos
          </Button>
          <Button size="lg" onClick={() => files.current?.click()}>
            <Paperclip size={20} className="text-coral-ink" /> Files
          </Button>
        </div>
        <button
          type="button"
          onClick={send}
          disabled={empty}
          className="press mt-2 flex h-14 w-full items-center justify-center gap-2.5 rounded-[14px] bg-brand text-lg font-bold text-white disabled:bg-sunken disabled:text-soft"
        >
          <Send size={20} /> {count ? `Send ${count} ${count === 1 ? 'file' : 'files'}` : 'Send'}
        </button>
        <input ref={photos} type="file" accept="image/*,video/*" multiple hidden onChange={pick} data-testid="photos" />
        <input ref={files} type="file" multiple hidden onChange={pick} data-testid="files" />
      </section>

      {live.items.length > 0 && <HomeScreenTip />}

      {(live.ready || sent.length > 0) && (
        <section aria-label="History" className="mt-6">
          <SideTabs side={side} onChange={show} unseen={unseen} big />
          <div id="history" key={side} className="fade mt-4">
            {side === 'received' ? (
              <Paged rows={received} big>
                {(item) => (
                  <Arrive key={item.id} id={item.id}>
                    <div className="pb-2.5">
                      <FromLaptop item={item} now={now} toast={toast} />
                    </div>
                  </Arrive>
                )}
              </Paged>
            ) : (
              <Paged rows={sent} big>
                {({ id, entry, item }) => (
                  <Arrive key={id} id={id}>
                    <div className="pb-2.5">
                      <Sent item={item} entry={entry} now={now} />
                    </div>
                  </Arrive>
                )}
              </Paged>
            )}
            {!(side === 'received' ? received : sent).length && (
              <p className="mx-auto max-w-60 py-8 text-center text-pretty text-soft">
                {side === 'received' ? 'What you send from your laptop shows up here.' : 'What you send to your laptop shows up here.'}
              </p>
            )}
          </div>
        </section>
      )}
      {toastView}
    </div>
  );
}

function Visual({ kind, name, src }: { kind: Item['kind']; name?: string; src?: string }) {
  if (kind === 'text') return <TextIcon className="size-12" />;
  if (kind === 'image' && src) return <Thumb src={src} name={name} className="size-12 rounded-xl" />;
  return <FileIcon name={name} className="size-12" />;
}

function Sent({ item, entry, now }: { item?: Item; entry?: Outgoing; now: number }) {
  const it = (item ?? entry)!;
  const status = item ? 'sent' : entry!.status;

  let sub: ReactNode;
  if (status === 'failed') sub = <span className="text-coral-ink">Failed. {entry!.error}</span>;
  else if (status === 'queued') sub = 'Waiting';
  else if (status === 'sent') sub = `Sent · ${when(it.createdAt, now)}`;
  else if (it.kind === 'text') sub = 'Sending';
  else sub = `Sending · ${Math.round(entry!.progress * 100)}% of ${bytes(it.size)}`;

  return (
    <article className="card p-3" data-status={status}>
      <div className="flex items-center gap-3">
        <Visual kind={it.kind} name={it.name} src={entry?.preview ?? (item && thumbUrl(item))} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{it.text?.slice(0, 200) ?? it.name}</p>
          <p className="text-sm text-soft tabular-nums">{sub}</p>
        </div>
        {status === 'sent' && (
          <span className="mr-1.5">
            <Tick size={24} />
          </span>
        )}
        {status === 'failed' && (
          <Button variant="soft" size="lg" onClick={() => outbox.retry(it.id)}>
            <RotateCw size={18} /> Retry
          </Button>
        )}
        {status !== 'sent' && (
          <IconButton
            label={status === 'failed' ? 'Dismiss' : 'Cancel'}
            className="size-11"
            onClick={() => outbox.dismiss(it.id)}
          >
            <X size={20} />
          </IconButton>
        )}
      </div>
      {status === 'sending' && it.kind !== 'text' && (
        <div className="mt-3">
          <Progress value={entry!.progress} label={`Sending ${it.name}`} />
        </div>
      )}
    </article>
  );
}

function FromLaptop({ item, now, toast }: { item: Item; now: number; toast: (text: string) => void }) {
  const link = item.text && firstLink(item.text);
  return (
    <article className="card p-3" data-from="laptop">
      {item.kind === 'text' ? (
        <>
          <div className="px-1">
            <TextPreview text={item.text!} />
            <p className="mt-1 text-sm text-soft">{when(item.createdAt, now)}</p>
          </div>
          <div className="mt-3 flex gap-2 [&>*]:flex-1">
            <CopyButton text={item.text!} size="lg" onError={toast} />
            {link && (
              <a href={link} target="_blank" rel="noreferrer noopener" className={buttonClass('outline', 'lg')}>
                <ExternalLink size={18} /> Open
              </a>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <Visual kind={item.kind} name={item.name} src={thumbUrl(item)} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{item.name}</p>
              <p className="text-sm text-soft">
                {bytes(item.size)} · {when(item.createdAt, now)}
              </p>
            </div>
          </div>
          {item.gone ? (
            <p className="mt-2 px-1 text-sm text-soft">The laptop cleared this file to save space. Send it again to get it back.</p>
          ) : (
            <a href={fileUrl(item.id)} download={item.name} className={`${buttonClass('soft', 'lg')} mt-3 w-full`}>
              <Download size={18} /> Save to phone
            </a>
          )}
        </>
      )}
    </article>
  );
}

const TIP_KEY = 'optaq-tip-done';

function HomeScreenTip() {
  const [done, setDone] = useState(
    () =>
      localStorage.getItem(TIP_KEY) === '1' ||
      navigator.standalone === true ||
      matchMedia('(display-mode: standalone)').matches,
  );
  if (done) return null;
  const ios = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  return (
    <div className="fade mt-3 flex items-center gap-3 rounded-2xl border border-line py-1.5 pr-1.5 pl-4 text-sm text-soft">
      <Share size={18} className="shrink-0 text-brand-ink" />
      <p className="flex-1 text-pretty">
        Keep optaq handy: {ios ? 'tap Share, then Add to Home Screen.' : 'open the browser menu, then Add to Home screen.'}
      </p>
      <IconButton
        label="Dismiss tip"
        className="size-11"
        onClick={() => {
          localStorage.setItem(TIP_KEY, '1');
          setDone(true);
        }}
      >
        <X size={18} />
      </IconButton>
    </div>
  );
}
