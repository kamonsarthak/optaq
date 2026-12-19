import type { Item, PairCode } from '../../shared/types';

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      keepalive: method === 'DELETE', // Finish a removal even if the page is closing.
    });
  } catch {
    throw new Error('optaq is not running. Start it again in your terminal.');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? 'Something went wrong');
  return data;
}

export const api = {
  pairCode: (address?: string) => call<PairCode>('POST', '/api/pair-code', { address }),
  open: (id: string) => call<{ opened: boolean }>('POST', `/api/items/${id}/open`),
  reveal: (id: string) => call('POST', `/api/items/${id}/reveal`),
  openFolder: () => call('POST', '/api/open-folder'),
  remove: (ids: string[]) => call('DELETE', '/api/items', { ids }),
  unpair: (id: string) => call('DELETE', `/api/devices/${id}`),
};

export const thumbUrl = (item: Item) => (item.thumb ? `/api/items/${item.id}/thumb` : fileUrl(item.id, true));
export const fileUrl = (id: string, inline = false) => `/api/items/${id}/file${inline ? '?inline' : ''}`;
