/**
 * Price chips filter the tiles on screen. Counts come from the live data.js.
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

function changeOf(card) {
  const chg = card && card.chg;
  if (chg && typeof chg === 'object') {
    if (typeof chg.d7 === 'number') return chg.d7;
    if (typeof chg.d30 === 'number') return chg.d30;
    return null;
  }
  return card && typeof card.t3 === 'number' ? card.t3 : null;
}
function listedUsd(card) {
  if (card && card.mkt && +card.mkt.usd > 0) return +card.mkt.usd;
  if (card && +card.raw > 0) return +card.raw;
  return null;
}
function expected(cards, fx, cap, view, query) {
  const priced = cards.map((card, i) => ({ card, i }));
  const hot = new Set(priced.filter((row) => changeOf(row.card) > 0).sort((a, b) => changeOf(b.card) - changeOf(a.card)).slice(0, 8).map((row) => row.i));
  return priced.filter((row) => {
    const card = row.card;
    if (query && !String(card.name || '').toLowerCase().includes(query)) return false;
    const usd = listedUsd(card);
    const cad = fx > 0 && usd != null ? usd * fx : null;
    if (cap !== 'all' && !(cad != null && cad <= cap)) return false;
    if (view === 'hot') return hot.has(row.i);
    if (view === 'rising') return changeOf(card) > 0;
    if (view === 'falling') return changeOf(card) < 0;
    return true;
  }).length;
}

test('each price chip changes the visible count against the live data.js', async () => {
  const live = await fetch('https://raw.githubusercontent.com/TheOverseer-GameDev/card-deals/main/data.js').then((res) => res.text());
  const data = JSON.parse(live.slice('window.D='.length).replace(/;$/, ''));
  const fx = data.fx.rate;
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
  const page = await (await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })).newPage();
  const counts = {};
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator('#intro-skip').click({ timeout: 4000 }).catch(() => {});
    await page.waitForSelector('#chips [data-b="100"]');
    async function tiles() {
      return page.locator('#v-ygo.on .c, #v-mtg.on .c, #v-catalog.on .c').count();
    }
    async function tapPrice(cap) {
      const chip = page.locator(`#chips [data-b="${cap}"]`);
      const box = await chip.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForFunction((value) => document.querySelector('#chips .chip.on')?.getAttribute('data-b') === value, String(cap));
    }
    for (const cap of ['all', 100, 500, 2000]) {
      await tapPrice(cap);
      const got = await tiles();
      const want = expected(data.ygo.cards, fx, cap === 'all' ? 'all' : cap, 'all', '');
      counts[`ygo ${cap === 'all' ? 'any' : '<=' + cap}`] = got;
      assert.equal(got, want, `ygo ${cap}`);
      assert.equal(await page.locator('#chips .chip.on').getAttribute('aria-pressed'), 'true');
    }
    assert.notEqual(counts['ygo <=100'], counts['ygo any'], JSON.stringify(counts));
    await page.locator('#games button[data-g="mtg"]').tap();
    await page.waitForFunction(() => document.querySelector('#games button.on')?.dataset.g === 'mtg');
    for (const cap of ['all', 100, 500, 2000]) {
      await tapPrice(cap);
      const got = await tiles();
      counts[`mtg ${cap === 'all' ? 'any' : '<=' + cap}`] = got;
      assert.equal(got, expected(data.mtg.cards, fx, cap === 'all' ? 'all' : cap, 'all', ''));
    }
    assert.notEqual(counts['mtg <=100'], counts['mtg <=2000']);
    await tapPrice(100);
    const filtered = await tiles();
    await page.evaluate(() => window.CardShell.refresh());
    assert.equal(await tiles(), filtered, 'price filter survived refresh');
    assert.equal(await page.evaluate(() => window.CardShell.price), '100');
    await page.locator('#games button[data-g="ygo"]').tap();
    await tapPrice('all');
    await page.locator('#view-chips [data-view="hot"]').tap();
    assert.equal(await tiles(), expected(data.ygo.cards, fx, 'all', 'hot', ''));
    await page.locator('#view-chips [data-view="rising"]').tap();
    assert.equal(await tiles(), expected(data.ygo.cards, fx, 'all', 'rising', ''));
    await page.locator('#view-chips [data-view="falling"]').tap();
    assert.equal(await tiles(), expected(data.ygo.cards, fx, 'all', 'falling', ''));
    await page.locator('#view-chips [data-view="value"]').tap();
    const top = await page.locator('#v-ygo .c .nm').first().innerText();
    const richest = data.ygo.cards.slice().sort((a, b) => (listedUsd(b) || 0) - (listedUsd(a) || 0))[0].name;
    assert.equal(top, richest);
    const word = data.ygo.cards[0].name.split(/\s+/)[0].toLowerCase();
    await page.locator('#q').fill(word);
    await page.waitForFunction((needle) => {
      const names = [...document.querySelectorAll('#v-ygo .nm')].map((node) => node.textContent.toLowerCase());
      return names.length > 0 && names.every((name) => name.includes(needle));
    }, word);
    console.log(JSON.stringify(counts));
  } finally {
    await browser.close();
    server.close();
  }
});
