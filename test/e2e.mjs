// Drives both pages in a real Chrome: the laptop UI, and the phone UI in a
// phone-sized window that connects over the LAN address like a phone would.
// The scenarios are independent, each with its own server, and run side by side.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { LAN, startOptaq, until } from './helpers.mjs';


const shots = fileURLToPath(new URL('./screenshots/', import.meta.url));
fs.mkdirSync(shots, { recursive: true });
const step = (name) => console.log(`✔ ${name}`);
const tab = (page, name) => page.getByRole('tab', { name });

/** A recognisable picture, made in the browser so no fixture is needed. */
const picture = async (page, hue, type = 'image/png') =>
  Buffer.from(
    await page.evaluate(
      ([hue, type]) => {
        const c = Object.assign(document.createElement('canvas'), { width: 1200, height: 900 });
        const g = c.getContext('2d');
        const fill = g.createLinearGradient(0, 0, 1200, 900);
        fill.addColorStop(0, `hsl(${hue} 80% 72%)`);
        fill.addColorStop(1, `hsl(${hue + 60} 70% 45%)`);
        g.fillStyle = fill;
        g.fillRect(0, 0, 1200, 900);
        g.fillStyle = '#fff8';
        g.beginPath();
        g.arc(850, 300, 140, 0, 7);
        g.fill();
        return c.toDataURL(type).split(',')[1];
      },
      [hue, type],
    ),
    'base64',
  );

