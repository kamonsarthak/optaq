import { useState } from 'react';
import { Check, Copy, ExternalLink, FolderSearch, RotateCw, X } from 'lucide-react';
import type { DeviceInfo, Item, Transfer } from '../../shared/types';
import { copyImage } from '../lib/clipboard';
import { bytes, firstLink, when } from '../lib/format';
import type { Outbox, Outgoing } from '../lib/outbox';
import {
  Button,
  buttonClass,
  CopyButton,
  FileIcon,
  IconButton,
  Progress,
  TextIcon,
  TextPreview,
  Thumb,
  Tick,
  useFlash,
} from '../ui/parts';
import { api, fileUrl, thumbUrl } from './api';

type Toast = (text: string) => void;

export function CopyImageButton({ item, toast, compact }: { item: Item; toast: Toast; compact?: boolean }) {
  const [done, flash] = useFlash();
  const copy = () =>
    copyImage(fileUrl(item.id, true)).then(flash, (err: Error) =>
      toast(err.name === 'NotAllowedError' ? 'Your browser blocked copying' : err.message),
    );
  const icon = done ? <Check size={16} /> : <Copy size={16} />;
  if (compact)
    return (
      <IconButton label="Copy image" onClick={copy} className="size-8 bg-card shadow-sm">
        {icon}
      </IconButton>
    );
  return (
    <Button onClick={copy}>
      {icon}
      {done ? 'Copied' : 'Copy image'}
    </Button>
  );
}

