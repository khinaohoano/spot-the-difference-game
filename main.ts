// main.ts: packages the Spot the Difference game for its make.fun submission (Node 22, standard library only).
//
// The game itself is the static folder game/: game/index.html with game.js (clicks, timer, score, hints,
// level flow), scene.js (the seeded scene generator that draws both pictures on a <canvas> and places the
// 5 differences per level) and style.css. It uses no images, fonts, libraries or network requests, so the
// folder is handed in exactly as it is. This script:
//   1. copies game/ and screenshots/ into the output directory,
//   2. asks the vendored make.fun kit (vendor/makefun-game.ts) to build dossier.json, the summary of the
//      entry (source text plus screenshots) that the judge reads,
//   3. and, if the kit refuses the entry, explains why on stderr and exits with status 1.
//
// Inside the grader's container the output directory is /output. To try it locally:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// To just play the game: `node serve.ts` and open http://localhost:8080.

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier,
  DossierError,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// --- stage the entry -------------------------------------------------------------------------------
// game/ is the playable folder; screenshots/ holds the 3-4 PNG/JPEG shots of the two pictures side by
// side (the first by name becomes the cover). screenshots/ is created even when the repo has none, so
// the kit reports "no image" rather than "missing directory".
mkdirSync(outDir, { recursive: true });
cpSync(join(repoRoot, 'game'), join(outDir, 'game'), { recursive: true });
mkdirSync(join(outDir, 'screenshots'), { recursive: true });
if (existsSync(join(repoRoot, 'screenshots'))) {
  cpSync(join(repoRoot, 'screenshots'), join(outDir, 'screenshots'), { recursive: true });
}

// --- the competition's limits ----------------------------------------------------------------------
// These mirror the scorer's gate: 160 KiB of dossier text, at most 4 screenshots of 256 KiB each, and a
// game/ folder of at most 993 entries / 48 MiB with no path longer than 1000 bytes. Our game is four small
// text files, so only the screenshot rules are realistically in play.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, caps));
  console.log(`main.ts: wrote ${join(outDir, 'dossier.json')}`);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(explainRefusal(outDir, caps, err));
  process.exitCode = 1;
}

// --- diagnostics -----------------------------------------------------------------------------------
// buildDossier stops at the first problem it meets. Since the grader never shows us its logs, it pays to
// list every problem we can spot in one local run, so screenshots and game files can be fixed together.

/** Checks the staged entry against the same rules buildDossier applies and returns one line per problem. */
function findProblems(dir: string, caps: DossierCaps): string[] {
  const problems: string[] = [];
  const fmt = (v: number) => v.toLocaleString('en-US');

  // game/: walk every entry, counting files and directories and summing file sizes.
  const gameDir = join(dir, 'game');
  if (!isDir(gameDir)) {
    problems.push('game/ is missing; it must hold index.html, game.js, scene.js and style.css');
  } else {
    const maxPath = caps.game_path_max_bytes ?? GAME_PATH_MAX_BYTES;
    let entries = 0;
    let bytes = 0;
    const pending = [''];
    while (pending.length > 0) {
      const rel = pending.pop()!;
      for (const entry of readdirSync(join(gameDir, rel), { withFileTypes: true })) {
        const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
        entries++;
        if (Buffer.byteLength(path) > maxPath) problems.push(`game/${path}: path is longer than ${fmt(maxPath)} bytes`);
        const info = lstatSync(join(gameDir, path));
        if (info.isDirectory()) pending.push(path);
        else if (info.isFile()) bytes += info.size;
        else problems.push(`game/${path}: symbolic links and special files are not allowed`);
      }
    }
    if (caps.game_max_files !== undefined && entries > caps.game_max_files) {
      problems.push(`game/ has ${fmt(entries)} entries (limit ${fmt(caps.game_max_files)})`);
    }
    if (caps.game_max_bytes !== undefined && bytes > caps.game_max_bytes) {
      problems.push(`game/ totals ${fmt(bytes)} bytes (limit ${fmt(caps.game_max_bytes)})`);
    }
    const index = join(gameDir, 'index.html');
    if (!existsSync(index) || !lstatSync(index).isFile()) {
      problems.push('game/index.html is missing (it is the page the browser opens)');
    } else if (lstatSync(index).size > INDEX_HTML_MAX_BYTES) {
      problems.push(`game/index.html is ${fmt(lstatSync(index).size)} bytes (limit ${fmt(INDEX_HTML_MAX_BYTES)})`);
    }
  }

  // screenshots/: only visible plain files count; .gitkeep and other dotfiles are ignored.
  const shotsDir = join(dir, 'screenshots');
  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDir(shotsDir)) {
    problems.push('screenshots/ is missing');
  } else {
    const shots = readdirSync(shotsDir, { withFileTypes: true })
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (shots.length === 0) {
      problems.push('screenshots/ has no images yet: add 3-4 PNG or JPEG captures of a level (the first by name is the cover)');
    }
    if (shots.length > maxShots) problems.push(`screenshots/ has ${shots.length} files (limit ${maxShots}): ${shots.join(', ')}`);
    for (const name of shots) {
      const path = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) {
        problems.push(`screenshots/${name}: use only letters, digits, '.', '_' and '-' (1-128 chars, not starting with '.' or '-')`);
      }
      const size = lstatSync(path).size;
      if (size > maxShotBytes) problems.push(`screenshots/${name} is ${fmt(size)} bytes (limit ${fmt(maxShotBytes)})`);
      if (!looksLikePngOrJpeg(path)) problems.push(`screenshots/${name} is not a PNG or JPEG image`);
    }
  }
  return problems;
}

/** Builds the stderr message: our own list of problems, then the kit's message for the one it hit. */
function explainRefusal(dir: string, caps: DossierCaps, err: DossierError): string {
  let problems: string[] = [];
  try {
    problems = findProblems(dir, caps);
  } catch {
    // If our own scan trips over something, the kit's message below still says what went wrong.
  }
  const kitSays = `make.fun kit: ${err.message}${err.limit ? ` [limit: ${err.limit}]` : ''}`;
  if (problems.length === 0) return `main.ts: dossier.json was not written.\n  ${kitSays}`;
  return [
    `main.ts: dossier.json was not written; found ${problems.length} problem${problems.length === 1 ? '' : 's'}:`,
    ...problems.map((p) => `  - ${p}`),
    `  ${kitSays}`,
  ].join('\n');
}

function isDir(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** True when the file starts with the PNG signature or the JPEG SOI marker. */
function looksLikePngOrJpeg(path: string): boolean {
  const head = readFileSync(path).subarray(0, 8);
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const isPng = head.length === 8 && png.every((b, i) => head[i] === b);
  const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  return isPng || isJpeg;
}
