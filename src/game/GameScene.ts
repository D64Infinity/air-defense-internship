import Phaser from 'phaser';
import { track } from '../analytics';
import {
  setGameplayActive,
  signalLoadingReady,
  subscribeExternalPause,
} from '../platform/yandex';
import { subscribeVkPause } from '../platform/vk';
import {
  GAME_CONFIG,
  type DecisionChoice,
  type GameTarget,
} from './gameConfig';
import {
  createExplosion,
  updateExplosions,
  type ExplosionEffect,
} from './effects';
import {
  createGameOverOverlay,
  createPauseOverlay,
  createBriefingOverlay,
  createArchiveOverlay,
  createHud,
  TELEMETRY_HINT_CONFIG,
  type GameOverOverlay,
  type PauseOverlay,
  type BriefingOverlay,
  type ArchiveOverlay,
  type HudManager,
  type WaveRuleBannerData,
} from './ui';
import {
  loadDutyArchive,
  recordDutyShift,
  clearDutyArchive,
  type DutyArchiveData,
} from './archive';
import { createAlertManager, type AlertManager } from './alerts';
import { createMainMenu, type MainMenuManager } from './mainMenu';
import { setupGameInputs } from './input';
import { createRadarRender, type OnboardingStage, type RadarRender } from './radarRender';
import { createSpawner, SPAWNER_CONFIG, type TargetSpawner } from './spawner';
import {
  createTacticalEventsManager,
  type TacticalEventManager,
  EVENT_CONFIG,
} from './events';
import { createScoreTracker, type ScoreTracker } from './scoring';
import { createArmory, type ArmoryTracker } from './armory';
import { createStatsTracker, type StatsTracker } from './stats';
import { createSoundSystem, type SoundSystem } from './audio';
import { AmbientBackground } from './background';
import {
  createInterceptorManager,
  type InterceptorManager,
  getDistToBase,
  findTargetsNear,
  updateTargetsSimulation,
  type TargetSimulationEvent,
  createSweeperDroneManager,
  type SweeperDroneManager,
  createDogfightRescueManager,
  type DogfightRescueManager,
  createBarrageSalvoManager,
  type BarrageSalvoManager,
  BARRAGE_CONFIG,
  createJammerAircraftManager,
  type JammerAircraftManager,
  JAMMER_CONFIG,
  createTerrainHuggerManager,
  type TerrainHuggerManager,
  TERRAIN_HUGGER_CONFIG,
  createWeatherFrontManager,
  type WeatherFrontManager,
  WEATHER_FRONT_CONFIG,
  createSupersonicReconManager,
  type SupersonicReconManager,
  SUPERSONIC_RECON_CONFIG,
  createBossWaveManager,
  type BossWaveManager,
  type BossWaveContext,
  isBossWaveNumber,
  BOSS_CONFIG,
} from './units';
import {
  createWaveModifierManager,
  isOutsideLowHorizon,
  type WaveModifierManager,
} from './waveModifiers';
import {
  ABILITY_CONFIG,
  createAbilityManager,
  type AbilityDefinition,
  type AbilityId,
  type AbilityManager,
} from './abilities';
import {
  createAbilityButtonWidget,
  createAbilityDraftOverlay,
  type AbilityButtonWidget,
  type AbilityDraftOverlay,
} from './abilityOverlay';

interface WaveMetrics {
  damageTaken: number;
  missedThreats: number;
  friendlyFire: number;
}

export class GameScene extends Phaser.Scene {
  private static hasSeenBriefing = true; /* !!! ВРЕМЕННО TRUE !!! НЕ ТРОГАТЬ!!! */
  private static hasGraduatedOnboarding = false;

  private ambientBg!: AmbientBackground;
  private radarRender!: RadarRender;
  private hud!: HudManager;
  private alerts!: AlertManager;
  private gameOverOverlay!: GameOverOverlay;
  private pauseOverlay!: PauseOverlay;
  private briefingOverlay!: BriefingOverlay;
  private archiveOverlay!: ArchiveOverlay;
  private mainMenu!: MainMenuManager;
  private archive: DutyArchiveData = loadDutyArchive();
  private spawner: TargetSpawner = createSpawner();
  private tacticalEvents: TacticalEventManager = createTacticalEventsManager(this.spawner);
  private scoring: ScoreTracker = createScoreTracker();
  private armory: ArmoryTracker = createArmory();
  private stats: StatsTracker = createStatsTracker();
  private soundSystem: SoundSystem = createSoundSystem();
  private isPaused = false;
  private isExternalPaused = false;
  private isGameStarted = false;
  private isClosingBriefing = false;

  private targets: GameTarget[] = [];
  private selectedTarget: GameTarget | null = null;
  private explosions: ExplosionEffect[] = [];
  private interceptorManager: InterceptorManager = createInterceptorManager();
  private sweeperDrone: SweeperDroneManager = createSweeperDroneManager();
  private dogfightRescue: DogfightRescueManager = createDogfightRescueManager();
  private barrageSalvo: BarrageSalvoManager = createBarrageSalvoManager();
  private jammerAircraft: JammerAircraftManager = createJammerAircraftManager();
  private terrainHugger: TerrainHuggerManager = createTerrainHuggerManager();
  private supersonicRecon: SupersonicReconManager = createSupersonicReconManager();
  private weatherFront: WeatherFrontManager = createWeatherFrontManager();
  private bossManager: BossWaveManager = createBossWaveManager();
  private waveModifiers: WaveModifierManager = createWaveModifierManager();
  private abilities: AbilityManager = createAbilityManager();
  private domeHitBossCurrentActivation = false;
  private isBossWaveCurrent = false;
  private activeBossId: string | null = null;
  private activeBossTitle: string | null = null;
  private bossStartedAt: number | null = null;
  private bossStartBaseHealth = GAME_CONFIG.maxBaseHealth;
  private abilityWidget!: AbilityButtonWidget;
  private abilityDraftOverlay!: AbilityDraftOverlay;
  private pendingWaveBanner: {
    text: string;
    mod: ReturnType<WaveModifierManager['rollForWave']>;
  } | null = null;

  // Остаток вылетов сверхзвукового разведчика в текущей волне (для правила «Воздушная разведка»)
  private reconFlightsRemaining = 0;

  // Тайминги и контроль частоты заградительного налёта
  private barrageTimer = 0;
  private nextBarrageDelay = -1;
  private hadBarrageLastWave = false;

  // Тайминги и контроль появления самолёта РЭБ помех
  private jammerTimer = 0;
  private nextJammerDelay = -1;
  private hadJammerLastWave = false;

  // Тайминги и контроль появления штурмовика ПМВ «Стриж»
  private terrainHuggerTimer = 0;
  private nextTerrainHuggerDelay = -1;
  private hadTerrainHuggerLastWave = false;

  // Тайминги и контроль прохождения ионизационного грозового фронта
  private weatherFrontTimer = 0;
  private nextWeatherFrontDelay = -1;
  private hadWeatherFrontLastWave = false;

  // Тайминги и контроль появления сверхзвукового разведчика
  private reconTimer = 0;
  private nextReconDelay = -1;
  private hadReconLastWave = false;

  // Состояние игры
  private baseHealth = GAME_CONFIG.maxBaseHealth;
  private wave = 1;
  private waveTargetsToSpawn = GAME_CONFIG.waveTargetsBase;
  private waveHadFlaws = false;
  private static readonly ONBOARDING_MAX_DECISIONS = 3;
  private isSpecialWaveCurrent = false;
  private isGameOver = false;
  private highScore = 0;
  private onboardingDecisionTargetIds = new Set<number>();
  private waveMetrics: WaveMetrics = {
    damageTaken: 0,
    missedThreats: 0,
    friendlyFire: 0,
  };
  private runNumber = 0;
  private sessionStartedAt: number | null = null;

  // Таймеры эффектов
  private baseFlashTimer = 0;

  constructor() {
    super('GameScene');
  }

