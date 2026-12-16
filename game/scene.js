/*
 * scene.js - deterministic scene generator and renderer for Spot the Difference.
 *
 * A scene is a flat list of "items" (plain JSON objects). Each item expands into
 * simple filled primitives (rect, circle, ellipse, polygon) which are painted on a
 * 2D canvas context in list order. A level is generated from a numeric seed:
 *
 *   generateLevel(seed, theme) -> { base, modified, differences, ... }
 *
 * `base` and `modified` are identical except for exactly 5 items; each entry in
 * `differences` names the changed item and a circular hit region that fully
 * contains every pixel the change can affect.
 *
 * The file is a classic script (no ES modules) so it loads from a file:// URL.
 * In the browser it defines `window.SceneGen`; under CommonJS it sets module.exports.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  } else {
    root.SceneGen = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const WIDTH = 480;
  const HEIGHT = 360;
  const DIFFERENCE_COUNT = 5;
  const TAU = Math.PI * 2;

  // ---------------------------------------------------------------------------
  // Seeded random numbers (mulberry32). Math.random is never used.
  // ---------------------------------------------------------------------------
  function createRng(seed) {
    let state = seed >>> 0;
    function next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return {
      next,
      range: (min, max) => min + next() * (max - min),
      int: (min, max) => min + Math.floor(next() * (max - min + 1)),
      pick: (list) => list[Math.floor(next() * list.length)],
      chance: (p) => next() < p,
      shuffle(list) {
        const out = list.slice();
        for (let i = out.length - 1; i > 0; i--) {
          const j = Math.floor(next() * (i + 1));
          const tmp = out[i];
          out[i] = out[j];
          out[j] = tmp;
        }
        return out;
      },
    };
  }

  const round1 = (v) => Math.round(v * 10) / 10;
  const round2 = (v) => Math.round(v * 100) / 100;

  // ---------------------------------------------------------------------------
  // Primitive shapes and item definitions
  // ---------------------------------------------------------------------------
  const rect = (x, y, w, h, c) => ({ t: 'rect', x, y, w, h, c });
  const circle = (x, y, r, c) => ({ t: 'circle', x, y, r, c });
  const ellipse = (x, y, rx, ry, c, a0 = 0, a1 = TAU) => ({ t: 'ellipse', x, y, rx, ry, c, a0, a1 });
  const poly = (pts, c) => ({ t: 'poly', pts, c });

  // Each item kind expands into a list of primitives. (x, y) is the anchor and
  // `s` the scale, so resizing an item is just changing `s`.
  const SHAPES = {
    rect: (it) => [rect(it.x, it.y, it.w, it.h, it.color)],
    ellipse: (it) => [ellipse(it.x, it.y, it.rx, it.ry, it.color)],
    poly: (it) => [poly(it.points, it.color)],

    sun: ({ x, y, s, color }) => [circle(x, y, 24 * s, color)],
    moon: ({ x, y, s, color, crater }) => [
      circle(x, y, 20 * s, color),
      circle(x - 6 * s, y - 5 * s, 4 * s, crater),
      circle(x + 7 * s, y + 6 * s, 3 * s, crater),
    ],
    star: ({ x, y, s, color }) => {
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = (i % 2 === 0 ? 8 : 3.4) * s;
        pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
      }
      return [poly(pts, color)];
    },
    cloud: ({ x, y, s, color }) => [
      ellipse(x - 20 * s, y + 4 * s, 16 * s, 11 * s, color),
      ellipse(x + 20 * s, y + 4 * s, 17 * s, 12 * s, color),
      ellipse(x, y - 2 * s, 22 * s, 15 * s, color),
    ],
    bird: ({ x, y, s, color }) => [
      poly([[x - 11 * s, y - 4 * s], [x, y + 1 * s], [x + 11 * s, y - 4 * s], [x, y + 5 * s]], color),
    ],
    kite: ({ x, y, s, color, tail }) => [
      poly([[x, y - 14 * s], [x + 10 * s, y], [x, y + 16 * s], [x - 10 * s, y]], color),
      rect(x - 0.6 * s, y + 16 * s, 1.2 * s, 22 * s, '#555555'),
      circle(x + 2.5 * s, y + 24 * s, 2.4 * s, tail),
      circle(x - 2.5 * s, y + 31 * s, 2.4 * s, tail),
      circle(x + 2.5 * s, y + 38 * s, 2.4 * s, tail),
    ],
    tree: ({ x, y, s, trunk, leaf }) => [
      rect(x - 5 * s, y - 38 * s, 10 * s, 38 * s, trunk),
      circle(x - 17 * s, y - 42 * s, 17 * s, leaf),
      circle(x + 17 * s, y - 42 * s, 17 * s, leaf),
      circle(x, y - 58 * s, 24 * s, leaf),
    ],
    pine: ({ x, y, s, trunk, leaf }) => [
      rect(x - 4 * s, y - 14 * s, 8 * s, 14 * s, trunk),
      poly([[x - 24 * s, y - 12 * s], [x + 24 * s, y - 12 * s], [x, y - 48 * s]], leaf),
      poly([[x - 19 * s, y - 34 * s], [x + 19 * s, y - 34 * s], [x, y - 68 * s]], leaf),
      poly([[x - 13 * s, y - 54 * s], [x + 13 * s, y - 54 * s], [x, y - 84 * s]], leaf),
    ],
    fruit: ({ x, y, s, color }) => [
      circle(x, y, 4.5 * s, color),
      rect(x - 0.6 * s, y - 7 * s, 1.2 * s, 3 * s, '#5b3a1e'),
    ],
    bush: ({ x, y, s, color }) => [
      ellipse(x - 12 * s, y - 8 * s, 13 * s, 10 * s, color),
      ellipse(x + 12 * s, y - 8 * s, 13 * s, 10 * s, color),
      ellipse(x, y - 14 * s, 14 * s, 12 * s, color),
    ],
    flower: ({ x, y, s, stem, petal, center }) => {
      const out = [rect(x - 1.2 * s, y - 20 * s, 2.4 * s, 20 * s, stem)];
      for (let k = 0; k < 5; k++) {
        const a = -Math.PI / 2 + (k * TAU) / 5;
        out.push(circle(x + Math.cos(a) * 5.5 * s, y - 22 * s + Math.sin(a) * 5.5 * s, 4 * s, petal));
      }
      out.push(circle(x, y - 22 * s, 3 * s, center));
      return out;
    },
    mushroom: ({ x, y, s, cap, stem }) => [
      rect(x - 2.5 * s, y - 9 * s, 5 * s, 9 * s, stem),
      ellipse(x, y - 9 * s, 9 * s, 7 * s, cap, Math.PI, TAU),
      circle(x - 3.5 * s, y - 12 * s, 1.4 * s, '#ffffff'),
      circle(x + 3 * s, y - 13 * s, 1.2 * s, '#ffffff'),
    ],
    chimney: ({ x, y, s, color }) => [
      rect(x - 7 * s, y, 14 * s, 40 * s, color),
      rect(x - 9 * s, y - 4 * s, 18 * s, 6 * s, '#5b4636'),
    ],
    window: ({ x, y, s, frame, glass }) => [
      rect(x - 12 * s, y - 11 * s, 24 * s, 22 * s, frame),
      rect(x - 10 * s, y - 9 * s, 20 * s, 18 * s, glass),
      rect(x - 1 * s, y - 9 * s, 2 * s, 18 * s, frame),
      rect(x - 10 * s, y - 1 * s, 20 * s, 2 * s, frame),
    ],
    attic: ({ x, y, s, frame, glass }) => [circle(x, y, 8 * s, frame), circle(x, y, 6 * s, glass)],
    door: ({ x, y, s, color, knob }) => [
      rect(x - 12 * s, y - 40 * s, 24 * s, 40 * s, color),
      circle(x + 7 * s, y - 20 * s, 2.5 * s, knob),
    ],
    lamp: ({ x, y, s, pole, light }) => [
      rect(x - 1.5 * s, y - 60 * s, 3 * s, 60 * s, pole),
      rect(x - 7 * s, y - 68 * s, 14 * s, 5 * s, pole),
      circle(x, y - 57 * s, 6 * s, light),
    ],
    boat: ({ x, y, s, hull, sail, jib }) => [
      poly([[x - 32 * s, y - 8 * s], [x + 32 * s, y - 8 * s], [x + 22 * s, y + 7 * s], [x - 22 * s, y + 7 * s]], hull),
      rect(x - 1.5 * s, y - 52 * s, 3 * s, 44 * s, '#6b4226'),
      poly([[x + 3 * s, y - 50 * s], [x + 3 * s, y - 12 * s], [x + 28 * s, y - 12 * s]], sail),
      poly([[x - 3 * s, y - 44 * s], [x - 3 * s, y - 12 * s], [x - 20 * s, y - 12 * s]], jib),
    ],
    flag: ({ x, y, s, color }) => [poly([[x, y], [x - 16 * s, y + 5 * s], [x, y + 10 * s]], color)],
    duck: ({ x, y, s, body, beak }) => [
      ellipse(x, y, 11 * s, 6.5 * s, body),
      circle(x + 8 * s, y - 8 * s, 4.5 * s, body),
      poly([[x + 12 * s, y - 9.5 * s], [x + 18 * s, y - 8 * s], [x + 12 * s, y - 6 * s]], beak),
      circle(x + 9.5 * s, y - 9 * s, 1 * s, '#1b1b1b'),
    ],
    lilypad: ({ x, y, s, color }) => [ellipse(x, y, 13 * s, 5 * s, color)],
    fish: ({ x, y, s, color }) => [
      poly([[x - 7 * s, y], [x - 15 * s, y - 6 * s], [x - 15 * s, y + 6 * s]], color),
      ellipse(x, y, 10 * s, 5 * s, color),
      circle(x + 5 * s, y - 1 * s, 1.1 * s, '#1b1b1b'),
    ],
    rock: ({ x, y, s, color }) => [
      ellipse(x, y, 13 * s, 8 * s, color),
      ellipse(x - 4 * s, y - 3 * s, 4 * s, 2 * s, '#d6d6d6'),
    ],
  };

  // Which colour property a "colour change" difference alters for each kind.
  const RECOLOR_KEY = {
    sun: 'color', moon: 'color', star: 'color', cloud: 'color', bird: 'color', kite: 'color',
    tree: 'leaf', pine: 'leaf', fruit: 'color', bush: 'color', flower: 'petal', mushroom: 'cap',
    chimney: 'color', window: 'glass', attic: 'glass', door: 'color', lamp: 'light',
    boat: 'sail', flag: 'color', duck: 'body', lilypad: 'color', fish: 'color', rock: 'color',
  };

  // Strong, clearly distinguishable colours used for colour-change differences.
  const RECOLOR_PALETTE = [
    '#e63946', '#f4a261', '#ffd23f', '#2a9d8f', '#457b9d', '#9b5de5', '#f15bb5',
    '#00bbf9', '#8d6e63', '#ffffff', '#1d3557', '#80ed99', '#ff7b00', '#3a0ca3',
  ];

  function shapesOf(item) {
    const make = SHAPES[item.kind];
    if (!make) throw new Error('Unknown item kind: ' + item.kind);
    return make(item);
  }

  function shapeBounds(sh) {
    switch (sh.t) {
      case 'rect': return [sh.x, sh.y, sh.x + sh.w, sh.y + sh.h];
      case 'circle': return [sh.x - sh.r, sh.y - sh.r, sh.x + sh.r, sh.y + sh.r];
      case 'ellipse': return [sh.x - sh.rx, sh.y - sh.ry, sh.x + sh.rx, sh.y + sh.ry];
      case 'poly': {
        const xs = sh.pts.map((p) => p[0]);
        const ys = sh.pts.map((p) => p[1]);
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      }
      default: throw new Error('Unknown shape: ' + sh.t);
    }
  }

  function unionBoxes(boxes) {
    return boxes.reduce((a, b) => [
      Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3]),
    ]);
  }

  /** Axis-aligned bounding box [x0, y0, x1, y1] of everything an item paints. */
  function itemBounds(item) {
    return unionBoxes(shapesOf(item).map(shapeBounds));
  }

  function boxesOverlap(a, b, gap) {
    return a[0] - gap < b[2] && b[0] - gap < a[2] && a[1] - gap < b[3] && b[1] - gap < a[3];
  }

  function insideCanvas(b) {
    return b[0] >= 2 && b[1] >= 2 && b[2] <= WIDTH - 2 && b[3] <= HEIGHT - 2;
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------
  function drawShape(ctx, sh) {
    ctx.fillStyle = sh.c;
    ctx.beginPath();
    switch (sh.t) {
      case 'rect':
        ctx.rect(sh.x, sh.y, sh.w, sh.h);
        break;
      case 'circle':
        ctx.arc(sh.x, sh.y, sh.r, 0, TAU);
        break;
      case 'ellipse':
        ctx.ellipse(sh.x, sh.y, sh.rx, sh.ry, 0, sh.a0, sh.a1);
        break;
      case 'poly':
        ctx.moveTo(sh.pts[0][0], sh.pts[0][1]);
        for (let i = 1; i < sh.pts.length; i++) ctx.lineTo(sh.pts[i][0], sh.pts[i][1]);
        break;
    }
    ctx.closePath();
    ctx.fill();
  }

  /** Paint a scene (list of items) onto a 2D context in logical 480x360 units. */
  function renderScene(ctx, items) {
    for (const item of items) {
      for (const sh of shapesOf(item)) drawShape(ctx, sh);
    }
  }

  // ---------------------------------------------------------------------------
  // Colour helpers
  // ---------------------------------------------------------------------------
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function colorDistance(a, b) {
    const p = hexToRgb(a);
    const q = hexToRgb(b);
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  }

  // ---------------------------------------------------------------------------
  // Scene building
  // ---------------------------------------------------------------------------
  const ALL_MODS = ['color', 'remove', 'resize'];

  const PAL = {
    wall: ['#f4e1c1', '#f6bd9c', '#d8e2dc', '#ffe8a3', '#e5c3d1'],
    duskWall: ['#c9b79c', '#a98467', '#b7b7a4', '#9a8c98'],
    roof: ['#c0392b', '#8e4a2f', '#6d597a', '#355070', '#2a6f97'],
    door: ['#8d5524', '#3d5a80', '#6a994e', '#b5838d'],
    chimney: ['#9c6644', '#7f5539', '#a68a64'],
    glass: ['#a8dadc', '#cde7f0'],
    leaf: ['#2d8a3e', '#3a9d4a', '#4caf50', '#2f7d4f'],
    trunk: ['#7a4e2d', '#6b4226', '#8b5a2b'],
    petal: ['#ff6b6b', '#c77dff', '#ff9f1c', '#4cc9f0', '#ffffff', '#f15bb5'],
    fruit: ['#e63946', '#f77f00', '#ffd23f'],
    bush: ['#4f9d3a', '#5aa469', '#3f8f4f'],
    sail: ['#ffffff', '#fff1c1', '#ffd6a5'],
    hull: ['#9c4f2a', '#264653', '#b23a48', '#6d4c41'],
    duck: ['#ffffff', '#ffe066', '#d9c7a7'],
    fish: ['#ff7b00', '#f4a261', '#e76f51'],
    kite: ['#e63946', '#9b5de5', '#00bbf9', '#ff7b00'],
  };

  // Factories used both by scene builders and by "added object" differences.
  const FACTORY = {
    cloud: (rng, x, y) => ({ x, y, s: round2(rng.range(0.8, 1.15)), color: '#ffffff' }),
    bird: (rng, x, y) => ({ x, y, s: round2(rng.range(1.1, 1.5)), color: rng.pick(['#2b2d42', '#3d405b', '#22223b']) }),
    kite: (rng, x, y) => ({ x, y, s: round2(rng.range(0.9, 1.1)), color: rng.pick(PAL.kite), tail: '#ffd23f' }),
    star: (rng, x, y) => ({ x, y, s: round2(rng.range(0.8, 1.2)), color: '#fff3b0' }),
    bush: (rng, x, y) => ({ x, y, s: round2(rng.range(0.8, 1.1)), color: rng.pick(PAL.bush) }),
    flower: (rng, x, y) => ({
      x, y, s: round2(rng.range(0.9, 1.2)), stem: '#2f7d32', petal: rng.pick(PAL.petal), center: '#ffb703',
    }),
    mushroom: (rng, x, y) => ({
      x, y, s: round2(rng.range(1, 1.3)), cap: rng.pick(['#e63946', '#d62828', '#bc6c25']), stem: '#f1e3c6',
    }),
    pine: (rng, x, y) => ({ x, y, s: round2(rng.range(0.9, 1.1)), trunk: rng.pick(PAL.trunk), leaf: rng.pick(PAL.leaf) }),
    tree: (rng, x, y) => ({ x, y, s: round2(rng.range(0.9, 1.1)), trunk: rng.pick(PAL.trunk), leaf: rng.pick(PAL.leaf) }),
    boat: (rng, x, y) => ({
      x, y, s: round2(rng.range(0.9, 1.1)), hull: rng.pick(PAL.hull), sail: rng.pick(PAL.sail), jib: '#f8f9fa',
    }),
    duck: (rng, x, y) => ({ x, y, s: round2(rng.range(0.9, 1.2)), body: rng.pick(PAL.duck), beak: '#f77f00' }),
    lilypad: (rng, x, y) => ({ x, y, s: round2(rng.range(0.9, 1.3)), color: '#4c9a2a' }),
    fish: (rng, x, y) => ({ x, y, s: round2(rng.range(0.9, 1.2)), color: rng.pick(PAL.fish) }),
    rock: (rng, x, y) => ({ x, y, s: round2(rng.range(0.8, 1.2)), color: rng.pick(['#8d99ae', '#6c757d', '#a3a3a3']) }),
  };

  function createBuilder(rng) {
    const items = [];
    const occupied = [];
    const counters = {};

    function add(kind, props, opts) {
      opts = opts || {};
      counters[kind] = (counters[kind] || 0) + 1;
      const item = Object.assign({ id: kind + '-' + counters[kind], kind }, props);
      item.mods = opts.mods || [];
      if (opts.bg) item.bg = true;
      items.push(item);
      if (!opts.bg) occupied.push(itemBounds(item));
      return item;
    }

    // Try random positions in `zone` until the item fits without overlapping
    // anything already placed. Returns the item, or null if no spot was found.
    function place(kind, zone, opts) {
      opts = opts || {};
      const gap = opts.gap === undefined ? 6 : opts.gap;
      for (let tries = 0; tries < 60; tries++) {
        const x = round1(rng.range(zone.x0, zone.x1));
        const y = round1(rng.range(zone.y0, zone.y1));
        const props = FACTORY[kind](rng, x, y);
        const box = itemBounds(Object.assign({ kind }, props));
        if (!insideCanvas(box)) continue;
        if (occupied.some((o) => boxesOverlap(o, box, gap))) continue;
        return add(kind, props, { mods: opts.mods || ALL_MODS });
      }
      return null;
    }

    return { rng, items, occupied, add, place };
  }

  function addSkyBands(b, bands) {
    let y = 0;
    for (const [h, color] of bands) {
      b.add('rect', { x: 0, y, w: WIDTH, h, color }, { bg: true });
      y += h;
    }
  }

  function addHills(b, colors, groundColor) {
    const rng = b.rng;
    b.add('ellipse', { x: round1(rng.range(60, 160)), y: 222, rx: 200, ry: 62, color: colors[0] }, { bg: true });
    b.add('ellipse', { x: round1(rng.range(320, 420)), y: 226, rx: 210, ry: 50, color: colors[1] }, { bg: true });
    b.add('rect', { x: 0, y: 215, w: WIDTH, h: HEIGHT - 215, color: groundColor }, { bg: true });
  }

  function buildHouse(b, hx, baseY, s, opts) {
    const rng = b.rng;
    const w = 110 * s;
    const h = 70 * s;
    const top = baseY - h;
    b.add('chimney', { x: round1(hx + 30 * s), y: round1(top - 44 * s), s, color: rng.pick(PAL.chimney) },
      { mods: ['color', 'remove'] });
    b.add('poly', {
      points: [[round1(hx - 65 * s), top], [round1(hx + 65 * s), top], [hx, round1(top - 50 * s)]],
      color: rng.pick(PAL.roof),
    });
    b.add('rect', { x: round1(hx - w / 2), y: round1(top), w: round1(w), h: round1(h), color: rng.pick(opts.walls) });
    b.add('attic', { x: hx, y: round1(top - 18 * s), s, frame: '#ffffff', glass: opts.glass }, { mods: ['color', 'remove'] });
    b.add('door', { x: hx, y: baseY, s, color: rng.pick(PAL.door), knob: '#ffd23f' }, { mods: ['color', 'remove'] });
    for (const dx of [-30, 30]) {
      b.add('window', { x: round1(hx + dx * s), y: round1(baseY - 44 * s), s, frame: '#ffffff', glass: opts.glass },
        { mods: ['color', 'remove'] });
    }
  }

  // A tree with a few fruits on its crown. The tree itself only allows colour
  // changes, so the fruits never end up floating in mid-air.
  function addFruitTree(b, x, y) {
    const rng = b.rng;
    const tree = b.add('tree', FACTORY.tree(rng, x, y), { mods: ['color'] });
    const ts = tree.s;
    const spots = rng.shuffle([[-17, -44], [15, -40], [2, -66], [-6, -54], [22, -54], [-25, -36]]);
    const color = rng.pick(PAL.fruit);
    const chosen = [];
    for (const [dx, dy] of spots) {
      if (chosen.length >= 3) break;
      if (chosen.some(([cx, cy]) => Math.hypot(cx - dx, cy - dy) < 14)) continue;
      chosen.push([dx, dy]);
      b.add('fruit', { x: round1(x + dx * ts), y: round1(y + dy * ts), s: 1, color }, { mods: ALL_MODS });
    }
    return tree;
  }

  const ZONES = {
    sky: { x0: 30, x1: 450, y0: 60, y1: 140 },
    clouds: { x0: 50, x1: 430, y0: 35, y1: 100 },
    stars: { x0: 15, x1: 465, y0: 15, y1: 125 },
    bushes: { x0: 20, x1: 460, y0: 272, y1: 292 },
    flowers: { x0: 20, x1: 460, y0: 305, y1: 350 },
    ground: { x0: 20, x1: 460, y0: 292, y1: 345 },
    shore: { x0: 20, x1: 460, y0: 206, y1: 213 },
    boats: { x0: 60, x1: 420, y0: 258, y1: 298 },
    ducks: { x0: 30, x1: 440, y0: 300, y1: 345 },
    pads: { x0: 25, x1: 455, y0: 318, y1: 350 },
    fish: { x0: 30, x1: 450, y0: 235, y1: 345 },
    rocks: { x0: 20, x1: 460, y0: 225, y1: 250 },
  };

  function repeat(n, fn) {
    for (let i = 0; i < n; i++) fn(i);
  }

  function buildMeadow(b) {
    const rng = b.rng;
    addSkyBands(b, [[120, '#8fd3f4'], [100, '#bfe8fa']]);
    const houseLeft = rng.chance(0.5);
    const sunX = houseLeft ? rng.range(380, 430) : rng.range(50, 100);
    b.add('sun', { x: round1(sunX), y: round1(rng.range(45, 60)), s: 1, color: '#ffd23f' }, { mods: ALL_MODS });
    repeat(rng.int(2, 3), () => b.place('cloud', ZONES.clouds));
    addHills(b, ['#7cc46a', '#6ab35a'], '#8fd16f');

    const hx = round1(houseLeft ? rng.range(110, 140) : rng.range(340, 370));
    const baseY = 262;
    const path = b.add('poly', {
      points: [[hx - 12, baseY], [hx + 12, baseY], [hx + 46, HEIGHT], [hx - 46, HEIGHT]],
      color: '#e3c78f',
    }, { bg: true });
    b.occupied.push(itemBounds(path)); // keep flowers off the path
    buildHouse(b, hx, baseY, 1, { walls: PAL.wall, glass: rng.pick(PAL.glass) });

    const zoneStart = houseLeft ? 250 : 20;
    [50, 160].forEach((offset) => {
      const x = round1(zoneStart + offset + rng.range(-8, 8));
      const y = round1(baseY + rng.range(0, 10));
      if (rng.chance(0.6)) addFruitTree(b, x, y);
      else b.add('pine', FACTORY.pine(rng, x, y), { mods: ALL_MODS });
    });

    repeat(2, () => b.place('bush', ZONES.bushes));
    repeat(6, () => b.place('flower', ZONES.flowers, { gap: 4 }));
    repeat(2, () => b.place('mushroom', ZONES.ground));
    repeat(rng.int(2, 3), () => b.place('bird', ZONES.sky));
    if (rng.chance(0.6)) b.place('kite', { x0: 40, x1: 440, y0: 40, y1: 110 });
  }

  function buildLake(b) {
    const rng = b.rng;
    addSkyBands(b, [[110, '#7ec8f2'], [105, '#b9e4f7']]);
    const cabinLeft = rng.chance(0.5);
    const sunX = cabinLeft ? rng.range(370, 430) : rng.range(50, 110);
    b.add('sun', { x: round1(sunX), y: round1(rng.range(40, 55)), s: 1, color: '#ffd23f' }, { mods: ALL_MODS });
    repeat(2, () => b.place('cloud', ZONES.clouds));

    // Distant mountains with snow caps (background, never changed).
    const peaks = [round1(rng.range(70, 130)), round1(rng.range(220, 280)), round1(rng.range(360, 420))];
    peaks.forEach((px, i) => {
      const py = round1(rng.range(115, 140));
      const half = 120;
      b.add('poly', { points: [[px - half, 200], [px, py], [px + half, 200]], color: i % 2 ? '#7486b0' : '#8a9cc2' }, { bg: true });
      const f = 0.28;
      const capY = round1(py + (200 - py) * f);
      b.add('poly', { points: [[round1(px - half * f), capY], [px, py], [round1(px + half * f), capY]], color: '#f1f5fb' }, { bg: true });
    });
    b.add('rect', { x: 0, y: 192, w: WIDTH, h: 24, color: '#86c56b' }, { bg: true });
    b.add('rect', { x: 0, y: 214, w: WIDTH, h: HEIGHT - 214, color: '#3f9bd6' }, { bg: true });
    repeat(7, () => {
      b.add('rect', {
        x: round1(rng.range(10, 420)), y: round1(rng.range(225, 350)), w: round1(rng.range(25, 60)), h: 2, color: '#76c0ea',
      }, { bg: true });
    });

    const hx = round1(cabinLeft ? rng.range(70, 95) : rng.range(385, 410));
    buildHouse(b, hx, 214, 0.55, { walls: PAL.wall, glass: rng.pick(PAL.glass) });
    repeat(3, () => b.place('pine', ZONES.shore, { gap: 2 }));

    repeat(rng.int(1, 2), () => {
      const boat = b.place('boat', ZONES.boats, { mods: ['color'] });
      if (boat) {
        b.add('flag', {
          x: round1(boat.x - 1.5 * boat.s), y: round1(boat.y - 52 * boat.s), s: 1, color: rng.pick(['#e63946', '#ffd23f', '#2a9d8f']),
        }, { mods: ALL_MODS });
      }
    });
    repeat(rng.int(2, 3), () => b.place('duck', ZONES.ducks));
    repeat(3, () => b.place('lilypad', ZONES.pads, { gap: 4 }));
    repeat(2, () => b.place('fish', ZONES.fish));
    repeat(2, () => b.place('rock', ZONES.rocks));
    repeat(2, () => b.place('bird', ZONES.sky));
  }

  function buildDusk(b) {
    const rng = b.rng;
    addSkyBands(b, [[80, '#232350'], [70, '#4b3a78'], [40, '#c9637a'], [30, '#f09a6b']]);
    b.add('moon', { x: round1(rng.range(60, 420)), y: round1(rng.range(40, 70)), s: 1, color: '#f4f1c9', crater: '#d9d4a4' },
      { mods: ALL_MODS });
    repeat(rng.int(7, 9), () => b.place('star', ZONES.stars, { gap: 8 }));
    addHills(b, ['#33523b', '#2b4632'], '#3f5f3a');

    const glass = '#ffd966';
    const hx1 = round1(rng.range(80, 105));
    const hx2 = round1(rng.range(265, 295));
    buildHouse(b, hx1, 262, 0.85, { walls: PAL.duskWall, glass });
    buildHouse(b, hx2, 268, 0.85, { walls: PAL.duskWall, glass });
    b.add('lamp', { x: round1((hx1 + hx2) / 2 + rng.range(-6, 6)), y: 272, s: 1, pole: '#2b2b2b', light: '#fff3b0' },
      { mods: ALL_MODS });
    b.add('pine', FACTORY.pine(rng, round1(rng.range(375, 385)), 266), { mods: ALL_MODS });
    addFruitTree(b, round1(rng.range(440, 446)), 270);

    repeat(2, () => b.place('bush', ZONES.bushes));
    repeat(5, () => b.place('flower', ZONES.flowers, { gap: 4 }));
    repeat(2, () => b.place('mushroom', ZONES.ground));
  }

  const THEMES = {
    meadow: {
      name: 'meadow',
      build: buildMeadow,
      addables: [['bird', ZONES.sky], ['flower', ZONES.flowers], ['mushroom', ZONES.ground]],
    },
    lake: {
      name: 'lake',
      build: buildLake,
      addables: [['bird', ZONES.sky], ['duck', ZONES.ducks], ['lilypad', ZONES.pads], ['fish', ZONES.fish]],
    },
    dusk: {
      name: 'dusk',
      build: buildDusk,
      addables: [['star', ZONES.stars], ['flower', ZONES.flowers], ['mushroom', ZONES.ground]],
    },
  };
  const THEME_NAMES = Object.keys(THEMES);

  // ---------------------------------------------------------------------------
  // Differences
  // ---------------------------------------------------------------------------
  const KIND_BAG = ['color', 'color', 'color', 'remove', 'remove', 'add', 'add', 'resize', 'resize'];

  /** Circle that contains all given boxes, with a little padding for easy clicking. */
  function regionFor(boxes) {
    const u = unionBoxes(boxes);
    const r = Math.max(16, Math.hypot(u[2] - u[0], u[3] - u[1]) / 2 + 6);
    return { x: round1((u[0] + u[2]) / 2), y: round1((u[1] + u[3]) / 2), r: Math.ceil(r * 10) / 10 };
  }

  function makeDifferences(rng, base, theme) {
    const modified = base.map((it) => JSON.parse(JSON.stringify(it)));
    const differences = [];
    const used = new Set();
    const candidates = rng.shuffle(base.filter((it) => it.mods.length > 0));
    const blockers = base.filter((it) => !it.bg).map(itemBounds);
    const regionFree = (reg) => differences.every((d) => Math.hypot(d.x - reg.x, d.y - reg.y) >= d.r + reg.r + 4);

    for (let guard = 0; differences.length < DIFFERENCE_COUNT && guard < 500; guard++) {
      const kind = rng.pick(KIND_BAG);

      if (kind === 'add') {
        const [addKind, zone] = rng.pick(theme.addables);
        const x = round1(rng.range(zone.x0, zone.x1));
        const y = round1(rng.range(zone.y0, zone.y1));
        const props = FACTORY[addKind](rng, x, y);
        const id = 'added-' + (differences.filter((d) => d.kind === 'add').length + 1);
        const item = Object.assign({ id, kind: addKind }, props, { mods: [] });
        const box = itemBounds(item);
        if (!insideCanvas(box) || blockers.some((bx) => boxesOverlap(bx, box, 6))) continue;
        const region = regionFor([box]);
        if (!regionFree(region)) continue;
        modified.push(item);
        differences.push(Object.assign({ kind: 'add', id }, region));
        continue;
      }

      for (const target of candidates) {
        if (used.has(target.id) || !target.mods.includes(kind)) continue;
        const before = itemBounds(target);
        let changed = null;
        if (kind === 'color') {
          const key = RECOLOR_KEY[target.kind];
          const options = RECOLOR_PALETTE.filter((c) => colorDistance(c, target[key]) > 140);
          changed = Object.assign({}, target, { [key]: rng.pick(options) });
        } else if (kind === 'resize') {
          const size = Math.max(before[2] - before[0], before[3] - before[1]);
          const factor = size < 30 ? 1.6 : size > 70 ? 0.7 : rng.pick([0.65, 1.4]);
          changed = Object.assign({}, target, { s: round2(target.s * factor) });
        }
        const region = regionFor(changed ? [before, itemBounds(changed)] : [before]);
        if (!regionFree(region)) continue;

        const index = modified.findIndex((m) => m.id === target.id);
        if (changed) modified[index] = JSON.parse(JSON.stringify(changed));
        else modified.splice(index, 1);
        used.add(target.id);
        differences.push(Object.assign({ kind, id: target.id }, region));
        break;
      }
    }

    if (differences.length !== DIFFERENCE_COUNT) {
      throw new Error('Could not place ' + DIFFERENCE_COUNT + ' differences for this seed');
    }
    return { modified, differences };
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /** Build a full level from a seed. `themeName` is optional (derived from the seed otherwise). */
  function generateLevel(seed, themeName) {
    const rng = createRng(seed);
    const name = themeName || THEME_NAMES[rng.int(0, THEME_NAMES.length - 1)];
    const theme = THEMES[name];
    if (!theme) throw new Error('Unknown theme: ' + name);
    const b = createBuilder(rng);
    theme.build(b);
    const { modified, differences } = makeDifferences(rng, b.items, theme);
    return { seed, theme: name, width: WIDTH, height: HEIGHT, base: b.items, modified, differences };
  }

  const LEVELS = [
    { name: 'Sunny Meadow', theme: 'meadow', seed: 1201 },
    { name: 'Mountain Lake', theme: 'lake', seed: 2402 },
    { name: 'Evening Village', theme: 'dusk', seed: 3603 },
    { name: 'Apple Orchard', theme: 'meadow', seed: 4804 },
    { name: 'Sailing Day', theme: 'lake', seed: 6005 },
    { name: 'Starry Night', theme: 'dusk', seed: 7206 },
  ];

  function getLevel(index) {
    const def = LEVELS[index];
    if (!def) throw new Error('No level ' + index);
    return Object.assign({ index, name: def.name }, generateLevel(def.seed, def.theme));
  }

  /** Index of the difference whose hit circle contains (x, y), or -1. Closest wins. */
  function findDifferenceAt(differences, x, y) {
    let best = -1;
    let bestDist = Infinity;
    differences.forEach((d, i) => {
      const dist = Math.hypot(x - d.x, y - d.y);
      if (dist <= d.r && dist < bestDist) {
        best = i;
        bestDist = dist;
      }
    });
    return best;
  }

  return {
    WIDTH,
    HEIGHT,
    DIFFERENCE_COUNT,
    LEVELS,
    THEME_NAMES,
    createRng,
    generateLevel,
    getLevel,
    renderScene,
    itemBounds,
    findDifferenceAt,
  };
});