/** A laptop and a phone that were just paired by opening the QR link. */
async function pairUp({ app, open }) {
  const laptop = await open({ viewport: { width: 1280, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await laptop.goto(app.laptop);
  await laptop.getByRole('heading', { name: 'Scan to pair your phone' }).waitFor();
  const link = await until(() => laptop.getByTestId('qr').getAttribute('data-url'), 'QR code');

  await laptop.screenshot({ path: `${shots}laptop-1-first-run.png` });

  const phone = await open({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  await phone.goto(link);
  await phone.getByText('Connected', { exact: true }).waitFor();
  await laptop.getByText('iPhone online').waitFor();
  assert.ok(!phone.url().includes('pair='), 'the code leaves the address bar');
  assert.equal(new URL(phone.url()).hostname, 'optaq.local', 'the phone moves to the address that never changes');
  const box = phone.getByRole('textbox', { name: 'Text to send' });
  const sendButton = phone.getByRole('button', { name: 'Send', exact: true });
  return { laptop, phone, box, sendButton };
}

async function transfers(world) {
  const { app } = world;
  const { laptop, phone, box, sendButton } = await pairUp(world);
  await phone.screenshot({ path: `${shots}phone-1-paired.png` });
  await laptop.screenshot({ path: `${shots}laptop-2-paired.png` });
  step('scanning the link pairs the phone');

  await phone.reload();
  await phone.getByText('Connected', { exact: true }).waitFor();
  step('reloading reconnects without a QR code');

  // --- phone to laptop
  assert.ok(await sendButton.isDisabled());
  await box.fill('Table for six is booked, Friday 8pm. Menu: https://example.com/menu');
  await sendButton.tap();
  await laptop.locator('article', { hasText: 'Table for six' }).waitFor();
  await phone.locator('article[data-status=sent]', { hasText: 'Table for six' }).waitFor();
  await laptop.getByRole('button', { name: 'Copy', exact: true }).click();
  assert.match(await laptop.evaluate(() => navigator.clipboard.readText()), /^Table for six/);
  assert.equal(await laptop.getByRole('link', { name: 'Open' }).getAttribute('href'), 'https://example.com/menu');
  step('text arrives, copies and links');

  const photos = [];
  for (let i = 0; i < 4; i++)
    photos.push({ name: `IMG_204${i}.jpg`, mimeType: 'image/jpeg', buffer: await picture(laptop, i * 70 + 10, 'image/jpeg') });
  await phone.getByTestId('photos').setInputFiles(photos);
  await until(() => phone.locator('li img').count().then((n) => n === 4), 'previews before sending');
  await phone.getByRole('textbox', { name: 'Name for IMG_2040.jpg' }).fill('Beach at sunset');
  await phone.getByRole('textbox', { name: 'Name for IMG_2041.jpg' }).fill('');
  await phone.screenshot({ path: `${shots}phone-7-naming.png` });
  await phone.getByRole('button', { name: 'Send 4 files' }).tap();
  const album = laptop.locator('article', { hasText: '4 images' });
  await album.waitFor();
  await until(() => album.locator('img').evaluateAll((all) => all.length === 4 && all.every((i) => i.naturalWidth)), 'thumbnails');
  const sources = await album.locator('img').evaluateAll((all) => all.map((i) => i.getAttribute('src')));
  assert.ok(sources.every((s) => s.endsWith('/thumb')), 'lists use small previews');
  await phone.locator('article[data-status=sent]', { hasText: 'Beach at sunset.jpg' }).waitFor();
  assert.ok(fs.readFileSync(path.join(app.dir, 'Beach at sunset.jpg')).equals(photos[0].buffer), 'the original is saved under its new name');
  assert.ok(fs.existsSync(path.join(app.dir, 'IMG_2041.jpg')), 'an emptied name falls back to the original');
  step('four photos become one album, and can be named first');

  await album.getByRole('button', { name: /Preview/ }).first().click();
  const preview = laptop.getByRole('dialog');
  await preview.getByRole('button', { name: 'Copy image' }).click();
  await preview.getByRole('button', { name: 'Copied' }).waitFor();
  const types = await laptop.evaluate(async () => (await navigator.clipboard.read())[0].types);
  assert.ok(types.includes('image/png'));
  await laptop.keyboard.press('ArrowRight');
  await preview.getByText('2 of 4').waitFor();
  await laptop.waitForTimeout(300);
  await laptop.screenshot({ path: `${shots}laptop-3-preview.png` });
  await laptop.keyboard.press('Escape');
  await preview.waitFor({ state: 'detached' });
  step('preview opens, steps and copies');

  const files = ['Invoice March.pdf', 'Budget.xlsx', 'Pitch deck.pptx', 'site-backup.zip'].map((name, i) => ({
    name,
    mimeType: '',
    buffer: Buffer.alloc(90_000 * (i + 1), i),
  }));
  await phone.getByTestId('files').setInputFiles([...files, { name: 'mistake.txt', mimeType: '', buffer: Buffer.from('no') }]);
  await phone.getByRole('button', { name: "Don't send mistake.txt" }).tap();
  await phone.getByRole('button', { name: 'Send 4 files' }).tap();
  for (const f of files) await laptop.locator('article', { hasText: f.name }).waitFor();
  await laptop.locator('article', { hasText: 'Invoice March.pdf' }).getByRole('button', { name: 'Show in folder' }).waitFor();
  assert.equal(await laptop.getByText('Download', { exact: true }).count(), 0, 'nothing already saved is offered as a download');
  assert.ok(!fs.existsSync(path.join(app.dir, 'mistake.txt')));
  assert.ok(fs.readFileSync(path.join(app.dir, 'Invoice March.pdf')).equals(files[0].buffer));
  step('files arrive and are simply saved');

  // --- laptop to phone
  await laptop.getByRole('textbox', { name: 'Text to send' }).fill('Gate changed to B14');
  await laptop.keyboard.press('Enter');
  assert.equal(await tab(laptop, 'Sent').getAttribute('aria-selected'), 'true', 'sending shows the Sent list');
  await tab(phone, /Received\s*1/).waitFor();
  await phone.screenshot({ path: `${shots}phone-8-unseen.png` });
  await tab(phone, 'Received').tap();
  const note = phone.locator('article[data-from=laptop]', { hasText: 'Gate changed' });
  await note.waitFor();
  await note.getByRole('button', { name: 'Copy' }).tap();
  await note.getByRole('button', { name: 'Copied' }).waitFor();
  await laptop.getByText('Delivered').first().waitFor();

  const pass = await picture(laptop, 250);
  await laptop.evaluate((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'Boarding pass.png', { type: 'image/png' }));
    for (const type of ['dragenter', 'dragover']) window.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
    window.droppable = data;
  }, [...pass]);
  await laptop.getByText('Drop to add').waitFor();
  await laptop.evaluate(() => window.dispatchEvent(new DragEvent('drop', { dataTransfer: window.droppable, cancelable: true })));
  const naming = laptop.getByRole('textbox', { name: 'Name for Boarding pass.png' });
  await until(() => naming.evaluate((e) => e === document.activeElement), 'the name field to be ready for typing');
  await laptop.screenshot({ path: `${shots}laptop-8-naming.png` });
  await laptop.keyboard.type('Flight to Goa');
  await laptop.keyboard.press('Enter');
  const card = phone.locator('article[data-from=laptop]', { hasText: 'Flight to Goa.png' });
  await card.waitFor();
  const [onPhone] = await Promise.all([phone.waitForEvent('download'), card.getByRole('link', { name: 'Save to phone' }).tap()]);
  assert.equal(onPhone.suggestedFilename(), 'Flight to Goa.png');
  assert.ok(fs.readFileSync(await onPhone.path()).equals(pass));
  step('text and a dropped image reach the phone and download');

  await laptop.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['pasted'], 'pasted.txt', { type: 'text/plain' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true }));
  });
  await laptop.getByRole('button', { name: 'Send', exact: true }).click();
  await phone.locator('article[data-from=laptop]', { hasText: 'pasted.txt' }).waitFor();
  step('pasting a file on the laptop sends it');

  // --- history
  const budget = laptop.locator('article', { hasText: 'Budget.xlsx' });
  await tab(laptop, 'Received').click();
  const removeBudget = async () => {
    await budget.hover();
    await budget.getByRole('button', { name: 'Remove from history' }).click();
    await budget.waitFor({ state: 'detached' });
  };
  await removeBudget();
  await laptop.getByRole('button', { name: 'Undo' }).click();
  await budget.waitFor();
  await removeBudget();
  await laptop.reload(); // Leaving the page makes the removal final.
  await laptop.locator('article', { hasText: 'Table for six' }).waitFor();
  assert.equal(await budget.count(), 0);
  await phone.locator('article', { hasText: 'Budget.xlsx' }).waitFor({ state: 'detached' });
  await tab(laptop, 'Sent').click();
  for (const text of ['Gate changed', 'Flight to Goa.png', 'pasted.txt']) await laptop.locator('article[data-side=sent]', { hasText: text }).waitFor();
  assert.equal(await laptop.locator('article[data-side=received]').count(), 0);
  await laptop.waitForTimeout(300);
  await laptop.screenshot({ path: `${shots}laptop-9-sent.png`, fullPage: true });
  await laptop.reload();
  await laptop.locator('article[data-side=sent]', { hasText: 'Gate changed' }).waitFor();
  await tab(laptop, 'Received').click();
  step('history keeps both directions, and a removal can be undone');

  // --- look and feel
  await laptop.waitForTimeout(600);
  await laptop.screenshot({ path: `${shots}laptop-5-feed.png`, fullPage: true });
  await phone.screenshot({ path: `${shots}phone-4-feed.png`, fullPage: true });
  await tab(phone, 'Received').tap();
  await phone.waitForTimeout(300);
  await phone.screenshot({ path: `${shots}phone-9-received.png`, fullPage: true });
  for (const page of [laptop, phone]) {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.ok(!wide, 'nothing scrolls sideways');
  }
  const small = await phone.locator('button:visible, a:visible').evaluateAll((all) =>
    all.filter((e) => !e.closest('p') && e.getBoundingClientRect().height < 44).map((e) => e.textContent || e.ariaLabel),
  );
  assert.deepEqual(small, [], 'every phone control is at least 44px tall');
  await laptop.emulateMedia({ colorScheme: 'dark' });
  await laptop.locator('html.dark').waitFor();
  await laptop.waitForTimeout(400);
  await laptop.screenshot({ path: `${shots}laptop-6-dark.png` });
  await laptop.getByRole('button', { name: 'Use light theme' }).click();
  await laptop.locator('html:not(.dark)').waitFor();
  await phone.getByRole('button', { name: 'Use dark theme' }).tap();
  await phone.waitForTimeout(400);
  await phone.screenshot({ path: `${shots}phone-5-dark.png` });
  step('themes follow the system and can be overridden');
}

