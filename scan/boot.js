import {
  assessPhoto,
  captureSize,
  catalogFromSite,
  clampCrop,
  COPY,
  CRITICAL_REGIONS,
  fileMessage,
  formatMoney,
  formatUsd,
  groupBlocked,
  identityFields,
  LIMITS,
  matchText,
  REGION_GEOM,
  REGION_LABEL,
  retakePrompts,
  safeHttpUrl,
  searchCatalog,
  suggestCrop,
} from './engine.js';
import { buildSalesSeries, drawSalesChart } from './charts.js';
import { buildGauges } from './gauges.js';
import { cropCanvas, fileToCanvas, grayFromCanvas, releaseCanvas } from './image.js';
import { createLookup } from './lookup.js';
import { createPriceBook, emptyMarket } from './prices.js';
import { inspectSide } from './edges.js';
import { compareTilt } from './tilt.js';
import { matchArtwork } from './artmatch.js';
import { buildDefectMap } from './defects.js';
import { AUTO_CENTERING, ESTIMATE_UNAVAILABLE } from './engine.js';
import { captureKind, startNativePreview } from './camera-source.js';
import { readCentering } from './core/center.js';
import { gradeEstimate } from './core/grade.js';
import { inspect } from './core/inspect.js';
import { psaEstimate } from './engine.js';
import { formatGuide, gradePhoto, gradeSide, grayOf, straighten } from './pipeline.js';
import { mountGuides } from './manual.js';
import { findStains } from './stains.js';
import { findCreases } from './creases.js';
import { findFoilWear } from './foil.js';
import { readMarks } from './marks.js';
import { compareReference } from './consistency.js';
import { printQuality } from './printq.js';
import { estimateRange } from './range.js';
import { gradingWorth } from './worth.js';
import { HISTORY_VERSION, openScanHistory, presentScan, saveScan } from './history.js';
import { addToSession, createSession, cue, sessionTotal, storedCad, toCsv } from './session.js';
import { collectionList, cardScreen, matchCard, priceRows } from './screens.js';
import { FEED_FAIL, priceFeed, refreshSaved } from './library.js';
import { drawLiveQuad, formatDevLine, mountEdge, mountRing, startLive } from './live.js';
import { GUIDE, refreshGuides } from './profiles.js';
import { GAMES, GAME_TIERS, gameById, guideForSelect } from './games.js';
import { SIZE_CLASSES } from './size-class.js';

/** Device id only. Never a photo. v2 had no camera list because the preview stayed hidden until the shutter, and getUserMedia was not paired with enumerateDevices. */
const CAMERA_KEY = 'card-scan-camera';
let tiltReport = null;

function migrateSaved() {
  try {
    if (!localStorage.getItem('carddeals-coll-v1') && localStorage.getItem('cutline-coll-v1')) {
      localStorage.setItem('carddeals-coll-v1', localStorage.getItem('cutline-coll-v1'));
    }
    if (!localStorage.getItem('carddeals-obs-v1') && localStorage.getItem('cutline-obs-v1')) {
      localStorage.setItem('carddeals-obs-v1', localStorage.getItem('cutline-obs-v1'));
    }
  } catch { /* Private mode keeps nothing. */ }
}

if (!globalThis.__cardScan) {
  globalThis.__cardScan = true;
  migrateSaved();
  boot();
}

function loadCameraChoice() {
  try {
    const value = localStorage.getItem(CAMERA_KEY);
    if (value === 'facing:environment' || value === 'facing:user' || (typeof value === 'string' && value.startsWith('device:'))) return value;
  } catch { /* Private mode keeps the rear camera for this tab. */ }
  return 'facing:environment';
}

function saveCameraChoice(value) {
  if (value !== 'facing:environment' && value !== 'facing:user' && !(typeof value === 'string' && value.startsWith('device:') && value.length > 'device:'.length)) return;
  try { localStorage.setItem(CAMERA_KEY, value); } catch { /* Private mode keeps the choice for this tab. */ }
}

function wideResults() {
  return typeof window.matchMedia !== 'function' || !window.matchMedia('(max-width: 840px)').matches;
}

function cameraOption(value, label) {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = label;
  return option;
}

