/**
 * Charts read obs. Magic shows its market price. Empty obs is the only
 * "No price history yet".
 */
import assert from 'node:assert/strict';
import fs from 'fs';
import http from 'http';
import path from 'path';
import test from 'node:test';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../..', import.meta.url));
const chrome = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].find((item) => fs.existsSync(item));

test('live history charts and Magic tiles follow the permitted sources', async () => {
  const live = await fetch('https://raw.githubusercontent.com/TheOverseer-GameDev/card-deals/main/data.js').then((res) => res.text());
  const data = JSON.parse(live.slice('window.D='.length).replace(/;$/, ''));
  assert.equal(data.mtg.cards.length, 17);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.endsWith('/data.js')) {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
      res.end(live);
      return;
    }
    const pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const file = path.join(root, pathname);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('missing'); return;
    }
    const ext = path.extname(file);
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html', '.png': 'image/png', '.woff2': 'font/woff2' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': type });
    res.end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })).newPage();
  await page.route('**/h/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/emptyid.json')) {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ obs: {}, raw: [], p9: [], p10: [] }) });
      return;
    }
    const remote = 'https://raw.githubusercontent.com/TheOverseer-GameDev/card-deals/main' + url.pathname;
    const res = await fetch(remote);
    await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() });
  });
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator('#intro-skip').click({ timeout: 4000 }).catch(() => {});
    await page.locator('#games button[data-g="mtg"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#v-mtg.on .c').length === 17);
    const name = (await page.locator('#v-mtg .nm').first().innerText()).trim();
    const shown = data.mtg.cards.find((card) => card.name === name);
    const tile = await page.locator('#v-mtg .c').first().innerText();
    const market = shown.mkt.usd * data.fx.rate;
    const shownCad = market >= 1000 ? Math.round(market).toLocaleString() : market.toFixed(market < 100 ? 2 : 0);
    assert.match(tile, /Market/);
    assert.match(tile, /PSA 9\n–/);
    assert.match(tile, new RegExp('C\\$' + shownCad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.doesNotMatch(tile, /PriceCharting/);
    await page.locator('#v-mtg .c', { hasText: 'Savannah' }).first().click();
    await page.waitForFunction(() => {
      const note = document.querySelector('#detail .h0');
      return note && /Market price \(Scryfall\)/.test(note.textContent) && !/No price history yet/.test(document.querySelector('#detail').innerText);
    });
    const magicNote = await page.locator('#detail .h0').innerText();
    assert.match(magicNote, /Market price \(Scryfall\)/);
    assert.match(magicNote, /Lowest eBay listing/);
    assert.doesNotMatch(await page.locator('#detail').innerText(), /PriceCharting/);
    await page.locator('#detail-close').click();
    await page.locator('#games button[data-g="ygo"]').click();
    await page.locator('#v-ygo .c').first().click();
    await page.waitForFunction(() => /Archived raw \(to Nov 2026\)/.test(document.querySelector('#detail .h0')?.textContent || ''));
    const ygoNote = await page.locator('#detail .h0').innerText();
    assert.match(ygoNote, /Lowest eBay listing/);
    assert.match(ygoNote, /Archived raw \(to Nov 2026\)/);
    assert.doesNotMatch(ygoNote, /PriceCharting/);
    const empty = await page.evaluate(() => {
      window.D.mtg.cards.push({ name: 'Empty History', id: 'emptyid', raw: null, mkt: null, p9: null, p10: null });
      window.CardShell.open('mtg', window.D.mtg.cards.length - 1);
      return true;
    });
    assert.equal(empty, true);
    await page.waitForFunction(() => document.querySelector('#detail')?.innerText.includes('No price history yet'));
  } finally {
    await browser.close();
    server.close();
  }
});
