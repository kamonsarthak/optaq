export function bytes(n = 0) {
  if (n < 1000) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    n /= 1000;
    i++;
  } while (n >= 999.5 && i < units.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

export function when(time: number, now: number) {
  const s = Math.max(0, (now - time) / 1000);
  if (s < 45) return 'Just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  const date = new Date(time);
  const clock = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (date.toDateString() === new Date(now).toDateString()) return clock;
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${clock}`;
}

const URL_RE = /\bhttps?:\/\/[^\s<>"']+|\bwww\.[^\s<>"']+\.[^\s<>"']+/gi;

/** Split text into plain strings and links. Only http(s) ever becomes a link. */
export function linkify(text: string): (string | { href: string; label: string })[] {
  const out: (string | { href: string; label: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    let label = m[0].replace(/[.,;:!?]+$/, '');
    if (label.endsWith(')') && !label.includes('(')) label = label.slice(0, -1);
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push({ href: /^http/i.test(label) ? label : `https://${label}`, label });
    last = m.index + label.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function firstLink(text: string) {
  for (const part of linkify(text)) if (typeof part !== 'string') return part.href;
  return undefined;
}

/** crypto.randomUUID needs HTTPS, which a page on the local network doesn't have. */
export function newId() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
