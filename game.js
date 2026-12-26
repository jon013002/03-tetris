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
  readThemeColors();
}

// Los colores del canvas salen de las variables CSS; repinta también en pausa y game over
function readThemeColors() {
  const styles = getComputedStyle(document.documentElement);
  gridColor = styles.getPropertyValue('--grid').trim() || gridColor;
  accentColor = styles.getPropertyValue('--accent').trim() || accentColor;
  boardBg = styles.getPropertyValue('--board-bg').trim() || boardBg;
  if (board && current) draw();
  if (next) drawNext();
}

let board, current, next, score, lines, level, paused, gameOver, lastTime, dropAccum, dropInterval, animId;
let combo, b2b, lastMoveRotate, effects;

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
    level = Math.floor(lines / 10) + 1;
    dropInterval = Math.max(100, 1000 - (level - 1) * 90);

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

// ---- Skins ----
const SKIN_KEY = 'tetris-skin';
const NEON_PAD = 8; // margen del sprite para que quepa el glow
const neonCache = new Map();

// Sin roundRect (navegadores antiguos) quedan esquinas rectas, pero el juego sigue
function fillRound(context, x, y, w, h, radius) {
  context.beginPath();
  if (context.roundRect) context.roundRect(x, y, w, h, radius);
  else context.rect(x, y, w, h);
  context.fill();
}

// Cada draw recibe la esquina (px, py) de la celda; drawBlock() gestiona globalAlpha
const SKINS = {
  retro: {
    label: 'Retro',
    colors: COLORS,
    draw(context, px, py, color, size) {
      context.fillStyle = color;
      context.fillRect(px + 1, py + 1, size - 2, size - 2);
      // highlight
      context.fillStyle = 'rgba(255,255,255,0.12)';
      context.fillRect(px + 1, py + 1, size - 2, 4);
    },
  },
  neon: {
    label: 'Neon',
    ghostAlpha: 0.4, // con el 0.2 general la pieza fantasma casi no se ve
    colors: [null, '#00f0ff', '#fff01f', '#d44cff', '#39ff14', '#ff2e4d', '#3d7bff', '#ff9a00', '#e8f4ff'],
    draw(context, px, py, color, size) {
      context.drawImage(neonSprite(color, size), px - NEON_PAD, py - NEON_PAD);
    },
  },
  pastel: {
    label: 'Pastel',
    ghostAlpha: 0.4,
    colors: [null, '#a8e6e8', '#fdeaa7', '#d9c2f0', '#bfe8c3', '#f7b9bd', '#bcd4f6', '#fcd5ae', '#cfd2dc'],
    draw(context, px, py, color, size) {
      context.fillStyle = color;
      fillRound(context, px + 1, py + 1, size - 2, size - 2, size * 0.28);
      context.fillStyle = 'rgba(255,255,255,0.4)';
      fillRound(context, px + 5, py + 4, size - 10, size * 0.22, size * 0.11);
    },
  },
  pixel: {
    label: 'Pixel art',
    colors: [null, '#29adff', '#ffcc27', '#a75bd6', '#00c853', '#ff3b4f', '#5c6bf2', '#ff8a1f', '#8d99a6'],
    draw(context, px, py, color, size) {
      const u = size / 10; // un "pixel" del arte
      const rect = (x, y, w, h) => context.fillRect(px + x * u, py + y * u, w * u, h * u);
      context.fillStyle = color;
      rect(0, 0, 10, 10);
      context.fillStyle = 'rgba(255,255,255,0.45)';
      rect(0, 0, 9, 1);
      rect(0, 1, 1, 8);
      rect(2, 2, 2, 1);
      rect(2, 3, 1, 1);
      context.fillStyle = 'rgba(0,0,0,0.35)';
      rect(1, 9, 9, 1);
      rect(9, 1, 1, 8);
      // tramado
      context.fillStyle = 'rgba(0,0,0,0.18)';
      for (let y = 3; y <= 7; y++)
        for (let x = 3; x <= 7; x++)
          if ((x + y) % 2 === 0 && x + y >= 8) rect(x, y, 1, 1);
    },
  },
};

