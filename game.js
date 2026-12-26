'use strict';

const COLS = 10;
const ROWS = 20;
const BLOCK = 30;

const COLORS = [
  null,
  '#4dd0e1', // I - cyan
  '#ffd54f', // O - yellow
  '#ba68c8', // T - purple
  '#81c784', // S - green
  '#e57373', // Z - red
  '#90caf9', // J - pale blue
  '#ffb74d', // L - orange
  '#9e9e9e', // Tuerca - gris acero
];

const PIECES = [
  null,
  [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]], // I
  [[2,2],[2,2]],                               // O
  [[0,3,0],[3,3,3],[0,0,0]],                  // T
  [[0,4,4],[4,4,0],[0,0,0]],                  // S
  [[5,5,0],[0,5,5],[0,0,0]],                  // Z
  [[6,0,0],[6,6,6],[0,0,0]],                  // J
  [[0,0,7],[7,7,7],[0,0,0]],                  // L
  [[8,8,8],[8,0,8],[8,8,8]],                  // Tuerca
];

const LINE_SCORES = [0, 100, 300, 500, 800];
const TSPIN_SCORES = [400, 800, 1200, 1600]; // por líneas limpiadas (0–3)
const PERFECT_SCORES = [0, 800, 1200, 1800, 2000];
const B2B_MULT = 1.5;
const T_TYPE = 3;
const TSPIN_NAMES = ['T-SPIN', 'T-SPIN SIMPLE', 'T-SPIN DOBLE', 'T-SPIN TRIPLE'];
const FLASH_MS = 300;
const TEXT_MS = 1200;

const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const nextCanvas = document.getElementById('next-canvas');
const nextCtx = nextCanvas.getContext('2d');
const scoreEl = document.getElementById('score');
const linesEl = document.getElementById('lines');
const levelEl = document.getElementById('level');
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlayScore = document.getElementById('overlay-score');
const restartBtn = document.getElementById('restart-btn');
const themeToggle = document.getElementById('theme-toggle');
const soundToggle = document.getElementById('sound-toggle');
const comboEl = document.getElementById('combo');
const b2bEl = document.getElementById('b2b');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const THEME_KEY = 'tetris-theme';
let gridColor = '#22222e';
let accentColor = '#7aa2f7';
let boardBg = '#1a1a25';

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* ignorar */ }
  themeToggle.setAttribute('aria-checked', String(theme === 'light'));
  const styles = getComputedStyle(document.documentElement);
  gridColor = styles.getPropertyValue('--grid').trim() || gridColor;
  accentColor = styles.getPropertyValue('--accent').trim() || accentColor;
  boardBg = styles.getPropertyValue('--board-bg').trim() || boardBg;
  if (board && current && next) { draw(); drawNext(); }
}

let board, current, next, score, lines, level, paused, gameOver, lastTime, dropAccum, dropInterval, animId;
let combo, b2b, lastMoveRotate, effects;
let startLevel; // nivel con el que empezó la partida en curso

// ---- Sonido (Web Audio, sin archivos) ----
const SOUND_KEY = 'tetris-sound';
let audioCtx = null;
let muted = false;
try { muted = localStorage.getItem(SOUND_KEY) === 'off'; } catch (e) { /* ignorar */ }

// El navegador solo permite crear/reanudar audio tras un gesto del usuario
function unlockAudio() {
  if (muted) return;
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  } catch (e) {
    audioCtx = null; // sin audio, el juego sigue
  }
}

function tone(freq, delay, duration, type = 'square', volume = 0.05) {
  const start = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(start);
  osc.stop(start + duration);
}

