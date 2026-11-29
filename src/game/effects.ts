import Phaser from 'phaser';
import { GAME_CONFIG } from './gameConfig';

/**
 * Конфигурация эффектов детонации, вспышек и ударных волн
 */
export const EXPLOSION_CONFIG = {
  flashDuration: 0.35, // быстрая вспышка люминофора (сек)
  waveDuration: 0.55, // время пробега ударной волны до края радара (сек)
  initialWaveRadius: 4, // стартовый радиус кольца волны (px)
  maxWaveRadiusFactor: 1.05, // коэффициент радиуса волны относительно radarRadius (~278 px)

  // Масштабы и яркость слоёв вспышки (множители относительно blipRadius)
  baseRadiusFactor: 2.3, // базовый размер ядра взрыва (~9.2 px при blipRadius = 4)
  haloRadiusFactor: 2.2, // внешний мягкий ореол (~20.2 px)
  haloAlphaFactor: 0.25,
  midRadiusFactor: 1.4, // промежуточная зона (~12.8 px)
  midAlphaFactor: 0.55,
  coreRadiusFactor: 1.0, // яркое ядро (~9.2 px)
  coreAlphaFactor: 0.95,

  // Параметры кольца ударной волны
  waveMaxAlpha: 0.85,
  waveLineWidthEarly: 2,
  waveLineWidthLate: 1,
  waveEarlyThreshold: 0.3, // доля времени, пока фронт волны имеет толщину 2px

  // Боевой распад цели: вторичные обломки и облако радарного «снега»
  debrisBlipCountMin: 2, // число вторичных ЭПР-отметок крупных обломков
  debrisBlipCountMax: 3,
  debrisBlipRadiusMin: 1.7,
  debrisBlipRadiusMax: 2.3,
  debrisBlipHaloFactor: 2.2,
  debrisBlipSpeedMin: 7, // медленный дрейф обломков в воздухе (px/с)
  debrisBlipSpeedMax: 17,
  debrisBlipLifeMin: 1.25, // долгое затухание на люминофоре (сек)
  debrisBlipLifeMax: 1.7,
  debrisBlipMaxAlpha: 0.44,

  clutterSpeckCount: 7, // мелкие точки радарного «снега» в облаке
  clutterSpreadMin: 5,
  clutterSpreadMax: 20,
  clutterSpeedMin: 4,
  clutterSpeedMax: 13,
  clutterLifeMin: 0.95,
  clutterLifeMax: 1.45,
  clutterMaxAlpha: 0.48,
  clutterSizeMin: 1.0,
  clutterSizeMax: 1.5,

  // Ложная цель / ЭМИ: помеховый распад электронного сигнала
  decoyTickCount: 7, // число статических микро-помех (штрихи и точки)
  decoySpreadMin: 8,
  decoySpreadMax: 22,
  decoyDriftSpeedMax: 9,
  decoyLifeMin: 0.62, // переживает вспышку, чтобы чётко читаться после неё
  decoyLifeMax: 0.88,
  decoyMaxAlpha: 0.62,
  decoyBarMinW: 3.5,
  decoyBarMaxW: 7.5,
  decoyBarH: 1.2,

  cloudDragRate: 2.6, // быстрое затухание инерции (облако остаётся компактным)
  flickerFreqHz: 18, // лёгкое мерцание слабого радиоотражения на ЭЛТ
  edgeMargin: 3, // отступ от края экрана радара (px)
} as const;

type ResidueKind = 'blip' | 'speck' | 'static_bar';

/**
 * Элемент остаточного радиолокационного следа (обломок, «снег» или срыв сигнала)
 */
export interface ExplosionResidue {
  kind: ResidueKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  size: number; // радиус для blip/speck или ширина штриха для static_bar
  phase: number; // индивидуальная фаза мерцания ЭЛТ
}

/**
 * Описание эффекта детонации / взрыва на радаре
 */
