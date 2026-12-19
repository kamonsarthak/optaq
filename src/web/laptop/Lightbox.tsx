import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { Item } from '../../shared/types';
import { bytes } from '../lib/format';
import { IconButton } from '../ui/parts';
import { fileUrl } from './api';
import { CopyImageButton, RevealButton } from './cards';

interface Props {
  items: Item[];
  start: number;
  onClose: () => void;
  toast: (text: string) => void;
}

export function Lightbox({ items, start, onClose, toast }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [position, setPosition] = useState(start);
  const index = Math.min(position, items.length - 1);
  const item = items[index]!;
  const many = items.length > 1;
  const step = (by: number) => setPosition((index + by + items.length) % items.length);
  const close = () => ref.current?.close();

  useEffect(() => ref.current?.showModal(), []);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onKeyDown={(e) => {
        if (many && e.key === 'ArrowLeft') step(-1);
        if (many && e.key === 'ArrowRight') step(1);
      }}
      aria-label={item.name}
      className="fade m-0 h-dvh max-h-none w-screen max-w-none bg-canvas p-0 text-ink"
    >
      <div className="flex h-full flex-col">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{item.name}</p>
            <p className="text-sm text-soft">
              {bytes(item.size)}
              {many && ` · ${index + 1} of ${items.length}`}
            </p>
          </div>
          <CopyImageButton item={item} toast={toast} />
          {item.from !== 'laptop' && <RevealButton item={item} toast={toast} />}
          <IconButton label="Close" onClick={close}>
            <X size={20} />
          </IconButton>
        </div>
        <div className="relative min-h-0 flex-1 p-6" onClick={(e) => e.target === e.currentTarget && close()}>
          <img
            key={item.id}
            src={fileUrl(item.id, true)}
            alt={item.name}
            className="pointer-events-none size-full object-contain"
          />
          {many && (
            <>
              <IconButton
                label="Previous image"
                onClick={() => step(-1)}
                className="absolute top-[calc(50%-22px)] left-4 size-11 border border-line bg-card"
              >
                <ChevronLeft size={22} />
              </IconButton>
              <IconButton
                label="Next image"
                onClick={() => step(1)}
                className="absolute top-[calc(50%-22px)] right-4 size-11 border border-line bg-card"
              >
                <ChevronRight size={22} />
              </IconButton>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