/** Received files are already saved, so the page helps to find them rather than download them again. */
export function RevealButton({ item, toast, compact }: { item: Item; toast: Toast; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const reveal = () => {
    setBusy(true);
    void api
      .reveal(item.id)
      .catch((err: Error) => toast(err.message))
      .finally(() => setBusy(false));
  };
  if (compact)
    return (
      <IconButton label="Show in folder" onClick={reveal} disabled={busy} className="size-8 bg-card shadow-sm">
        <FolderSearch size={16} />
      </IconButton>
    );
  return (
    <Button onClick={reveal} disabled={busy}>
      <FolderSearch size={16} /> Show in folder
    </Button>
  );
}

interface FeedCardProps {
  items: Item[];
  now: number;
  toast: Toast;
  devices: DeviceInfo[];
  onPreview: (index: number) => void;
  onRemove: (ids: string[]) => void;
}

function Delivery({ items, devices }: Pick<FeedCardProps, 'items' | 'devices'>) {
  const waiting = devices.filter((d) => items.some((i) => i.to.includes(d.id) && !i.delivered.includes(d.id)));
  return (
    <span className="ml-auto flex min-w-0 items-center gap-1.5 pl-3">
      {waiting.length ? (
        <span className="truncate">Waiting for {waiting.map((d) => d.name).join(', ')}</span>
      ) : (
        <>
          <Tick size={18} /> Delivered
        </>
      )}
    </span>
  );
}

export function FeedCard(props: FeedCardProps) {
  const { items, now, devices, toast, onRemove } = props;
  const item = items[0]!;
  const mine = item.from === 'laptop';
  const names = devices.filter((d) => item.to.includes(d.id)).map((d) => d.name);
  return (
    <article className="card group/card p-4 sm:p-5" data-side={mine ? 'sent' : 'received'}>
      <header className="mb-3 flex items-center text-sm text-soft">
        <span className="truncate font-semibold text-ink">{mine ? `To ${names.join(', ') || 'your phone'}` : item.fromName}</span>
        <span className="mx-1.5">·</span>
        <time className="shrink-0" dateTime={new Date(item.createdAt).toISOString()}>
          {when(item.createdAt, now)}
        </time>
        {mine && <Delivery items={items} devices={devices} />}
        <IconButton
          label="Remove from history"
          onClick={() => onRemove(items.map((i) => i.id))}
          className={`-my-1.5 -mr-1.5 size-8 opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 ${mine ? 'ml-1' : 'ml-auto'}`}
        >
          <X size={16} />
        </IconButton>
      </header>
      {item.kind === 'text' ? (
        <TextBody text={item.text!} toast={toast} />
      ) : item.kind === 'image' ? (
        <ImageBody {...props} />
      ) : (
        <FileBody item={item} toast={toast} />
      )}
    </article>
  );
}

function TextBody({ text, toast }: { text: string; toast: Toast }) {
  const link = firstLink(text);
  return (
    <>
      <TextPreview text={text} />
      <div className="mt-4 flex gap-2">
        <CopyButton text={text} onError={toast} />
        {link && (
          <a href={link} target="_blank" rel="noreferrer noopener" className={buttonClass()}>
            <ExternalLink size={16} /> Open
          </a>
        )}
      </div>
    </>
  );
}

function ImageBody({ items, toast, onPreview }: FeedCardProps) {
  const mine = items[0]!.from === 'laptop';
  if (items.length === 1) {
    const item = items[0]!;
    return (
      <>
        <button
          type="button"
          onClick={() => onPreview(0)}
          disabled={item.gone}
          aria-label={`Preview ${item.name}`}
          className="press block max-w-full overflow-hidden rounded-xl border border-line"
        >
          <Thumb src={thumbUrl(item)} name={item.name} className="max-h-80 min-h-24 max-w-full min-w-24" />
        </button>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {!item.gone && <CopyImageButton item={item} toast={toast} />}
          {!mine && <RevealButton item={item} toast={toast} />}
          <p className="ml-auto min-w-0 truncate pl-2 text-sm text-soft">
            {item.name} · {bytes(item.size)}
          </p>
        </div>
      </>
    );
  }
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {items.map((image, i) => (
          <div key={image.id} className="group/thumb relative">
            <button
              type="button"
              onClick={() => onPreview(i)}
              disabled={image.gone}
              aria-label={`Preview ${image.name}`}
              title={image.name}
              className="press block w-full overflow-hidden rounded-xl border border-line"
            >
              <Thumb src={thumbUrl(image)} name={image.name} className="aspect-square w-full" />
            </button>
            <div className="absolute right-2 bottom-2 flex gap-1.5 opacity-0 transition-opacity group-focus-within/thumb:opacity-100 group-hover/thumb:opacity-100 [@media(hover:none)]:opacity-100">
              {!image.gone && <CopyImageButton item={image} toast={toast} compact />}
              {!mine && <RevealButton item={image} toast={toast} compact />}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-sm text-soft">
        {items.length} images · {bytes(items.reduce((n, i) => n + (i.size ?? 0), 0))}
      </p>
    </>
  );
}

function FileBody({ item, toast }: { item: Item; toast: Toast }) {
  const open = () =>
    api.open(item.id).then(
      (res) => {
        if (!res.opened) toast('Shown in its folder. This type can run code, so only open it if you trust it.');
      },
      (err: Error) => toast(err.message),
    );
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <FileIcon name={item.name} />
      <div className="min-w-40 flex-1">
        <p className="font-semibold [overflow-wrap:anywhere]">{item.name}</p>
        <p className="text-sm text-soft">{bytes(item.size)}</p>
      </div>
      {item.from !== 'laptop' && (
        <div className="flex gap-2">
          <Button variant="soft" onClick={open}>
            <ExternalLink size={16} /> Open
          </Button>
          <RevealButton item={item} toast={toast} />
        </div>
      )}
    </div>
  );
}

export function TransferCard({ transfer }: { transfer: Transfer }) {
  const { name, size, received } = transfer;
  return (
    <article className="card flex items-center gap-4 p-4 sm:p-5">
      <FileIcon name={name} />
      <div className="min-w-0 flex-1">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <p className="truncate font-semibold">{name}</p>
          <p className="shrink-0 text-sm text-soft tabular-nums">
            {bytes(received)}
            {size > 0 && ` of ${bytes(size)}`}
          </p>
        </div>
        <Progress value={size ? received / size : 0} label={`Receiving ${name}`} />
      </div>
    </article>
  );
}

/** Something on its way to the phone. Once the server has it, a FeedCard takes over. */
export function PendingCard({ entry, outbox }: { entry: Outgoing; outbox: Outbox }) {
  const failed = entry.status === 'failed';
  return (
    <article className="card flex items-center gap-4 p-4 sm:p-5" data-status={entry.status}>
      {entry.kind === 'text' ? (
        <TextIcon className="size-11" />
      ) : entry.preview ? (
        <Thumb src={entry.preview} name={entry.name} className="size-11 rounded-xl" />
      ) : (
        <FileIcon name={entry.name} />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{entry.text?.slice(0, 200) ?? entry.name}</p>
        {failed ? (
          <p className="text-sm text-coral-ink">{entry.error}</p>
        ) : entry.kind === 'text' ? (
          <p className="text-sm text-soft">Sending</p>
        ) : (
          <div className="mt-2 flex items-center gap-3">
            <Progress value={entry.progress} label={`Sending ${entry.name}`} />
            <span className="shrink-0 text-sm text-soft">{bytes(entry.size)}</span>
          </div>
        )}
      </div>
      {failed && (
        <Button variant="soft" onClick={() => outbox.retry(entry.id)}>
          <RotateCw size={16} /> Retry
        </Button>
      )}
      <IconButton label={failed ? 'Dismiss' : 'Cancel'} className="-ml-2 size-8" onClick={() => outbox.dismiss(entry.id)}>
        <X size={16} />
      </IconButton>
    </article>
  );
}
