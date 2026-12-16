# Spot the Difference

[![make.fun · best-spot-the-difference-game-20261216-0400](https://make.fun/badge/best-spot-the-difference-game-20261216-0400.svg)](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400)
[![rank](https://make.fun/badge/best-spot-the-difference-game-20261216-0400/khinaohoano/spot-the-difference-game/rank.svg)](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400/leaderboard)
[![reward](https://make.fun/badge/best-spot-the-difference-game-20261216-0400/khinaohoano/spot-the-difference-game/reward.svg)](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400)

Entered on [make.fun](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400).

A small, original spot-the-difference game that runs fully offline in a desktop
browser. Every scene (houses, trees, boats, ducks, stars and more) is drawn on a
`<canvas>` from code. There are no images, fonts, libraries or network requests.

## Play

Requires Node.js 22 or later. Nothing needs to be installed.

```sh
node serve.ts
```

Then open http://localhost:8080 to play. (`serve.ts` serves the `game/` folder;
you can also double-click `game/index.html`, since the game runs from a
`file://` URL too.)

- Each level shows two pictures side by side, stacked on narrow windows. They are
  identical except for **exactly 5 differences**: something recoloured, removed,
  added or resized.
- Click a difference in **either** picture. A found difference is circled in both.
- A wrong click flashes the picture red and costs **5 seconds** and **20 points**.
- The top bar shows the level, the found counter (e.g. `3 / 5`), the timer and the score.
- **Hint** briefly outlines a difference you have not found yet. It costs 50 points.
- When all 5 are found, you get a time bonus (up to 300 points, minus 3 per
  second) and the **Next level** button appears. After the last level it
  becomes **Play again**.

Scoring: +100 per difference found, −20 per wrong click, −50 per hint, plus the
time bonus. The score never drops below 0.

There are 6 levels across three themes: meadow, mountain lake and evening village.

## Run the tests

Requires Node.js 22 or later. Nothing needs to be installed.

```sh
node test.mjs
```

The tests load `game/scene.js` the same way the browser does. They render both
scenes of every level with a tiny software rasterizer in `test.mjs` and check:

- there are at least 3 levels, and every level has exactly 5 differences;
- the two scenes' item lists differ only in those 5 items;
- every pixel that differs lies inside one of the 5 difference regions, and each
  region really changes some pixels, so it can be seen;
- regions do not overlap, and clicking the centre of each region finds it;
- the same seed always produces the same scene, both data and pixels; different
  seeds produce different scenes, and `Math.random` is never used;
- the generator works for 60 extra seeds per theme (180 levels);
- the app files contain no external URLs or network calls.

## Files

| File                     | Purpose |
|--------------------------|---------|
| `game/index.html`        | Markup: HUD, the two canvases and the buttons |
| `game/style.css`         | Layout, side-by-side or stacked boards, and the miss/flash animations |
| `game/scene.js`          | Seeded scene generator, difference generator, renderer and hit test (`window.SceneGen`) |
| `game/game.js`           | Game logic: clicks, timer, score, hints and level flow |
| `test.mjs`               | Node test suite (`node test.mjs`) |
| `serve.ts`               | Local static server for `game/` (`node serve.ts`, port 8080) |
| `main.ts`                | Packages the entry: copies `game/` and `screenshots/` and writes `dossier.json` |
| `vendor/makefun-game.ts` | Vendored make.fun kit used by `main.ts` |
| `screenshots/`           | PNG/JPEG screenshots for the submission (first by name is the cover) |

To build the submission output locally:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## How the generator works

`SceneGen.generateLevel(seed, theme)` uses a seeded PRNG (mulberry32) to build
a scene as a list of plain JSON items such as `{ id, kind: 'tree', x, y, s, leaf, trunk }`.
Each item kind expands into simple filled shapes: rectangles, circles, ellipses
and polygons. The generator then picks 5 changes: a colour change, a removal,
an added object or a resize. Each change gets a circular hit region that
contains the item's bounding box before and after the change. Regions are kept
apart so that one click can never match two differences. The built-in levels are
fixed seeds listed in `SceneGen.LEVELS`, so every player sees the same puzzles.
