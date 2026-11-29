import Phaser from 'phaser';

export type AbilityId =
  | 'radar_pulse'
  | 'tactical_stasis'
  | 'defense_dome'
  | 'emp_sweep'
  | 'field_drop';

/**
 * Конфигурация системы активных способностей и их ротации каждые 3 волны
 */
export const ABILITY_CONFIG = {
  firstUnlockWave: 3, // Первая выдача/выбор способности на 3-й волне
  intervalWaves: 3, // Перезапись способности каждые 3 волны (3, 6, 9...)
  draftChoicesCount: 3, // Количество карточек на выбор
  stasisDurationSec: 4.5, // Длительность замедления времени (сек)
  stasisSpeedFactor: 0.3, // Скорость целей в стазисе (30%)
  domeDurationSec: 6.0, // Длительность ближнего защитного купола ПВО (сек)
  pulseDurationSec: 1.25, // Длительность волны РЛС-импульса (сек)
  empDurationSec: 0.9, // Длительность ЭМИ-волны (сек)
  empJammerSuppressSec: 4.0, // Подавление самолёта РЭБ от ЭМИ (сек)
  fieldDropMissiles: 2, // Бонус ракет от полевого сброса
  fieldDropHeal: 12, // Лечение базы от полевого сброса (HP)
  charges: {
    radar_pulse: 4,
    tactical_stasis: 5,
    defense_dome: 5,
    emp_sweep: 4,
    field_drop: 5,
  },
  chargeOnThreatKill: 1.0, // Заряд за сбитую угрозу
  chargeOnCorrectMark: 0.5, // Заряд за спасённого союзника / ловушку
  passiveChargePerSec: 0.08, // Медленная фоновая подзарядка в бою
} as const;

const formatSec = (sec: number): string =>
  Number.isInteger(sec) ? String(sec) : sec.toFixed(1);