function boot() {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'scan/scan.css';
  document.head.appendChild(link);

  const main = document.querySelector('main');
  const nav = document.querySelector('nav');
  if (!main || !nav) return;

  const section = document.createElement('section');
  section.id = 'v-scan';
  section.className = 'view';
  main.appendChild(section);

  const navButton = document.createElement('button');
  navButton.type = 'button';
  navButton.dataset.v = 'scan';
  const icon = document.createElement('span');
  icon.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M4 8h3l2-2h6l2 2h3v11H4V8z"/><circle cx="12" cy="13" r="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  navButton.append(icon, document.createTextNode('Scan'));
  nav.appendChild(navButton);

  const rows = catalogFromSite(globalThis.D);
  const lookup = createLookup();
  const book = createPriceBook();
  const slots = {
    front: { canvas: null, originalWidth: 0, originalHeight: 0, token: 0, flat: null },
    back: { canvas: null, originalWidth: 0, originalHeight: 0, token: 0, flat: null },
  };
  const reports = { front: null, back: null };
  let readerPromise = null;
  let idleTimer = 0;
  let abort = null;
  let confirmedKey = null;
  let suggestBox = null;
  let drag = null;
  let mode = 'front-and-back';
  let captureSide = 'front';
  let camToken = 0;

  const ui = build(section, rows.length === 0);
  function applyGuideShape() {
    const chosen = guideForSelect(ui.game && ui.game.value);
    const shipped = ui.game && (ui.game.value === 'mtg' || ui.game.value === 'ygo' || ui.game.value === 'yugioh' || !ui.game.value || ui.game.value === 'all');
    const size = shipped
      ? (GUIDE[ui.game && ui.game.value === 'mtg' ? 'mtg' : 'yugioh'] || chosen)
      : chosen;
    section.style.setProperty('--guide-w', String(size.w));
    section.style.setProperty('--guide-h', String(size.h));
    const outline = ui.outline;
    if (outline) {
      outline.style.width = '';
      outline.style.height = '';
      outline.style.maxWidth = '';
      outline.style.aspectRatio = '';
      outline.style.borderRadius = '16px';
    }
    paintGameChrome();
  }
  function selectedGame() {
    const value = ui.game && ui.game.value;
    if (!value || value === 'all') return { ...gameById('yugioh'), label: 'Yu-Gi-Oh & Magic' };
    if (String(value).startsWith('size:')) {
      const id = String(value).slice(5);
      const size = Object.values(SIZE_CLASSES).find((row) => row.id === id);
      return { id, label: size ? `${size.w}×${size.h} mm` : id, grader: '', provisional: true, tier: 'Size' };
    }
    return gameById(value) || gameById('yugioh');
  }
  function paintGameChrome() {
    const game = selectedGame();
    const open = document.getElementById('scan-game-open');
    if (open) open.textContent = game.label;
    const name = document.getElementById('scan-grader-name');
    const note = document.getElementById('scan-grader-note');
    if (name) name.textContent = 'Grader limits';
    if (note) {
      const shared = 'CGC\'s published maximum is 2-5/8 in × 3-3/4 in and 7.25 mm thick. TAG takes 2.5×3.5 in only, from 1989 to the present, and does not take Yu-Gi-Oh size, tobacco, minis, relics, or jumbos.';
      note.textContent = [shared, game.grader].filter(Boolean).join(' ');
    }
    const line = document.getElementById('scan-confirm-game');
    if (line) line.textContent = game.provisional ? `Game: ${game.label}. Provisional size.` : `Game: ${game.label}.`;
  }
  if (ui.game) {
    ui.game.addEventListener('change', () => {
      ui.game.dataset.userChoice = '1';
      applyGuideShape();
    });
  }
  applyGuideShape();
  refreshGuides().then(() => applyGuideShape()).catch(() => {});
  const addNamed = document.getElementById('scan-session-add');
  if (addNamed) {
    addNamed.addEventListener('click', () => {
      const picked = selectedGame();
      const typed = (document.getElementById('scan-search').value || '').trim();
      const entry = addToSession(scanSession, {
        name: typed || 'Unnamed card',
        set: document.getElementById('scan-confirm-set').value,
        number: document.getElementById('scan-confirm-number').value,
        variant: document.getElementById('scan-confirm-variant').value,
        game: picked.id,
        gameLabel: picked.label,
      });
      entry.foil = document.getElementById('scan-confirm-foil').value === 'yes';
      renderSession();
      const at = Date.now();
      openScanHistory().then((store) => saveScan(store, {
        at,
        version: HISTORY_VERSION,
        name: entry.name,
        game: picked.id,
        gameLabel: picked.label,
        summary: `${picked.label}. Added by name. No photo was saved.`,
      })).then(() => refreshHistory()).catch(() => refreshHistory('The name was not saved on this phone.'));
      const sheet = document.getElementById('scan-identify');
      if (sheet) sheet.hidden = true;
    });
  }
  ui.historyDelete.addEventListener('click', () => {
    openScanHistory().then(async (store) => {
      await store.clear();
      refreshHistory('Saved scans on this phone were deleted.');
    }).catch(() => refreshHistory('Saved scans on this phone could not be deleted.'));
  });
  ui.feeInput.addEventListener('input', () => renderPhase2());
  ui.historyExport.addEventListener('click', () => {
    openScanHistory().then((store) => store.list()).then((rows) => {
      ui.historyCsv.hidden = false;
      ui.historyCsv.value = toCsv((rows || []).map((row) => ({
        name: row.name,
        condition: presentScan(row),
      })));
    }).catch(() => {
      ui.historyCsv.hidden = false;
      ui.historyCsv.value = 'Saved scans on this phone could not be read.';
    });
  });
  refreshHistory();
  if (ui.tiltHost) ui.tiltHost.addEventListener('tilt-report', () => renderDefects());
  section.addEventListener('scan-official', (event) => rememberOfficial(event.detail));
  wire(ui);
  setPricePlaceholder();
  clearHarmfulZoom();
  pinNav();
  const followViewport = () => {
    clearHarmfulZoom();
    pinNav();
    const live = section.classList.contains('on') && !section.classList.contains('scan-review');
    if (live && phoneShell()) {
      if (!document.documentElement.classList.contains('scan-cam')) enterCapture();
      else placeCapture();
    } else if (document.documentElement.classList.contains('scan-cam') && !phoneShell()) {
      leaveCapture();
    }
    markTight();
    applyGuideShape();
  };
  window.addEventListener('resize', followViewport);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', followViewport);
    window.visualViewport.addEventListener('scroll', followViewport);
  }

  document.addEventListener('click', (ev) => {
    const button = ev.target.closest && ev.target.closest('nav button');
    if (button && button.dataset.v === 'scan') {
      savedScroll = document.scrollingElement ? document.scrollingElement.scrollTop : window.scrollY;
    }
  }, true);
  let scanLayerOpen = false;
  document.addEventListener('click', (ev) => {
    const button = ev.target.closest && ev.target.closest('nav button');
    if (!button) return;
    const on = button.dataset.v === 'scan';
    section.classList.toggle('on', on);
    if (on) {
      window.clearTimeout(idleTimer);
      section.classList.remove('scan-review');
      enterCapture();
      openCamera(activeSlot());
      if (window.CardDealsPlatform && !scanLayerOpen) {
        scanLayerOpen = true;
        window.CardDealsPlatform.push({
          id: 'scan',
          close() {
            scanLayerOpen = false;
            const lists = document.querySelector('nav button[data-v="lists"]');
            if (lists) lists.click();
          },
        });
      }
    } else {
      section.classList.remove('scan-review');
      stopCamera();
      leaveCapture();
      if (scanLayerOpen && window.CardDealsPlatform) {
        scanLayerOpen = false;
        window.CardDealsPlatform.drop('scan');
      }
      idleTimer = window.setTimeout(() => dropReader(), 60000);
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && ui.stream) stopCamera();
  });

  function dropReader() {
    readerPromise?.then((reader) => reader.terminate()).catch(() => {});
    readerPromise = null;
  }

  function activeSlot() {
    return captureSide === 'back' ? 'back' : 'front';
  }

  function paintThumbs() {
    if (!ui.thumbs) return;
    ui.thumbs.replaceChildren();
    let count = 0;
    for (const side of ['front', 'back']) {
      const source = slots[side].canvas;
      if (!source) continue;
      const thumb = document.createElement('canvas');
      thumb.width = 48;
      thumb.height = 67;
      thumb.getContext('2d').drawImage(source, 0, 0, 48, 67);
      ui.thumbs.append(thumb);
      count += 1;
    }
    ui.thumbs.hidden = count === 0;
    paintHero();
  }

  function paintHero() {
    const host = document.getElementById('scan-hero-art');
    if (!host) return;
    host.replaceChildren();
    const source = slots.front.canvas;
    if (!source) return;
    const thumb = document.createElement('canvas');
    thumb.width = 180;
    thumb.height = 262;
    thumb.getContext('2d').drawImage(source, 0, 0, 180, 262);
    host.append(thumb);
  }

  function wire() {
    ui.frontFile.addEventListener('change', () => {
      const file = ui.frontFile.files && ui.frontFile.files[0];
      ui.frontFile.value = '';
      if (file) loadFile('front', file);
    });
    ui.backFile.addEventListener('change', () => {
      const file = ui.backFile.files && ui.backFile.files[0];
      ui.backFile.value = '';
      if (file) loadFile('back', file);
    });
    ui.gallery.addEventListener('click', () => {
      (activeSlot() === 'back' ? ui.backFile : ui.frontFile).click();
    });
    ui.frontCam.addEventListener('click', () => {
      if (ui.stream || ui.nativePreview) useFrame();
      else openCamera(activeSlot());
    });
    ui.camStop.addEventListener('click', () => stopCamera());
    ui.camRetry.addEventListener('click', () => openCamera(activeSlot()));
    ui.close.addEventListener('click', () => {
      const lists = document.querySelector('nav button[data-v="lists"]');
      if (lists) lists.click();
    });
    ui.infoBtn.addEventListener('click', () => {
      ui.infoSheet.hidden = !ui.infoSheet.hidden;
      const platform = window.CardDealsPlatform;
      if (!platform) return;
      if (ui.infoSheet.hidden) platform.drop('scan-info');
      else platform.push({ id: 'scan-info', close() { ui.infoSheet.hidden = true; } });
    });
    ui.infoClose.addEventListener('click', () => {
      ui.infoSheet.hidden = true;
      if (window.CardDealsPlatform) window.CardDealsPlatform.drop('scan-info');
    });
    ui.camera.addEventListener('change', () => {
      saveCameraChoice(ui.camera.value);
      openCamera(activeSlot());
    });
    ui.modeFront.addEventListener('click', () => setMode('front-only'));
    ui.modeBoth.addEventListener('click', () => setMode('front-and-back'));
    ui.next.addEventListener('click', () => {
      if (mode === 'front-and-back' && captureSide === 'front') {
        setCapture('back');
        openCamera('back');
        return;
      }
      section.classList.add('scan-review');
      markTight();
      placeCapture();
      const scroller = section.querySelector('.scan-panel-scroll');
      if (scroller) scroller.scrollTop = 0;
    });
    ui.again.addEventListener('click', () => {
      section.classList.remove('scan-review');
      markTight();
      placeCapture();
      openCamera(activeSlot());
    });
    ui.retakeMain.addEventListener('click', () => {
      section.classList.remove('scan-review');
      setCapture('front');
      placeCapture();
      openCamera('front');
    });
    ui.zoom.addEventListener('input', applyView);
    ui.panX.addEventListener('input', applyView);
    ui.panY.addEventListener('input', applyView);
    for (const slider of [ui.cropL, ui.cropT, ui.cropR, ui.cropB]) slider.addEventListener('input', () => {
      applyCropRect();
      if (slots.front.canvas) runQuality('front');
    });
    ui.qualityBtn.addEventListener('click', () => runQuality('front'));
    ui.backQualityBtn.addEventListener('click', () => runQuality('back'));
    ui.suggestBtn.addEventListener('click', () => {
      if (!suggestBox) return;
      ui.cropL.value = String(Math.round(suggestBox.left * 100));
      ui.cropT.value = String(Math.round(suggestBox.top * 100));
      ui.cropR.value = String(Math.round(suggestBox.right * 100));
      ui.cropB.value = String(Math.round(suggestBox.bottom * 100));
      applyCropRect();
      runQuality('front');
    });
    ui.correctName.addEventListener('click', openIdentify);
    ui.readBtn.addEventListener('click', () => readFront());
    ui.cancelBtn.addEventListener('click', () => abort?.abort());
    ui.rematch.addEventListener('click', () => renderMatch(matchText(rows, ui.text.value)));
    ui.search.addEventListener('input', () => renderSearch(ui.search.value));
    ui.results.addEventListener('click', (ev) => {
      const button = ev.target.closest('button[data-key]');
      if (!button) return;
      const row = rows.find((item) => item.key === button.dataset.key);
      if (row) confirmRow(row);
    });
    ui.clearBtn.addEventListener('click', () => {
      confirmedKey = null;
      ui.identity.replaceChildren();
      setPricePlaceholder();
      resetMarket();
    });
    for (const side of ['front', 'back']) {
      for (const select of Object.values(ui.notes[side])) {
        select.addEventListener('change', () => renderPsa());
      }
    }
    const viewport = ui.viewport;
    viewport.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest && ev.target.closest('.scan-guide')) return;
      drag = { x: ev.clientX, y: ev.clientY, px: Number(ui.panX.value), py: Number(ui.panY.value) };
      viewport.setPointerCapture(ev.pointerId);
    });
    viewport.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      ui.panX.value = String(drag.px + (ev.clientX - drag.x));
      ui.panY.value = String(drag.py + (ev.clientY - drag.y));
      applyView();
    });
    viewport.addEventListener('pointerup', () => { drag = null; });
    viewport.addEventListener('pointercancel', () => { drag = null; });
    applyCropRect();
    applyView();
    syncNotes('front', null);
    syncNotes('back', null);
    updateStep();
    renderPsa();
  }

  function setMode(next) {
    mode = next === 'front-and-back' ? 'front-and-back' : 'front-only';
    if (mode === 'front-only' && captureSide === 'back' && !slots.back.canvas) captureSide = 'front';
    updateStep();
    showActive();
    renderPsa();
  }

  function setCapture(side) {
    captureSide = side === 'back' ? 'back' : 'front';
    updateStep();
    showActive();
  }

  function updateStep() {
    const both = mode === 'front-and-back';
    ui.modeFront.classList.toggle('on', !both);
    ui.modeBoth.classList.toggle('on', both);
    ui.modeFront.setAttribute('aria-pressed', both ? 'false' : 'true');
    ui.modeBoth.setAttribute('aria-pressed', both ? 'true' : 'false');
    if (!both) ui.step.textContent = 'Front only. Frame the front of the card.';
    else if (captureSide === 'back') ui.step.textContent = 'Step 2 of 2. Frame the back of the card.';
    else ui.step.textContent = 'Step 1 of 2. Frame the front of the card.';
    const frontReady = Boolean(slots.front.canvas);
    const backReady = Boolean(slots.back.canvas);
    ui.next.hidden = both ? !(frontReady && backReady) : !frontReady;
    ui.next.textContent = 'Review';
  }

  function showActive() {
    if (ui.stream) {
      showLiveFinder();
      return;
    }
    const backOn = activeSlot() === 'back' && !ui.stream;
    ui.viewport.hidden = backOn || !slots.front.canvas;
    ui.backView.hidden = !backOn || !slots.back.canvas;
    const hasPhoto = backOn ? slots.back.canvas : slots.front.canvas;
    ui.outline.hidden = Boolean(hasPhoto) && ui.video.hidden;
    renderMap(ui.map, backOn ? null : reports.front);
    if (backOn) renderMap(ui.backMap, reports.back);
  }

  async function loadFile(slot, file, options = {}) {
    const state = slots[slot];
    const my = ++state.token;
    const note = slot === 'front' ? ui.frontNote : ui.backNote;
    const decoded = await fileToCanvas(file);
    if (my !== state.token) {
      if (decoded.canvas) releaseCanvas(decoded.canvas);
      return;
    }
    if (!decoded.ok) {
      state.flat = null;
      note.textContent = fileMessage(decoded.code);
      renderCloseups();
      return;
    }
    if (state.canvas) releaseCanvas(state.canvas);
    state.canvas = decoded.canvas;
    if (ui.blocked) ui.blocked.hidden = true;
    state.originalWidth = decoded.originalWidth;
    state.originalHeight = decoded.originalHeight;
    note.textContent = `Working copy ${decoded.workingWidth}×${decoded.workingHeight} from ${decoded.originalWidth}×${decoded.originalHeight}. Longest side is capped at ${LIMITS.maxEdge} px.`;
    state.flat = null;
    state.manual = null;
    if (slot === 'front' && ui.tiltHost && ui.tiltHost.reset) ui.tiltHost.reset();
    try {
      const shot = state.canvas.getContext('2d').getImageData(0, 0, state.canvas.width, state.canvas.height);
      state.centerReading = AUTO_CENTERING ? readCentering(shot.data, shot.width, shot.height) : null;
      const flat = straighten(shot.data, shot.width, shot.height);
      state.flattened = Boolean(flat.flattened);
      if (flat.flattened) {
        const next = document.createElement('canvas');
        next.width = 500;
        next.height = 700;
        next.getContext('2d').putImageData(new ImageData(flat.rgba, 500, 700), 0, 0);
        releaseCanvas(state.canvas);
        state.canvas = next;
        state.flat = {
          rgba: flat.rgba,
          width: 500,
          height: 700,
          centeringOk: Boolean(flat.centeringOk),
          parallel: !(flat.pose && flat.pose.parallel === false),
          edgesOk: flat.edgesOk !== false,
        };
        let autoLine = 'Measure centering yourself.';
        const reading = state.centerReading;
        if (reading && reading.state === 'ok' && Number.isFinite(reading.lr)) {
          const right = 100 - reading.lr;
          autoLine = `Centering: ${reading.lr.toFixed(1)}/${right.toFixed(1)} left/right.`;
        }
        const autoHost = slot === 'back' ? ui.backAuto : ui.autoCenter;
        const guides = slot === 'back' ? ui.backManual : ui.frontManual;
        if (autoHost) autoHost.textContent = autoLine;
        if (guides) {
          guides.onChange = (result) => applyManualCentering(slot, result);
          guides.setBack(slot === 'back');
          guides.setImage(500, 700, null);
        }
      } else if (slot === 'front') {
        note.textContent += ' Front is tilted.';
      }
    } catch { /* Keep the original photo when the warp cannot run. */ }
    const keepCamera = options.fromCamera === true && mode === 'front-and-back' && slot === 'front';
    captureSide = keepCamera ? 'back' : slot;
    renderCloseups();
    camToken += 1;
    releaseStream();
    ui.video.hidden = true;
    if (keepCamera) {
      ui.viewport.hidden = true;
      ui.backView.hidden = true;
      ui.outline.hidden = false;
    }
    if (slot === 'front') {
      ui.stage.replaceChildren(state.canvas, ui.map, ui.rect, ui.defectLayer, ui.frontGuideHost);
      ui.readBtn.disabled = false;
      ui.video.hidden = true;
      runQuality('front');
      offerCrop();
    } else {
      ui.backStage.replaceChildren(state.canvas, ui.backMap, ui.backGuideHost);
      ui.video.hidden = true;
      runQuality('back');
    }
    updateStep();
    paintThumbs();
    if (keepCamera) {
      ui.viewport.hidden = true;
      ui.backView.hidden = true;
      ui.outline.hidden = false;
      await openCamera('back');
      return;
    }
    showActive();
  }

  function cropFractions() {
    return clampCrop(ui.cropL.value / 100, ui.cropT.value / 100, ui.cropR.value / 100, ui.cropB.value / 100);
  }

  function applyCropRect() {
    const crop = cropFractions();
    ui.rect.style.left = `${crop.left * 100}%`;
    ui.rect.style.top = `${crop.top * 100}%`;
    ui.rect.style.width = `${(crop.right - crop.left) * 100}%`;
    ui.rect.style.height = `${(crop.bottom - crop.top) * 100}%`;
    ui.map.style.left = `${crop.left * 100}%`;
    ui.map.style.top = `${crop.top * 100}%`;
    ui.map.style.width = `${(crop.right - crop.left) * 100}%`;
    ui.map.style.height = `${(crop.bottom - crop.top) * 100}%`;
  }

  function applyView() {
    ui.stage.style.transform = `translate(${Number(ui.panX.value) || 0}px, ${Number(ui.panY.value) || 0}px) scale(${Number(ui.zoom.value) || 1})`;
  }

  function frontSample() {
    if (!slots.front.canvas) return null;
    const crop = cropFractions();
    const cropped = cropCanvas(slots.front.canvas, crop);
    const sample = grayFromCanvas(cropped, 400);
    releaseCanvas(cropped);
    sample.originalWidth = Math.max(1, Math.round(slots.front.originalWidth * (crop.right - crop.left)));
    sample.originalHeight = Math.max(1, Math.round(slots.front.originalHeight * (crop.bottom - crop.top)));
    return sample;
  }

  function applyManualCentering(slot, result) {
    slots[slot].manual = result || null;
    const report = reports[slot];
    if (!report) return;
    report.centering = result ? {
      state: 'measured',
      source: 'manual',
      leftPct: result.leftPct,
      rightPct: result.rightPct,
      topPct: result.topPct,
      bottomPct: result.bottomPct,
    } : { state: 'not-measured' };
    const host = slot === 'front' ? ui.frontQuality : ui.backQuality;
    if (host) renderQuality(host, report);
    if (slot === 'front' && ui.centering) ui.centering.textContent = centeringLine(report.centering);
    renderPsa();
    if (slot === 'front') renderPhase2();
  }

  function runQuality(slot) {
    const state = slots[slot];
    const host = slot === 'front' ? ui.frontQuality : ui.backQuality;
    if (!state.canvas) {
      host.textContent = 'Add a photo first.';
      reports[slot] = null;
      renderRetakes();
      renderPsa();
      return;
    }
    let sample;
    if (slot === 'front') sample = frontSample();
    else {
      sample = grayFromCanvas(state.canvas, 400);
      sample.originalWidth = state.originalWidth;
      sample.originalHeight = state.originalHeight;
    }
    const report = assessPhoto({
      gray: sample.gray,
      width: sample.width,
      height: sample.height,
      originalWidth: sample.originalWidth,
      originalHeight: sample.originalHeight,
    });
    reports[slot] = report;
    if (state.manual) {
      report.centering = {
        state: 'measured',
        source: 'manual',
        leftPct: state.manual.leftPct,
        rightPct: state.manual.rightPct,
        topPct: state.manual.topPct,
        bottomPct: state.manual.bottomPct,
      };
    }
    renderQuality(host, report);
    if (slot === 'front') ui.centering.textContent = centeringLine(report.centering);
    syncNotes(slot, report);
    renderRetakes();
    renderPsa();
    if (slot === 'front') renderMap(ui.map, report);
    else renderMap(ui.backMap, report);
  }

  function offerCrop() {
    const sample = grayFromCanvas(slots.front.canvas, 400);
    const found = suggestCrop(sample.gray, sample.width, sample.height);
    if (found.state === 'suggested') {
      suggestBox = found;
      ui.suggestBtn.hidden = false;
      ui.suggestNote.textContent = 'A tighter crop is available because the background looks flat and the subject has a card shape. Check it before reading text.';
    } else {
      suggestBox = null;
      ui.suggestBtn.hidden = true;
      ui.suggestNote.textContent = 'No tighter crop was detected. Set the crop yourself.';
    }
  }

  function cameraChoice() {
    const value = (ui.camera && ui.camera.value) || loadCameraChoice();
    if (value === 'facing:user') return { facingMode: 'user' };
    if (typeof value === 'string' && value.startsWith('device:')) return { deviceId: value.slice('device:'.length) };
    return { facingMode: 'environment' };
  }

  function cameraConstraints(choice) {
    const video = {};
    if (choice.deviceId) video.deviceId = { exact: choice.deviceId };
    else video.facingMode = { ideal: choice.facingMode || 'environment' };
    return { audio: false, video };
  }

  let savedScroll = 0;

  function phoneShell() {
    const vv = window.visualViewport;
    const visual = vv ? vv.width : window.innerWidth;
    const tall = vv ? vv.height : window.innerHeight;
    const layout = window.innerWidth;
    if (tall < 780) return true;
    if (visual <= 900) return true;
    if (layout - visual > 80) return true;
    return window.matchMedia('(pointer: coarse)').matches && visual < 1100;
  }

  function cssZoom() {
    const z = parseFloat(getComputedStyle(document.documentElement).zoom);
    return z > 0 && Number.isFinite(z) ? z : 1;
  }

  function clearHarmfulZoom() {
    // index.html zooms the page when the layout is wider than the screen.
    // That zoom and Chrome's desktop-site page scale disagree, so fixed
    // controls and hit testing land outside the visible viewport.
    if (cssZoom() > 1.05 && window.visualViewport && window.visualViewport.scale > 1.05) {
      document.documentElement.style.zoom = '1';
    }
  }

  function needsPin() {
    const vv = window.visualViewport;
    if (!vv) return false;
    if (cssZoom() > 1.05 || vv.scale > 1.05) return true;
    return window.innerWidth - vv.width > 80;
  }

  function pinNav() {
    const nav = document.querySelector('nav');
    const vv = window.visualViewport;
    if (!nav || !vv || !needsPin()) return;
    const z = cssZoom();
    const h = nav.offsetHeight || 56;
    nav.style.position = 'fixed';
    nav.style.top = `${(vv.offsetTop + vv.height) / z - h}px`;
    nav.style.bottom = 'auto';
    nav.style.left = `${vv.offsetLeft / z}px`;
    nav.style.width = `${vv.width / z}px`;
    nav.style.right = 'auto';
    nav.style.zIndex = '90';
  }

  function placeCapture() {
    if (!phoneShell()) {
      section.style.position = '';
      section.style.top = '';
      section.style.left = '';
      section.style.width = '';
      section.style.height = '';
      section.style.zIndex = '';
      return;
    }
    const vv = window.visualViewport;
    const z = cssZoom();
    section.style.position = 'fixed';
    section.style.zIndex = '100';
    section.style.margin = '0';
    section.style.maxWidth = 'none';
    section.style.right = 'auto';
    section.style.bottom = 'auto';
    section.style.top = `${((vv ? vv.offsetTop : 0) / z)}px`;
    section.style.left = `${((vv ? vv.offsetLeft : 0) / z)}px`;
    const review = section.classList.contains('scan-review');
    const nav = document.querySelector('nav');
    let navSpace = 0;
    if (review && nav) {
      navSpace = (nav.offsetHeight || 76) + 10;
      nav.style.zIndex = '130';
    } else if (nav && nav.style.zIndex === '130') {
      nav.style.zIndex = '';
    }
    section.style.width = `${((vv ? vv.width : window.innerWidth) / z)}px`;
    section.style.height = `${((vv ? vv.height : window.innerHeight) / z) - navSpace}px`;
  }

  function markTight() {
    const vv = window.visualViewport;
    const live = section.classList.contains('on') && !section.classList.contains('scan-review');
    const tight = Boolean(vv && live && (vv.height < 220 || vv.width < 340));
    document.documentElement.classList.toggle('scan-tight', tight);
  }

  function enterCapture() {
    if (!phoneShell()) return;
    savedScroll = document.scrollingElement ? document.scrollingElement.scrollTop : window.scrollY;
    document.documentElement.classList.add('scan-cam');
    placeCapture();
    markTight();
    if (document.scrollingElement) document.scrollingElement.scrollTop = savedScroll;
    if (!enterCapture.bound) {
      enterCapture.bound = true;
      window.addEventListener('scroll', () => {
        if (!document.documentElement.classList.contains('scan-cam')) return;
        if (Math.abs(window.scrollY - savedScroll) > 1) window.scrollTo(0, savedScroll);
      });
    }
  }

  function leaveCapture() {
    document.documentElement.classList.remove('scan-cam', 'scan-tight');
    const nav = document.querySelector('nav');
    if (nav && nav.style.zIndex === '130') nav.style.zIndex = '';
    section.style.position = '';
    section.style.top = '';
    section.style.left = '';
    section.style.width = '';
    section.style.height = '';
    section.style.zIndex = '';
    section.style.margin = '';
    section.style.right = '';
    section.style.bottom = '';
    section.style.maxWidth = '';
    if (document.scrollingElement) document.scrollingElement.scrollTop = savedScroll;
  }

  function showCamError(err) {
    ui.step.hidden = true;
    ui.camRetry.hidden = false;
    const name = err && err.name;
    ui.camMsg.textContent = 'Camera is blocked. Allow it, or choose a photo.';
    ui.blocked.hidden = false;
  }

  async function lockRearZoom(stream) {
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function' || typeof track.applyConstraints !== 'function') return;
    let caps = null;
    try { caps = track.getCapabilities(); } catch { caps = null; }
    const zoom = caps && caps.zoom;
    if (!zoom || typeof zoom.min !== 'number' || typeof zoom.max !== 'number') return;
    const target = zoom.min <= 1 && zoom.max >= 1 ? 1 : zoom.min;
    try { await track.applyConstraints({ advanced: [{ zoom: target }] }); } catch { /* The camera stays at its own 1×. */ }
  }

  async function fillCameraList() {
    const select = ui.camera;
    if (!select) return;
    let devices = [];
    if (navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === 'function') {
      try {
        const listed = await navigator.mediaDevices.enumerateDevices();
        devices = listed.filter((device) => device.kind === 'videoinput');
      } catch { devices = []; }
    }
    const current = select.value || loadCameraChoice();
    select.replaceChildren();
    select.append(cameraOption('facing:environment', 'Rear 1×'), cameraOption('facing:user', 'Front'));
    devices.forEach((device, index) => {
      const label = device.label && device.label.trim() ? device.label.trim() : `Camera ${index + 1}`;
      select.append(cameraOption(`device:${device.deviceId}`, label));
    });
    const values = [...select.options].map((option) => option.value);
    select.value = values.includes(current) ? current : 'facing:environment';
    select.hidden = devices.length < 2;
  }

  async function openCamera(slot) {
    const my = ++camToken;
    releaseStream();
    ui.camSlot = slot === 'back' ? 'back' : 'front';
    captureSide = ui.camSlot;
    updateStep();
    ui.camMsg.textContent = '';
    ui.camRetry.hidden = true;
    if (ui.blocked) ui.blocked.hidden = true;
    ui.step.hidden = false;
    showLiveFinder();
    const listed = fillCameraList();
    if (captureKind(window) === 'native') {
      try {
        const facing = cameraChoice().facingMode || 'environment';
        const source = await startNativePreview(window, facing);
        if (my !== camToken) {
          await source.stop();
          return;
        }
        ui.nativePreview = source;
        if (ui.video) ui.video.hidden = true;
        if (ui.torch) ui.torch.hidden = true;
        await listed;
        return;
      } catch {
        if (my !== camToken) return;
        ui.nativePreview = null;
      }
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      await listed;
      ui.camMsg.textContent = 'Camera is blocked. Allow it, or choose a photo.';
      ui.camRetry.hidden = false;
      ui.blocked.hidden = false;
      return;
    }
    let stream = null;
    let failure = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia(cameraConstraints(cameraChoice()));
    } catch (err) {
      failure = err;
      if (cameraChoice().deviceId) {
        try { stream = await navigator.mediaDevices.getUserMedia(cameraConstraints({ facingMode: 'environment' })); }
        catch (err2) { failure = err2; }
      }
    }
    if (my !== camToken) {
      if (stream) stream.getTracks().forEach((track) => track.stop());
      return;
    }
    if (!stream) {
      showCamError(failure);
      await fillCameraList();
      return;
    }
    ui.stream = stream;
    const track = stream.getVideoTracks()[0];
    const caps = track && track.getCapabilities && track.getCapabilities();
    if (ui.torch) ui.torch.hidden = !(caps && caps.torch);
    await lockRearZoom(stream);
    if (my !== camToken) {
      releaseStream();
      return;
    }
    ui.video.playsInline = true;
    ui.video.muted = true;
    try { ui.video.srcObject = stream; } catch { /* A test double is not a real stream. The preview element is already on screen. */ }
    showLiveFinder();
    try { await ui.video.play(); } catch { /* The shutter still works after the video is ready. */ }
    await fillCameraList();
    if (my !== camToken || !ui.stream) return;
    showLiveFinder();
    ui.stopLive = startLive(ui.video, {
      ratios() {
        const value = ui.game && ui.game.value;
        if (!value || value === 'all') return [59 / 86, 63 / 88];
        const size = guideForSelect(value);
        return [size.w / size.h];
      },
      onFrame(view) {
        if (ui.align) ui.align.textContent = view.hint;
        if (ui.tightNote) ui.tightNote.textContent = view.hint;
        if (ui.setCaptureProgress) ui.setCaptureProgress(view.progress);
        if (ui.dev && !ui.dev.hidden) {
          const lens = ui.camera && ui.camera.selectedOptions[0] ? ui.camera.selectedOptions[0].textContent : 'Rear 1×';
          const torchOn = ui.torch && ui.torch.getAttribute('aria-pressed') === 'true';
          if (Number.isFinite(view.judgeMs)) ui.dev.dataset.ms = String(view.judgeMs);
          ui.dev.textContent = formatDevLine({ lens, torchOn, judgeMs: view.judgeMs });
        }
        drawLiveQuad(ui.liveEdge, ui.video, view.quad, view.code);
      },
      onCapture() {
        useFrame().catch(() => {
          ui.camMsg.textContent = 'The frame could not be copied. You can still use the shutter.';
          ui.blocked.hidden = false;
        });
      },
    });
  }

  function renderCloseups() {
    const host = ui.edgesHost;
    if (!host) return;
    host.replaceChildren();
    const sides = ['front', 'back'].filter((side) => slots[side].flat);
    if (!sides.length) {
      host.hidden = true;
      renderPhase2();
      return;
    }
    host.hidden = false;
    const title = document.createElement('h3');
    title.textContent = 'Corner and edge close-ups';
    host.append(title);
    for (const side of sides) {
      const report = inspectSide(slots[side].flat.rgba, 500, 700, side, { edgesOk: slots[side].flat.edgesOk !== false });
      const note = document.createElement('p');
      note.className = 'note';
      note.textContent = report.note;
      host.append(note);
      const row = document.createElement('div');
      row.className = 'scan-crops';
      for (const item of report.crops) {
        const cell = document.createElement('div');
        cell.className = 'scan-crop';
        const canvas = document.createElement('canvas');
        canvas.width = item.width;
        canvas.height = item.height;
        canvas.getContext('2d').putImageData(new ImageData(item.rgba, item.width, item.height), 0, 0);
        const label = document.createElement('p');
        label.textContent = `${item.label}. ${item.text}`;
        cell.append(canvas, label);
        row.append(cell);
      }
      host.append(row);
    }
    renderArt();
    renderDefects();
    renderPhase2();
  }

  let officialArt = null;
  let officialUrl = '';

  function renderArt() {
    const host = ui.artHost;
    if (!host) return;
    const flat = slots.front.flat;
    const note = host.querySelector('p');
    if (!flat) {
      host.hidden = true;
      renderPhase2();
      return;
    }
    host.hidden = false;
    if (!officialArt) {
      note.textContent = matchArtwork(flat.rgba, flat.width, flat.height, null, 0, 0).note;
    } else {
      note.textContent = matchArtwork(flat.rgba, flat.width, flat.height, officialArt.rgba, officialArt.width, officialArt.height).note;
    }
    renderPhase2();
  }

  function rememberOfficial(url) {
    if (!url) {
      officialUrl = '';
      officialArt = null;
      renderArt();
      return;
    }
    if (url === officialUrl) {
      renderArt();
      return;
    }
    officialUrl = url;
    officialArt = null;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (officialUrl !== url) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const shot = ctx.getImageData(0, 0, canvas.width, canvas.height);
        officialArt = { rgba: shot.data, width: canvas.width, height: canvas.height };
      } catch {
        officialArt = null;
      }
      renderArt();
    };
    img.onerror = () => {
      if (officialUrl !== url) return;
      officialArt = null;
      renderArt();
    };
    img.src = url;
  }

  function renderDefects() {
    const reports = ['front', 'back'].filter((side) => slots[side].flat).map((side) => inspectSide(slots[side].flat.rgba, 500, 700, side, { edgesOk: slots[side].flat.edgesOk !== false }));
    const map = buildDefectMap(reports, tiltReport);
    const host = ui.defectHost;
    if (host) {
      host.hidden = reports.length === 0;
      const note = host.querySelector('p');
      if (note) note.textContent = map.note;
    }
    const layer = ui.defectLayer;
    if (!layer) return;
    layer.replaceChildren();
    const shown = captureSide === 'back' ? 'back' : 'front';
    for (const mark of map.marks) {
      if (!mark.id.startsWith(shown) && !mark.id.startsWith('tilt-')) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'scan-defect';
      btn.style.left = `${mark.x * 100}%`;
      btn.style.top = `${mark.y * 100}%`;
      btn.style.width = `${Math.max(mark.w * 100, 8)}%`;
      btn.style.height = `${Math.max(mark.h * 100, 6)}%`;
      btn.textContent = mark.label;
      btn.setAttribute('aria-label', mark.label);
      btn.addEventListener('click', () => {
        const note = ui.defectHost && ui.defectHost.querySelector('p');
        if (note) note.textContent = `${mark.label}. ${mark.detail}`;
      });
      layer.append(btn);
    }
  }

  let lastGrades = null;
  let confirmedName = '';
  let savedToken = '';
  let liveThumb = null;
  const scanSession = createSession();

  function finishSentence(part) {
    const text = String(part || '').trim();
    if (!text) return '';
    return /[.!?]$/.test(text) ? text : `${text}.`;
  }

  function recentWhen(at) {
    const date = new Date(at || Date.now());
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startThen = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const days = Math.round((startToday - startThen) / 86400000);
    const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (days === 0) return `Today ${time}`;
    if (days === 1) return `Yesterday ${time}`;
    return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
  }

  function openIdentify() {
    const sheet = document.getElementById('scan-identify');
    if (!sheet) return;
    sheet.hidden = false;
  }

  function rememberThumb(at) {
    const source = slots.front.canvas;
    if (!source) return;
    const thumb = document.createElement('canvas');
    thumb.width = 72;
    thumb.height = 100;
    thumb.getContext('2d').drawImage(source, 0, 0, 72, 100);
    liveThumb = { at, thumb };
  }

  function setPricePlaceholder() {
    if (!ui.prices) return;
    ui.prices.replaceChildren();
    const heading = document.createElement('h3');
    heading.textContent = 'Stored catalog figures';
    const cta = document.createElement('button');
    cta.type = 'button';
    cta.id = 'scan-confirm-price';
    cta.className = 'scan-price-cta';
    cta.textContent = 'Confirm card to see price';
    cta.addEventListener('click', openIdentify);
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = 'Confirm a catalog row to see stored prices.';
    ui.prices.append(heading, cta, note);
    if (ui.identity && ui.identity.childElementCount === 0) {
      ui.identity.replaceChildren();
      const name = document.createElement('h2');
      name.className = 'scan-hero-name';
      name.textContent = 'Unnamed card';
      ui.identity.append(name);
    }
  }

  function seenChecks(side, centeringText, canvas, hasBack) {
    const seen = {};
    seen.centering = centeringText ? { state: 'ok', cap: 9 } : { state: 'unseen' };
    for (const key of ['corners', 'edges', 'surface']) {
      const score = side[key] && side[key].score;
      seen[key] = score == null ? { state: 'unseen' } : { state: 'ok' };
    }
    if (!hasBack) seen.back = { state: 'unseen' };
    let report = null;
    try {
      if (canvas && canvas.width > 2) {
        const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        report = inspect(data.data, canvas.width, canvas.height);
      }
    } catch { report = null; }
    for (const id of ['stain', 'foil', 'edition', 'authenticity', 'print', 'whitening', 'ding', 'scratch', 'dent', 'crease', 'warp', 'glare', 'nick']) {
      const item = report && report.results ? report.results[id] : null;
      if (!item || item.state === 'unchecked') seen[id] = { state: 'unseen' };
      else if (item.state === 'found') seen[id] = { state: 'found' };
      else seen[id] = { state: 'ok' };
    }
    return seen;
  }

  function paintGradeHero(host, grade) {
    if (!host) return;
    let hero = host.querySelector('.scan-grade-hero');
    if (!hero) {
      hero = document.createElement('div');
      hero.className = 'scan-grade-hero';
      host.prepend(hero);
    }
    hero.replaceChildren();
    if (!grade || grade.refused) return;
    const wide = grade.confidence === 'Low' && Number.isFinite(grade.low) && Number.isFinite(grade.high) && grade.high - grade.low >= 4;
    const num = document.createElement('b');
    num.className = wide ? 'scan-grade-point is-range' : 'scan-grade-point';
    num.textContent = wide ? `PSA ${grade.low}–${grade.high}, likely ~${grade.point}` : String(grade.point);
    const chip = document.createElement('span');
    chip.className = 'scan-chip';
    chip.textContent = grade.confidence;
    hero.append(num, chip);
    if (!wide && grade.rangeText) {
      const range = document.createElement('span');
      range.className = 'scan-grade-range-text';
      range.textContent = grade.rangeText;
      hero.insertBefore(range, chip);
    }
  }

  function paintCheckGrid(host, seen, grade) {
    if (!host) return;
    let grid = host.querySelector('.scan-check-grid');
    if (!grid) {
      grid = document.createElement('div');
      grid.className = 'scan-check-grid';
      host.append(grid);
    }
    grid.replaceChildren();
    const labels = {
      centering: 'Centering', corners: 'Corners', edges: 'Edges', surface: 'Surface',
      whitening: 'Whitening', scratch: 'Scratches', dent: 'Dents', crease: 'Creases',
      warp: 'Warping', stain: 'Stains', foil: 'Foil wear', print: 'Print quality',
      edition: 'Edition', authenticity: 'Authenticity',
    };
    for (const [id, label] of Object.entries(labels)) {
      const item = seen[id] || { state: 'unseen' };
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'scan-check';
      const name = document.createElement('span');
      name.textContent = label;
      const chip = document.createElement('span');
      chip.className = 'scan-chip';
      chip.textContent = item.state === 'unseen' ? "Couldn't see" : item.state === 'estimated' ? 'Estimated' : 'Measured';
      const value = document.createElement('b');
      value.textContent = item.state === 'found' ? 'Issue seen' : item.state === 'ok' ? 'No issue seen' : '—';
      btn.append(name, value, chip);
      btn.addEventListener('click', () => openCheckSheet(label, item, grade));
      grid.append(btn);
    }
    let tip = host.querySelector('.scan-improve');
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'scan-improve';
      host.append(tip);
    }
    tip.textContent = !grade || grade.refused || grade.confidence === 'High'
      ? ''
      : 'Improve this estimate. Retake in even light so more of the card can be measured.';
  }

  function openCheckSheet(label, item, grade) {
    let sheet = document.getElementById('scan-check-sheet');
    if (!sheet) {
      sheet = document.createElement('div');
      sheet.id = 'scan-check-sheet';
      sheet.className = 'scan-identify';
      const panel = document.createElement('div');
      panel.className = 'scan-sheet-panel';
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = 'Close';
      close.addEventListener('click', () => { sheet.hidden = true; });
      const title = document.createElement('h3');
      title.id = 'scan-check-title';
      const body = document.createElement('p');
      body.id = 'scan-check-body';
      panel.append(close, title, body);
      sheet.append(panel);
      const root = document.getElementById('v-scan');
      if (root) root.append(sheet);
    }
    sheet.hidden = false;
    sheet.querySelector('#scan-check-title').textContent = label;
    const state = item.state === 'found'
      ? 'Something stood out in this area.'
      : item.state === 'ok'
        ? 'This area was measured. No issue stood out.'
        : "Couldn't see this area.";
    const tip = item.state === 'unseen' ? ' Retake with the card flat and evenly lit.' : '';
    sheet.querySelector('#scan-check-body').textContent = `${state}${tip} ${grade && grade.reason ? grade.reason : ''}`.trim();
  }

  function paintGradeChips(host, headline, confidenceLine) {
    if (!host) return;
    let chips = host.querySelector('.scan-chips');
    if (!chips) {
      chips = document.createElement('div');
      chips.className = 'scan-chips';
      const note = host.querySelector('p');
      host.insertBefore(chips, note);
    }
    chips.replaceChildren();
    const add = (label, kind) => {
      const chip = document.createElement('span');
      chip.className = `scan-chip scan-chip-${kind}`;
      chip.textContent = label;
      chips.append(chip);
    };
    if (headline === ESTIMATE_UNAVAILABLE || confidenceLine.startsWith('Low')) add('Retake needed', 'warn');
    add(confidenceLine.replace(/\.$/, ''), 'muted');
    let why = host.querySelector('.scan-why');
    if (!why) {
      why = document.createElement('details');
      why.className = 'scan-why';
      const summary = document.createElement('summary');
      summary.textContent = 'Why?';
      why.append(summary);
      host.append(why);
    }
    const note = host.querySelector('p');
    if (note && note.parentElement !== why) why.append(note);
  }

  function showCheck(host, text) {
    if (!host) return;
    host.hidden = false;
    const note = host.querySelector('p');
    if (note) note.textContent = text;
  }

  function renderPhase2() {
    const flat = slots.front.flat;
    let rgba = flat && flat.rgba;
    let width = flat && flat.width;
    let height = flat && flat.height;
    if (!rgba && slots.front.canvas) {
      const shot = slots.front.canvas.getContext('2d').getImageData(0, 0, slots.front.canvas.width, slots.front.canvas.height);
      rgba = shot.data;
      width = shot.width;
      height = shot.height;
    }
    if (!rgba) {
      for (const host of [ui.stainHost, ui.creaseHost, ui.foilHost, ui.markHost, ui.consistencyHost, ui.printHost, ui.rangeHost, ui.worthHost]) {
        if (host) host.hidden = true;
      }
      return;
    }
    const stains = findStains(rgba, width, height);
    const creases = findCreases(rgba, width, height);
    const foil = findFoilWear(rgba, width, height);
    const marks = readMarks(rgba, width, height, ui.text ? ui.text.value : '');
    const reference = officialArt ? { rgba: officialArt.rgba, width: officialArt.width, height: officialArt.height } : null;
    const consistency = compareReference({ rgba, width, height }, reference);
    const photo = printQuality(rgba, width, height, reference);
    if (!flat) photo.poor = true;
    const gray = grayOf(rgba, width, height);
    const manual = slots.front.manual;
    let centeringText = '';
    const stored = slots.front.centerReading;
    if (AUTO_CENTERING && stored && stored.state === 'ok' && Number.isFinite(stored.lr)) {
      const right = 100 - stored.lr;
      centeringText = `Centering: ${stored.lr.toFixed(1)}/${right.toFixed(1)} left/right.`;
    } else if (manual && Number.isFinite(manual.leftPct) && Number.isFinite(manual.topPct)) {
      centeringText = `Centering: ${manual.leftPct.toFixed(1)}/${manual.rightPct.toFixed(1)} left/right. ${manual.topPct.toFixed(1)}/${manual.bottomPct.toFixed(1)} top/bottom.`;
    }
    const side = gradeSide(gray, width, height, centeringText, Boolean(flat));
    if (!centeringText && side.centering) {
      side.centering.score = null;
      side.centering.note = 'Centering is not measured.';
    }
    const photoGrade = gradePhoto({ front: { flattened: true, marks: side }, back: null, frontBack: false });
    const range = estimateRange(photoGrade, photo);
    const fee = ui.feeInput ? ui.feeInput.value : '';
    const rate = typeof globalThis.FX === 'number' ? globalThis.FX : null;
    const worth = gradingWorth({ grades: lastGrades, low: range.low, high: range.high, feeCad: fee, rate });
    showCheck(ui.stainHost, stains.note);
    showCheck(ui.creaseHost, creases.note);
    showCheck(ui.foilHost, foil.note);
    showCheck(ui.markHost, marks.note);
    showCheck(ui.consistencyHost, consistency.note);
    showCheck(ui.printHost, photo.note);
    const rangeNotes = flat ? range.notes : ['The card outline was not straightened, so these readings are less reliable.', ...range.notes];
    if (!slots.back || !slots.back.canvas) rangeNotes.push('No back photo. Back centering is not checked.');
    if (!centeringText) {
      let said = false;
      for (let i = 0; i < rangeNotes.length; i++) {
        if (rangeNotes[i] === 'This is a range from the photo scores for centering, corners, edges, and surface. It is not a PSA grade and not a single promised grade.') {
          rangeNotes[i] = 'This is a range from the photo scores for corners, edges, and surface. Centering is not measured. It is not a PSA grade and not a single promised grade.';
          said = true;
        }
      }
      if (!said) rangeNotes.push('Centering is not measured.');
    }
    const gradeHeading = ui.rangeHost.querySelector('h3');
    if (gradeHeading) gradeHeading.hidden = true;
    const oldScores = ui.rangeHost.querySelector('.scan-grid');
    if (oldScores) oldScores.remove();
    const seen = seenChecks(side, centeringText, slots.front.canvas, Boolean(slots.back && slots.back.canvas));
    const bestGrade = gradeEstimate({ hasCard: Boolean(slots.front.canvas), seen });
    let headline = bestGrade.refused
      ? ESTIMATE_UNAVAILABLE
      : [bestGrade.headline, bestGrade.rangeText].filter(Boolean).join(' ');
    const confidenceLine = bestGrade.refused
      ? 'Low confidence.'
      : `${bestGrade.confidence} confidence.`;
    if (!bestGrade.refused && bestGrade.confidence === 'Low') {
      rangeNotes.push('Retake in even light to improve this estimate.');
    }
    paintGradeHero(ui.rangeHost, bestGrade);
    paintCheckGrid(ui.rangeHost, seen, bestGrade);
    const alreadySaid = rangeNotes.some((part) => String(part || '').toLowerCase().includes(confidenceLine.replace(/\.$/, '').toLowerCase()));
    const explanation = [headline, alreadySaid ? '' : confidenceLine, 'This estimate is not an official grade and this app is not affiliated with PSA.', ...rangeNotes].map(finishSentence).filter(Boolean).join(' ');
    showCheck(ui.rangeHost, explanation);
    paintGradeChips(ui.rangeHost, headline, confidenceLine);
    showCheck(ui.worthHost, `Estimate, not a PSA grade. ${worth.text}`);
    const token = `${width}x${height}:${rgba[0]}:${rgba[rgba.length - 1]}:${flat ? 'flat' : 'raw'}`;
    if (token === savedToken) return;
    savedToken = token;
    if (!bestGrade.refused && window.CardDealsPlatform) window.CardDealsPlatform.haptic('reveal');
    const summary = [headline]
      .concat(!bestGrade.refused && bestGrade.confidence === 'Low' ? ['Retake in even light to improve this estimate.'] : [])
      .concat(stains.status && stains.status !== 'clear' ? [stains.note] : [])
      .concat(creases.status && creases.status !== 'clear' ? [creases.note] : [])
      .map(finishSentence)
      .filter(Boolean)
      .join(' ');
    const at = Date.now();
    rememberThumb(at);
    openScanHistory().then((store) => saveScan(store, {
      at,
      version: HISTORY_VERSION,
      name: confirmedName || 'Unnamed card',
      game: selectedGame().id,
      gameLabel: selectedGame().label,
      summary,
    })).then((result) => refreshHistory(result && result.reason)).catch(() => refreshHistory('The scan was not saved on this phone.'));
  }

  function refreshHistory(extra) {
    openScanHistory().then((store) => Promise.all([store, store.list()])).then(([store, rows]) => {
      if (!ui.historyList) return;
      ui.historyList.replaceChildren();
      const where = store.persistent ? 'on this phone' : 'for this visit only';
      if (ui.historyNote) {
        ui.historyNote.textContent = extra || (rows.length
          ? `${rows.length} saved ${where}. Nothing was uploaded.`
          : `No scans saved ${where}.`);
      }
      for (const row of rows) {
        const line = document.createElement('article');
        line.className = 'scan-history-row';
        const thumb = document.createElement('span');
        thumb.className = 'scan-history-thumb';
        const name = row.name || 'Unnamed card';
        if (liveThumb && row.at === liveThumb.at) {
          const shot = document.createElement('canvas');
          shot.width = liveThumb.thumb.width;
          shot.height = liveThumb.thumb.height;
          shot.getContext('2d').drawImage(liveThumb.thumb, 0, 0);
          thumb.append(shot);
        } else {
          thumb.textContent = name.replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, 1).toUpperCase() || '?';
        }
        const body = document.createElement('div');
        const head = document.createElement('div');
        head.className = 'scan-history-head';
        const title = document.createElement('strong');
        title.textContent = row.gameLabel ? `${name} · ${row.gameLabel}` : name;
        const chip = document.createElement('span');
        const summaryText = presentScan(row);
        const needsRetake = /unavailable|retake/i.test(summaryText);
        chip.className = needsRetake ? 'scan-chip scan-chip-warn' : 'scan-chip';
        chip.textContent = needsRetake ? 'Retake needed' : 'Saved';
        head.append(title, chip);
        const time = document.createElement('time');
        time.dateTime = new Date(row.at || Date.now()).toISOString();
        time.textContent = recentWhen(row.at);
        const note = document.createElement('p');
        note.className = 'scan-history-note';
        note.textContent = summaryText;
        body.append(head, time, note);
        line.append(thumb, body);
        ui.historyList.append(line);
      }
    }).catch(() => {
      if (ui.historyNote) ui.historyNote.textContent = 'Saved scans on this phone could not be read.';
    });
  }

  function clearLiveOverlay() {
    const canvas = ui.liveEdge;
    if (!canvas) return;
    canvas.width = 0;
    canvas.height = 0;
  }

  function showLiveFinder() {
    if (!ui.video) return;
    ui.video.hidden = false;
    ui.video.style.visibility = 'visible';
    const half = document.getElementById('scan-zoom-half');
    const scale = half && half.classList.contains('on') ? 0.5 : 1;
    ui.video.style.transform = `scale(${scale})`;
    ui.outline.hidden = false;
    ui.viewport.hidden = true;
    ui.backView.hidden = true;
  }

  function releaseStream() {
    if (ui.stopLive) {
      ui.stopLive();
      ui.stopLive = null;
    }
    if (ui.setCaptureProgress) ui.setCaptureProgress(0);
    if (ui.align) ui.align.textContent = 'Align the card in the frame.';
    clearLiveOverlay();
    if (ui.nativePreview) {
      const preview = ui.nativePreview;
      ui.nativePreview = null;
      preview.stop().catch(() => {});
    }
    if (ui.stream) {
      for (const track of ui.stream.getTracks()) track.stop();
      ui.stream = null;
    }
    if (ui.video) {
      try { ui.video.pause(); } catch { /* The preview was already idle. */ }
      ui.video.srcObject = null;
      ui.video.style.transform = '';
      ui.video.style.visibility = 'hidden';
    }
  }

  function stopCamera() {
    camToken += 1;
    releaseStream();
    ui.video.hidden = true;
    ui.camStop.hidden = true;
    showActive();
  }

  let resumeCamera = false;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      resumeCamera = Boolean(ui.stream);
      releaseStream();
      if (ui.video) ui.video.hidden = true;
      return;
    }
    if (resumeCamera) {
      resumeCamera = false;
      openCamera(ui.camSlot || 'front');
    }
  });
  window.addEventListener('pagehide', () => {
    resumeCamera = false;
    releaseStream();
  });

  function pulseCapture() {
    const flash = document.getElementById('scan-capture-flash');
    if (flash) {
      flash.dataset.fired = '1';
      flash.classList.remove('on');
      void flash.offsetWidth;
      flash.classList.add('on');
    }
    if (window.CardDealsPlatform) window.CardDealsPlatform.haptic('capture');
    else try { navigator.vibrate?.(18); } catch { /* This phone has no haptic. */ }
  }

  async function frameFromNative() {
    const raw = await ui.nativePreview.capture();
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('frame'));
      el.src = `data:image/jpeg;base64,${raw}`;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    return canvas;
  }

  async function useFrame() {
    if (ui.nativePreview) {
      let canvas = null;
      try { canvas = await frameFromNative(); } catch { canvas = null; }
      if (!canvas) {
        ui.camMsg.textContent = 'The frame could not be copied. You can still use the shutter.';
        ui.blocked.hidden = false;
        return;
      }
      pulseCapture();
      const slot = ui.camSlot || activeSlot();
      stopCamera();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
      releaseCanvas(canvas);
      if (!blob) {
        ui.camMsg.textContent = 'The frame could not be copied. You can still upload a photo.';
        ui.blocked.hidden = false;
        return;
      }
      await loadFile(slot, new File([blob], 'camera.jpg', { type: 'image/jpeg' }), { fromCamera: true });
      return;
    }
    const box = captureSize(ui.video.videoWidth, ui.video.videoHeight);
    if (!box) {
      ui.camMsg.textContent = 'The camera has no frame yet.';
      ui.blocked.hidden = false;
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = box.width;
    canvas.height = box.height;
    canvas.getContext('2d').drawImage(ui.video, 0, 0, box.width, box.height);
    pulseCapture();
    const slot = ui.camSlot || activeSlot();
    stopCamera();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    releaseCanvas(canvas);
    if (!blob) {
      ui.camMsg.textContent = 'The frame could not be copied. You can still upload a photo.';
      ui.blocked.hidden = false;
      return;
    }
    await loadFile(slot, new File([blob], 'camera.jpg', { type: 'image/jpeg' }), { fromCamera: true });
  }

  async function readFront() {
    if (!slots.front.canvas) return;
    window.clearTimeout(idleTimer);
    abort?.abort();
    const controller = new AbortController();
    abort = controller;
    ui.readBtn.disabled = true;
    ui.cancelBtn.hidden = false;
    ui.progress.textContent = 'Starting the on-device text reader.';
    const sample = cropCanvas(slots.front.canvas, cropFractions());
    try {
      const reader = await readerOnce();
      const { readCardImage } = await import('./ocr.js');
      const text = await readCardImage(reader, sample, {
        signal: controller.signal,
        onProgress: showProgress,
      });
      if (controller.signal.aborted) return;
      ui.text.value = text;
      ui.progress.textContent = 'Text read on this device. Correct it if the words are wrong, then match again.';
      renderMatch(matchText(rows, text));
    } catch (err) {
      if (controller.signal.aborted || (err && err.name === 'AbortError')) {
        ui.progress.textContent = 'Cancelled. The photo was not uploaded.';
      } else {
        ui.progress.textContent = 'The on-device text reader failed. You can type the card text or search the list. The photo was not uploaded.';
      }
    } finally {
      releaseCanvas(sample);
      ui.cancelBtn.hidden = true;
      ui.readBtn.disabled = !slots.front.canvas;
      if (abort === controller) abort = null;
    }
  }

  function readerOnce() {
    if (!readerPromise) {
      readerPromise = import('./ocr.js').then((mod) => mod.openReader()).catch((err) => {
        readerPromise = null;
        throw err;
      });
    }
    return readerPromise;
  }

  function showProgress(message) {
    if (!message || typeof message !== 'object') return;
    const status = String(message.status || '');
    const labels = {
      'loading tesseract core': 'Loading the on-device text reader',
      'loading language traineddata': 'Loading English text data onto this device',
      'initializing tesseract': 'Starting the text reader',
      'initializing api': 'Starting the text reader',
      'recognizing text': 'Reading the photo',
    };
    const label = labels[status] || 'Working on this device';
    if (status === 'recognizing text' && typeof message.progress === 'number') {
      ui.progress.textContent = `${label}. Library progress ${Math.round(message.progress * 100)}%. This is job progress, not an identification score.`;
    } else {
      ui.progress.textContent = `${label}.`;
    }
  }

  function renderMatch(result) {
    confirmedKey = null;
    confirmedName = '';
    lastGrades = null;
    ui.identity.replaceChildren();
    setPricePlaceholder();
    resetMarket();
    ui.summary.replaceChildren();
    if (result.empty) {
      ui.summary.textContent = 'No text yet.';
    } else {
      const bits = [
        result.readCodes.length ? `Set codes read: ${result.readCodes.join(', ')}.` : 'No set code was read.',
        result.readLanguage ? `Language tag in the text: ${result.readLanguage}.` : 'No language tag was read.',
        result.readEdition ? `Edition text: ${result.readEdition}.` : 'No edition text was read.',
        result.readRarity ? `Rarity text: ${result.readRarity}.` : 'No rarity text was read.',
      ];
      const unknown = result.readCodes.filter((code) => !rows.some((row) => row.parsed.setCode === code));
      if (unknown.length) bits.push(`These codes are not in the loaded list: ${unknown.join(', ')}.`);
      ui.summary.textContent = bits.join(' ');
    }
    ui.results.replaceChildren();
    if (!result.candidates.length) {
      ui.results.append(text('No loaded row matched that text. Search the list or correct the text. The print is unknown.'));
      renderPhase2();
      return;
    }
    const lead = result.ambiguous
      ? 'More than one row fits, or the set code was not an exact clean match. Choose a row. Prices stay hidden until you do.'
      : 'One row matches the set code that was read. Confirm it before prices are shown.';
    ui.results.append(text(lead));
    for (const candidate of result.candidates) {
      const row = rows.find((item) => item.key === candidate.key);
      if (!row) continue;
      ui.results.append(rowButton(row, candidate.evidence));
    }
    if (result.hiddenCount) ui.results.append(text(`${result.hiddenCount} more rows matched. Search to narrow them.`));
    renderPhase2();
  }

  function renderSearch(query) {
    const hits = searchCatalog(rows, query);
    if (!query.trim()) return;
    ui.results.replaceChildren(text(hits.length ? 'Search results. Choose a row to use it.' : 'No loaded row contains those words.'));
    for (const row of hits) ui.results.append(rowButton(row, []));
  }

  function rowButton(row, evidence) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn g scan-pick';
    button.dataset.key = row.key;
    const title = document.createElement('span');
    const bits = [row.name];
    if (row.parsed.setCode) bits.push(row.parsed.setCode);
    else bits.push('no set code');
    if (row.slug) bits.push(row.slug);
    if (row.kind === 'collection') bits.push('collection note');
    title.textContent = bits.join(' · ');
    button.append(title);
    if (evidence && evidence.length) {
      const ev = document.createElement('span');
      ev.className = 'scan-ev';
      ev.textContent = evidence.join(' ');
      button.append(ev);
    }
    return button;
  }

  function readNotes(side) {
    const group = ui.notes[side];
    return {
      corners: group.corners.value,
      edges: group.edges.value,
      surface: group.surface.value,
    };
  }

  async function confirmRow(row) {
    confirmedKey = row.key;
    confirmedName = row.name || '';
    ui.identity.replaceChildren();
    const banner = document.createElement('p');
    banner.className = 'scan-warn';
    banner.textContent = row.parsed.setCode
      ? COPY.confirm
      : `${COPY.confirm} This row does not name a set code. Prices below belong to the stored catalog row only. The exact print is unavailable.`;
    ui.identity.append(banner);
    const grid = document.createElement('div');
    grid.className = 'scan-id';
    for (const [label, value] of identityFields(row)) {
      const k = document.createElement('b');
      k.textContent = label;
      const v = document.createElement('span');
      v.textContent = value;
      grid.append(k, v);
    }
    ui.identity.append(grid);
    const nameSheet = document.getElementById('scan-identify');
    if (nameSheet) nameSheet.hidden = true;
    const foil = document.createElement('label');
    foil.className = 'scan-toggle';
    const foilBox = document.createElement('input');
    foilBox.type = 'checkbox';
    foilBox.id = 'scan-foil-toggle';
    foil.append(foilBox, document.createTextNode(' Foil or etched. This does not change the stored price.'));
    ui.identity.append(foil);
    const entry = addToSession(scanSession, {
      name: row.name,
      set: row.parsed && row.parsed.setCode,
      number: row.parsed && row.parsed.collectorNumber,
      variant: row.parsed && (row.parsed.edition || row.parsed.finish),
    });
    foilBox.addEventListener('change', () => {
      entry.foil = foilBox.checked;
      renderSession();
    });
    renderSession();
    if (ui.sessionSound && ui.sessionSound.checked) cue(true);
    ui.prices.replaceChildren(text('Loading stored prices…'));
    resetMarket();
    try {
      const report = await lookup.report(row);
      if (confirmedKey !== row.key) return;
      const rate = typeof globalThis.FX === 'number' ? globalThis.FX : null;
      entry.cad = storedCad(report && report.grades, rate);
      renderSession();
      renderPrices(report);
      let market = emptyMarket();
      if (row.id) market = await book.load(row.game, row.id);
      if (confirmedKey !== row.key) return;
      renderMarket(market);
      renderChart(market);
      renderGaugeSet(report, market);
    } catch {
      if (confirmedKey !== row.key) return;
      ui.prices.replaceChildren(text('Stored prices could not be read. Nothing was sent out.'));
    }
  }

  function renderSession() {
    if (!ui.sessionList) return;
    ui.sessionList.replaceChildren();
    const total = sessionTotal(scanSession);
    const head = document.createElement('p');
    head.textContent = total.cad == null
      ? `${total.count} in this session. Session total: Unavailable until every card has a stored price.`
      : `${total.count} in this session. Session total: CAD ${total.cad.toFixed(2)}.`;
    ui.sessionList.append(head);
    scanSession.items.forEach((item, index) => {
      const block = document.createElement('div');
      block.className = 'scan-session';
      const title = document.createElement('p');
      title.textContent = item.gameLabel ? `${item.name} · ${item.gameLabel}` : item.name;
      block.append(title);
      for (const [key, label] of [['qty', 'Quantity'], ['set', 'Set'], ['condition', 'Condition']]) {
        const labelEl = document.createElement('label');
        labelEl.textContent = label;
        const input = document.createElement('input');
        input.value = item[key];
        input.addEventListener('input', () => {
          item[key] = key === 'qty' ? Math.max(1, Math.round(Number(input.value) || 1)) : input.value;
          if (key === 'qty') head.textContent = sessionTotal(scanSession).cad == null
            ? `${sessionTotal(scanSession).count} in this session. Session total: Unavailable until every card has a stored price.`
            : `${sessionTotal(scanSession).count} in this session. Session total: CAD ${sessionTotal(scanSession).cad.toFixed(2)}.`;
        });
        labelEl.append(input);
        block.append(labelEl);
      }
      ui.sessionList.append(block);
    });
  }

  function renderPrices(report) {
    lastGrades = report && report.grades ? report.grades : null;
    renderPhase2();
    ui.prices.replaceChildren();
    const intro = document.createElement('p');
    intro.textContent = report.exactSetNamed
      ? 'Stored catalog figures for the confirmed row. Grades with no stored figure stay unavailable. Amounts are the stored currency, with no conversion.'
      : 'Stored catalog figures for the confirmed row. The row does not name a set, so these figures are not an exact-print quote. Amounts are the stored currency, with no conversion.';
    ui.prices.append(intro);
    if (report.historyStart) {
      const start = document.createElement('p');
      start.className = 'note';
      start.textContent = `Earliest shipped history point: ${report.historyStart}.`;
      ui.prices.append(start);
    }
    const wrap = document.createElement('div');
    wrap.className = 'scan-table-wrap';
    const table = document.createElement('table');
    const head = document.createElement('tr');
    for (const label of ['Grade', 'Price', 'Currency', 'Source', 'Observed', 'Sales count', 'Notes']) {
      const th = document.createElement('th');
      th.textContent = label;
      head.append(th);
    }
    const thead = document.createElement('thead');
    thead.append(head);
    const body = document.createElement('tbody');
    for (const grade of ['ungraded', 'psa5', 'psa6', 'psa7', 'psa8', 'psa9', 'psa10']) {
      for (const item of report.grades[grade]) body.append(priceRow(item));
    }
    table.append(thead, body);
    wrap.append(table);
    ui.prices.append(wrap);
  }

  function resetMarket() {
    ui.sold.replaceChildren(text('Confirm a catalog row to see completed sales and asking prices.'));
    ui.asks.replaceChildren();
    ui.chartTitle.textContent = '';
    ui.chartNote.textContent = '';
    ui.chart.hidden = true;
    ui.gauges.replaceChildren();
  }

  function renderMarket(market) {
    fillQuotes(ui.sold, COPY.sold, market.sold, 'No sourced completed sales for this catalog row.');
    fillQuotes(ui.asks, COPY.ask, market.ask, 'No sourced asking prices for this catalog row.');
    const stale = market.sold.some((row) => row.stale) || market.ask.some((row) => row.stale);
    if (stale && ui.fresh && ui.fresh.hidden) {
      ui.fresh.hidden = false;
      ui.fresh.textContent = 'Some stored prices are past their check date.';
    }
  }

  function renderChart(market) {
    const sold = market.sold.map((row) => ({ price: row.price, observedAt: row.observedAt }));
    const asks = market.ask.map((row) => ({ price: row.price, observedAt: row.observedAt }));
    const series = sold.length
      ? buildSalesSeries(sold, { releasedAt: market.releasedAt, kind: 'sold' })
      : buildSalesSeries(asks, { releasedAt: market.releasedAt, kind: asks.length ? 'ask' : 'sold' });
    ui.chartTitle.textContent = series.title;
    ui.chartNote.textContent = series.gap;
    const hasBar = series.buckets.some((bucket) => typeof bucket.value === 'number');
    ui.chart.hidden = !hasBar;
    if (hasBar) drawSalesChart(ui.chart, series);
    if (ui.chartCard) ui.chartCard.open = wideResults();
  }

  function renderGaugeSet(report, market) {
    let photoUnknowns = 0;
    for (const side of [reports.front, reports.back]) {
      if (!side || !side.regions) continue;
      for (const id of CRITICAL_REGIONS) {
        const status = side.regions[id] && side.regions[id].status;
        if (status === 'fail' || status === 'unknown') photoUnknowns += 1;
      }
    }
    let pricesStale = false;
    for (const lines of Object.values(report.grades || {})) {
      if (lines.some((line) => line.stale)) pricesStale = true;
    }
    if (market.sold.some((row) => row.stale) || market.ask.some((row) => row.stale)) pricesStale = true;
    let newestSoldAt = null;
    for (const row of market.sold) {
      if (!newestSoldAt || Date.parse(row.observedAt) > Date.parse(newestSoldAt)) newestSoldAt = row.observedAt;
    }
    const gauges = buildGauges({
      printConfirmed: true,
      photoUnknowns,
      pricesStale,
      soldPrices: market.sold.map((row) => row.price),
      askPrices: market.ask.map((row) => row.price),
      newestSoldAt,
      now: Date.now(),
      backMissing: !slots.back.canvas,
      flags: market.flags,
      scenarios: market.scenarios,
    });
    const gaugeSummary = document.createElement('summary');
    gaugeSummary.textContent = 'Photo and price notes';
    ui.gauges.replaceChildren(gaugeSummary, gaugeBox('Photo gaps', gauges.risk), gaugeBox('Sold prices', gauges.value), futureBox(gauges.future));
    ui.gauges.open = wideResults();
  }

  function renderPsa() {
    ui.psa.replaceChildren();
    const heading = document.createElement('summary');
    heading.textContent = COPY.psaUi;
    ui.psa.append(heading);
    if (!reports.front) {
      ui.psa.append(text('Add a front photo before a potential grade range. Nothing here is a certification.'));
    } else {
      const estimate = psaEstimate({
        mode,
        front: reports.front,
        back: reports.back,
        notes: { front: readNotes('front'), back: readNotes('back') },
      });
      const line = document.createElement('p');
      line.textContent = estimate.range
        ? `Photo-supported range: ${estimate.range.low}–${estimate.range.high}. ${estimate.label}.`
        : estimate.message;
      ui.psa.append(line);
      if (estimate.basis.length) {
        const list = document.createElement('ul');
        for (const item of estimate.basis) {
          const li = document.createElement('li');
          li.textContent = item;
          list.append(li);
        }
        ui.psa.append(list);
      }
      const disclaimer = document.createElement('p');
      disclaimer.className = 'note';
      disclaimer.textContent = estimate.disclaimer;
      ui.psa.append(disclaimer);
    }
    const auth = document.createElement('p');
    auth.className = 'note';
    auth.textContent = COPY.authenticity;
    ui.psa.append(auth);
    ui.psa.open = true;
  }

  function renderRetakes() {
    ui.retakes.replaceChildren();
    const prompts = [
      ...(reports.front ? retakePrompts('front', reports.front) : []),
      ...(reports.back ? retakePrompts('back', reports.back) : []),
    ];
    for (const prompt of prompts) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn g scan-retake';
      button.textContent = prompt.line;
      button.addEventListener('click', () => {
        setCapture(prompt.side);
        openCamera(prompt.side);
      });
      ui.retakes.append(button);
    }
  }

  function syncNotes(side, report) {
    for (const group of ['corners', 'edges', 'surface']) {
      const select = ui.notes[side][group];
      const blocked = groupBlocked(report, group);
      const clean = [...select.options].find((option) => option.value === 'clean');
      if (clean) clean.disabled = blocked;
      if (blocked && select.value === 'clean') select.value = 'unassessable';
    }
  }
}

