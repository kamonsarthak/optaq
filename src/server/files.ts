import fs from 'node:fs';
import { open, rename, rm, statfs } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyReply, FastifyRequest } from 'fastify';

/** Formats every browser can draw and that cannot carry scripts (so: no SVG). */
const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
};

export const imageType = (name: string) => IMAGE_TYPES[path.extname(name).toLowerCase()];

/** Types that are safe to hand straight to the default app. Anything else is shown in its folder. */
const OPENABLE = new Set(
  (
    '.png .jpg .jpeg .gif .webp .avif .bmp .heic .heif .tif .tiff .pdf .txt .md .csv .json .log .rtf ' +
    '.doc .docx .xls .xlsx .ppt .pptx .odt .ods .odp .pages .numbers .key .epub ' +
    '.mp3 .m4a .wav .flac .ogg .aac .mp4 .mov .m4v .webm .mkv .avi .zip .7z .rar .tar .gz'
  ).split(' '),
);
export const isOpenable = (name: string) => OPENABLE.has(path.extname(name).toLowerCase());

/** Turn whatever the sender called it into a name that is safe on every OS. */
export function safeName(raw: string): string {
  let name = raw
    .normalize('NFC')
    // Control characters, and the invisible ones used to disguise extensions.
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  if (!name || /^\.+$/.test(name)) name = 'file';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = `_${name}`;
  const ext = path.extname(name).slice(0, 20);
  let stem = name.slice(0, name.length - path.extname(name).length);
  while (Buffer.byteLength(stem + ext) > 200) stem = stem.slice(0, -1);
  return stem + ext;
}

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** Stream a request body to disk. Returns the final path once every byte has landed. */
export async function saveStream(
  body: Readable,
  dir: string,
  name: string,
  expected: number | undefined,
  onProgress: (received: number) => void,
): Promise<{ path: string; size: number }> {
  await fs.promises.mkdir(dir, { recursive: true });
  if (expected) {
    const disk = await statfs(dir).catch(() => undefined);
    if (disk && disk.bavail * disk.bsize < expected) throw new HttpError(507, 'Not enough free disk space');
  }

  const part = path.join(dir, `.optaq-${randomBytes(6).toString('hex')}.part`);
  let received = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _enc, done) {
      received += chunk.length;
      onProgress(received);
      done(null, chunk);
    },
  });

  try {
    await pipeline(body, meter, fs.createWriteStream(part, { flags: 'wx' }));
    if (expected !== undefined && received !== expected) throw new HttpError(400, 'The upload was cut short');
    const target = await claimPath(dir, name);
    await rename(part, target);
    return { path: target, size: received };
  } catch (err) {
    await rm(part, { force: true }).catch(() => {});
    if ((err as NodeJS.ErrnoException).code === 'ENOSPC') throw new HttpError(507, 'Not enough free disk space');
    throw err;
  }
}

/** Reserve "name", "name (1)", … by creating it, so parallel uploads never overwrite each other. */
async function claimPath(dir: string, name: string) {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 0; ; n++) {
    const target = path.join(dir, n ? `${stem} (${n})${ext}` : name);
    try {
      await (await open(target, 'wx')).close();
      return target;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
}

/** Serve a file with Range support, so big downloads can resume. */
export async function sendFile(req: FastifyRequest, reply: FastifyReply, file: string, name: string, inline: boolean) {
  const stat = await fs.promises.stat(file).catch(() => undefined);
  if (!stat?.isFile()) throw new HttpError(404, 'This file has been moved or deleted');

  const image = imageType(name);
  const ascii = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  reply.headers({
    'content-type': image ?? 'application/octet-stream',
    'content-disposition': `${inline && image ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${utf8}`,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600',
  });

  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start > end) return reply.code(416).header('content-range', `bytes */${stat.size}`).send();
    reply.code(206).headers({ 'content-range': `bytes ${start}-${end}/${stat.size}`, 'content-length': end - start + 1 });
    return reply.send(fs.createReadStream(file, { start, end }));
  }
  reply.header('content-length', stat.size);
  return reply.send(fs.createReadStream(file));
}
