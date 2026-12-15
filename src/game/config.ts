import Phaser from 'phaser';
import { GameScene } from './GameScene';
import { GAME_CONFIG } from './gameConfig';

function setupResponsiveViewport(game: Phaser.Game): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  let orientationTimer: number | undefined;
  const rotateOverlay = document.getElementById('rotate-overlay');

  const syncViewportSize = () => {
    const vv = window.visualViewport;
    const width = Math.round(vv ? vv.width : window.innerWidth);
    const height = Math.round(vv ? vv.height : window.innerHeight);
    const isPortrait = GAME_CONFIG.isMobile && height > width;

    document.documentElement.style.setProperty('--app-height', `${height}px`);
    if (rotateOverlay) {
      rotateOverlay.hidden = !isPortrait;
    }
    game.scale.refresh();
    game.events.emit('portrait-change', isPortrait);
  };

  const onOrientationChange = () => {
    window.scrollTo(0, 0);
    syncViewportSize();
    if (orientationTimer !== undefined) window.clearTimeout(orientationTimer);
    orientationTimer = window.setTimeout(syncViewportSize, 120);
  };

  const tryLockLandscape = () => {
    if (!GAME_CONFIG.isMobile) return;
    const orientation = window.screen?.orientation as
      | (ScreenOrientation & { lock?: (mode: string) => Promise<void> })
      | undefined;
    orientation?.lock?.('landscape').catch(() => {});
  };

  syncViewportSize();

  window.addEventListener('resize', syncViewportSize);
  window.addEventListener('orientationchange', onOrientationChange);
  window.visualViewport?.addEventListener('resize', syncViewportSize);
  window.addEventListener('pointerdown', tryLockLandscape, { once: true });

  game.events.once(Phaser.Core.Events.DESTROY, () => {
    if (orientationTimer !== undefined) window.clearTimeout(orientationTimer);
    window.removeEventListener('resize', syncViewportSize);
    window.removeEventListener('orientationchange', onOrientationChange);
    window.visualViewport?.removeEventListener('resize', syncViewportSize);
    window.removeEventListener('pointerdown', tryLockLandscape);
  });
}

export function createGame(parent: string): Phaser.Game {
  const config: Phaser.Types.Core.GameConfig = {
    type: Phaser.AUTO,
    parent,
    width: GAME_CONFIG.canvasWidth,
    height: GAME_CONFIG.canvasHeight,
    roundPixels: true,
    backgroundColor: GAME_CONFIG.colors.canvasBg,
    scene: [GameScene],
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
    },
  };

  const game = new Phaser.Game(config);
  setupResponsiveViewport(game);
  return game;
}