function fillQuotes(host, title, rows, emptyNote) {
  host.replaceChildren();
  const heading = document.createElement('summary');
  heading.textContent = rows.length ? `${title} · ${rows.length}` : `${title} · Unavailable`;
  host.append(heading);
  host.open = wideResults();
  if (!rows.length) {
    host.append(text(`Unavailable. ${emptyNote}`));
    return;
  }
  const list = document.createElement('ul');
  for (const row of rows) {
    const li = document.createElement('li');
    const when = row.observedAt ? (row.stale ? `${row.observedAt} (stale)` : row.observedAt) : 'Unavailable';
    li.append(document.createTextNode(`${formatMoney(row.price, row.currency)} · ${row.condition || 'Condition unavailable'} · ${row.source} · ${when}`));
    if (row.sourceUrl) {
      li.append(document.createTextNode(' '));
      const a = document.createElement('a');
      a.href = row.sourceUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'Listing';
      li.append(a);
    }
    list.append(li);
  }
  host.append(list);
}

function gaugeBox(title, model) {
  const box = document.createElement('section');
  box.className = 'scan-gauge';
  const heading = document.createElement('h3');
  heading.textContent = title;
  box.append(heading);
  const score = document.createElement('p');
  score.textContent = model.score == null ? 'Unavailable' : String(model.score);
  box.append(score);
  if (model.score != null) {
    const bar = document.createElement('div');
    bar.className = 'scan-meter';
    const fill = document.createElement('i');
    fill.style.setProperty('--p', String(model.score));
    bar.append(fill);
    box.append(bar);
  }
  const note = document.createElement('p');
  note.className = 'note';
  note.textContent = model.disclaimer;
  box.append(note);
  const list = document.createElement('ul');
  for (const factor of model.factors || []) {
    const li = document.createElement('li');
    li.textContent = factor;
    list.append(li);
  }
  box.append(list);
  return box;
}