const formatMissilesCount = (count: number): string => {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${count} ракет`;
  if (mod10 === 1) return `${count} ракета`;
  if (mod10 >= 2 && mod10 <= 4) return `${count} ракеты`;
  return `${count} ракет`;
};

const stasisSpeedPct = Math.round(ABILITY_CONFIG.stasisSpeedFactor * 100);
const stasisSecText = formatSec(ABILITY_CONFIG.stasisDurationSec);
const domeSecText = formatSec(ABILITY_CONFIG.domeDurationSec);
const empSecText = formatSec(ABILITY_CONFIG.empJammerSuppressSec);
const fieldMissilesText = formatMissilesCount(ABILITY_CONFIG.fieldDropMissiles);

export interface AbilityDefinition {
  readonly id: AbilityId;
  readonly title: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly tooltipDesc: string;
  readonly chargeTierLabel: string;
  readonly chargeNeeded: number;
  readonly accentColor: string;
  readonly borderColor: number;
}

/**
 * Каталог 5 активных способностей с разной тактической ролью
 */
export const ABILITY_DEFS: readonly AbilityDefinition[] = [
  {
    id: 'radar_pulse',
    title: 'РЛС-ИМПУЛЬС',
    shortLabel: 'ИМПУЛЬС',
    subtitle: 'Раскрывает все цели\nна радаре и выводит\n«Стрижа» из тени',
    tooltipDesc: 'РАСКРЫВАЕТ ВСЕ ЦЕЛИ И ТЕНЬ ПМВ',
    chargeTierLabel: `ЗАРЯД: ${ABILITY_CONFIG.charges.radar_pulse}`,
    chargeNeeded: ABILITY_CONFIG.charges.radar_pulse,
    accentColor: '#38bdf8',
    borderColor: 0x0284c7,
  },
  {
    id: 'tactical_stasis',
    title: 'КРИО-СТАЗИС',
    shortLabel: 'СТАЗИС',
    subtitle: `Замедляет цели до ${stasisSpeedPct}%\nна ${stasisSecText} сек. Луч и ракеты\nлетят как обычно`,
    tooltipDesc: `ЦЕЛИ НА ${stasisSpeedPct}% СКОРОСТИ (${stasisSecText} СЕК)`,
    chargeTierLabel: `ЗАРЯД: ${ABILITY_CONFIG.charges.tactical_stasis}`,
    chargeNeeded: ABILITY_CONFIG.charges.tactical_stasis,
    accentColor: '#67e8f9',
    borderColor: 0x06b6d4,
  },
  {
    id: 'defense_dome',
    title: 'КУПОЛ ПВО',
    shortLabel: 'КУПОЛ',
    subtitle: `Барьер на ${domeSecText} сек у базы:\nсбивает врагов вблизи,\nсвоих пропускает`,
    tooltipDesc: `ЩИТ ВОКРУГ БАЗЫ НА ${domeSecText} СЕК`,
    chargeTierLabel: `ЗАРЯД: ${ABILITY_CONFIG.charges.defense_dome}`,
    chargeNeeded: ABILITY_CONFIG.charges.defense_dome,
    accentColor: '#facc15',
    borderColor: 0xeab308,
  },
  {
    id: 'emp_sweep',
    title: 'ЭМИ-ЗАЧИСТКА',
    shortLabel: 'ЭМИ',
    subtitle: `Снимает все ловушки\nи на ${empSecText} сек глушит\nпомехи РЭБ`,
    tooltipDesc: `УБИРАЕТ ЛОВУШКИ И ГЛУШИТ РЭБ (${empSecText} СЕК)`,
    chargeTierLabel: `ЗАРЯД: ${ABILITY_CONFIG.charges.emp_sweep}`,
    chargeNeeded: ABILITY_CONFIG.charges.emp_sweep,
    accentColor: '#c084fc',
    borderColor: 0xa855f7,
  },
  {
    id: 'field_drop',
    title: 'ПОЛЕВОЙ СБРОС',
    shortLabel: 'СБРОС',
    subtitle: `+${fieldMissilesText} в БК\nи +${ABILITY_CONFIG.fieldDropHeal} HP базе.\nАварийный резерв`,
    tooltipDesc: `+${fieldMissilesText.toUpperCase()} В БК И +${ABILITY_CONFIG.fieldDropHeal} HP БАЗЕ`,
    chargeTierLabel: `ЗАРЯД: ${ABILITY_CONFIG.charges.field_drop}`,
    chargeNeeded: ABILITY_CONFIG.charges.field_drop,
    accentColor: '#4ade80',
    borderColor: 0x22c55e,
  },
];

export interface AbilityManager {
  readonly activeAbility: AbilityDefinition | null;
  readonly charge: number;
  readonly chargeRatio: number;
  readonly isReady: boolean;
  readonly hasActivatedOnce: boolean;
  readonly stasisRemaining: number;
  readonly domeRemaining: number;
  readonly pulseProgress: number | null;
  readonly empProgress: number | null;
  shouldOfferDraftOnWave: (wave: number) => boolean;
  rollDraftChoices: () => AbilityDefinition[];
  selectAbility: (id: AbilityId) => AbilityDefinition;
  addCharge: (amount: number) => boolean;
  consumeAndTrigger: () => AbilityDefinition | null;
  update: (dt: number) => boolean;
  reset: () => void;
}

/**
 * Фабрика менеджера активных способностей и их обязательной ротации
 */
export function createAbilityManager(): AbilityManager {
  let activeAbility: AbilityDefinition | null = null;
  let charge = 0;
  let hasActivatedOnce = false;
  let stasisRemaining = 0;
  let domeRemaining = 0;
  let pulseAge = -1;
  let empAge = -1;

  const reset = (): void => {
    activeAbility = null;
    charge = 0;
    hasActivatedOnce = false;
    stasisRemaining = 0;
    domeRemaining = 0;
    pulseAge = -1;
    empAge = -1;
  };

  const shouldOfferDraftOnWave = (wave: number): boolean =>
    wave >= ABILITY_CONFIG.firstUnlockWave &&
    (wave - ABILITY_CONFIG.firstUnlockWave) % ABILITY_CONFIG.intervalWaves === 0;

  const rollDraftChoices = (): AbilityDefinition[] => {
    // Строго исключаем текущую активную способность, вынуждая менять стиль каждые 3 волны
    const candidates = ABILITY_DEFS.filter(
      (def) => !activeAbility || def.id !== activeAbility.id,
    );
    const shuffled = Phaser.Utils.Array.Shuffle([...candidates]);
    return shuffled.slice(0, ABILITY_CONFIG.draftChoicesCount);
  };

  const selectAbility = (id: AbilityId): AbilityDefinition => {
    const found = ABILITY_DEFS.find((d) => d.id === id) ?? ABILITY_DEFS[0];
    activeAbility = found;
    // Новая способность выдаётся сразу полностью заряженной для мгновенной отдачи
    charge = found.chargeNeeded;
    stasisRemaining = 0;
    domeRemaining = 0;
    pulseAge = -1;
    empAge = -1;
    return found;
  };

  const addCharge = (amount: number): boolean => {
    if (!activeAbility || amount <= 0) return false;
    const wasReady = charge >= activeAbility.chargeNeeded;
    charge = Math.min(activeAbility.chargeNeeded, charge + amount);
    return !wasReady && charge >= activeAbility.chargeNeeded;
  };

  const consumeAndTrigger = (): AbilityDefinition | null => {
    if (!activeAbility || charge < activeAbility.chargeNeeded) return null;
    charge = 0;
    hasActivatedOnce = true;

    if (activeAbility.id === 'tactical_stasis') {
      stasisRemaining = ABILITY_CONFIG.stasisDurationSec;
    } else if (activeAbility.id === 'defense_dome') {
      domeRemaining = ABILITY_CONFIG.domeDurationSec;
    } else if (activeAbility.id === 'radar_pulse') {
      pulseAge = 0;
    } else if (activeAbility.id === 'emp_sweep') {
      empAge = 0;
    }

    return activeAbility;
  };

  const update = (dt: number): boolean => {
    if (stasisRemaining > 0) {
      stasisRemaining = Math.max(0, stasisRemaining - dt);
    }
    if (domeRemaining > 0) {
      domeRemaining = Math.max(0, domeRemaining - dt);
    }
    if (pulseAge >= 0) {
      pulseAge += dt;
      if (pulseAge >= ABILITY_CONFIG.pulseDurationSec) {
        pulseAge = -1;
      }
    }
    if (empAge >= 0) {
      empAge += dt;
      if (empAge >= ABILITY_CONFIG.empDurationSec) {
        empAge = -1;
      }
    }

    return addCharge(ABILITY_CONFIG.passiveChargePerSec * dt);
  };

  return {
    get activeAbility() {
      return activeAbility;
    },
    get charge() {
      return charge;
    },
    get chargeRatio() {
      if (!activeAbility || activeAbility.chargeNeeded <= 0) return 0;
      return Math.min(1, charge / activeAbility.chargeNeeded);
    },
    get isReady() {
      return Boolean(activeAbility && charge >= activeAbility.chargeNeeded);
    },
    get hasActivatedOnce() {
      return hasActivatedOnce;
    },
    get stasisRemaining() {
      return stasisRemaining;
    },
    get domeRemaining() {
      return domeRemaining;
    },
    get pulseProgress() {
      if (pulseAge < 0) return null;
      return Math.min(1, pulseAge / ABILITY_CONFIG.pulseDurationSec);
    },
    get empProgress() {
      if (empAge < 0) return null;
      return Math.min(1, empAge / ABILITY_CONFIG.empDurationSec);
    },
    shouldOfferDraftOnWave,
    rollDraftChoices,
    selectAbility,
    addCharge,
    consumeAndTrigger,
    update,
    reset,
  };
}
