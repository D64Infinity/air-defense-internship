import Phaser from 'phaser';
import { GAME_CONFIG, type TargetType } from './gameConfig';

export type WaveModifierId =
  | 'ally_convoy'
  | 'beam_glitch'
  | 'radio_silence'
  | 'blind_sector'
  | 'low_horizon'
  | 'chaff_storm'
  | 'phosphor_freeze'
  | 'afterburner_raid'
  | 'recon_hunt';

/**
 * Конфигурация системы случайных модификаторов (правил) волны
 */
export const WAVE_MODIFIERS_CONFIG = {
  minWave: 2, // 1-я волна остаётся чистой для комфортного старта/обучения
  triggerChance: 0.65, // 65% шанс правила на волну (если прошлая была без правила — 100%)
  historyNoRepeat: 2, // последние 2 сработавших правила не выпадают подряд
  blindSectorSpanRad: Math.PI / 2, // ширина глухой зоны помех (90 градусов)
  blindSectorMaxAlpha: 0.34, // максимальная яркость отметок внутри слепого сектора
  beamGlitchIntervalMinSec: 2.6, // мин. интервал до заклинивания/реверса луча (сек)
  beamGlitchIntervalMaxSec: 4.4, // макс. интервал до сбоя луча (сек)
  beamGlitchStallSec: 0.45, // пауза подклинивания привода перед сменой стороны (сек)
  lowHorizonRadiusFactor: 0.72, // граница видимости без дымки (72% радиуса радара)
  lowHorizonMistAlpha: 0.14, // тусклость отметок за горизонтом
  phosphorFreezeFadeMult: 2.15, // ускорение затухания замерших отметок
} as const;

export interface WaveModifierDefinition {
  readonly id: WaveModifierId;
  readonly minWave: number;
  readonly title: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly hudTag: string;
  readonly accentColor: string;
  readonly borderColor: number;
  readonly typeWeightsOverride?: Partial<Record<TargetType, number>>;
  readonly targetSpeedMultiplier?: number;
  readonly spawnIntervalMultiplier?: number;
  readonly decoyHeadOnChance?: number;
  readonly beamDirection?: 1 | -1;
  readonly beamSpeedMultiplier?: number;
  readonly beamGlitch?: boolean;
  readonly scanDisabled?: boolean;
  readonly interceptorCostOverride?: number;
  readonly creditsMultiplier?: number;
  readonly hasBlindSector?: boolean;
  readonly lowHorizonRadiusFactor?: number;
  readonly frozenFastFade?: boolean;
  readonly blipFadeMultiplier?: number;
  readonly extraReconFlights?: number;
}

export interface ActiveWaveModifier extends WaveModifierDefinition {
  readonly blindSectorStartAngle?: number;
  readonly blindSectorSpanRad?: number;
}

/**
 * Параметры баланса отдельных правил волны (источник истины для логики и описаний)
 */
const WAVE_MODIFIER_PARAMS = {
  allyConvoySpawnIntervalMult: 0.78,
  radioSilenceCreditsMult: 1.25,
  blindSectorCreditsMult: 1.15,
  chaffStormIntervalMult: 0.80,
  chaffStormHeadOnChance: 0.85,
  chaffStormDecoyWeight: 50,
  afterburnerSpeedMult: 1.25,
  afterburnerSpawnIntervalMult: 1.12,
  reconHuntExtraFlights: 2,
} as const;

const toBonusPct = (multiplier: number): number => Math.round((multiplier - 1) * 100);

