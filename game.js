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
  maxCombo = Math.max(maxCombo, combo);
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

// ---- Tabla de records local ----
const RECORDS_KEY = 'tetris-records';
const PLAYER_KEY = 'tetris-player';
const TOP_SIZE = 5;
const NAME_MAX = 12;
const DEFAULT_NAME = 'Anónimo';
const NAME_GRACE_MS = 500; // teclas de juego aún en curso al perder

const startScreen = document.getElementById('start-screen');
const playBtn = document.getElementById('play-btn');
const startRecordsEl = document.getElementById('start-records');
const gameOverRecordsEl = document.getElementById('gameover-records');
const recordForm = document.getElementById('record-form');
const nameInput = document.getElementById('record-name');

let maxCombo = 0;          // mejor combo de la partida en curso
let pendingRecord = null;  // puntuación del top aún sin guardar
let currentRecord = null;  // entrada ya guardada de la última partida (se resalta)
let records = { top: [], bestCombo: 0, bestLines: 0 };
let playerName = '';
let nameShownAt = 0;
let writeFailed = false;   // si no se puede escribir, manda lo que hay en memoria
try { playerName = (localStorage.getItem(PLAYER_KEY) || '').slice(0, NAME_MAX); } catch (e) { /* ignorar */ }

const toCount = v => (Number.isSafeInteger(v) && v > 0 ? v : 0);

