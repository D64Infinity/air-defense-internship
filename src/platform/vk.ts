import vkBridge, { type VKBridgeSubscribeHandler } from '@vkontakte/vk-bridge';
import { isYandexBuild } from './yandex';

let vkInitialized = false;

function hasVkLaunchParams(): boolean {
  if (typeof window === 'undefined') return false;
  const searchParams = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;
  const hashParams = new URLSearchParams(hashRaw);

  const has = (key: string) => searchParams.has(key) || hashParams.has(key);
  return has('vk_app_id') || has('vk_platform') || (has('api_id') && has('viewer_id'));
}

export function isVkEnvironment(): boolean {
  return !isYandexBuild && hasVkLaunchParams();
}

export function initVkPlatform(): void {
  if (!isVkEnvironment() || vkInitialized) return;
  vkInitialized = true;

  vkBridge.send('VKWebAppInit').catch((error) => {
    console.warn('[vk-bridge] VKWebAppInit failed:', error);
  });
}

export function subscribeVkPause(
  onPause: () => void,
  onResume: () => void,
): () => void {
  if (!isVkEnvironment()) return () => {};

  const listener: VKBridgeSubscribeHandler = (event) => {
    const type = event.detail.type;
    if (type === 'VKWebAppViewHide') {
      onPause();
    } else if (type === 'VKWebAppViewRestore') {
      onResume();
    }
  };

  vkBridge.subscribe(listener);
  return () => {
    vkBridge.unsubscribe(listener);
  };
}
