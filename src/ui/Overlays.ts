import type { BannerVariant } from '../game/events';
import { el, setVisible } from './dom';

const BANNER_BASE = 'small-arcade text-[11px] px-3 py-2 rounded-full border';

const BANNER_STYLES: Readonly<Record<BannerVariant, string>> = {
  combo: 'border-cyan-400/70 bg-cyan-950/70 text-cyan-200',
  bonus: 'border-fuchsia-500/70 bg-fuchsia-950/75 text-fuchsia-200',
  bonusEnd: 'border-fuchsia-500/70 bg-black/80 text-fuchsia-200',
  allClear: 'border-yellow-400/70 bg-yellow-950/70 text-yellow-200',
  explosion: 'border-red-500/70 bg-red-950/75 text-red-200',
};

const ALL_CLEAR_DURATION_MS = 1800;

/** Start / pause / game-over screens plus the transient event banners. */
export class Overlays {
  private readonly startOverlay = el('startOverlay');
  private readonly gameOverOverlay = el('gameOverOverlay');
  private readonly pauseOverlay = el('pauseOverlay');
  private readonly banner = el('eventBanner');
  private readonly allClearOverlay = el('allClearOverlay');
  private readonly allClearScore = el('allClearScore');
  private readonly finalScore = el('finalScore');
  private readonly gameOverReason = el('gameOverReason');
  private readonly pauseButton = el('btnPause');

  private bannerTimer = 0;
  private allClearTimer = 0;

  hideAll(): void {
    setVisible(this.startOverlay, false);
    setVisible(this.gameOverOverlay, false);
    setVisible(this.pauseOverlay, false);
    setVisible(this.allClearOverlay, false);
    setVisible(this.banner, false);
    this.bannerTimer = 0;
    this.allClearTimer = 0;
    this.pauseButton.textContent = 'PAUSE';
  }

  showGameOver(reason: string, score: number): void {
    this.gameOverReason.textContent = reason;
    this.finalScore.textContent = String(score);
    setVisible(this.gameOverOverlay, true);
  }

  hideGameOver(): void {
    setVisible(this.gameOverOverlay, false);
  }

  setPaused(paused: boolean): void {
    setVisible(this.pauseOverlay, paused);
    this.pauseButton.textContent = paused ? 'RESUME' : 'PAUSE';
  }

  showBanner(text: string, variant: BannerVariant, durationMs: number): void {
    this.banner.textContent = text;
    this.banner.className = `${BANNER_BASE} ${BANNER_STYLES[variant]}`;
    setVisible(this.banner, true);
    this.bannerTimer = durationMs;
  }

  showAllClearBonus(amount: number): void {
    this.allClearScore.textContent = `+${Math.floor(amount)} BONUS`;
    setVisible(this.allClearOverlay, true);
    this.allClearTimer = ALL_CLEAR_DURATION_MS;
  }

  /** Advance banner / bonus timers. Called once per animation frame. */
  update(deltaTime: number): void {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= deltaTime;
      if (this.bannerTimer <= 0) setVisible(this.banner, false);
    }

    if (this.allClearTimer <= 0) return;
    this.allClearTimer -= deltaTime;
    const progress = Math.max(0, this.allClearTimer / ALL_CLEAR_DURATION_MS);
    this.allClearOverlay.style.opacity = String(progress);
    this.allClearOverlay.style.transform = `translateY(${(1 - progress) * -18}px) scale(${0.9 + progress * 0.18})`;
    if (this.allClearTimer <= 0) {
      setVisible(this.allClearOverlay, false);
      this.allClearOverlay.style.opacity = '1';
      this.allClearOverlay.style.transform = 'translateY(0px) scale(1)';
    }
  }
}
