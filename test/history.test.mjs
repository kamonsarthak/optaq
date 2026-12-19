import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { openTarget } from '../src/server/open.ts';
import { newId, postJson, startOptaq, until, upload } from './helpers.mjs';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

const hello = (url, headers) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(url.replace('http', 'ws'), { headers });
    ws.on('error', reject);
    ws.once('message', (d) => (ws.close(), resolve(JSON.parse(d))));
  });

const sendThumb = (url, id, body, headers = {}) =>
  fetch(`${url}/items/${id}/thumb`, { method: 'POST', headers: { 'content-type': 'image/jpeg', ...headers }, body });

test('both directions survive a restart, well past 200 items', async () => {
  const first = await startOptaq();
  const phone = await first.pair();
  const count = 260;
  for (let i = 0; i < count; i += 20)
    await Promise.all(
      Array.from({ length: 20 }, (_, n) =>
        (i + n) % 2
          ? postJson(`${first.phone}/m/api/text`, { id: newId(), text: `from phone ${i + n}` }, phone.headers)
          : postJson(`${first.laptop}/api/text`, { id: newId(), text: `from laptop ${i + n}` }),
      ),
    );
  // Wait for the write, then stop without warning, like closing the terminal window.
  const file = path.join(first.home, 'history.json');
  await until(() => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).length === count, 'saved history');
  await first.stop({ keep: true });

  const second = await startOptaq({ root: first.root });
  try {
    const laptop = await hello(`${second.laptop}/ws`);
    const mobile = await hello(`${second.phone}/m/ws`, phone.headers);
    for (const { items } of [laptop, mobile]) {
      assert.equal(items.length, count);
      assert.equal(items.filter((i) => i.from === 'laptop').length, count / 2);
    }
  } finally {
    await second.stop();
  }
});

test('previews are stored, private to the devices involved, and removed with the item', async () => {
  const app = await startOptaq();
  try {
    const [phone, other] = [await app.pair('One'), await app.pair('Two')];
    const id = newId();
    assert.equal((await sendThumb(`${app.phone}/m/api`, id, JPEG)).status, 401);
    assert.equal((await sendThumb(`${app.phone}/m/api`, id, '<svg onload=alert(1)>', phone.headers)).status, 400);
    assert.equal((await sendThumb(`${app.phone}/m/api`, id, Buffer.alloc(2_000_000, 0xff), phone.headers)).status, 413);
    assert.equal((await sendThumb(`${app.phone}/m/api`, '..%2F..%2Fdevices', JPEG, phone.headers)).status, 400);
    assert.equal((await sendThumb(`${app.phone}/m/api`, id, JPEG, phone.headers)).status, 200);
    const item = await (await upload(`${app.phone}/m/api/upload`, 'Beach day.jpg', 'full size', phone.headers, id)).json();
    assert.equal(item.thumb, true);

    const get = (headers) => fetch(`${app.phone}/m/api/items/${id}/thumb`, { headers });
    assert.deepEqual(Buffer.from(await (await get(phone.headers)).arrayBuffer()), JPEG);
    assert.equal((await get(other.headers)).status, 404);
    assert.equal((await sendThumb(`${app.phone}/m/api`, id, JPEG, other.headers)).status, 409);
    assert.equal((await fetch(`${app.laptop}/api/items/${id}/thumb`)).headers.get('content-type'), 'image/jpeg');

    const stored = path.join(app.home, 'thumbs', `${id}.jpg`);
    assert.ok(fs.existsSync(stored));
    await fetch(`${app.laptop}/api/items`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [id] }),
    });
    await until(() => !fs.existsSync(stored), 'preview removal');
    assert.ok(fs.existsSync(path.join(app.dir, 'Beach day.jpg')), 'the received file itself stays');
  } finally {
    await app.stop();
  }
});

test('old copies of sent files are cleared when they take up too much, but stay listed', async () => {
  const app = await startOptaq({ env: { OPTAQ_OUTBOX_BYTES: '2500' } });
  try {
    const phone = await app.pair();
    const ids = [];
    for (const name of ['a.bin', 'b.bin', 'c.bin'])
      ids.push((await (await upload(`${app.laptop}/api/upload`, name, Buffer.alloc(1000))).json()).id);
    const { items } = await hello(`${app.phone}/m/ws`, phone.headers);
    assert.deepEqual(items.map((i) => [i.name, Boolean(i.gone)]), [['c.bin', false], ['b.bin', false], ['a.bin', true]]);
    const status = async (id) => (await fetch(`${app.phone}/m/api/items/${id}/file`, { headers: phone.headers })).status;
    assert.deepEqual([await status(ids[0]), await status(ids[2])], [404, 200]);
    await until(() => fs.readdirSync(path.join(app.home, 'outbox')).length === 2, 'the copy to go');

    // A file bigger than the whole allowance must still reach the phone.
    const big = await (await upload(`${app.laptop}/api/upload`, 'big.bin', Buffer.alloc(9000))).json();
    assert.equal(await status(big.id), 200);
  } finally {
    await app.stop();
  }
});

// Auto-open, "Open" and the folder link all go through this one function.
test('opening something really starts it', { skip: process.platform !== 'win32' && 'uses a .cmd file' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optaq-open-'));
  const script = path.join(dir, "it's a [test], & more.cmd");
  const marker = path.join(dir, 'opened.txt');
  fs.writeFileSync(script, '@echo yes> "%~dp0opened.txt"\r\n');
  openTarget(script);
  await until(() => fs.existsSync(marker), 'the script to run', 30_000);
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
