import './style.css';
import { createGame } from './game/config';
import { mergeCloudDutyArchive } from './game/archive';
import { hydrateMutedPreference } from './game/audio';
import { initPlatform, isYandexBuild } from './platform/yandex';

function bootstrap(): void {
  if (!isYandexBuild) {
    createGame('game');
    return;
  }

  void initPlatform({
    onCloudArchive: mergeCloudDutyArchive,
    onCloudSoundMuted: hydrateMutedPreference,
  }).finally(() => {
    createGame('game');
  });
}

bootstrap();
