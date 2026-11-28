/**
 * Price files stay network-first. The shell stays cache-first.
 * The page reads the publisher stamp and D.fx, then swaps data.js in place.
 */
import assert from 'node:assert/strict';
import fs from 'fs';
import http from 'http';
import path from 'path';
import test from 'node:test';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../..', import.meta.url));
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('the service worker fetches prices from the network and the shell from cache', () => {
  const start = sw.indexOf('function priceFile');
  const end = sw.indexOf('self.addEventListener', start);
  const priceFile = new Function(`${sw.slice(start, end)}; return priceFile;`)();
  assert.equal(priceFile('/data.js'), true);
  assert.equal(priceFile('/card-deals/data.js'), true);
  assert.equal(priceFile('/data-stamp.json'), true);
  assert.equal(priceFile('/h/ygo/abc.json'), true);
  assert.equal(priceFile('/card-deals/h/mtg/abc.json'), true);
  assert.equal(priceFile('/scan/verified-prices.json'), true);
  assert.equal(priceFile('/index.html'), false);
  assert.equal(priceFile('/shell.js'), false);
  assert.equal(priceFile('/catalog/prices/index.json'), false);
  const catStart = sw.indexOf('function catalogFile');
  const catalogFile = new Function(`${sw.slice(catStart, start)}; return catalogFile;`)();
  assert.equal(catalogFile('/catalog/prices/index.json'), true);
  assert.equal(catalogFile('/catalog/prices/ygo-0.json'), true);
  assert.equal(catalogFile('/data.js'), false);
  const catBranch = sw.slice(sw.indexOf('if(catalogFile'), sw.indexOf('if(priceFile'));
  assert.match(catBranch, /cache:'no-store'/);
  assert.equal(catBranch.includes('cache.put'), false);
  assert.equal(catBranch.includes('caches.open'), false);
  assert.match(sw, /caches\.match\(r,\{ignoreSearch:true\}\)\.then\(hit=>hit\|\|fetch\(r\)/);
  assert.match(sw, /priceFile\(u\.pathname\)\)\{e\.respondWith\(fetch\(r,\{cache:'no-store'\}/);
});

test('the page no longer hard-codes the November FX rate', () => {
  assert.equal(html.includes('1.4066'), false);
  assert.match(html, /applyFx\(window\.D\)/);
  assert.match(html, /data-stamp\.json/);
  assert.match(html, /visibilitychange/);
  assert.match(html, /5\*60\*1000/);
  assert.match(html, /stamp\.data_sha/);
});

test('live main data shows its FX and refreshes in place when the stamp changes', async () => {
  const chrome = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].find((item) => fs.existsSync(item));
  const liveData = await fetch('https://raw.githubusercontent.com/TheOverseer-GameDev/card-deals/main/data.js').then((res) => res.text());
  const liveStamp = await fetch('https://raw.githubusercontent.com/TheOverseer-GameDev/card-deals/main/data-stamp.json').then((res) => res.json());
  assert.equal(liveData.startsWith('window.D='), true);
  assert.equal(typeof liveStamp.data_sha, 'string');
  assert.ok(liveStamp.fx == null);
  let dataBody = liveData;
  let stamp = liveStamp;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/data-stamp.json')) {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(stamp));
      return;
    }
    if (pathname.endsWith('/data.js')) {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
      res.end(dataBody);
      return;
    }
    let filePath = pathname === '/' ? '/index.html' : pathname;
    const file = path.join(root, filePath);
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
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator('#intro-skip').click({ timeout: 4000 }).catch(() => {});
    const firstName = JSON.parse(liveData.slice('window.D='.length).replace(/;$/, '')).ygo.cards[0].name;
    await page.waitForFunction((name) => document.body.innerText.includes(name), firstName);
    await page.locator('#info-open').click();
    const info = await page.locator('#info-sheet').innerText();
    const fx = JSON.parse(liveData.slice('window.D='.length).replace(/;$/, '')).fx;
    assert.match(info, new RegExp(String(fx.rate)));
    assert.match(info, /Links last checked/);
    assert.equal(await page.locator('#stale').isHidden(), liveStamp.freshness === 'current');
    const next = {
      ygo: { cards: [{ name: 'Stamp Refresh Card', raw: 10, p9: null, p10: 20, t3: 1, id: 'stamp1', spark: [1, 2] }], lists: { top: [], risky: [], safe: [] } },
      mtg: { cards: [], lists: { top: [], risky: [], safe: [] } },
      coll: [], alerts: [], budget_tiers: [100, 500, 2000],
      fx: { rate: 2, date: '2026-11-28', source: 'Frankfurter' },
      health: { level: 'ok', freshness: 'current', links_checked_oldest_top20: new Date().toISOString() },
      ranked_at: Math.floor(Date.now() / 1000),
      checked_at: new Date().toISOString(),
    };
    dataBody = `window.D=${JSON.stringify(next)};`;
    stamp = { ...liveStamp, data_sha: 'refresh-sha', freshness: 'current', checked_at: next.checked_at, ranked_at: next.ranked_at };
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForFunction(() => document.body.innerText.includes('Stamp Refresh Card'));
    await page.locator('#info-open').click();
    assert.match(await page.locator('#info-sheet').innerText(), /CAD 2/);
  } finally {
    await browser.close();
    server.close();
  }
});