function futureBox(model) {
  const box = gaugeBox('Future potential', {
    score: model.available ? model.score : null,
    factors: [],
    disclaimer: model.disclaimer,
  });
  if (!model.available) {
    box.append(text('Unavailable. No scenario list was shipped for this card.'));
    return box;
  }
  const list = document.createElement('ul');
  for (const scenario of model.scenarios) {
    const li = document.createElement('li');
    const lean = scenario.lean ? ` (${scenario.lean})` : '';
    li.textContent = `${scenario.tag}${lean}. ${scenario.note}`.trim();
    list.append(li);
  }
  box.append(list);
  const extra = document.createElement('p');
  extra.className = 'note';
  extra.textContent = model.score == null
    ? 'No numeric score was supplied with these scenarios.'
    : 'The meter uses the average of tracker-supplied scenario weights.';
  box.append(extra);
  return box;
}

function renderMap(map, report) {
  if (!map) return;
  map.replaceChildren();
  if (!report || !report.regions) return;
  for (const [id, geom] of Object.entries(REGION_GEOM)) {
    if (id === 'border_box') continue;
    const region = report.regions[id];
    if (!region) continue;
    const el = document.createElement('div');
    el.className = `scan-reg scan-reg-${region.status}`;
    el.style.left = `${geom.x * 100}%`;
    el.style.top = `${geom.y * 100}%`;
    el.style.width = `${geom.w * 100}%`;
    el.style.height = `${geom.h * 100}%`;
    el.title = `${REGION_LABEL[id]}: ${region.status}`;
    map.append(el);
  }
}

