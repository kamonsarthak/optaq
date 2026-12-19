import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { LAN, newId, postJson, startOptaq, upload } from './helpers.mjs';

let app;
before(async () => (app = await startOptaq()));
after(() => app.stop());

/** fetch() won't let a caller forge Host, so use the raw client. */
const raw = (headers, url = '/m/api/ping', method = 'GET') =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: app.port, path: url, method, headers }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end();
  });

const wsResult = (url, headers) =>
  new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.on('open', () => (ws.close(), resolve('open')));
    ws.on('unexpected-response', (_req, res) => (res.resume(), resolve(res.statusCode)));
    ws.on('error', () => resolve('error'));
  });

test('unpaired phones are rejected everywhere', async () => {
  const wrong = { authorization: 'Bearer nope' };
  for (const headers of [{}, wrong]) {
    assert.equal((await postJson(`${app.phone}/m/api/session`, {}, headers)).status, 401);
    assert.equal((await postJson(`${app.phone}/m/api/text`, { id: newId(), text: 'x' }, headers)).status, 401);
    assert.equal((await upload(`${app.phone}/m/api/upload`, 'a.txt', 'x', headers)).status, 401);
    assert.equal((await fetch(`${app.phone}/m/api/items/whatever/file`, { headers })).status, 401);
    assert.equal(await wsResult(`${app.phone.replace('http', 'ws')}/m/ws`, headers), 401);
  }
  assert.deepEqual(fs.readdirSync(app.dir), []);
});

test('a pairing code works once, and a made-up one never does', async () => {
  const code = await app.newCode();
  assert.equal((await postJson(`${app.phone}/m/api/pair`, { code: 'made-up' })).status, 403);
  assert.equal((await postJson(`${app.phone}/m/api/pair`, { code })).status, 200);
  assert.equal((await postJson(`${app.phone}/m/api/pair`, { code })).status, 403);
});

test('the secret itself is never written to disk', async () => {
  const { secret, device } = await app.pair('Disk check');
  const saved = fs.readFileSync(path.join(app.home, 'devices.json'), 'utf8');
  assert.ok(saved.includes(device.id));
  assert.ok(!saved.includes(secret));
  assert.ok(secret.length >= 43);
});

test('the laptop API is closed to other devices', async (t) => {
  if (!LAN) return t.skip('no network');
  const { headers } = await app.pair('Nosy phone');
  assert.equal((await fetch(`${app.phone}/api/pair-code`, { method: 'POST', headers })).status, 403);
  assert.equal(await wsResult(`${app.phone.replace('http', 'ws')}/ws`, headers), 403);
  const home = await fetch(`${app.phone}/`, { redirect: 'manual' });
  assert.equal(home.headers.get('location'), '/m/');
});

test('other websites and rebound host names are blocked', async () => {
  const host = `localhost:${app.port}`;
  assert.equal(await raw({ host }), 200);
  assert.equal(await raw({ host: `evil.example:${app.port}` }), 403);
  assert.equal(await raw({ host, origin: 'http://evil.example' }, '/api/pair-code', 'POST'), 403);
  assert.equal(await raw({ host, 'sec-fetch-site': 'cross-site' }, '/api/pair-code', 'POST'), 403);
  assert.equal(await raw({ host }, '/api/pair-code', 'POST'), 200);
  assert.equal(await wsResult(`ws://${host}/ws`, { origin: 'http://evil.example' }), 403);
  assert.equal(await wsResult(`ws://${host}/ws`, { origin: `http://${host}` }), 'open');
});

test('file names cannot escape the folder or break Windows', async () => {
  const { headers } = await app.pair('Odd names');
  const cases = {
    '../../evil.txt': '.._.._evil.txt',
    'C:\\Windows\\x.dll': 'C__Windows_x.dll',
    'CON.txt': '_CON.txt',
    'trailing. . ': 'trailing',
    '..': 'file',
    'photo\u202Egpj.exe': 'photogpj.exe',
  };
  for (const [name, expected] of Object.entries(cases)) {
    const res = await upload(`${app.phone}/m/api/upload`, name, 'x', headers);
    assert.equal((await res.json()).name, expected, name);
    assert.ok(fs.existsSync(path.join(app.dir, expected)), expected);
  }
  const long = await (await upload(`${app.phone}/m/api/upload`, `${'é'.repeat(400)}.pdf`, 'x', headers)).json();
  assert.match(long.name, /^é+\.pdf$/);
  assert.ok(!fs.existsSync(path.join(app.root, 'evil.txt')));
});

test('a received web page is downloaded, never run', async () => {
  const { headers } = await app.pair('Page');
  for (const name of ['page.html', 'drawing.svg']) {
    const item = await (await upload(`${app.phone}/m/api/upload`, name, '<script>1</script>', headers)).json();
    const res = await fetch(`${app.laptop}/api/items/${item.id}/file?inline`);
    assert.equal(res.headers.get('content-type'), 'application/octet-stream');
    assert.match(res.headers.get('content-disposition'), /^attachment/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('one phone cannot see what another sent or was sent', async () => {
  const a = await app.pair('Phone A');
  const b = await app.pair('Phone B');
  const fromA = await (await upload(`${app.phone}/m/api/upload`, 'a.txt', 'secret', a.headers)).json();
  const toA = newId();
  await postJson(`${app.laptop}/api/text?to=${a.device.id}`, { id: toA, text: 'for A only' });
  const seenBy = (headers) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`${app.phone.replace('http', 'ws')}/m/ws`, { headers });
      ws.on('message', (d) => (ws.close(), resolve(JSON.parse(d).items.map((i) => i.id))));
    });
  assert.deepEqual(await seenBy(a.headers), [toA, fromA.id]);
  assert.deepEqual(await seenBy(b.headers), []);
  assert.equal((await fetch(`${app.phone}/m/api/items/${fromA.id}/file`, { headers: b.headers })).status, 404);
  assert.equal((await fetch(`${app.phone}/m/api/items/${fromA.id}/file`, { headers: a.headers })).status, 200);
});
