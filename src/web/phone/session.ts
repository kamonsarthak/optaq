const KEY = 'optaq-secret';

export type Session =
  | { state: 'connecting' }
  | { state: 'ready' }
  | { state: 'offline' }
  | { state: 'unpaired'; message?: string };

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (!/Android/.test(ua)) return 'Phone';
  // Chrome reports every phone as "K". Some other browsers still give the model.
  const model = /Android [\d.]+; ([^;)]+)/.exec(ua)?.[1]?.replace(/ Build.*/, '').trim();
  return model && model.length > 1 && !/^(Mobile|Tablet)$/.test(model) ? model : 'Android phone';
}

async function ping(origin: string, ms: number): Promise<string> {
  const res = await fetch(`${origin}/m/api/ping`, { cache: 'no-store', signal: AbortSignal.timeout(ms) });
  return ((await res.json()) as { id: string }).id;
}

/**
 * The QR code holds the laptop's IP address because every phone can open that.
 * But addresses change, and the browser ties storage to the address. So before
 * pairing, move to optaq.local if it leads to the same laptop.
 */
async function moveToStableAddress(): Promise<boolean> {
  if (!/^[\d.]+$/.test(location.hostname)) return false;
  const stable = `http://optaq.local${location.port && `:${location.port}`}`;
  try {
    const [here, there] = await Promise.all([ping('', 4000), ping(stable, 4000)]);
    if (here !== there) return false;
  } catch {
    return false;
  }
  location.replace(`${stable}/m/${location.hash}`);
  return true;
}

async function openSession(secret: string): Promise<'ok' | 'rejected' | 'offline'> {
  try {
    const res = await fetch('/m/api/session', { method: 'POST', headers: { authorization: `Bearer ${secret}` } });
    return res.ok ? 'ok' : res.status === 401 ? 'rejected' : 'offline';
  } catch {
    return 'offline';
  }
}

export const forget = () => localStorage.removeItem(KEY);

/** Store the pairing, and link the manifest that lets a home-screen icon carry it. */
function remember(secret: string) {
  localStorage.setItem(KEY, secret);
  if (document.querySelector('link[rel=manifest]')) return;
  const link = document.createElement('link');
  link.rel = 'manifest';
  link.crossOrigin = 'use-credentials';
  link.href = '/m/manifest.webmanifest';
  document.head.append(link);
}

export async function startSession(): Promise<Session> {
  const code = /pair=([\w-]+)/.exec(location.hash)?.[1];
  // Take secrets out of the address bar once they are no longer needed there.
  const tidy = () => history.replaceState(null, '', '/m/');

  // "k" comes from the home-screen icon, which starts with empty storage on iOS.
  const candidates = [localStorage.getItem(KEY), new URLSearchParams(location.search).get('k')];
  for (const secret of candidates) {
    if (!secret) continue;
    const result = await openSession(secret);
    if (result === 'offline') return { state: 'offline' };
    if (result === 'rejected') continue;
    remember(secret);
    tidy();
    return { state: 'ready' };
  }
  forget();

  if (!code) {
    tidy();
    return { state: 'unpaired' };
  }
  if (await moveToStableAddress()) return { state: 'connecting' };

  try {
    const res = await fetch('/m/api/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, name: deviceName() }),
    });
    const body = (await res.json()) as { secret?: string; error?: string };
    tidy();
    if (!body.secret) return { state: 'unpaired', message: body.error };
    remember(body.secret);
    return { state: 'ready' };
  } catch {
    return { state: 'offline' };
  }
}