function priceRow(item) {
  const tr = document.createElement('tr');
  tr.append(cell(item.label, 'Grade'));
  tr.append(cell(item.status === 'value' ? formatUsd(item.price) : 'Unavailable', 'Price'));
  tr.append(cell(item.currency || 'Unavailable', 'Currency'));
  const source = document.createElement('td');
  source.dataset.label = 'Source';
  if (item.source) source.append(document.createTextNode(item.source));
  else source.textContent = 'Unavailable';
  if (item.sourceUrl) {
    source.append(document.createTextNode(' '));
    const a = document.createElement('a');
    a.href = safeHttpUrl(item.sourceUrl);
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'Source page';
    source.append(a);
  }
  tr.append(source);
  const when = document.createElement('td');
  when.dataset.label = 'Observed';
  if (item.observedAt) {
    when.textContent = item.stale ? `${item.observedAt} (stale)` : item.observedAt;
  } else when.textContent = 'Unavailable';
  tr.append(when);
  tr.append(cell(item.salesCount == null ? 'Unavailable' : String(item.salesCount), 'Sales count'));
  tr.append(cell(item.note || '', 'Notes'));
  return tr;
}

function renderQuality(host, report) {
  host.replaceChildren();
  const res = report.resolution;
  host.append(text(`Resolution: ${res.originalWidth}×${res.originalHeight} original. ${res.state === 'low' ? 'The short side is under 500 px, which is low for small print.' : 'The short side is at least 500 px.'}`));
  const blur = {
    'low-detail': `Likely blurry or lacking detail (Laplacian variance ${report.blur.variance.toFixed(1)}).`,
    'not-flagged': `Blur was not flagged (Laplacian variance ${report.blur.variance.toFixed(1)}).`,
    'not-assessable': `Blur is not assessable (Laplacian variance ${report.blur.variance.toFixed(1)}).`,
  }[report.blur.state];
  host.append(text(blur));
  const pct = (report.glare.fraction * 100).toFixed(1);
  const glare = {
    'possible-glare': `Possible glare. Clipped highlights cover ${pct}% of the sample.`,
    'no-large-clipped-highlight': `No large clipped highlight. Clipped pixels are ${pct}%.`,
    'not-assessable': `Glare is not assessable. Clipped pixels are ${pct}% of the sample.`,
  }[report.glare.state];
  host.append(text(glare));
  host.append(text(centeringLine(report.centering)));
}

