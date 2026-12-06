import Phaser from 'phaser';
import { GAME_CONFIG, type GameTarget } from './gameConfig';
import {
  renderExplosions,
  type ExplosionEffect,
} from './effects';
import {
  renderInterceptors,
  type InterceptorUnit,
  type SweeperDroneManager,
  type DogfightRescueManager,
  type BarrageSalvoManager,
  type JammerAircraftManager,
  type TerrainHuggerManager,
  type SupersonicReconManager,
  type WeatherFrontManager,
  type BossWaveManager,
} from './units';
import {
  type ActiveWaveModifier,
  isPointInBlindSector,
  isOutsideLowHorizon,
  WAVE_MODIFIERS_CONFIG,
} from './waveModifiers';

/**
 * Стадия ненавязчивой экранной подсказки СУО на куполе радара
 */
export type OnboardingStage = 'none' | 'acquire';

/**
 * Параметры экранного целеуказателя СУО для первых секунд сессии
 */
const RADAR_ONBOARDING_CONFIG = {
  ringMinRadius: 10, // минимальный радиус сходящейся воронки (px)
  ringMaxRadius: 28, // стартовый радиус воронки (px)
  ringPeriodSec: 1.15, // период одного сходящегося импульса (сек)
  reticleInner: 12, // внутренний край 4 направляющих рисок (px)
  reticleOuter: 18, // внешний край 4 направляющих рисок (px)
  elbowOffset: 16, // вылет наклонного колена выноски (px)
  shelfLength: 92, // минимальная ширина горизонтальной полки выноски (px)
  acquireText: '▸ ЗАХВАТ ЦЕЛИ',
} as const;

/**
 * Данные текущего кадра для отрисовки динамических объектов радара
 */
export interface RadarRenderData {
  baseFlashTimer: number;
  targets: GameTarget[];
  selectedTarget: GameTarget | null;
  isScanning: boolean;
  scanningTarget: GameTarget | null;
  timeNow: number;
  interceptors: readonly InterceptorUnit[];
  explosions: ExplosionEffect[];
  sweeperDrone?: SweeperDroneManager;
  dogfightRescue?: DogfightRescueManager;
  barrageSalvo?: BarrageSalvoManager;
  jammerAircraft?: JammerAircraftManager;
  terrainHugger?: TerrainHuggerManager;
  supersonicRecon?: SupersonicReconManager;
  weatherFront?: WeatherFrontManager;
  bossManager?: BossWaveManager;
  waveModifier?: ActiveWaveModifier | null;
  abilityPulseProgress?: number | null;
  abilityStasisActive?: boolean;
  abilityEmpProgress?: number | null;
  abilityDomeRemaining?: number;
  warningArc?: { angle: number; phase: 'warning' | 'active' } | null;
  onboardingStage?: OnboardingStage;
}

/**
 * Интерфейс управления рендером и развёрткой луча радара
 */
export interface RadarRender {
  staticGraphics: Phaser.GameObjects.Graphics;
  dynamicGraphics: Phaser.GameObjects.Graphics;
  readonly beamAngle: number;
  readonly beamDirection: 1 | -1;
  readonly currentBeamSpeed: number;
  reset: () => void;
  setWaveSpeed: (
    wave: number,
    modifier?: {
      direction?: 1 | -1;
      speedMultiplier?: number;
      beamGlitch?: boolean;
    } | null,
  ) => void;
  getDisplayPosition: (
    target: GameTarget,
    modifier?: ActiveWaveModifier | null,
  ) => { x: number; y: number };
  updateBeam: (dt: number, targets?: GameTarget[]) => void;
  renderStaticGrid: () => void;
  renderDynamic: (data: RadarRenderData) => void;
  setVisible: (visible: boolean) => void;
}

/**
 * Опции конфигурации и коллбэков рендера радара
 */
export interface RadarRenderOptions {
  onTargetSwept?: (target: GameTarget) => void;
}

/**
 * Описание микро-помехи / тепловой засветки люминофора ЭЛТ
 */
interface CrtNoiseSpeck {
  x: number;
  y: number;
  age: number;
  maxLife: number;
  size: number;
  maxAlpha: number;
}

/**
 * Затухающий след прошлого положения цели от предыдущего прохода луча
 */
interface PhosphorEcho {
  x: number;
  y: number;
  age: number;
}

/**
 * Описание редкого дальнего отблеска ПВО за радиогоризонтом («зарницы» на кромке ЭЛТ)
 */
interface HorizonFlash {
  angle: number;
  span: number;
  age: number;
  maxLife: number;
  maxAlpha: number;
  hasEcho: boolean;
}

const HORIZON_FLASH_CONFIG = {
  minIntervalSec: 4.5, // минимальная пауза между зарницами (сек)
  maxIntervalSec: 10.5, // максимальная пауза между зарницами (сек)
  lifeMinSec: 0.34, // минимальная длительность отблеска (сек)
  lifeMaxSec: 0.50, // максимальная длительность отблеска (сек)
  arcSpanMinRad: 0.16, // минимальный угловой размах зарева (рад)
  arcSpanMaxRad: 0.30, // максимальный угловой размах зарева (рад)
  maxActive: 2, // максимум одновременных зарниц на кромке
  doublePulseChance: 0.32, // шанс короткого второго отсвета (залп за горизонтом)
  maxAlpha: 0.24, // мягкая пиковая яркость люминофора, не спорящая с целями
  edgeInsetPx: 2.5, // отступ внутрь от внешней кромки кольца радара
} as const;

/**
 * Описание транзитного клина истребителей на краю сектора (неинтерактивный фон мира)
 */
interface AmbientSquadronFlight {
  startX: number;
  startY: number;
  ux: number;
  uy: number;
  px: number;
  py: number;
  speed: number;
  distanceTraveled: number;
  maxTravelDist: number;
  elapsed: number;
  offsets: ReadonlyArray<{ back: number; side: number; alphaScale: number; radius: number }>;
}

const AMBIENT_SQUADRON_CONFIG = {
  firstDelayMinSec: 12, // первый пролёт на 1–2 волне
  firstDelayMaxSec: 20,
  minIntervalSec: 22, // интервал между пролётами (~1–2 волны)
  maxIntervalSec: 38,
  minRadiusRatio: 0.56, // хорда по периферии сектора (вдали от базы)
  maxRadiusRatio: 0.78,
  speedMin: 48,
  speedMax: 66,
  stepBackPx: 10.5,
  stepSidePx: 9.0,
  trailLenPx: 14,
  edgeFadeMarginPx: 18,
  leaderRadius: 1.65,
  wingmanRadius: 1.45,
  maxAlpha: 0.28, // в тоне полупрозрачных эхо-точек радара
  fiveShipChance: 0.45,
} as const;

export const RADAR_VISUAL_CONFIG = {
  diagonalAlpha: 0.08,
  diagonalDashLen: 5,
  diagonalGapLen: 7,
  minorTickDegStep: 10,
  bearingDashLen: 5,
  bearingGapLen: 5,
  bearingAlpha: 0.3,
  vectorMinLen: 28,
  vectorMaxLen: 68,
  vectorSpeedScale: 0.9,
  vectorAlpha: 0.78,
  vectorFlowMinPxPerSec: 22,
  vectorFlowSpeedScale: 0.55,
  echoMaxPoints: 3, // максимум прошлых засечек на одну цель
  echoLifeSec: 5.2, // время полного угасания следа на люминофоре (сек)
  echoMaxAlpha: 0.30, // спокойная яркость, не спорящая со свежей меткой
  echoMinDistFromHead: 5.5, // не рисовать след прямо под актуальной меткой
} as const;

/**
 * Отрисовка пунктирного отрезка между двумя точками (с поддержкой анимации потока phaseOffset)
 */
function drawDashedLine(
  g: Phaser.GameObjects.Graphics,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  dashLen: number,
  gapLen: number,
  phaseOffset = 0,
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const totalLen = Math.hypot(dx, dy);
  if (totalLen <= 1) return;

  const ux = dx / totalLen;
  const uy = dy / totalLen;
  const step = dashLen + gapLen;
  const shift = ((phaseOffset % step) + step) % step;

  g.beginPath();
  if (shift > gapLen) {
    const partialEnd = Math.min(totalLen, shift - gapLen);
    g.moveTo(x1, y1);
    g.lineTo(x1 + ux * partialEnd, y1 + uy * partialEnd);
  }
  for (let d = shift; d < totalLen; d += step) {
    const end = Math.min(totalLen, d + dashLen);
    g.moveTo(x1 + ux * d, y1 + uy * d);
    g.lineTo(x1 + ux * end, y1 + uy * end);
  }
  g.strokePath();
}

/**
 * Фабрика рендера экрана радара (статическая сетка, луч и динамические слои)
 */
