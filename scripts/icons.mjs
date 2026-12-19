// Draws the PNG app icons from icon.svg. Run by hand after changing the logo.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dir = fileURLToPath(new URL('../src/web/public/icons/', import.meta.url));
const svg = fs.readFileSync(`${dir}icon.svg`, 'utf8');
// iOS and Android cut their own corners, so those icons need a full square.
const square = svg.replace('rx="16"', 'rx="0"');

const browser = await chromium.launch({ channel: 'chrome' });
for (const [name, size, source] of [
  ['icon-192', 192, svg],
  ['icon-512', 512, svg],
  ['maskable-512', 512, square],
  ['apple-touch-icon', 180, square],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${source}`);
  await page.screenshot({ path: `${dir}${name}.png`, omitBackground: true });
  await page.close();
}
await browser.close();
