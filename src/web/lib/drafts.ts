import { useState } from 'react';
import { newId } from './format';

/** A file that was picked but not sent yet, so it can still be renamed. */
export interface Draft {
  id: string;
  file: File;
  /** The editable part of the name. */
  stem: string;
  /** ".jpg". Kept apart so a rename can't break the file type. */
  ext: string;
  thumb: Promise<Blob | undefined>;
  preview?: string;
}

export const isImage = (file: File) => /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(file.type);

export function splitName(name: string): [stem: string, ext: string] {
  const dot = name.lastIndexOf('.');
  return dot > 0 && name.length - dot <= 12 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/** An emptied name falls back to the original one. */
export function finalName({ file, stem, ext }: Draft) {
  let name = stem.trim();
  if (ext && name.toLowerCase().endsWith(ext.toLowerCase())) name = name.slice(0, -ext.length).trim();
  return name ? name + ext : file.name;
}

const THUMB_EDGE = 720;

async function drawThumb(file: File): Promise<Blob | undefined> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, THUMB_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff'; // JPEG has no transparency.
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? undefined), 'image/jpeg', 0.8));
  } catch {
    return undefined; // The picture is still sent, just without a preview.
  } finally {
    URL.revokeObjectURL(url);
  }
}

// One at a time: decoding many 50-megapixel photos at once can crash a phone's browser.
let line: Promise<unknown> = Promise.resolve();
function thumbnail(file: File): Promise<Blob | undefined> {
  const next = line.then(() => drawThumb(file));
  line = next;
  return next;
}

export function useDrafts() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  return {
    drafts,
    add(files: File[]) {
      const added = files.map((file): Draft => {
        const [stem, ext] = splitName(file.name);
        return { id: newId(), file, stem, ext, thumb: isImage(file) ? thumbnail(file) : Promise.resolve(undefined) };
      });
      setDrafts((all) => [...all, ...added]);
      for (const { id, thumb } of added)
        void thumb.then((blob) => {
          if (!blob) return;
          setDrafts((all) => all.map((d) => (d.id === id ? { ...d, preview: URL.createObjectURL(blob) } : d)));
        });
    },
    rename: (id: string, stem: string) => setDrafts((all) => all.map((d) => (d.id === id ? { ...d, stem } : d))),
    remove: (id: string) => setDrafts((all) => all.filter((d) => d.id !== id)),
    clear: () => setDrafts([]),
  };
}