export function createRadarRender(
  scene: Phaser.Scene,
  options?: RadarRenderOptions,
): RadarRender {
  const staticGraphics = scene.add.graphics();
  const staticGridLabels: Phaser.GameObjects.Text[] = [];
  const dynamicGraphics = scene.add.graphics();
  const hintLabelText = scene.add.text(0, 0, RADAR_ONBOARDING_CONFIG.acquireText, {
    fontFamily: '"Cascadia Mono", Consolas, monospace',
    fontSize: '10px',
    color: '#fde047',
    fontStyle: 'bold',
    letterSpacing: 1,
    resolution: GAME_CONFIG.textResolution,
  });
  hintLabelText.setDepth(5);
  hintLabelText.setVisible(false);

  let beamAngle = 0;
  let currentBeamSpeed = GAME_CONFIG.beamSpeedBase;
  let currentBeamDirection: 1 | -1 = 1;
  let currentTrailAngle: number = GAME_CONFIG.trailAngle;
  let beamGlitchEnabled = false;
  let beamGlitchTimer = 0;
  let beamStallTimer = 0;
  const crtSpecks: CrtNoiseSpeck[] = [];
  const horizonFlashes: HorizonFlash[] = [];
  let nextHorizonFlashTimer = Phaser.Math.FloatBetween(
    HORIZON_FLASH_CONFIG.minIntervalSec * 0.6,
    HORIZON_FLASH_CONFIG.maxIntervalSec,
  );
  let activeSquadron: AmbientSquadronFlight | null = null;
  let nextSquadronTimer = Phaser.Math.FloatBetween(
    AMBIENT_SQUADRON_CONFIG.firstDelayMinSec,
    AMBIENT_SQUADRON_CONFIG.firstDelayMaxSec,
  );

  const spawnAmbientSquadron = (): AmbientSquadronFlight => {
    const { radarX, radarY, radarRadius } = GAME_CONFIG;
    const cfg = AMBIENT_SQUADRON_CONFIG;
    const tangentAngle = Math.random() * twoPi;
    const dir = Math.random() < 0.5 ? 1 : -1;
    const closestDist =
      radarRadius * Phaser.Math.FloatBetween(cfg.minRadiusRatio, cfg.maxRadiusRatio);
    const halfChord = Math.sqrt(
      Math.max(0, radarRadius * radarRadius - closestDist * closestDist),
    );
    const heading = tangentAngle + dir * (Math.PI * 0.5);
    const ux = Math.cos(heading);
    const uy = Math.sin(heading);
    const px = -uy;
    const py = ux;

    const midX = radarX + Math.cos(tangentAngle) * closestDist;
    const midY = radarY + Math.sin(tangentAngle) * closestDist;
    const entryPad = 24;
    const exitPad = 48;

    const count = Math.random() < cfg.fiveShipChance ? 5 : 3;
    const offsets: Array<{
      back: number;
      side: number;
      alphaScale: number;
      radius: number;
    }> = [{ back: 0, side: 0, alphaScale: 1, radius: cfg.leaderRadius }];
    for (let i = 1; i < count; i++) {
      const rank = Math.ceil(i / 2);
      const sign = i % 2 === 1 ? -1 : 1;
      offsets.push({
        back: rank * cfg.stepBackPx,
        side: sign * rank * cfg.stepSidePx,
        alphaScale: rank === 1 ? 0.88 : 0.76,
        radius: cfg.wingmanRadius,
      });
    }

    return {
      startX: midX - ux * (halfChord + entryPad),
      startY: midY - uy * (halfChord + entryPad),
      ux,
      uy,
      px,
      py,
      speed: Phaser.Math.FloatBetween(cfg.speedMin, cfg.speedMax),
      distanceTraveled: 0,
      maxTravelDist: halfChord * 2 + entryPad + exitPad,
      elapsed: 0,
      offsets,
    };
  };
  let targetEchoes = new WeakMap<GameTarget, PhosphorEcho[]>();
  let frozenBlipPositions = new WeakMap<GameTarget, { x: number; y: number }>();
  const twoPi = Math.PI * 2;

  const getDisplayPosition = (
    target: GameTarget,
    modifier?: ActiveWaveModifier | null,
  ): { x: number; y: number } => {
    if (
      modifier?.frozenFastFade &&
      !target.isJammer &&
      !target.isTerrainHugger &&
      !target.isRecon &&
      !target.isBoss
    ) {
      const held = frozenBlipPositions.get(target);
      if (held) return held;
    }
    return { x: target.x, y: target.y };
  };

  // Состояние плавного отображения тактической дуги налёта на границе радара
  const arcDisplayState = {
    angle: 0,
    alpha: 0,
    phase: 'warning' as 'warning' | 'active',
  };
  let lastDynamicTime = 0;

  /**
   * Кратчайшая угловая разность a - b в диапазоне [-PI, PI]
   */
  const angleDiff = (a: number, b: number): number => {
    let diff = (a - b) % twoPi;
    if (diff > Math.PI) diff -= twoPi;
    if (diff < -Math.PI) diff += twoPi;
    return diff;
  };

  /**
   * Проверка пересечения сектора прохода луча [from, to] (по часовой стрелке)
   * с диском цели с учётом её физического углового радиуса на текущей дистанции
   */
  const beamIntersectsTarget = (
    from: number,
    to: number,
    targetAngle: number,
    angularRadius: number,
    direction: 1 | -1,
  ): boolean => {
    const sweepSpan =
      direction >= 0 ? (to - from + twoPi) % twoPi : (from - to + twoPi) % twoPi;
    const midAngle =
      direction >= 0
        ? (from + sweepSpan * 0.5) % twoPi
        : ((from - sweepSpan * 0.5) % twoPi + twoPi) % twoPi;
    const dAngle = Math.abs(angleDiff(targetAngle, midAngle));
    return dAngle <= sweepSpan * 0.5 + angularRadius;
  };

  /**
   * Обновление угла развёртки луча, фосфорная засветка целей и микро-помехи ЭЛТ
   */
  const updateBeam = (dt: number, targets: GameTarget[] = []): void => {
    const prevAngle = beamAngle;
    const stepDirection = currentBeamDirection;
    let beamMoved = false;

    if (beamGlitchEnabled && beamStallTimer > 0) {
      beamStallTimer = Math.max(0, beamStallTimer - dt);
      currentTrailAngle = Math.max(
        0,
        currentTrailAngle - GAME_CONFIG.beamSpeedBase * 1.4 * dt,
      );
      if (beamStallTimer <= 0) {
        currentBeamDirection = currentBeamDirection === 1 ? -1 : 1;
        currentTrailAngle = 0;
        beamGlitchTimer = Phaser.Math.FloatBetween(
          WAVE_MODIFIERS_CONFIG.beamGlitchIntervalMinSec,
          WAVE_MODIFIERS_CONFIG.beamGlitchIntervalMaxSec,
        );
      }
    } else if (dt > 0) {
      const angularStep = currentBeamSpeed * dt;
      beamAngle =
        ((beamAngle + angularStep * stepDirection) % twoPi + twoPi) % twoPi;
      beamMoved = angularStep > 0;
      currentTrailAngle = Math.min(
        GAME_CONFIG.trailAngle,
        currentTrailAngle + angularStep,
      );

      if (beamGlitchEnabled) {
        beamGlitchTimer -= dt;
        if (beamGlitchTimer <= 0) {
          beamStallTimer = WAVE_MODIFIERS_CONFIG.beamGlitchStallSec;
        }
      }
    }

    for (const target of targets) {
      // Состариваем сохранённое послесвечение цели и удаляем полностью угасшие точки
      const echoes = targetEchoes.get(target);
      if (echoes && echoes.length > 0) {
        let writeIdx = 0;
        for (let i = 0; i < echoes.length; i++) {
          const echo = echoes[i];
          echo.age += dt;
          if (echo.age < RADAR_VISUAL_CONFIG.echoLifeSec) {
            echoes[writeIdx++] = echo;
          }
        }
        echoes.length = writeIdx;
      }

      if (!beamMoved) continue;

      const dx = target.x - GAME_CONFIG.radarX;
      const dy = target.y - GAME_CONFIG.radarY;
      const dist = Math.hypot(dx, dy);

      // Цель в пределах экрана радара (с запасом на физический радиус метки)
      if (dist <= GAME_CONFIG.radarRadius + GAME_CONFIG.blipRadius) {
        let targetAngle = Math.atan2(dy, dx);
        if (targetAngle < 0) targetAngle += twoPi;

        // Физический угловой полурадиус метки цели на текущей дистанции от центра (с допуском на скорость)
        const angularRadius = Math.asin(
          Math.min(1.0, (GAME_CONFIG.blipRadius + 2) / Math.max(14, dist)),
        );

        if (
          beamIntersectsTarget(
            prevAngle,
            beamAngle,
            targetAngle,
            angularRadius,
            stepDirection,
          )
        ) {
          // Защита от дублирования звука: пинг только при свежем проходе луча
          const isFreshSweep = target.alpha < 0.90;
          target.alpha = 1.0;
          frozenBlipPositions.set(target, { x: target.x, y: target.y });
          if (isFreshSweep) {
            if (
              !target.isJammer &&
              !target.isTerrainHugger &&
              !target.isRecon &&
              !target.isBoss
            ) {
              let list = targetEchoes.get(target);
              if (!list) {
                list = [];
                targetEchoes.set(target, list);
              }
              const latest = list[0];
              const movedEnough =
                !latest ||
                Math.hypot(target.x - latest.x, target.y - latest.y) >=
                  RADAR_VISUAL_CONFIG.echoMinDistFromHead;
              if (movedEnough) {
                list.unshift({ x: target.x, y: target.y, age: 0 });
                if (list.length > RADAR_VISUAL_CONFIG.echoMaxPoints) {
                  list.length = RADAR_VISUAL_CONFIG.echoMaxPoints;
                }
              }
            }
            options?.onTargetSwept?.(target);
          }
        }
      }
    }

    // Обновление и затухание активных микро-помех люминофора
    for (let i = crtSpecks.length - 1; i >= 0; i--) {
      const s = crtSpecks[i];
      s.age += dt;
      if (s.age >= s.maxLife) {
        crtSpecks.splice(i, 1);
      }
    }

    // Генерация микро-помех в шлейфе проходящего луча
    const noiseCfg = GAME_CONFIG.crtNoise;
    if (
      currentTrailAngle > 0.04 &&
      crtSpecks.length < noiseCfg.maxSpecks &&
      Math.random() < noiseCfg.spawnChancePerFrame
    ) {
      const count = 1 + (Math.random() < 0.45 ? 1 : 0);
      for (let k = 0; k < count; k++) {
        if (crtSpecks.length >= noiseCfg.maxSpecks) break;
        const angle =
          beamAngle -
          currentBeamDirection * Math.random() * (currentTrailAngle * 0.85);
        // Смещение плотности к внешним кольцам экрана (где уровень сигнала слабее)
        const radiusNorm =
          noiseCfg.minRadiusFraction +
          (1 - noiseCfg.minRadiusFraction) * Math.sqrt(Math.random());
        const r = radiusNorm * (GAME_CONFIG.radarRadius - 6);
        const x = GAME_CONFIG.radarX + Math.cos(angle) * r;
        const y = GAME_CONFIG.radarY + Math.sin(angle) * r;
        const maxLife =
          noiseCfg.speckLifeMin +
          Math.random() * (noiseCfg.speckLifeMax - noiseCfg.speckLifeMin);
        const size = 1.2 + Math.random() * 0.9; // Тонкое зерно 1.2 - 2.1 px
        const maxAlpha =
          noiseCfg.minAlpha +
          Math.random() * (noiseCfg.maxAlpha - noiseCfg.minAlpha);

        crtSpecks.push({ x, y, age: 0, maxLife, size, maxAlpha });
      }
    }

    // Обновление и редкое появление «зарниц» за радиогоризонтом на кромке ЭЛТ
    for (let i = horizonFlashes.length - 1; i >= 0; i--) {
      const f = horizonFlashes[i];
      f.age += dt;
      if (f.age >= f.maxLife) {
        horizonFlashes.splice(i, 1);
      }
    }

    nextHorizonFlashTimer -= dt;
    if (nextHorizonFlashTimer <= 0) {
      nextHorizonFlashTimer = Phaser.Math.FloatBetween(
        HORIZON_FLASH_CONFIG.minIntervalSec,
        HORIZON_FLASH_CONFIG.maxIntervalSec,
      );
      if (horizonFlashes.length < HORIZON_FLASH_CONFIG.maxActive) {
        horizonFlashes.push({
          angle: Math.random() * twoPi,
          span: Phaser.Math.FloatBetween(
            HORIZON_FLASH_CONFIG.arcSpanMinRad,
            HORIZON_FLASH_CONFIG.arcSpanMaxRad,
          ),
          age: 0,
          maxLife: Phaser.Math.FloatBetween(
            HORIZON_FLASH_CONFIG.lifeMinSec,
            HORIZON_FLASH_CONFIG.lifeMaxSec,
          ),
          maxAlpha: HORIZON_FLASH_CONFIG.maxAlpha * Phaser.Math.FloatBetween(0.72, 1.0),
          hasEcho: Math.random() < HORIZON_FLASH_CONFIG.doublePulseChance,
        });
      }
    }

    // Обновление транзитного фонового клина истребителей на эшелоне
    if (activeSquadron) {
      activeSquadron.elapsed += dt;
      activeSquadron.distanceTraveled += activeSquadron.speed * dt;
      if (activeSquadron.distanceTraveled >= activeSquadron.maxTravelDist) {
        activeSquadron = null;
      }
    } else {
      nextSquadronTimer -= dt;
      if (nextSquadronTimer <= 0) {
        activeSquadron = spawnAmbientSquadron();
        nextSquadronTimer = Phaser.Math.FloatBetween(
          AMBIENT_SQUADRON_CONFIG.minIntervalSec,
          AMBIENT_SQUADRON_CONFIG.maxIntervalSec,
        );
      }
    }
  };

  /**
   * Корректировка скорости и направления вращения луча на волне
   */
  const setWaveSpeed = (
    wave: number,
    modifier?: {
      direction?: 1 | -1;
      speedMultiplier?: number;
      beamGlitch?: boolean;
    } | null,
  ): void => {
    const nextDirection = modifier?.direction ?? 1;
    if (nextDirection !== currentBeamDirection) {
      currentTrailAngle = 0;
    }
    currentBeamDirection = nextDirection;
    beamGlitchEnabled = Boolean(modifier?.beamGlitch);
    beamStallTimer = 0;
    beamGlitchTimer = beamGlitchEnabled
      ? Phaser.Math.FloatBetween(
          WAVE_MODIFIERS_CONFIG.beamGlitchIntervalMinSec,
          WAVE_MODIFIERS_CONFIG.beamGlitchIntervalMaxSec,
        )
      : 0;
    const modMult = modifier?.speedMultiplier ?? 1;
    currentBeamSpeed =
      GAME_CONFIG.beamSpeedBase *
      Math.min(1.85, 1 + (wave - 1) * 0.09) *
      modMult;
  };

  const reset = (): void => {
    beamAngle = 0;
    currentBeamSpeed = GAME_CONFIG.beamSpeedBase;
    currentBeamDirection = 1;
    currentTrailAngle = GAME_CONFIG.trailAngle;
    beamGlitchEnabled = false;
    beamGlitchTimer = 0;
    beamStallTimer = 0;
    crtSpecks.length = 0;
    horizonFlashes.length = 0;
    nextHorizonFlashTimer = Phaser.Math.FloatBetween(
      HORIZON_FLASH_CONFIG.minIntervalSec * 0.6,
      HORIZON_FLASH_CONFIG.maxIntervalSec,
    );
    activeSquadron = null;
    nextSquadronTimer = Phaser.Math.FloatBetween(
      AMBIENT_SQUADRON_CONFIG.firstDelayMinSec,
      AMBIENT_SQUADRON_CONFIG.firstDelayMaxSec,
    );
    targetEchoes = new WeakMap<GameTarget, PhosphorEcho[]>();
    frozenBlipPositions = new WeakMap<GameTarget, { x: number; y: number }>();
    arcDisplayState.alpha = 0;
    lastDynamicTime = 0;
    hintLabelText.setVisible(false);
  };

  /**
   * Отрисовка постоянной фоновой сетки радара
   */
  const renderStaticGrid = (): void => {
    const { radarX, radarY, radarRadius, colors } = GAME_CONFIG;

    staticGraphics.setDepth(0);
    dynamicGraphics.setDepth(2);
    staticGraphics.clear();
    while (staticGridLabels.length > 0) {
      staticGridLabels.pop()?.destroy();
    }

    staticGraphics.fillStyle(colors.radarBg, 0.88);
    staticGraphics.fillCircle(radarX, radarY, radarRadius);

    // Кольца дальности (25%, 50%, 75%, 100%)
    const ringSteps = [0.25, 0.5, 0.75, 1.0];
    ringSteps.forEach((fraction, index) => {
      const isOuter = index === ringSteps.length - 1;
      staticGraphics.lineStyle(
        isOuter ? 2 : 1,
        isOuter ? colors.radarBorder : colors.gridRing,
        isOuter ? 0.9 : 0.22,
      );
      staticGraphics.strokeCircle(radarX, radarY, radarRadius * fraction);
    });

    // Зона ближней опасности (danger close ring)
    staticGraphics.lineStyle(1, colors.dangerRing, 0.3);
    staticGraphics.strokeCircle(radarX, radarY, GAME_CONFIG.dangerCloseRadius);

    // Оси X и Y
    staticGraphics.lineStyle(1, colors.gridAxis, 0.22);
    staticGraphics.beginPath();
    staticGraphics.moveTo(radarX - radarRadius, radarY);
    staticGraphics.lineTo(radarX + radarRadius, radarY);
    staticGraphics.moveTo(radarX, radarY - radarRadius);
    staticGraphics.lineTo(radarX, radarY + radarRadius);
    staticGraphics.strokePath();

    // Тонкие пунктирные диагонали 45° для заполнения пустых квадрантов
    staticGraphics.lineStyle(1, colors.gridAxis, RADAR_VISUAL_CONFIG.diagonalAlpha);
    for (const deg of [45, 135]) {
      const rad = Phaser.Math.DegToRad(deg);
      const dx = Math.cos(rad) * (radarRadius - 6);
      const dy = Math.sin(rad) * (radarRadius - 6);
      drawDashedLine(
        staticGraphics,
        radarX - dx,
        radarY - dy,
        radarX + dx,
        radarY + dy,
        RADAR_VISUAL_CONFIG.diagonalDashLen,
        RADAR_VISUAL_CONFIG.diagonalGapLen,
      );
    }

    // Приборные микро-риски вдоль главных осей
    staticGraphics.lineStyle(1, colors.gridRing, 0.24);
    staticGraphics.beginPath();
    for (let step = 1; step < 8; step++) {
      const d = (radarRadius * step) / 8;
      if (d <= GAME_CONFIG.baseRadius + 6) continue;
      staticGraphics.moveTo(radarX + d, radarY - 3);
      staticGraphics.lineTo(radarX + d, radarY + 3);
      staticGraphics.moveTo(radarX - d, radarY - 3);
      staticGraphics.lineTo(radarX - d, radarY + 3);
      staticGraphics.moveTo(radarX - 3, radarY + d);
      staticGraphics.lineTo(radarX + 3, radarY + d);
      staticGraphics.moveTo(radarX - 3, radarY - d);
      staticGraphics.lineTo(radarX + 3, radarY - d);
    }
    staticGraphics.strokePath();

    // Градуированная шкала азимутов по периметру (шаг 10° / 30° / 90°)
    for (let deg = 0; deg < 360; deg += RADAR_VISUAL_CONFIG.minorTickDegStep) {
      const rad = Phaser.Math.DegToRad(deg);
      const isMajor = deg % 90 === 0;
      const isMid = deg % 30 === 0;
      const tickLength = isMajor ? 11 : isMid ? 6 : 3;
      const tickAlpha = isMajor ? 0.75 : isMid ? 0.34 : 0.16;

      const x1 = radarX + Math.cos(rad) * (radarRadius - tickLength);
      const y1 = radarY + Math.sin(rad) * (radarRadius - tickLength);
      const x2 = radarX + Math.cos(rad) * radarRadius;
      const y2 = radarY + Math.sin(rad) * radarRadius;

      staticGraphics.lineStyle(1, colors.gridRing, tickAlpha);
      staticGraphics.beginPath();
      staticGraphics.moveTo(x1, y1);
      staticGraphics.lineTo(x2, y2);
      staticGraphics.strokePath();
    }

    const gridLabelStyle: Phaser.Types.GameObjects.Text.TextStyle = {
      fontFamily: '"Cascadia Mono", Consolas, monospace',
      fontSize: '9px',
      color: '#4ade80',
      fontStyle: 'bold',
      resolution: GAME_CONFIG.textResolution,
    };

    // Подписи колец дальности в километрах (согласовано с телеметрией: 1 px = 1 км)
    for (const fraction of [0.25, 0.5, 0.75]) {
      const km = Math.round(radarRadius * fraction);
      const lbl = scene.add
        .text(radarX + 5, radarY - radarRadius * fraction + 3, `${km} км`, gridLabelStyle)
        .setOrigin(0, 0)
        .setAlpha(0.36)
        .setDepth(1);
      staticGridLabels.push(lbl);
    }

    // Приборные азимуты по сторонам сектора
    const azimuthSpecs: Array<{ text: string; angleDeg: number; ox: number; oy: number }> = [
      { text: '000°', angleDeg: -90, ox: 0.5, oy: 0 },
      { text: '090°', angleDeg: 0, ox: 1, oy: 0.5 },
      { text: '180°', angleDeg: 90, ox: 0.5, oy: 1 },
      { text: '270°', angleDeg: 180, ox: 0, oy: 0.5 },
    ];
    for (const az of azimuthSpecs) {
      const rad = Phaser.Math.DegToRad(az.angleDeg);
      const dist = radarRadius - 14;
      const lbl = scene.add
        .text(
          Math.round(radarX + Math.cos(rad) * dist),
          Math.round(radarY + Math.sin(rad) * dist),
          az.text,
          gridLabelStyle,
        )
        .setOrigin(az.ox, az.oy)
        .setAlpha(0.45)
        .setDepth(1);
      staticGridLabels.push(lbl);
    }
  };

  /**
   * Отрисовка динамических объектов радара (каждый кадр)
   */
  const renderDynamic = (data: RadarRenderData): void => {
    const { radarX, radarY, radarRadius, colors, trailSteps, blipRadius } =
      GAME_CONFIG;

    dynamicGraphics.clear();

    // 0. Динамическая рябь строк кинескопа (CRT Scanline Drift)
    const {
      scanlineStep,
      scanlineAlpha,
      scanlineSpeed,
      humBarSpeed,
      humBarHeight,
      humBarWaveInterval,
      humBarWaveDuration,
      humBarWaveWidth,
      humBarWaveAmplitude,
      humBarWaveSpatialFreq,
    } = GAME_CONFIG.crtNoise;

    const timeSec = data.timeNow * 0.001;
    const scanlineOffset = (timeSec * scanlineSpeed) % scanlineStep;
    const minY = radarY - radarRadius;
    const maxY = radarY + radarRadius;

    // Плавно скользящие микро-строки ЭЛТ
    dynamicGraphics.lineStyle(1, colors.scanline, scanlineAlpha);
    dynamicGraphics.beginPath();
    for (let y = minY + scanlineOffset; y < maxY; y += scanlineStep) {
      const dy = y - radarY;
      if (Math.abs(dy) >= radarRadius) continue;
      const halfW = Math.sqrt(radarRadius * radarRadius - dy * dy);
      dynamicGraphics.moveTo(radarX - halfW, y);
      dynamicGraphics.lineTo(radarX + halfW, y);
    }
    dynamicGraphics.strokePath();

    // 0.1. Мягкая волна вертикальной развёртки (CRT Hum Bar) + бегущая синусоидальная волна колебания линий
    const cycleDistance = radarRadius * 2 + humBarHeight;
    const humBarCenterY =
      minY + ((timeSec * humBarSpeed) % cycleDistance) - humBarHeight * 0.5;
    const humBarTop = humBarCenterY - humBarHeight * 0.5;
    const humBarBottom = humBarCenterY + humBarHeight * 0.5;

    // Параметры бегущей слева направо волны
    const waveCycleTime = timeSec % humBarWaveInterval;
    const isWaveActive = waveCycleTime < humBarWaveDuration;
    let waveCenterX = -9999;
    if (isWaveActive) {
      const progress = waveCycleTime / humBarWaveDuration;
      const waveStartX = radarX - radarRadius - humBarWaveWidth;
      const waveEndX = radarX + radarRadius + humBarWaveWidth;
      waveCenterX = waveStartX + (waveEndX - waveStartX) * progress;
    }

    for (let y = humBarTop; y <= humBarBottom; y += scanlineStep * 2) {
      if (y < minY || y > maxY) continue;
      const dy = y - radarY;
      if (Math.abs(dy) >= radarRadius) continue;
      const halfW = Math.sqrt(radarRadius * radarRadius - dy * dy);
      const xLeft = radarX - halfW;
      const xRight = radarX + halfW;

      // Колоколообразный профиль яркости пачки по вертикали (мягкие края)
      const normY = (y - humBarCenterY) / (humBarHeight * 0.5);
      const vertAlpha = 0.055 * Math.cos(normY * (Math.PI * 0.44));

      // Проверяем, пересекает ли бегущий волновой цуг текущую линию
      const segStart = isWaveActive
        ? Math.max(xLeft, waveCenterX - humBarWaveWidth)
        : 0;
      const segEnd = isWaveActive
        ? Math.min(xRight, waveCenterX + humBarWaveWidth)
        : 0;
      const hasActiveWaveOnLine = isWaveActive && segStart < segEnd;

      // 1. Отрисовка непрерывной физической линии развёртки (с синусоидальным волновым изгибом)
      dynamicGraphics.lineStyle(2, colors.trail, vertAlpha);
      dynamicGraphics.beginPath();
      dynamicGraphics.moveTo(xLeft, y);

      if (!hasActiveWaveOnLine) {
        // Линия в покое — прямая струна
        dynamicGraphics.lineTo(xRight, y);
      } else {
        // Линия сама по себе физически колеблется синусоидальной волной, бегущей слева направо
        if (segStart > xLeft) {
          dynamicGraphics.lineTo(segStart, y);
        }

        const stepX = 6;
        for (let x = segStart; x <= segEnd; x += stepX) {
          const dx = x - waveCenterX;
          const w = Math.cos((dx / humBarWaveWidth) * (Math.PI * 0.5));
          const wProfile = w * w;
          const waveOffset =
            Math.sin(dx * humBarWaveSpatialFreq) *
            (humBarWaveAmplitude * wProfile);
          dynamicGraphics.lineTo(x, y + waveOffset);
        }

        if (segEnd < xRight) {
          dynamicGraphics.lineTo(segEnd, y);
          dynamicGraphics.lineTo(xRight, y);
        }
      }
      dynamicGraphics.strokePath();

      // 2. Мягкое градиентное усиление яркости люминофора в центре волны (без резких границ)
      if (hasActiveWaveOnLine) {
        const glowStepX = 14;
        for (let x = segStart; x < segEnd; x += glowStepX) {
          const nextX = Math.min(segEnd, x + glowStepX);
          const midDx = x + (nextX - x) * 0.5 - waveCenterX;
          const w = Math.max(
            0,
            Math.cos((midDx / humBarWaveWidth) * (Math.PI * 0.5)),
          );
          // Кубический спад гарантирует абсолютно бесшовный сход в 0 на краях пакета
          const glowAlpha = 0.024 * (w * w * w);

          if (glowAlpha > 0.002) {
            // Тот же родной зелёный цвет люминофора (colors.trail), без чужеродной белизны
            dynamicGraphics.lineStyle(2, colors.trail, glowAlpha);
            dynamicGraphics.beginPath();

            const dx1 = x - waveCenterX;
            const w1 = Math.cos((dx1 / humBarWaveWidth) * (Math.PI * 0.5));
            const y1 =
              y +
              Math.sin(dx1 * humBarWaveSpatialFreq) *
                (humBarWaveAmplitude * w1 * w1);

            const dx2 = nextX - waveCenterX;
            const w2 = Math.cos((dx2 / humBarWaveWidth) * (Math.PI * 0.5));
            const y2 =
              y +
              Math.sin(dx2 * humBarWaveSpatialFreq) *
                (humBarWaveAmplitude * w2 * w2);

            dynamicGraphics.moveTo(x, y1);
            dynamicGraphics.lineTo(nextX, y2);
            dynamicGraphics.strokePath();
          }
        }
      }
    }

    // 1. Шлейф луча (учитывает направление вращения и плавно тает/растёт при реверсе)
    if (currentTrailAngle > 0.005) {
      const trailIntensity = currentTrailAngle / GAME_CONFIG.trailAngle;
      for (let i = 0; i < trailSteps; i++) {
        const d1 = (currentTrailAngle * (trailSteps - i)) / trailSteps;
        const d2 = (currentTrailAngle * (trailSteps - (i + 1))) / trailSteps;
        const a1 = currentBeamDirection >= 0 ? beamAngle - d1 : beamAngle + d2;
        const a2 = currentBeamDirection >= 0 ? beamAngle - d2 : beamAngle + d1;
        const sliceAlpha = (i / trailSteps) * 0.22 * trailIntensity;

        dynamicGraphics.fillStyle(colors.trail, sliceAlpha);
        dynamicGraphics.beginPath();
        dynamicGraphics.moveTo(radarX, radarY);
        dynamicGraphics.arc(radarX, radarY, radarRadius, a1, a2, false);
        dynamicGraphics.closePath();
        dynamicGraphics.fillPath();
      }
    }

    // 2. Линия луча
    const beamEndX = radarX + Math.cos(beamAngle) * radarRadius;
    const beamEndY = radarY + Math.sin(beamAngle) * radarRadius;

    dynamicGraphics.lineStyle(2, colors.beam, 0.95);
    dynamicGraphics.beginPath();
    dynamicGraphics.moveTo(radarX, radarY);
    dynamicGraphics.lineTo(beamEndX, beamEndY);
    dynamicGraphics.strokePath();

    // 2.1. Микро-помехи и тепловой шум люминофора ЭЛТ (CRT Phosphor Noise)
    for (const speck of crtSpecks) {
      const progress = speck.age / speck.maxLife;
      // Быстрое угасание микро-искры люминофора
      const alpha = speck.maxAlpha * Math.pow(1 - progress, 2.2);
      if (alpha > 0.015) {
        dynamicGraphics.fillStyle(colors.trail, alpha);
        dynamicGraphics.fillRect(
          speck.x - speck.size * 0.5,
          speck.y - speck.size * 0.5,
          speck.size,
          speck.size,
        );
      }
    }

    // 2.15. Дальние «зарницы» ПВО за радиогоризонтом на внешней кромке кольца
    for (const flash of horizonFlashes) {
      const p = flash.age / flash.maxLife;
      const baseEnvelope =
        p < 0.16 ? p / 0.16 : Math.pow(Math.max(0, 1 - (p - 0.16) / 0.84), 1.85);
      const echoEnvelope =
        flash.hasEcho && p > 0.45 && p < 0.88
          ? 0.55 * Math.sin(((p - 0.45) / 0.43) * Math.PI)
          : 0;
      const intensity = Math.min(1, baseEnvelope + echoEnvelope);
      const alpha = flash.maxAlpha * intensity;
      if (alpha <= 0.01) continue;

      const rEdge = radarRadius - HORIZON_FLASH_CONFIG.edgeInsetPx;
      const halfSpan = flash.span * 0.5;
      const startA = flash.angle - halfSpan;
      const endA = flash.angle + halfSpan;

      // Широкий мягкий ореол у кромки
      dynamicGraphics.lineStyle(10, colors.trail, alpha * 0.35);
      dynamicGraphics.beginPath();
      dynamicGraphics.arc(radarX, radarY, rEdge - 3, startA, endA, false);
      dynamicGraphics.strokePath();

      // Основная вспышка люминофора вдоль кромки
      dynamicGraphics.lineStyle(4, colors.beam, alpha * 0.75);
      dynamicGraphics.beginPath();
      dynamicGraphics.arc(radarX, radarY, rEdge - 1, startA + halfSpan * 0.15, endA - halfSpan * 0.15, false);
      dynamicGraphics.strokePath();

      // Яркая узкая нить и эпицентр на самом краю горизонта
      dynamicGraphics.lineStyle(1.6, 0xd4ffea, alpha);
      dynamicGraphics.beginPath();
      dynamicGraphics.arc(radarX, radarY, rEdge, startA + halfSpan * 0.35, endA - halfSpan * 0.35, false);
      dynamicGraphics.strokePath();

      const fx = radarX + Math.cos(flash.angle) * rEdge;
      const fy = radarY + Math.sin(flash.angle) * rEdge;
      dynamicGraphics.fillStyle(0xd4ffea, alpha * 0.85);
      dynamicGraphics.fillCircle(fx, fy, 2.2 + intensity * 1.4);
    }

    // 2.16. Транзитный фоновый клин истребителей (как тусклые полупрозрачные точки ЭЛТ)
    if (activeSquadron) {
      const sq = activeSquadron;
      const leaderX = sq.startX + sq.ux * sq.distanceTraveled;
      const leaderY = sq.startY + sq.uy * sq.distanceTraveled;
      const innerClipR = radarRadius - 3;

      for (let i = 0; i < sq.offsets.length; i++) {
        const off = sq.offsets[i];
        const sway = Math.sin(sq.elapsed * 2.1 + i * 1.4) * 0.6;
        const mx = leaderX - sq.ux * off.back + sq.px * (off.side + sway);
        const my = leaderY - sq.uy * off.back + sq.py * (off.side + sway);
        const distFromCenter = Math.hypot(mx - radarX, my - radarY);
        if (distFromCenter >= innerClipR) continue;

        const edgeFade = Math.min(
          1,
          (innerClipR - distFromCenter) / AMBIENT_SQUADRON_CONFIG.edgeFadeMarginPx,
        );
        const sectorAtten = isPointInBlindSector(data.waveModifier, mx, my) ? 0.35 : 1;
        const horizonAtten = isOutsideLowHorizon(data.waveModifier, mx, my) ? 0.25 : 1;
        const alpha =
          AMBIENT_SQUADRON_CONFIG.maxAlpha *
          off.alphaScale *
          edgeFade *
          sectorAtten *
          horizonAtten;
        if (alpha <= 0.02) continue;

        const tailX = mx - sq.ux * AMBIENT_SQUADRON_CONFIG.trailLenPx;
        const tailY = my - sq.uy * AMBIENT_SQUADRON_CONFIG.trailLenPx;
        if (Math.hypot(tailX - radarX, tailY - radarY) < innerClipR) {
          dynamicGraphics.lineStyle(1, colors.trail, alpha * 0.45);
          dynamicGraphics.beginPath();
          dynamicGraphics.moveTo(mx, my);
          dynamicGraphics.lineTo(tailX, tailY);
          dynamicGraphics.strokePath();
        }

        dynamicGraphics.fillStyle(colors.blipHalo, alpha * 0.34);
        dynamicGraphics.fillCircle(mx, my, off.radius * 2.2);

        dynamicGraphics.fillStyle(colors.blipCore, alpha);
        dynamicGraphics.fillCircle(mx, my, off.radius);
      }
    }

    // 2.2. Мягкая красная тактическая дуга на границе радара (сопровождение налёта)
    const dtDynamic =
      lastDynamicTime > 0
        ? Math.min(0.1, (data.timeNow - lastDynamicTime) / 1000)
        : 0.016;
    lastDynamicTime = data.timeNow;

    if (data.warningArc) {
      arcDisplayState.angle = data.warningArc.angle;
      arcDisplayState.phase = data.warningArc.phase;
      arcDisplayState.alpha = Math.min(
        1,
        arcDisplayState.alpha + dtDynamic * 5.0,
      );
    } else {
      arcDisplayState.alpha = Math.max(
        0,
        arcDisplayState.alpha - dtDynamic * 2.5,
      );
    }

    if (arcDisplayState.alpha > 0.01) {
      const { angle, phase, alpha } = arcDisplayState;
      const isEarlyWarning = phase === 'warning';

      // Пульсация: напряженная предпусковая (в первые 2 секунды) или спокойное зловещее дыхание во время полёта
      const pulse = isEarlyWarning
        ? 0.7 + 0.3 * Math.sin(data.timeNow * 0.018)
        : 0.75 + 0.25 * Math.sin(data.timeNow * 0.007);

      const effectiveAlpha = alpha * pulse;
      const arcHalf = 0.44; // Дуга ~50 градусов по периметру радара
      const aStart = angle - arcHalf;
      const aEnd = angle + arcHalf;

      // 1. Внешний мягкий ореол люминофора по кромке радара (толщина 6px)
      dynamicGraphics.lineStyle(6, colors.dangerRing, 0.22 * effectiveAlpha);
      dynamicGraphics.beginPath();
      dynamicGraphics.arc(radarX, radarY, radarRadius - 1.5, aStart, aEnd, false);
      dynamicGraphics.strokePath();

      // 2. Основная чёткая линия дуги на границе (толщина 2.5px)
      const rimAlpha = Math.min(
        0.95,
        (isEarlyWarning ? 0.9 : 0.78) * effectiveAlpha,
      );
      dynamicGraphics.lineStyle(2.5, colors.dangerRing, rimAlpha);
      dynamicGraphics.beginPath();
      dynamicGraphics.arc(radarX, radarY, radarRadius - 1.5, aStart, aEnd, false);
      dynamicGraphics.strokePath();

      // 3. Деликатный внутренний полумесяц свечения люминофора (только у самой кромки: от 0.93R до R)
      dynamicGraphics.fillStyle(colors.dangerRing, 0.08 * effectiveAlpha);
      dynamicGraphics.beginPath();
      dynamicGraphics.arc(radarX, radarY, radarRadius - 1.5, aStart, aEnd, false);
      dynamicGraphics.arc(radarX, radarY, radarRadius * 0.93, aEnd, aStart, true);
      dynamicGraphics.closePath();
      dynamicGraphics.fillPath();

      // 4. Тонкие боковые насечки-риски на концах дуги (длина 7px)
      dynamicGraphics.lineStyle(1.5, colors.dangerRing, 0.55 * effectiveAlpha);
      dynamicGraphics.beginPath();
      dynamicGraphics.moveTo(
        radarX + Math.cos(aStart) * (radarRadius * 0.95),
        radarY + Math.sin(aStart) * (radarRadius * 0.95),
      );
      dynamicGraphics.lineTo(
        radarX + Math.cos(aStart) * (radarRadius - 1.5),
        radarY + Math.sin(aStart) * (radarRadius - 1.5),
      );
      dynamicGraphics.moveTo(
        radarX + Math.cos(aEnd) * (radarRadius * 0.95),
        radarY + Math.sin(aEnd) * (radarRadius * 0.95),
      );
      dynamicGraphics.lineTo(
        radarX + Math.cos(aEnd) * (radarRadius - 1.5),
        radarY + Math.sin(aEnd) * (radarRadius - 1.5),
      );
      dynamicGraphics.strokePath();

      // 5. Аккуратный тактический шеврон опасности (направлен внутрь сектора к базе)
      const chevDist = radarRadius - 12;
      const cx = radarX + Math.cos(angle) * chevDist;
      const cy = radarY + Math.sin(angle) * chevDist;
      const chevSize = 7;
      const nx = -Math.cos(angle);
      const ny = -Math.sin(angle);
      const px = -ny;
      const py = nx;

      dynamicGraphics.fillStyle(colors.dangerRing, 0.85 * effectiveAlpha);
      dynamicGraphics.beginPath();
      dynamicGraphics.moveTo(cx + nx * chevSize, cy + ny * chevSize);
      dynamicGraphics.lineTo(
        cx - nx * (chevSize * 0.6) + px * (chevSize * 0.8),
        cy - ny * (chevSize * 0.6) + py * (chevSize * 0.8),
      );
      dynamicGraphics.lineTo(
        cx - nx * (chevSize * 0.6) - px * (chevSize * 0.8),
        cy - ny * (chevSize * 0.6) - py * (chevSize * 0.8),
      );
      dynamicGraphics.closePath();
      dynamicGraphics.fillPath();
    }

    // 3. Маркер базы в центре (вспыхивает красным при уроне)
    const baseColor = data.baseFlashTimer > 0 ? colors.dangerRing : colors.gridRing;
    dynamicGraphics.lineStyle(1.8, baseColor, 0.95);
    dynamicGraphics.strokeCircle(radarX, radarY, 8);
    dynamicGraphics.fillStyle(baseColor, 0.95);
    dynamicGraphics.fillCircle(radarX, radarY, 3);

    // 3.5. Конус радиопомех самолёта РЭБ («Шумовой Строб»)
    data.jammerAircraft?.render(dynamicGraphics);

    // 3.6. Ионизационный грозовой фронт (Rain Clutter, молнии и вторичное эхо целей)
    data.weatherFront?.render(dynamicGraphics);
    data.weatherFront?.renderGhostEchoes(dynamicGraphics, data.targets);

    // 3.7. Мёртвый сектор (активный модификатор волны: 90° зона статических помех)
    const mod = data.waveModifier;
    if (
      mod?.hasBlindSector &&
      mod.blindSectorStartAngle !== undefined &&
      mod.blindSectorSpanRad !== undefined
    ) {
      const a0 = mod.blindSectorStartAngle;
      const a1 = a0 + mod.blindSectorSpanRad;
      const innerR = GAME_CONFIG.baseRadius + 12;

      dynamicGraphics.fillStyle(0xf97316, 0.075);
      dynamicGraphics.beginPath();
      dynamicGraphics.arc(radarX, radarY, radarRadius, a0, a1, false);
      dynamicGraphics.arc(radarX, radarY, innerR, a1, a0, true);
      dynamicGraphics.closePath();
      dynamicGraphics.fillPath();

      dynamicGraphics.lineStyle(1.4, 0xf97316, 0.48);
      dynamicGraphics.beginPath();
      dynamicGraphics.moveTo(radarX + Math.cos(a0) * innerR, radarY + Math.sin(a0) * innerR);
      dynamicGraphics.lineTo(radarX + Math.cos(a0) * radarRadius, radarY + Math.sin(a0) * radarRadius);
      dynamicGraphics.moveTo(radarX + Math.cos(a1) * innerR, radarY + Math.sin(a1) * innerR);
      dynamicGraphics.lineTo(radarX + Math.cos(a1) * radarRadius, radarY + Math.sin(a1) * radarRadius);
      dynamicGraphics.strokePath();

      for (const frac of [0.42, 0.68, 0.92]) {
        const arcR = radarRadius * frac;
        dynamicGraphics.lineStyle(1, 0xfb923c, 0.22);
        dynamicGraphics.beginPath();
        dynamicGraphics.arc(radarX, radarY, arcR, a0, a1, false);
        dynamicGraphics.strokePath();
      }

      for (let i = 0; i < 10; i++) {
        const ra = a0 + Math.random() * mod.blindSectorSpanRad;
        const rr = innerR + Math.random() * (radarRadius - innerR - 4);
        dynamicGraphics.fillStyle(0xfdba74, 0.14 + Math.random() * 0.22);
        dynamicGraphics.fillRect(
          radarX + Math.cos(ra) * rr,
          radarY + Math.sin(ra) * rr,
          2,
          2,
        );
      }
    }

    // 3.75. Срезанный радиогоризонт (дымка внешнего кольца радара)
    if (mod?.lowHorizonRadiusFactor) {
      const horizonR = radarRadius * mod.lowHorizonRadiusFactor;
      const bandWidth = Math.max(2, radarRadius - horizonR);
      dynamicGraphics.lineStyle(bandWidth, 0x020617, 0.42);
      dynamicGraphics.strokeCircle(radarX, radarY, horizonR + bandWidth * 0.5);
      dynamicGraphics.lineStyle(1.3, 0x94a3b8, 0.52);
      dynamicGraphics.strokeCircle(radarX, radarY, horizonR);
    }

    // 3.8. Эффекты активных спецспособностей (Крио-стазис, РЛС-импульс, ЭМИ-волна)
    if (data.abilityStasisActive) {
      dynamicGraphics.fillStyle(0x06b6d4, 0.06);
      dynamicGraphics.fillCircle(radarX, radarY, radarRadius);
      dynamicGraphics.lineStyle(2, 0x67e8f9, 0.42);
      dynamicGraphics.strokeCircle(radarX, radarY, radarRadius - 2);
    }

    if (
      data.abilityPulseProgress !== null &&
      data.abilityPulseProgress !== undefined
    ) {
      const p = data.abilityPulseProgress;
      const pr = Math.max(8, p * radarRadius);
      const pa = Math.max(0, 1 - p * 0.85);
      dynamicGraphics.lineStyle(6, 0x38bdf8, 0.22 * pa);
      dynamicGraphics.strokeCircle(radarX, radarY, pr);
      dynamicGraphics.lineStyle(2.2, 0xe0f2fe, 0.92 * pa);
      dynamicGraphics.strokeCircle(radarX, radarY, pr);
    }

    if (
      data.abilityEmpProgress !== null &&
      data.abilityEmpProgress !== undefined
    ) {
      const p = data.abilityEmpProgress;
      const er = Math.max(10, p * radarRadius);
      const ea = Math.max(0, 1 - p * 0.85);
      dynamicGraphics.lineStyle(7, 0xa855f7, 0.24 * ea);
      dynamicGraphics.strokeCircle(radarX, radarY, er);
      dynamicGraphics.lineStyle(2.4, 0xf3e8ff, 0.95 * ea);
      dynamicGraphics.strokeCircle(radarX, radarY, er);
    }

    if (data.abilityDomeRemaining && data.abilityDomeRemaining > 0) {
      const domeR = GAME_CONFIG.dangerCloseRadius;
      const pulse = 0.72 + 0.28 * Math.sin(data.timeNow * 0.012);
      const lowFade =
        data.abilityDomeRemaining < 1.2
          ? 0.45 + 0.55 * Math.abs(Math.sin(data.timeNow * 0.024))
          : 1;
      const alphaScale = pulse * lowFade;

      dynamicGraphics.fillStyle(0xfacc15, 0.065 * alphaScale);
      dynamicGraphics.fillCircle(radarX, radarY, domeR);

      dynamicGraphics.lineStyle(5, 0xfacc15, 0.16 * alphaScale);
      dynamicGraphics.strokeCircle(radarX, radarY, domeR);
      dynamicGraphics.lineStyle(2, 0xfef08a, 0.88 * alphaScale);
      dynamicGraphics.strokeCircle(radarX, radarY, domeR);

      // 4 вращающиеся дуги-сегменты силового барьера
      const rot = data.timeNow * 0.0018;
      dynamicGraphics.lineStyle(2.6, 0x38bdf8, 0.75 * alphaScale);
      for (let i = 0; i < 4; i++) {
        const a0 = rot + (Math.PI / 2) * i;
        dynamicGraphics.beginPath();
        dynamicGraphics.arc(radarX, radarY, domeR + 3, a0, a0 + 0.45, false);
        dynamicGraphics.strokePath();
      }
    }

    // 4. Метки целей (люминофор)
    for (const target of data.targets) {
      // Самолёт РЭБ, штурмовик ПМВ, сверхзвуковой разведчик и боссы отрисовываются собственными менеджерами
      if (
        target.isJammer ||
        target.isTerrainHugger ||
        target.isRecon ||
        target.isBoss
      ) {
        continue;
      }

      // Проверка на экранирование конусом помех РЭБ или дипольным облаком босса
      const isJammed =
        data.jammerAircraft?.isTargetJammed(target) ||
        data.bossManager?.isTargetObscured(target);
      if (isJammed) {
        // Цель скрыта в шуме РЭБ: мерцающий микро-шум вместо чёткой боевой метки
        if (target.alpha > 0.05 && Math.random() < 0.28) {
          const jx = target.x + (Math.random() - 0.5) * 6;
          const jy = target.y + (Math.random() - 0.5) * 6;
          dynamicGraphics.fillStyle(colors.blipHalo, target.alpha * 0.15);
          dynamicGraphics.fillCircle(jx, jy, 1.4);
        }
        continue;
      }

      const echoes = mod?.frozenFastFade ? undefined : targetEchoes.get(target);
      if (echoes && echoes.length > 0) {
        for (let i = echoes.length - 1; i >= 0; i--) {
          const echo = echoes[i];
          const lifeRatio = 1 - echo.age / RADAR_VISUAL_CONFIG.echoLifeSec;
          if (lifeRatio <= 0) continue;

          // Не рисуем след, пока цель ещё не отошла от точки прошлой засечки
          if (
            Math.hypot(target.x - echo.x, target.y - echo.y) <
            RADAR_VISUAL_CONFIG.echoMinDistFromHead
          ) {
            continue;
          }

          const decay = lifeRatio * (0.4 + 0.6 * lifeRatio);
          const sectorAtten = isPointInBlindSector(mod, echo.x, echo.y) ? 0.35 : 1;
          const horizonAtten = isOutsideLowHorizon(mod, echo.x, echo.y) ? 0.25 : 1;
          const echoAlpha =
            RADAR_VISUAL_CONFIG.echoMaxAlpha * decay * sectorAtten * horizonAtten;
          if (echoAlpha <= 0.02) continue;

          const coreRadius = Math.max(1.0, 1.8 - i * 0.35);
          dynamicGraphics.fillStyle(colors.blipHalo, echoAlpha * 0.34);
          dynamicGraphics.fillCircle(echo.x, echo.y, coreRadius * 2.3);

          dynamicGraphics.fillStyle(colors.blipCore, echoAlpha);
          dynamicGraphics.fillCircle(echo.x, echo.y, coreRadius);
        }
      }

      const dispPos = getDisplayPosition(target, mod);
      const outsideHorizon = isOutsideLowHorizon(mod, target.x, target.y);
      const inBlindSector = isPointInBlindSector(mod, dispPos.x, dispPos.y);
      let baseAlpha = inBlindSector
        ? Math.min(target.alpha, WAVE_MODIFIERS_CONFIG.blindSectorMaxAlpha)
        : target.alpha;
      if (outsideHorizon) {
        baseAlpha = Math.min(baseAlpha, WAVE_MODIFIERS_CONFIG.lowHorizonMistAlpha);
      }
      const renderAlpha =
        inBlindSector && Math.random() < 0.25 ? baseAlpha * 0.45 : baseAlpha;

      if (renderAlpha > 0.02) {
        dynamicGraphics.fillStyle(colors.blipHalo, renderAlpha * 0.38);
        dynamicGraphics.fillCircle(dispPos.x, dispPos.y, blipRadius * 2.4);

        dynamicGraphics.fillStyle(colors.blipCore, renderAlpha);
        dynamicGraphics.fillCircle(dispPos.x, dispPos.y, blipRadius);
      }

      // Индикатор опознанной цели (сканирование) в виде ромбика с воздушным зазором до метки юнита
      if (!outsideHorizon && target.isScanned && target.alpha > 0.02) {
        const typeCfg = GAME_CONFIG.targetTypes[target.type];
        const tagColor =
          typeCfg.category === 'threat'
            ? colors.tagThreat
            : typeCfg.category === 'friend'
              ? colors.tagFriend
              : colors.tagNeutral;
        const size = 18;
        dynamicGraphics.lineStyle(2, tagColor, target.alpha * 0.95);
        dynamicGraphics.beginPath();
        dynamicGraphics.moveTo(dispPos.x, dispPos.y - size);
        dynamicGraphics.lineTo(dispPos.x + size, dispPos.y);
        dynamicGraphics.lineTo(dispPos.x, dispPos.y + size);
        dynamicGraphics.lineTo(dispPos.x - size, dispPos.y);
        dynamicGraphics.closePath();
        dynamicGraphics.strokePath();
      }

      // Тактическая окантовка оператора (союзник / помеха) в виде квадрата с угасанием люминофора
      if (!outsideHorizon && target.markedAs && target.alpha > 0.02) {
        const markColor =
          target.markedAs === 'friend' ? colors.markFriend : colors.markIgnore;
        const b = 21;
        dynamicGraphics.lineStyle(1.5, markColor, target.alpha * 0.9);
        dynamicGraphics.strokeRect(dispPos.x - b, dispPos.y - b, b * 2, b * 2);
      }

      // Тактический маркер цели в захвате ПВО (ракета уже летит)
      if (!outsideHorizon && target.isTargeted && target.alpha > 0.02) {
        const lockColor = colors.targetLocked; // янтарный цвет активного перехвата
        const s = 14;
        dynamicGraphics.lineStyle(1.5, lockColor, target.alpha * 0.95);
        dynamicGraphics.beginPath();
        // Угловые скобки захвата
        dynamicGraphics.moveTo(dispPos.x - s, dispPos.y - s + 4);
        dynamicGraphics.lineTo(dispPos.x - s, dispPos.y - s);
        dynamicGraphics.lineTo(dispPos.x - s + 4, dispPos.y - s);
        dynamicGraphics.moveTo(dispPos.x + s - 4, dispPos.y - s);
        dynamicGraphics.lineTo(dispPos.x + s, dispPos.y - s);
        dynamicGraphics.lineTo(dispPos.x + s, dispPos.y - s + 4);
        dynamicGraphics.moveTo(dispPos.x - s, dispPos.y + s - 4);
        dynamicGraphics.lineTo(dispPos.x - s, dispPos.y + s);
        dynamicGraphics.lineTo(dispPos.x - s + 4, dispPos.y + s);
        dynamicGraphics.moveTo(dispPos.x + s - 4, dispPos.y + s);
        dynamicGraphics.lineTo(dispPos.x + s, dispPos.y + s);
        dynamicGraphics.lineTo(dispPos.x + s, dispPos.y + s - 4);
        dynamicGraphics.strokePath();
      }
    }

    // 5. Анимация сканирования сигнатуры
    if (data.isScanning && data.scanningTarget) {
      const { x, y } = getDisplayPosition(data.scanningTarget, mod);
      const pulse = 16 + Math.sin(data.timeNow * 0.015) * 3;
      dynamicGraphics.lineStyle(1.5, colors.scanCyan, 0.9);
      dynamicGraphics.strokeCircle(x, y, pulse);

      const rot = (data.timeNow * 0.005) % (Math.PI * 2);
      for (let i = 0; i < 4; i++) {
        const a = rot + (i * Math.PI) / 2;
        dynamicGraphics.beginPath();
        dynamicGraphics.moveTo(
          x + Math.cos(a) * (pulse - 4),
          y + Math.sin(a) * (pulse - 4),
        );
        dynamicGraphics.lineTo(
          x + Math.cos(a) * (pulse + 4),
          y + Math.sin(a) * (pulse + 4),
        );
        dynamicGraphics.strokePath();
      }
    }

    // 6. Маркер захвата выбранной цели [ · ], пеленг от базы и вектор курса
    if (data.selectedTarget) {
      const target = data.selectedTarget;
      const { x, y } = getDisplayPosition(target, mod);
      const s = 15;

      // 6.1. Пунктирный пеленг от центра базы к выбранной цели
      const dxBase = x - radarX;
      const dyBase = y - radarY;
      const distBase = Math.hypot(dxBase, dyBase);
      if (distBase > 32) {
        const bx = dxBase / distBase;
        const by = dyBase / distBase;
        dynamicGraphics.lineStyle(1, colors.selectedBox, RADAR_VISUAL_CONFIG.bearingAlpha);
        drawDashedLine(
          dynamicGraphics,
          radarX + bx * 12,
          radarY + by * 12,
          x - bx * 17,
          y - by * 17,
          RADAR_VISUAL_CONFIG.bearingDashLen,
          RADAR_VISUAL_CONFIG.bearingGapLen,
        );
      }

      // 6.2. Прогнозный вектор курса цели и стрелка направления
      const dirX = Math.cos(target.headingRad);
      const dirY = Math.sin(target.headingRad);
      const vecLen = Math.min(
        RADAR_VISUAL_CONFIG.vectorMaxLen,
        Math.max(
          RADAR_VISUAL_CONFIG.vectorMinLen,
          target.speed * RADAR_VISUAL_CONFIG.vectorSpeedScale,
        ),
      );
      const startX = x + dirX * 16;
      const startY = y + dirY * 16;
      let endX = startX + dirX * vecLen;
      let endY = startY + dirY * vecLen;

      // Ограничиваем кончик вектора внутренней кромкой стекла радара
      const endDistFromCenter = Math.hypot(endX - radarX, endY - radarY);
      if (endDistFromCenter > radarRadius - 4) {
        const shrink = Math.max(8, vecLen - (endDistFromCenter - (radarRadius - 4)));
        endX = startX + dirX * shrink;
        endY = startY + dirY * shrink;
      }

      const flowSpeed = Math.max(
        RADAR_VISUAL_CONFIG.vectorFlowMinPxPerSec,
        target.speed * RADAR_VISUAL_CONFIG.vectorFlowSpeedScale,
      );
      const flowOffset = data.timeNow * 0.001 * flowSpeed;
      dynamicGraphics.lineStyle(1.4, colors.selectedBox, RADAR_VISUAL_CONFIG.vectorAlpha);
      drawDashedLine(dynamicGraphics, startX, startY, endX, endY, 6, 4, flowOffset);

      const backA = target.headingRad + Math.PI;
      const arrowLen = 6;
      dynamicGraphics.beginPath();
      dynamicGraphics.moveTo(
        endX + Math.cos(backA + 0.48) * arrowLen,
        endY + Math.sin(backA + 0.48) * arrowLen,
      );
      dynamicGraphics.lineTo(endX, endY);
      dynamicGraphics.lineTo(
        endX + Math.cos(backA - 0.48) * arrowLen,
        endY + Math.sin(backA - 0.48) * arrowLen,
      );
      dynamicGraphics.strokePath();

      // 6.3. Угловая рамка захвата [ · ]
      dynamicGraphics.lineStyle(1.5, colors.selectedBox, 0.95);

      dynamicGraphics.beginPath();
      dynamicGraphics.moveTo(x - s, y - s + 5);
      dynamicGraphics.lineTo(x - s, y - s);
      dynamicGraphics.lineTo(x - s + 5, y - s);
      dynamicGraphics.moveTo(x + s - 5, y - s);
      dynamicGraphics.lineTo(x + s, y - s);
      dynamicGraphics.lineTo(x + s, y - s + 5);
      dynamicGraphics.moveTo(x - s, y + s - 5);
      dynamicGraphics.lineTo(x - s, y + s);
      dynamicGraphics.lineTo(x - s + 5, y + s);
      dynamicGraphics.moveTo(x + s - 5, y + s);
      dynamicGraphics.lineTo(x + s, y + s);
      dynamicGraphics.lineTo(x + s, y + s - 5);
      dynamicGraphics.strokePath();
    }

    // 6.5. Ракеты-перехватчики ПВО и инверсионные следы
    renderInterceptors(dynamicGraphics, data.interceptors);

    // 6.7. Декоративный дрон зачистки ложных целей
    data.sweeperDrone?.render(dynamicGraphics);

    // 6.8. Воздушный бой и спасение союзника
    data.dogfightRescue?.render(dynamicGraphics);

    // 6.9. Заградительный ракетный налёт и осветительные фаеры
    data.barrageSalvo?.render(dynamicGraphics);

    // 6.95. Низковысотный штурмовик ПМВ («Стриж»)
    data.terrainHugger?.render(dynamicGraphics);

    // 6.98. Сверхзвуковой разведчик-невидимка «Сокол»
    data.supersonicRecon?.render(dynamicGraphics);

    // 6.99. Особый многофазный босс волны
    data.bossManager?.render(dynamicGraphics);

    // 7. Эффекты взрывов и ударных волн
    renderExplosions(dynamicGraphics, data.explosions);

    // 8. Аутентичный экранный целеуказатель СУО для первого контакта (телефон + ПК)
    renderOnboardingCallout(data);
  };

  /**
   * Отрисовка сходящейся воронки автосопровождения и радиальной выноски внутри купола радара
   */
  const renderOnboardingCallout = (data: RadarRenderData): void => {
    if (data.onboardingStage !== 'acquire') {
      hintLabelText.setVisible(false);
      return;
    }

    const { radarX, radarY, colors } = GAME_CONFIG;
    const focusCandidates = data.targets.filter(
      (t) =>
        !t.isJammer &&
        !t.isTerrainHugger &&
        !t.isRecon &&
        !t.isTargeted &&
        !t.markedAs &&
        t.alpha > 0.05,
    );
    let focusTarget: GameTarget | null = null;
    let bestDist = Infinity;
    for (const candidate of focusCandidates) {
      const d = Math.hypot(candidate.x - radarX, candidate.y - radarY);
      if (d < bestDist) {
        bestDist = d;
        focusTarget = candidate;
      }
    }

    if (!focusTarget) {
      hintLabelText.setVisible(false);
      return;
    }

    const fadeAlpha = Math.min(1, focusTarget.alpha * 1.35);
    const tx = focusTarget.x;
    const ty = focusTarget.y;

    const cycle = ((data.timeNow * 0.001) / RADAR_ONBOARDING_CONFIG.ringPeriodSec) % 1;
    const ringR = Phaser.Math.Linear(
      RADAR_ONBOARDING_CONFIG.ringMaxRadius,
      RADAR_ONBOARDING_CONFIG.ringMinRadius,
      cycle,
    );
    const ringAlpha = Math.sin(cycle * Math.PI) * 0.85 * fadeAlpha;

    dynamicGraphics.lineStyle(1.4, colors.selectedBox, ringAlpha);
    dynamicGraphics.strokeCircle(tx, ty, ringR);

    // 4 диагональные риски прицеливания под 45°
    const rIn = RADAR_ONBOARDING_CONFIG.reticleInner;
    const rOut = RADAR_ONBOARDING_CONFIG.reticleOuter;
    dynamicGraphics.lineStyle(1.4, colors.blipCore, 0.72 * fadeAlpha);
    dynamicGraphics.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = Math.PI * 0.25 + (i * Math.PI) / 2;
      dynamicGraphics.moveTo(tx + Math.cos(a) * rIn, ty + Math.sin(a) * rIn);
      dynamicGraphics.lineTo(tx + Math.cos(a) * rOut, ty + Math.sin(a) * rOut);
    }
    dynamicGraphics.strokePath();

    // Внутренняя выноска-лидер всегда направлена к центру круга, чтобы оставаться внутри купола
    const dirX = tx >= radarX ? -1 : 1;
    const dirY = ty >= radarY ? -1 : 1;
    const elbowX = tx + dirX * RADAR_ONBOARDING_CONFIG.elbowOffset;
    const elbowY = ty + dirY * RADAR_ONBOARDING_CONFIG.elbowOffset;
    const shelfLen = Math.max(
      RADAR_ONBOARDING_CONFIG.shelfLength,
      Math.ceil(hintLabelText.width) + 10,
    );
    const shelfEndX = elbowX + dirX * shelfLen;

    dynamicGraphics.lineStyle(1.2, colors.selectedBox, 0.75 * fadeAlpha);
    dynamicGraphics.beginPath();
    dynamicGraphics.moveTo(tx + dirX * 9, ty + dirY * 9);
    dynamicGraphics.lineTo(elbowX, elbowY);
    dynamicGraphics.lineTo(shelfEndX, elbowY);
    dynamicGraphics.strokePath();

    hintLabelText.setOrigin(dirX > 0 ? 0 : 1, 1);
    hintLabelText.setPosition(
      Math.round(elbowX + dirX * 4),
      Math.round(elbowY - 3),
    );
    hintLabelText.setAlpha(0.92 * fadeAlpha);
    hintLabelText.setVisible(true);
  };

  // Отрисовываем сетку сразу при создании
  renderStaticGrid();

  return {
    staticGraphics,
    dynamicGraphics,
    get beamAngle() {
      return beamAngle;
    },
    get beamDirection() {
      return currentBeamDirection;
    },
    get currentBeamSpeed() {
      return currentBeamSpeed;
    },
    reset,
    setWaveSpeed,
    getDisplayPosition,
    updateBeam,
    renderStaticGrid,
    renderDynamic,
    setVisible: (visible: boolean) => {
      staticGraphics.setVisible(visible);
      dynamicGraphics.setVisible(visible);
      for (const lbl of staticGridLabels) {
        lbl.setVisible(visible);
      }
      if (!visible) hintLabelText.setVisible(false);
    },
  };
}
