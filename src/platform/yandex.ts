/**
 * Адаптер платформы Яндекс Игры (SDK v2).
 * В обычной веб-сборке (mode !== 'yandex') остаётся безопасным no-op
 * и не обращается к внешнему SDK.
 */

export type PlatformLanguage = 'ru' | 'en';

interface YandexSafeStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

interface YandexPlayer {
  getData: (keys?: string[]) => Promise<Record<string, unknown>>;
  setData: (data: Record<string, unknown>, flush?: boolean) => Promise<void>;
}

type YandexSdkEvent = 'game_api_pause' | 'game_api_resume';

interface YandexSdk {
  environment?: {
    i18n?: {
      lang?: string;
    };
  };
  features?: {
    LoadingAPI?: {
      ready?: () => void;
    };
    GameplayAPI?: {
      start?: () => void;
      stop?: () => void;
    };
  };
  getStorage?: () => Promise<YandexSafeStorage>;
  getPlayer?: (options?: { scopes?: boolean }) => Promise<YandexPlayer>;
  on?: (event: YandexSdkEvent, listener: () => void) => void;
  off?: (event: YandexSdkEvent, listener: () => void) => void;
}

interface YaGamesGlobal {
  init: () => Promise<YandexSdk>;
}

declare global {
  interface Window {
    YaGames?: YaGamesGlobal;
  }
}

export interface PlatformInitCallbacks {
  onCloudArchive?: (cloudArchive: unknown) => void;
  onCloudSoundMuted?: (muted: boolean) => void;
}

const CLOUD_KEY_ARCHIVE = 'archive';
const CLOUD_KEY_SOUND_MUTED = 'soundMuted';
const CLOUD_FLUSH_DEBOUNCE_MS = 1000;

export const isYandexBuild = import.meta.env.MODE === 'yandex';

let ysdk: YandexSdk | null = null;
let safeStorage: YandexSafeStorage | null = null;
let yandexPlayer: YandexPlayer | null = null;
let platformLang: PlatformLanguage = 'ru';
let loadingReadySent = false;
let gameplayActive = false;

let pendingCloudPatch: Record<string, unknown> = {};
let cloudFlushTimer: number | undefined;

function getFallbackStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function applyHtmlLanguage(rawLang: string): void {
  if (typeof document === 'undefined') return;
  const normalized = rawLang.trim().toLowerCase();
  platformLang = normalized.startsWith('ru') ? 'ru' : 'en';
  document.documentElement.lang = normalized || 'ru';

  if (platformLang === 'en') {
    document.title = 'POST OBZOR';
    const tag = document.querySelector('.rotate-tag');
    const title = document.querySelector('.rotate-title');
    const desc = document.querySelector('.rotate-desc');
    const status = document.getElementById('rotate-overlay-status');
    if (tag) tag.textContent = '// POST OBZOR //';
    if (title) title.textContent = 'ROTATE YOUR DEVICE';
    if (desc) desc.textContent = 'LANDSCAPE ORIENTATION IS REQUIRED FOR FULL SECTOR VIEW';
    if (status) status.textContent = 'WAITING FOR LANDSCAPE MODE';
  }
}

function flushCloudPatch(forceFlush: boolean): void {
  if (cloudFlushTimer !== undefined) {
    window.clearTimeout(cloudFlushTimer);
    cloudFlushTimer = undefined;
  }
  if (!yandexPlayer) return;
  const entries = Object.keys(pendingCloudPatch);
  if (entries.length === 0) return;

  const patch = pendingCloudPatch;
  pendingCloudPatch = {};
  yandexPlayer.setData(patch, forceFlush).catch(() => {
    // Ошибки облака не должны ломать игру — локальная копия уже сохранена
  });
}

