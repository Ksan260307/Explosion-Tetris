# 💣 Explosion Tetris: UCD-F Core Simulation

**The Chaos Evolution of Constrained Dynamics**

Explosion Tetris is not just a puzzle game; it is a high-performance, deterministic state transition simulation built on the **Universal Constrained Dynamics Framework (UCD-F)**. It takes the classic falling-block formula and injects volatile mechanics driven by environment-harvested entropy.

---

## 🏗 System Architecture (UCD-F Spec)

This simulation is engineered with extreme performance constraints in mind, utilizing:

- **Bit-Packed SoA (Structure of Arrays):** The entire game board is managed within a single `Uint32Array`. Every block's state—color, explosive fuse, clearing flags, and spatial offsets—is packed into a 32-bit integer to ensure zero-allocation during the core logic loop.
- **Deterministic Fixed-Point Arithmetic:** All physics and particle cloud dynamics utilize 16.16 fixed-point math, eliminating floating-point non-determinism across different hardware architectures.
- **Entropy Harvesting:** Device noise and user input are dynamically normalized and internalized as system entropy (E2/E3), directly influencing bomb spawn rates and fatigue levels.
- **Entropy Reversal (E-REV):** A GPU-inspired ring buffer maintains a history of the last 300 frames. This allows users to rewind causality up to 5 seconds, even after a system collapse (Game Over).

---

## 💣 Core Dynamics

### ■ Bomb Entities & Half-Life

Select tetrominos spawn with live explosives. These entities have a fixed half-life (10s default / 5s in Critical state). Failure to disarm through line-clearing results in a kinetic explosion, destroying localized blocks and generating high-intensity "E3 Noise" (Garbage Blocks).

### ■ VIF Dynamics (Velocity / Intensity / Fatigue)

- **Velocity:** Base drop speed increases as the level scales.
- **Intensity:** Scoring and visual feedback scale with your current **COMBO (REN)** chain.
- **Fatigue (DANGER):** Failed disarms and explosions accumulate fatigue. High fatigue lead to **ZERO-LOCK** (System Collapse / Game Over).

### ■ Mega Disarm / Total Evacuation

Clearing a bomb at its critical limit (1 second or less) triggers a **Mega Disarm**, performing a total evacuation of all active entities on the board for a massive score bonus.

---

## 🕹 Interface & Controls

### PC Navigation

| Action               | Default Keybind               |
| :------------------- | :---------------------------- |
| Move Left/Right      | `←` / `→`                     |
| Rotate (CW)          | `↑`                           |
| Soft Drop            | `↓` (Hold for Fast Drop)      |
| Hard Drop            | `Space` (with Kinetic Impact) |
| Hold Piece           | `Shift`                       |
| **Entropy Reversal** | **`Z` (Hold to Rewind)**      |
| Suspend/Pause        | `P`                           |
| Configure Params     | `O`                           |

### Mobile / Touch Interface

- **Tap:** Rotate Entity
- **Swipe Horizontal:** Translate Entity
- **Swipe Down:** Initiate Soft Drop (Continuous)
- **Flick Up:** Trigger Hard Drop
- **Two-Finger Tap:** Hold Entity
- **E-REV Button:** Reverse Entropy

---

## 🛠 Environmental Parameters

Adjust simulation parameters—including **SE Volume**, **Drone Synth BGM**, **Lock Delay**, and **Difficulty (VIF Scaling)**—via the `UCD-F PARAMS` console. All configurations and high-entropy states are persisted via local storage.

---

## 🧪 Development

The simulation is written in **TypeScript** (strict mode) and bundled with **Vite**. Tailwind CSS is compiled at build time rather than pulled from a CDN.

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
  core/      Pure simulation primitives — board, RNG, fixed-point, rules
  game/      Game class, event bus and the rewind ring buffer
  effects/   Particles, floating score text, screen shake
  render/    Canvas painters for the playfield and piece previews
  audio/     Web Audio synth (SFX + drone BGM)
  input/     Keyboard, touch and on-screen button handling
  ui/        HUD, overlays and the settings panel
  app/       Composition root and the animation loop
tests/       Vitest suites for the DOM-free layers
legacy/      The original single-file build, kept for reference
```

The layering rule: `core/` and `game/` never touch the DOM. The simulation
publishes typed events (`GameEvent`) and the `app/` layer routes them to audio,
effects and UI — which is what makes the whole simulation unit-testable.

## 🚀 CI/CD

Two GitHub Actions workflows:

- **`ci.yml`** — on every push and pull request: format check, lint, typecheck, tests with coverage, and a production build. Runs against Node 22 and 24.
- **`deploy.yml`** — on push to `main`: re-verifies, builds with the Pages base path, and publishes to **GitHub Pages**.

The deploy workflow enables Pages itself on its first run (`configure-pages` with `enablement: true`). If your organisation restricts that, set **Settings → Pages → Build and deployment → Source** to **GitHub Actions** manually instead.

**INITIATE UCD-F SYSTEM?**
[ CONNECT ]