const radioCreditsPct = toBonusPct(WAVE_MODIFIER_PARAMS.radioSilenceCreditsMult);
const blindSectorDeg = Math.round(
  Phaser.Math.RadToDeg(WAVE_MODIFIERS_CONFIG.blindSectorSpanRad),
);
const horizonPct = Math.round(WAVE_MODIFIERS_CONFIG.lowHorizonRadiusFactor * 100);
const afterburnerSpeedPct = toBonusPct(WAVE_MODIFIER_PARAMS.afterburnerSpeedMult);
const afterburnerIntervalPct = toBonusPct(
  WAVE_MODIFIER_PARAMS.afterburnerSpawnIntervalMult,
);
const reconFlightsLabel =
  WAVE_MODIFIER_PARAMS.reconHuntExtraFlights === 2
    ? 'ДВОЙНОЙ ВЫЛЕТ'
    : `${WAVE_MODIFIER_PARAMS.reconHuntExtraFlights} ВЫЛЕТА`;

/**
 * Каталог правил волн: каждое меняет ощущения от игры и требует своей тактики
 */
export const WAVE_MODIFIER_DEFS: readonly WaveModifierDefinition[] = [
  {
    id: 'ally_convoy',
    minWave: 2,
    title: 'КОНВОЙ СОЮЗНИКОВ',
    shortLabel: 'КОНВОЙ',
    subtitle: 'ПЛОТНЫЙ ПОТОК СВОИХ БОРТОВ • ОСТОРОЖНЕЕ С ОГНЁМ',
    hudTag: 'ПРАВИЛО: КОНВОЙ (МНОГО СВОИХ • ЧАЩЕ СПАВН)',
    accentColor: '#4ade80',
    borderColor: 0x22c55e,
    typeWeightsOverride: { friend: 52, bomber: 22, missile: 16, decoy: 10 },
    spawnIntervalMultiplier: WAVE_MODIFIER_PARAMS.allyConvoySpawnIntervalMult,
  },
  {
    id: 'beam_glitch',
    minWave: 2,
    title: 'СБОЙ ПРИВОДА РЛС',
    shortLabel: 'ПРИВОД',
    subtitle: 'АНТЕННА КЛИНИТ И САМА МЕНЯЕТ НАПРАВЛЕНИЕ ВРАЩЕНИЯ',
    hudTag: 'ПРАВИЛО: СБОЙ ПРИВОДА (КЛИН И РЕВЕРС ЛУЧА)',
    accentColor: '#38bdf8',
    borderColor: 0x0284c7,
    beamGlitch: true,
  },
  {
    id: 'radio_silence',
    minWave: 3,
    title: 'РАДИОМОЛЧАНИЕ',
    shortLabel: 'ТИШИНА',
    subtitle: `СКАНЕР ОТКЛЮЧЁН • ОПОЗНАНИЕ ПО ЭПР И КУРСУ • +${radioCreditsPct}% КРЕДИТОВ`,
    hudTag: `ПРАВИЛО: РАДИОМОЛЧАНИЕ (БЕЗ СКАНА • +${radioCreditsPct}% CR)`,
    accentColor: '#facc15',
    borderColor: 0xeab308,
    scanDisabled: true,
    creditsMultiplier: WAVE_MODIFIER_PARAMS.radioSilenceCreditsMult,
  },
  {
    id: 'blind_sector',
    minWave: 3,
    title: 'МЁРТВЫЙ СЕКТОР',
    shortLabel: 'СЕКТОР',
    subtitle: `КВАДРАНТ ${blindSectorDeg}° В ПОМЕХАХ • ТУСКЛАЯ ЗАСВЕТКА ЦЕЛЕЙ`,
    hudTag: `ПРАВИЛО: МЁРТВЫЙ СЕКТОР (ПОМЕХИ В КВАДРАНТЕ ${blindSectorDeg}°)`,
    accentColor: '#f97316',
    borderColor: 0xea580c,
    hasBlindSector: true,
    creditsMultiplier: WAVE_MODIFIER_PARAMS.blindSectorCreditsMult,
  },
  {
    id: 'low_horizon',
    minWave: 3,
    title: 'СРЕЗАННЫЙ ГОРИЗОНТ',
    shortLabel: 'ГОРИЗОНТ',
    subtitle: `КРАЙ >${horizonPct}% РАДАРА В ДЫМКЕ • ЗАХВАТ ТОЛЬКО ВНУТРИ`,
    hudTag: `ПРАВИЛО: ГОРИЗОНТ (КРАЙ >${horizonPct}% В ДЫМКЕ)`,
    accentColor: '#94a3b8',
    borderColor: 0x64748b,
    lowHorizonRadiusFactor: WAVE_MODIFIERS_CONFIG.lowHorizonRadiusFactor,
  },
  {
    id: 'chaff_storm',
    minWave: 3,
    title: 'ДИПОЛЬНЫЙ ШКВАЛ',
    shortLabel: 'ДИПОЛИ',
    subtitle: `ШКВАЛ ЛОВУШЕК (~${WAVE_MODIFIER_PARAMS.chaffStormDecoyWeight}%) В ЛОБ К БАЗЕ • БЕРЕГИТЕ РАКЕТЫ`,
    hudTag: 'ПРАВИЛО: ДИПОЛЬНЫЙ ШКВАЛ (МАССОВЫЕ ЛОВУШКИ)',
    accentColor: '#eab308',
    borderColor: 0xca8a04,
    typeWeightsOverride: {
      decoy: WAVE_MODIFIER_PARAMS.chaffStormDecoyWeight,
      missile: 24,
      bomber: 14,
      friend: 12,
    },
    spawnIntervalMultiplier: WAVE_MODIFIER_PARAMS.chaffStormIntervalMult,
    decoyHeadOnChance: WAVE_MODIFIER_PARAMS.chaffStormHeadOnChance,
  },
  {
    id: 'phosphor_freeze',
    minWave: 3,
    title: 'СТАТИЧНЫЙ ФОСФОР',
    shortLabel: 'ОТСЕЧКА',
    subtitle: 'МЕТКИ ЗАСТЫВАЮТ НА МЕСТЕ ЗАСЕЧКИ ЛУЧА И БЫСТРО ГАСНУТ',
    hudTag: 'ПРАВИЛО: ОТСЕЧКА (СТОП-КАДР МЕТОК + БЫСТРОЕ ЗАТУХАНИЕ)',
    accentColor: '#2dd4bf',
    borderColor: 0x0d9488,
    frozenFastFade: true,
    blipFadeMultiplier: WAVE_MODIFIERS_CONFIG.phosphorFreezeFadeMult,
  },
  {
    id: 'afterburner_raid',
    minWave: 3,
    title: 'ФОРСАЖНЫЙ НАЛЁТ',
    shortLabel: 'ФОРСАЖ',
    subtitle: `СКОРОСТЬ ЦЕЛЕЙ +${afterburnerSpeedPct}% • ИНТЕРВАЛ СПАВНА +${afterburnerIntervalPct}%`,
    hudTag: `ПРАВИЛО: ФОРСАЖ (+${afterburnerSpeedPct}% СКОРОСТЬ • +${afterburnerIntervalPct}% ИНТЕРВАЛ)`,
    accentColor: '#f87171',
    borderColor: 0xef4444,
    targetSpeedMultiplier: WAVE_MODIFIER_PARAMS.afterburnerSpeedMult,
    spawnIntervalMultiplier: WAVE_MODIFIER_PARAMS.afterburnerSpawnIntervalMult,
  },
  {
    id: 'recon_hunt',
    minWave: 4,
    title: 'ВОЗДУШНАЯ РАЗВЕДКА',
    shortLabel: 'СОКОЛ',
    subtitle: `${reconFlightsLabel} РАЗВЕДЧИКА «СОКОЛ» • СКОРОСТНЫЕ ЦЕЛИ`,
    hudTag: `ПРАВИЛО: РАЗВЕДКА (${reconFlightsLabel} «СОКОЛА»)`,
    accentColor: '#67e8f9',
    borderColor: 0x06b6d4,
    typeWeightsOverride: { missile: 42, decoy: 24, bomber: 20, friend: 14 },
    extraReconFlights: WAVE_MODIFIER_PARAMS.reconHuntExtraFlights,
  },
];

