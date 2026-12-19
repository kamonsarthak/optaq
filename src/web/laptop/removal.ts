import { useEffect, useRef, useState } from 'react';
import { UNDO_MS, type ToastAction } from '../ui/parts';
import { api } from './api';

/** Removing deletes an item on both devices, so nothing is deleted until the Undo has gone. */
export function useRemoval(toast: (text: string, action?: ToastAction) => void) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const waiting = useRef<{ ids: string[]; timer: ReturnType<typeof setTimeout> }>(undefined);

  const restore = (ids: string[]) => setHidden((all) => new Set([...all].filter((id) => !ids.includes(id))));
  const commit = () => {
    const job = waiting.current;
    if (!job) return;
    waiting.current = undefined;
    clearTimeout(job.timer);
    api.remove(job.ids).catch((err: Error) => {
      restore(job.ids);
      toast(err.message);
    });
  };

  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => {
    const leave = () => latest.current();
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, []);

  return {
    hidden,
    remove(ids: string[]) {
      commit();
      setHidden((all) => new Set([...all, ...ids]));
      waiting.current = { ids, timer: setTimeout(() => latest.current(), UNDO_MS) };
      toast('Removed from the history on both devices', {
        label: 'Undo',
        run() {
          clearTimeout(waiting.current?.timer);
          waiting.current = undefined;
          restore(ids);
        },
      });
    },
  };
}
