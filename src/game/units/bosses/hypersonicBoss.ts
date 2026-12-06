import Phaser from 'phaser';
import { GAME_CONFIG, type GameTarget } from '../../gameConfig';
import type {
  BossHitResult,
  BossStatusInfo,
  BossUnitModule,
  BossWaveContext,
} from './types';

/**
 * Параметры баланса и фаз Босса №2 (Волна 8): Гиперзвуковой комплекс «АВАНГАРД»
 */
export const HYPERSONIC_BOSS_CONFIG = {
  id: 'boss_hypersonic' as const,
  title: 'ГИПЕРЗВУК «АВАНГАРД»',
  shortLabel: 'АВАНГАРД',
  subtitle: '5 БРОНИ • ПРИКРЫТИЕ РАКЕТАМИ И ПЕРЕХВАТ ТОЛЬКО В ПИКИРОВАНИИ',
  maxHp: 5,
  lowHpThreshold: 3, // Ускорение прорыва и отвлекающие крылья при <= 3 HP
  perimeterRadiusFactor: 0.88, // Радиус барражирования по внешней дуге (~233 px)
  perimeterAngularSpeedP1: 0.85, // Высокая угловая скорость на периметре (рад/сек)
  perimeterAngularSpeedP2: 1.12,
  perimeterDurationMin: 1.7, // Короткий разгон по внешнему кольцу до манёвра (сек)
  perimeterDurationMax: 2.6,
  feintChance: 0.42, // Шанс ложного замаха вместо настоящего пикирования
  feintDuration: 0.85, // Длительность ложного доворота (развод на выстрел)
  feintInwardDipPx: 26, // Смещение внутрь при ложном заходе
  lockAimDuration: 0.78, // Наведение на цель перед срывом в пикирование (неуязвим!)
  diveSpeedP1: 82, // Скорость боевого пикирования на базу (px/сек, ~2.5с на реакцию)
  diveSpeedP2: 96, // Скорость во 2-й половине боя (~2.1с на реакцию)
  baseImpactRadius: GAME_CONFIG.baseRadius + 10, // Рубеж прямого удара по базе
  diveDamage: 35, // Урон по базе при успешном пикировании
  evadeDuration: 1.0, // Быстрый отход на противоположный квадрант после пробития/удара
  evadeAngularSpeed: 2.75,
  escortSpeedMult: 0.90, // Скорость фланговой ракеты прикрытия перед пикированием
  shrapnelSpeedMult: 0.86, // Скорость веера осколочных ракет после срыва пикирования
  decoyWingSpeed: 48, // Скорость отвлекающей фальш-боеголовки
  trailSampleSec: 0.032,
  trailMaxPoints: 14,

  colors: {
    coreWhite: 0xf0f9ff,
    bodyCyan: 0x38bdf8,
    diveRed: 0xef4444,
    diveCore: 0xfef08a,
    feintAmber: 0xf59e0b,
    vulnerableGreen: 0x4ade80,
    armorLit: 0x38bdf8,
    armorDim: 0x334155,
  },
} as const;

type HypersonicPhase = 'perimeter' | 'feint' | 'lock_aim' | 'diving' | 'evade';

interface TrailSample {
  x: number;
  y: number;
  age: number;
}

let nextHypersonicId = 910000;

/**
 * Босс №2 (Волна 8): Гиперзвуковой глайдер «АВАНГАРД»
 */
