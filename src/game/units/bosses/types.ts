import Phaser from 'phaser';
import type { BossId, GameTarget } from '../../gameConfig';

/**
 * Базовая конфигурация расписания и наград гарантированных босс-волн
 */
export const BOSS_CONFIG = {
  firstWave: 4, // Первая босс-волна
  intervalWaves: 4, // Босс-волны каждые 4 волны (4, 8, 12...)
  ammoReserveGrant: 2, // Бонус ракет в БК при входе в босс-волну
  hitCreditsBonus: 85, // Кредиты за каждое успешное пробитие брони босса (на пополнение БК в бою)
  killScoreBonus: 500, // Базовые очки за уничтожение босса
  killCreditsBonus: 280, // Кредиты за уничтожение босса
  killAbilityCharge: 1.5, // Заряд спецсредства за уничтожение босса
} as const;

export interface BossHitResult {
  readonly blocked: boolean; // Попала ли ракета в закрытую/защитную фазу
  readonly killed: boolean;
  readonly remainingHp: number;
  readonly maxHp: number;
  readonly feedback?: string;
}

export interface BossStatusInfo {
  readonly id: BossId;
  readonly title: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly vulnerable: boolean;
}

export interface BossMissileOptions {
  readonly maneuvering?: boolean;
  readonly flankOffsetRad?: number;
  readonly maneuverDelaySec?: number;
}

export interface BossWaveContext {
  readonly wave: number;
  readonly spawnMissileFrom: (
    x: number,
    y: number,
    headingRad: number,
    speedMultiplier?: number,
    options?: BossMissileOptions,
  ) => GameTarget;
  readonly spawnDecoyFrom: (
    x: number,
    y: number,
    headingRad: number,
    speed?: number,
  ) => GameTarget;
  readonly onBaseDamage: (damage: number, feedback: string) => void;
  readonly onWarningPing: () => void;
  readonly onAlert: (message: string, color?: string) => void;
  readonly onDropSelection?: (target: GameTarget) => void;
}

/**
 * Контракт отдельного модуля босса в src/game/units/bosses/
 */
export interface BossUnitModule {
  readonly id: BossId;
  readonly title: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly spawn: (ctx: BossWaveContext) => GameTarget;
  readonly update: (dt: number, ctx: BossWaveContext) => void;
  readonly onHit: (
    target: GameTarget,
    ctx: BossWaveContext,
    ignoreShield?: boolean,
  ) => BossHitResult;
  readonly onPushBack?: () => void;
  readonly isPointObscured?: (x: number, y: number) => boolean;
  readonly clearHazards?: () => void;
  readonly render: (graphics: Phaser.GameObjects.Graphics) => void;
  readonly getStatus: () => BossStatusInfo | null;
  readonly reset: () => void;
}
