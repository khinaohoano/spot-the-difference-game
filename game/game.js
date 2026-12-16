/*
 * game.js - game logic and UI for Spot the Difference.
 * Depends on scene.js (window.SceneGen), which must be loaded first.
 */
(function () {
  'use strict';

  const SG = window.SceneGen;
  const W = SG.WIDTH;
  const H = SG.HEIGHT;
  const PIXEL_RATIO = 2; // internal canvas resolution multiplier, keeps drawings crisp

  const FIND_POINTS = 100;
  const MISS_POINTS = 20;
  const MISS_SECONDS = 5;
  const HINT_POINTS = 50;
  const HINT_MS = 1600;
  const MISS_LOCK_MS = 350;
  const MAX_TIME_BONUS = 300;
  const BONUS_LOSS_PER_SECOND = 3;

  const $ = (id) => document.getElementById(id);
  const els = {
    level: $('level'),
    found: $('found'),
    timer: $('timer'),
    score: $('score'),
    levelName: $('level-name'),
    message: $('message'),
    hintBtn: $('hint-btn'),
    nextBtn: $('next-btn'),
    boards: [$('board-left'), $('board-right')],
    canvases: [$('canvas-left'), $('canvas-right')],
  };

  const state = {
    levelIndex: 0,
    level: null,
    found: new Set(),
    score: 0,
    startedAt: 0,
    penaltySeconds: 0,
    finalSeconds: null,
    complete: false,
    lockedUntil: 0,
    hint: null,      // { index, timer }
    misses: [],      // [{ x, y, timer }] - brief red crosses
    tickId: null,
  };

  // --------------------------------------------------------------------------
  // Timing and display
  // --------------------------------------------------------------------------
  function elapsedSeconds() {
    if (state.finalSeconds !== null) return state.finalSeconds;
    return (performance.now() - state.startedAt) / 1000 + state.penaltySeconds;
  }

  function formatTime(seconds) {
    const total = Math.floor(seconds);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function bump(el) {
    el.classList.remove('bump');
    void el.offsetWidth; // restart the animation
    el.classList.add('bump');
  }

  function updateHud() {
    els.level.textContent = (state.levelIndex + 1) + ' / ' + SG.LEVELS.length;
    els.found.textContent = state.found.size + ' / ' + state.level.differences.length;
    els.timer.textContent = formatTime(elapsedSeconds());
    els.score.textContent = String(state.score);
  }

  // --------------------------------------------------------------------------
  // Drawing
  // --------------------------------------------------------------------------
  function strokeCircle(ctx, x, y, r, color, width, dash) {
    ctx.beginPath();
    ctx.setLineDash(dash || []);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function drawOverlay(ctx) {
    const diffs = state.level.differences;
    for (const i of state.found) {
      const d = diffs[i];
      strokeCircle(ctx, d.x, d.y, d.r, 'rgba(255,255,255,0.9)', 5);
      strokeCircle(ctx, d.x, d.y, d.r, '#e11d48', 2.5);
    }
    if (state.hint) {
      const d = diffs[state.hint.index];
      strokeCircle(ctx, d.x, d.y, d.r + 18, 'rgba(0,0,0,0.5)', 5, [8, 6]);
      strokeCircle(ctx, d.x, d.y, d.r + 18, '#facc15', 3, [8, 6]);
    }
    for (const m of state.misses) {
      ctx.beginPath();
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#ef4444';
      ctx.moveTo(m.x - 8, m.y - 8);
      ctx.lineTo(m.x + 8, m.y + 8);
      ctx.moveTo(m.x + 8, m.y - 8);
      ctx.lineTo(m.x - 8, m.y + 8);
      ctx.stroke();
    }
  }

  function draw() {
    const scenes = [state.level.base, state.level.modified];
    els.canvases.forEach((canvas, i) => {
      const ctx = canvas.getContext('2d');
      ctx.setTransform(PIXEL_RATIO, 0, 0, PIXEL_RATIO, 0, 0);
      ctx.clearRect(0, 0, W, H);
      SG.renderScene(ctx, scenes[i]);
      drawOverlay(ctx);
    });
  }

  function floatText(board, clientX, clientY, text, kind) {
    const rect = board.getBoundingClientRect();
    const span = document.createElement('span');
    span.className = 'float-text ' + kind;
    span.textContent = text;
    span.style.left = (clientX - rect.left) + 'px';
    span.style.top = (clientY - rect.top) + 'px';
    span.addEventListener('animationend', () => span.remove());
    board.appendChild(span);
  }

  function setMessage(text, win) {
    els.message.textContent = text;
    els.message.classList.toggle('win', Boolean(win));
  }

  // --------------------------------------------------------------------------
  // Game flow
  // --------------------------------------------------------------------------
  function clearTransient() {
    if (state.hint) clearTimeout(state.hint.timer);
    state.misses.forEach((m) => clearTimeout(m.timer));
    state.hint = null;
    state.misses = [];
  }

  function loadLevel(index) {
    clearTransient();
    state.levelIndex = index;
    state.level = SG.getLevel(index);
    state.found = new Set();
    state.startedAt = performance.now();
    state.penaltySeconds = 0;
    state.finalSeconds = null;
    state.complete = false;
    state.lockedUntil = 0;

    els.levelName.textContent = 'Level ' + (index + 1) + ': ' + state.level.name;
    els.nextBtn.hidden = true;
    els.hintBtn.disabled = false;
    els.boards.forEach((b) => b.classList.remove('complete'));
    setMessage('Find the 5 differences. Click on them in either picture.');

    clearInterval(state.tickId);
    state.tickId = setInterval(updateHud, 250);
    updateHud();
    draw();
  }

  function completeLevel() {
    state.complete = true;
    state.finalSeconds = elapsedSeconds();
    clearInterval(state.tickId);
    clearTransient();

    const seconds = Math.floor(state.finalSeconds);
    const bonus = Math.max(0, MAX_TIME_BONUS - seconds * BONUS_LOSS_PER_SECOND);
    state.score += bonus;

    const last = state.levelIndex === SG.LEVELS.length - 1;
    els.hintBtn.disabled = true;
    els.nextBtn.hidden = false;
    els.nextBtn.textContent = last ? 'Play again ↻' : 'Next level →';
    els.boards.forEach((b) => b.classList.add('complete'));
    const summary = 'Level complete in ' + formatTime(seconds) + '! Time bonus +' + bonus + '.';
    setMessage(last ? summary + ' All levels done — final score ' + state.score + '!' : summary, true);
    updateHud();
    bump(els.score);
    draw();
    els.nextBtn.focus();
  }

  function onFound(index, board, event) {
    state.found.add(index);
    state.score += FIND_POINTS;
    if (state.hint && state.hint.index === index) {
      clearTimeout(state.hint.timer);
      state.hint = null;
    }
    floatText(board, event.clientX, event.clientY, '+' + FIND_POINTS, 'good');
    bump(els.found);
    bump(els.score);
    updateHud();
    draw();
    if (state.found.size === state.level.differences.length) completeLevel();
  }

  function onMiss(x, y, board, event) {
    state.penaltySeconds += MISS_SECONDS;
    state.score = Math.max(0, state.score - MISS_POINTS);
    state.lockedUntil = performance.now() + MISS_LOCK_MS;

    board.classList.remove('miss');
    void board.offsetWidth; // restart the flash animation
    board.classList.add('miss');
    floatText(board, event.clientX, event.clientY, '−' + MISS_SECONDS + 's', 'bad');

    const mark = { x, y, timer: 0 };
    mark.timer = setTimeout(() => {
      state.misses = state.misses.filter((m) => m !== mark);
      draw();
    }, 500);
    state.misses.push(mark);

    bump(els.timer);
    updateHud();
    draw();
  }

  function onCanvasClick(event) {
    if (state.complete || performance.now() < state.lockedUntil) return;
    const canvas = event.currentTarget;
    const board = canvas.parentElement;
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * W;
    const y = ((event.clientY - rect.top) / rect.height) * H;

    const index = SG.findDifferenceAt(state.level.differences, x, y);
    if (index === -1) onMiss(x, y, board, event);
    else if (!state.found.has(index)) onFound(index, board, event);
    // Clicking an already-found difference does nothing.
  }

  function onHint() {
    if (state.complete) return;
    const diffs = state.level.differences;
    const remaining = diffs.map((_, i) => i).filter((i) => !state.found.has(i));
    if (remaining.length === 0) return;
    if (state.hint) clearTimeout(state.hint.timer);
    // Cycle through the remaining differences so repeated hints are useful.
    const previous = state.hint ? state.hint.index : -1;
    const index = remaining.find((i) => i > previous) ?? remaining[0];
    state.score = Math.max(0, state.score - HINT_POINTS);
    state.hint = {
      index,
      timer: setTimeout(() => {
        state.hint = null;
        draw();
      }, HINT_MS),
    };
    bump(els.score);
    updateHud();
    draw();
  }

  function onNext() {
    if (state.levelIndex === SG.LEVELS.length - 1) {
      state.score = 0;
      loadLevel(0);
    } else {
      loadLevel(state.levelIndex + 1);
    }
  }

  // --------------------------------------------------------------------------
  // Start
  // --------------------------------------------------------------------------
  els.canvases.forEach((canvas) => {
    canvas.width = W * PIXEL_RATIO;
    canvas.height = H * PIXEL_RATIO;
    canvas.addEventListener('click', onCanvasClick);
  });
  els.boards.forEach((board) => board.addEventListener('animationend', (e) => {
    if (e.target === board) board.classList.remove('miss');
  }));
  els.hintBtn.addEventListener('click', onHint);
  els.nextBtn.addEventListener('click', onNext);

  loadLevel(0);
})();