export function createHypersonicBoss(): BossUnitModule {
  let bossTarget: GameTarget | null = null;
  let phase: HypersonicPhase = 'perimeter';
  let phaseTimer = 0;
  let orbitAngle = 0;
  let orbitRadius =
    GAME_CONFIG.radarRadius * HYPERSONIC_BOSS_CONFIG.perimeterRadiusFactor;
  let orbitDir: 1 | -1 = 1;
  let diveHeading = 0;
  let feintPerformedThisPass = false;
  let pulseTime = 0;
  let deflectFlashTimer = 0;
  let trailTimer = 0;
  const trail: TrailSample[] = [];

  const isLowHp = (): boolean =>
    (bossTarget?.bossHp ?? HYPERSONIC_BOSS_CONFIG.maxHp) <=
    HYPERSONIC_BOSS_CONFIG.lowHpThreshold;

  const isFinalHp = (): boolean => (bossTarget?.bossHp ?? 2) <= 1;

  const syncTargetMotion = (heading: number, speed: number): void => {
    if (!bossTarget) return;
    bossTarget.headingRad = heading;
    bossTarget.targetHeadingRad = heading;
    bossTarget.speed = Math.round(speed);
    bossTarget.vx = Math.cos(heading) * speed;
    bossTarget.vy = Math.sin(heading) * speed;

    let deg = Math.round(Phaser.Math.RadToDeg(heading));
    if (deg < 0) deg += 360;
    bossTarget.headingDeg = deg;
  };

  const syncPolarPosition = (radius: number, angularSpeed: number): void => {
    if (!bossTarget) return;
    const { radarX, radarY } = GAME_CONFIG;
    bossTarget.x = radarX + Math.cos(orbitAngle) * radius;
    bossTarget.y = radarY + Math.sin(orbitAngle) * radius;
    const heading = orbitAngle + orbitDir * (Math.PI / 2);
    syncTargetMotion(heading, radius * angularSpeed);
  };

  const enterPerimeter = (): void => {
    phase = 'perimeter';
    orbitRadius =
      GAME_CONFIG.radarRadius * HYPERSONIC_BOSS_CONFIG.perimeterRadiusFactor;
    phaseTimer = Phaser.Math.FloatBetween(
      HYPERSONIC_BOSS_CONFIG.perimeterDurationMin,
      HYPERSONIC_BOSS_CONFIG.perimeterDurationMax,
    );
    if (bossTarget) bossTarget.bossVulnerable = false;
  };

  const enterFeint = (ctx: BossWaveContext): void => {
    phase = 'feint';
    feintPerformedThisPass = true;
    phaseTimer = HYPERSONIC_BOSS_CONFIG.feintDuration;
    if (bossTarget) bossTarget.bossVulnerable = false;
    ctx.onAlert(
      '[РЛС] МАНЁВР «АВАНГАРДА» — ВОЗМОЖЕН ЛОЖНЫЙ ЗАХОД!',
      '#f59e0b',
    );
  };

  const enterLockAim = (ctx: BossWaveContext): void => {
    if (!bossTarget) return;
    phase = 'lock_aim';
    feintPerformedThisPass = false;
    phaseTimer = HYPERSONIC_BOSS_CONFIG.lockAimDuration;
    diveHeading = Math.atan2(
      GAME_CONFIG.radarY - bossTarget.y,
      GAME_CONFIG.radarX - bossTarget.x,
    );
    syncTargetMotion(diveHeading, 12);
    // На развороте перед пикированием контур ещё закрыт — уязвим только в самом пикировании
    bossTarget.bossVulnerable = false;

    // Отвлекающая фланговая ракета прикрытия с крыла перед выходом босса на ударную ось
    ctx.spawnMissileFrom(
      bossTarget.x,
      bossTarget.y,
      diveHeading,
      HYPERSONIC_BOSS_CONFIG.escortSpeedMult,
      {
        maneuvering: true,
        flankOffsetRad: orbitDir * 0.52,
        maneuverDelaySec: 1.0,
      },
    );

    // Во 2-й половине боя дополнительно бросает с другого фланга отвлекающую ловушку
    if (isLowHp()) {
      const decoyAngle = orbitAngle - orbitDir * Phaser.Math.FloatBetween(0.9, 1.4);
      const decoyDist =
        GAME_CONFIG.radarRadius * HYPERSONIC_BOSS_CONFIG.perimeterRadiusFactor;
      const dx = GAME_CONFIG.radarX + Math.cos(decoyAngle) * decoyDist;
      const dy = GAME_CONFIG.radarY + Math.sin(decoyAngle) * decoyDist;
      const toBase = Math.atan2(GAME_CONFIG.radarY - dy, GAME_CONFIG.radarX - dx);
      ctx.spawnDecoyFrom(dx, dy, toBase, HYPERSONIC_BOSS_CONFIG.decoyWingSpeed);
    }

    ctx.onWarningPing();
    ctx.onAlert(
      '[ТРЕВОГА!] «АВАНГАРД» НАВОДИТСЯ — ГОТОВЬТЕ ПЕРЕХВАТ НА ПИКИРОВАНИИ!',
      '#fbbf24',
    );
  };

  const enterDiving = (ctx: BossWaveContext): void => {
    if (!bossTarget) return;
    phase = 'diving';
    bossTarget.bossVulnerable = true;
    diveHeading = Math.atan2(
      GAME_CONFIG.radarY - bossTarget.y,
      GAME_CONFIG.radarX - bossTarget.x,
    );
    const speed = isLowHp()
      ? HYPERSONIC_BOSS_CONFIG.diveSpeedP2
      : HYPERSONIC_BOSS_CONFIG.diveSpeedP1;
    syncTargetMotion(diveHeading, speed);

    // На последнем 1 HP пускает дополнительную синхронную фальш-боеголовку с соседнего фланга
    if (isFinalHp()) {
      const flankAngle = orbitAngle + orbitDir * Phaser.Math.FloatBetween(1.1, 1.7);
      const decoyDist =
        GAME_CONFIG.radarRadius * HYPERSONIC_BOSS_CONFIG.perimeterRadiusFactor;
      const dx = GAME_CONFIG.radarX + Math.cos(flankAngle) * decoyDist;
      const dy = GAME_CONFIG.radarY + Math.sin(flankAngle) * decoyDist;
      const toBase = Math.atan2(GAME_CONFIG.radarY - dy, GAME_CONFIG.radarX - dx);
      ctx.spawnDecoyFrom(dx, dy, toBase, HYPERSONIC_BOSS_CONFIG.decoyWingSpeed);
      ctx.onAlert(
        '[ФИНАЛЬНЫЙ ПРОРЫВ!] СБИВАЙТЕ ПИКИРУЮЩЕГО «АВАНГАРДА»!',
        '#4ade80',
      );
    } else {
      ctx.onAlert(
        '[ПИКИРОВАНИЕ!] «АВАНГАРД» ПОШЁЛ В АТАКУ — ОГОНЬ!',
        '#4ade80',
      );
    }
  };

  const enterEvade = (ctx: BossWaveContext, resetSelection = true): void => {
    if (!bossTarget) return;
    phase = 'evade';
    phaseTimer = HYPERSONIC_BOSS_CONFIG.evadeDuration;
    bossTarget.bossVulnerable = false;
    orbitDir = orbitDir === 1 ? -1 : 1;
    orbitAngle = Math.atan2(
      bossTarget.y - GAME_CONFIG.radarY,
      bossTarget.x - GAME_CONFIG.radarX,
    );
    orbitRadius = Math.hypot(
      bossTarget.x - GAME_CONFIG.radarX,
      bossTarget.y - GAME_CONFIG.radarY,
    );
    if (resetSelection) {
      ctx.onDropSelection?.(bossTarget);
    }
  };

  const spawn = (): GameTarget => {
    orbitAngle = Phaser.Math.FloatBetween(0, Math.PI * 2);
    orbitDir = Math.random() < 0.5 ? 1 : -1;
    orbitRadius =
      GAME_CONFIG.radarRadius * HYPERSONIC_BOSS_CONFIG.perimeterRadiusFactor;
    feintPerformedThisPass = false;
    pulseTime = 0;
    deflectFlashTimer = 0;
    trailTimer = 0;
    trail.length = 0;

    bossTarget = {
      id: nextHypersonicId++,
      type: 'boss',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      speed: 140,
      headingDeg: 0,
      headingRad: 0,
      targetHeadingRad: 0,
      turnRate: 0,
      signal: 94,
      alpha: 1.0,
      isScanned: true,
      isBoss: true,
      bossId: HYPERSONIC_BOSS_CONFIG.id,
      bossHp: HYPERSONIC_BOSS_CONFIG.maxHp,
      bossMaxHp: HYPERSONIC_BOSS_CONFIG.maxHp,
      bossVulnerable: false,
    };

    enterPerimeter();
    syncPolarPosition(
      orbitRadius,
      HYPERSONIC_BOSS_CONFIG.perimeterAngularSpeedP1,
    );
    return bossTarget;
  };

  const update = (dt: number, ctx: BossWaveContext): void => {
    if (!bossTarget) return;
    pulseTime += dt;
    if (deflectFlashTimer > 0) {
      deflectFlashTimer = Math.max(0, deflectFlashTimer - dt);
    }

    for (let i = trail.length - 1; i >= 0; i--) {
      trail[i].age += dt;
      if (trail[i].age >= 0.55) trail.splice(i, 1);
    }
    trailTimer += dt;
    if (trailTimer >= HYPERSONIC_BOSS_CONFIG.trailSampleSec) {
      trailTimer = 0;
      trail.push({ x: bossTarget.x, y: bossTarget.y, age: 0 });
      if (trail.length > HYPERSONIC_BOSS_CONFIG.trailMaxPoints) {
        trail.shift();
      }
    }

    const perimSpeed = isLowHp()
      ? HYPERSONIC_BOSS_CONFIG.perimeterAngularSpeedP2
      : HYPERSONIC_BOSS_CONFIG.perimeterAngularSpeedP1;

    if (phase === 'perimeter') {
      orbitAngle += orbitDir * perimSpeed * dt;
      syncPolarPosition(orbitRadius, perimSpeed);
      phaseTimer -= dt;
      if (phaseTimer <= 0) {
        const shouldFeint =
          !feintPerformedThisPass &&
          Math.random() < HYPERSONIC_BOSS_CONFIG.feintChance;
        if (shouldFeint) {
          enterFeint(ctx);
        } else {
          enterLockAim(ctx);
        }
      }
      return;
    }

    if (phase === 'feint') {
      phaseTimer -= dt;
      const progress = 1 - phaseTimer / HYPERSONIC_BOSS_CONFIG.feintDuration;
      const dip = Math.sin(progress * Math.PI) * HYPERSONIC_BOSS_CONFIG.feintInwardDipPx;
      orbitAngle += orbitDir * perimSpeed * 0.85 * dt;
      syncPolarPosition(orbitRadius - dip, perimSpeed);
      if (phaseTimer <= 0) {
        orbitAngle += orbitDir * 0.25;
        enterPerimeter();
      }
      return;
    }

    if (phase === 'lock_aim') {
      phaseTimer -= dt;
      if (phaseTimer <= 0) {
        enterDiving(ctx);
      }
      return;
    }

    if (phase === 'diving') {
      bossTarget.x += bossTarget.vx * dt;
      bossTarget.y += bossTarget.vy * dt;

      const distToBase = Math.hypot(
        bossTarget.x - GAME_CONFIG.radarX,
        bossTarget.y - GAME_CONFIG.radarY,
      );
      if (distToBase <= HYPERSONIC_BOSS_CONFIG.baseImpactRadius) {
        ctx.onBaseDamage(
          HYPERSONIC_BOSS_CONFIG.diveDamage,
          `[УДАР!] ГИПЕРЗВУК «АВАНГАРД» ПРОРВАЛСЯ К БАЗЕ! (-${HYPERSONIC_BOSS_CONFIG.diveDamage} HP)`,
        );
        enterEvade(ctx, true);
      }
      return;
    }

    // phase === 'evade': резкий отлёт по дуге обратно на внешнее кольцо
    phaseTimer -= dt;
    const targetOuterRadius =
      GAME_CONFIG.radarRadius * HYPERSONIC_BOSS_CONFIG.perimeterRadiusFactor;
    orbitRadius = Phaser.Math.Linear(
      orbitRadius,
      targetOuterRadius,
      Math.min(1, dt * 3.8),
    );
    orbitAngle += orbitDir * HYPERSONIC_BOSS_CONFIG.evadeAngularSpeed * dt;
    syncPolarPosition(orbitRadius, HYPERSONIC_BOSS_CONFIG.evadeAngularSpeed);
    if (phaseTimer <= 0) {
      enterPerimeter();
      ctx.onAlert(
        '[РЛС] «АВАНГАРД» ПЕРЕГРУППИРОВАЛСЯ НА ВНЕШНЕЙ ДУГЕ',
        '#38bdf8',
      );
    }
  };

  const onHit = (
    target: GameTarget,
    ctx: BossWaveContext,
    ignoreShield = false,
  ): BossHitResult => {
    if (!bossTarget || target.id !== bossTarget.id) {
      return {
        blocked: true,
        killed: false,
        remainingHp: 0,
        maxHp: HYPERSONIC_BOSS_CONFIG.maxHp,
      };
    }

    const maxHp = bossTarget.bossMaxHp ?? HYPERSONIC_BOSS_CONFIG.maxHp;
    const currentHp = bossTarget.bossHp ?? maxHp;

    if (!ignoreShield && !bossTarget.bossVulnerable) {
      deflectFlashTimer = 0.45;
      return {
        blocked: true,
        killed: false,
        remainingHp: currentHp,
        maxHp,
        feedback:
          '[ГИПЕРЗВУК!] ПЕРЕХВАТ ВОЗМОЖЕН ТОЛЬКО НА САМОМ ПИКИРОВАНИИ!',
      };
    }

    const nextHp = Math.max(0, currentHp - 1);
    bossTarget.bossHp = nextHp;

    if (nextHp <= 0) {
      return {
        blocked: false,
        killed: true,
        remainingHp: 0,
        maxHp,
      };
    }

    // При срыве пикирования от цели по инерции отрываются 2 осколочные ракеты веером
    const toBase = Math.atan2(
      GAME_CONFIG.radarY - bossTarget.y,
      GAME_CONFIG.radarX - bossTarget.x,
    );
    for (const spread of [-0.18, 0.18]) {
      ctx.spawnMissileFrom(
        bossTarget.x,
        bossTarget.y,
        toBase + spread,
        HYPERSONIC_BOSS_CONFIG.shrapnelSpeedMult,
      );
    }

    enterEvade(ctx, true);
    ctx.onAlert(
      `[СРЫВ ПИКИРОВАНИЯ!] «АВАНГАРД» УШЁЛ НА ДУГУ (${nextHp}/${maxHp}) — ДОБЕЙТЕ 2 ОСКОЛОЧНЫЕ РАКЕТЫ!`,
      '#fbbf24',
    );

    return {
      blocked: false,
      killed: false,
      remainingHp: nextHp,
      maxHp,
    };
  };

  const onPushBack = (): void => {
    if (!bossTarget) return;
    phase = 'evade';
    phaseTimer = HYPERSONIC_BOSS_CONFIG.evadeDuration;
    bossTarget.bossVulnerable = false;
    orbitAngle = Math.atan2(
      bossTarget.y - GAME_CONFIG.radarY,
      bossTarget.x - GAME_CONFIG.radarX,
    );
    orbitRadius = Math.max(
      GAME_CONFIG.dangerCloseRadius + 36,
      Math.hypot(
        bossTarget.x - GAME_CONFIG.radarX,
        bossTarget.y - GAME_CONFIG.radarY,
      ),
    );
  };

  const render = (graphics: Phaser.GameObjects.Graphics): void => {
    const { colors } = HYPERSONIC_BOSS_CONFIG;
    if (!bossTarget) return;

    const { x, y, headingRad } = bossTarget;
    const isAttack = phase === 'lock_aim' || phase === 'diving';
    const maxHp = bossTarget.bossMaxHp ?? HYPERSONIC_BOSS_CONFIG.maxHp;
    const hp = bossTarget.bossHp ?? maxHp;

    // 1. Длинный плазменный шлейф гиперзвука
    const trailColor = isAttack ? colors.diveRed : colors.bodyCyan;
    if (trail.length >= 2) {
      for (let i = 1; i < trail.length; i++) {
        const frac = i / (trail.length - 1);
        const fade = Math.max(0, 1 - trail[i].age / 0.55);
        graphics.lineStyle(1 + frac * 2.5, trailColor, fade * frac * 0.65);
        graphics.lineBetween(
          trail[i - 1].x,
          trail[i - 1].y,
          trail[i].x,
          trail[i].y,
        );
      }
      const last = trail[trail.length - 1];
      graphics.lineStyle(2.6, colors.coreWhite, 0.72);
      graphics.lineBetween(last.x, last.y, x, y);
    }

    // 2. Красная ось удара / телеграф прорыва или ложный замах
    if (phase === 'diving') {
      const warnPulse = 0.65 + 0.35 * Math.sin(pulseTime * 20);
      graphics.lineStyle(1.8, colors.diveRed, 0.72 * warnPulse);
      graphics.lineBetween(x, y, GAME_CONFIG.radarX, GAME_CONFIG.radarY);

      graphics.lineStyle(2.2, colors.vulnerableGreen, warnPulse);
      graphics.strokeCircle(x, y, 16);

      const b = 12;
      graphics.lineStyle(1.6, colors.diveCore, warnPulse);
      graphics.lineBetween(x - b, y, x - 6, y);
      graphics.lineBetween(x + 6, y, x + b, y);
      graphics.lineBetween(x, y - b, x, y - 6);
      graphics.lineBetween(x, y + 6, x, y + b);
    } else if (phase === 'lock_aim') {
      const aimPulse = 0.5 + 0.5 * Math.sin(pulseTime * 18);
      graphics.lineStyle(1.4, colors.diveRed, 0.55 * aimPulse);
      graphics.lineBetween(x, y, GAME_CONFIG.radarX, GAME_CONFIG.radarY);

      graphics.lineStyle(1.8, colors.feintAmber, 0.85 * aimPulse);
      graphics.strokeCircle(x, y, 17);
    } else if (phase === 'feint') {
      const fPulse = 0.55 + 0.45 * Math.sin(pulseTime * 14);
      graphics.lineStyle(1.6, colors.feintAmber, 0.75 * fPulse);
      graphics.strokeCircle(x, y, 15);
    } else {
      const sPulse = 0.45 + 0.25 * Math.sin(pulseTime * 7);
      graphics.lineStyle(1.5, colors.bodyCyan, sPulse);
      graphics.strokeCircle(x, y, 15);
      if (deflectFlashTimer > 0) {
        graphics.lineStyle(2.2, colors.diveCore, deflectFlashTimer * 2);
        graphics.strokeCircle(x, y, 22 - deflectFlashTimer * 10);
      }
    }

    // 3. Сегментная дуга брони вокруг босса
    const arcRadius = 20;
    const gap = 0.28;
    const step = (Math.PI * 2) / maxHp;
    for (let i = 0; i < maxHp; i++) {
      const a0 = -Math.PI / 2 + i * step + gap / 2;
      const a1 = -Math.PI / 2 + (i + 1) * step - gap / 2;
      const isLit = i < hp;
      graphics.lineStyle(
        isLit ? 2.5 : 1.3,
        isLit ? colors.armorLit : colors.armorDim,
        isLit ? 0.92 : 0.42,
      );
      graphics.beginPath();
      graphics.arc(x, y, arcRadius, a0, a1, false);
      graphics.strokePath();
    }

    // 4. Конус Маха и острая стрела глайдера «АВАНГАРД»
    const backA = headingRad + Math.PI;
    const wingLen = 14;
    const coneAngle = 0.44;
    graphics.lineStyle(1.4, colors.coreWhite, 0.75);
    graphics.beginPath();
    graphics.moveTo(
      x + Math.cos(backA + coneAngle) * wingLen,
      y + Math.sin(backA + coneAngle) * wingLen,
    );
    graphics.lineTo(
      x + Math.cos(headingRad) * 9,
      y + Math.sin(headingRad) * 9,
    );
    graphics.lineTo(
      x + Math.cos(backA - coneAngle) * wingLen,
      y + Math.sin(backA - coneAngle) * wingLen,
    );
    graphics.strokePath();

    graphics.fillStyle(isAttack ? colors.diveRed : colors.bodyCyan, 0.95);
    graphics.fillTriangle(
      x + Math.cos(headingRad) * 9.5,
      y + Math.sin(headingRad) * 9.5,
      x + Math.cos(backA + 0.55) * 8,
      y + Math.sin(backA + 0.55) * 8,
      x + Math.cos(backA - 0.55) * 8,
      y + Math.sin(backA - 0.55) * 8,
    );

    graphics.fillStyle(colors.coreWhite, 1);
    graphics.fillCircle(x, y, 2.5);
  };

  const getStatus = (): BossStatusInfo | null => {
    if (!bossTarget) return null;
    const maxHp = bossTarget.bossMaxHp ?? HYPERSONIC_BOSS_CONFIG.maxHp;
    const hp = bossTarget.bossHp ?? maxHp;
    const phaseNote =
      phase === 'diving'
        ? 'БОЕВОЕ ПИКИРОВАНИЕ — ПЕРЕХВАТЫВАЙТЕ СЕЙЧАС!'
        : phase === 'lock_aim'
          ? 'ФИКСАЦИЯ ОСИ УДАРА — ЖДИТЕ СТАРТА ПРОРЫВА'
          : phase === 'evade'
            ? 'ПРОТИВОРАКЕТНЫЙ МАНЁВР ОТХОДА'
            : 'СКОРОСТНАЯ ДУГА — ПЕРЕГРУППИРОВКА';
    return {
      id: HYPERSONIC_BOSS_CONFIG.id,
      title: HYPERSONIC_BOSS_CONFIG.title,
      shortLabel: HYPERSONIC_BOSS_CONFIG.shortLabel,
      subtitle: phaseNote,
      hp,
      maxHp,
      vulnerable: Boolean(bossTarget.bossVulnerable),
    };
  };

  const reset = (): void => {
    bossTarget = null;
    phase = 'perimeter';
    phaseTimer = 0;
    feintPerformedThisPass = false;
    deflectFlashTimer = 0;
    trailTimer = 0;
    trail.length = 0;
  };

  return {
    id: HYPERSONIC_BOSS_CONFIG.id,
    title: HYPERSONIC_BOSS_CONFIG.title,
    shortLabel: HYPERSONIC_BOSS_CONFIG.shortLabel,
    subtitle: HYPERSONIC_BOSS_CONFIG.subtitle,
    spawn,
    update,
    onHit,
    onPushBack,
    render,
    getStatus,
    reset,
  };
}
