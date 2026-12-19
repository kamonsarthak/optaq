export async function copyText(text: string) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  // The phone page is plain HTTP, where the modern API is switched off.
  const area = document.createElement('textarea');
  area.value = text;
  area.readOnly = true;
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
  document.body.append(area);
  area.select();
  area.setSelectionRange(0, text.length);
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('Copy was blocked');
}

/** Clipboards only accept PNG, so other formats are redrawn first. */
export async function copyImage(url: string) {
  const png = async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error('This file has been moved or deleted');
    const blob = await res.blob();
    if (blob.type === 'image/png') return blob;
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not convert the image'))), 'image/png'),
    );
  };
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]);
}