async function resilience(world) {
  const { app, problems, open } = world;
  const { laptop, phone, box, sendButton } = await pairUp(world);
  // --- progress, failure and retry
  const slow = await phone.context().newCDPSession(phone);
  const throttle = (up) =>
    slow.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: up });
  await throttle(2_500_000);
  // A real file: handing Playwright 9 MB of bytes freezes the page for seconds.
  const video = path.join(app.root, 'Holiday.mov');
  fs.writeFileSync(video, Buffer.alloc(9_000_000, 7));
  await phone.getByTestId('files').setInputFiles(video);
  await tab(laptop, 'Received').click();
  await phone.getByRole('button', { name: 'Send 1 file' }).tap();
  await phone.getByText(/Sending · [2-6]\d% of 9.0 MB/).waitFor();
  await Promise.all([
    phone.screenshot({ path: `${shots}phone-2-sending.png` }),
    laptop.screenshot({ path: `${shots}laptop-4-receiving.png` }),
  ]);
  await laptop.locator('article', { hasText: 'Holiday.mov' }).getByRole('button', { name: 'Open' }).waitFor({ timeout: 20_000 });
  await throttle(-1);
  step('progress shows on both sides');

  const ignored = problems.length;
  await phone.context().setOffline(true);
  await box.fill('Sent from the lift');
  await sendButton.tap();
  const failed = phone.locator('article[data-status=failed]', { hasText: 'Sent from the lift' });
  await failed.waitFor();
  await phone.screenshot({ path: `${shots}phone-3-failed.png` });
  await phone.context().setOffline(false);
  await failed.getByRole('button', { name: 'Retry' }).tap();
  await laptop.locator('article', { hasText: 'Sent from the lift' }).waitFor();
  problems.length = ignored; // Being offline logs network errors on purpose.
  step('a failed send can be retried');

  // Text that was never sent is kept across a reload and goes out by itself.
  await phone.evaluate(() =>
    localStorage.setItem('optaq-unsent', JSON.stringify([{ id: 'unsent-0001', batch: 'unsent-0001', kind: 'text', text: 'Kept for later', createdAt: 1 }])),
  );
  await box.fill('half a thought');
  await phone.reload();
  await laptop.locator('article', { hasText: 'Kept for later' }).waitFor();
  await until(() => phone.evaluate(() => localStorage.getItem('optaq-unsent') === '[]'), 'the unsent list to empty');
  assert.equal(await box.inputValue(), 'half a thought');
  await box.fill('');
  step('unsent text survives a reload');

  // A phone that slept: the clock jumped and the old socket is dead without saying so.
  await phone.getByText('Connected', { exact: true }).waitFor();
  const socket = phone.waitForEvent('websocket');
  await phone.evaluate(() => {
    const real = Date.now;
    Date.now = () => real() + 60_000;
    document.dispatchEvent(new Event('visibilitychange'));
    Date.now = real;
  });
  await socket;
  await phone.getByText('Connected', { exact: true }).waitFor();
  step('waking the phone reconnects at once');

  // --- home screen: iOS opens the icon with empty storage
  const manifest = await phone.evaluate(async () => {
    const { href, crossOrigin } = document.querySelector('link[rel=manifest]');
    return (await fetch(href, { credentials: crossOrigin === 'use-credentials' ? 'include' : 'omit' })).json();
  });
  const icon = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await icon.goto(new URL(manifest.start_url, phone.url()).href);
  await icon.getByText('Connected', { exact: true }).waitFor();
  assert.ok(!icon.url().includes('k='), 'the secret leaves the address bar');
  await icon.context().close();
  step('the home-screen icon opens already paired');

  // --- unpair
  laptop.once('dialog', (d) => d.accept());
  await laptop.getByRole('button', { name: /iPhone online/ }).click();
  await laptop.waitForTimeout(300);
  await laptop.screenshot({ path: `${shots}laptop-7-devices.png` });
  await laptop.getByRole('button', { name: 'Unpair iPhone' }).click();
  await phone.getByText('This phone was unpaired on the laptop.').waitFor();
  await phone.screenshot({ path: `${shots}phone-6-unpaired.png` });
  step('unpairing signs the phone out at once');
}

