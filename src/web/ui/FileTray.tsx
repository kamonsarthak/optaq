import { X } from 'lucide-react';
import { splitName, type useDrafts } from '../lib/drafts';
import { bytes } from '../lib/format';
import { FileIcon, IconButton, Thumb } from './parts';

interface Props {
  files: ReturnType<typeof useDrafts>;
  onSubmit: () => void;
  /** Thumb-sized rows for the phone. */
  big?: boolean;
}

/** Picked files, waiting to be sent. Each name can be changed first. */
export function FileTray({ files, onSubmit, big }: Props) {
  if (!files.drafts.length) return null;
  const visual = big ? 'size-12 rounded-xl' : 'size-10 rounded-lg';
  return (
    <div className="fade mt-3">
      <p className="mb-1.5 px-1 text-sm text-soft">Rename before sending (optional)</p>
      <ul className={`-mx-1 space-y-2 overflow-y-auto px-1 py-0.5 ${big ? 'max-h-[38dvh]' : 'max-h-72'}`}>
        {files.drafts.map((d, i) => (
          <li key={d.id} className="flex items-center gap-2.5">
            {d.preview ? (
              <Thumb src={d.preview} name={d.file.name} className={visual} />
            ) : (
              <FileIcon name={d.file.name} className={visual} />
            )}
            <label
              className={`flex min-w-0 flex-1 items-center rounded-xl border border-line px-3 focus-within:border-brand ${big ? 'h-12' : 'h-10'}`}
              title={`${d.file.name} · ${bytes(d.file.size)}`}
            >
              <input
                value={d.stem}
                onChange={(e) => files.rename(d.id, e.target.value)}
                onFocus={(e) => e.target.select()}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  onSubmit();
                }}
                // On the laptop: drop, type a name, press Enter. On a phone this would pop up the keyboard.
                autoFocus={!big && i === 0}
                maxLength={150}
                enterKeyHint="send"
                autoComplete="off"
                aria-label={`Name for ${d.file.name}`}
                placeholder={splitName(d.file.name)[0]}
                // Under 16px, iOS zooms the page when a field gets focus.
                className={`min-w-0 flex-1 bg-transparent font-medium outline-none placeholder:text-soft ${big ? 'text-base' : 'text-sm'}`}
              />
              <span className="shrink-0 pl-1 text-sm text-soft">{d.ext}</span>
            </label>
            <IconButton
              label={`Don't send ${d.file.name}`}
              className={big ? 'size-11' : 'size-8'}
              onClick={() => files.remove(d.id)}
            >
              <X size={big ? 20 : 16} />
            </IconButton>
          </li>
        ))}
      </ul>
    </div>
  );
}