function centeringLine(centering) {
  if (centering && centering.state === 'measured' && centering.source === 'manual') {
    return `Measured by you. Left/right ${centering.leftPct.toFixed(1)}/${centering.rightPct.toFixed(1)}. Top/bottom ${centering.topPct.toFixed(1)}/${centering.bottomPct.toFixed(1)}. This is not a PSA grade.`;
  }
  return 'Measure centering yourself. Centering is not measured.';
}

function text(value) {
  const p = document.createElement('p');
  p.textContent = value;
  return p;
}

function cell(value, label) {
  const td = document.createElement('td');
  if (label) td.dataset.label = label;
  td.textContent = value;
  return td;
}

function build(section, missingList) {
  const h = document.createElement('h2');
  h.textContent = 'Scan a card';
  const intro = document.createElement('p');
  intro.textContent = `${COPY.privacy} ${COPY.authenticity}`;
  const introNote = document.createElement('p');
  introNote.className = 'note';
  introNote.textContent = 'Reading uses a local English text engine that downloads only from this site, and only after you press Read text. The back of a Yu-Gi-Oh or Magic card is usually the same for every card, so the back is not used to name the card.';
  if (missingList) {
    const warn = document.createElement('p');
    warn.className = 'banner';
    warn.textContent = 'The card list did not load. Search and prices are unavailable until data.js loads.';
    section.append(warn);
  }

  const s22 = document.createElement('ol');
  s22.className = 'scan-s22';
  s22.id = 'scan-s22';
  for (const line of [
    'Rear camera, 1× (no ultra-wide, no tele, no digital zoom).',
    'No filters, Beauty, or AI enhance. Prefer the original JPEG.',
    'Soft diffuse light. Avoid a hard overhead spot on foil.',
    'Hold the phone parallel to the card. Keep the card flat on a dark, non-reflective background.',
  ]) {
    const li = document.createElement('li');
    li.textContent = line;
    s22.append(li);
  }
  const s22Note = document.createElement('p');
  s22Note.className = 'note';
  s22Note.textContent = 'Galaxy S22 capture notes. Pro mode is not listed here, and this screen does not invent ISO or exposure numbers.';

  const modeFront = modeButton('Front only', 'scan-mode-front', false);
  const modeBoth = modeButton('Front & back', 'scan-mode-both', true);
  const modeBar = document.createElement('div');
  modeBar.className = 'scan-mode';
  modeBar.append(modeFront, modeBoth);
  const step = document.createElement('p');
  step.id = 'scan-step';
  const priceLimitText = 'PSA 5 through PSA 8 stay unavailable until a sourced price is on file.';

  const finder = document.createElement('div');
  finder.className = 'scan-finder';
  finder.id = 'scan-finder';
  const video = document.createElement('video');
  video.id = 'scan-cam-video';
  video.className = 'scan-video';
  video.setAttribute('playsinline', '');
  video.muted = true;
  video.hidden = true;
  const viewport = document.createElement('div');
  viewport.className = 'scan-viewport';
  viewport.id = 'scan-viewport';
  viewport.hidden = true;
  const stage = document.createElement('div');
  stage.className = 'scan-stage';
  stage.id = 'scan-stage';
  const map = document.createElement('div');
  map.className = 'scan-map';
  map.id = 'scan-map';
  const rect = document.createElement('div');
  rect.className = 'scan-rect';
  stage.append(map, rect);
  const defectLayer = document.createElement('div');
  defectLayer.id = 'scan-defect-map';
  stage.append(defectLayer);
  const frontGuideHost = document.createElement('div');
  frontGuideHost.id = 'scan-front-guides';
  stage.append(frontGuideHost);
  const frontManual = mountGuides(frontGuideHost);
  viewport.append(stage);
  const backView = document.createElement('div');
  backView.className = 'scan-viewport';
  backView.id = 'scan-back-view';
  backView.hidden = true;
  const backStage = document.createElement('div');
  backStage.className = 'scan-stage';
  const backMap = document.createElement('div');
  backMap.className = 'scan-map';
  backMap.style.left = '0';
  backMap.style.top = '0';
  backMap.style.width = '100%';
  backMap.style.height = '100%';
  backStage.append(backMap);
  const backGuideHost = document.createElement('div');
  backGuideHost.id = 'scan-back-guides';
  backStage.append(backGuideHost);
  const backManual = mountGuides(backGuideHost);
  backView.append(backStage);
  const outline = document.createElement('div');
  outline.className = 'scan-outline';
  outline.id = 'scan-outline';
  const flash = document.createElement('div');
  flash.id = 'scan-capture-flash';
  flash.setAttribute('aria-hidden', 'true');
  finder.append(video, viewport, backView, outline, flash);
  const liveEdge = mountEdge(finder);

  const gallery = button('', 'scan-gallery', true);
  gallery.setAttribute('aria-label', 'Gallery');
  gallery.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M4 6h3l2-2h6l2 2h3v12H4V6zm8 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"/></svg>';
  const frontCam = button('', 'scan-front-cam', false);
  frontCam.className = 'scan-shutter';
  frontCam.setAttribute('aria-label', 'Shutter');
  const shutterCore = document.createElement('span');
  shutterCore.className = 'scan-shutter-core';
  shutterCore.setAttribute('aria-hidden', 'true');
  frontCam.append(shutterCore);
  const next = button('Review', 'scan-next', true);
  next.hidden = true;
  const zoomHalf = button('.5x', 'scan-zoom-half', true);
  const zoomOne = button('1x', 'scan-zoom-one', true);
  zoomOne.classList.add('on');
  const zoomToggle = document.createElement('div');
  zoomToggle.id = 'scan-zoom-toggle';
  zoomToggle.append(zoomHalf, zoomOne);
  const camStop = button('Close', 'scan-cam-stop', true);
  camStop.hidden = true;
  const thumbs = document.createElement('div');
  thumbs.id = 'scan-thumbs';
  thumbs.hidden = true;
  const camLeft = document.createElement('div');
  camLeft.className = 'scan-cam-side scan-cam-left';
  camLeft.append(zoomToggle);
  const camRight = document.createElement('div');
  camRight.className = 'scan-cam-side scan-cam-right';
  const addByName = button('Add by name', 'scan-add-by-name', true);
  addByName.addEventListener('click', () => {
    section.classList.add('scan-review');
    const sheet = document.getElementById('scan-identify');
    const title = sheet && sheet.querySelector('h3');
    if (title) title.textContent = 'Confirm the card';
    if (sheet) sheet.hidden = false;
  });
  camRight.append(gallery, addByName, next);
  const camBar = document.createElement('div');
  camBar.className = 'scan-cam-bar';
  const captureRing = mountRing(camBar);
  camBar.append(camLeft, camRight, frontCam);
  const camMsg = document.createElement('p');
  camMsg.id = 'scan-cam-msg';
  const camRetry = button('Retry', 'scan-cam-retry', false);
  camRetry.hidden = true;
  const blocked = document.createElement('div');
  blocked.id = 'scan-blocked';
  blocked.className = 'scan-blocked';
  blocked.hidden = true;
  const blockedGallery = button('', 'scan-blocked-gallery', true);
  blockedGallery.setAttribute('aria-label', 'Gallery');
  blockedGallery.innerHTML = gallery.innerHTML;
  blockedGallery.addEventListener('click', () => gallery.click());
  blocked.append(camMsg, camRetry, blockedGallery);
  const close = button('×', 'scan-close', true);
  close.setAttribute('aria-label', 'Close scan');
  const game = document.createElement('select');
  game.id = 'scan-game';
  game.className = 'scan-game-native';
  game.setAttribute('aria-label', 'Game');
  game.append(cameraOption('all', 'Both'), cameraOption('ygo', 'Yu-Gi-Oh'), cameraOption('mtg', 'Magic'));
  for (const row of GAMES) {
    if (row.id === 'yugioh' || row.id === 'mtg') continue;
    game.append(cameraOption(row.id, row.label));
  }
  for (const row of Object.values(SIZE_CLASSES)) game.append(cameraOption(`size:${row.id}`, `${row.w}×${row.h}`));
  const gameOpen = button('Yu-Gi-Oh', 'scan-game-open', true);
  const gameSheet = document.createElement('div');
  gameSheet.id = 'scan-game-sheet';
  gameSheet.className = 'scan-identify';
  gameSheet.hidden = true;
  const gamePanel = document.createElement('div');
  gamePanel.className = 'scan-sheet-panel';
  const gameClose = button('Close', 'scan-game-close', true);
  const gameTitle = document.createElement('h3');
  gameTitle.textContent = 'Card type';
  const gameHint = document.createElement('p');
  gameHint.className = 'note';
  gameHint.textContent = 'Provisional sizes are not locked. They wait on a caliper sample of at least 10 cards.';
  gamePanel.append(gameClose, gameTitle, gameHint);
  function chooseGame(value) {
    game.value = value;
    game.dispatchEvent(new Event('change', { bubbles: true }));
    gameSheet.hidden = true;
  }
  for (const tier of GAME_TIERS) {
    const heading = document.createElement('h3');
    heading.textContent = tier;
    gamePanel.append(heading);
    const list = document.createElement('div');
    list.className = 'scan-game-list';
    for (const row of GAMES.filter((item) => item.tier === tier)) {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'scan-game-row';
      choice.dataset.game = row.id === 'yugioh' ? 'ygo' : row.id;
      const label = document.createElement('span');
      label.textContent = row.label;
      choice.append(label);
      if (row.provisional) {
        const badge = document.createElement('span');
        badge.className = 'scan-provisional';
        badge.textContent = 'Provisional';
        choice.append(badge);
      }
      choice.addEventListener('click', () => chooseGame(choice.dataset.game));
      list.append(choice);
    }
    gamePanel.append(list);
  }
  const sizeTitle = document.createElement('h3');
  sizeTitle.textContent = 'Size class';
  gamePanel.append(sizeTitle);
  const sizeList = document.createElement('div');
  sizeList.className = 'scan-game-list';
  for (const row of Object.values(SIZE_CLASSES)) {
    const choice = document.createElement('button');
    choice.type = 'button';
    choice.className = 'scan-game-row';
    const label = document.createElement('span');
    label.textContent = `${row.w} × ${row.h} mm`;
    choice.append(label);
    if (row.provisional) {
      const badge = document.createElement('span');
      badge.className = 'scan-provisional';
      badge.textContent = 'Provisional';
      choice.append(badge);
    }
    choice.addEventListener('click', () => chooseGame(`size:${row.id}`));
    sizeList.append(choice);
  }
  gamePanel.append(sizeList);
  gameSheet.append(gamePanel);
  gameOpen.addEventListener('click', () => { gameSheet.hidden = false; });
  gameClose.addEventListener('click', () => { gameSheet.hidden = true; });
  const camera = document.createElement('select');
  camera.id = 'scan-camera';
  camera.setAttribute('aria-label', 'Camera');
  camera.append(cameraOption('facing:environment', 'Rear 1×'), cameraOption('facing:user', 'Front'));
  camera.value = loadCameraChoice();
  camera.hidden = true;
  camLeft.append(camera);
  const torch = button('', 'scan-torch', true);
  torch.setAttribute('aria-label', 'Torch');
  torch.hidden = true;
  const infoBtn = button('i', 'scan-info-btn', true);
  infoBtn.setAttribute('aria-label', 'Scan info');
  const top = document.createElement('div');
  top.className = 'scan-top';
  top.append(close, gameOpen, torch, infoBtn);
  const gameBar = document.createElement('div');
  gameBar.id = 'scan-game-bar';
  gameBar.append(modeBar);

  const frontFile = fileInput('scan-front-file');
  const backFile = fileInput('scan-back-file');
  const frontNote = document.createElement('p');
  frontNote.className = 'note';
  frontNote.id = 'scan-front-note';
  const autoCenter = document.createElement('p');
  autoCenter.id = 'scan-auto-center';
  autoCenter.className = 'note';
  autoCenter.textContent = 'Measure centering yourself.';
  const backAuto = document.createElement('p');
  backAuto.id = 'scan-back-auto';
  backAuto.className = 'note';
  backAuto.textContent = 'Measure centering yourself.';
  const backNote = document.createElement('p');
  backNote.className = 'note';
  backNote.id = 'scan-back-note';
  const retakes = document.createElement('div');
  retakes.id = 'scan-retakes';

  const zoom = slider('scan-zoom', '1', '4', '0.1', '1');
  const panX = slider('scan-pan-x', '-400', '400', '1', '0');
  const panY = slider('scan-pan-y', '-400', '400', '1', '0');
  const cropL = slider('scan-crop-l', '0', '95', '1', '0');
  const cropT = slider('scan-crop-t', '0', '95', '1', '0');
  const cropR = slider('scan-crop-r', '5', '100', '1', '100');
  const cropB = slider('scan-crop-b', '5', '100', '1', '100');
  const controls = document.createElement('div');
  controls.append(
    labeled('Zoom', zoom),
    labeled('Pan sideways', panX),
    labeled('Pan down', panY),
    labeled('Crop left %', cropL),
    labeled('Crop top %', cropT),
    labeled('Crop right %', cropR),
    labeled('Crop bottom %', cropB),
  );
  const suggestNote = document.createElement('p');
  suggestNote.id = 'scan-suggest-note';
  suggestNote.className = 'note';
  const suggestBtn = button('Use suggested crop', 'scan-suggest', true);
  suggestBtn.hidden = true;
  const qualityBtn = button('Check this crop', 'scan-quality-btn', true);
  const frontQuality = document.createElement('div');
  frontQuality.id = 'scan-front-quality';
  const edgesHost = document.createElement('div');
  edgesHost.id = 'scan-edges';
  edgesHost.hidden = true;
  const tiltHost = document.createElement('div');
  tiltHost.id = 'scan-tilt';
  const tiltTitle = document.createElement('h3');
  tiltTitle.textContent = 'Tilt-light check';
  const tiltNote = document.createElement('p');
  tiltNote.id = 'scan-tilt-note';
  tiltNote.className = 'note';
  const tiltFrames = [];
  const tiltFile = fileInput('scan-tilt-file');
  const tiltBtn = button('Add angled photo', 'scan-tilt-add', true);
  tiltNote.textContent = compareTilt([]).note;
  tiltBtn.addEventListener('click', () => tiltFile.click());
  tiltFile.addEventListener('change', async () => {
    const file = tiltFile.files && tiltFile.files[0];
    tiltFile.value = '';
    if (!file) return;
    const decoded = await fileToCanvas(file);
    if (!decoded.ok) {
      tiltNote.textContent = fileMessage(decoded.code);
      return;
    }
    const shot = decoded.canvas.getContext('2d').getImageData(0, 0, decoded.canvas.width, decoded.canvas.height);
    tiltFrames.push({ rgba: shot.data, width: shot.width, height: shot.height });
    releaseCanvas(decoded.canvas);
    while (tiltFrames.length > 3) tiltFrames.shift();
    const report = compareTilt(tiltFrames);
    tiltNote.textContent = [report.note, ...report.findings.map((item) => item.text)].filter(Boolean).join(' ');
    tiltReport = report;
    tiltHost.dispatchEvent(new Event('tilt-report'));
  });
  tiltHost.reset = () => {
    tiltFrames.length = 0;
    tiltReport = null;
    tiltNote.textContent = compareTilt([]).note;
  };
  tiltHost.append(tiltTitle, tiltNote, tiltBtn, tiltFile);
  const artHost = document.createElement('div');
  artHost.id = 'scan-artmatch';
  artHost.hidden = true;
  const artTitle = document.createElement('h3');
  artTitle.textContent = 'Artwork check';
  const artNote = document.createElement('p');
  artNote.className = 'note';
  artHost.append(artTitle, artNote);
  const defectHost = document.createElement('div');
  defectHost.id = 'scan-defects';
  defectHost.hidden = true;
  const defectTitle = document.createElement('h3');
  defectTitle.textContent = 'Defect map';
  const defectNote = document.createElement('p');
  defectNote.className = 'note';
  defectHost.append(defectTitle, defectNote);
  function checkHost(id, title) {
    const host = document.createElement('div');
    host.id = id;
    host.hidden = true;
    const heading = document.createElement('h3');
    heading.textContent = title;
    const note = document.createElement('p');
    note.className = 'note';
    host.append(heading, note);
    return host;
  }
  const stainHost = checkHost('scan-stains', 'Stains, dirt, and fingerprints');
  const creaseHost = checkHost('scan-creases', 'Creases and dents');
  const foilHost = checkHost('scan-foil', 'Foil wear');
  const markHost = checkHost('scan-marks', 'Edition and rarity marks');
  const consistencyHost = checkHost('scan-consistency', 'Reference comparison');
  const printHost = checkHost('scan-print', 'Print quality');
  const rangeHost = checkHost('scan-grade-range', 'Photo grade range');
  const worthHost = checkHost('scan-worth', 'Grading fee check');
  const feeInput = document.createElement('input');
  feeInput.id = 'scan-grade-fee';
  feeInput.type = 'number';
  feeInput.min = '0';
  feeInput.step = '0.01';
  feeInput.placeholder = 'Grading fee in CAD';
  worthHost.append(feeInput);
  const historyHost = document.createElement('div');
  historyHost.id = 'scan-history';
  const historyTitle = document.createElement('h3');
  historyTitle.textContent = 'Scans on this phone';
  const historyNote = document.createElement('p');
  historyNote.className = 'note';
  historyNote.textContent = 'No scans saved on this phone.';
  const historyList = document.createElement('div');
  historyList.id = 'scan-history-list';
  const historyDelete = button('Delete all scans on this phone', 'scan-history-delete', true);
  const historyExport = button('Copy scan history as CSV', 'scan-history-export', true);
  const historyCsv = document.createElement('textarea');
  historyCsv.id = 'scan-history-csv';
  historyCsv.readOnly = true;
  historyCsv.hidden = true;
  const historyTools = document.createElement('details');
  historyTools.id = 'scan-history-tools';
  const historyToolsSummary = document.createElement('summary');
  historyToolsSummary.textContent = 'History options';
  historyTools.append(historyToolsSummary, historyDelete, historyExport, historyCsv);
  historyHost.append(historyTitle, historyNote, historyList, historyTools);
  const sessionHost = document.createElement('div');
  sessionHost.id = 'scan-session';
  const sessionTitle = document.createElement('h3');
  sessionTitle.textContent = 'This session';
  const sessionSound = document.createElement('input');
  sessionSound.id = 'scan-session-sound';
  sessionSound.type = 'checkbox';
  sessionSound.setAttribute('role', 'switch');
  const sessionSoundLabel = document.createElement('label');
  sessionSoundLabel.className = 'scan-switch';
  const soundText = document.createElement('span');
  soundText.textContent = 'Sound on confirm';
  sessionSoundLabel.append(soundText, sessionSound);
  const soundHint = document.createElement('p');
  soundHint.className = 'note';
  soundHint.textContent = 'Off by default. Nothing is uploaded.';
  const sessionList = document.createElement('div');
  sessionList.id = 'scan-session-list';
  sessionHost.append(sessionTitle, sessionSoundLabel, soundHint, sessionList);
  const backQualityBtn = button('Check back photo', 'scan-back-quality-btn', true);
  const backQuality = document.createElement('div');
  backQuality.id = 'scan-back-quality';

  const readBtn = button('Read text on this device', 'scan-read');
  readBtn.disabled = true;
  const cancelBtn = button('Cancel', 'scan-cancel', true);
  cancelBtn.hidden = true;
  const readRow = document.createElement('div');
  readRow.className = 'scan-actions';
  readRow.append(readBtn, cancelBtn);
  const progress = document.createElement('p');
  progress.id = 'scan-progress';
  progress.setAttribute('role', 'status');

  const textArea = document.createElement('textarea');
  textArea.id = 'scan-text';
  textArea.spellcheck = false;
  const rematch = button('Match this text', 'scan-rematch', true);
  const summary = document.createElement('div');
  summary.id = 'scan-summary';
  const confirmSet = document.createElement('input');
  confirmSet.id = 'scan-confirm-set';
  confirmSet.placeholder = 'Set';
  const confirmNumber = document.createElement('input');
  confirmNumber.id = 'scan-confirm-number';
  confirmNumber.placeholder = 'Number';
  const confirmVariant = document.createElement('input');
  confirmVariant.id = 'scan-confirm-variant';
  confirmVariant.placeholder = 'Variant';
  const confirmLanguage = document.createElement('input');
  confirmLanguage.id = 'scan-confirm-language';
  confirmLanguage.placeholder = 'Language';
  const confirmFoil = document.createElement('select');
  confirmFoil.id = 'scan-confirm-foil';
  for (const [value, label] of [['', 'Choose'], ['no', 'Not foil'], ['yes', 'Foil']]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    confirmFoil.append(option);
  }
  function confirmField(control, label) {
    const wrap = document.createElement('label');
    wrap.className = 'scan-confirm-field';
    const name = document.createElement('span');
    name.textContent = label;
    wrap.append(name, control);
    return wrap;
  }
  const confirmGame = document.createElement('p');
  confirmGame.id = 'scan-confirm-game';
  confirmGame.className = 'note';
  confirmGame.textContent = 'Game: Yu-Gi-Oh & Magic.';
  const addNamed = button('Add to this session', 'scan-session-add');
  const confirmRow = document.createElement('div');
  confirmRow.id = 'scan-confirm-match';
  confirmRow.append(
    confirmField(confirmSet, 'Set'),
    confirmField(confirmNumber, 'Number'),
    confirmField(confirmVariant, 'Variant'),
    confirmField(confirmFoil, 'Foil'),
    confirmField(confirmLanguage, 'Language'),
  );
  const search = document.createElement('input');
  search.id = 'scan-search';
  search.type = 'search';
  search.placeholder = 'Search the loaded card list';
  search.autocomplete = 'off';
  const results = document.createElement('div');
  results.id = 'scan-results';
  const clearBtn = button('Clear chosen row', 'scan-clear', true);
  const identity = document.createElement('div');
  identity.id = 'scan-identity';
  const psa = document.createElement('details');
  psa.id = 'scan-psa';
  psa.className = 'scan-block scan-card';
  const sold = document.createElement('details');
  sold.id = 'scan-sold';
  sold.className = 'scan-block scan-card';
  const asks = document.createElement('details');
  asks.id = 'scan-asks';
  asks.className = 'scan-block scan-card';
  const prices = document.createElement('div');
  prices.id = 'scan-prices';
  prices.className = 'scan-block';
  const storedHeading = document.createElement('h3');
  storedHeading.textContent = 'Stored catalog figures';
  prices.append(storedHeading, text('Confirm a catalog row to see stored prices.'));
  const priceLimit = document.createElement('p');
  priceLimit.id = 'scan-price-limit';
  priceLimit.className = 'note';
  priceLimit.textContent = priceLimitText;
  const chartCard = document.createElement('details');
  chartCard.id = 'scan-chart-card';
  chartCard.className = 'scan-card';
  const chartTitle = document.createElement('summary');
  chartTitle.id = 'scan-chart-title';
  chartTitle.textContent = 'Sales history';
  const chart = document.createElement('canvas');
  chart.id = 'scan-chart';
  chart.className = 'scan-chart';
  chart.hidden = true;
  const chartNote = document.createElement('p');
  chartNote.id = 'scan-chart-note';
  chartNote.className = 'note';
  chartCard.append(chartTitle, chart, chartNote);
  const gauges = document.createElement('details');
  gauges.id = 'scan-gauges';
  gauges.className = 'scan-gauges scan-card';

  const condition = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Condition notes';
  const condNote = document.createElement('p');
  condNote.className = 'note';
  condNote.textContent = 'Corners, edges, and surface are your own notes. This screen does not produce a PSA grade, a subgrade, or an authenticity result. A clean note is refused while the photo check for that area failed or abstained. Notes stay in this tab and are dropped when you leave it.';
  const centering = document.createElement('p');
  centering.id = 'scan-centering';
  centering.textContent = 'Centering: not assessable until a front photo is checked.';
  const frontNotes = {
    corners: choice('scan-cond-corners', 'Front corners'),
    edges: choice('scan-cond-edges', 'Front edges'),
    surface: choice('scan-cond-surface', 'Front surface'),
  };
  const backNotes = {
    corners: choice('scan-cond-back-corners', 'Back corners'),
    edges: choice('scan-cond-back-edges', 'Back edges'),
    surface: choice('scan-cond-back-surface', 'Back surface'),
  };
  condition.append(
    legend, condNote, centering,
    frontNotes.corners, frontNotes.edges, frontNotes.surface,
    backNotes.corners, backNotes.edges, backNotes.surface,
  );

  const limits = document.createElement('p');
  limits.className = 'note';
  limits.append(document.createTextNode('Photos stay on this phone. The camera and the grade run on the device. English text only. Stylized titles, foils, and non-English cards often read wrong. The loaded list is the deal list in this app, not the full Yu-Gi-Oh or Magic catalog. '));
  const more = document.createElement('a');
  more.href = 'scan/LIMITATIONS.md';
  more.textContent = 'Full limitations';
  limits.append(more);

  const infoSheet = document.createElement('div');
  infoSheet.id = 'scan-info-sheet';
  infoSheet.hidden = true;
  const infoClose = button('Close', 'scan-info-close', true);
  const infoPanel = document.createElement('div');
  infoPanel.className = 'scan-sheet-panel';
  infoPanel.append(infoClose, intro, introNote, s22, s22Note, limits);
  infoSheet.append(infoPanel);
  const capture = document.createElement('div');
  capture.className = 'scan-capture';
  const tightNote = document.createElement('p');
  tightNote.id = 'scan-tight-note';
  tightNote.textContent = 'Zoom out or turn upright to frame the card. Shutter and gallery still work.';
  const align = document.createElement('p');
  align.id = 'scan-align';
  align.textContent = 'Align the card in the frame.';
  const dev = document.createElement('p');
  dev.id = 'scan-dev';
  dev.hidden = true;
  let devFlag = false;
  try { devFlag = new URLSearchParams(location.search).get('s22') === '1'; } catch { devFlag = false; }
  if (devFlag) {
    dev.hidden = false;
    dev.textContent = formatDevLine({ lens: 'Rear 1×', torchOn: false });
  }
  capture.append(top, gameBar, finder, align, step, tightNote, blocked, thumbs, camBar, infoSheet, dev, frontFile, backFile);
  const fresh = document.createElement('p');
  fresh.id = 'scan-freshness';
  fresh.className = 'note';
  fresh.hidden = true;
  const health = (typeof window !== 'undefined' && window.D && window.D.health) || {};
  if (health.freshness && health.freshness !== 'current') {
    fresh.hidden = false;
    fresh.textContent = 'Some stored prices are past their check date.';
  }
  const heroArt = document.createElement('div');
  heroArt.id = 'scan-hero-art';
  const heroMain = document.createElement('div');
  heroMain.className = 'scan-hero-main';
  const heroKicker = document.createElement('p');
  heroKicker.className = 'scan-kicker';
  heroKicker.textContent = 'This scan';
  const correctName = button('Correct the name', 'scan-correct-name', true);
  const graders = document.createElement('section');
  graders.id = 'scan-graders';
  const graderName = document.createElement('h3');
  graderName.id = 'scan-grader-name';
  graderName.textContent = 'Grader limits';
  const graderNote = document.createElement('p');
  graderNote.id = 'scan-grader-note';
  graderNote.className = 'note';
  graders.append(graderName, graderNote);
  const catalogPack = document.createElement('section');
  catalogPack.id = 'scan-catalog-pack';
  const catalogTitle = document.createElement('h3');
  catalogTitle.textContent = 'Catalog pack';
  const catalogNote = document.createElement('p');
  catalogNote.className = 'note';
  catalogNote.textContent = 'No catalog host yet. The bundled pack is empty. Scan and grade still work offline, and nothing is downloaded.';
  catalogPack.append(catalogTitle, catalogNote);
  heroMain.append(heroKicker, identity, correctName, graders, catalogPack, priceLimit, prices, rangeHost, psa, autoCenter, centering);
  const hero = document.createElement('section');
  hero.className = 'scan-hero';
  hero.id = 'scan-hero';
  hero.append(heroArt, heroMain);
  const again = button('Scan next card', 'scan-next-card');
  const retakeMain = button('Retake', 'scan-retake-main', true);
  const resultActions = document.createElement('div');
  resultActions.className = 'scan-result-actions';
  resultActions.append(again, retakeMain);
  const lookGrid = document.createElement('div');
  lookGrid.className = 'scan-look-grid';
  lookGrid.append(edgesHost, defectHost);
  const identify = document.createElement('section');
  identify.id = 'scan-identify';
  identify.className = 'scan-identify';
  identify.hidden = true;
  const identifyClose = button('Close', 'scan-identify-close', true);
  identifyClose.addEventListener('click', () => { identify.hidden = true; });
  const identifyTitle = document.createElement('h3');
  identifyTitle.textContent = 'Confirm the card';
  const identifyPanel = document.createElement('div');
  identifyPanel.className = 'scan-sheet-panel';
  identifyPanel.append(
    identifyClose, identifyTitle, confirmGame, confirmRow, addNamed, readRow, progress, labeled('Text from the photo. Edit it if it is wrong.', textArea), rematch,
    summary, labeled('Or search the loaded list', search), results, clearBtn,
  );
  identify.append(identifyPanel);
  const panelScroll = document.createElement('div');
  panelScroll.className = 'scan-panel-scroll';
  panelScroll.append(
    fresh, hero, retakes, lookGrid,
    tiltHost, artHost, stainHost, creaseHost, foilHost, markHost, consistencyHost, printHost, worthHost,
    historyHost, sessionHost,
    frontNote, frontManual.note, backNote, backAuto, backManual.note, backQualityBtn, backQuality,
    controls, suggestNote, suggestBtn, qualityBtn, frontQuality,
    sold, asks, chartCard, gauges, condition,
  );
  const panel = document.createElement('div');
  panel.className = 'scan-panel';
  panel.append(panelScroll, resultActions, identify);
  const layout = document.createElement('div');
  layout.className = 'scan-layout';
  layout.append(capture, panel);
  const deck = document.createElement('div');
  deck.id = 'scan-deck';
  deck.hidden = true;
  const sheets = {};
  for (const id of ['scan-search-sheet', 'scan-match', 'scan-card', 'scan-collection', 'scan-guide']) {
    const node = document.createElement('div');
    node.id = id;
    node.hidden = true;
    sheets[id] = node;
    deck.append(node);
  }
  const code = document.createElement('input');
  code.id = 'scan-code';
  code.placeholder = 'Name or set code';
  const lookupRow = document.createElement('div');
  const lookupBtn = document.createElement('button');
  lookupBtn.type = 'button';
  lookupBtn.id = 'scan-lookup';
  lookupBtn.textContent = 'Look up';
  lookupRow.append(code, lookupBtn);
  sheets['scan-search-sheet'].append(game, lookupRow);
  matchCard(sheets['scan-match'], null, null);
  const gray = new Float32Array(500 * 700);
  gray.fill(140);
  const sampleGrade = gradePhoto({
    front: { flattened: true, marks: gradeSide(gray, 500, 700, '', true) },
    back: null,
    frontBack: true,
  });
  cardScreen(sheets['scan-card'], { name: 'No card open', grade: sampleGrade, grades: {} });
  let savedPrints = [];
  try { savedPrints = JSON.parse(localStorage.getItem('carddeals-coll-v1') || '[]'); } catch { savedPrints = []; }
  collectionList(sheets['scan-collection'], savedPrints);
  const feedNote = document.createElement('p');
  feedNote.id = 'scan-feed-note';
  sheets['scan-guide'].append(feedNote);
  const tabs = document.createElement('div');
  tabs.id = 'scan-tabs';
  tabs.setAttribute('role', 'tablist');
  const tabFor = { search: 'scan-search-sheet', match: 'scan-match', collection: 'scan-collection', prices: 'scan-guide', card: 'scan-card' };
  let lastMatch = null;
  function setZoom(scale, on, off) {
    video.style.transform = `scale(${scale})`;
    on.classList.add('on');
    off.classList.remove('on');
  }
  async function toggleTorch() {
    const track = video.srcObject && video.srcObject.getVideoTracks && video.srcObject.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;
    const next = torch.getAttribute('aria-pressed') !== 'true';
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      torch.setAttribute('aria-pressed', next ? 'true' : 'false');
    } catch { torch.setAttribute('aria-pressed', 'false'); }
    if (!dev.hidden) {
      const lens = camera.selectedOptions[0] ? camera.selectedOptions[0].textContent : 'Rear 1×';
      const saved = Number(dev.dataset.ms);
      dev.textContent = formatDevLine({
        lens,
        torchOn: torch.getAttribute('aria-pressed') === 'true',
        judgeMs: Number.isFinite(saved) ? saved : undefined,
      });
    }
  }
  async function lookUpCode() {
    const input = document.getElementById('scan-code');
    const printed = (input && input.value || '').trim();
    const { lookupSetCode, cadRate } = await import('./feeds.js');
    const rows = await lookupSetCode(printed);
    const rate = await cadRate();
    if (rows && rows.error) {
      matchCard(sheets['scan-match'], null, null);
      showDeck('match');
      return;
    }
    lastMatch = (rows && rows[0]) || null;
    matchCard(sheets['scan-match'], lastMatch, rate);
    section.dispatchEvent(new CustomEvent('scan-official', { detail: (lastMatch && lastMatch.image) || '' }));
    if (lastMatch) {
      cardScreen(sheets['scan-card'], {
        name: lastMatch.name,
        setName: lastMatch.setName,
        code: lastMatch.code,
        number: lastMatch.number || lastMatch.code,
        rarity: lastMatch.rarity,
        language: 'English',
        finish: lastMatch.finish || '',
        image: lastMatch.image,
        text: lastMatch.text,
        grade: sampleGrade,
        grades: lastMatch.price == null ? {} : {
          guide: {
            price: lastMatch.price,
            cad: rate && rate.rate ? lastMatch.price * rate.rate : null,
            source: 'YGOPRODeck set price',
          },
        },
      });
    }
    showDeck('match');
  }
  function saveMatch() {
    if (!lastMatch) return;
    const row = {
      name: lastMatch.name,
      code: lastMatch.code,
      usd: lastMatch.price,
      setName: lastMatch.setName,
      rarity: lastMatch.rarity,
    };
    const current = JSON.parse(localStorage.getItem('carddeals-coll-v1') || '[]');
    current.unshift(row);
    localStorage.setItem('carddeals-coll-v1', JSON.stringify(current));
    collectionList(sheets['scan-collection'], current);
  }
  async function refreshCollection() {
    const rows = JSON.parse(localStorage.getItem('carddeals-coll-v1') || '[]');
    const { lookupSetCode } = await import('./feeds.js');
    const result = await refreshSaved(rows, async (row) => {
      const found = await lookupSetCode(row.code || '');
      if (!found || found.error) return { error: true };
      const hit = found.find((item) => item.code === row.code) || found[0];
      return hit ? { price: hit.price } : { error: true };
    });
    localStorage.setItem('carddeals-coll-v1', JSON.stringify(result.rows));
    collectionList(sheets['scan-collection'], result.rows);
  }
  async function loadPrices() {
    const host = sheets['scan-guide'];
    if (host.dataset.loaded === '1') return;
    host.dataset.loaded = '1';
    const note = document.getElementById('scan-feed-note');
    const { loadStapleFeed, cadRate } = await import('./feeds.js');
    const result = await loadStapleFeed();
    const rate = await cadRate();
    if (!result || result.error) {
      if (note) note.textContent = FEED_FAIL;
      return;
    }
    const list = document.createElement('div');
    for (const item of result.items) {
      const guide = formatGuide(item.price, rate && rate.rate, rate && rate.date);
      const line = document.createElement('p');
      line.textContent = `${item.name} · ${item.code || ''} · ${guide.cadText} · ${guide.usdText}`;
      if (guide.note) line.textContent += ` ${guide.note}`;
      list.append(line);
    }
    if (note) host.insertBefore(list, note);
  }
  function showDeck(id) {
    const sheet = id !== 'scan';
    deck.hidden = !sheet;
    section.classList.toggle('scan-sheet', sheet);
    deck.classList.toggle('cd-theme', id === 'match' || id === 'card');
    for (const node of deck.children) node.hidden = node.id !== tabFor[id];
    for (const tab of tabs.children) tab.classList.toggle('on', tab.id === `scan-tab-${id}`);
    if (id === 'prices') loadPrices();
  }
  lookupBtn.addEventListener('click', () => lookUpCode());
  sheets['scan-collection'].addEventListener('click', (event) => {
    if (event.target && event.target.id === 'scan-refresh') refreshCollection();
  });
  sheets['scan-card'].addEventListener('click', (event) => {
    if (event.target && event.target.id === 'scan-done') showDeck('scan');
  });
  sheets['scan-match'].addEventListener('click', (event) => {
    if (event.target && event.target.id === 'scan-add-card') saveMatch();
  });
  zoomHalf.addEventListener('click', () => setZoom(0.5, zoomHalf, zoomOne));
  zoomOne.addEventListener('click', () => setZoom(1, zoomOne, zoomHalf));
  torch.addEventListener('click', () => toggleTorch());
  const tabIcons = {
    search: '<svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="6"/><path d="M15 15l5 5"/></svg>',
    scan: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/></svg>',
    collection: '<svg viewBox="0 0 24 24"><path d="M4 7h16v12H4zM8 7V4h8v3"/></svg>',
    prices: '<svg viewBox="0 0 24 24"><path d="M5 16l4-5 3 3 7-8"/></svg>',
    card: '<svg viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="18" rx="2"/></svg>',
  };
  for (const [id, label] of [['search', 'Search'], ['scan', 'Scan'], ['collection', 'Collection'], ['prices', 'Prices'], ['card', 'Card']]) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `scan-tab-${id}`;
    const icon = document.createElement('span');
    icon.className = 'scan-tab-icon';
    icon.innerHTML = tabIcons[id];
    const text = document.createElement('span');
    text.textContent = label;
    tab.append(icon, text);
    tab.addEventListener('click', () => showDeck(id));
    tabs.append(tab);
  }
  tabs.querySelector('#scan-tab-scan').classList.add('on');
  section.append(h, layout, deck, tabs, gameSheet);
  return {
    frontFile,
    backFile,
    frontCam,
    gallery,
    next,
    again,
    retakeMain,
    correctName,
    close,
    identify,
    blocked,
    thumbs,
    torch,
    dev,
    infoBtn,
    infoClose,
    infoSheet,
    game,
    camera,
    chartCard,
    modeFront,
    modeBoth,
    step,
    frontNote,
    backNote,
    autoCenter,
    backAuto,
    frontManual,
    backManual,
    frontGuideHost,
    backGuideHost,
    camMsg,
    camRetry,
    video,
    align,
    tightNote,
    liveEdge,
    setCaptureProgress: captureRing.set,
    stopLive: null,
    camStop,
    stream: null,
    camSlot: 'front',
    outline,
    viewport,
    stage,
    map,
    rect,
    zoom,
    panX,
    panY,
    cropL,
    cropT,
    cropR,
    cropB,
    suggestNote,
    suggestBtn,
    qualityBtn,
    frontQuality,
    edgesHost,
    tiltHost,
    artHost,
    defectHost,
    stainHost,
    creaseHost,
    foilHost,
    markHost,
    consistencyHost,
    printHost,
    rangeHost,
    worthHost,
    feeInput,
    historyNote,
    historyList,
    historyDelete,
    historyExport,
    historyCsv,
    sessionList,
    sessionSound,
    defectLayer,
    readBtn,
    cancelBtn,
    progress,
    text: textArea,
    rematch,
    summary,
    search,
    results,
    clearBtn,
    identity,
    psa,
    sold,
    asks,
    fresh,
    prices,
    chart,
    chartTitle,
    chartNote,
    gauges,
    centering,
    retakes,
    backView,
    backStage,
    backMap,
    backQualityBtn,
    backQuality,
    notes: { front: unwrap(frontNotes), back: unwrap(backNotes) },
  };
}