async function run(app, scenario) {
  const problems = [];
  const contexts = [];
  const open = async (options) => {
    const context = await browser.newContext({ acceptDownloads: true, colorScheme: 'light', ...options });
    contexts.push(context);
    context.setDefaultTimeout(15_000);
    const page = await context.newPage();
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
    return page;
  };
  try {
    await scenario({ app, open, problems });
    assert.deepEqual(problems, [], 'no errors in either page');
    step(`no page errors (${scenario.name})`);
  } catch (err) {
    for (const context of contexts)
      for (const page of context.pages())
        await page.screenshot({ path: `${shots}failure-${scenario.name}-${page.viewportSize().width}.png` }).catch(() => {});
    console.error(`✖ ${scenario.name}\n`, problems.join('\n'), '\n', app.output());
    throw err;
  } finally {
    await Promise.all(contexts.map((c) => c.close().catch(() => {})));
    await app.stop();
  }
}

const apps = await Promise.all([startOptaq(), startOptaq()]);
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL ?? 'chrome',
  // Phones look optaq.local up over mDNS (covered in cli.test.mjs). Desktop
  // Chrome is slow and flaky at that, so give it the answer.
  args: [`--host-resolver-rules=MAP optaq.local ${LAN}`],
});
const results = await Promise.allSettled([run(apps[0], transfers), run(apps[1], resilience)]);
await browser.close();
for (const r of results) if (r.status === 'rejected') console.error(r.reason);
process.exitCode = results.some((r) => r.status === 'rejected') ? 1 : 0;
