# 💣 Explosion Tetris

**A falling-block puzzle where some of the blocks are on a timer.**

Ordinary block puzzles ask one question: _where does this piece go?_ Explosion Tetris adds a
second, competing one: _what has to be cleared first?_ Some pieces spawn with a lit bomb. Clear
the line it sits in before the fuse runs out, or it detonates — blowing a hole in your stack,
dumping garbage rows on you, and making future bombs more likely.

[日本語版 README](README_JA.md)

---

## 💣 How it works

### Bombs

A piece with a red dot carries a bomb. **The fuse starts the moment the piece appears** and keeps
running while it falls, while it sits in hold, and after it locks into the stack. The countdown is
printed on the block itself.

Let it reach zero and it explodes: a 3×3 hole in your stack, garbage rows queued against you, and a
permanent bump to the bomb spawn rate for the rest of the run.

### Defusing

Clearing the line a bomb is in defuses it. Doing so with **1.5 seconds or less** on the clock is a
**defuse bonus** (+900). Two defuses in a run trigger **Bonus Time**.

Cut it as fine as **0.4 seconds** and you get a **Perfect Defuse** — the entire board is evacuated
for a large bonus. It is a genuine gamble: miss the window and the bomb goes off instead.

### Bonus Time

12 seconds of doubled score — but the pieces fall _faster_, not slower. More points, less thinking
time.

### Garbage

Explosions queue garbage rows that push up from the bottom. Every row in one wave shares the same
gap column, so a wave is always clearable if you can reach the gap in time.

### Recovering

Past explosions raise the bomb rate, but **every 10 lines you clear forgives one of them**. A bad
patch is a setback, not a death sentence.

### Rewind

Hold the rewind key to run the game backwards up to 5 seconds — even after a game over, which
revives the run. It costs **10% of your score** each time you use it.

---

## 🕹 Controls

### Keyboard

| Action          | Default                  |
| :-------------- | :----------------------- |
| Move left/right | `←` / `→`                |
| Rotate          | `↑`                      |
| Soft drop       | `↓` (hold for fast drop) |
| Hard drop       | `Space`                  |
| Hold piece      | `Shift`                  |
| **Rewind**      | **`Z` (hold)**           |
| Pause           | `P`                      |
| Settings        | `O`                      |

All bindings are configurable in the settings panel.

### Touch

- **Tap:** rotate
- **Swipe left/right:** move
- **Swipe down:** soft drop
- **Flick up:** hard drop
- **Two-finger tap / HOLD button:** hold
- **REWIND button:** rewind

---

## ⚙️ Settings

Sound and music volume, difficulty, lock delay, swipe sensitivity and the danger-zone overlay are
all adjustable. Settings and your best score are saved in the browser's local storage.

---

## 🧪 Development

Written in **TypeScript** (strict mode) and bundled with **Vite**. Tailwind CSS is compiled at build
time rather than pulled from a CDN.

```bash
npm install     # install dependencies
npm run dev     # dev server with hot reload at http://localhost:5173
npm run build   # typecheck + production bundle into dist/
npm run preview # serve the production bundle locally
```

| Command                 | Purpose                         |
| :---------------------- | :------------------------------ |
| `npm test`              | Run the Vitest suite once       |
| `npm run test:watch`    | Re-run tests on change          |
| `npm run test:coverage` | Tests with a V8 coverage report |
| `npm run lint`          | ESLint (type-aware rules)       |
| `npm run typecheck`     | `tsc --noEmit`                  |
| `npm run format`        | Apply Prettier                  |
| `npm run verify`        | Everything CI runs, in one go   |

### Project layout

```
src/
  core/      Pure simulation primitives — board, RNG, piece bag, fixed-point, rules
  game/      Game class, event bus and the rewind ring buffer
  effects/   Particles, floating score text, screen shake
  render/    Canvas painters for the playfield and piece previews
  audio/     Web Audio synth (sound effects + background drone)
  input/     Keyboard, touch and on-screen button handling
  ui/        HUD, overlays and the settings panel
  app/       Composition root and the animation loop
tests/       Vitest suites for the DOM-free layers
legacy/      The original single-file build, kept for reference
```

The layering rule: `core/` and `game/` never touch the DOM. The simulation publishes typed events
(`GameEvent`) and the `app/` layer routes them to audio, effects and UI — which is what makes the
whole simulation unit-testable.

### Implementation notes

- **Bit-packed board.** The playfield is one `Uint32Array`; colour, bomb flag, fuse, clearing flag
  and render offset are packed into each 32-bit cell, so the core loop allocates nothing.
- **Fixed-point particles.** Particle motion uses 16.16 fixed-point maths, keeping it reproducible
  across machines.
- **Seven-bag randomiser.** Every tetromino appears once per bag, bounding droughts at 12 pieces.
- **Ring-buffer history.** The last 300 frames are kept in a fixed-capacity ring buffer for rewind.

All gameplay tuning lives in [`src/core/rules.ts`](src/core/rules.ts).

## 🚀 CI/CD

Two GitHub Actions workflows:

- **`ci.yml`** — on every push and pull request: format check, lint, typecheck, tests with coverage,
  and a production build. Runs against Node 22 and 24.
- **`deploy.yml`** — on push to `main`: re-verifies, builds with the Pages base path, and publishes
  to **GitHub Pages**.

The deploy workflow enables Pages itself on its first run (`configure-pages` with
`enablement: true`). If your organisation restricts that, set **Settings → Pages → Build and
deployment → Source** to **GitHub Actions** manually instead.