function playClearSound({ cleared, tspin, isB2B, perfect }) {
  if (muted || !audioCtx) return;
  // Sube dos semitonos por cada eslabón del combo (máx. una octava doble)
  const base = 330 * Math.pow(2, Math.min(Math.max(combo - 1, 0), 12) * 2 / 12);
  tone(base, 0, 0.1);
  tone(base * 1.5, 0.07, 0.12);
  if (cleared === 4) [1, 1.25, 1.5, 2].forEach((m, i) => tone(523 * m, 0.1 + i * 0.07, 0.16));
  if (tspin) { tone(440, 0.1, 0.25, 'sawtooth'); tone(660, 0.18, 0.25, 'sawtooth'); }
  if (isB2B) { tone(988, 0.34, 0.1, 'triangle', 0.12); tone(1319, 0.42, 0.2, 'triangle', 0.12); }
  if (perfect) [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, 0.45 + i * 0.08, 0.3, 'triangle', 0.12));
}

function setMuted(value) {
  muted = value;
  try { localStorage.setItem(SOUND_KEY, muted ? 'off' : 'on'); } catch (e) { /* ignorar */ }
  soundToggle.setAttribute('aria-checked', String(!muted));
  unlockAudio();
}

function dropIntervalFor(lvl) {
  return Math.max(100, 1000 - (lvl - 1) * 90);
}

function createBoard() {
  return Array.from({ length: ROWS }, () => new Array(COLS).fill(0));
}

function randomPiece() {
  const type = Math.floor(Math.random() * (PIECES.length - 1)) + 1;
  const shape = PIECES[type].map(row => [...row]);
  return { type, shape, x: Math.floor(COLS / 2) - Math.floor(shape[0].length / 2), y: 0 };
}

function collide(shape, ox, oy) {
  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape[r].length; c++) {
      if (!shape[r][c]) continue;
      const nx = ox + c;
      const ny = oy + r;
      if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
      if (ny >= 0 && board[ny][nx]) return true;
    }
  }
  return false;
}

function rotateCW(shape) {
  const rows = shape.length, cols = shape[0].length;
  const result = Array.from({ length: cols }, () => new Array(rows).fill(0));
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      result[c][rows - 1 - r] = shape[r][c];
  return result;
}

function tryRotate() {
  const rotated = rotateCW(current.shape);
  const kicks = [0, -1, 1, -2, 2];
  for (const kick of kicks) {
    if (!collide(rotated, current.x + kick, current.y)) {
      current.shape = rotated;
      current.x += kick;
      lastMoveRotate = true;
      return;
    }
  }
}

function merge() {
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      if (current.shape[r][c])
        board[current.y + r][current.x + c] = current.shape[r][c];
}

// Elimina las filas completas y devuelve sus índices originales
function clearLines() {
  const rows = [];
  for (let r = ROWS - 1; r >= 0; r--) {
    if (board[r].every(v => v !== 0)) {
      rows.push(r - rows.length);
      board.splice(r, 1);
      board.unshift(new Array(COLS).fill(0));
      r++;
    }
  }
  return rows;
}

// T-spin: pieza T, último movimiento una rotación y 3+ esquinas de su caja 3×3 ocupadas
function isTSpin() {
  if (current.type !== T_TYPE || !lastMoveRotate) return false;
  const corners = [[0, 0], [2, 0], [0, 2], [2, 2]];
  const filled = corners.filter(([dx, dy]) => {
    const x = current.x + dx, y = current.y + dy;
    return x < 0 || x >= COLS || y >= ROWS || (y >= 0 && board[y][x]);
  });
  return filled.length >= 3;
}

