import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { Item } from '../../shared/types';
import { Button } from './parts';

export type Side = 'received' | 'sent';

const TAB_KEY = 'optaq-tab';
const SEEN_KEY = 'optaq-seen';

/** Which list is showing, and how many received things haven't been looked at. Both survive a reload. */
export function useSides(received: Item[], initial: Side) {
  const [side, setSide] = useState<Side>(() => {
    const saved = localStorage.getItem(TAB_KEY);
    return saved === 'sent' || saved === 'received' ? saved : initial;
  });
  const [seen, setSeen] = useState(() => Number(localStorage.getItem(SEEN_KEY)) || 0);
  const newest = received.reduce((max, i) => Math.max(max, i.createdAt), 0);

  useEffect(() => {
    if (side !== 'received' || newest <= seen) return;
    localStorage.setItem(SEEN_KEY, String(newest));
    setSeen(newest);
  }, [side, newest, seen]);

  return {
    side,
    show(next: Side) {
      localStorage.setItem(TAB_KEY, next);
      setSide(next);
    },
    unseen: side === 'received' ? 0 : received.filter((i) => i.createdAt > seen).length,
  };
}

interface TabsProps {
  side: Side;
  onChange: (side: Side) => void;
  unseen: number;
  /** Thumb-sized and full width, for the phone. */
  big?: boolean;
}

export function SideTabs({ side, onChange, unseen, big }: TabsProps) {
  return (
    <div role="tablist" aria-label="History" className={`flex rounded-[14px] bg-sunken p-1 ${big ? 'w-full' : ''}`}>
      {(['received', 'sent'] as const).map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`tab-${id}`}
          aria-selected={side === id}
          aria-controls="history"
          onClick={() => onChange(id)}
          className={`press flex items-center justify-center gap-2 rounded-[10px] font-semibold ${
            big ? 'h-11 flex-1 text-base' : 'h-9 px-5 text-[15px]'
          } ${side === id ? 'bg-card text-ink shadow-sm' : 'text-soft hover:text-ink'}`}
        >
          {id === 'received' ? 'Received' : 'Sent'}
          {id === 'received' && unseen > 0 && (
            <span className="pop grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1.5 text-xs font-bold text-white tabular-nums">
              {unseen}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

const PAGE = 40;

/** Shows a long list a page at a time, so a long history doesn't slow the page down. */
export function Paged<T>({ rows, big, children }: { rows: T[]; big?: boolean; children: (row: T) => ReactNode }) {
  const [count, setCount] = useState(PAGE);
  return (
    <Fragment>
      {rows.slice(0, count).map(children)}
      {rows.length > count && (
        <Button size={big ? 'lg' : 'md'} className="mt-1 w-full" onClick={() => setCount(count + PAGE)}>
          Show older
        </Button>
      )}
    </Fragment>
  );
}
