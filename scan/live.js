/**
 * Throttled preview loop. The photo stays in this tab.
 * About 8 samples a second, on a short edge, so a mid-range phone can keep up.
 */
import { advanceHold, judgePreview } from './detect.js';
import { presentOutline } from './core/present.js';

const SAMPLE_LONG = 192;
const GAP_MS = 125;

export function formatDevLine({ lens, torchOn, judgeMs } = {}) {
  const name = lens || 'Rear 1×';
  const torch = torchOn ? 'torch on' : 'torch off';
  const timing = Number.isFinite(judgeMs) ? ` · ${judgeMs.toFixed(1)} ms` : '';
  return `${name} · ${torch}${timing}`;
}

export function startLive(video, handlers) {
  let stop = false;
  let hold = { since: null, quad: null };
  let outline = null;
  let last = 0;
  const sample = document.createElement('canvas');
  const ctx = sample.getContext('2d', { willReadFrequently: true });

  function frame(now) {
    if (stop) return;
    requestAnimationFrame(frame);
    if (!video || video.readyState < 2 || video.videoWidth < 2 || now - last < GAP_MS) return;
    last = now;
    const scale = SAMPLE_LONG / Math.max(video.videoWidth, video.videoHeight);
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    if (sample.width !== w) sample.width = w;
    if (sample.height !== h) sample.height = h;
    try {
      ctx.drawImage(video, 0, 0, w, h);
    } catch {
      return;
    }
    let rgba;
    try {
      rgba = ctx.getImageData(0, 0, w, h).data;
    } catch {
      return;
    }
    const started = performance.now();
    const judgment = judgePreview(rgba, w, h);
    const judgeMs = performance.now() - started;
    const quad = judgment.quad
      ? judgment.quad.map((p) => ({ x: p.x / scale, y: p.y / scale }))
      : null;
    hold = advanceHold(hold, { ready: judgment.ready, quad }, now);
    const ratios = typeof handlers.ratios === 'function' ? handlers.ratios() : [59 / 86, 63 / 88];
    const presented = presentOutline(outline, {
      quad,
      width: video.videoWidth,
      height: video.videoHeight,
      mean: judgment.code === 'too-dark' ? 0 : judgment.mean,
      focus: judgment.focus,
      ratios,
    });
    outline = presented.state;
    const view = { ...judgment, quad: presented.quad, progress: hold.progress, fire: hold.fire, judgeMs };
    if (handlers.onFrame) handlers.onFrame(view);
    if (hold.fire) {
      stop = true;
      if (handlers.onCapture) handlers.onCapture();
    }
  }

  requestAnimationFrame(frame);
  return function stopLive() {
    stop = true;
  };
}

export function mountRing(parent) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.id = 'scan-capture-ring';
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('aria-hidden', 'true');
  const arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  arc.setAttribute('cx', '18');
  arc.setAttribute('cy', '18');
  arc.setAttribute('r', '16');
  arc.setAttribute('fill', 'none');
  arc.setAttribute('stroke', '#E10600');
  arc.setAttribute('stroke-width', '2');
  arc.setAttribute('stroke-linecap', 'round');
  arc.setAttribute('stroke-dasharray', '100.53');
  arc.setAttribute('stroke-dashoffset', '100.53');
  arc.setAttribute('transform', 'rotate(-90 18 18)');
  svg.append(arc);
  parent.append(svg);
  return {
    set(progress) {
      const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
      arc.setAttribute('stroke-dashoffset', String(100.53 * (1 - clamped)));
    },
  };
}

export function mountEdge(finder) {
  const canvas = document.createElement('canvas');
  canvas.id = 'scan-live-edge';
  canvas.className = 'scan-live-edge';
  finder.append(canvas);
  return canvas;
}

export function coverPoint(videoW, videoH, viewW, viewH, x, y) {
  const scale = Math.max(viewW / videoW, viewH / videoH);
  const ox = (viewW - videoW * scale) / 2;
  const oy = (viewH - videoH * scale) / 2;
  return { x: ox + x * scale, y: oy + y * scale };
}

export function drawLiveQuad(canvas, video, quad, code) {
  if (!canvas) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const canvasBox = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: canvas.clientWidth, height: canvas.clientHeight };
  const videoBox = video && video.getBoundingClientRect ? video.getBoundingClientRect() : canvasBox;
  const viewW = videoBox.width || canvas.clientWidth || canvas.width;
  const viewH = videoBox.height || canvas.clientHeight || canvas.height;
  const boxW = canvasBox.width || viewW;
  const boxH = canvasBox.height || viewH;
  const w = Math.max(1, Math.round(boxW * dpr));
  const h = Math.max(1, Math.round(boxH * dpr));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!quad || !video || !video.videoWidth || !viewW || !viewH) return;
  const ox = ((videoBox.left || 0) - (canvasBox.left || 0)) * dpr;
  const oy = ((videoBox.top || 0) - (canvasBox.top || 0)) * dpr;
  ctx.beginPath();
  quad.forEach((point, index) => {
    const p = coverPoint(video.videoWidth, video.videoHeight, viewW * dpr, viewH * dpr, point.x, point.y);
    const x = ox + p.x;
    const y = oy + p.y;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.lineWidth = 2 * dpr;
  ctx.strokeStyle = code === 'lined-up' ? '#3DCEC2' : '#7C5CFF';
  ctx.stroke();
}
