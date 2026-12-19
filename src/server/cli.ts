#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import qrTerminal from 'qrcode-terminal';
import { advertise, lanAddresses, MDNS_HOST } from './network.js';
import { openTarget } from './open.js';
import { createServer } from './server.js';
import { DeviceStore, ensureHome, History, readConfig } from './store.js';

const DEFAULT_PORT = 7777;
const { version } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

const colour = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (colour ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = paint('1');
const dim = paint('2');
const purple = paint('1;38;5;99');
const green = paint('32');

const HELP = `
  ${purple('optaq')} ${dim(version)}
  Send text, images and files between your phone and laptop over local Wi-Fi.

  ${bold('Usage')}
    opta                    Start, and open the laptop page
    opta devices            List paired phones
    opta unpair <name>      Remove a paired phone

  ${bold('Options')}
    --port <number>         Port to use (default ${DEFAULT_PORT})
    --dir <path>            Where received files are saved (default ~/Downloads/optaq)
    --no-open               Don't open the browser
    -v, --version           Print the version
    -h, --help              Show this help
`;

function fail(message: string): never {
  console.error(`\n  ${message}\n`);
  process.exit(1);
}

function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        port: { type: 'string', short: 'p' },
        dir: { type: 'string', short: 'd' },
        'no-open': { type: 'boolean' },
        version: { type: 'boolean', short: 'v' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (err) {
    return fail(`${(err as Error).message.split('\n')[0]}\n  Run ${bold('opta --help')} to see the options.`);
  }
}

function ago(time: number) {
  const mins = Math.round((Date.now() - time) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
}

function listDevices() {
  const devices = new DeviceStore().list();
  if (!devices.length) return console.log(`\n  No paired phones yet. Run ${bold('opta')} and scan the QR code.\n`);
  const width = Math.max(...devices.map((d) => d.name.length));
  console.log();
  for (const d of devices) console.log(`  ${bold(d.name.padEnd(width))}   ${dim(`last seen ${ago(d.lastSeen)}`)}`);
  console.log();
}

function unpair(name: string) {
  if (!name) fail(`Which phone? Try ${bold('opta unpair <name>')}. ${bold('opta devices')} lists them.`);
  const device = new DeviceStore().remove(name);
  if (!device) fail(`No paired phone called "${name}". ${bold('opta devices')} lists them.`);
  console.log(`\n  ${green('✓')} Unpaired ${bold(device.name)}\n`);
}

async function alreadyRunning(port: number) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/m/api/ping`, { signal: AbortSignal.timeout(1500) });
    return ((await res.json()) as { app?: string }).app === 'optaq';
  } catch {
    return false;
  }
}

async function start(flags: { port?: string; dir?: string; 'no-open'?: boolean }) {
  const config = readConfig();
  const port = Number(flags.port ?? config.port ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`"${flags.port ?? config.port}" is not a valid port.`);
  const home = (p: string) => p.replace(/^~(?=$|[\\/])/, os.homedir());
  const dir = path.resolve(home(flags.dir ?? config.dir ?? path.join(os.homedir(), 'Downloads', 'optaq')));
  const laptopUrl = `http://localhost:${port}`;
  const launch = () => {
    if (!flags['no-open']) openTarget(laptopUrl);
  };

  if (await alreadyRunning(port)) {
    console.log(`\n  optaq is already running at ${bold(laptopUrl)}\n`);
    return launch();
  }

  const devices = new DeviceStore();
  const history = new History();
  let server: Awaited<ReturnType<typeof createServer>>;
  try {
    server = await createServer({
      ...{ port, dir, version, devices, history },
      onPaired: (d) => console.log(`  ${green('✓')} Paired with ${bold(d.name)}`),
    });
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException;
    if (code === 'EADDRINUSE') fail(`Port ${port} is used by another program. Try ${bold(`opta --port ${port + 1}`)}.`);
    if (code === 'EACCES') fail(`No permission: ${message}`);
    throw err;
  }
  const stopAdvertising = advertise(port);

  const showQr = (ttl?: number) => {
    if (!lanAddresses().length) return console.log(`  Connect this laptop to Wi-Fi to pair a phone.\n`);
    const url = server.pairUrl(server.createPairCode(ttl).code);
    console.log(`  ${bold('Scan this with your phone camera')} ${dim('(same Wi-Fi, works once)')}\n`);
    qrTerminal.generate(url, { small: true }, (qr) => console.log(qr.replace(/^/gm, '  ')));
    console.log(`  ${dim(url)}\n`);
  };

  const ip = lanAddresses()[0];
  console.log(`\n  ${purple('optaq')} ${dim(version)}\n`);
  console.log(`  Laptop   ${bold(laptopUrl)}`);
  console.log(`  Phone    ${bold(`http://${MDNS_HOST}:${port}`)}${ip ? dim(`  or  http://${ip}:${port}`) : ''}`);
  console.log(`  Saves to ${server.dir}\n`);
  if (!devices.list().length) showQr(60 * 60_000);
  if (process.stdin.isTTY) console.log(dim(`  p  pair a phone    o  open laptop page    q  quit\n`));
  launch();

  let stopping = false;
  const stop = async () => {
    if (stopping) process.exit(0);
    stopping = true;
    await Promise.all([stopAdvertising(), server.close()]);
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('SIGHUP', stop);

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', (key) => {
      const k = key.toString().toLowerCase();
      if (k === 'q' || k === '\u0003') void stop();
      else if (k === 'p') showQr();
      else if (k === 'o') openTarget(laptopUrl);
    });
  }
}

const { values, positionals } = readArgs();
const [command, ...rest] = positionals;
if (values.help) console.log(HELP);
else if (values.version) console.log(version);
else {
  ensureHome();
  if (!command || command === 'start') await start(values);
  else if (command === 'devices') listDevices();
  else if (command === 'unpair') unpair(rest.join(' '));
  else fail(`Unknown command "${command}". Run ${bold('opta --help')} to see what's available.`);
}
