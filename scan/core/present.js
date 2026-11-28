/**
 * Live outline gate. A quad is drawn only after it looks like a card:
 * contrast, edge strength, a convex shape inside the frame, enough area,
 * and an aspect near the selected size. It has to hold still for a few
 * frames, then it is clamped and eased so it does not jump.
 */
import { rectifiedAspect } from './outline.js';

export const OUTLINE_FRAMES = 4;

export function quadArea(quad) {
  let sum = 0;
  for (let i = 0; i < quad.length; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % quad.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export function convexQuad(quad) {
  if (!quad || quad.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 0.5) continue;
    const next = Math.sign(cross);
    if (sign && next !== sign) return false;
    sign = next;
  }
  return sign !== 0;
}

export function clampQuad(quad, width, height) {
  const maxX = Math.max(0, width - 1);
  const maxY = Math.max(0, height - 1);
  return quad.map((point) => ({
    x: Math.min(Math.max(point.x, 0), maxX),
    y: Math.min(Math.max(point.y, 0), maxY),
  }));
}

export function outlineEvidence({ quad, width, height, mean, focus, ratios } = {}) {
  if (!quad || quad.length !== 4 || !(width > 0) || !(height > 0)) return false;
  if (!(mean >= 42) || !(focus >= 12)) return false;
  if (!convexQuad(quad)) return false;
  const slackX = width * 0.02;
  const slackY = height * 0.02;
  for (const point of quad) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    if (point.x < -slackX || point.y < -slackY || point.x > width + slackX || point.y > height + slackY) return false;
  }
  const area = quadArea(quad) / (width * height);
  if (!(area >= 0.12 && area <= 0.9)) return false;
  const aspect = rectifiedAspect(quad, width, height);
  if (!(aspect > 0)) return false;
  const got = Math.min(aspect, 1 / aspect);
  const wants = (ratios && ratios.length ? ratios : [59 / 86]).map((ratio) => Math.min(ratio, 1 / ratio));
  return wants.some((want) => Math.abs(got - want) / want <= 0.14);
}

function shiftOf(a, b) {
  if (!a || !b || a.length !== 4 || b.length !== 4) return Infinity;
  let sum = 0;
  for (let i = 0; i < 4; i += 1) sum += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y);
  return sum / 4;
}

export function presentOutline(state, frame) {
  const prev = state || { run: 0, quad: null };
  if (!outlineEvidence(frame)) return { state: { run: 0, quad: null }, quad: null };
  const clamped = clampQuad(frame.quad, frame.width, frame.height);
  const limit = Math.max(frame.width, frame.height) * 0.03;
  const run = shiftOf(prev.quad, clamped) <= limit ? prev.run + 1 : 1;
  const smooth = prev.quad && run > 1
    ? clamped.map((point, index) => ({
      x: prev.quad[index].x * 0.55 + point.x * 0.45,
      y: prev.quad[index].y * 0.55 + point.y * 0.45,
    }))
    : clamped;
  return {
    state: { run, quad: smooth },
    quad: run >= OUTLINE_FRAMES ? smooth : null,
  };
}