// Puntúa la pieza recién fijada: combo, T-spin, B2B y Perfect Clear
function scoreLock(rows, tspin) {
  const cleared = rows.length;
  const base = tspin ? TSPIN_SCORES[cleared] : LINE_SCORES[cleared];
  const difficult = cleared === 4 || (tspin && cleared > 0);
  const isB2B = difficult && b2b;
  const perfect = cleared > 0 && board.every(row => row.every(v => v === 0));

  combo = cleared ? combo + 1 : 0;
  if (cleared) b2b = difficult; // una pieza sin líneas no rompe la cadena B2B

  let points = base * level * (isB2B ? B2B_MULT : 1) * Math.max(combo, 1);
  if (perfect) points += PERFECT_SCORES[cleared] * level;

  if (points) {
    score += points;
    lines += cleared;
    level = startLevel + Math.floor(lines / 10);
    dropInterval = dropIntervalFor(level);

    const texts = [];
    if (perfect) texts.push('¡PERFECT CLEAR!');
    if (tspin) texts.push(TSPIN_NAMES[cleared]);
    else if (cleared === 4) texts.push('TETRIS');
    if (isB2B) texts.push(`B2B x${B2B_MULT}`);
    if (combo > 1) texts.push(`COMBO x${combo}`);
    texts.push(`+${points.toLocaleString()}`);
    effects.text = { texts, t: 0 };
    if (cleared) effects.flash = { rows, t: 0, alpha: Math.min(0.35 + combo * 0.1, 0.85) };
    playClearSound({ cleared, tspin, isB2B, perfect });
  }

  updateHUD();
  if (combo) {
    comboEl.classList.remove('pulse');
    void comboEl.offsetWidth; // reinicia la animación
    comboEl.classList.add('pulse');
  }
}

function ghostY() {
  let gy = current.y;
  while (!collide(current.shape, current.x, gy + 1)) gy++;
  return gy;
}

function hardDrop() {
  const gy = ghostY();
  score += (gy - current.y) * 2;
  if (gy > current.y) lastMoveRotate = false;
  current.y = gy;
  lockPiece();
}

function softDrop() {
  if (!collide(current.shape, current.x, current.y + 1)) {
    current.y++;
    lastMoveRotate = false;
    score += 1;
    updateHUD();
  } else {
    lockPiece();
  }
}

function lockPiece() {
  const tspin = isTSpin(); // antes de merge(): la pieza no debe estar en el tablero
  merge();
  scoreLock(clearLines(), tspin);
  spawn();
}

function spawn() {
  current = next;
  next = randomPiece();
  lastMoveRotate = false;
  dropAccum = 0; // la pieza nueva no hereda el tiempo de gravedad
  if (collide(current.shape, current.x, current.y)) {
    endGame();
  }
  drawNext();
}

function updateHUD() {
  scoreEl.textContent = score.toLocaleString();
  linesEl.textContent = lines;
  levelEl.textContent = level;
  comboEl.textContent = `x${combo}`;
  b2bEl.classList.toggle('hidden', !b2b);
}

function updateEffects(dt) {
  const { flash, text } = effects;
  if (flash && (flash.t += dt) >= FLASH_MS) effects.flash = null;
  if (text && (text.t += dt) >= TEXT_MS) effects.text = null;
}

function drawEffects() {
  const { flash, text } = effects;
  const still = reducedMotion.matches;

  if (flash && !still) {
    ctx.globalAlpha = flash.alpha * (1 - flash.t / FLASH_MS);
    ctx.fillStyle = accentColor;
    for (const r of flash.rows) ctx.fillRect(0, r * BLOCK, COLS * BLOCK, BLOCK);
  }

  if (text) {
    const rise = still ? 0 : (text.t / TEXT_MS) * BLOCK;
    ctx.globalAlpha = Math.min(1, (TEXT_MS - text.t) / 400);
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = boardBg;
    ctx.fillStyle = accentColor;
    text.texts.forEach((line, i) => {
      const y = ROWS * BLOCK * 0.3 + i * BLOCK - rise;
      ctx.strokeText(line, canvas.width / 2, y);
      ctx.fillText(line, canvas.width / 2, y);
    });
  }
  ctx.globalAlpha = 1;
}