function queueCloudPatch(patch: Record<string, unknown>, immediate = false): void {
  if (!isYandexBuild || !yandexPlayer || typeof window === 'undefined') return;
  pendingCloudPatch = { ...pendingCloudPatch, ...patch };
  if (immediate) {
    flushCloudPatch(true);
    return;
  }
  if (cloudFlushTimer === undefined) {
    cloudFlushTimer = window.setTimeout(() => {
      flushCloudPatch(false);
    }, CLOUD_FLUSH_DEBOUNCE_MS);
  }
}

/**
 * Инициализация SDK Яндекс Игр (в обычном веб-режиме ничего не делает)
 */
export async function initPlatform(
  callbacks: PlatformInitCallbacks = {},
): Promise<void> {
  if (!isYandexBuild || typeof window === 'undefined') return;

  const yaGames = window.YaGames;
  if (!yaGames || typeof yaGames.init !== 'function') return;

  try {
    ysdk = await yaGames.init();
  } catch {
    return;
  }

  const rawLang = ysdk.environment?.i18n?.lang;
  if (typeof rawLang === 'string' && rawLang.length > 0) {
    applyHtmlLanguage(rawLang);
  }

  if (typeof ysdk.getStorage === 'function') {
    try {
      safeStorage = await ysdk.getStorage();
    } catch {
      safeStorage = null;
    }
  }

  if (typeof ysdk.getPlayer === 'function') {
    try {
      // scopes: false — не показываем всплывающее окно авторизации при старте
      yandexPlayer = await ysdk.getPlayer({ scopes: false });
      const data = await yandexPlayer.getData([
        CLOUD_KEY_ARCHIVE,
        CLOUD_KEY_SOUND_MUTED,
      ]);
      if (data && CLOUD_KEY_ARCHIVE in data) {
        callbacks.onCloudArchive?.(data[CLOUD_KEY_ARCHIVE]);
      }
      if (data && typeof data[CLOUD_KEY_SOUND_MUTED] === 'boolean') {
        callbacks.onCloudSoundMuted?.(data[CLOUD_KEY_SOUND_MUTED]);
      }
    } catch {
      yandexPlayer = null;
    }
  }
}

export function getPlatformLanguage(): PlatformLanguage {
  return platformLang;
}

export function readStorageItem(key: string): string | null {
  try {
    return (safeStorage ?? getFallbackStorage())?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeStorageItem(key: string, value: string): void {
  try {
    (safeStorage ?? getFallbackStorage())?.setItem(key, value);
  } catch {
    // Игнорируем ограничения квоты/приватного режима
  }
}

export function removeStorageItem(key: string): void {
  try {
    (safeStorage ?? getFallbackStorage())?.removeItem(key);
  } catch {
    // Игнорируем ограничения квоты/приватного режима
  }
}

export function saveCloudArchive(archiveData: unknown): void {
  queueCloudPatch({ [CLOUD_KEY_ARCHIVE]: archiveData }, true);
}

export function saveCloudSoundMuted(muted: boolean): void {
  queueCloudPatch({ [CLOUD_KEY_SOUND_MUTED]: muted }, false);
}

export function signalLoadingReady(): void {
  if (!isYandexBuild || loadingReadySent) return;
  loadingReadySent = true;
  try {
    ysdk?.features?.LoadingAPI?.ready?.();
  } catch {
    // Безопасно игнорируем сбои SDK
  }
}

export function setGameplayActive(active: boolean): void {
  if (!isYandexBuild || gameplayActive === active) return;
  gameplayActive = active;
  try {
    if (active) {
      ysdk?.features?.GameplayAPI?.start?.();
    } else {
      ysdk?.features?.GameplayAPI?.stop?.();
    }
  } catch {
    // Безопасно игнорируем сбои SDK
  }
}

export function subscribeExternalPause(
  onPause: () => void,
  onResume: () => void,
): () => void {
  if (!isYandexBuild || !ysdk?.on) return () => {};

  ysdk.on('game_api_pause', onPause);
  ysdk.on('game_api_resume', onResume);

  return () => {
    ysdk?.off?.('game_api_pause', onPause);
    ysdk?.off?.('game_api_resume', onResume);
  };
}
