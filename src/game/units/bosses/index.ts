import Phaser from 'phaser';
import type { GameTarget } from '../../gameConfig';
import { createCarrierBoss } from './carrierBoss';
import { createHypersonicBoss } from './hypersonicBoss';
import {
  BOSS_CONFIG,
  type BossHitResult,
  type BossStatusInfo,
  type BossUnitModule,
  type BossWaveContext,
} from './types';

export * from './types';
export * from './carrierBoss';
export * from './hypersonicBoss';

/**
 * Проверяет, является ли номер волны гарантированной босс-волной (4, 8, 12...)
 */
export function isBossWaveNumber(wave: number): boolean {
  return (
    wave >= BOSS_CONFIG.firstWave &&
    wave % BOSS_CONFIG.intervalWaves === 0
  );
}

export interface BossWaveManager {
  readonly isActive: boolean;
  readonly activeTarget: GameTarget | null;
  readonly activeTitle: string | null;
  startWave: (wave: number, ctx: BossWaveContext) => GameTarget;
  update: (dt: number, ctx: BossWaveContext) => void;
  onHit: (
    target: GameTarget,
    ctx: BossWaveContext,
    ignoreShield?: boolean,
  ) => BossHitResult;
  onDomePushBack: () => void;
  isTargetObscured: (target: GameTarget) => boolean;
  clearHazards: () => void;
  render: (graphics: Phaser.GameObjects.Graphics) => void;
  getHudStatus: () => BossStatusInfo | null;
  reset: () => void;
}

/**
 * Менеджер босс-волн: подбирает и ведёт активного босса для каждой 4-й волны
 */
export function createBossWaveManager(): BossWaveManager {
  let activeModule: BossUnitModule | null = null;
  let activeTarget: GameTarget | null = null;

  const pickBossForWave = (wave: number): BossUnitModule => {
    const bossIndex = Math.max(
      0,
      Math.floor((wave - BOSS_CONFIG.firstWave) / BOSS_CONFIG.intervalWaves),
    );
    return bossIndex % 2 === 1 ? createHypersonicBoss() : createCarrierBoss();
  };

  const reset = (): void => {
    activeModule?.reset();
    activeModule = null;
    activeTarget = null;
  };

  const startWave = (wave: number, ctx: BossWaveContext): GameTarget => {
    reset();
    activeModule = pickBossForWave(wave);
    activeTarget = activeModule.spawn(ctx);
    return activeTarget;
  };

  const update = (dt: number, ctx: BossWaveContext): void => {
    if (!activeModule || !activeTarget) return;
    activeModule.update(dt, ctx);
  };

  const onHit = (
    target: GameTarget,
    ctx: BossWaveContext,
    ignoreShield = false,
  ): BossHitResult => {
    if (!activeModule || !activeTarget || target.id !== activeTarget.id) {
      return { blocked: true, killed: false, remainingHp: 0, maxHp: 0 };
    }
    const result = activeModule.onHit(target, ctx, ignoreShield);
    if (result.killed) {
      activeModule.reset();
      activeModule = null;
      activeTarget = null;
    }
    return result;
  };

  const onDomePushBack = (): void => {
    activeModule?.onPushBack?.();
  };

  const isTargetObscured = (target: GameTarget): boolean => {
    if (!activeModule || !activeTarget || target.isBoss) return false;
    return activeModule.isPointObscured?.(target.x, target.y) ?? false;
  };

  const clearHazards = (): void => {
    activeModule?.clearHazards?.();
  };

  const render = (graphics: Phaser.GameObjects.Graphics): void => {
    if (!activeModule || !activeTarget) return;
    activeModule.render(graphics);
  };

  const getHudStatus = (): BossStatusInfo | null => {
    if (!activeModule || !activeTarget) return null;
    return activeModule.getStatus();
  };

  return {
    get isActive() {
      return Boolean(activeModule && activeTarget);
    },
    get activeTarget() {
      return activeTarget;
    },
    get activeTitle() {
      return activeModule?.title ?? null;
    },
    startWave,
    update,
    onHit,
    onDomePushBack,
    isTargetObscured,
    clearHazards,
    render,
    getHudStatus,
    reset,
  };
}
