/**
 * Catalog lists virtualize shards, keep Hot on top, and do not cache the files.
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
const shots = '/opt/cursor/artifacts/catalog';
fs.mkdirSync(shots, { recursive: true });

test('Yu-Gi-Oh and Pokemon lists scroll shards without holding the whole catalog', async () => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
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
  const page = await (await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
  })).newPage();
  await page.route('**/catalog/prices/**', async (route) => {
    const url = new URL(route.request().url());
    const remote = 'https://raw.githubusercontent.com/TheOverseer-GameDev/card-deals/main' + url.pathname;
    const res = await fetch(remote);
    await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() });
  });
  await page.route('**/h/**', (route) => route.fulfill({ status: 404, body: 'missing' }));
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator('#intro-skip').click({ timeout: 4000 }).catch(() => {});
    await page.waitForSelector('#cat-scroll .ph-card');
    const ygo = await page.evaluate(() => ({
      text: document.querySelector('#v-catalog .band')?.textContent,
      tiles: document.querySelectorAll('#cat-win .c').length,
      placeholders: document.querySelectorAll('.ph-card').length,
      hotlink: [...document.querySelectorAll('#cat-win img')].some((img) => /ygoprodeck/i.test(img.src)),
      count: document.querySelector('#cnt')?.textContent,
    }));
    assert.match(ygo.text, /Top deals & most valuable|Rising this week/);
    assert.ok(ygo.tiles > 0 && ygo.tiles < 40);
    assert.ok(ygo.placeholders > 0);
    assert.equal(ygo.hotlink, false);
    assert.match(ygo.count, /20,221/);
    await page.screenshot({ path: path.join(shots, 'ygo-390.png') });
    async function loadShards(min) {
      for (let i = 0; i < 12; i += 1) {
        const stats = await page.evaluate(() => window.CardShell.stats());
        if (stats.loaded >= min) return stats;
        await page.locator('#cat-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight - el.clientHeight - 20; });
        await page.waitForTimeout(300);
      }
      return page.evaluate(() => window.CardShell.stats());
    }
    const after = await loadShards(3);
    assert.ok(after.loaded >= 3, JSON.stringify(after));
    assert.ok(after.dom > 0 && after.dom < 48, JSON.stringify(after));
    assert.ok(after.shards <= 8, JSON.stringify(after));
    const heap = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0));
    if (heap) assert.ok(heap < 80 * 1024 * 1024, `heap ${heap}`);
    await page.setViewportSize({ width: 412, height: 915 });
    await page.waitForTimeout(200);
    const wide = await page.evaluate(() => ({
      cols: getComputedStyle(document.querySelector('.cat-win')).gridTemplateColumns.split(' ').length,
      overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
    }));
    assert.equal(wide.cols, 2);
    assert.equal(wide.overflow, true);
    await page.screenshot({ path: path.join(shots, 'ygo-412.png') });
    await page.locator('#games button[data-g="pokemon"]').click();
    await page.waitForFunction(() => {
      const img = document.querySelector('#cat-win img');
      return img && img.complete && img.naturalWidth > 0;
    });
    const poke = await page.evaluate(() => ({
      src: document.querySelector('#cat-win img')?.src || '',
      count: document.querySelector('#cnt')?.textContent || '',
    }));
    assert.match(poke.src, /^https:\/\/images\.pokemontcg\.io\//);
    assert.match(poke.count, /16,503/);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(shots, 'pokemon-390.png') });
    await page.locator('#cat-win .c').first().click();
    await page.waitForFunction(() => {
      const img = document.querySelector('#detail img');
      return img && img.complete && img.naturalWidth > 0;
    });
    const detail = await page.locator('#detail').innerText();
    assert.match(detail, /Ungraded|7-day|Market price|No price history yet|Lowest eBay/);
    assert.doesNotMatch(detail, /PriceCharting/);
    await page.screenshot({ path: path.join(shots, 'detail-390.png') });
    await page.locator('#detail-close').click();
    await page.locator('#games button[data-g="digimon"]').click();
    await page.waitForFunction(() => /No price source yet/.test(document.body.innerText));
    console.log(JSON.stringify({ ygo, after, heap, poke: poke.count }));
  } finally {
    await browser.close();
    server.close();
  }
});