  create(data?: { autoStartCombat?: boolean }): void {
    this.isGameOver = false;
    this.isPaused = false;
    this.isGameStarted = false;
    this.onboardingDecisionTargetIds.clear();
    this.baseHealth = GAME_CONFIG.maxBaseHealth;
    this.scoring.reset();
    this.armory.reset();
    this.stats.reset();
    this.tacticalEvents.reset();
    this.wave = 1;
    this.waveTargetsToSpawn = GAME_CONFIG.waveTargetsBase;
    this.waveHadFlaws = false;
    this.isSpecialWaveCurrent = false;
    const waveInit = this.tacticalEvents.startWave(this.wave, this.waveTargetsToSpawn);
    this.isSpecialWaveCurrent = waveInit.isSpecialWave;
    if (waveInit.isSpecialWave && waveInit.specialWaveTargetsCount) {
      this.waveTargetsToSpawn = waveInit.specialWaveTargetsCount;
    }
    if (waveInit.creditsGrant && waveInit.creditsGrant > 0) {
      this.armory.addCredits(waveInit.creditsGrant);
    }
    this.targets = [];
    this.sweeperDrone.reset();
    this.dogfightRescue.reset();
    this.barrageSalvo.reset();
    this.barrageTimer = 0;
    this.nextBarrageDelay = -1;
    this.hadBarrageLastWave = false;
    this.jammerAircraft.reset();
    this.jammerTimer = 0;
    this.nextJammerDelay = -1;
    this.hadJammerLastWave = false;
    this.terrainHugger.reset();
    this.terrainHuggerTimer = 0;
    this.nextTerrainHuggerDelay = -1;
    this.hadTerrainHuggerLastWave = false;
    this.weatherFront.reset();
    this.weatherFrontTimer = 0;
    this.nextWeatherFrontDelay = -1;
    this.hadWeatherFrontLastWave = false;
    this.supersonicRecon.reset();
    this.reconTimer = 0;
    this.nextReconDelay = -1;
    this.hadReconLastWave = false;
    this.reconFlightsRemaining = 0;
    this.bossManager.reset();
    this.isBossWaveCurrent = false;
    this.activeBossId = null;
    this.activeBossTitle = null;
    this.bossStartedAt = null;
    this.bossStartBaseHealth = GAME_CONFIG.maxBaseHealth;
    this.domeHitBossCurrentActivation = false;
    this.waveModifiers.reset();
    this.abilities.reset();
    this.pendingWaveBanner = null;
    this.isClosingBriefing = false;
    this.selectedTarget = null;
    this.explosions = [];
    this.interceptorManager.reset();

    // Загрузка архива дежурств и рекорда из localStorage
    this.archive = loadDutyArchive();
    this.highScore = this.archive.bestScore;

    // 0. Амбиентный фон и корпус консоли
    this.ambientBg = new AmbientBackground(this);

    // 1. Рендер экрана радара (статическая сетка, луч и динамические слои)
    this.radarRender = createRadarRender(this, {
      onTargetSwept: () => this.soundSystem.playRadarPing(),
    });
    this.radarRender.reset();

    // Разблокировка Web Audio по первому клику или клавише (требование браузеров)
    this.input.once('pointerdown', () => this.soundSystem.resume());
    this.input.keyboard?.once('keydown', () => this.soundSystem.resume());

    // 3. Панель консоли оператора и система оперативных оповещений
    this.hud = createHud(this, {
      onDecision: (choice) => this.resolveDecision(choice),
      onScan: () => this.startScanning(),
      onBuyMissile: () => this.buyInterceptor(),
      onBuyScan: () => this.buyScan(),
      onTogglePause: () => this.togglePause(),
      onToggleSound: () => this.toggleSoundMute(),
      isMuted: () => this.soundSystem.isMuted,
    });
    this.alerts = createAlertManager(this);
    this.abilityWidget = createAbilityButtonWidget(this, () => this.activateAbility());
    this.abilityDraftOverlay = createAbilityDraftOverlay(this, (id) =>
      this.handleAbilitySelected(id),
    );
    this.pauseOverlay = createPauseOverlay(this, {
      onResume: () => this.togglePause(),
      onOpenBriefing: () => this.openBriefing(),
      onRestart: () => this.restartGame(),
      onToggleSound: () => this.toggleSoundMute(),
      isMuted: () => this.soundSystem.isMuted,
    });
    this.briefingOverlay = createBriefingOverlay(this, () => this.handleBriefingClose());
    this.archiveOverlay = createArchiveOverlay(this, {
      onClose: () => this.closeArchive(),
      onClear: () => this.clearArchive(),
    });
    this.gameOverOverlay = createGameOverOverlay(this, () => this.restartGame());

    // 4. Главное меню с аутентичным 2.5D радаром и светосигнальными табло-клавишами (Вариант А)
    this.mainMenu = createMainMenu(this, {
      onStartCombat: () => {
        this.sessionStartedAt = performance.now();
        track('start_session', {
          entry: 'main_menu',
          device: GAME_CONFIG.isMobile ? 'mobile' : 'desktop',
        });
        this.ambientBg.setVisible(true);
        this.radarRender.setVisible(true);
        this.hud.slideIn(450);
        this.abilityWidget.setVisible(true);
        this.startCombat();
      },
      onOpenBriefing: () => this.openBriefing(),
      onOpenArchive: () => this.openArchive(),
      onToggleSound: () => this.toggleSoundMute(),
      isMuted: () => this.soundSystem.isMuted,
      getHighScore: () => this.highScore,
      getArchiveSummary: () => ({
        totalShifts: this.archive.totalShifts,
        highScore: this.highScore,
      }),
      playHoverSound: () => this.soundSystem.playMenuHover(),
      playSelectSound: () => this.soundSystem.playMenuSelect(),
      playDegauss: () => this.soundSystem.playDegauss(),
      isBriefingOpen: () => this.briefingOverlay.isVisible() || this.isClosingBriefing,
      isArchiveOpen: () => this.archiveOverlay.isVisible() || this.isClosingBriefing,
    });

    setupGameInputs(this, {
      onSelectRadarTarget: (x, y) => {
        const hitRadius = GAME_CONFIG.isMobile
          ? GAME_CONFIG.mobileSelectionHitRadius
          : GAME_CONFIG.selectionHitRadius;

        // Проверка клика по штурмовику ПМВ в тени рельефа
        if (
          this.terrainHugger.isActive &&
          this.terrainHugger.isSubmerged &&
          !this.terrainHugger.isPermanentlyRevealed
        ) {
          const hugger = this.terrainHugger.activeTarget;
          if (
            hugger &&
            Math.hypot(hugger.x - x, hugger.y - y) < hitRadius * 1.6
          ) {
            this.soundSystem.playDenyClick();
            this.showFeedback(
              '[ОТКАЗ] НЕТ ПРЯМОГО КОНТАКТА! ЦЕЛЬ В ТЕНИ РЕЛЬЕФА',
              GAME_CONFIG.colors.text.warning,
            );
            return;
          }
        }

        const activeMod = this.waveModifiers.current;
        const candidates = findTargetsNear(
          this.targets,
          x,
          y,
          hitRadius,
          (t) => this.radarRender.getDisplayPosition(t, activeMod),
        );
        // При повторном клике/тапе по плотной группе циклически переключаем выделение
        let found: GameTarget | null = null;
        if (candidates.length === 1) {
          found = candidates[0];
        } else if (candidates.length > 1) {
          const currentIdx = this.selectedTarget
            ? candidates.findIndex((t) => t.id === this.selectedTarget?.id)
            : -1;
          found =
            currentIdx >= 0
              ? candidates[(currentIdx + 1) % candidates.length]
              : candidates[0];
        }
        if (
          found &&
          !found.isJammer &&
          !found.isRecon &&
          isOutsideLowHorizon(activeMod, found.x, found.y)
        ) {
          this.soundSystem.playDenyClick();
          this.showFeedback(
            '[ОТКАЗ] ЦЕЛЬ ЗА РАДИОГОРИЗОНТОМ! ДОЖДИТЕСЬ ВХОДА В СЕКТОР',
            GAME_CONFIG.colors.text.warning,
          );
          return;
        }
        if (found && this.isTargetJammedByEW(found)) {
          this.soundSystem.playDenyClick();
          this.showFeedback(
            '[ОТКАЗ] СИГНАЛ ПОДАВЛЕН РЭБ! ЗАХВАТ ЦЕЛИ НЕВОЗМОЖЕН',
            GAME_CONFIG.colors.text.warning,
          );
          return;
        }
        this.selectedTarget = found;
        this.updateTargetSelectionUI();
      },
      onTogglePause: () => this.togglePause(),
      onToggleSound: () => {
        this.toggleSoundMute();
      },
      onDecision: (choice) => this.resolveDecision(choice),
      onScan: () => this.startScanning(),
      onBuyMissile: () => this.buyInterceptor(),
      onBuyScan: () => this.buyScan(),
      onActivateAbility: () => this.activateAbility(),
      onPickAbilityDraft: (idx) => this.abilityDraftOverlay.pickByIndex(idx),
      onRestart: () => this.restartGame(),
      onCloseBriefing: () => this.handleBriefingClose(),
      onCloseArchive: () => this.closeArchive(),
      isGameOver: () => this.isGameOver,
      isPaused: () => this.isPaused,
      isBriefingOpen: () => this.briefingOverlay.isVisible(),
      isArchiveOpen: () => this.archiveOverlay.isVisible(),
      isAbilityDraftOpen: () => this.abilityDraftOverlay.isVisible,
      isGameStarted: () => this.isGameStarted,
    });

    if (data?.autoStartCombat) {
      this.ambientBg.setVisible(true);
      this.radarRender.setVisible(true);
      this.hud.setVisible(true);
      this.abilityWidget.setVisible(true);
      this.mainMenu.hide(undefined, true);
      this.startCombat();
    } else {
      this.isGameStarted = false;
      this.ambientBg.setVisible(false);
      this.radarRender.setVisible(false);
      this.hud.setVisible(false);
      this.abilityWidget.setVisible(false);
      this.mainMenu.show();
      this.updateScoreBoard();
      this.drawHealthBar();
    }

    this.setupBrowserLifecycleHooks();
    this.syncGameplayState();
    signalLoadingReady();
  }

  update(_time: number, delta: number): void {
    if (this.isExternalPaused) return;
    const dt = Math.min(delta / 1000, 0.1);

    if (!this.isGameStarted) {
      if (this.mainMenu && this.mainMenu.isVisible()) {
        this.mainMenu.update(dt);
      }
      return;
    }

    if (this.isGameOver || this.isPaused || this.abilityDraftOverlay.isVisible) return;

    this.stats.updateTime(dt);
    const abilityBecameReady = this.abilities.update(dt);
    if (abilityBecameReady) {
      this.soundSystem.playAbilityReady();
    }
    const targetDt =
      this.abilities.stasisRemaining > 0
        ? dt * ABILITY_CONFIG.stasisSpeedFactor
        : dt;

    // 0.5. Перехват угроз на ближнем рубеже при активном Куполе ПВО (до проверки попадания по базе)
    if (this.abilities.domeRemaining > 0) {
      this.updateDefenseDome();
    }

    // 1. Физика целей и спавн новых бортов до расчёта луча радара
    this.updateTargets(targetDt);

    // Обработка динамических тактических событий (массированные залпы)
    const eventResult = this.tacticalEvents.update(targetDt, {
      wave: this.wave,
      activeTargetsCount: this.targets.length,
      targetsLeftInWave: this.waveTargetsToSpawn,
      activeTargets: this.targets,
    });
    if (eventResult.playAlarmSound) {
      this.soundSystem.playSalvoAlert();
    }
    for (const target of eventResult.spawnedTargets) {
      this.targets.push(target);
      this.waveTargetsToSpawn = Math.max(0, this.waveTargetsToSpawn - 1);
    }

    const activeModifier = this.waveModifiers.current;
    const onboardingActive = this.isOnboardingActive();

    if (!this.tacticalEvents.isSpecialWaveActive() && !this.bossManager.isActive) {
      const newTarget = this.spawner.update(
        targetDt,
        this.wave,
        this.targets.length,
        this.waveTargetsToSpawn,
        {
          maxActiveOverride: onboardingActive
            ? SPAWNER_CONFIG.wave1OnboardingMaxActive
            : undefined,
          isOnboardingActive: onboardingActive,
          typeWeightsOverride: activeModifier?.typeWeightsOverride,
          speedMultiplier: activeModifier?.targetSpeedMultiplier,
          intervalMultiplier: activeModifier?.spawnIntervalMultiplier,
          decoyHeadOnChance: activeModifier?.decoyHeadOnChance,
        },
      );
      if (newTarget) {
        this.targets.push(newTarget);
        this.waveTargetsToSpawn--;
      }
    }

    // 2. Движение луча радара и детекция (до отрисовки внешнего блика корпуса)
    this.radarRender.updateBeam(dt, this.targets);
    this.ambientBg.update(dt);
    this.ambientBg.render(this.radarRender.beamAngle, this.radarRender.beamDirection);
    this.updateScanning(dt);
    this.interceptorManager.update(dt);
    this.checkSectorEndgameSweep();
    this.sweeperDrone.update(
      dt,
      (target) => this.handleSweeperDroneKill(target),
      () => this.checkWaveProgress(),
      (pan) => this.soundSystem.playDroneBurst(pan),
    );
    this.dogfightRescue.update(
      dt,
      (x, y) => {
        const pan = (x - GAME_CONFIG.radarX) / GAME_CONFIG.radarRadius;
        this.soundSystem.playExplosion('decoy', pan);
        this.explosions.push(createExplosion(x, y, false));
      },
      (ally) => this.handleDogfightCompleted(ally),
      (pan) => this.soundSystem.playDroneBurst(pan),
    );

    // Заградительный ракетный налёт (ADHD-крючок визуального хаоса и осветительных ракет)
    if (!this.barrageSalvo.isActive && this.nextBarrageDelay > 0) {
      this.barrageTimer += dt;
      if (this.barrageTimer >= this.nextBarrageDelay) {
        this.nextBarrageDelay = -1; // строго один залп на волну максимум
        this.barrageSalvo.trigger();
      }
    }

    this.barrageSalvo.update(
      dt,
      (pan) => this.soundSystem.playAirburst(pan),
      () => this.soundSystem.playSectorWarningPing(),
      () => this.soundSystem.playBarrageRocketLaunch(),
      () => this.soundSystem.playFlareSizzle(),
    );

    // Самолёт РЭБ постановщик помех («Шумовой Строб»)
    if (!this.jammerAircraft.isActive && this.nextJammerDelay > 0) {
      this.jammerTimer += dt;
      if (this.jammerTimer >= this.nextJammerDelay) {
        this.nextJammerDelay = -1; // строго один самолёт РЭБ на волну максимум
        const jammerTarget = this.jammerAircraft.spawn(this.wave);
        this.targets.push(jammerTarget);
        this.soundSystem.playSectorWarningPing();
        this.hud.showNotification(
          '[ РЛС: В СЕКТОРЕ ОБНАРУЖЕН САМОЛЁТ РЭБ ПРОТИВНИКА! ]',
          4.5,
        );
      }
    }

    this.jammerAircraft.update(targetDt);

    // Низковысотный штурмовик ПМВ «Стриж» (огибание рельефа и слепая экстраполяция)
    if (!this.terrainHugger.isActive && this.nextTerrainHuggerDelay > 0) {
      this.terrainHuggerTimer += dt;
      if (this.terrainHuggerTimer >= this.nextTerrainHuggerDelay) {
        this.nextTerrainHuggerDelay = -1; // строго один штурмовик на волну максимум
        const thTarget = this.terrainHugger.spawn(this.wave);
        this.targets.push(thTarget);
      }
    }

    this.terrainHugger.update(targetDt, () => this.soundSystem.playTerrainHuggerPopUp());

    // Ионизационный грозовой фронт (метеопомехи, молнии и вторичное эхо)
    if (!this.weatherFront.isActive && this.nextWeatherFrontDelay > 0) {
      this.weatherFrontTimer += dt;
      if (this.weatherFrontTimer >= this.nextWeatherFrontDelay) {
        this.nextWeatherFrontDelay = -1; // строго один фронт на волну максимум
        this.weatherFront.trigger();
        this.soundSystem.playSectorWarningPing();
        this.hud.showNotification(
          '[ МЕТЕОСЛУЖБА: В СЕКТОРЕ ОБНАРУЖЕН ИОНИЗАЦИОННЫЙ ГРОЗОВОЙ ФРОНТ! ]',
          5.0,
        );
      }
    }

    this.weatherFront.update(dt, this.radarRender.beamAngle, (pan) => {
      this.soundSystem.playThunderClap(pan);
    });

    // Бонусный юнит 4+ волны: Сверхзвуковой разведчик «Сокол»
    if (!this.supersonicRecon.isActive && this.nextReconDelay > 0) {
      this.reconTimer += dt;
      if (this.reconTimer >= this.nextReconDelay) {
        this.reconFlightsRemaining = Math.max(0, this.reconFlightsRemaining - 1);
        if (this.reconFlightsRemaining > 0) {
          this.reconTimer = 0;
          this.nextReconDelay = Phaser.Math.FloatBetween(5.5, 8.5);
        } else {
          this.nextReconDelay = -1;
        }
        const reconTarget = this.supersonicRecon.spawn(this.wave);
        this.targets.push(reconTarget);
        this.soundSystem.playReconAlert();
        this.hud.showNotification(
          '[ РЛС: ОБНАРУЖЕН СВЕРХЗВУКОВОЙ РАЗВЕДЧИК — СРОЧНО СБИТЬ! ]',
          3.2,
        );
      }
    }

    this.supersonicRecon.update(targetDt);
    if (this.bossManager.isActive) {
      this.bossManager.update(targetDt, this.createBossContext());
    }

    const onboardingStage: OnboardingStage =
      onboardingActive && this.selectedTarget === null ? 'acquire' : 'none';

    updateExplosions(this.explosions, dt);
    this.radarRender.renderDynamic({
      baseFlashTimer: this.baseFlashTimer,
      targets: this.targets,
      selectedTarget: this.selectedTarget,
      isScanning: this.armory.isScanning,
      scanningTarget: this.armory.scanningTarget,
      timeNow: this.time.now,
      interceptors: this.interceptorManager.activeUnits,
      sweeperDrone: this.sweeperDrone,
      dogfightRescue: this.dogfightRescue,
      barrageSalvo: this.barrageSalvo,
      jammerAircraft: this.jammerAircraft,
      terrainHugger: this.terrainHugger,
      supersonicRecon: this.supersonicRecon,
      weatherFront: this.weatherFront,
      bossManager: this.bossManager,
      waveModifier: activeModifier,
      abilityPulseProgress: this.abilities.pulseProgress,
      abilityStasisActive: this.abilities.stasisRemaining > 0,
      abilityEmpProgress: this.abilities.empProgress,
      abilityDomeRemaining: this.abilities.domeRemaining,
      explosions: this.explosions,
      warningArc: eventResult.warningArc,
      onboardingStage,
    });
    this.hud.updateFeedback(dt);
    this.updateTelemetry();
    this.hud.updateWaveBanner(dt);
    this.hud.updateNotification(dt);
    this.alerts.update(dt);
    this.syncAbilityWidget();

    if (this.baseFlashTimer > 0) {
      this.baseFlashTimer -= dt;
    }
  }