/**
 * Проверка нахождения точки (x, y) за срезанным радиогоризонтом модификатора
 */
export function isOutsideLowHorizon(
  modifier: ActiveWaveModifier | null | undefined,
  x: number,
  y: number,
): boolean {
  if (!modifier?.lowHorizonRadiusFactor) return false;
  const dist = Math.hypot(x - GAME_CONFIG.radarX, y - GAME_CONFIG.radarY);
  return dist > GAME_CONFIG.radarRadius * modifier.lowHorizonRadiusFactor;
}

/**
 * Проверка попадания координат (x, y) внутрь слепого сектора активного модификатора
 */
export function isPointInBlindSector(
  modifier: ActiveWaveModifier | null | undefined,
  x: number,
  y: number,
): boolean {
  if (
    !modifier?.hasBlindSector ||
    modifier.blindSectorStartAngle === undefined ||
    modifier.blindSectorSpanRad === undefined
  ) {
    return false;
  }

  const dx = x - GAME_CONFIG.radarX;
  const dy = y - GAME_CONFIG.radarY;
  const dist = Math.hypot(dx, dy);
  if (dist < GAME_CONFIG.baseRadius + 10) return false;

  const twoPi = Math.PI * 2;
  const angle = ((Math.atan2(dy, dx) % twoPi) + twoPi) % twoPi;
  const delta = ((angle - modifier.blindSectorStartAngle) % twoPi + twoPi) % twoPi;
  return delta <= modifier.blindSectorSpanRad;
}

