// test.mjs - run with `node test.mjs` (Node 22+, no dependencies).
//
// Loads game/scene.js exactly as the browser does (as a classic script), renders the
// scenes with a tiny software rasterizer that implements the few canvas calls
// scene.js uses, and checks that:
//   * every level has exactly 5 differences,
//   * the two scenes differ only inside those 5 regions (item list and pixels),
//   * each difference is actually visible,
//   * the same seed always produces the same scene.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The game's files live in game/ (the folder a browser opens); this suite stays at the root.
const here = (name) => new URL(`game/${name}`, import.meta.url);

// --- load scene.js the way a <script> tag would --------------------------------
const sandbox = {};
new Function('self', 'module', readFileSync(here('scene.js'), 'utf8'))(sandbox, undefined);
const SG = sandbox.SceneGen;

// --- minimal canvas 2D context: fills only, scanline polygon rasterizer -------
class RasterContext {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.pixels = new Int32Array(width * height).fill(-1); // -1 = never painted
    this.fillStyle = '#000000';
    this.subpaths = [];
    this.current = null;
  }
  beginPath() { this.subpaths = []; this.current = null; }
  moveTo(x, y) { this.current = [[x, y]]; this.subpaths.push(this.current); }
  lineTo(x, y) { if (!this.current) this.moveTo(x, y); else this.current.push([x, y]); }
  closePath() { this.current = null; }
  rect(x, y, w, h) {
    this.subpaths.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
    this.current = null;
  }
  arc(x, y, r, a0, a1) { this.ellipse(x, y, r, r, 0, a0, a1); }
  ellipse(cx, cy, rx, ry, rotation, a0, a1) {
    assert.equal(rotation, 0, 'rotated ellipses are not supported');
    const steps = 64;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
    }
    if (this.current) this.current.push(...pts);
    else { this.current = pts; this.subpaths.push(pts); }
  }
  fill() {
    const color = parseColor(this.fillStyle);
    for (const sp of this.subpaths) this.fillPolygon(sp, color);
  }
  fillPolygon(pts, color) {
    if (pts.length < 3) return;
    const ys = pts.map((p) => p[1]);
    const yStart = Math.max(0, Math.floor(Math.min(...ys)));
    const yEnd = Math.min(this.height - 1, Math.ceil(Math.max(...ys)));
    for (let py = yStart; py <= yEnd; py++) {
      const sy = py + 0.5;
      const xs = [];
      for (let i = 0; i < pts.length; i++) {
        const [x0, y0] = pts[i];
        const [x1, y1] = pts[(i + 1) % pts.length];
        if ((y0 > sy) !== (y1 > sy)) xs.push(x0 + ((sy - y0) * (x1 - x0)) / (y1 - y0));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil(xs[k] - 0.5));
        const to = Math.min(this.width - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
        for (let px = from; px <= to; px++) this.pixels[py * this.width + px] = color;
      }
    }
  }
}

