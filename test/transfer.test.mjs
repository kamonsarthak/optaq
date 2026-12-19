import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { newId, postJson, startOptaq, until, upload } from './helpers.mjs';

let app;
let phone;
before(async () => {
  app = await startOptaq();
  phone = await app.pair();
});
after(() => app.stop());

function listen(url, headers) {
  const messages = [];
  const ws = new WebSocket(url.replace('http', 'ws'), { headers });
  ws.on('message', (d) => messages.push(JSON.parse(d)));
  return { ws, messages, next: (fn, what) => until(() => messages.find(fn), what) };
}

const parts = () => fs.readdirSync(app.dir).filter((f) => f.endsWith('.part'));

test('text goes both ways, live, with a delivery receipt', async () => {
  const laptop = listen(`${app.laptop}/ws`);
  await laptop.next((m) => m.type === 'hello', 'laptop hello');
  const mobile = listen(`${app.phone}/m/ws`, phone.headers);
  await mobile.next((m) => m.type === 'hello', 'phone hello');
  await laptop.next((m) => m.type === 'devices' && m.devices[0].online, 'phone online');

  await postJson(`${app.phone}/m/api/text`, { id: newId(), text: 'héllo 👋 https://example.com' }, phone.headers);
  await laptop.next((m) => m.item?.text === 'héllo 👋 https://example.com', 'text on the laptop');

  const id = newId();
  await postJson(`${app.laptop}/api/text`, { id, text: 'hi phone' });
  const got = await mobile.next((m) => m.item?.id === id, 'text on the phone');
  assert.deepEqual(got.item.delivered, []);
  mobile.ws.send(JSON.stringify({ type: 'ack', ids: [id] }));
  await laptop.next((m) => m.item?.id === id && m.item.delivered.includes(phone.device.id), 'receipt');

  mobile.ws.close();
  await until(() => laptop.messages.findLast((m) => m.type === 'devices')?.devices[0].online === false, 'phone offline');
  laptop.ws.close();
});

test('a large upload streams to disk intact with progress', async () => {
  const laptop = listen(`${app.laptop}/ws`);
  await laptop.next((m) => m.type === 'hello', 'hello');
  const chunk = randomBytes(1 << 20);
  const chunks = 300;
  const hash = createHash('sha256');
  for (let i = 0; i < chunks; i++) hash.update(chunk);

  const url = new URL(`${app.phone}/m/api/upload?${new URLSearchParams({ id: newId(), name: 'big.bin' })}`);
  const item = await new Promise((resolve, reject) => {
    const req = http.request(
      url,
      { method: 'POST', headers: { ...phone.headers, 'content-type': 'application/octet-stream', 'content-length': chunk.length * chunks } },
      (res) => res.setEncoding('utf8').on('data', (d) => resolve(JSON.parse(d))),
    );
    req.on('error', reject);
    let sent = 0;
    const write = () => {
      while (sent < chunks) if ((sent++, !req.write(chunk))) return req.once('drain', write);
      req.end();
    };
    write();
  });

  assert.equal(item.size, chunk.length * chunks);
  const saved = createHash('sha256');
  for await (const c of fs.createReadStream(path.join(app.dir, 'big.bin'))) saved.update(c);
  assert.equal(saved.digest('hex'), hash.digest('hex'));
  const progress = laptop.messages.filter((m) => m.type === 'transfer').map((m) => m.transfer.received);
  assert.ok(progress.length > 2, `saw ${progress.length} progress updates`);
  assert.ok(!('path' in item), 'the laptop path must stay private');
  assert.deepEqual(parts(), []);
  laptop.ws.close();
});

test('an interrupted upload leaves nothing behind, and a retry works', async () => {
  const laptop = listen(`${app.laptop}/ws`);
  await laptop.next((m) => m.type === 'hello', 'hello');
  const id = newId();
  const req = http.request(`${app.phone}/m/api/upload?${new URLSearchParams({ id, name: 'cut.bin' })}`, {
    method: 'POST',
    headers: { ...phone.headers, 'content-type': 'application/octet-stream', 'content-length': 50_000_000 },
  });
  req.on('error', () => {});
  req.write(randomBytes(5_000_000));
  await until(() => parts().length === 1, 'partial file');
  req.destroy();
  await laptop.next((m) => m.type === 'transfer-end' && m.id === id, 'transfer end');
  await until(() => parts().length === 0, 'cleanup');
  assert.ok(!fs.existsSync(path.join(app.dir, 'cut.bin')));

  assert.equal((await upload(`${app.phone}/m/api/upload`, 'cut.bin', 'whole', phone.headers, id)).status, 200);
  assert.equal(fs.readFileSync(path.join(app.dir, 'cut.bin'), 'utf8'), 'whole');
  laptop.ws.close();
});

test('retrying something that already arrived does not duplicate it', async () => {
  const id = newId();
  const first = await (await upload(`${app.phone}/m/api/upload`, 'once.txt', 'x', phone.headers, id)).json();
  const second = await (await upload(`${app.phone}/m/api/upload`, 'once.txt', 'x', phone.headers, id)).json();
  assert.deepEqual(second, first);
  assert.ok(!fs.existsSync(path.join(app.dir, 'once (1).txt')));
});

test('files with the same name never overwrite each other', async () => {
  const bodies = ['1', '2', '3', '4', '5'];
  await Promise.all(bodies.map((b) => upload(`${app.phone}/m/api/upload`, 'same.txt', b, phone.headers)));
  const names = ['same.txt', ...[1, 2, 3, 4].map((n) => `same (${n}).txt`)];
  assert.deepEqual(names.map((n) => fs.readFileSync(path.join(app.dir, n), 'utf8')).sort(), bodies);
});

test('downloads keep their name and can resume', async () => {
  const name = 'résumé "final" 100%.txt';
  const item = await (await upload(`${app.laptop}/api/upload`, name, '0123456789')).json();
  const url = `${app.phone}/m/api/items/${item.id}/file`;
  const whole = await fetch(url, { headers: phone.headers });
  assert.equal(await whole.text(), '0123456789');
  const encoded = /filename\*=UTF-8''(.+)$/.exec(whole.headers.get('content-disposition'))[1];
  assert.equal(decodeURIComponent(encoded), 'résumé _final_ 100%.txt');

  const get = (range) => fetch(url, { headers: { ...phone.headers, range } });
  const rest = await get('bytes=4-');
  assert.equal(rest.status, 206);
  assert.equal(rest.headers.get('content-range'), 'bytes 4-9/10');
  assert.equal(await rest.text(), '456789');
  assert.equal(await (await get('bytes=-3')).text(), '789');
  assert.equal((await get('bytes=99-')).status, 416);
});

test('empty files work', async () => {
  const item = await (await upload(`${app.phone}/m/api/upload`, 'empty.txt', '', phone.headers)).json();
  assert.equal(item.size, 0);
  const res = await fetch(`${app.laptop}/api/items/${item.id}/file`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '');
});

test('removing a received file from the list keeps it on disk', async () => {
  const item = await (await upload(`${app.phone}/m/api/upload`, 'keep.txt', 'x', phone.headers)).json();
  const del = await fetch(`${app.laptop}/api/items`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids: [item.id] }),
  });
  assert.equal(del.status, 200);
  assert.equal((await fetch(`${app.laptop}/api/items/${item.id}/file`)).status, 404);
  assert.ok(fs.existsSync(path.join(app.dir, 'keep.txt')));
});