export interface ExplosionEffect {
  x: number;
  y: number;
  age: number; // время жизни в секундах
  flashDuration: number; // длительность яркой вспышки
  hasShockwave: boolean; // наличие кольца взрывной волны (false для ловушек)
  waveRadius: number; // текущий радиус волны
  maxWaveRadius: number; // предел распространения волны
  waveDuration: number; // длительность жизни волны
  maxLife: number; // суммарное время жизни эффекта с учётом остаточного облака
  residues: ExplosionResidue[];
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function createCombatDebrisCloud(x: number, y: number): ExplosionResidue[] {
  const residues: ExplosionResidue[] = [];

  // 1. 2-3 блеклые вторичные отметки крупных обломков (асимметричный медленный дрейф)
  const blipCount = Phaser.Math.Between(
    EXPLOSION_CONFIG.debrisBlipCountMin,
    EXPLOSION_CONFIG.debrisBlipCountMax,
  );
  const clusterAxis = Math.random() * Math.PI * 2;
  for (let i = 0; i < blipCount; i++) {
    const angle = clusterAxis + randomBetween(-1.35, 1.35);
    const offset = randomBetween(2, 6);
    const speed = randomBetween(
      EXPLOSION_CONFIG.debrisBlipSpeedMin,
      EXPLOSION_CONFIG.debrisBlipSpeedMax,
    );
    residues.push({
      kind: 'blip',
      x: x + Math.cos(angle) * offset,
      y: y + Math.sin(angle) * offset,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: randomBetween(
        EXPLOSION_CONFIG.debrisBlipLifeMin,
        EXPLOSION_CONFIG.debrisBlipLifeMax,
      ),
      size: randomBetween(
        EXPLOSION_CONFIG.debrisBlipRadiusMin,
        EXPLOSION_CONFIG.debrisBlipRadiusMax,
      ),
      phase: Math.random() * Math.PI * 2,
    });
  }

  // 2. Неровное облачко мелкого радарного «снега» вокруг точки перехвата
  for (let i = 0; i < EXPLOSION_CONFIG.clutterSpeckCount; i++) {
    const angle = Math.random() * Math.PI * 2;
    const dist = randomBetween(
      EXPLOSION_CONFIG.clutterSpreadMin,
      EXPLOSION_CONFIG.clutterSpreadMax,
    );
    const speed = randomBetween(
      EXPLOSION_CONFIG.clutterSpeedMin,
      EXPLOSION_CONFIG.clutterSpeedMax,
    );
    residues.push({
      kind: 'speck',
      x: x + Math.cos(angle) * dist,
      y: y + Math.sin(angle) * dist,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: randomBetween(
        EXPLOSION_CONFIG.clutterLifeMin,
        EXPLOSION_CONFIG.clutterLifeMax,
      ),
      size: randomBetween(
        EXPLOSION_CONFIG.clutterSizeMin,
        EXPLOSION_CONFIG.clutterSizeMax,
      ),
      phase: Math.random() * Math.PI * 2,
    });
  }

  return residues;
}

function createDecoySignalScatter(x: number, y: number): ExplosionResidue[] {
  const residues: ExplosionResidue[] = [];

  for (let i = 0; i < EXPLOSION_CONFIG.decoyTickCount; i++) {
    const angle = Math.random() * Math.PI * 2;
    const dist = randomBetween(
      EXPLOSION_CONFIG.decoySpreadMin,
      EXPLOSION_CONFIG.decoySpreadMax,
    );
    const speed = randomBetween(1, EXPLOSION_CONFIG.decoyDriftSpeedMax);
    const isBar = i < 4;

    residues.push({
      kind: isBar ? 'static_bar' : 'speck',
      x: x + Math.cos(angle) * dist,
      y: y + Math.sin(angle) * dist,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed * 0.45,
      life: randomBetween(
        EXPLOSION_CONFIG.decoyLifeMin,
        EXPLOSION_CONFIG.decoyLifeMax,
      ),
      size: isBar
        ? randomBetween(EXPLOSION_CONFIG.decoyBarMinW, EXPLOSION_CONFIG.decoyBarMaxW)
        : randomBetween(1.1, 1.5),
      phase: Math.random() * Math.PI * 2,
    });
  }

  return residues;
}

/**
 * Создание эффекта взрыва в точке поражения цели
 * @param x координата X на экране
 * @param y координата Y на экране
 * @param hasShockwave распространяется ли ударная волна (false для ловушки)
 */
export function createExplosion(
  x: number,
  y: number,
  hasShockwave: boolean,
): ExplosionEffect {
  const residues = hasShockwave
    ? createCombatDebrisCloud(x, y)
    : createDecoySignalScatter(x, y);

  let maxLife: number = hasShockwave
    ? EXPLOSION_CONFIG.waveDuration
    : EXPLOSION_CONFIG.flashDuration;
  for (const r of residues) {
    if (r.life > maxLife) maxLife = r.life;
  }

  return {
    x,
    y,
    age: 0,
    flashDuration: EXPLOSION_CONFIG.flashDuration,
    hasShockwave,
    waveRadius: EXPLOSION_CONFIG.initialWaveRadius,
    maxWaveRadius: GAME_CONFIG.radarRadius * EXPLOSION_CONFIG.maxWaveRadiusFactor,
    waveDuration: EXPLOSION_CONFIG.waveDuration,
    maxLife,
    residues,
  };
}

/**
 * Обновление физики и времени жизни эффектов взрыва
 */
export function updateExplosions(
  explosions: ExplosionEffect[],
  dt: number,
): void {
  const dragMultiplier = Math.max(0, 1 - EXPLOSION_CONFIG.cloudDragRate * dt);

  for (let i = explosions.length - 1; i >= 0; i--) {
    const exp = explosions[i];
    exp.age += dt;

    if (exp.hasShockwave) {
      const progress = Math.min(1, exp.age / exp.waveDuration);
      exp.waveRadius =
        EXPLOSION_CONFIG.initialWaveRadius +
        (exp.maxWaveRadius - EXPLOSION_CONFIG.initialWaveRadius) * progress;
    }

    for (const r of exp.residues) {
      if (exp.age >= r.life) continue;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.vx *= dragMultiplier;
      r.vy *= dragMultiplier;
    }

    // Завершение эффекта
    if (exp.age >= exp.maxLife) {
      explosions.splice(i, 1);
    }
  }
}

/**
 * Отрисовка взрывов, облака обломков/помех и ударных волн на холсте радара (CRT Canvas 2D)
 */
export function renderExplosions(
  graphics: Phaser.GameObjects.Graphics,
  explosions: ExplosionEffect[],
): void {
  const { colors, blipRadius, radarX, radarY, radarRadius } = GAME_CONFIG;
  const maxDist = radarRadius - EXPLOSION_CONFIG.edgeMargin;

  for (const exp of explosions) {
    // 1. Яркое и мягкое пятно света (вспышка люминофора)
    if (exp.age < exp.flashDuration) {
      const flashAlpha = 1 - exp.age / exp.flashDuration;

      // Базовый размер вспышки
      const baseRadius = blipRadius * EXPLOSION_CONFIG.baseRadiusFactor;

      // Внешний мягкий ореол, плавно уходящий в гамму радара
      graphics.fillStyle(colors.blipHalo, flashAlpha * EXPLOSION_CONFIG.haloAlphaFactor);
      graphics.fillCircle(exp.x, exp.y, baseRadius * EXPLOSION_CONFIG.haloRadiusFactor);

      // Средняя переходная зона вспышки
      graphics.fillStyle(colors.blipHalo, flashAlpha * EXPLOSION_CONFIG.midAlphaFactor);
      graphics.fillCircle(exp.x, exp.y, baseRadius * EXPLOSION_CONFIG.midRadiusFactor);

      // Яркое белое / салатовое ядро взрыва
      graphics.fillStyle(colors.blipCore, flashAlpha * EXPLOSION_CONFIG.coreAlphaFactor);
      graphics.fillCircle(exp.x, exp.y, baseRadius * EXPLOSION_CONFIG.coreRadiusFactor);
    }

    // 2. Остаточный радиолокационный след (облако обломков или срыв помех ловушки)
    for (const r of exp.residues) {
      if (exp.age >= r.life) continue;
      if (Math.hypot(r.x - radarX, r.y - radarY) >= maxDist) continue;

      const lifeLeft = 1 - exp.age / r.life;
      const flicker =
        0.72 +
        0.28 *
          Math.sin(exp.age * EXPLOSION_CONFIG.flickerFreqHz + r.phase);

      if (r.kind === 'blip') {
        const alpha = EXPLOSION_CONFIG.debrisBlipMaxAlpha * lifeLeft * flicker;
        if (alpha <= 0.02) continue;

        graphics.fillStyle(colors.blipHalo, alpha * 0.4);
        graphics.fillCircle(r.x, r.y, r.size * EXPLOSION_CONFIG.debrisBlipHaloFactor);

        graphics.fillStyle(colors.blipCore, alpha);
        graphics.fillCircle(r.x, r.y, r.size);
      } else if (r.kind === 'static_bar') {
        const alpha = EXPLOSION_CONFIG.decoyMaxAlpha * lifeLeft * flicker;
        if (alpha <= 0.02) continue;

        // Горизонтальный штрих радиосрыва как на ЭЛТ-экране
        const jitterX = Math.sin(exp.age * 42 + r.phase) * 1.4;
        graphics.fillStyle(colors.beam, alpha);
        graphics.fillRect(
          r.x - r.size / 2 + jitterX,
          r.y - EXPLOSION_CONFIG.decoyBarH / 2,
          r.size,
          EXPLOSION_CONFIG.decoyBarH,
        );
      } else {
        const baseAlpha = exp.hasShockwave
          ? EXPLOSION_CONFIG.clutterMaxAlpha
          : EXPLOSION_CONFIG.decoyMaxAlpha;
        const alpha = baseAlpha * lifeLeft * flicker;
        if (alpha <= 0.02) continue;

        graphics.fillStyle(colors.blipHalo, alpha * 0.85);
        graphics.fillCircle(r.x, r.y, r.size);
      }
    }

    // 3. Кольцо ударной волны (только для ракет и кораблей)
    if (exp.hasShockwave && exp.age < exp.waveDuration) {
      const waveProgress = exp.age / exp.waveDuration;
      // Волна плавно истончается и растворяется по мере приближения к краю радара
      const waveAlpha = Math.max(0, (1 - waveProgress) * EXPLOSION_CONFIG.waveMaxAlpha);
      const lineWidth = waveProgress < EXPLOSION_CONFIG.waveEarlyThreshold
        ? EXPLOSION_CONFIG.waveLineWidthEarly
        : EXPLOSION_CONFIG.waveLineWidthLate;

      graphics.lineStyle(lineWidth, colors.beam, waveAlpha);
      graphics.strokeCircle(exp.x, exp.y, exp.waveRadius);
    }
  }
}