export interface WaveModifierManager {
  readonly current: ActiveWaveModifier | null;
  rollForWave: (wave: number, isSpecialWave: boolean) => ActiveWaveModifier | null;
  reset: () => void;
}

/**
 * Фабрика менеджера модификаторов волн
 */
export function createWaveModifierManager(): WaveModifierManager {
  let current: ActiveWaveModifier | null = null;
  let recentIds: WaveModifierId[] = [];
  let hadModifierLastEligibleWave = false;

  const reset = (): void => {
    current = null;
    recentIds = [];
    hadModifierLastEligibleWave = false;
  };

  const rollForWave = (
    wave: number,
    isSpecialWave: boolean,
  ): ActiveWaveModifier | null => {
    current = null;

    if (isSpecialWave || wave < WAVE_MODIFIERS_CONFIG.minWave) {
      hadModifierLastEligibleWave = false;
      return null;
    }

    // Не даём двум «пустым» волнам идти подряд — держим динамику
    const mustTrigger = !hadModifierLastEligibleWave;
    const willTrigger = mustTrigger || Math.random() < WAVE_MODIFIERS_CONFIG.triggerChance;
    if (!willTrigger) {
      hadModifierLastEligibleWave = false;
      return null;
    }

    const eligible = WAVE_MODIFIER_DEFS.filter(
      (def) => def.minWave <= wave && !recentIds.includes(def.id),
    );
    const pool =
      eligible.length > 0
        ? eligible
        : WAVE_MODIFIER_DEFS.filter((def) => def.minWave <= wave);

    if (pool.length === 0) {
      hadModifierLastEligibleWave = false;
      return null;
    }

    const picked = pool[Phaser.Math.Between(0, pool.length - 1)];
    recentIds.push(picked.id);
    if (recentIds.length > WAVE_MODIFIERS_CONFIG.historyNoRepeat) {
      recentIds.shift();
    }

    hadModifierLastEligibleWave = true;

    if (picked.hasBlindSector) {
      current = {
        ...picked,
        blindSectorStartAngle: Phaser.Math.FloatBetween(0, Math.PI * 2),
        blindSectorSpanRad: WAVE_MODIFIERS_CONFIG.blindSectorSpanRad,
      };
    } else {
      current = { ...picked };
    }

    return current;
  };

  return {
    get current() {
      return current;
    },
    rollForWave,
    reset,
  };
}