  /**
   * Назначение заградительного налёта на волну (редкий ивент с обязательным отдыхом)
   */
  private scheduleBarrageForWave(): void {
    this.barrageSalvo.reset();
    this.barrageTimer = 0;

    // В особой волне и босс-волне любые побочные события и спец-юниты строго отключены
    if (this.isSpecialWaveCurrent || this.isBossWaveCurrent) {
      this.nextBarrageDelay = -1;
      return;
    }

    // Волна 1: отключен (обучение). Волна 2+: шанс 35%, если в прошлой волне налёта не было
    const canTrigger = this.wave >= BARRAGE_CONFIG.minWave && !this.hadBarrageLastWave;
    const willTrigger = canTrigger && Math.random() < BARRAGE_CONFIG.waveChance;

    if (willTrigger) {
      this.nextBarrageDelay = Phaser.Math.FloatBetween(BARRAGE_CONFIG.delayMin, BARRAGE_CONFIG.delayMax);
      this.hadBarrageLastWave = true;
    } else {
      this.nextBarrageDelay = -1;
      this.hadBarrageLastWave = false;
    }
  }

  /**
   * Назначение вылета самолёта РЭБ на волну (орбитальный постановщик помех)
   */
  private scheduleJammerForWave(): void {
    this.jammerAircraft.reset();
    this.jammerTimer = 0;

    // В особой волне и босс-волне любые побочные события и спец-юниты строго отключены
    if (this.isSpecialWaveCurrent || this.isBossWaveCurrent) {
      this.nextJammerDelay = -1;
      return;
    }

    // Волна 3+: шанс 28%, если в прошлой волне РЭБ не было
    const canTrigger = this.wave >= JAMMER_CONFIG.minWave && !this.hadJammerLastWave;
    const willTrigger = canTrigger && Math.random() < JAMMER_CONFIG.waveChance;

    if (willTrigger) {
      this.nextJammerDelay = Phaser.Math.FloatBetween(
        JAMMER_CONFIG.delayMin,
        JAMMER_CONFIG.delayMax,
      );
      this.hadJammerLastWave = true;
    } else {
      this.nextJammerDelay = -1;
      this.hadJammerLastWave = false;
    }
  }

  /**
   * Назначение вылета штурмовика ПМВ «Стриж» на волну
   */
  private scheduleTerrainHuggerForWave(): void {
    this.terrainHugger.reset();
    this.terrainHuggerTimer = 0;

    // В особой волне и босс-волне любые побочные события и спец-юниты строго отключены
    if (this.isSpecialWaveCurrent || this.isBossWaveCurrent) {
      this.nextTerrainHuggerDelay = -1;
      return;
    }

    // Волна 2+: шанс 30%, если в прошлой волне штурмовика не было
    const canTrigger = this.wave >= TERRAIN_HUGGER_CONFIG.minWave && !this.hadTerrainHuggerLastWave;
    const willTrigger = canTrigger && Math.random() < TERRAIN_HUGGER_CONFIG.waveChance;

    if (willTrigger) {
      this.nextTerrainHuggerDelay = Phaser.Math.FloatBetween(
        TERRAIN_HUGGER_CONFIG.delayMin,
        TERRAIN_HUGGER_CONFIG.delayMax,
      );
      this.hadTerrainHuggerLastWave = true;
    } else {
      this.nextTerrainHuggerDelay = -1;
      this.hadTerrainHuggerLastWave = false;
    }
  }

  /**
   * Назначение прохождения ионизационного грозового фронта на волну
   */
  private scheduleWeatherFrontForWave(): void {
    this.weatherFront.reset();
    this.weatherFrontTimer = 0;

    // В особой волне и босс-волне любые побочные события и спец-юниты строго отключены
    if (this.isSpecialWaveCurrent || this.isBossWaveCurrent) {
      this.nextWeatherFrontDelay = -1;
      return;
    }

    // Волна 4+: шанс 35%, если в прошлой волне грозового фронта не было
    const canTrigger = this.wave >= WEATHER_FRONT_CONFIG.minWave && !this.hadWeatherFrontLastWave;
    const willTrigger = canTrigger && Math.random() < WEATHER_FRONT_CONFIG.waveChance;

    if (willTrigger) {
      this.nextWeatherFrontDelay = Phaser.Math.FloatBetween(
        WEATHER_FRONT_CONFIG.delayMin,
        WEATHER_FRONT_CONFIG.delayMax,
      );
      this.hadWeatherFrontLastWave = true;
    } else {
      this.nextWeatherFrontDelay = -1;
      this.hadWeatherFrontLastWave = false;
    }
  }

  /**
   * Планирование редкого вылета сверхзвукового разведчика-невидимки «Сокол» (с 4-й волны)
   */
  private scheduleReconForWave(): void {
    this.supersonicRecon.reset();
    this.reconTimer = 0;

    // В особой волне и босс-волне любые побочные события и спец-юниты строго отключены
    if (this.isSpecialWaveCurrent || this.isBossWaveCurrent) {
      this.nextReconDelay = -1;
      this.reconFlightsRemaining = 0;
      return;
    }

    const extraFlights = this.waveModifiers.current?.extraReconFlights ?? 0;
    if (extraFlights > 0) {
      this.reconFlightsRemaining = extraFlights;
      this.nextReconDelay = Phaser.Math.FloatBetween(2.5, 4.5);
      this.hadReconLastWave = true;
      return;
    }

    // Волна 4+: шанс 42%, если в прошлой волне разведчика не было
    const canTrigger = this.wave >= SUPERSONIC_RECON_CONFIG.minWave && !this.hadReconLastWave;
    const willTrigger = canTrigger && Math.random() < SUPERSONIC_RECON_CONFIG.waveChance;

    if (willTrigger) {
      this.reconFlightsRemaining = 1;
      this.nextReconDelay = Phaser.Math.FloatBetween(
        SUPERSONIC_RECON_CONFIG.delayMin,
        SUPERSONIC_RECON_CONFIG.delayMax,
      );
      this.hadReconLastWave = true;
    } else {
      this.reconFlightsRemaining = 0;
      this.nextReconDelay = -1;
      this.hadReconLastWave = false;
    }
  }

  /**
   * Запуск боевого дежурства (старт спавна и появление первых целей)
   */
  private startCombat(): void {
    this.isGameStarted = true;
    this.runNumber++;
    this.resetWaveMetrics();
    track('run_started', {
      run_number: this.runNumber,
    });
    this.trackWaveStarted('none');
    this.spawner.reset();
    this.waveModifiers.reset();
    this.abilities.reset();
    this.pendingWaveBanner = null;
    this.armory.setWaveRestrictions(null);
    this.radarRender.setWaveSpeed(this.wave, null);
    const waveInit = this.tacticalEvents.startWave(this.wave, this.waveTargetsToSpawn);
    this.isSpecialWaveCurrent = waveInit.isSpecialWave;
    if (waveInit.isSpecialWave && waveInit.specialWaveTargetsCount) {
      this.waveTargetsToSpawn = waveInit.specialWaveTargetsCount;
    }
    if (waveInit.creditsGrant && waveInit.creditsGrant > 0) {
      this.armory.addCredits(waveInit.creditsGrant);
    }
    this.targets = [];
    this.sweeperDrone.reset();
    this.dogfightRescue.reset();
    this.hadBarrageLastWave = false;
    this.hadJammerLastWave = false;
    this.hadTerrainHuggerLastWave = false;
    this.hadWeatherFrontLastWave = false;
    this.hadReconLastWave = false;
    this.reconFlightsRemaining = 0;
    this.scheduleBarrageForWave();
    this.scheduleJammerForWave();
    this.scheduleTerrainHuggerForWave();
    this.scheduleWeatherFrontForWave();
    this.scheduleReconForWave();
    this.soundSystem.playWaveTransition(false);
    this.showWaveBanner('ВОЛНА 1\nБОЕВОЕ ДЕЖУРСТВО');
    this.updateTargetSelectionUI();
    this.updateScoreBoard();
    this.drawHealthBar();
    this.syncAbilityWidget();
    this.syncGameplayState();
  }

  private resetWaveMetrics(): void {
    this.waveMetrics = {
      damageTaken: 0,
      missedThreats: 0,
      friendlyFire: 0,
    };
  }

  private trackWaveStarted(modifier: string): void {
    track('wave_started', {
      wave: this.wave,
      run_number: this.runNumber,
      modifier,
      is_special_wave: this.isSpecialWaveCurrent,
    });
  }

  private trackWaveFinished(result: 'completed' | 'defeat'): void {
    const penaltyActions =
      this.waveMetrics.missedThreats + this.waveMetrics.friendlyFire;

    track('wave_finished', {
      wave: this.wave,
      run_number: this.runNumber,
      result,
      damage_taken: this.waveMetrics.damageTaken,
      base_health_remaining: this.baseHealth,
      missed_threats: this.waveMetrics.missedThreats,
      friendly_fire: this.waveMetrics.friendlyFire,
      penalty_actions: penaltyActions,
      score: this.scoring.score,
    });
  }

  private getSessionDurationSeconds(fallback: number): number {
    if (this.sessionStartedAt === null) return Math.round(fallback);
    return Math.round((performance.now() - this.sessionStartedAt) / 1000);
  }

  private trackBossDefeated(byAbility: boolean): void {
    if (!this.activeBossId) return;
    const durationSec =
      this.bossStartedAt !== null
        ? Math.round((performance.now() - this.bossStartedAt) / 1000)
        : 0;
    const damageTaken = Math.max(0, this.bossStartBaseHealth - this.baseHealth);
    track('boss_defeated', {
      wave: this.wave,
      run_number: this.runNumber,
      boss_id: this.activeBossId,
      boss: this.activeBossTitle ?? this.activeBossId,
      damage_taken: damageTaken,
      base_health_remaining: this.baseHealth,
      duration_seconds: durationSec,
      by_ability: byAbility,
    });
    this.activeBossId = null;
    this.activeBossTitle = null;
    this.bossStartedAt = null;
  }

  private trackSupplyPurchase(
    item: 'missile' | 'scan',
    success: boolean,
    reason?: string,
  ): void {
    track('supply_purchased', {
      wave: this.wave,
      run_number: this.runNumber,
      item,
      success,
      reason: reason ?? 'ok',
      credits_left: this.armory.credits,
    });
  }

  private syncAbilityWidget(): void {
    const activeTimer = Math.max(
      this.abilities.stasisRemaining,
      this.abilities.domeRemaining,
    );
    this.abilityWidget.sync(
      this.abilities.activeAbility,
      this.abilities.chargeRatio,
      this.abilities.isReady,
      activeTimer,
      !this.abilities.hasActivatedOnce,
    );
  }

  private grantAbilityCharge(amount: number): void {
    if (this.abilities.addCharge(amount)) {
      this.soundSystem.playAbilityReady();
      this.syncAbilityWidget();
    }
  }

  private handleAbilitySelected(id: AbilityId): void {
    const picked = this.abilities.selectAbility(id);
    track('ability_picked', {
      wave: this.wave,
      run_number: this.runNumber,
      ability_id: picked.id,
    });
    this.soundSystem.playAbilityReady();
    this.syncAbilityWidget();
    this.showFeedback(
      `[АРСЕНАЛ] СПЕЦСРЕДСТВО: ${picked.title} (ГОТОВО!)`,
      picked.accentColor,
    );
    if (this.pendingWaveBanner) {
      this.showWaveBanner(this.pendingWaveBanner.text, this.pendingWaveBanner.mod);
      this.pendingWaveBanner = null;
    }
    this.syncGameplayState();
  }

