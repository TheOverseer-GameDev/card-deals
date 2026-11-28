import assert from 'node:assert/strict';
import test from 'node:test';
import { outlineEvidence, presentOutline, OUTLINE_FRAMES } from '../core/present.js';
import { coverPoint } from '../live.js';

const ygo = [59 / 86];

function cardQuad(width, height) {
  const w = width * 0.42;
  const h = w / (59 / 86);
  const x = (width - w) / 2;
  const y = (height - h) / 2;
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

test('a dark empty scene and a skewed off-screen quad draw nothing', () => {
  const dark = presentOutline(null, {
    quad: [{ x: -40, y: 10 }, { x: 80, y: 30 }, { x: 120, y: 200 }, { x: -20, y: 180 }],
    width: 240,
    height: 320,
    mean: 8,
    focus: 2,
    ratios: ygo,
  });
  assert.equal(dark.quad, null);
  const skewed = outlineEvidence({
    quad: [{ x: -30, y: 20 }, { x: 200, y: 10 }, { x: 40, y: 300 }, { x: 10, y: 80 }],
    width: 240,
    height: 320,
    mean: 80,
    focus: 40,
    ratios: ygo,
  });
  assert.equal(skewed, false);
});

test('a steady card-shaped quad appears only after it holds still', () => {
  const quad = cardQuad(240, 320);
  let state = null;
  let shown = null;
  for (let i = 0; i < OUTLINE_FRAMES; i += 1) {
    const step = presentOutline(state, { quad, width: 240, height: 320, mean: 120, focus: 40, ratios: ygo });
    state = step.state;
    shown = step.quad;
  }
  assert.ok(shown);
  assert.equal(shown.length, 4);
  assert.ok(shown.every((point) => point.x >= 0 && point.y >= 0 && point.x <= 239 && point.y <= 319));
});

test('cover-crop maps a centred card onto 390x844 and 412x915', () => {
  for (const [viewW, viewH] of [[390, 844], [412, 915]]) {
    const videoW = 1080;
    const videoH = 1920;
    const center = coverPoint(videoW, videoH, viewW, viewH, videoW / 2, videoH / 2);
    assert.ok(Math.abs(center.x - viewW / 2) < 0.5, `${viewW} x ${center.x}`);
    assert.ok(Math.abs(center.y - viewH / 2) < 0.5, `${viewH} y ${center.y}`);
    const wideW = 1920;
    const wideH = 1080;
    const scale = Math.max(viewW / wideW, viewH / wideH);
    const ox = (viewW - wideW * scale) / 2;
    assert.ok(ox < -1, `expected a side crop on ${viewW}x${viewH}`);
    const back = coverPoint(wideW, wideH, viewW, viewH, wideW / 2, wideH / 2);
    assert.ok(Math.abs(back.x - viewW / 2) < 0.5);
    assert.ok(Math.abs(back.y - viewH / 2) < 0.5);
  }
});