function unwrap(groups) {
  return {
    corners: groups.corners.querySelector('select'),
    edges: groups.edges.querySelector('select'),
    surface: groups.surface.querySelector('select'),
  };
}

function fileInput(id) {
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = 'image/jpeg,image/png,image/webp,image/gif';
  file.id = id;
  file.className = 'scan-file';
  file.setAttribute('aria-label', id.includes('back') ? 'Upload a back photo' : 'Upload a front photo');
  return file;
}

function modeButton(label, id, on) {
  const el = document.createElement('button');
  el.type = 'button';
  el.id = id;
  el.className = on ? 'on' : '';
  el.setAttribute('aria-pressed', on ? 'true' : 'false');
  el.textContent = label;
  return el;
}

function button(label, id, quiet) {
  const el = document.createElement('button');
  el.type = 'button';
  el.id = id;
  el.className = quiet ? 'btn g' : 'btn';
  el.textContent = label;
  return el;
}

function slider(id, min, max, step, value) {
  const el = document.createElement('input');
  el.type = 'range';
  el.id = id;
  el.min = min;
  el.max = max;
  el.step = step;
  el.value = value;
  return el;
}

function labeled(label, control) {
  const el = document.createElement('label');
  el.append(document.createTextNode(label), control);
  return el;
}

function choice(id, label) {
  const select = document.createElement('select');
  select.id = id;
  for (const [value, caption] of [
    ['unset', 'Not reviewed'],
    ['clean', 'Looks clean in this photo'],
    ['wear', 'Wear visible in this photo'],
    ['unassessable', 'Not assessable from these photos'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = caption;
    select.append(option);
  }
  return labeled(label, select);
}