  private updateDefenseDome(): void {
    const domeRadius = GAME_CONFIG.dangerCloseRadius;

    for (let i = this.targets.length - 1; i >= 0; i--) {
      const target = this.targets[i];
      const distToBase = getDistToBase(target.x, target.y);
      if (distToBase > domeRadius) continue;

      if (target.isBoss) {
        if (!this.domeHitBossCurrentActivation) {
          this.domeHitBossCurrentActivation = true;
          const bossTitle = this.bossManager.activeTitle ?? 'ОСОБАЯ ЦЕЛЬ';
          const hit = this.bossManager.onHit(target, this.createBossContext(), true);
          this.bossManager.onDomePushBack();
          target.isTargeted = false;

          const pan = Phaser.Math.Clamp(
            (target.x - GAME_CONFIG.radarX) / GAME_CONFIG.radarRadius,
            -1,
            1,
          );
          if (hit.killed) {
            this.explosions.push(createExplosion(target.x, target.y, true));
            this.ambientBg.triggerExplosionFlash('boss');
            this.soundSystem.playExplosion('boss', pan);
            this.showFeedback(
              `[КУПОЛ ПВО] БОСС УНИЧТОЖЕН (${bossTitle})`,
              GAME_CONFIG.colors.text.gold,
            );
            this.alerts.showInterceptAlert({
              unitType: 'boss',
              points: 0,
              credits: 0,
              byAbility: true,
              bonusNote: bossTitle,
            });
            this.trackBossDefeated(true);
            this.removeTarget(target);
          } else {
            this.explosions.push(createExplosion(target.x, target.y, false));
            this.soundSystem.playExplosion('missile', pan);
            this.showFeedback(
              `[КУПОЛ ПВО] УДАР ПО БРОНЕ БОССА (${hit.remainingHp}/${hit.maxHp})`,
              GAME_CONFIG.colors.text.gold,
            );
            this.updateScoreBoard();
          }
        }
        continue;
      }

      if (
        target.type !== 'missile' &&
        target.type !== 'terrain_hugger' &&
        !(target.type === 'bomber' && !target.hasBombedBase)
      ) {
        continue;
      }

      this.explosions.push(createExplosion(target.x, target.y, true));
      this.ambientBg.triggerExplosionFlash(target.type);
      const pan = Phaser.Math.Clamp(
        (target.x - GAME_CONFIG.radarX) / GAME_CONFIG.radarRadius,
        -1,
        1,
      );
      this.soundSystem.playExplosion(target.type, pan);

      if (target.type === 'missile') {
        this.stats.recordMissileIntercept();
      } else {
        this.stats.recordBomberIntercept();
      }
      if (target.type === 'terrain_hugger') {
        this.terrainHugger.onTargetDestroyed(target.id);
      }

      const unitLabel = GAME_CONFIG.targetTypes[target.type].label.toUpperCase();
      this.showFeedback(
        `[КУПОЛ ПВО] ВРАГ СБИТ НА БАРЬЕРЕ (${unitLabel})`,
        GAME_CONFIG.colors.text.gold,
      );
      this.alerts.showInterceptAlert({
        unitType: target.type,
        points: 0,
        credits: 0,
        byAbility: true,
      });
      this.removeTarget(target);
    }
  }

  private activateAbility(): void {
    if (
      this.isGameOver ||
      this.isPaused ||
      !this.isGameStarted ||
      this.abilityDraftOverlay.isVisible
    ) {
      return;
    }

    const current = this.abilities.activeAbility;
    if (!current || !this.abilities.isReady) {
      this.soundSystem.playDenyClick();
      return;
    }

    if (current.id === 'field_drop') {
      if (
        this.armory.interceptors >= GAME_CONFIG.maxInterceptors &&
        this.baseHealth >= GAME_CONFIG.maxBaseHealth
      ) {
        this.soundSystem.playDenyClick();
        this.showFeedback(
          '[СБРОС] БК И БАЗА УЖЕ НА МАКСИМУМЕ',
          GAME_CONFIG.colors.text.warning,
        );
        return;
      }
    }

    const activated = this.abilities.consumeAndTrigger();
    if (!activated) return;

    track('ability_used', {
      wave: this.wave,
      run_number: this.runNumber,
      ability_id: activated.id,
      is_boss_wave: this.isBossWaveCurrent,
    });

    this.soundSystem.playAbilityActivate();

    switch (activated.id) {
      case 'radar_pulse': {
        this.bossManager.clearHazards();
        for (const t of this.targets) {
          t.isScanned = true;
          t.alpha = 1.0;
          if (t.type === 'terrain_hugger') {
            this.terrainHugger.onTargetScanned(t.id);
          }
        }
        this.ambientBg.triggerExplosionFlash('supersonic_recon');
        this.showFeedback(
          '[РЛС-ИМПУЛЬС] ВСЕ КОНТАКТЫ ОПОЗНАНЫ!',
          GAME_CONFIG.colors.text.cyanLight,
        );
        this.updateTelemetry();
        this.updateTargetSelectionUI();
        break;
      }

      case 'tactical_stasis': {
        this.ambientBg.triggerExplosionFlash('missile');
        this.showFeedback(
          `[КРИО-СТАЗИС] ЦЕЛИ ЗАМЕДЛЕНЫ НА ${ABILITY_CONFIG.stasisDurationSec} СЕК!`,
          '#67e8f9',
        );
        break;
      }

      case 'defense_dome': {
        this.domeHitBossCurrentActivation = false;
        this.ambientBg.triggerExplosionFlash('missile');
        this.showFeedback(
          `[КУПОЛ ПВО] ЗАЩИТНЫЙ БАРЬЕР АКТИВЕН НА ${ABILITY_CONFIG.domeDurationSec} СЕК!`,
          GAME_CONFIG.colors.text.gold,
        );
        this.updateDefenseDome();
        break;
      }

      case 'emp_sweep': {
        this.jammerAircraft.suppress(ABILITY_CONFIG.empJammerSuppressSec);
        this.bossManager.clearHazards();
        const decoys = this.targets.filter((t) => t.type === 'decoy');
        for (const d of decoys) {
          this.explosions.push(createExplosion(d.x, d.y, false));
          this.stats.recordDecoyFiltered();
          this.removeTarget(d);
        }
        for (const t of this.targets) {
          t.alpha = 1.0;
        }
        this.updateScoreBoard();
        this.showFeedback(
          `[ЭМИ] СНЯТО ЛОВУШЕК: ${decoys.length} • РЭБ ПОДАВЛЕН!`,
          '#c084fc',
        );
        break;
      }

      case 'field_drop': {
        const added = this.armory.addBonusInterceptors(ABILITY_CONFIG.fieldDropMissiles);
        const prevHp = this.baseHealth;
        this.baseHealth = Math.min(
          GAME_CONFIG.maxBaseHealth,
          this.baseHealth + ABILITY_CONFIG.fieldDropHeal,
        );
        const healed = this.baseHealth - prevHp;
        this.drawHealthBar();
        this.updateScoreBoard();
        this.updateTargetSelectionUI();
        this.ambientBg.triggerExplosionFlash('missile');
        this.showFeedback(
          `[ПОЛЕВОЙ СБРОС] +${added} РАКЕТ | +${healed} HP БАЗЕ`,
          GAME_CONFIG.colors.text.success,
        );
        break;
      }
    }

    this.syncAbilityWidget();
  }

  /**
   * Открытие окна боевого инструктажа (из главного меню или меню паузы)
   */
  private openBriefing(): void {
    track('briefing_opened', {
      source: this.isGameStarted ? 'pause' : 'menu',
      wave: this.wave,
      run_number: this.runNumber,
    });
    this.pauseOverlay.hide();
    this.briefingOverlay.show(this.isGameStarted ? false : 'menu');
    this.syncGameplayState();
  }

  /**
   * Обработка закрытия окна инструктажа
   */
  private handleBriefingClose(): void {
    // Сбрасываем в макрозадаче, чтобы флаг пережил всю синхронную цепочку window-слушателей (включая главное меню)
    this.isClosingBriefing = true;
    window.setTimeout(() => {
      this.isClosingBriefing = false;
    }, 0);
    this.soundSystem.resume();
    this.briefingOverlay.hide();
    if (!this.isGameStarted) {
      if (this.mainMenu && this.mainMenu.isVisible()) {
        return;
      }
      GameScene.hasSeenBriefing = true;
      this.startCombat();
    } else {
      this.isPaused = false;
      this.pauseOverlay.hide();
      this.syncGameplayState();
    }
  }

  /**
   * Отрисовка полосы здоровья базы (делегирование в HUD)
   */
  private drawHealthBar(): void {
    this.hud.drawHealthBar(this.baseHealth);
  }

  /**
   * Отображение баннера волны (делегирование в HUD)
   */
  private showWaveBanner(text: string, waveRule?: WaveRuleBannerData | null): void {
    this.hud.showWaveBanner(text, waveRule);
  }

  private syncGameplayState(): void {
    const active =
      this.isGameStarted &&
      !this.isGameOver &&
      !this.isPaused &&
      !this.isExternalPaused &&
      !this.briefingOverlay?.isVisible() &&
      !this.abilityDraftOverlay?.isVisible;
    setGameplayActive(active);
  }

  /**
   * Переключение паузы (безопасный тогл без накопления состояния)
   */
  private togglePause(): void {
    if (this.isGameOver || !this.isGameStarted) return;
    this.isPaused = !this.isPaused;
    this.pauseOverlay.setVisible(this.isPaused);
    if (
      !this.isPaused &&
      !this.isExternalPaused &&
      (typeof document === 'undefined' || !document.hidden)
    ) {
      this.soundSystem.setSuspended(false);
    }
    this.syncGameplayState();
  }

  /**
   * Синхронное переключение звука (HUD, пауза и клавиша M)
   */
  private toggleSoundMute(): boolean {
    const isMuted = this.soundSystem.toggleMute();
    this.hud.syncSoundState(isMuted);
    this.pauseOverlay.syncSoundState(isMuted);
    return isMuted;
  }

