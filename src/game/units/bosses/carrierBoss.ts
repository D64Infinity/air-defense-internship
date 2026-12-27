import Phaser from 'phaser';
import { GAME_CONFIG, type GameTarget } from '../../gameConfig';
import type {
  BossHitResult,
  BossStatusInfo,
  BossUnitModule,
  BossWaveContext,
} from './types';

/**
 * Параметры баланса и фаз Босса №1: Ракетоносец «БУРЕВЕСТНИК»
 */
export const CARRIER_BOSS_CONFIG = {
  id: 'boss_carrier' as const,
  title: 'РАКЕТОНОСЕЦ «БУРЕВЕСТНИК»',
  shortLabel: 'БУРЕВЕСТНИК',
  subtitle: 'ЩИТ ЛТЦ НА ОРБИТЕ • ОДНО ПРОБИТИЕ ЗА ОКНО ПОСЛЕ ЗАЛПА',
  maxHp: 6,
  phase2HpThreshold: 4, // Порог включения 2-й фазы (плотные залпы + диполи)
  phase3HpThreshold: 2, // Порог финальной 3-й фазы (форсированный прорыв)
  orbitRadiusStartFactor: 0.80, // Начальная орбита (~212 px от базы)
  orbitRadiusMinFactor: 0.18, // Нижний предел орбиты, позволяющий дойти до сброса бомб
  orbitShrinkPerSec: 2.3, // Сближение орбиты (~67 сек до ближней бомбардировки)
  assaultDiveRadius: 58, // Дистанция тяжёлого сброса бомб
  assaultDamage: 40, // Урон по базе при выходе на ближний сброс
  assaultFallbackFactor: 0.72, // Откат носителя на внешний контур после удара
  angularSpeedBase: 0.25, // Базовая угловая скорость орбиты (рад/сек)
  phase2SpeedMult: 1.32, // Ускорение во 2-й фазе
  phase3SpeedMult: 1.60, // Ускорение в финальной фазе

  // Тайминги цикла фаз (сек)
  shieldDurationP1: 4.0,
  shieldDurationP2: 3.3,
  shieldDurationP3: 2.4,
  telegraphDuration: 2.0,
  vulnerableDurationP1: 4.6,
  vulnerableDurationP2: 4.2,
  vulnerableDurationP3: 4.8,
  maxHitsPerWindowP12: 1, // В 1–2 фазе после 1 попадания босс сразу отстреливает ЛТЦ и закрывается
  maxHitsPerWindowP3: 2, // В финале (<=2 HP) створки клинит — можно добить дуплетом

  // Залп крылатых ракет с пилонов (+ фланговая дуга и скрытая ловушка во 2-3 фазах)
  salvoCountP1: 2,
  salvoSpreadRad: 0.28,
  salvoOuterSpreadRad: 0.24, // разведение прямых ракет во 2-3 фазах
  salvoFlankLaunchRad: 0.08, // стартовый угол фланговой ракеты
  salvoDecoySpreadRad: 0.46, // разведение ловушки на чистый сектор (не слипается с ракетой)
  salvoPylonOffsetPx: 14, // поперечный разнос точек пуска по крыльям
  salvoMissileSpeedMult: 0.94,
  flankOffsetRad: 0.48,
  flankManeuverDelaySec: 1.15,
  disguisedDecoySpeed: 38,
  phaseTransitionChaffCount: 2, // Дипольные ловушки при смене фазы

  // Локальные облака радиопомех РЭБ и форсажный бросок
  chaffCloudRadius: 54,
  chaffCloudDuration: 8.5,
  dashDuration: 1.35, // Длительность рывка на другой фланг при входе в 3-ю фазу (сек)
  dashAngularSpeedMult: 4.9, // Ускорение по дуге (~100 град за бросок)

  colors: {
    bodyCore: 0xfef08a,
    bodyBody: 0xf97316,
    shieldAmber: 0xf59e0b,
    telegraphRed: 0xef4444,
    vulnerableGreen: 0x4ade80,
    armorLit: 0xfacc15,
    armorDim: 0x334155,
    chaffAmber: 0xf59e0b,
  },
} as const;

