import { defineConfig, type Plugin } from 'vite';

function yandexSdkPlugin(): Plugin {
  return {
    name: 'inject-yandex-games-sdk',
    transformIndexHtml() {
      return [
        {
          tag: 'script',
          attrs: { src: '/sdk.js' },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

export default defineConfig(({ mode }) => {
  const isYandex = mode === 'yandex';

  return {
    // Relative asset paths make the build work both at a custom domain
    // and at https://username.github.io/repository-name/ or Yandex Games archive.
    base: './',
    plugins: isYandex ? [yandexSdkPlugin()] : [],
    build: {
      outDir: isYandex ? 'dist-yandex' : 'dist',
    },
    server: {
      host: true,
    },
  };
});
