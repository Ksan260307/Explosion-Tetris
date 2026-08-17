import type { BannerVariant } from '../game/events';
import { el, setVisible } from './dom';

const BANNER_BASE = 'small-arcade text-[11px] px-3 py-2 rounded-full border';

const BANNER_STYLES: Readonly<Record<BannerVariant, string>> = {
  combo: 'border-cyan-400/70 bg-cyan-950/70 text-cyan-200',
  fever: 'border-fuchsia-500/70 bg-fuchsia-950/75 text-fuchsia-200',
  feverEnd: 'border-fuchsia-500/70 bg-black/80 text-fuchsia-200',
  mega: 'border-yellow-400/70 bg-yellow-950/70 text-yellow-200',
  danger: 'border-red-500/70 bg-red-950/75 text-red-200',
};

const MEGA_BONUS_DURATION_MS = 1800;

/** Start / pause / game-over screens plus the transient event banners. */
export class Overlays {
  private readonly startOverlay = el('startOverlay');
  private readonly gameOverOverlay = el('gameOverOverlay');
  private readonly pauseOverlay = el('pauseOverlay');
  private readonly banner = el('eventBanner');
  private readonly megaOverlay = el('megaBonusOverlay');
  private readonly megaScore = el('megaBonusScore');
  private readonly finalScore = el('finalScore');
  private readonly gameOverReason = el('gameOverReason');
  private readonly pauseButton = el('btnPause');

  private bannerTimer = 0;
  private megaTimer = 0;

  hideAll(): void {
    setVisible(this.startOverlay, false);
    setVisible(this.gameOverOverlay, false);
    setVisible(this.pauseOverlay, false);
    setVisible(this.megaOverlay, false);
    setVisible(this.banner, false);
    this.bannerTimer = 0;
    this.megaTimer = 0;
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

  showMegaBonus(amount: number): void {
    this.megaScore.textContent = `+${Math.floor(amount)} BONUS`;
    setVisible(this.megaOverlay, true);
    this.megaTimer = MEGA_BONUS_DURATION_MS;
  }

  /** Advance banner / bonus timers. Called once per animation frame. */
  update(deltaTime: number): void {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= deltaTime;
      if (this.bannerTimer <= 0) setVisible(this.banner, false);
    }

    if (this.megaTimer <= 0) return;
    this.megaTimer -= deltaTime;
    const progress = Math.max(0, this.megaTimer / MEGA_BONUS_DURATION_MS);
    this.megaOverlay.style.opacity = String(progress);
    this.megaOverlay.style.transform = `translateY(${(1 - progress) * -18}px) scale(${0.9 + progress * 0.18})`;
    if (this.megaTimer <= 0) {
      setVisible(this.megaOverlay, false);
      this.megaOverlay.style.opacity = '1';
      this.megaOverlay.style.transform = 'translateY(0px) scale(1)';
    }
  }
}