// shadowBlur es caro: cada bloque neon se pinta una vez en un canvas aparte y se reutiliza
function neonSprite(color, size) {
  const key = `${color}-${size}`;
  let sprite = neonCache.get(key);
  if (!sprite) {
    sprite = document.createElement('canvas');
    sprite.width = sprite.height = size + NEON_PAD * 2;
    const g = sprite.getContext('2d');
    const at = NEON_PAD + 3;
    g.shadowColor = color;
    g.shadowBlur = NEON_PAD;
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.strokeRect(at, at, size - 6, size - 6);
    g.shadowBlur = 0;
    g.fillStyle = color;
    g.globalAlpha = 0.35;
    g.fillRect(at, at, size - 6, size - 6);
    neonCache.set(key, sprite);
  }
  return sprite;
}

let activeSkin = 'retro';
try {
  const saved = localStorage.getItem(SKIN_KEY);
  if (Object.hasOwn(SKINS, saved)) activeSkin = saved;
} catch (e) { /* ignorar */ }

const skinSelector = document.getElementById('skin-selector');
const skinButtons = Object.entries(SKINS).map(([id, skin]) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = skin.label;
  button.addEventListener('click', e => {
    applySkin(id);
    if (e.detail) button.blur(); // clic de ratón: Espacio vuelve a ser hard drop
  });
  skinSelector.append(button);
  return [id, button];
});

// Con el foco en el selector, estas teclas no deben llegar al juego
skinSelector.addEventListener('keydown', e => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'Enter'].includes(e.code)) {
    e.stopPropagation();
    if (e.code.startsWith('Arrow')) e.preventDefault();
  }
});

function applySkin(skin) {
  activeSkin = skin;
  document.documentElement.dataset.skin = skin;
  try { localStorage.setItem(SKIN_KEY, skin); } catch (e) { /* ignorar */ }
  for (const [id, button] of skinButtons) button.setAttribute('aria-pressed', String(id === skin));
  // Neon fuerza fondo negro (por CSS): se bloquea el tema sin tocar la preferencia guardada
  const neon = skin === 'neon';
  themeToggle.disabled = neon;
  themeToggle.title = neon ? 'No disponible con la skin Neon' : '';
  themeToggle.setAttribute('aria-checked', String(!neon && document.documentElement.dataset.theme === 'light'));
  readThemeColors();
}

function drawBlock(context, x, y, colorIndex, size, alpha) {
  if (!colorIndex) return;
  const skin = SKINS[activeSkin];
  context.globalAlpha = alpha === undefined ? 1 : Math.max(alpha, skin.ghostAlpha ?? 0);
  skin.draw(context, x * size, y * size, skin.colors[colorIndex], size);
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

function togglePause() {
  if (gameOver) return;
  paused = !paused;
  if (!paused) {
    overlay.classList.add('hidden');
    lastTime = performance.now();
    loop(lastTime);
  } else {
    cancelAnimationFrame(animId);
    overlayTitle.textContent = 'PAUSA';
    overlayScore.textContent = '';
    overlay.classList.remove('hidden');
  }
}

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
  level = 1;
  paused = false;
  gameOver = false;
  dropInterval = 1000;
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
  cancelAnimationFrame(animId);
  animId = requestAnimationFrame(loop);
}

document.addEventListener('keydown', e => {
  if (e.code === 'Space' && (e.target === themeToggle || e.target === soundToggle)) return; // el botón maneja Espacio
  unlockAudio();
  if (e.code === 'KeyM') { if (!e.repeat) setMuted(!muted); return; }
  if (e.code === 'KeyP') { togglePause(); return; }
  if (paused || gameOver) return;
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
applySkin(activeSkin);

init();
