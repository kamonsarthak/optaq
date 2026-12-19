import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CLI = fileURLToPath(new URL('../dist/server/cli.js', import.meta.url));
/** The address optaq itself picks, read from its own QR link. */
export let LAN;

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

/** Runs the real CLI with its own home and download folders. Pass a root to start again with the same ones. */
export async function startOptaq({ root = fs.mkdtempSync(path.join(os.tmpdir(), 'optaq-test-')), env: extra } = {}) {
  const home = path.join(root, 'home');
  const dir = path.join(root, 'downloads');
  const port = await freePort();
  const env = { ...process.env, OPTAQ_HOME: home, ...extra };
  const child = spawn(process.execPath, [CLI, '--no-open', '--port', String(port), '--dir', dir], { env });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));

  const laptop = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 150) throw new Error(`optaq did not start:\n${output}`);
    if (await fetch(`${laptop}/m/api/ping`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  const { addresses } = await (await fetch(`${laptop}/api/pair-code`, { method: 'POST' })).json();
  LAN = addresses[0];
  // Going through the LAN address makes the server see a remote device.
  const phone = `http://${LAN ?? 'localhost'}:${port}`;

  return {
    ...{ root, home, dir, port, env, laptop, phone, output: () => output },
    async newCode() {
      const res = await fetch(`${laptop}/api/pair-code`, { method: 'POST' });
      return /#pair=(.+)$/.exec((await res.json()).url)[1];
    },
    async pair(name = 'Test phone') {
      const res = await postJson(`${phone}/m/api/pair`, { code: await this.newCode(), name });
      const { secret, device } = await res.json();
      return { secret, device, headers: { authorization: `Bearer ${secret}` } };
    },
    async stop({ keep = false } = {}) {
      const gone = new Promise((r) => child.once('exit', r));
      child.kill();
      await gone;
      if (keep) return;
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

export const postJson = (url, body, headers = {}) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

export const newId = () => crypto.randomUUID();

export function upload(url, name, body, headers = {}, id = newId()) {
  return fetch(`${url}?${new URLSearchParams({ id, name })}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', ...headers },
    body,
    duplex: 'half',
  });
}

export async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
