import { useRef, useState } from 'react';
import { Send, Upload } from 'lucide-react';
import type { DeviceInfo } from '../../shared/types';
import type { useDrafts } from '../lib/drafts';
import type { Outbox } from '../lib/outbox';
import { FileTray } from '../ui/FileTray';
import { Button } from '../ui/parts';

interface Props {
  devices: DeviceInfo[];
  outbox: Outbox;
  files: ReturnType<typeof useDrafts>;
  onSent: () => void;
  dragging: boolean;
  /** A device id, or '' for every phone. */
  target: string;
  setTarget: (id: string) => void;
}

export function SendPanel({ devices, outbox, files, onSent, dragging, target, setTarget }: Props) {
  const [text, setText] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const to = target || undefined;
  const none = devices.length === 0;
  const count = files.drafts.length;
  const empty = !text.trim() && !count;

  const send = () => {
    if (none || empty) return;
    if (text.trim()) outbox.sendText(text, to);
    if (count) outbox.sendFiles(files.drafts, to);
    setText('');
    files.clear();
    onSent();
  };

  return (
    <section aria-labelledby="send-title" className="card p-4">
      <div className="mb-3 flex h-8 items-center gap-2 px-1">
        <h2 id="send-title" className="truncate text-lg font-bold tracking-tight">
          Send to {none ? 'your phone' : devices.length === 1 ? devices[0]!.name : ''}
        </h2>
        {devices.length > 1 && (
          <select
            aria-label="Send to"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="min-w-0 rounded-lg border border-line bg-card px-2 py-1 text-sm font-semibold"
          >
            <option value="">All phones</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <button
        type="button"
        disabled={none}
        onClick={() => picker.current?.click()}
        className={`press flex w-full flex-col items-center gap-1 rounded-xl border-[1.5px] border-dashed px-4 text-center disabled:opacity-60 ${
          count ? 'py-4' : 'py-8'
        } ${dragging ? 'scale-[1.02] border-brand bg-brand-wash text-brand-ink' : 'border-line bg-sunken/50 enabled:hover:border-brand/50'}`}
      >
        <Upload
          size={22}
          className={`text-brand-ink transition-transform duration-300 ${count ? '' : 'mb-2'} ${dragging ? '-translate-y-1' : ''}`}
        />
        <span className="font-semibold">{dragging ? 'Drop to add' : count ? 'Add more files' : 'Drop files here'}</span>
        {!count && <span className="text-sm text-soft">{none ? 'Pair a phone first' : 'or click to choose, or paste'}</span>}
      </button>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        data-testid="laptop-files"
        onChange={(e) => {
          files.add([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />

      <FileTray files={files} onSubmit={send} />

      <div className="mt-3 flex items-end gap-2 rounded-xl border border-line p-1.5 focus-within:border-brand">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
          rows={1}
          disabled={none}
          aria-label="Text to send"
          placeholder="Text or a link"
          className="field-sizing-content max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none placeholder:text-soft"
        />
        <Button variant="primary" onClick={send} disabled={none || empty}>
          <Send size={15} /> {count > 1 ? `Send ${count}` : 'Send'}
        </Button>
      </div>
    </section>
  );
}