function parseColor(style) {
  assert.match(style, /^#[0-9a-f]{6}$/i, `scene.js must use #rrggbb colours, got ${style}`);
  return parseInt(style.slice(1), 16);
}

function render(items) {
  const ctx = new RasterContext(SG.WIDTH, SG.HEIGHT);
  SG.renderScene(ctx, items);
  return ctx.pixels;
}

// --- the core check, applied to every generated level ------------------------
const MIN_VISIBLE_PIXELS = 20;

function checkLevel(level, label) {
  const { base, modified, differences } = level;

  assert.equal(differences.length, 5, `${label}: expected exactly 5 differences`);
  assert.equal(new Set(differences.map((d) => d.id)).size, 5, `${label}: differences must target distinct items`);

  // 1. Item lists: only the 5 named items may differ.
  const baseById = new Map(base.map((it) => [it.id, it]));
  const modById = new Map(modified.map((it) => [it.id, it]));
  const changed = new Set();
  for (const id of new Set([...baseById.keys(), ...modById.keys()])) {
    const a = baseById.get(id);
    const b = modById.get(id);
    if (!a || !b || JSON.stringify(a) !== JSON.stringify(b)) changed.add(id);
  }
  assert.deepEqual([...changed].sort(), differences.map((d) => d.id).sort(), `${label}: changed items != differences`);

  for (const d of differences) {
    const inBase = baseById.has(d.id);
    const inMod = modById.has(d.id);
    if (d.kind === 'add') assert.ok(!inBase && inMod, `${label}: ${d.id} should only exist in the modified scene`);
    else if (d.kind === 'remove') assert.ok(inBase && !inMod, `${label}: ${d.id} should only exist in the base scene`);
    else assert.ok(inBase && inMod, `${label}: ${d.id} should exist in both scenes`);
  }

  // Unchanged items keep the same drawing order.
  const keepBase = base.filter((it) => !changed.has(it.id)).map((it) => it.id);
  const keepMod = modified.filter((it) => !changed.has(it.id)).map((it) => it.id);
  assert.deepEqual(keepMod, keepBase, `${label}: drawing order of unchanged items differs`);

  // 2. Regions: inside the canvas and not overlapping each other.
  differences.forEach((d, i) => {
    assert.ok(d.x >= 0 && d.x <= SG.WIDTH && d.y >= 0 && d.y <= SG.HEIGHT, `${label}: region ${i} centre off canvas`);
    for (let j = i + 1; j < differences.length; j++) {
      const e = differences[j];
      assert.ok(Math.hypot(d.x - e.x, d.y - e.y) >= d.r + e.r, `${label}: regions ${i} and ${j} overlap`);
    }
  });

  // 3. Pixels: every differing pixel lies inside a region, and every region shows a change.
  const a = render(base);
  const b = render(modified);
  assert.ok(!a.includes(-1) && !b.includes(-1), `${label}: some pixels were never painted`);
  const perRegion = new Array(differences.length).fill(0);
  let outside = 0;
  for (let p = 0; p < a.length; p++) {
    if (a[p] === b[p]) continue;
    const x = (p % SG.WIDTH) + 0.5;
    const y = Math.floor(p / SG.WIDTH) + 0.5;
    const idx = differences.findIndex((d) => Math.hypot(x - d.x, y - d.y) <= d.r);
    if (idx < 0) outside++;
    else perRegion[idx]++;
  }
  assert.equal(outside, 0, `${label}: ${outside} pixels differ outside the difference regions`);
  perRegion.forEach((count, i) => {
    assert.ok(count >= MIN_VISIBLE_PIXELS,
      `${label}: difference ${i} (${differences[i].kind} ${differences[i].id}) changes only ${count} pixels`);
  });

  // 4. Hit testing finds each difference at its centre.
  differences.forEach((d, i) => assert.equal(SG.findDifferenceAt(differences, d.x, d.y), i, `${label}: hit test ${i}`));
}

// --- tests ----------------------------------------------------------------------
test('there are at least 3 levels', () => {
  assert.ok(SG.LEVELS.length >= 3);
});

test('every built-in level has exactly 5 differences, confined to their regions', () => {
  SG.LEVELS.forEach((def, i) => checkLevel(SG.getLevel(i), `level ${i + 1} (${def.name})`));
});

test('the same seed gives the same scene', () => {
  SG.LEVELS.forEach((def, i) => {
    const first = SG.getLevel(i);
    const second = SG.getLevel(i);
    assert.equal(JSON.stringify(first), JSON.stringify(second), `level ${i + 1} data differs between runs`);
    assert.deepEqual(render(first.base), render(second.base), `level ${i + 1} base pixels differ`);
    assert.deepEqual(render(first.modified), render(second.modified), `level ${i + 1} modified pixels differ`);
  });
  for (const theme of SG.THEME_NAMES) {
    assert.equal(JSON.stringify(SG.generateLevel(99, theme)), JSON.stringify(SG.generateLevel(99, theme)));
  }
  assert.equal(JSON.stringify(SG.generateLevel(12345)), JSON.stringify(SG.generateLevel(12345)));
});

test('different seeds give different scenes', () => {
  const a = JSON.stringify(SG.generateLevel(1, 'meadow').base);
  const b = JSON.stringify(SG.generateLevel(2, 'meadow').base);
  assert.notEqual(a, b);
});

test('generation does not depend on Math.random', () => {
  const original = Math.random;
  Math.random = () => { throw new Error('Math.random was called'); };
  try {
    SG.generateLevel(4242, 'lake');
    SG.getLevel(0);
  } finally {
    Math.random = original;
  }
});

test('generator is robust across many seeds for every theme', () => {
  for (const theme of SG.THEME_NAMES) {
    for (let seed = 1; seed <= 60; seed++) {
      checkLevel(SG.generateLevel(seed, theme), `${theme} seed ${seed}`);
    }
  }
});

test('clicking away from every difference finds nothing', () => {
  const level = SG.getLevel(0);
  let misses = 0;
  for (let y = 5; y < SG.HEIGHT; y += 10) {
    for (let x = 5; x < SG.WIDTH; x += 10) {
      const inside = level.differences.some((d) => Math.hypot(x - d.x, y - d.y) <= d.r);
      if (!inside) {
        assert.equal(SG.findDifferenceAt(level.differences, x, y), -1);
        misses++;
      }
    }
  }
  assert.ok(misses > 0);
});

test('app files make no network requests', () => {
  for (const file of ['index.html', 'game.js', 'scene.js', 'style.css']) {
    const text = readFileSync(here(file), 'utf8');
    assert.doesNotMatch(text, /https?:\/\/|@import|\bfetch\(|XMLHttpRequest|url\(/i, `${file} references an external resource`);
  }
});