type CarrierPhase = 'shielded' | 'telegraph' | 'vulnerable';

interface ChaffCloud {
  x: number;
  y: number;
  radius: number;
  age: number;
  duration: number;
  phase: number;
}

interface DashGhost {
  x: number;
  y: number;
  age: number;
}

let nextBossEntityId = 900000;

/**
 * Босс №1 (Волна 4): Тяжёлый ракетоносец «БУРЕВЕСТНИК»
 */
export function createCarrierBoss(): BossUnitModule {
  let bossTarget: GameTarget | null = null;
  let phase: CarrierPhase = 'shielded';
  let phaseTimer = 0;
  let orbitAngle = 0;
  let orbitRadius = GAME_CONFIG.radarRadius * CARRIER_BOSS_CONFIG.orbitRadiusStartFactor;
  let orbitDir: 1 | -1 = 1;
  let hitsInWindow = 0;
  let pulseTime = 0;
  let flareFlashTimer = 0;
  let dashTimer = 0;
  const chaffClouds: ChaffCloud[] = [];
  const dashTrail: DashGhost[] = [];

  const getArmorPhase = (): 1 | 2 | 3 => {
    const hp = bossTarget?.bossHp ?? CARRIER_BOSS_CONFIG.maxHp;
    if (hp <= CARRIER_BOSS_CONFIG.phase3HpThreshold) return 3;
    if (hp <= CARRIER_BOSS_CONFIG.phase2HpThreshold) return 2;
    return 1;
  };

  const dropChaffCloud = (x: number, y: number): void => {
    chaffClouds.push({
      x,
      y,
      radius: CARRIER_BOSS_CONFIG.chaffCloudRadius,
      age: 0,
      duration: CARRIER_BOSS_CONFIG.chaffCloudDuration,
      phase: Math.random() * Math.PI * 2,
    });
  };

  const syncPositionAndHeading = (): void => {
    if (!bossTarget) return;
    const { radarX, radarY } = GAME_CONFIG;
    bossTarget.x = radarX + Math.cos(orbitAngle) * orbitRadius;
    bossTarget.y = radarY + Math.sin(orbitAngle) * orbitRadius;

    // Касательный курс по орбите
    const armorPhase = getArmorPhase();
    const speedMult =
      dashTimer > 0
        ? CARRIER_BOSS_CONFIG.dashAngularSpeedMult
        : armorPhase === 3
          ? CARRIER_BOSS_CONFIG.phase3SpeedMult
          : armorPhase === 2
            ? CARRIER_BOSS_CONFIG.phase2SpeedMult
            : 1;
    const heading = orbitAngle + orbitDir * (Math.PI / 2);
    const tangentSpeed =
      orbitRadius * CARRIER_BOSS_CONFIG.angularSpeedBase * speedMult;

    bossTarget.headingRad = heading;
    bossTarget.targetHeadingRad = heading;
    bossTarget.speed = Math.round(tangentSpeed);
    bossTarget.vx = Math.cos(heading) * tangentSpeed;
    bossTarget.vy = Math.sin(heading) * tangentSpeed;

    let deg = Math.round(Phaser.Math.RadToDeg(heading));
    if (deg < 0) deg += 360;
    bossTarget.headingDeg = deg;
  };

  const enterPhase = (next: CarrierPhase): void => {
    phase = next;
    const armorPhase = getArmorPhase();
    if (next === 'shielded') {
      phaseTimer =
        armorPhase === 3
          ? CARRIER_BOSS_CONFIG.shieldDurationP3
          : armorPhase === 2
            ? CARRIER_BOSS_CONFIG.shieldDurationP2
            : CARRIER_BOSS_CONFIG.shieldDurationP1;
      hitsInWindow = 0;
      if (bossTarget) bossTarget.bossVulnerable = false;
    } else if (next === 'telegraph') {
      phaseTimer = CARRIER_BOSS_CONFIG.telegraphDuration;
      if (bossTarget) bossTarget.bossVulnerable = false;
    } else {
      phaseTimer =
        armorPhase === 3
          ? CARRIER_BOSS_CONFIG.vulnerableDurationP3
          : armorPhase === 2
            ? CARRIER_BOSS_CONFIG.vulnerableDurationP2
            : CARRIER_BOSS_CONFIG.vulnerableDurationP1;
      hitsInWindow = 0;
      if (bossTarget) bossTarget.bossVulnerable = true;
    }
  };

  const firePylonSalvo = (ctx: BossWaveContext): void => {
    if (!bossTarget) return;
    const armorPhase = getArmorPhase();
    const toBase = Math.atan2(
      GAME_CONFIG.radarY - bossTarget.y,
      GAME_CONFIG.radarX - bossTarget.x,
    );

    const perpX = -Math.sin(toBase);
    const perpY = Math.cos(toBase);
    const pylon = CARRIER_BOSS_CONFIG.salvoPylonOffsetPx;

    if (armorPhase === 1) {
      // Фаза 1: два прямых пуска веером с разных пилонов крыла
      const halfSpread = CARRIER_BOSS_CONFIG.salvoSpreadRad / 2;
      for (let i = 0; i < CARRIER_BOSS_CONFIG.salvoCountP1; i++) {
        const side = i === 0 ? -1 : 1;
        const offset = -halfSpread + i * CARRIER_BOSS_CONFIG.salvoSpreadRad;
        ctx.spawnMissileFrom(
          bossTarget.x + perpX * pylon * side,
          bossTarget.y + perpY * pylon * side,
          toBase + offset,
          CARRIER_BOSS_CONFIG.salvoMissileSpeedMult,
        );
      }
      return;
    }

    // Фазы 2 и 3: разведённый строй — 2 прямые + 1 фланговая (дугой) + 1 скрытая ловушка
    const outerSpread = CARRIER_BOSS_CONFIG.salvoOuterSpreadRad;
    ctx.spawnMissileFrom(
      bossTarget.x - perpX * pylon,
      bossTarget.y - perpY * pylon,
      toBase - outerSpread,
      CARRIER_BOSS_CONFIG.salvoMissileSpeedMult,
    );
    ctx.spawnMissileFrom(
      bossTarget.x + perpX * pylon,
      bossTarget.y + perpY * pylon,
      toBase + outerSpread,
      CARRIER_BOSS_CONFIG.salvoMissileSpeedMult,
    );
    ctx.spawnMissileFrom(
      bossTarget.x + perpX * (pylon * 0.4) * orbitDir,
      bossTarget.y + perpY * (pylon * 0.4) * orbitDir,
      toBase + orbitDir * CARRIER_BOSS_CONFIG.salvoFlankLaunchRad,
      CARRIER_BOSS_CONFIG.salvoMissileSpeedMult,
      {
        maneuvering: true,
        flankOffsetRad: orbitDir * CARRIER_BOSS_CONFIG.flankOffsetRad,
        maneuverDelaySec: CARRIER_BOSS_CONFIG.flankManeuverDelaySec,
      },
    );
    ctx.spawnDecoyFrom(
      bossTarget.x - perpX * (pylon * 1.45) * orbitDir,
      bossTarget.y - perpY * (pylon * 1.45) * orbitDir,
      toBase - orbitDir * CARRIER_BOSS_CONFIG.salvoDecoySpreadRad,
      CARRIER_BOSS_CONFIG.disguisedDecoySpeed,
    );
  };

  const spawn = (): GameTarget => {
    orbitAngle = Phaser.Math.FloatBetween(0, Math.PI * 2);
    orbitDir = Math.random() < 0.5 ? 1 : -1;
    orbitRadius = GAME_CONFIG.radarRadius * CARRIER_BOSS_CONFIG.orbitRadiusStartFactor;
    pulseTime = 0;
    flareFlashTimer = 0;
    dashTimer = 0;
    chaffClouds.length = 0;
    dashTrail.length = 0;
    hitsInWindow = 0;

    bossTarget = {
      id: nextBossEntityId++,
      type: 'boss',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      speed: 36,
      headingDeg: 0,
      headingRad: 0,
      targetHeadingRad: 0,
      turnRate: 0,
      signal: 98,
      alpha: 1.0,
      isScanned: true,
      isBoss: true,
      bossId: CARRIER_BOSS_CONFIG.id,
      bossHp: CARRIER_BOSS_CONFIG.maxHp,
      bossMaxHp: CARRIER_BOSS_CONFIG.maxHp,
      bossVulnerable: false,
    };

    enterPhase('shielded');
    syncPositionAndHeading();
    return bossTarget;
  };

  const update = (dt: number, ctx: BossWaveContext): void => {
    if (!bossTarget) return;
    pulseTime += dt;
    if (flareFlashTimer > 0) {
      flareFlashTimer = Math.max(0, flareFlashTimer - dt);
    }

    // Старение и очистка локальных облаков помех РЭБ и следа форсажа
    for (let i = chaffClouds.length - 1; i >= 0; i--) {
      chaffClouds[i].age += dt;
      if (chaffClouds[i].age >= chaffClouds[i].duration) {
        chaffClouds.splice(i, 1);
      }
    }
    for (let i = dashTrail.length - 1; i >= 0; i--) {
      dashTrail[i].age += dt;
      if (dashTrail[i].age >= 0.9) {
        dashTrail.splice(i, 1);
      }
    }

    const armorPhase = getArmorPhase();
    const isDashing = dashTimer > 0;
    if (isDashing) {
      dashTimer = Math.max(0, dashTimer - dt);
      dashTrail.push({ x: bossTarget.x, y: bossTarget.y, age: 0 });
    }

    const speedMult = isDashing
      ? CARRIER_BOSS_CONFIG.dashAngularSpeedMult
      : armorPhase === 3
        ? CARRIER_BOSS_CONFIG.phase3SpeedMult
        : armorPhase === 2
          ? CARRIER_BOSS_CONFIG.phase2SpeedMult
          : 1;
    orbitAngle += orbitDir * CARRIER_BOSS_CONFIG.angularSpeedBase * speedMult * dt;
    if (!isDashing) {
      orbitRadius = Math.max(
        GAME_CONFIG.radarRadius * CARRIER_BOSS_CONFIG.orbitRadiusMinFactor,
        orbitRadius - CARRIER_BOSS_CONFIG.orbitShrinkPerSec * speedMult * dt,
      );
    }
    syncPositionAndHeading();

    // Проверка выхода носителя слишком близко к базе
    if (orbitRadius <= CARRIER_BOSS_CONFIG.assaultDiveRadius) {
      ctx.onBaseDamage(
        CARRIER_BOSS_CONFIG.assaultDamage,
        `[ПРОРЫВ!] «БУРЕВЕСТНИК» СБРОСИЛ АВИАБОМБУ! (-${CARRIER_BOSS_CONFIG.assaultDamage} HP)`,
      );
      orbitRadius = GAME_CONFIG.radarRadius * CARRIER_BOSS_CONFIG.assaultFallbackFactor;
      syncPositionAndHeading();
    }

    if (isDashing) return;

    phaseTimer -= dt;
    if (phaseTimer <= 0) {
      if (phase === 'shielded') {
        enterPhase('telegraph');
        ctx.onWarningPing();
        ctx.onAlert(
          '[СУО] «БУРЕВЕСТНИК» ОТКРЫВАЕТ БОМБООТСЕК — ГОТОВЬТЕ ПЕРЕХВАТ!',
          '#fbbf24',
        );
      } else if (phase === 'telegraph') {
        firePylonSalvo(ctx);
        enterPhase('vulnerable');
        ctx.onAlert(
          '[ОКНО!] ЗАЩИТА ЛТЦ СНЯТА — БЕЙТЕ ПО НОСИТЕЛЮ!',
          '#4ade80',
        );
      } else {
        enterPhase('shielded');
        ctx.onAlert(
          '[ЗАЩИТА] НОСИТЕЛЬ ЗАКРЫЛ СТВОРКИ И ВКЛЮЧИЛ ЛТЦ!',
          '#f59e0b',
        );
      }
    }
  };

  const onHit = (
    target: GameTarget,
    ctx: BossWaveContext,
    ignoreShield = false,
  ): BossHitResult => {
    if (!bossTarget || target.id !== bossTarget.id) {
      return { blocked: true, killed: false, remainingHp: 0, maxHp: CARRIER_BOSS_CONFIG.maxHp };
    }

    const maxHp = bossTarget.bossMaxHp ?? CARRIER_BOSS_CONFIG.maxHp;
    const currentHp = bossTarget.bossHp ?? maxHp;

    if (!ignoreShield && !bossTarget.bossVulnerable) {
      flareFlashTimer = 0.55;
      return {
        blocked: true,
        killed: false,
        remainingHp: currentHp,
        maxHp,
        feedback: '[ЛТЦ / РЭБ!] РАКЕТА УВЕДЕНА ЛОВУШКАМИ — БЕЙТЕ ПОСЛЕ ЗАЛПА!',
      };
    }

    const nextHp = Math.max(0, currentHp - 1);
    bossTarget.bossHp = nextHp;
    hitsInWindow++;

    if (nextHp <= 0) {
      return {
        blocked: false,
        killed: true,
        remainingHp: 0,
        maxHp,
      };
    }

    const hitPhase2Threshold =
      currentHp > CARRIER_BOSS_CONFIG.phase2HpThreshold &&
      nextHp <= CARRIER_BOSS_CONFIG.phase2HpThreshold;
    const hitPhase3Threshold =
      currentHp > CARRIER_BOSS_CONFIG.phase3HpThreshold &&
      nextHp <= CARRIER_BOSS_CONFIG.phase3HpThreshold;

    if (hitPhase2Threshold || hitPhase3Threshold) {
      // Локальное облако помех в точке пробития + сброс диполей и разворот
      dropChaffCloud(bossTarget.x, bossTarget.y);
      orbitDir = orbitDir === 1 ? -1 : 1;
      flareFlashTimer = 0.55;
      const toBase = Math.atan2(
        GAME_CONFIG.radarY - bossTarget.y,
        GAME_CONFIG.radarX - bossTarget.x,
      );
      for (let i = 0; i < CARRIER_BOSS_CONFIG.phaseTransitionChaffCount; i++) {
        const spread = i === 0 ? -0.75 : 0.75;
        ctx.spawnDecoyFrom(bossTarget.x, bossTarget.y, toBase + spread, 34);
      }

      if (hitPhase3Threshold) {
        // Форсажный бросок на другой фланг со срывом захвата игрока
        dashTimer = CARRIER_BOSS_CONFIG.dashDuration;
        ctx.onDropSelection?.(bossTarget);
        ctx.onAlert(
          '[ФОРСАЖ!] «БУРЕВЕСТНИК» СБРОСИЛ ПОМЕХИ И РВАНУЛ НА ДРУГОЙ ФЛАНГ!',
          '#f97316',
        );
      } else {
        ctx.onAlert(
          '[ПОМЕХИ!] «БУРЕВЕСТНИК» ВЫБРОСИЛ ОБЛАКО РЭБ И СМЕНИЛ КУРС!',
          '#f97316',
        );
      }
      enterPhase('shielded');
    } else if (!ignoreShield) {
      const maxHitsThisWindow =
        getArmorPhase() === 3
          ? CARRIER_BOSS_CONFIG.maxHitsPerWindowP3
          : CARRIER_BOSS_CONFIG.maxHitsPerWindowP12;
      if (hitsInWindow >= maxHitsThisWindow) {
        flareFlashTimer = 0.5;
        enterPhase('shielded');
      }
    }

    return {
      blocked: false,
      killed: false,
      remainingHp: nextHp,
      maxHp,
    };
  };

  const onPushBack = (): void => {
    orbitRadius = Math.max(
      orbitRadius,
      GAME_CONFIG.dangerCloseRadius + 32,
    );
    syncPositionAndHeading();
  };

  const isPointObscured = (px: number, py: number): boolean => {
    for (const cloud of chaffClouds) {
      if (Math.hypot(px - cloud.x, py - cloud.y) <= cloud.radius) {
        return true;
      }
    }
    return false;
  };

  const clearHazards = (): void => {
    chaffClouds.length = 0;
  };

  const render = (graphics: Phaser.GameObjects.Graphics): void => {
    const { colors } = CARRIER_BOSS_CONFIG;

    // 0. Локальные облака радиопомех РЭБ от сброшенных контейнеров
    for (const cloud of chaffClouds) {
      const fade = Math.max(0, 1 - cloud.age / cloud.duration);
      const pulse = 0.65 + 0.35 * Math.sin(pulseTime * 9 + cloud.phase);
      const alpha = fade * pulse;

      graphics.fillStyle(colors.chaffAmber, alpha * 0.10);
      graphics.fillCircle(cloud.x, cloud.y, cloud.radius);

      graphics.lineStyle(1.2, colors.chaffAmber, alpha * 0.42);
      graphics.strokeCircle(cloud.x, cloud.y, cloud.radius);
      graphics.lineStyle(1, 0xfef08a, alpha * 0.25);
      graphics.strokeCircle(cloud.x, cloud.y, cloud.radius * 0.62);

      // Мерцающие пиксели радиошума внутри облака
      for (let s = 0; s < 6; s++) {
        const a = cloud.phase + s * 1.05 + pulseTime * (s % 2 === 0 ? 1.4 : -1.1);
        const r = cloud.radius * (0.25 + ((s * 0.23) % 0.65));
        graphics.fillStyle(0xfef08a, alpha * 0.48);
        graphics.fillRect(
          cloud.x + Math.cos(a) * r - 1,
          cloud.y + Math.sin(a) * r - 1,
          2,
          2,
        );
      }
    }

    // След реактивного форсажа при броске по орбите
    for (const ghost of dashTrail) {
      const a = Math.max(0, 1 - ghost.age / 0.9);
      graphics.fillStyle(colors.bodyBody, a * 0.42);
      graphics.fillCircle(ghost.x, ghost.y, 4.5 * a + 1.5);
    }

    if (!bossTarget) return;
    const { x, y, headingRad } = bossTarget;
    const alpha = Math.max(0.45, bossTarget.alpha);
    const maxHp = bossTarget.bossMaxHp ?? CARRIER_BOSS_CONFIG.maxHp;
    const hp = bossTarget.bossHp ?? maxHp;

    // 1. Внешний контур состояния (щит ЛТЦ / телеграф пуска / окно уязвимости)
    if (phase === 'shielded') {
      const pulse = 0.55 + 0.25 * Math.sin(pulseTime * 5);
      graphics.lineStyle(1.8, colors.shieldAmber, pulse);
      graphics.strokeCircle(x, y, 16);

      if (flareFlashTimer > 0) {
        const fAlpha = Math.min(1, flareFlashTimer * 2);
        graphics.lineStyle(2.4, 0xfef08a, fAlpha);
        graphics.strokeCircle(x, y, 24 - flareFlashTimer * 12);

        // Двойной отстрел хвостовых тепловых ловушек (ЛТЦ)
        const rearAngle = headingRad + Math.PI;
        const flareDist = (0.55 - flareFlashTimer) * 34 + 8;
        for (const side of [-0.45, 0.45]) {
          const fx = x + Math.cos(rearAngle + side) * flareDist;
          const fy = y + Math.sin(rearAngle + side) * flareDist;
          graphics.fillStyle(0xfef08a, fAlpha * 0.95);
          graphics.fillCircle(fx, fy, 2.2);
          graphics.lineStyle(1.1, colors.shieldAmber, fAlpha * 0.65);
          graphics.lineBetween(x, y, fx, fy);
        }
      }
    } else if (phase === 'telegraph') {
      const warnPulse = 0.55 + 0.45 * Math.sin(pulseTime * 16);
      graphics.lineStyle(2.2, colors.telegraphRed, warnPulse);
      graphics.strokeCircle(x, y, 18 + Math.sin(pulseTime * 10) * 2);

      // Линия наведения залпа к базе
      graphics.lineStyle(1.3, colors.telegraphRed, 0.55 * warnPulse);
      graphics.lineBetween(x, y, GAME_CONFIG.radarX, GAME_CONFIG.radarY);
    } else {
      // УЯЗВИМ: яркий зелёно-золотой маркер открытых створок
      const openPulse = 0.65 + 0.35 * Math.sin(pulseTime * 14);
      graphics.lineStyle(2.2, colors.vulnerableGreen, openPulse);
      graphics.strokeCircle(x, y, 17);
      const b = 12;
      graphics.lineStyle(1.8, 0xfef08a, openPulse);
      graphics.lineBetween(x - b, y, x - 6, y);
      graphics.lineBetween(x + 6, y, x + b, y);
      graphics.lineBetween(x, y - b, x, y - 6);
      graphics.lineBetween(x, y + 6, x, y + b);
    }

    // 2. Сегментная дуга брони вокруг босса (по числу HP)
    const arcRadius = 21;
    const gap = 0.24;
    const step = (Math.PI * 2) / maxHp;
    for (let i = 0; i < maxHp; i++) {
      const a0 = -Math.PI / 2 + i * step + gap / 2;
      const a1 = -Math.PI / 2 + (i + 1) * step - gap / 2;
      const isLit = i < hp;
      graphics.lineStyle(
        isLit ? 2.6 : 1.4,
        isLit ? colors.armorLit : colors.armorDim,
        isLit ? 0.92 : 0.45,
      );
      graphics.beginPath();
      graphics.arc(x, y, arcRadius, a0, a1, false);
      graphics.strokePath();
    }

    // 3. Крупный треугольный силуэт тяжёлого ракетоносца по курсу
    const noseDist = 10.5;
    const wingDist = 9.0;
    const cos = Math.cos(headingRad);
    const sin = Math.sin(headingRad);
    const leftAngle = headingRad + 2.35;
    const rightAngle = headingRad - 2.35;

    const nx = x + cos * noseDist;
    const ny = y + sin * noseDist;
    const lx = x + Math.cos(leftAngle) * wingDist;
    const ly = y + Math.sin(leftAngle) * wingDist;
    const rx = x + Math.cos(rightAngle) * wingDist;
    const ry = y + Math.sin(rightAngle) * wingDist;

    graphics.fillStyle(colors.bodyBody, alpha * 0.4);
    graphics.fillCircle(x, y, 13);

    graphics.fillStyle(colors.bodyBody, alpha * 0.95);
    graphics.fillTriangle(nx, ny, lx, ly, rx, ry);

    graphics.fillStyle(colors.bodyCore, alpha);
    graphics.fillCircle(x, y, 3.2);
  };

  const getStatus = (): BossStatusInfo | null => {
    if (!bossTarget) return null;
    const maxHp = bossTarget.bossMaxHp ?? CARRIER_BOSS_CONFIG.maxHp;
    const hp = bossTarget.bossHp ?? maxHp;
    const phaseNote =
      dashTimer > 0
        ? 'ФОРСАЖНЫЙ МАНЁВР НА ДРУГОЙ ФЛАНГ!'
        : phase === 'vulnerable'
          ? 'СТВОРКИ ОТКРЫТЫ — БЕЙТЕ ПЕРЕХВАТЧИКОМ!'
          : phase === 'telegraph'
            ? 'ПОДГОТОВКА РАКЕТНОГО ЗАЛПА...'
            : 'ЗАЩИТА ЛТЦ АКТИВНА — ЖДИТЕ ЗАЛПА';
    return {
      id: CARRIER_BOSS_CONFIG.id,
      title: CARRIER_BOSS_CONFIG.title,
      shortLabel: CARRIER_BOSS_CONFIG.shortLabel,
      subtitle: phaseNote,
      hp,
      maxHp,
      vulnerable: Boolean(bossTarget.bossVulnerable),
    };
  };

  const reset = (): void => {
    bossTarget = null;
    phase = 'shielded';
    phaseTimer = 0;
    hitsInWindow = 0;
    flareFlashTimer = 0;
    dashTimer = 0;
    chaffClouds.length = 0;
    dashTrail.length = 0;
  };

  return {
    id: CARRIER_BOSS_CONFIG.id,
    title: CARRIER_BOSS_CONFIG.title,
    shortLabel: CARRIER_BOSS_CONFIG.shortLabel,
    subtitle: CARRIER_BOSS_CONFIG.subtitle,
    spawn,
    update,
    onHit,
    onPushBack,
    isPointObscured,
    clearHazards,
    render,
    getStatus,
    reset,
  };
}
