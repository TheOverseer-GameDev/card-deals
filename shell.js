/* Collector screens: photos, names, and sold prices. No rank or buy-zone copy. */
(function () {
  const $ = (s) => document.querySelector(s);
  const e = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const GAMES = [
    ['ygo', 'Yu-Gi-Oh'],
    ['mtg', 'Magic'],
    ['pokemon', 'Pokémon'],
    ['lorcana', 'Lorcana'],
    ['swu', 'Star Wars Unlimited'],
    ['digimon', 'Digimon'],
    ['fab', 'Flesh and Blood'],
    ['onepiece', 'One Piece'],
    ['gundam', 'Gundam'],
    ['dragon-ball', 'Dragon Ball'],
    ['riftbound', 'Riftbound'],
    ['sorcery', 'Sorcery'],
    ['grand-archive', 'Grand Archive'],
    ['altered', 'Altered'],
    ['final-fantasy', 'Final Fantasy'],
  ];
  const VIEWS = [['all', 'All'], ['hot', 'Hot'], ['rising', 'Rising'], ['falling', 'Falling'], ['value', 'Most valuable'], ['names', 'Names']];
  let G = 'ygo';
  let VIEW = 'all';
  let BF = 'all';
  let Q = '';
  function listedUsd(card) {
    if (card && card.mkt && +card.mkt.usd > 0) return +card.mkt.usd;
    if (card && +card.raw > 0) return +card.raw;
    return null;
  }
  function rawCad(card) {
    const usd = listedUsd(card);
    if (!(window.FX > 0) || usd == null) return null;
    return usd * window.FX;
  }
  function changeOf(card) {
    const chg = card && card.chg;
    if (chg && typeof chg === 'object') {
      if (typeof chg.d7 === 'number') return chg.d7;
      if (typeof chg.d30 === 'number') return chg.d30;
      return null;
    }
    return card && typeof card.t3 === 'number' ? card.t3 : null;
  }
  const indexes = {};
  const images = {};

  function money(v) {
    if (!(+v > 0)) return '–';
    if (!(window.FX > 0)) {
      return '$' + (v >= 1000 ? Math.round(v).toLocaleString() : (+v).toFixed(v < 100 ? 2 : 0)) + ' USD';
    }
    const n = v * window.FX;
    return 'C$' + (n >= 1000 ? Math.round(n).toLocaleString() : n.toFixed(n < 100 ? 2 : 0));
  }
  function setCode(name) {
    const hit = String(name || '').match(/([A-Z0-9]{2,}[-–][A-Z0-9-]+|#\d+)/);
    return hit ? hit[1] : '';
  }
  function baseName(name) {
    return String(name || '')
      .replace(/\s*\[[^\]]*\]/g, '')
      .replace(/\s+[A-Z0-9]{1,6}[-–][A-Z0-9-]+\s*$/i, '')
      .replace(/\s+#\d+\s*$/, '')
      .trim();
  }
  function spark(a) {
    if (!a || a.length < 2) return '';
    const mn = Math.min(...a);
    const mx = Math.max(...a);
    const w = 280;
    const h = 28;
    const d = a.map((v, i) => `${(i / (a.length - 1) * w).toFixed(1)},${(h - 2 - (mx > mn ? (v - mn) / (mx - mn) : 0.5) * (h - 4)).toFixed(1)}`).join(' ');
    const up = a[a.length - 1] >= a[0];
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="${up ? '#3EE0A6' : '#FF6B86'}" stroke-width="2" points="${d}"/></svg>`;
  }
  function priced(game) {
    const pack = window.D && window.D[game];
    if (!pack || !Array.isArray(pack.cards)) return [];
    return pack.cards.map((card, i) => ({ card, i, game }));
  }
  function hotSet(rows) {
    return new Set(rows.filter((row) => changeOf(row.card) > 0).sort((a, b) => changeOf(b.card) - changeOf(a.card)).slice(0, 8).map((row) => row.i));
  }
  function passes(row, hot) {
    const card = row.card;
    if (Q && !String(card.name || '').toLowerCase().includes(Q)) return false;
    const cad = rawCad(card);
    if (BF !== 'all' && !(cad != null && cad <= +BF)) return false;
    const moved = changeOf(card);
    if (VIEW === 'hot') return hot.has(row.i);
    if (VIEW === 'rising') return moved > 0;
    if (VIEW === 'falling') return moved < 0;
    return true;
  }
  function priceLabel() {
    return BF === 'all' ? 'any raw price' : 'raw at or under C$' + Number(BF).toLocaleString();
  }
  function priceRow(card) {
    const market = card.mkt && card.mkt.usd != null;
    const cells = market
      ? [['Market', +card.mkt.usd > 0 ? +card.mkt.usd : null], ['PSA 7', null], ['PSA 8', null], ['PSA 9', card.p9 > 0 ? card.p9 : null], ['PSA 10', card.p10 > 0 ? card.p10 : null]]
      : [['Raw', card.raw > 0 ? card.raw : null], ['PSA 7', null], ['PSA 8', null], ['PSA 9', card.p9 > 0 ? card.p9 : null], ['PSA 10', card.p10 > 0 ? card.p10 : null]];
    return `<div class="prices">${cells.map(([label, value]) => `<span><small>${label}</small><b>${money(value)}</b></span>`).join('')}</div>`;
  }
  function tile(row, hot) {
    const card = row.card;
    return `<article class="c tile" data-k="${row.game}" data-i="${row.i}"><div class="tile-art">${hot ? '<span class="hot">Hot</span>' : ''}<img alt="" data-game="${row.game}" data-name="${e(card.name)}"></div><div class="nm">${e(card.name)}</div><div class="meta">${e(setCode(card.name))}</div>${spark(card.spark)}${priceRow(card)}</article>`;
  }
  function section(title, rows, hot) {
    if (!rows.length) return '';
    return `<h2 class="band">${title}</h2>` + rows.map((row) => tile(row, hot.has(row.i))).join('');
  }

  async function loadIndex(game) {
    if (indexes[game]) return indexes[game];
    const file = { ygo: 'catalog/indexes/ygo.json', mtg: 'catalog/indexes/mtg.json', pokemon: 'catalog/indexes/pokemon.json' }[game];
    indexes[game] = [];
    if (!file) return indexes[game];
    try {
      const payload = await (await fetch(file)).json();
      indexes[game] = (payload.rows || []).map((row) => Array.isArray(row) ? { name: row[0], set: row[1] || '' } : { name: String(row), set: '' });
    } catch { indexes[game] = []; }
    return indexes[game];
  }

  function watchImages(root) {
    if (!root || typeof IntersectionObserver !== 'function') return;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        io.unobserve(entry.target);
        paintImage(entry.target);
      });
    }, { rootMargin: '240px' });
    root.querySelectorAll('img[data-name]').forEach((img) => io.observe(img));
  }
  async function paintImage(img) {
    const name = img.dataset.name;
    const game = img.dataset.game;
    if (!name || images[name] === '') return;
    if (images[name]) { img.src = images[name]; return; }
    const key = 'img:' + name;
    try {
      const saved = sessionStorage.getItem(key);
      if (saved) { images[name] = saved; img.src = saved; return; }
    } catch { /* private mode */ }
    const cleaned = baseName(name);
    let url = '';
    try {
      if (game === 'mtg') {
        const res = await fetch('https://api.scryfall.com/cards/named?exact=' + encodeURIComponent(cleaned));
        if (res.ok) {
          const body = await res.json();
          url = (body.image_uris && body.image_uris.small) || (body.card_faces && body.card_faces[0] && body.card_faces[0].image_uris && body.card_faces[0].image_uris.small) || '';
        }
      } else if (game === 'ygo' || game === 'pokemon') {
        const endpoint = game === 'pokemon'
          ? 'https://api.pokemontcg.io/v2/cards?pageSize=1&q=name:"' + encodeURIComponent(cleaned) + '"'
          : 'https://db.ygoprodeck.com/api/v7/cardinfo.php?fname=' + encodeURIComponent(cleaned);
        const res = await fetch(endpoint, { headers: { Accept: 'application/json' } });
        if (res.ok) {
          const body = await res.json();
          const card = (body.data || [])[0];
          if (game === 'pokemon') url = card && card.images && card.images.small || '';
          else url = card && card.card_images && card.card_images[0] && card.card_images[0].image_url_small || '';
        }
      }
    } catch { url = ''; }
    images[name] = url || '';
    if (url) {
      img.src = url;
      try { sessionStorage.setItem(key, url); } catch { /* ignore */ }
    }
  }

  function renderNames(host) {
    host.innerHTML = '<p class="note frost">Loading names…</p>';
    loadIndex(G).then((rows) => {
      const q = Q;
      const matched = rows.filter((row) => !q || row.name.toLowerCase().includes(q));
      if (!matched.length) {
        host.innerHTML = '<p class="empty frost">No name list is on file for this game yet.</p>';
        return;
      }
      const rowH = 64;
      host.innerHTML = `<div class="name-scroll" id="name-scroll"><div class="name-spacer" style="height:${matched.length * rowH}px"></div><div class="name-win" id="name-win"></div></div><p class="note frost">${matched.length.toLocaleString()} names. Sold prices stay blank until a checked price is on file.</p>`;
      const scroll = host.querySelector('#name-scroll');
      const win = host.querySelector('#name-win');
      const draw = () => {
        const start = Math.max(0, Math.floor(scroll.scrollTop / rowH) - 4);
        const count = Math.ceil(scroll.clientHeight / rowH) + 8;
        const slice = matched.slice(start, start + count);
        win.style.transform = `translateY(${start * rowH}px)`;
        win.innerHTML = slice.map((row) => `<button type="button" class="name-row" data-name="${e(row.name)}" data-set="${e(row.set)}"><b>${e(row.name)}</b><small>${e(row.set)}</small></button>`).join('');
      };
      scroll.addEventListener('scroll', draw, { passive: true });
      draw();
    });
  }

  let catIndex = null;
  let catPromise = null;
  let catMiss = false;
  let catToken = 0;
  let catView = [];
  let catGameMounted = '';
  const catHot = {};
  const catShards = {};
  const catNext = {};
  const catLoading = {};
  const COLS = 2;
  const ROW_H = 248;
  const SHARD_CAP = 8;

  function cadText(v) {
    if (!(+v > 0)) return '–';
    return 'C$' + (v >= 1000 ? Math.round(v).toLocaleString() : (+v).toFixed(v < 100 ? 2 : 0));
  }
  function rowObj(arr, base) {
    const flags = Array.isArray(arr[13]) ? arr[13] : [];
    return {
      id: arr[0], name: arr[1] || '', set: arr[2] || '', code: arr[3] || '', number: arr[4] || '',
      rarity: arr[5] || '', variant: arr[6] || '', image: arr[7] || '',
      usd: arr[8], cad: arr[9], updated: arr[10] || '', chg7: arr[11], chg30: arr[12],
      flags, deal: arr[14] || null, base: base || '',
    };
  }
  function catGet(file) {
    return fetch('catalog/prices/' + file, { cache: 'no-store' }).then((res) => {
      if (!res.ok) throw new Error(file);
      return res.json();
    });
  }
  function ensureIndex() {
    if (catIndex) return Promise.resolve(catIndex);
    if (catMiss) return Promise.resolve(null);
    if (!catPromise) {
      catPromise = catGet('index.json').then((json) => { catIndex = json; return json; }).catch(() => { catMiss = true; return null; });
    }
    return catPromise;
  }
  function imageUrl(row) {
    if (!row.image) {
      const saved = images[row.name];
      if (saved && !/ygoprodeck\.com/i.test(saved)) return saved;
      return '';
    }
    if (/^https?:/i.test(row.image)) return /ygoprodeck\.com/i.test(row.image) ? '' : row.image;
    return (row.base || '') + row.image;
  }
  function catTile(row, index) {
    const flags = row.flags || [];
    const src = imageUrl(row);
    const art = src
      ? `<img alt="" src="${e(src)}" loading="lazy">`
      : `<div class="ph-card"><b>${e(row.name)}</b></div>`;
    const notes = [
      row.deal ? '<span class="deal-badge">Deal</span>' : '',
      flags.indexOf('stale') >= 0 ? '<small class="price-note">price may be old</small>' : '',
      flags.indexOf('hi') >= 0 ? '<small class="price-note">check price</small>' : '',
    ].filter(Boolean).join(' ');
    return `<article class="c tile cat-tile" data-cat="${index}"><div class="tile-art">${art}</div><div class="nm">${e(row.name)}</div><div class="meta">${e(row.set)}${row.code ? ' · ' + e(row.code) : ''}</div><div class="prices"><span><small>Ungraded</small><b>${cadText(row.cad)}</b></span><span><small>7</small><b>–</b></span><span><small>8</small><b>–</b></span><span><small>9</small><b>–</b></span><span><small>10</small><b>–</b></span></div>${notes ? `<div class="tile-notes">${notes}</div>` : ''}</article>`;
  }
  function shardRows() {
    const bag = catShards[G] || {};
    const out = [];
    Object.keys(bag).map(Number).sort((a, b) => a - b).forEach((key) => out.push(...bag[key]));
    const plain = [];
    const flagged = [];
    out.forEach((row) => ((row.flags || []).indexOf('hi') >= 0 ? flagged : plain).push(row));
    return plain.concat(flagged);
  }
  function catalogRows(meta) {
    const hot = catHot[G] || [];
    let rows = VIEW === 'hot' ? hot.slice() : hot.concat(shardRows().filter((row) => !hot.some((item) => item.id === row.id)));
    if (VIEW === 'rising') rows = rows.filter((row) => typeof row.chg7 === 'number' && row.chg7 > 0);
    if (VIEW === 'falling') rows = rows.filter((row) => (typeof row.chg7 === 'number' && row.chg7 < 0) || (typeof row.chg30 === 'number' && row.chg30 < 0));
    if (Q) {
      rows = rows.filter((row) => row.name.toLowerCase().includes(Q) || String(row.code || '').toLowerCase().includes(Q) || String(row.set || '').toLowerCase().includes(Q));
      const have = new Set(rows.map((row) => row.name.toLowerCase()));
      const extra = [];
      (indexes[G] || []).forEach((item) => {
        if (extra.length >= 40) return;
        const name = item.name || item;
        if (!String(name).toLowerCase().includes(Q) || have.has(String(name).toLowerCase())) return;
        extra.push({ id: 'name:' + name, name: String(name), set: item.set || '', code: '', image: '', cad: null, flags: [], deal: null, chg7: null, chg30: null, base: '' });
      });
      if (BF === 'all') rows = rows.concat(extra);
    }
    if (BF !== 'all') {
      const cap = +BF;
      rows = rows.filter((row) => row.cad != null && +row.cad > 0 && +row.cad <= cap);
    }
    if (!meta.prices_available) rows = rows.map((row) => ({ ...row, cad: null }));
    return rows;
  }
  function paintWindow(meta) {
    const scroll = document.getElementById('cat-scroll');
    const win = document.getElementById('cat-win');
    const spacer = document.getElementById('cat-spacer');
    if (!scroll || !win || !spacer) return;
    const rows = catalogRows(meta);
    catView = rows;
    const lines = Math.max(1, Math.ceil(rows.length / COLS));
    spacer.style.height = (lines * ROW_H) + 'px';
    const startLine = Math.max(0, Math.floor(scroll.scrollTop / ROW_H) - 1);
    const vis = Math.ceil((scroll.clientHeight || 600) / ROW_H) + 3;
    const start = startLine * COLS;
    win.style.transform = `translateY(${startLine * ROW_H}px)`;
    win.innerHTML = rows.length ? rows.slice(start, start + vis * COLS).map((row, i) => catTile(row, start + i)).join('') : '<p class="empty frost">No cards at this price. Cards without a price stay under Any price.</p>';
    const cnt = $('#cnt');
    if (cnt) {
      const loaded = catNext[G] || 0;
      cnt.textContent = `${rows.length.toLocaleString()} shown · ${Number(meta.count || 0).toLocaleString()} in this game · ${loaded} of ${meta.shards} groups loaded.`;
    }
    if (scroll.scrollTop + scroll.clientHeight > scroll.scrollHeight - 480) loadNext(meta, catToken);
  }
  function trimShards() {
    const bag = catShards[G];
    if (!bag) return;
    const keys = Object.keys(bag).map(Number).sort((a, b) => a - b);
    while (keys.length > SHARD_CAP) {
      delete bag[keys.shift()];
    }
  }
  function loadNext(meta, token) {
    const n = catNext[G] || 0;
    if (catLoading[G] || n >= meta.shards || token !== catToken) return;
    catLoading[G] = true;
    catGet(`${G}-${n}.json`).then((file) => {
      catLoading[G] = false;
      if (token !== catToken) return;
      if (!catShards[G]) catShards[G] = {};
      catShards[G][n] = (file.rows || []).map((row) => rowObj(row, file.image_base || meta.image_base));
      catNext[G] = n + 1;
      trimShards();
      paintWindow(meta);
    }).catch(() => { catLoading[G] = false; });
  }
  function bootCatalog(meta) {
    const token = ++catToken;
    const jobs = [];
    if (!catHot[G]) {
      jobs.push(catGet(G + '-hot.json').then((hot) => {
        if (token !== catToken) return;
        catHot[G] = (hot.rows || []).map((row) => rowObj(row, hot.image_base || meta.image_base));
      }).catch(() => { catHot[G] = []; }));
    }
    if (Q) jobs.push(loadIndex(G));
    Promise.all(jobs).then(() => {
      if (token !== catToken) return;
      if (!catShards[G]) catShards[G] = {};
      if (catNext[G] == null) catNext[G] = 0;
      if ((catNext[G] || 0) === 0) loadNext(meta, token);
      else paintWindow(meta);
    });
  }
  function mountCatalog(meta) {
    const host = $('#v-catalog');
    document.querySelectorAll('#lists .view').forEach((node) => node.classList.remove('on'));
    ['#v-ygo', '#v-mtg'].forEach((sel) => { const node = $(sel); if (node) node.innerHTML = ''; });
    if (host) host.classList.add('on');
    const namesOnly = !meta.prices_available || meta.hot_mode === 'names_only';
    const label = namesOnly ? 'No price source yet' : (meta.hot_mode === 'chg7' ? 'Rising this week' : 'Top deals & most valuable');
    if (!host) return;
    host.innerHTML = `${namesOnly ? '<p class="empty frost">No price source yet</p>' : ''}<h2 class="band">${e(label)}</h2><div class="cat-scroll" id="cat-scroll"><div class="cat-spacer" id="cat-spacer"></div><div class="cat-win" id="cat-win"></div></div>`;
    const scroll = document.getElementById('cat-scroll');
    scroll.addEventListener('scroll', () => paintWindow(meta), { passive: true });
    catGameMounted = G + '|' + VIEW + '|' + BF + '|' + Q;
    bootCatalog(meta);
  }
  function paintCatalog(meta) {
    const key = G + '|' + VIEW + '|' + BF + '|' + Q;
    if (!document.getElementById('cat-scroll') || !catGameMounted.startsWith(G + '|')) {
      mountCatalog(meta);
      return;
    }
    if (catGameMounted !== key) {
      catGameMounted = key;
      const scroll = document.getElementById('cat-scroll');
      if (scroll) scroll.scrollTop = 0;
    }
    paintWindow(meta);
  }
  function openCatalog(index) {
    const row = catView[index];
    const sheet = $('#detail');
    if (!row || !sheet) return;
    sheet.hidden = false;
    const src = imageUrl(row);
    const art = src ? `<img alt="" src="${e(src)}">` : `<div class="ph-card tall"><b>${e(row.name)}</b></div>`;
    const move = [
      typeof row.chg7 === 'number' ? `7-day ${row.chg7 > 0 ? '+' : ''}${row.chg7}%` : '',
      typeof row.chg30 === 'number' ? `30-day ${row.chg30 > 0 ? '+' : ''}${row.chg30}%` : '',
    ].filter(Boolean).join(' · ');
    const prices = `<div class="prices"><span><small>Ungraded</small><b>${cadText(row.cad)}</b></span><span><small>7</small><b>–</b></span><span><small>8</small><b>–</b></span><span><small>9</small><b>–</b></span><span><small>10</small><b>–</b></span></div>`;
    const flags = row.flags || [];
    const notes = [
      row.deal ? '<span class="deal-badge">Deal</span>' : '',
      flags.indexOf('stale') >= 0 ? '<small class="price-note">price may be old</small>' : '',
      flags.indexOf('hi') >= 0 ? '<small class="price-note">check price</small>' : '',
    ].filter(Boolean).join(' ');
    sheet.innerHTML = `<div class="detail-card frost"><button type="button" id="detail-close" class="btn g">Close</button><div class="tile-art tall">${art}</div><h2 class="nm">${e(row.name)}</h2><p class="meta">${e(row.set)}${row.code ? ' · ' + e(row.code) : ''}</p>${prices}${notes ? `<div class="tile-notes">${notes}</div>` : ''}<p class="note">${move || 'No 7-day or 30-day change yet.'} A dash means that grade is not on file.</p><div class="rg"></div><canvas id="cat-chart" height="220"></canvas><div class="note h0"></div></div>`;
    $('#detail-close').onclick = () => { sheet.hidden = true; };
    const canvas = document.getElementById('cat-chart');
    fetch(`h/${G}/${encodeURIComponent(row.id)}.json`, { cache: 'no-store' }).then((res) => res.ok ? res.json() : null).then((history) => {
      if (history && window.historySeries && window.historySeries(history).length && window.historyCache) {
        window.historyCache[row.id] = history;
        const node = document.getElementById('cat-chart');
        if (node) node.dataset.done = '';
        if (window.cardChart) window.cardChart(sheet, { id: row.id }, G);
        return;
      }
      if (!window.Chart || !canvas) {
        if (canvas) canvas.replaceWith(Object.assign(document.createElement('p'), { className: 'note', textContent: 'No price history yet.' }));
        return;
      }
      const labels = [];
      const vals = [];
      if (typeof row.chg7 === 'number') { labels.push('7-day'); vals.push(row.chg7); }
      if (typeof row.chg30 === 'number') { labels.push('30-day'); vals.push(row.chg30); }
      if (!labels.length) {
        canvas.replaceWith(Object.assign(document.createElement('p'), { className: 'note', textContent: 'No price history yet.' }));
        return;
      }
      new window.Chart(canvas, {
        type: 'bar',
        data: { labels, datasets: [{ data: vals, backgroundColor: vals.map((n) => n >= 0 ? '#7C5CFF' : '#FF6B86') }] },
        options: { plugins: { legend: { display: false } }, scales: { y: { ticks: { callback: (v) => v + '%' } } } },
      });
    }).catch(() => {
      if (canvas) canvas.replaceWith(Object.assign(document.createElement('p'), { className: 'note', textContent: 'No price history yet.' }));
    });
  }

  function render() {
    const games = $('#games');
    if (games) {
      games.innerHTML = GAMES.map(([id, label]) => `<button type="button" data-g="${id}" class="${G === id ? 'on' : ''}">${label}</button>`).join('');
    }
    const views = $('#view-chips');
    if (views) views.innerHTML = VIEWS.map(([id, label]) => `<button type="button" class="chip ${VIEW === id ? 'on' : ''}" data-view="${id}">${label}</button>`).join('');
    const budgets = (window.D && window.D.budget_tiers) || [100, 500, 2000];
    const chips = $('#chips');
    if (chips) chips.innerHTML = ['all', ...budgets].map((tier) => `<button type="button" class="chip ${BF === String(tier) ? 'on' : ''}" data-b="${tier}" aria-pressed="${BF === String(tier) ? 'true' : 'false'}">${tier === 'all' ? 'Any price' : '≤ C$' + Number(tier).toLocaleString()}</button>`).join('');
    const catalogMeta = catIndex && catIndex.games && catIndex.games[G];
    if (catalogMeta) { paintCatalog(catalogMeta); return; }
    ensureIndex().then((idx) => { if (idx && idx.games && idx.games[G] && !document.getElementById('cat-scroll')) render(); });
    const pricedGames = G === 'ygo' || G === 'mtg';
    document.querySelectorAll('#lists .view').forEach((node) => node.classList.remove('on'));
    const host = pricedGames ? $('#v-' + G) : $('#v-catalog');
    if (host) host.classList.add('on');
    const cnt = $('#cnt');
    if (!pricedGames || VIEW === 'names') {
      if (BF !== 'all') {
        if (cnt) cnt.textContent = 'No cards ' + priceLabel() + '.';
        if (host) host.innerHTML = '<p class="empty frost">No cards ' + priceLabel() + '. Cards without a raw sold price stay under Any price.</p>';
        return;
      }
      if (cnt) cnt.textContent = 'Names only. A dash means no checked sold price is on file.';
      if (host) renderNames(host);
      return;
    }
    let rows = priced(G);
    const hot = hotSet(rows);
    rows = rows.filter((row) => passes(row, hot));
    if (VIEW === 'value') rows.sort((a, b) => (listedUsd(b.card) || 0) - (listedUsd(a.card) || 0));
    if (cnt) cnt.textContent = rows.length ? `${rows.length} cards, ${priceLabel()}.` : `No cards, ${priceLabel()}.`;
    if (!host) return;
    if (!rows.length) {
      host.innerHTML = `<p class="empty frost">No cards ${priceLabel()}. Cards without a raw sold price stay under Any price.</p>`;
      return;
    }
    if (VIEW === 'all' && !Q) {
      const lead = rows.filter((row) => hot.has(row.i));
      const rest = rows.filter((row) => !hot.has(row.i));
      host.innerHTML = section('Hot', lead, hot) + section('All cards', rest, hot);
    } else {
      host.innerHTML = rows.map((row) => tile(row, hot.has(row.i))).join('');
    }
    watchImages(host);
  }

  function findCard(name) {
    const needle = String(name || '').toLowerCase();
    for (const game of ['ygo', 'mtg']) {
      const cards = (window.D[game] && window.D[game].cards) || [];
      const i = cards.findIndex((card) => card.name.toLowerCase() === needle || baseName(card.name).toLowerCase() === baseName(name).toLowerCase());
      if (i >= 0) return { game, i, card: cards[i] };
    }
    return null;
  }
  function vaultItems() {
    const saved = readList('card-vault');
    const demo = readList('card-vault-demo').map((row) => ({ ...row, demo: true }));
    const owned = ((window.D && window.D.coll) || []).map((row) => ({ name: row.name, set: row.set_code, grade: row.condition || 'Raw', game: 'ygo' }));
    return [...owned, ...saved, ...demo];
  }
  function readList(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(value) ? value : [];
    } catch { return []; }
  }
  function knownCad(item) {
    const match = findCard(item.name);
    if (!match || !(match.card.raw > 0) || !(window.FX > 0)) return null;
    return { match, cad: match.card.raw * window.FX };
  }
  function mountVault() {
    const host = $('#v-coll');
    if (!host) return;
    const items = vaultItems();
    const known = items.map(knownCad).filter(Boolean);
    const total = known.reduce((sum, row) => sum + row.cad, 0);
    const tiles = items.map((item) => {
      const price = knownCad(item);
      return `<article class="c tile vault-tile">${item.demo ? '<span class="hot">Demo</span>' : ''}<div class="nm">${e(item.name)}</div><div class="meta">${e(item.set || '')}${item.grade ? ' · ' + e(item.grade) : ''}</div><div class="prices"><span><small>Raw</small><b>${price ? money(price.match.card.raw) : '–'}</b></span></div></article>`;
    }).join('');
    host.innerHTML = `<div class="vault frost"><p class="kicker">My collection</p><h2>${items.length} ${items.length === 1 ? 'card' : 'cards'}</h2><p class="meta">${known.length ? 'Known raw sold prices ' + ('C$' + (total >= 1000 ? Math.round(total).toLocaleString() : total.toFixed(0))) : 'No checked sold price on file.'}</p></div><div class="tile-grid">${tiles || '<p class="empty frost">No cards saved on this phone yet.</p>'}</div><div class="btns"><button class="btn" id="export-local" type="button">Copy collection and wishlist</button></div><textarea id="local-csv" hidden readonly></textarea>`;
  }
  function plainAlert(alert) {
    const title = String(alert.t || '');
    if (/buy zone/i.test(title)) return 'A recent sold price is under the last price on file.';
    if (/spike|sell/i.test(title)) return 'The sold price jumped recently. Jumps often settle back.';
    if (/dip/i.test(title)) return 'The sold price dropped recently.';
    return 'A sold price on file moved.';
  }
  function mountAlerts() {
    const host = $('#v-alerts');
    if (!host) return;
    const yours = vaultItems().map((item) => {
      const price = knownCad(item);
      const then = Number(item.addedCad);
      if (!price || !(then > 0) || !(price.cad > then)) return '';
      const delta = price.cad - then;
      const pct = Math.round((delta / then) * 100);
      return `<article class="c tile yours">${item.demo ? '<span class="hot">Demo</span>' : ''}<div class="nm">${e(item.name)}</div><div class="meta">${e(item.grade || 'Raw')}${item.set ? ' · ' + e(item.set) : ''}</div><p class="delta">Up C$${Math.round(delta)} · ${pct > 0 ? '+' : ''}${pct}% since it was added</p></article>`;
    }).join('');
    const market = ((window.D && window.D.alerts) || []).map((alert) => `<a class="c tile" href="${e(alert.u)}" target="_blank" rel="noopener"><div class="meta">${e(alert.g)}</div><div class="nm">${e(alert.name)}</div><p class="meta">${e(plainAlert(alert))}</p></a>`).join('');
    host.innerHTML = `<h2 class="band">Your cards</h2>${yours || '<p class="empty frost">None of the saved cards have a higher sold price than when they were added.</p>'}<h2 class="band">Market notes</h2>${market || '<p class="empty frost">No notes right now.</p>'}`;
  }
  function mountWish() {
    const host = $('#v-wish');
    if (!host) return;
    const rows = window.W || [];
    host.innerHTML = (rows.length ? rows.map((row, i) => `<article class="c tile"><div class="meta">${e(row.d)}</div><div class="nm">${e(row.n)}</div><div class="meta">${e(row.p)}</div><div class="btns"><button class="btn" data-sh="${i}" type="button">Share</button><button class="btn g" data-del="${i}" type="button">Remove</button></div></article>`).join('') : '<p class="empty frost">Save a card from its page to keep it here.</p>') + '<p class="note frost">Saved only on this phone.</p>';
  }
  function mountTrends() {
    const host = $('#v-trends');
    if (!host) return;
    host.innerHTML = '<div class="c frost"><h2 class="nm">Recent price change</h2><p class="meta">7-day change when we have it, otherwise 30-day. A blank means there are not enough recorded prices yet.</p><canvas id="tg" height="300"></canvas></div>';
  }
  function trends() {
    if (window.__trends || !window.Chart || !$('#tg')) return;
    window.__trends = 1;
    const seen = new Set();
    const cards = [];
    ['ygo', 'mtg'].forEach((game) => ((window.D[game] && window.D[game].cards) || []).forEach((card) => {
      if (seen.has(card.id)) return;
      seen.add(card.id);
      cards.push(card);
    }));
    const canvas = $('#tg');
    canvas.height = Math.min(cards.length, 40) * 18 + 40;
    const light = document.documentElement.dataset.theme === 'light';
    const catalogMoves = [];
    (catHot[G] || []).concat(shardRows()).forEach((row) => {
      const value = typeof row.chg7 === 'number' ? row.chg7 : (typeof row.chg30 === 'number' ? row.chg30 : null);
      if (value == null || catalogMoves.some((item) => item.name === row.name)) return;
      catalogMoves.push({ name: row.name, value });
    });
    const shown = catalogMoves.length
      ? catalogMoves.sort((a, b) => b.value - a.value).slice(0, 40).map((row) => ({ name: row.name, value: row.value }))
      : cards.filter((card) => typeof changeOf(card) === 'number').sort((a, b) => changeOf(b) - changeOf(a)).slice(0, 40).map((card) => ({ name: card.name, value: changeOf(card) }));
    if (!shown.length) {
      canvas.replaceWith(Object.assign(document.createElement('p'), { className: 'note', textContent: 'No change is on file yet.' }));
      return;
    }
    new window.Chart(canvas, {
      type: 'bar',
      data: { labels: shown.map((card) => card.name.slice(0, 26)), datasets: [{ data: shown.map((card) => card.value), backgroundColor: shown.map((card) => card.value >= 0 ? '#7C5CFF' : '#FF6B86') }] },
      options: { indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { ticks: { color: light ? '#3E4460' : '#C5CAE2' } }, y: { ticks: { color: light ? '#0E1124' : '#F4F6FF', font: { size: 11 } } } } },
    });
  }
  function open(game, index) {
    const card = window.D[game].cards[index];
    const sheet = $('#detail');
    if (!sheet || !card) return;
    sheet.hidden = false;
    const sourceLink = card.url && !/pricecharting\.com/i.test(card.url)
      ? `<p class="note"><a class="accent" href="${e(card.url)}" target="_blank" rel="noopener">${/scryfall\.com/i.test(card.url) ? 'Scryfall' : 'Source page'}</a></p>`
      : '';
    sheet.innerHTML = `<div class="detail-card frost"><button type="button" id="detail-close" class="btn g">Close</button><div class="tile-art tall"><img alt="" data-game="${game}" data-name="${e(card.name)}"></div><h2 class="nm">${e(card.name)}</h2><p class="meta">${e(setCode(card.name))}</p>${spark(card.spark)}${priceRow(card)}<p class="note">A dash means that price is not on file. Nothing here is estimated.</p><div class="rg"></div><canvas height="220"></canvas><div class="note h0"></div><div class="btns"><button type="button" class="btn" id="save-vault">Save to my collection</button><button type="button" class="btn g rq" data-k="${game}" data-i="${index}">Save to wishlist</button></div>${sourceLink}</div>`;
    watchImages(sheet);
    if (typeof window.cardChart === 'function') window.cardChart(sheet, card, game);
    $('#detail-close').onclick = () => { sheet.hidden = true; };
    $('#save-vault').onclick = () => {
      const list = readList('card-vault');
      const cad = window.FX > 0 && card.raw > 0 ? Math.round(card.raw * window.FX * 100) / 100 : null;
      list.unshift({ name: card.name, set: setCode(card.name), grade: 'Raw', game, addedCad: cad, at: new Date().toISOString() });
      localStorage.setItem('card-vault', JSON.stringify(list.slice(0, 200)));
      mountVault();
      mountAlerts();
    };
  }
  function mount() {
    render();
    mountVault();
    mountAlerts();
    mountWish();
    mountTrends();
  }
  function refresh() {
    const detail = $('#detail');
    if (detail) detail.hidden = true;
    render();
    mountVault();
    mountAlerts();
    mountWish();
    window.__trends = 0;
    mountTrends();
    if ($('#v-trends') && $('#v-trends').classList.contains('on')) trends();
  }
  function tapped(ev) {
    const node = ev.target && ev.target.nodeType === 1 ? ev.target : ev.target && ev.target.parentElement;
    return node && node.closest ? node : null;
  }
  function setPrice(value) {
    BF = value == null || value === '' ? 'all' : String(value);
    render();
  }
  document.addEventListener('click', (ev) => {
    const node = tapped(ev);
    if (!node) return;
    const picked = node.closest('[data-cat]');
    if (picked && document.getElementById('cat-scroll')) { openCatalog(+picked.dataset.cat); ev.stopImmediatePropagation(); return; }
    const game = node.closest('#games button');
    if (game) { G = game.dataset.g; render(); ev.stopImmediatePropagation(); return; }
    const view = node.closest('#view-chips [data-view]');
    if (view) { VIEW = view.dataset.view; render(); ev.stopImmediatePropagation(); return; }
    const chip = node.closest('#chips [data-b]');
    if (chip) { setPrice(chip.getAttribute('data-b')); ev.stopImmediatePropagation(); return; }
    if (node.id === 'settings-open') { const box = $('#settings'); if (box) box.hidden = !box.hidden; return; }
    if (node.id === 'info-open') { const box = $('#info-sheet'); if (box) box.hidden = !box.hidden; return; }
  });
  const search = $('#q');
  if (search) search.addEventListener('input', () => { Q = search.value.trim().toLowerCase(); render(); });
  window.CardShell = {
    render, mount, refresh, open, mountWish, trends, mountAlerts, mountVault, setPrice,
    get price() { return BF; },
    get view() { return VIEW; },
    get game() { return G; },
    stats() {
      const bag = catShards[G] || {};
      return {
        shards: Object.keys(bag).length,
        loaded: catNext[G] || 0,
        dom: document.querySelectorAll('#cat-win .c').length,
        rows: catView.length,
      };
    },
  };
})();