function drawBlock(context, x, y, colorIndex, size, alpha) {
  if (!colorIndex) return;
  const color = COLORS[colorIndex];
  context.globalAlpha = alpha ?? 1;
  context.fillStyle = color;
  context.fillRect(x * size + 1, y * size + 1, size - 2, size - 2);
  // highlight
  context.fillStyle = 'rgba(255,255,255,0.12)';
  context.fillRect(x * size + 1, y * size + 1, size - 2, 4);
  context.globalAlpha = 1;
}

function drawGrid() {
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 0.5;
  for (let c = 1; c < COLS; c++) {
    ctx.beginPath();
    ctx.moveTo(c * BLOCK, 0);
    ctx.lineTo(c * BLOCK, ROWS * BLOCK);
    ctx.stroke();
  }
  for (let r = 1; r < ROWS; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * BLOCK);
    ctx.lineTo(COLS * BLOCK, r * BLOCK);
    ctx.stroke();
  }
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawGrid();

  // board
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++)
      drawBlock(ctx, c, r, board[r][c], BLOCK);

  if (gameOver) return; // la ficha que no cupo no se pinta

  // ghost
  const gy = ghostY();
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      if (current.shape[r][c])
        drawBlock(ctx, current.x + c, gy + r, current.shape[r][c], BLOCK, 0.2);

  // current piece
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      drawBlock(ctx, current.x + c, current.y + r, current.shape[r][c], BLOCK);

  drawEffects();
}

function drawNext() {
  const NB = 30;
  nextCtx.clearRect(0, 0, nextCanvas.width, nextCanvas.height);
  const shape = next.shape;
  const offX = Math.floor((4 - shape[0].length) / 2);
  const offY = Math.floor((4 - shape.length) / 2);
  for (let r = 0; r < shape.length; r++)
    for (let c = 0; c < shape[r].length; c++)
      drawBlock(nextCtx, offX + c, offY + r, shape[r][c], NB);
}

function endGame() {
  gameOver = true;
  cancelAnimationFrame(animId);
  draw();
  overlayTitle.textContent = 'GAME OVER';
  overlayScore.textContent = `Puntuación: ${score.toLocaleString()}`;
  overlay.classList.remove('hidden');
}

// ---- Menú de pausa ----
const START_LEVEL_KEY = 'tetris-start-level';
const MAX_START_LEVEL = 10;
const pauseMenu = document.getElementById('pause-menu');
const pauseMain = document.getElementById('pause-main');
const pauseControls = document.getElementById('pause-controls');
const resumeBtn = document.getElementById('resume-btn');
const controlsBtn = document.getElementById('controls-btn');
const backBtn = document.getElementById('back-btn');
const startLevelSelect = document.getElementById('start-level');
// Teclas pulsadas con el menú abierto: su auto-repeat se ignora hasta que se suelten
const keysFromPause = new Set();

function parseStartLevel(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= MAX_START_LEVEL ? n : 1;
}

let nextStartLevel = 1; // se aplica en el próximo init()
try { nextStartLevel = parseStartLevel(localStorage.getItem(START_LEVEL_KEY)); } catch (e) { /* ignorar */ }

function showControls(show) {
  pauseMain.classList.toggle('hidden', show);
  pauseControls.classList.toggle('hidden', !show);
  (show ? backBtn : controlsBtn).focus();
}

function openPauseMenu() {
  paused = true;
  cancelAnimationFrame(animId);
  pauseMenu.classList.remove('hidden');
  showControls(false);
  resumeBtn.focus();
}

function closePauseMenu() {
  // Sin foco en ningún botón, Espacio vuelve a ser hard drop
  if (pauseMenu.contains(document.activeElement)) document.activeElement.blur();
  pauseMenu.classList.add('hidden');
}

function togglePause() {
  if (gameOver) return;
  if (!paused) {
    openPauseMenu();
    return;
  }
  paused = false;
  closePauseMenu();
  document.activeElement?.blur(); // p. ej. un interruptor enfocado durante la pausa
  lastTime = performance.now();
  cancelAnimationFrame(animId);
  animId = requestAnimationFrame(loop);
}