  /**
   * Подписки жизненного цикла вкладки браузера / iframe:
   * автопауза при сворачивании/потере фокуса, остановка Web Audio в фоне и запрет ПКМ на canvas
   */
  private setupBrowserLifecycleHooks(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const rotateOverlay = document.getElementById('rotate-overlay');
    const rotateStatus = document.getElementById('rotate-overlay-status');
    const isPortraitBlocked = () =>
      GAME_CONFIG.isMobile && rotateOverlay !== null && !rotateOverlay.hidden;

    const pauseOnBackground = () => {
      this.soundSystem.setSuspended(true);
      if (
        this.isGameStarted &&
        !this.isGameOver &&
        !this.isPaused &&
        !this.briefingOverlay.isVisible() &&
        !this.abilityDraftOverlay.isVisible
      ) {
        this.togglePause();
      }
    };

    const onPortraitChange = (portraitBlocked: boolean) => {
      if (portraitBlocked) {
        pauseOnBackground();
        if (rotateStatus) {
          rotateStatus.textContent =
            this.isGameStarted && !this.isGameOver
              ? 'БОЕВОЕ ДЕЖУРСТВО НА ПАУЗЕ'
              : 'ОЖИДАНИЕ ГОРИЗОНТАЛЬНОГО ПОЛОЖЕНИЯ';
        }
      } else if (!document.hidden && !this.isExternalPaused) {
        this.soundSystem.setSuspended(false);
      }
    };

    const resumeAudioIfReady = () => {
      if (!document.hidden && !isPortraitBlocked() && !this.isExternalPaused) {
        this.soundSystem.setSuspended(false);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) pauseOnBackground();
      else resumeAudioIfReady();
    };

    const onExternalPause = () => {
      this.isExternalPaused = true;
      pauseOnBackground();
      this.syncGameplayState();
    };

    const onExternalResume = () => {
      this.isExternalPaused = false;
      resumeAudioIfReady();
      this.syncGameplayState();
    };

    const canvas = this.game?.canvas;
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    onPortraitChange(isPortraitBlocked());

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', pauseOnBackground);
    window.addEventListener('focus', resumeAudioIfReady);
    this.game.events.on('portrait-change', onPortraitChange);
    const unsubscribeExternalPause = subscribeExternalPause(
      onExternalPause,
      onExternalResume,
    );
    const unsubscribeVkPause = subscribeVkPause(
      onExternalPause,
      onExternalResume,
    );
    canvas?.addEventListener('contextmenu', onContextMenu);

    const cleanup = () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', pauseOnBackground);
      window.removeEventListener('focus', resumeAudioIfReady);
      this.game.events.off('portrait-change', onPortraitChange);
      unsubscribeExternalPause();
      unsubscribeVkPause();
      canvas?.removeEventListener('contextmenu', onContextMenu);
    };

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, cleanup);
    this.events.once(Phaser.Scenes.Events.DESTROY, cleanup);
  }

  /**
   * Открытие журнала боевых дежурств из главного меню
   */
  private openArchive(): void {
    this.archive = loadDutyArchive();
    this.highScore = this.archive.bestScore;
    this.archiveOverlay.show(this.archive);
  }

  /**
   * Закрытие журнала боевых дежурств (с защитой от проброса Пробела в меню)
   */
  private closeArchive(): void {
    this.isClosingBriefing = true;
    window.setTimeout(() => {
      this.isClosingBriefing = false;
    }, 0);
    this.soundSystem.playMenuSelect();
    this.archiveOverlay.hide();
  }

  /**
   * Очистка локального архива и рекорда станции
   */
  private clearArchive(): DutyArchiveData {
    this.soundSystem.playMenuSelect();
    this.archive = clearDutyArchive();
    this.highScore = 0;
    this.mainMenu.refreshArchiveLabel();
    return this.archive;
  }

  /**
   * Срабатывание поражения базы
   */
  private triggerGameOver(): void {
    this.isGameOver = true;
    this.isPaused = false;
    this.pauseOverlay.hide();
    this.briefingOverlay.hide();
    this.archiveOverlay.hide();
    this.selectedTarget = null;
    this.armory.cancelScan();
    this.updateTargetSelectionUI();

    const statsSnapshot = this.stats.snapshot;
    this.trackWaveFinished('defeat');
    track('game_over', {
      wave: this.wave,
      run_number: this.runNumber,
      score: this.scoring.score,
      active_run_seconds: Math.round(statsSnapshot.sessionTime),
      session_seconds: this.getSessionDurationSeconds(statsSnapshot.sessionTime),
      base_health_remaining: this.baseHealth,
      missed_threats_total: statsSnapshot.threatsMissed,
      friendly_fire_total: statsSnapshot.friendlyFireCount,
      is_boss_wave: this.isBossWaveCurrent,
      boss_id: this.isBossWaveCurrent ? (this.activeBossId ?? 'none') : 'none',
      ability_id: this.abilities.activeAbility?.id ?? 'none',
    });
    const accuracy =
      statsSnapshot.totalDecisions > 0
        ? Math.round((statsSnapshot.correctDecisions / statsSnapshot.totalDecisions) * 100)
        : 100;
    const prevBest = this.highScore;
    this.archive = recordDutyShift({
      score: this.scoring.score,
      wave: this.wave,
      bestStreak: this.scoring.bestStreak,
      accuracy,
      sessionTime: statsSnapshot.sessionTime,
    });
    const isNewRecord = this.scoring.score > prevBest;
    this.highScore = this.archive.bestScore;

    this.gameOverOverlay.show(
      this.scoring.score,
      this.highScore,
      this.wave,
      this.scoring.bestStreak,
      isNewRecord,
      statsSnapshot,
    );
    this.barrageSalvo.reset();
    this.syncGameplayState();
  }

  /**
   * Перезапуск игры
   */
  private restartGame(autoStartCombat = true): void {
    const statsSnapshot = this.stats.snapshot;
    track('run_restart', {
      reason: this.isGameOver ? 'after_defeat' : 'manual',
      wave: this.wave,
      run_number: this.runNumber,
      score: this.scoring.score,
      active_run_seconds: Math.round(statsSnapshot.sessionTime),
      session_seconds: this.getSessionDurationSeconds(statsSnapshot.sessionTime),
    });
    this.isPaused = false;
    this.soundSystem.stopAll();
    this.explosions = [];
    this.interceptorManager.reset();
    this.sweeperDrone.reset();
    this.dogfightRescue.reset();
    this.barrageSalvo.reset();
    this.barrageTimer = 0;
    this.nextBarrageDelay = -1;
    this.hadBarrageLastWave = false;
    this.jammerAircraft.reset();
    this.jammerTimer = 0;
    this.nextJammerDelay = -1;
    this.hadJammerLastWave = false;
    this.terrainHugger.reset();
    this.terrainHuggerTimer = 0;
    this.nextTerrainHuggerDelay = -1;
    this.hadTerrainHuggerLastWave = false;
    this.weatherFront.reset();
    this.weatherFrontTimer = 0;
    this.nextWeatherFrontDelay = -1;
    this.hadWeatherFrontLastWave = false;
    this.supersonicRecon.reset();
    this.reconTimer = 0;
    this.nextReconDelay = -1;
    this.hadReconLastWave = false;
    this.reconFlightsRemaining = 0;
    this.bossManager.reset();
    this.isBossWaveCurrent = false;
    this.activeBossId = null;
    this.activeBossTitle = null;
    this.bossStartedAt = null;
    this.bossStartBaseHealth = GAME_CONFIG.maxBaseHealth;
    this.domeHitBossCurrentActivation = false;
    this.waveModifiers.reset();
    this.abilities.reset();
    this.pendingWaveBanner = null;
    this.ambientBg.reset();
    this.pauseOverlay.hide();
    this.briefingOverlay.hide();
    this.gameOverOverlay.hide();
    this.syncGameplayState();
    this.scene.restart({ autoStartCombat });
  }

  /**
   * Корректное удаление цели: снятие выделения, сброс сканирования и проверка волны
   */
  private removeTarget(target: GameTarget): void {
    const idx = this.targets.indexOf(target);
    if (idx !== -1) {
      this.targets.splice(idx, 1);
    }
    if (this.selectedTarget === target) {
      this.selectedTarget = null;
      this.updateTargetSelectionUI();
    }
    this.armory.cancelScanIfTarget(target);
    this.jammerAircraft.onTargetDestroyed(target.id);
    this.terrainHugger.onTargetDestroyed(target.id);
    this.supersonicRecon.onTargetRemoved(target.id);
    this.checkWaveProgress();
  }

  /**
   * Запуск сканирования сигнатуры цели
   */
  private startScanning(): void {
    if (!this.selectedTarget || this.isGameOver || this.armory.isScanning) return;
    if (this.isTargetJammedByEW(this.selectedTarget)) {
      this.soundSystem.playDenyClick();
      this.showFeedback(
        '[ОТКАЗ] СИГНАЛ ПОДАВЛЕН РЭБ! СКАНИРОВАНИЕ НЕВОЗМОЖНО',
        GAME_CONFIG.colors.text.warning,
      );
      return;
    }
    const res = this.armory.startScan(this.selectedTarget);
    this.showFeedback(res.message, res.color);
    if (res.success) {
      this.updateScoreBoard();
      this.updateTargetSelectionUI();
    }
  }

  private grantWaveAdjustedCredits(baseAmount: number): number {
    const mult = this.waveModifiers.current?.creditsMultiplier ?? 1;
    const total = Math.round(baseAmount * mult);
    this.armory.addCredits(total);
    return total;
  }

  private buyInterceptor(): void {
    if (this.isGameOver || this.isPaused) return;
    const activeCost = this.armory.interceptorCost;
    const res = this.armory.buyInterceptor();
    this.trackSupplyPurchase('missile', res.success, res.reason);
    this.showFeedback(res.message, res.color);
    if (res.success) {
      this.updateScoreBoard();
      this.updateTargetSelectionUI();
    }
    this.alerts.showSupplyAlert({
      type: 'missile',
      success: res.success,
      current: this.armory.interceptors,
      max: GAME_CONFIG.maxInterceptors,
      cost: activeCost,
      credits: this.armory.credits,
      reason: res.reason,
    });
  }

  private buyScan(): void {
    if (this.isGameOver || this.isPaused) return;
    const res = this.armory.buyScan();
    this.trackSupplyPurchase('scan', res.success, res.reason);
    this.showFeedback(res.message, res.color);
    if (res.success) {
      this.updateScoreBoard();
      this.updateTargetSelectionUI();
    }
    this.alerts.showSupplyAlert({
      type: 'scan',
      success: res.success,
      current: this.armory.scansAvailable,
      max: GAME_CONFIG.maxScansPerWave,
      cost: GAME_CONFIG.scanCost,
      credits: this.armory.credits,
      reason: res.reason,
    });
  }

  /**
   * Обновление таймера сканирования (время в игре идёт непрерывно)
   */
  private updateScanning(dt: number): void {
    const res = this.armory.updateScanning(dt, this.targets);
    if (!res) return;
    if (res.completed && res.message && res.color) {
      if (res.target?.type === 'terrain_hugger') {
        this.terrainHugger.onTargetScanned(res.target.id);
        this.hud.showNotification(
          '[ СУО: ДОПЛЕРОВСКИЙ ЗАХВАТ УСТАНОВЛЕН — МАСКИРОВКА РЕЛЬЕФА СНЯТА! ]',
          4.0,
        );
      } else if (res.target?.type === 'supersonic_recon') {
        const { scanScoreReward, scanCreditsReward } = SUPERSONIC_RECON_CONFIG;
        this.scoring.addDirectScore(scanScoreReward);
        const gainedCredits = this.grantWaveAdjustedCredits(scanCreditsReward);
        this.updateScoreBoard();
        this.ambientBg.triggerExplosionFlash('supersonic_recon');
        this.soundSystem.playReconAlert();
        this.alerts.showInterceptAlert({
          unitType: 'supersonic_recon',
          points: scanScoreReward,
          credits: gainedCredits,
          bonusNote: 'ТЕЛЕМЕТРИЯ',
        });
        this.removeTarget(res.target);
        this.showFeedback(
          `[БОНУС] ТЕЛЕМЕТРИЯ РАЗВЕДЧИКА (+${scanScoreReward}, +${gainedCredits} CR)`,
          GAME_CONFIG.colors.text.cyanLight,
        );
        this.updateTargetSelectionUI();
        return;
      }
      this.showFeedback(res.message, res.color);
    }
    this.updateTargetSelectionUI();
  }

  /**
   * Обработка решения игрока
   */
  private resolveDecision(choice: DecisionChoice): void {
    if (!this.selectedTarget || this.isGameOver) return;
    if (this.isTargetJammedByEW(this.selectedTarget)) {
      this.soundSystem.playDenyClick();
      this.showFeedback(
        '[ОТКАЗ] СИГНАЛ ПОДАВЛЕН РЭБ! ЗАХВАТ СУО СОРВАН',
        GAME_CONFIG.colors.text.warning,
      );
      return;
    }
    const target = this.selectedTarget;

    // 1. Пометка цели (Свой / Помеха) без немедленного удаления с карты
    if (choice === 'friend' || choice === 'ignore') {
      if (target.isBoss) {
        this.soundSystem.playDenyClick();
        this.showFeedback(
          GAME_CONFIG.isMobile
            ? '[СУО] ОСОБАЯ УГРОЗА — ПРИМЕНИТЕ ПЕРЕХВАТ!'
            : '[СУО] ОСОБАЯ УГРОЗА — ПРИМЕНИТЕ ПЕРЕХВАТ [2]!',
          GAME_CONFIG.colors.text.warning,
        );
        return;
      }
      if (target.eventTriggered) {
        this.soundSystem.playDenyClick();
        this.showFeedback(
          '[ОТКАЗ] ПО ЦЕЛИ УЖЕ ЗАПУЩЕН ПРОТОКОЛ ОПЕРАЦИИ!',
          GAME_CONFIG.colors.text.warning,
        );
        return;
      }
      target.markedAs = choice;
      this.onboardingDecisionTargetIds.add(target.id);
      if (choice === 'friend') {
        this.showFeedback(
          '[МЕТКА] ЦЕЛЬ ПРИНЯТА КАК СОЮЗНИК',
          GAME_CONFIG.colors.text.success,
        );
      } else {
        this.showFeedback(
          '[МЕТКА] ЦЕЛЬ ОТМЕЧЕНА КАК ПОМЕХА',
          GAME_CONFIG.colors.text.muted,
        );
      }
      this.updateTelemetry();
      this.updateTargetSelectionUI();
      this.checkSectorEndgameSweep();
      return;
    }

    // 2. Боевой перехват (Угроза) — пуск ракеты-перехватчика
    if (target.isTargeted || target.eventTriggered) {
      this.soundSystem.playDenyClick();
      this.showFeedback(
        target.eventTriggered
          ? '[ОТКАЗ] ПО ЦЕЛИ УЖЕ ЗАПУЩЕН ПРОТОКОЛ ОПЕРАЦИИ!'
          : '[СУО] ЦЕЛЬ УЖЕ В ЗАХВАТЕ! РАКЕТА В ВОЗДУХЕ',
        GAME_CONFIG.colors.text.warning,
      );
      return;
    }

    if (!this.armory.consumeInterceptor()) {
      this.soundSystem.playDenyClick();
      this.showFeedback(
        '[ОТКАЗ!] БОЕКОМПЛЕКТ ПУСТ! ОЖИДАЙТЕ СНАБЖЕНИЯ',
        GAME_CONFIG.colors.text.danger,
      );
      return;
    }

    target.isTargeted = true;
    this.onboardingDecisionTargetIds.add(target.id);
    this.soundSystem.playLaunch();
    this.showFeedback(
      '[ПУСК] ПЕРЕХВАТЧИК В ВОЗДУХЕ!',
      GAME_CONFIG.colors.text.info,
    );

    // Мгновенный сброс захвата цели для игрока (свобода переключения)
    this.selectedTarget = null;
    this.armory.cancelScanIfTarget(target);
    this.updateTargetSelectionUI();
    this.updateScoreBoard();

    // Запуск полёта ракеты-перехватчика
    this.interceptorManager.launch(target, (impactTarget) => {
      this.handleInterceptorImpact(impactTarget);
    });
  }

  /**
   * Обработка достижения цели ракетой-перехватчиком и детонация БЧ
   */
  private handleInterceptorImpact(target: GameTarget): void {
    if (!this.targets.includes(target)) return;

    const pan = Phaser.Math.Clamp(
      (target.x - GAME_CONFIG.radarX) / GAME_CONFIG.radarRadius,
      -1,
      1,
    );

    if (target.isBoss) {
      const bossTitle = this.bossManager.activeTitle ?? 'ОСОБАЯ ЦЕЛЬ';
      const hit = this.bossManager.onHit(target, this.createBossContext());
      target.isTargeted = false;

      if (hit.blocked) {
        this.explosions.push(createExplosion(target.x, target.y, false));
        this.soundSystem.playExplosion('decoy', pan);
        this.showFeedback(
          hit.feedback ?? '[ЛТЦ / РЭБ!] УДАР ОТРАЖЁН ЗАЩИТОЙ БОССА!',
          GAME_CONFIG.colors.text.warning,
        );
        this.updateScoreBoard();
        this.updateTargetSelectionUI();
        return;
      }

      if (!hit.killed) {
        this.explosions.push(createExplosion(target.x, target.y, false));
        this.soundSystem.playExplosion('missile', pan);
        const hitCr = this.grantWaveAdjustedCredits(BOSS_CONFIG.hitCreditsBonus);
        this.grantAbilityCharge(0.5);
        this.showFeedback(
          `[ПРОБИТИЕ!] ${bossTitle}: БРОНЯ ${hit.remainingHp}/${hit.maxHp} (+${hitCr} CR)`,
          GAME_CONFIG.colors.text.gold,
        );
        this.updateScoreBoard();
        this.updateTargetSelectionUI();
        return;
      }

      this.explosions.push(createExplosion(target.x, target.y, true));
      this.ambientBg.triggerExplosionFlash('boss');
      this.soundSystem.playExplosion('boss', pan);

      const points = this.scoring.addThreatScore(
        getDistToBase(target.x, target.y),
        GAME_CONFIG.radarRadius,
      );
      const totalScore = points + BOSS_CONFIG.killScoreBonus;
      this.scoring.addDirectScore(BOSS_CONFIG.killScoreBonus);
      const totalCredits = this.grantWaveAdjustedCredits(
        BOSS_CONFIG.killCreditsBonus,
      );
      this.grantAbilityCharge(BOSS_CONFIG.killAbilityCharge);
      this.stats.recordBomberIntercept();

      this.showFeedback(
        `[ПОБЕДА!] ${bossTitle} УНИЧТОЖЕН (+${totalScore}, +${totalCredits} CR)`,
        GAME_CONFIG.colors.text.success,
      );
      this.alerts.showInterceptAlert({
        unitType: 'boss',
        points: totalScore,
        credits: totalCredits,
        bonusNote: bossTitle,
      });
      this.trackBossDefeated(false);
      this.updateScoreBoard();
      this.removeTarget(target);
      return;
    }

    // Эффект взрыва: для техники - с ударной волной, для ловушки - только вспышка
    const hasShockwave = target.type !== 'decoy';
    this.explosions.push(createExplosion(target.x, target.y, hasShockwave));
    this.ambientBg.triggerExplosionFlash(target.type);
    this.soundSystem.playExplosion(target.type, pan);

    if (target.type === 'missile' || target.type === 'bomber') {
      const distToBase = getDistToBase(target.x, target.y);
      const points = this.scoring.addThreatScore(
        distToBase,
        GAME_CONFIG.radarRadius,
      );

      if (target.type === 'missile') {
        this.stats.recordMissileIntercept();
        const cr = this.grantWaveAdjustedCredits(GAME_CONFIG.creditsPerMissile);
        this.showFeedback(
          `[ВЕРНО!] КРЫЛАТАЯ РАКЕТА СБИТА (+${points}, +${cr} CR)`,
          GAME_CONFIG.colors.text.success,
        );
        this.alerts.showInterceptAlert({
          unitType: 'missile',
          points,
          credits: cr,
        });
      } else {
        this.stats.recordBomberIntercept();
        const cr = this.grantWaveAdjustedCredits(GAME_CONFIG.creditsPerBomber);
        this.showFeedback(
          `[ВЕРНО!] БОМБАРДИРОВЩИК УНИЧТОЖЕН (+${points}, +${cr} CR)`,
          GAME_CONFIG.colors.text.success,
        );
        this.alerts.showInterceptAlert({
          unitType: 'bomber',
          points,
          credits: cr,
        });
      }
    } else if (target.type === 'jammer') {
      const distToBase = getDistToBase(target.x, target.y);
      const points = this.scoring.addThreatScore(
        distToBase,
        GAME_CONFIG.radarRadius,
      );
      const bonusScore = points + 200;
      const creditsReward = this.grantWaveAdjustedCredits(150);
      this.scoring.addDirectScore(200);
      this.stats.recordBomberIntercept();
      this.showFeedback(
        `[ВЕРНО!] САМОЛЁТ РЭБ СБИТ! ЭФИР РАСЧИЩЕН (+${bonusScore}, +${creditsReward} CR)`,
        GAME_CONFIG.colors.text.success,
      );
      this.alerts.showInterceptAlert({
        unitType: 'jammer',
        points: bonusScore,
        credits: creditsReward,
      });
      this.jammerAircraft.onTargetDestroyed(target.id);
    } else if (target.type === 'terrain_hugger') {
      const distToBase = getDistToBase(target.x, target.y);
      const points = this.scoring.addThreatScore(
        distToBase,
        GAME_CONFIG.radarRadius,
      );
      const bonusScore = points + 250;
      const creditsReward = this.grantWaveAdjustedCredits(150);
      this.scoring.addDirectScore(250);
      this.stats.recordBomberIntercept();
      this.showFeedback(
        `[ВЕРНО!] ШТУРМОВИК «СТРИЖ» СБИТ (+${bonusScore}, +${creditsReward} CR)`,
        GAME_CONFIG.colors.text.success,
      );
      this.alerts.showInterceptAlert({
        unitType: 'terrain_hugger',
        points: bonusScore,
        credits: creditsReward,
      });
      this.terrainHugger.onTargetDestroyed(target.id);
    } else if (target.type === 'supersonic_recon') {
      const { scoreReward, creditsReward, fullScanBonusCredits } = SUPERSONIC_RECON_CONFIG;
      this.scoring.addDirectScore(scoreReward);
      const scanAdded = this.armory.addBonusScan();
      const baseCredits = scanAdded ? creditsReward : creditsReward + fullScanBonusCredits;
      const totalCredits = this.grantWaveAdjustedCredits(baseCredits);
      this.stats.recordBomberIntercept();
      const bonusLabel = scanAdded ? '+1 СКАН' : 'ЗАМЕНА СКАНА';
      this.showFeedback(
        `[БОНУС!] РАЗВЕДЧИК «СОКОЛ» СБИТ (+${scoreReward}, +${totalCredits} CR, ${bonusLabel})`,
        GAME_CONFIG.colors.text.cyanLight,
      );
      this.alerts.showInterceptAlert({
        unitType: 'supersonic_recon',
        points: scoreReward,
        credits: totalCredits,
        bonusNote: bonusLabel,
      });
      this.supersonicRecon.onTargetRemoved(target.id);
    } else if (target.type === 'friend') {
      // Огонь по своим
      this.stats.recordFriendlyFire();
      this.waveMetrics.friendlyFire++;
      this.waveHadFlaws = true;
      const penalty = this.scoring.applyFriendlyFirePenalty();
      this.armory.deductCredits(GAME_CONFIG.creditsFriendlyFirePenalty);
      this.showFeedback(
        `[ОШИБКА!] СБИТ СВОЙ БОРТ! (-${penalty} очк, -${GAME_CONFIG.creditsFriendlyFirePenalty} CR)`,
        GAME_CONFIG.colors.text.criticalPenalty,
      );
      this.alerts.showInterceptAlert({
        unitType: 'friend',
        points: -penalty,
        credits: -GAME_CONFIG.creditsFriendlyFirePenalty,
        streakReset: true,
      });
    } else {
      // Ловушка
      this.stats.recordDecoyIntercept();
      this.scoring.resetStreak();
      this.showFeedback(
        `[ПРОМАХ!] ПЕРЕХВАТЧИК ВПУСТУЮ НА ЛОВУШКУ! (Ост: ${this.armory.interceptors})`,
        GAME_CONFIG.colors.text.warning,
      );
      this.alerts.showInterceptAlert({
        unitType: 'decoy',
        points: 0,
        credits: 0,
        streakReset: true,
        ammoLeft: this.armory.interceptors,
      });
    }

    if (target.type !== 'friend' && target.type !== 'decoy') {
      this.grantAbilityCharge(ABILITY_CONFIG.chargeOnThreatKill);
    }

    this.updateScoreBoard();
    this.removeTarget(target);
  }

  /**
   * Обработка завершения маршрута союзного судна (посадка или транзитный пролёт)
   */
  private handleFriendCompletion(target: GameTarget, isLanding: boolean): void {
    if (target.markedAs === 'friend') {
      this.stats.recordFriendSaved();
      const points = this.scoring.addFriendlyScore();
      this.grantAbilityCharge(ABILITY_CONFIG.chargeOnCorrectMark);

      const action = isLanding ? 'УСПЕШНО СЕЛ НА БАЗУ' : 'ПОКИНУЛ СЕКТОР';
      const tag = isLanding ? '[ПОСАДКА]' : '[ТРАНЗИТ]';
      this.showFeedback(
        `${tag} СОЮЗНИК ${action} (+${points}, СЕРИЯ +1)`,
        GAME_CONFIG.colors.text.friendlyBonus,
      );
    } else {
      this.stats.recordFriendMissed();
      this.scoring.resetStreak();
      this.waveHadFlaws = true;
      const penalty = GAME_CONFIG.unidentifiedFriendPenalty;
      this.armory.deductCredits(penalty);

      const cause = target.markedAs === 'ignore' ? 'ПРИНЯТ ЗА ПОМЕХУ!' : 'ПРОПУЩЕН БЕЗ ОТМЕТКИ!';
      this.showFeedback(
        `[ОШИБКА!] СОЮЗНИК ${cause} (-${penalty} CR, СБРОС)`,
        GAME_CONFIG.colors.text.criticalPenalty,
      );
    }

    this.updateScoreBoard();
  }

  /**
   * Обработка завершения пути ложной цели (выход из сектора, рассеивание или уничтожение патрулем)
   */
  private handleDecoyCompletion(
    target: GameTarget,
    isDissipated = false,
    isDestroyedByDrone = false,
  ): void {
    if (target.markedAs === 'ignore') {
      this.stats.recordDecoyFiltered();
      this.scoring.addDecoySuccess();
      this.grantAbilityCharge(ABILITY_CONFIG.chargeOnCorrectMark);
      const reason = isDestroyedByDrone
        ? 'СБИТА ПАТРУЛЕМ'
        : isDissipated
          ? 'СИГНАЛ РАССЕЯЛСЯ'
          : 'ПОКИНУЛА ЗОНУ';
      this.showFeedback(
        `[ФИЛЬТР] ЛОЖНАЯ ЦЕЛЬ (${reason}) (СЕРИЯ +1)`,
        isDestroyedByDrone ? '#38bdf8' : GAME_CONFIG.colors.text.muted,
      );
    } else if (target.markedAs === 'friend') {
      this.stats.recordDecoyMistake();
      this.scoring.resetStreak();
      this.waveHadFlaws = true;
      this.showFeedback(
        `[ОШИБКА!] ЛОЖНАЯ ЦЕЛЬ ПРИНЯТА ЗА СОЮЗНИКА!`,
        GAME_CONFIG.colors.text.criticalPenalty,
      );
    } else if (isDissipated) {
      this.showFeedback(
        `[БАЗА] ЛОЖНЫЙ СИГНАЛ РАССЕЯЛСЯ (0 УРОНА)`,
        GAME_CONFIG.colors.text.subtle,
      );
    }

    this.updateScoreBoard();
  }

  /**
   * Проверка наличия не нейтрализованных боевых угроз на радаре (ракеты и бомбардировщики)
   */
  private hasActiveThreats(): boolean {
    return this.targets.some(
      (t) =>
        t.type === 'missile' ||
        t.type === 'bomber' ||
        t.type === 'jammer' ||
        t.type === 'terrain_hugger' ||
        t.type === 'boss',
    );
  }

  /**
   * Проверка: находится ли цель в комфортной зоне контакта (Engagement Zone) для мини-ивента
   * (не в упор к базе и не на самой кромке радара)
   */
  private isTargetInEngagementZone(target: GameTarget): boolean {
    const dist = getDistToBase(target.x, target.y);
    const minSafeDist = GAME_CONFIG.baseRadius + 28; // ~46 px от центра базы
    const maxSafeDist = GAME_CONFIG.radarRadius * 0.85; // ~178 px от центра базы
    return dist >= minSafeDist && dist <= maxSafeDist;
  }

  /**
   * Обзор воздушной обстановки в финале волны (Sector Endgame Sweep):
   * когда пул волны исчерпан и нет боевых угроз, оставшиеся мирные цели
   * (союзники и ловушки) обслуживаются мини-ивентами в безопасной зоне контакта
   */
  private checkSectorEndgameSweep(): void {
    if (this.isGameOver || !this.isGameStarted) return;
    if (this.waveTargetsToSpawn > 0) return;
    if (this.hasActiveThreats()) return;

    // 1. Проверяем цели, помеченные как СОЮЗНИК
    if (!this.dogfightRescue.isActive && !this.sweeperDrone.isActive) {
      const candidateFriend = this.targets.find(
        (t) => t.markedAs === 'friend' && !t.eventTriggered,
      );

      if (candidateFriend) {
        if (candidateFriend.type === 'friend') {
          // Истинный союзник: за ним охотятся перехватчики врага, база высылает дрон-спасатель
          if (this.isTargetInEngagementZone(candidateFriend)) {
            candidateFriend.eventTriggered = true;
            this.dogfightRescue.start(candidateFriend);
            this.showFeedback(
              '[ТРЕВОГА] ПЕРЕХВАТЧИКИ ВРАГА НА ХВОСТЕ СОЮЗНИКА!',
              '#f97316',
            );
            this.soundSystem.playSalvoAlert();
          } else {
            // Если борт уже у самой базы или у кромки — не запускаем засаду, а даём безопасный форсаж
            candidateFriend.eventTriggered = true;
            candidateFriend.speed = Math.max(68, Math.round(candidateFriend.speed * 2.2));
            candidateFriend.turnRate = 0;
            candidateFriend.vx = Math.cos(candidateFriend.headingRad) * candidateFriend.speed;
            candidateFriend.vy = Math.sin(candidateFriend.headingRad) * candidateFriend.speed;
          }
        } else if (candidateFriend.type === 'decoy') {
          // Ловушка, ошибочно принятая за союзника:
          // Враги не атакуют свою ловушку. Наша база высылает синий технический борт эскорта для проводки на базу!
          if (this.isTargetInEngagementZone(candidateFriend)) {
            candidateFriend.eventTriggered = true;
            this.sweeperDrone.dispatch(candidateFriend, 'escort');
            this.showFeedback(
              '[ЭСКОРТ] ВЫСЛАН БОРТ НА ВСТРЕЧУ СОЮЗНИКА',
              '#38bdf8',
            );
          } else {
            candidateFriend.eventTriggered = true;
          }
        }
      }
    }

    // 2. Проверяем цели, помеченные как ЛОВУШКА (включая ошибочные метки на союзниках)
    if (!this.sweeperDrone.isActive && !this.dogfightRescue.isActive) {
      const candidateDecoy = this.targets.find(
        (t) => t.markedAs === 'ignore' && !t.eventTriggered,
      );

      if (candidateDecoy) {
        if (this.isTargetInEngagementZone(candidateDecoy)) {
          candidateDecoy.eventTriggered = true;
          this.sweeperDrone.dispatch(candidateDecoy, 'sweep');
          this.showFeedback(
            candidateDecoy.type === 'friend'
              ? '[ПАТРУЛЬ] ДРОН ЗАЧИСТКИ НАПРАВЛЕН НА ЦЕЛЬ'
              : '[ПАТРУЛЬ] ДРОН НАПРАВЛЕН НА ЛОЖНУЮ ЦЕЛЬ',
            '#38bdf8',
          );
        } else {
          // Если ловушка уже на выходе или в упор к базе — помечаем, чтобы не висела
          candidateDecoy.eventTriggered = true;
        }
      }
    }
  }

  /**
   * Обработка достижения цели патрульным дроном зачистки или бортом сопровождения
   */
  private handleSweeperDroneKill(target: GameTarget): void {
    const pan = (target.x - GAME_CONFIG.radarX) / GAME_CONFIG.radarRadius;

    // Режим сопровождения ('escort'): борт подлетел к «союзнику» и обнаружил пустое облако помех!
    if (this.sweeperDrone.mode === 'escort') {
      this.soundSystem.playExplosion('decoy', pan);
      this.explosions.push(createExplosion(target.x, target.y, false));
      this.stats.recordDecoyMistake();
      this.scoring.resetStreak();
      this.waveHadFlaws = true;
      this.showFeedback(
        '[ЭСКОРТ] "ВИЗУАЛЬНО ПУСТО! В ТОЧКЕ ОБЛАКО ДИПОЛЕЙ!"',
        GAME_CONFIG.colors.text.criticalPenalty,
      );
      this.alerts.showInterceptAlert({
        unitType: 'decoy',
        points: 0,
        credits: 0,
        streakReset: true,
      });
      this.updateScoreBoard();
      this.removeTarget(target);
      return;
    }

    // Режим зачистки ('sweep'): расстрел цели из курсовой автопушки
    this.soundSystem.playExplosion(target.type, pan);
    this.explosions.push(createExplosion(target.x, target.y, target.type === 'friend'));

    if (target.type === 'friend') {
      // ОГОНЬ ПО СВОИМ: Дрон расстрелял союзника, принятого за ловушку!
      this.stats.recordFriendlyFire();
      this.waveMetrics.friendlyFire++;
      this.waveHadFlaws = true;
      const penalty = this.scoring.applyFriendlyFirePenalty();
      this.armory.deductCredits(GAME_CONFIG.creditsFriendlyFirePenalty);
      this.showFeedback(
        `[ОГОНЬ ПО СВОИМ!] СБИТ СОЮЗНИК! (-${penalty} очк, -${GAME_CONFIG.creditsFriendlyFirePenalty} CR)`,
        GAME_CONFIG.colors.text.criticalPenalty,
      );
      this.alerts.showInterceptAlert({
        unitType: 'friend',
        points: -penalty,
        credits: -GAME_CONFIG.creditsFriendlyFirePenalty,
        streakReset: true,
      });
      this.updateScoreBoard();
    } else {
      this.handleDecoyCompletion(target, false, true);
    }
    this.removeTarget(target);
  }

  /**
   * Завершение сцены воздушного боя: перевод спасённого союзника на форсаж с перерасчётом маршрута
   */
  private handleDogfightCompleted(ally: GameTarget): void {
    // Включаем союзнику форсаж (~75-80 px/с)
    ally.speed = Math.max(72, Math.round(ally.speed * 2.8));
    ally.turnRate = 0; // прямой скоростной вектор без блужданий
    ally.hasManeuvered = true; // блокируем повторный таймер манёвра
    ally.maneuverTimer = undefined;

    // 50% шанс: аварийный заход на базу для ремонта, 50% скоростной уход из сектора
    const goesToBase = Math.random() < 0.5;
    let targetAngle: number;

    if (goesToBase) {
      targetAngle = Math.atan2(
        GAME_CONFIG.radarY - ally.y,
        GAME_CONFIG.radarX - ally.x,
      );
      this.showFeedback(
        '[СОЮЗНИК] "ХВОСТ ЧИСТ! ИДУ НА ПОСАДКУ НА БАЗУ"',
        GAME_CONFIG.colors.text.success,
      );
    } else {
      targetAngle = Math.atan2(
        ally.y - GAME_CONFIG.radarY,
        ally.x - GAME_CONFIG.radarX,
      );
      this.showFeedback(
        '[СОЮЗНИК] "ХВОСТ ЧИСТ! НА ФОРСАЖЕ ВЫХОЖУ ИЗ ЗОНЫ"',
        GAME_CONFIG.colors.text.success,
      );
    }

    ally.headingRad = targetAngle;
    ally.targetHeadingRad = targetAngle;
    ally.vx = Math.cos(targetAngle) * ally.speed;
    ally.vy = Math.sin(targetAngle) * ally.speed;

    let deg = Math.round(Phaser.Math.RadToDeg(targetAngle));
    if (deg < 0) deg += 360;
    ally.headingDeg = deg;
  }

  private showFeedback(text: string, color: string): void {
    this.hud.showFeedback(text, color);
  }

  private updateScoreBoard(): void {
    this.hud.updateScoreBoard({
      score: this.scoring.score,
      credits: this.armory.credits,
      streak: this.scoring.streak,
      wave: this.wave,
      highScore: this.highScore,
      interceptors: this.armory.interceptors,
      scansAvailable: this.armory.scansAvailable,
      interceptorCost: this.armory.interceptorCost,
      waveModifier: this.waveModifiers.current,
      bossStatus: this.bossManager.getHudStatus(),
    });
  }

  private isOnboardingActive(): boolean {
    return (
      !GameScene.hasGraduatedOnboarding &&
      this.wave === 1 &&
      this.onboardingDecisionTargetIds.size < GameScene.ONBOARDING_MAX_DECISIONS
    );
  }

  private updateTargetSelectionUI(): void {
    const showFirstTargetGuide =
      !GameScene.hasGraduatedOnboarding &&
      this.wave === 1 &&
      this.onboardingDecisionTargetIds.size === 0 &&
      this.selectedTarget !== null;

    let highlightedRows: [boolean, boolean, boolean, boolean] | undefined;
    if (showFirstTargetGuide && this.selectedTarget) {
      if (!this.selectedTarget.isScanned && this.armory.scansAvailable > 0) {
        // Сначала ориентируем новичка на безопасную проверку сканером [4]
        highlightedRows = [false, false, false, true];
      } else if (this.selectedTarget.isScanned) {
        // После скана подсвечиваем нужную кнопку решения по раскрытому типу
        const category = GAME_CONFIG.targetTypes[this.selectedTarget.type].category;
        highlightedRows = [
          category === 'friend',
          category === 'threat',
          category === 'ignore',
          false,
        ];
      } else {
        highlightedRows = [true, true, true, false];
      }
    }

    this.hud.updateTargetSelectionUI({
      selectedTarget: this.selectedTarget,
      interceptors: this.armory.interceptors,
      scansAvailable: this.armory.scansAvailable,
      isScanning: this.armory.isScanning,
      isScanBlocked: this.armory.isScanBlocked,
      showActionHint: showFirstTargetGuide,
      highlightedRows,
    });
  }

  private updateTelemetry(): void {
    const onboardingActive = this.isOnboardingActive();
    this.hud.updateTelemetry({
      selectedTarget: this.selectedTarget,
      isScanning: this.armory.isScanning,
      scanningTarget: this.armory.scanningTarget,
      scanProgress: this.armory.scanProgress,
      showTelemetryHints:
        onboardingActive ||
        (!GameScene.hasGraduatedOnboarding &&
          this.stats.snapshot.correctDecisions < TELEMETRY_HINT_CONFIG.maxAssistedDecisions),
      showCourseHint: onboardingActive,
    });
  }

  /**
   * Шаг движения целей и диспетчеризация событий пересечения границ
   */
  private updateTargets(dt: number): void {
    const fadeMult = this.waveModifiers.current?.blipFadeMultiplier ?? 1;
    const { events, targetsToRemove } = updateTargetsSimulation(
      this.targets,
      dt,
      fadeMult,
    );

    for (const ev of events) {
      this.handleTargetSimulationEvent(ev);
      if (this.isGameOver) break;
    }

    for (const target of targetsToRemove) {
      if (this.dogfightRescue.isCombatActive && target.type === 'friend') {
        continue;
      }
      this.removeTarget(target);
    }
  }

  /**
   * Реакция на события физической симуляции целей
   */
  private handleTargetSimulationEvent(ev: TargetSimulationEvent): void {
    switch (ev.type) {
      case 'missile_hit':
        this.stats.recordThreatMissed();
        this.waveMetrics.missedThreats++;
        this.waveHadFlaws = true;
        this.scoring.resetStreak();
        this.applyBaseDamage(
          GAME_CONFIG.damageMissile,
          `[УРОН!] ПРОПУЩЕНА КРЫЛАТАЯ РАКЕТА! (-${GAME_CONFIG.damageMissile} HP)`,
        );
        break;

      case 'bomber_bomb':
        this.stats.recordThreatMissed();
        this.waveMetrics.missedThreats++;
        this.waveHadFlaws = true;
        this.scoring.resetStreak();
        this.applyBaseDamage(
          GAME_CONFIG.damageBomber,
          `[УРОН!] БОМБАРДИРОВКА БАЗЫ! (-${GAME_CONFIG.damageBomber} HP)`,
        );
        break;

      case 'terrain_hugger_hit':
        this.stats.recordThreatMissed();
        this.waveMetrics.missedThreats++;
        this.waveHadFlaws = true;
        this.scoring.resetStreak();
        this.applyBaseDamage(
          TERRAIN_HUGGER_CONFIG.damage,
          `[ПРОРЫВ!] ШТУРМОВИК С ПМВ АТАКОВАЛ БАЗУ! (-${TERRAIN_HUGGER_CONFIG.damage} HP)`,
        );
        this.terrainHugger.onTargetDestroyed(ev.target.id);
        break;

      case 'friend_landed':
        if (this.dogfightRescue.isCombatActive) break;
        this.handleFriendCompletion(ev.target, true);
        break;

      case 'friend_exited':
        if (this.dogfightRescue.isCombatActive) break;
        this.handleFriendCompletion(ev.target, false);
        break;

      case 'decoy_passed_base':
        this.showFeedback(
          '[БАЗА] ЛОЖНАЯ ЦЕЛЬ ПРОШЛА НАВЫЛЕТ (-0 HP)',
          GAME_CONFIG.colors.text.subtle,
        );
        break;

      case 'decoy_dissipated':
        this.handleDecoyCompletion(ev.target, true);
        break;

      case 'decoy_exited':
        this.handleDecoyCompletion(ev.target, false);
        break;

      case 'target_escaped':
        if (ev.target.type === 'jammer') {
          this.hud.showNotification(
            '[ РЛС: САМОЛЁТ РЭБ ПОКИНУЛ СЕКТОР ]',
            3.5,
          );
        } else if (ev.target.type === 'terrain_hugger') {
          this.terrainHugger.onTargetDestroyed(ev.target.id);
        } else if (ev.target.type === 'supersonic_recon') {
          this.supersonicRecon.onTargetRemoved(ev.target.id);
        }
        break;
    }
  }

  /**
   * Применение урона базе с эффектом вспышки и проверкой Game Over
   */
  private applyBaseDamage(damage: number, feedback: string): void {
    this.waveMetrics.damageTaken += damage;
    this.baseHealth = Math.max(0, this.baseHealth - damage);
    this.baseFlashTimer = 0.6;
    this.ambientBg.triggerBaseDamageFlash();
    this.soundSystem.playBaseDamage();
    this.showFeedback(feedback, GAME_CONFIG.colors.text.danger);
    this.drawHealthBar();

    if (this.baseHealth <= 0 && !this.isGameOver) {
      this.triggerGameOver();
    }
  }

  private isTargetJammedByEW(target: GameTarget): boolean {
    return (
      this.jammerAircraft.isTargetJammed(target) ||
      this.bossManager.isTargetObscured(target)
    );
  }

  private createBossContext(): BossWaveContext {
    return {
      wave: this.wave,
      spawnMissileFrom: (x, y, headingRad, speedMultiplier, options) => {
        const missile = this.spawner.spawnMissileFrom(
          x,
          y,
          headingRad,
          this.wave,
          speedMultiplier,
          options,
        );
        this.targets.push(missile);
        return missile;
      },
      spawnDecoyFrom: (x, y, headingRad, speed) => {
        const decoy = this.spawner.spawnDecoyFrom(x, y, headingRad, speed);
        this.targets.push(decoy);
        return decoy;
      },
      onBaseDamage: (damage, feedback) => {
        this.stats.recordThreatMissed();
        this.waveMetrics.missedThreats++;
        this.waveHadFlaws = true;
        this.scoring.resetStreak();
        this.applyBaseDamage(damage, feedback);
      },
      onWarningPing: () => this.soundSystem.playSalvoAlert(),
      onAlert: (message, color = GAME_CONFIG.colors.text.warning) => {
        this.showFeedback(message, color);
        this.updateScoreBoard();
        this.updateTelemetry();
      },
      onDropSelection: (target) => {
        if (this.selectedTarget === target) {
          this.selectedTarget = null;
          this.updateTargetSelectionUI();
        }
        this.armory.cancelScanIfTarget(target);
      },
    };
  }

  /**
   * Проверка перехода к следующей волне
   */
  private checkWaveProgress(): void {
    if (this.targets.length === 0) {
      this.sweeperDrone.reset();
      this.dogfightRescue.reset();
    }
    if (this.sweeperDrone.isActive || this.dogfightRescue.isActive) {
      return;
    }
    if (this.waveTargetsToSpawn <= 0 && this.targets.length === 0 && !this.isGameOver) {
      this.trackWaveFinished('completed');
      const completedSpecialWave = this.isSpecialWaveCurrent;
      this.wave++;
      if (this.wave >= 2) {
        GameScene.hasGraduatedOnboarding = true;
      }
      const isBossWave = isBossWaveNumber(this.wave);
      this.isBossWaveCurrent = isBossWave;
      this.domeHitBossCurrentActivation = false;

      this.waveTargetsToSpawn = isBossWave
        ? 0
        : GAME_CONFIG.waveTargetsBase + this.wave * GAME_CONFIG.waveTargetsIncrement;
      const waveInit = this.tacticalEvents.startWave(this.wave, this.waveTargetsToSpawn);
      this.isSpecialWaveCurrent = waveInit.isSpecialWave;
      if (waveInit.isSpecialWave && waveInit.specialWaveTargetsCount) {
        this.waveTargetsToSpawn = waveInit.specialWaveTargetsCount;
      }

      const activeMod = this.waveModifiers.rollForWave(
        this.wave,
        waveInit.isSpecialWave || isBossWave,
      );
      this.resetWaveMetrics();
      this.trackWaveStarted(isBossWave ? 'boss_wave' : activeMod?.id ?? 'none');

      // Луч ускоряется с каждой волной (и учитывает направление/ускорение правила волны)
      this.radarRender.setWaveSpeed(
        this.wave,
        activeMod
          ? {
              direction: activeMod.beamDirection,
              speedMultiplier: activeMod.beamSpeedMultiplier,
              beamGlitch: activeMod.beamGlitch,
            }
          : null,
      );
      this.armory.setWaveRestrictions(
        activeMod
          ? {
              scanDisabled: activeMod.scanDisabled,
              interceptorCostOverride: activeMod.interceptorCostOverride,
            }
          : null,
      );

      // Запланировать редкий заградительный налёт в новой волне
      this.scheduleBarrageForWave();
      this.scheduleJammerForWave();
      this.scheduleTerrainHuggerForWave();
      this.scheduleWeatherFrontForWave();
      this.scheduleReconForWave();

      // Пополнение боекомплекта перехватчиков, зарядов сканирования и начисление кредитов за волну
      let { addedAmmo, waveCredits } = this.armory.refillForWave(this.wave);
      if (activeMod?.creditsMultiplier && activeMod.creditsMultiplier > 1) {
        const extraWaveCredits = Math.round(waveCredits * (activeMod.creditsMultiplier - 1));
        if (extraWaveCredits > 0) {
          this.armory.addCredits(extraWaveCredits);
          waveCredits += extraWaveCredits;
        }
      }
      const swarmCfg = EVENT_CONFIG.general.maneuverSwarm;
      if (completedSpecialWave) {
        // Увеличенный бонус по кредитам за завершение особого манёвренного прорыва
        const mult: number = swarmCfg.creditsRewardMultiplier;
        const extraCredits = Math.round(waveCredits * (mult - 1));
        if (extraCredits > 0) {
          this.armory.addCredits(extraCredits);
        }
        waveCredits = Math.round(waveCredits * mult);
      }

      if (waveInit.creditsGrant && waveInit.creditsGrant > 0) {
        this.armory.addCredits(waveInit.creditsGrant);
      }

      const mult: number = swarmCfg.creditsRewardMultiplier;
      const rewardLabel =
        mult === 2
          ? '★ НАГРАДА УДВОЕНА ЗА ПРОРЫВ ★'
          : `★ БОНУС ЗА ПРОРЫВ (+${Math.round((mult - 1) * 100)}%) ★`;

      const bonusLines: string[] = [];
      if (completedSpecialWave && mult > 1) {
        bonusLines.push(rewardLabel);
      }

      const isCleanWave = !this.waveHadFlaws;
      if (isCleanWave) {
        const bonus = this.scoring.applyCleanWaveBonus();
        bonusLines.push(`★ ЧИСТАЯ ВОЛНА! (+${bonus} ОЧК) ★`);
      }
      this.waveHadFlaws = false;

      let bossBannerLines: string[] | null = null;
      if (isBossWave) {
        const bossAmmoBonus = this.armory.addBonusInterceptors(BOSS_CONFIG.ammoReserveGrant);
        const bossTarget = this.bossManager.startWave(this.wave, this.createBossContext());
        this.targets.push(bossTarget);
        const bossStatus = this.bossManager.getHudStatus();
        this.activeBossId = bossStatus?.id ?? 'unknown';
        this.activeBossTitle = bossStatus?.title ?? this.bossManager.activeTitle ?? 'БОСС';
        this.bossStartedAt = performance.now();
        this.bossStartBaseHealth = this.baseHealth;
        track('boss_started', {
          wave: this.wave,
          run_number: this.runNumber,
          boss_id: this.activeBossId,
          boss: this.activeBossTitle,
          base_health: this.baseHealth,
        });
        this.soundSystem.playSalvoAlert();
        bossBannerLines = [
          `ВОЛНА ${this.wave}: ОСОБАЯ УГРОЗА`,
          bossStatus?.title ?? 'БОСС СЕКТОРА',
          bossStatus?.subtitle ?? '',
          bossAmmoBonus > 0
            ? `★ РЕЗЕРВ ПВО: +${bossAmmoBonus} РАКЕТЫ В БК | +${waveCredits} CR ★`
            : `★ СНАБЖЕНИЕ: БК ПОЛОН | +${waveCredits} CR ★`,
          ...bonusLines,
        ].filter(Boolean);
        this.hud.showNotification(
          `[ ВНИМАНИЕ: ${bossStatus?.title ?? 'БОСС'} — СЛЕДИТЕ ЗА ОКНОМ ПЕРЕХВАТА! ]`,
          5.0,
        );
      } else {
        this.soundSystem.playWaveTransition(isCleanWave);
      }

      this.updateScoreBoard();
      this.updateTargetSelectionUI();
      this.syncAbilityWidget();

      const offerAbilityDraft = this.abilities.shouldOfferDraftOnWave(this.wave);

      if (bossBannerLines) {
        if (offerAbilityDraft) {
          this.pendingWaveBanner = { text: bossBannerLines.join('\n'), mod: null };
          this.abilityDraftOverlay.show(
            this.abilities.rollDraftChoices(),
            this.wave,
            this.abilities.activeAbility,
          );
        } else {
          this.showWaveBanner(bossBannerLines.join('\n'));
        }
      } else if (waveInit.isSpecialWave && waveInit.bannerTitle && waveInit.bannerSubtitle) {
        const lines = [
          waveInit.bannerTitle,
          waveInit.bannerSubtitle,
        ];
        if (waveInit.creditsGrant && waveInit.creditsGrant > 0) {
          lines.push(`★ СУБСИДИЯ ПВО: +${waveInit.creditsGrant} CR ★`);
        }
        if (completedSpecialWave && mult > 1) {
          lines.push(rewardLabel);
        }
        if (offerAbilityDraft) {
          this.pendingWaveBanner = { text: lines.join('\n'), mod: null };
          this.abilityDraftOverlay.show(
            this.abilities.rollDraftChoices(),
            this.wave,
            this.abilities.activeAbility,
          );
        } else {
          this.showWaveBanner(lines.join('\n'));
        }
        const grant = waveInit.creditsGrant || swarmCfg.startCreditsGrant;
        this.hud.showNotification(
          `[ ОСОБЫЙ СЕКТОР: СУБСИДИЯ ПВО +${grant} CR НА ОТРАЖЕНИЕ ${swarmCfg.echelonCount} ЭШЕЛОНОВ ]`,
          swarmCfg.interEchelonPause,
        );
      } else {
        const doubleTag = completedSpecialWave && mult > 1 ? ` (${mult}x)` : '';
        const scanTag = activeMod?.scanDisabled
          ? 'СКАНЫ ОТКЛ.'
          : `СКАНЫ ${GAME_CONFIG.maxScansPerWave}/${GAME_CONFIG.maxScansPerWave}`;
        const lines = [
          `ВОЛНА ${this.wave}`,
          `СНАБЖЕНИЕ: +${addedAmmo} РАКЕТЫ | +${waveCredits} CR${doubleTag} | ${scanTag}`,
          ...bonusLines,
        ];
        if (offerAbilityDraft) {
          this.pendingWaveBanner = { text: lines.join('\n'), mod: activeMod };
          this.abilityDraftOverlay.show(
            this.abilities.rollDraftChoices(),
            this.wave,
            this.abilities.activeAbility,
          );
        } else {
          this.showWaveBanner(lines.join('\n'), activeMod);
        }
      }
      this.syncGameplayState();
    }
  }
}


