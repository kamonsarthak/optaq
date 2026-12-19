import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { after, before, test } from 'node:test';
import mdns from 'multicast-dns';
import { WebSocket } from 'ws';
import { CLI, LAN, postJson, startOptaq, until } from './helpers.mjs';

let app;
before(async () => (app = await startOptaq()));
after(() => app.stop());

const run = (...args) =>
  new Promise((resolve) =>
    execFile(process.execPath, [CLI, ...args], { env: app.env }, (err, stdout, stderr) =>
      resolve({ code: err?.code ?? 0, out: stdout + stderr }),
    ),
  );

test('first run shows a QR code and the address', () => {
  assert.match(app.output(), /[▀▄█]{5}/);
  assert.match(app.output(), /\/m\/#pair=/);
  assert.match(app.output(), /optaq\.local/);
});

test('devices and unpair work while the server is running', async () => {
  const phone = await app.pair("Sam's iPhone");
  const second = await app.pair("Sam's iPhone");
  assert.equal(second.device.name, "Sam's iPhone 2");
  const list = await run('devices');
  assert.match(list.out, /Sam's iPhone /);
  assert.match(list.out, /Sam's iPhone 2/);

  const ws = new WebSocket(`${app.phone.replace('http', 'ws')}/m/ws`, { headers: phone.headers });
  const closed = new Promise((r) => ws.on('close', r));
  await new Promise((r) => ws.on('open', r));

  assert.match((await run('unpair', "sam's", 'iphone')).out, /Unpaired/);
  assert.equal(await closed, 4401);
  assert.equal((await postJson(`${app.phone}/m/api/session`, {}, phone.headers)).status, 401);
  assert.equal((await postJson(`${app.phone}/m/api/session`, {}, second.headers)).status, 200);
  assert.equal((await run('unpair', 'nobody')).code, 1);
});

test('a second start notices the first', async () => {
  const { code, out } = await run('--no-open', '--port', String(app.port));
  assert.equal(code, 0);
  assert.match(out, /already running/);
});

test('bad input gets a clear message', async () => {
  const results = await Promise.all([run('--port', 'abc'), run('frobnicate'), run('--nope'), run('--version'), run('--help')]);
  assert.deepEqual(results.map((r) => r.code), [1, 1, 1, 0, 0]);
  assert.match(results[0].out, /not a valid port/);
  assert.match(results[1].out, /Unknown command/);
  assert.match(results[3].out, /^\d+\.\d+\.\d+\s*$/);
  assert.match(results[4].out, /opta unpair <name>/);
});

test('optaq.local resolves to the LAN address only', async (t) => {
  if (!LAN) return t.skip('no network');
  const client = mdns({ interface: LAN, bind: '0.0.0.0' });
  const seen = new Set();
  client.on('response', (r) => {
    for (const a of [...r.answers, ...r.additionals]) if (a.name === 'optaq.local' && a.type === 'A') seen.add(a.data);
  });
  await until(() => {
    client.query('optaq.local', 'A');
    return seen.size;
  }, 'an mDNS answer');
  client.destroy();
  assert.deepEqual([...seen], [LAN]);
});
