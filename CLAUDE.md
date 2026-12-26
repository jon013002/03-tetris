# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Vanilla JS Tetris (HTML5 Canvas). No dependencies, no build, no tests, no linter. README.md is in Spanish; UI strings (e.g. "PAUSA", "Puntuación") are Spanish too.

## Running

Open `index.html` directly, or serve statically: `python3 -m http.server 8000`.

## Architecture

Three files: `index.html` (canvas `#board` 300×600, `#next-canvas`, HUD, `#overlay`, `#start-screen`), `style.css`, and `game.js` (all logic, loaded as a plain script, `'use strict'`).

`game.js` is a single global-state module:
- Shared mutable globals (`board`, `current`, `next`, `score`, `lines`, `level`, `paused`, `gameOver`, `dropInterval`, `animId`...) declared together and reset in `init()`.
- Board is a `ROWS×COLS` grid of ints; `0` empty, `1–8` index into both `PIECES` and `COLORS` (piece type = color index).
- Game loop: `loop(ts)` via `requestAnimationFrame`, accumulates `dropAccum` against `dropInterval` for gravity, then `draw()`. Pause/game over cancel `animId`; unpausing restarts `loop` manually.
- Piece lifecycle: `lockPiece()` → `isTSpin()` → `merge()` → `clearLines()` (returns cleared row indices) → `scoreLock()` → `spawn()`. `spawn()` calls `endGame()` if the new piece collides.
- Scoring/leveling lives in `scoreLock()` (base × level × B2B × combo, plus perfect clear bonus; T-spin detection relies on `lastMoveRotate`, so any successful move/fall must reset it; level = lines/10+1; `dropInterval = max(100, 1000 - (level-1)*90)`). Soft drop gives +1/cell, hard drop +2/cell.
- Rotation: `rotateCW` + horizontal kick offsets `[0,-1,1,-2,2]` in `tryRotate()` (not SRS).
- Effects (row flash, floating text) live in `effects`, advanced by `loop()` and painted by `draw()`. Sound is synthesized with Web Audio (`tone()`), muted state in `localStorage` (`tetris-sound`).
- Input: single `keydown` handler at bottom of `game.js` (uses `e.code`); restart button re-calls `init()`. It ignores events from the player-name field.
- No game runs on page load: `init()` is first called by the "Jugar" button on `#start-screen`, so `board`/`current`/`next` are undefined until then (guard with `!board`).
- Records (commented block above `endGame()`): `localStorage` `tetris-records` = `{ top: [{ name, score, lines, combo }], bestCombo, bestLines }`, validated on read; last name in `tetris-player`. `init()` commits any unsaved top score. Render names with `textContent` only.