for (let n = 1; n <= MAX_START_LEVEL; n++) startLevelSelect.add(new Option(n, n));
startLevelSelect.value = nextStartLevel;
startLevelSelect.addEventListener('change', () => {
  nextStartLevel = parseStartLevel(startLevelSelect.value);
  try { localStorage.setItem(START_LEVEL_KEY, nextStartLevel); } catch (e) { /* ignorar */ }
});
resumeBtn.addEventListener('click', togglePause);
document.getElementById('pause-restart-btn').addEventListener('click', () => init());
controlsBtn.addEventListener('click', () => showControls(true));
backBtn.addEventListener('click', () => showControls(false));
// ---- Fin del menú de pausa ----

function loop(ts) {
  const dt = ts - lastTime;
  lastTime = ts;
  dropAccum += dt;
  updateEffects(Math.max(0, dt));
  if (dropAccum >= dropInterval) {
    dropAccum = 0;
    if (!collide(current.shape, current.x, current.y + 1)) {
      current.y++;
      lastMoveRotate = false;
    } else {
      lockPiece();
      if (gameOver) return; // endGame() no puede cancelar el frame en curso
    }
  }
  draw();
  animId = requestAnimationFrame(loop);
}

function init() {
  board = createBoard();
  score = 0;
  lines = 0;
  startLevel = nextStartLevel;
  level = startLevel;
  paused = false;
  gameOver = false;
  dropInterval = dropIntervalFor(level);
  dropAccum = 0;
  combo = 0;
  b2b = false;
  lastMoveRotate = false;
  effects = { flash: null, text: null };
  lastTime = performance.now();
  next = randomPiece();
  spawn();
  updateHUD();
  overlay.classList.add('hidden');
  closePauseMenu();
  cancelAnimationFrame(animId);
  animId = requestAnimationFrame(loop);
}

document.addEventListener('keydown', e => {
  if (e.code === 'Space' && (e.target === themeToggle || e.target === soundToggle)) return; // el botón maneja Espacio
  if (e.ctrlKey || e.metaKey || e.altKey) return; // atajos del navegador
  unlockAudio();
  if (e.code === 'KeyM') { if (!e.repeat) setMuted(!muted); return; }
  if (e.code === 'KeyP' || e.code === 'Escape') {
    if (e.repeat) return;
    if (e.code === 'Escape' && paused && !pauseControls.classList.contains('hidden')) showControls(false);
    else togglePause();
    return;
  }
  if (!e.repeat) keysFromPause.delete(e.code);
  if (paused) {
    keysFromPause.add(e.code);
    // Sin preventDefault (botones y selector responden), salvo Enter mantenido: pulsaría en bucle
    if (e.repeat && e.key === 'Enter') e.preventDefault();
    return;
  }
  if (e.repeat && keysFromPause.has(e.code)) { e.preventDefault(); return; }
  if (gameOver) return;
  switch (e.code) {
    case 'ArrowLeft':
      if (!collide(current.shape, current.x - 1, current.y)) { current.x--; lastMoveRotate = false; }
      break;
    case 'ArrowRight':
      if (!collide(current.shape, current.x + 1, current.y)) { current.x++; lastMoveRotate = false; }
      break;
    case 'ArrowDown':
      softDrop();
      break;
    case 'ArrowUp':
    case 'KeyX':
      tryRotate();
      break;
    case 'Space':
      e.preventDefault();
      hardDrop();
      break;
  }
  updateHUD();
});

restartBtn.addEventListener('click', init);

themeToggle.addEventListener('click', e => {
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  if (e.detail) themeToggle.blur(); // clic de ratón: Espacio vuelve a ser hard drop
});

soundToggle.addEventListener('click', e => {
  setMuted(!muted);
  if (e.detail) soundToggle.blur();
});
soundToggle.setAttribute('aria-checked', String(!muted));

applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

init();