// Relee y valida lo guardado. Sin acceso a localStorage se conserva lo que haya en memoria
function loadRecords() {
  if (writeFailed) return;
  let raw;
  try { raw = localStorage.getItem(RECORDS_KEY); } catch (e) { return; }
  let data = null;
  try { data = JSON.parse(raw); } catch (e) { /* JSON corrupto: vacío */ }
  const top = (Array.isArray(data?.top) ? data.top : [])
    .filter(e => e && typeof e.name === 'string' && toCount(e.score))
    .map(e => ({ name: e.name.slice(0, NAME_MAX), score: e.score, lines: toCount(e.lines), combo: toCount(e.combo) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_SIZE);
  records = { top, bestCombo: toCount(data?.bestCombo), bestLines: toCount(data?.bestLines) };
}

function saveRecords() {
  try { localStorage.setItem(RECORDS_KEY, JSON.stringify(records)); } catch (e) { writeFailed = true; }
}

function clearRecords() {
  records = { top: [], bestCombo: 0, bestLines: 0 };
  currentRecord = null;
  try { localStorage.removeItem(RECORDS_KEY); } catch (e) { /* ignorar */ }
}

// Pinta tabla, mejores marcas y botón de borrado. Los nombres van siempre con textContent
function renderRecords(container) {
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const row = (tag, cells) => {
    const tr = el('tr');
    tr.append(...cells.map(c => el(tag, c)));
    return tr;
  };

  container.replaceChildren();

  if (records.top.length) {
    const table = el('table');
    table.append(el('caption', 'RECORDS'), row('th', ['#', 'Nombre', 'Puntos', 'Líneas', 'Combo']));
    records.top.forEach((entry, i) => {
      const tr = row('td', [i + 1, entry.name, entry.score.toLocaleString(), entry.lines, `x${entry.combo}`]);
      tr.classList.toggle('current', entry === currentRecord);
      table.append(tr);
    });
    container.append(table);
  } else {
    container.append(el('p', 'Sin records todavía'));
  }
  container.append(el('p', `Mejor combo: x${records.bestCombo} · Máx. líneas: ${records.bestLines}`));

  // Borrado en dos pasos: el primer clic arma el botón, el segundo borra
  const button = el('button', 'Borrar records');
  button.type = 'button';
  button.addEventListener('click', e => {
    if (!button.classList.contains('armed')) {
      button.classList.add('armed');
      button.textContent = '¿Seguro? Pulsa otra vez';
      button.focus();
    } else if (e.detail < 2) { // un doble clic no cuenta como confirmación
      clearRecords();
      renderRecords(container);
    }
  });
  // Mantener Enter pulsado no debe confirmar el borrado
  button.addEventListener('keydown', e => { if (e.repeat) e.preventDefault(); });
  button.addEventListener('blur', () => {
    button.classList.remove('armed');
    button.textContent = 'Borrar records';
  });
  container.append(button);
}

// Al terminar la partida: guarda las mejores marcas y pide nombre si entra en el top
function showGameOverRecords() {
  loadRecords();
  records.bestCombo = Math.max(records.bestCombo, maxCombo);
  records.bestLines = Math.max(records.bestLines, lines);
  saveRecords();

  const qualifies = score > 0 &&
    (records.top.length < TOP_SIZE || score > records.top[TOP_SIZE - 1].score);
  pendingRecord = qualifies ? { score, lines, combo: maxCombo } : null;
  currentRecord = null;
  renderRecords(gameOverRecordsEl);
  gameOverRecordsEl.classList.remove('hidden');
  recordForm.classList.toggle('hidden', !qualifies);
  if (qualifies) {
    nameInput.value = playerName;
    nameShownAt = performance.now();
    nameInput.focus();
    nameInput.select();
  }
}

// Guarda la puntuación pendiente, una sola vez por partida
function commitRecord() {
  if (!pendingRecord) return;
  const typed = nameInput.value.trim().slice(0, NAME_MAX);
  if (typed) {
    playerName = typed;
    try { localStorage.setItem(PLAYER_KEY, typed); } catch (e) { /* ignorar */ }
  }
  const entry = { name: typed || DEFAULT_NAME, ...pendingRecord };
  pendingRecord = null;

  loadRecords();
  const at = records.top.findIndex(e => e.score < entry.score); // en empate manda la antigua
  records.top.splice(at < 0 ? records.top.length : at, 0, entry);
  records.top.length = Math.min(records.top.length, TOP_SIZE);
  // Se repite aquí por si se borraron los records antes de guardar
  records.bestCombo = Math.max(records.bestCombo, entry.combo);
  records.bestLines = Math.max(records.bestLines, entry.lines);
  currentRecord = entry;
  saveRecords();

  nameInput.blur();
  recordForm.classList.add('hidden');
  renderRecords(gameOverRecordsEl);
}

recordForm.addEventListener('submit', e => {
  e.preventDefault();
  commitRecord();
});

// Las teclas de juego que sigan llegando al perder no deben pisar el nombre propuesto
nameInput.addEventListener('keydown', e => {
  const tooSoon = e.code !== 'Tab' && performance.now() - nameShownAt < NAME_GRACE_MS;
  const leadingSpace = e.code === 'Space' && nameInput.selectionStart === 0;
  if (tooSoon || leadingSpace) e.preventDefault();
});

// Recargar o cerrar con el nombre sin guardar no pierde la puntuación
window.addEventListener('pagehide', commitRecord);

playBtn.addEventListener('click', () => {
  playBtn.blur(); // que Espacio no vuelva a pulsar el botón oculto
  unlockAudio();
  startScreen.classList.add('hidden');
  init();
});
// ---- Fin tabla de records ----

function endGame() {
  gameOver = true;
  cancelAnimationFrame(animId);
  draw();
  overlayTitle.textContent = 'GAME OVER';
  overlayScore.textContent = `Puntuación: ${score.toLocaleString()}`;
  overlay.classList.remove('hidden');
  showGameOverRecords();
}

function togglePause() {
  if (!board || gameOver) return; // sin partida iniciada no hay pausa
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
  commitRecord(); // reiniciar sin guardar también registra la puntuación
  recordForm.classList.add('hidden');
  gameOverRecordsEl.classList.add('hidden');
  restartBtn.blur();
  maxCombo = 0;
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
  if (e.target === nameInput) return; // escribir el nombre no controla el juego
  if (e.code === 'Space' && (e.target === themeToggle || e.target === soundToggle)) return; // el botón maneja Espacio
  unlockAudio();
  if (e.code === 'KeyM') { if (!e.repeat) setMuted(!muted); return; }
  if (e.code === 'KeyP') { togglePause(); return; }
  if (!board || paused || gameOver) return;
  switch (e.code) {
    case 'ArrowLeft':
      if (!collide(current.shape, current.x - 1, current.y)) { current.x--; lastMoveRotate = false; }
      break;
    case 'ArrowRight':
      if (!collide(current.shape, current.x + 1, current.y)) { current.x++; lastMoveRotate = false; }
      break;
    case 'ArrowDown':
      e.preventDefault(); // si acaba la partida, que no mueva el cursor del nombre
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

// La partida no arranca hasta pulsar Jugar
loadRecords();
renderRecords(startRecordsEl);
