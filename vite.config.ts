import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'
import packageInfo from './package.json' with { type: 'json' }
import { launchColor, officialName, shortName } from './src/app/identity.ts'

export default defineConfig({
  // Resolve assets and the service worker under the Pages project directory.
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(packageInfo.version),
  },
  plugins: [
    react(),
    VitePWA({
      injectRegister: 'script',
      manifest: {
        name: officialName,
        short_name: shortName,
        lang: 'ja',
        display: 'standalone',
        start_url: './',
        scope: './',
        theme_color: launchColor,
        background_color: launchColor,
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        cacheId: 'recisuru',
        globPatterns: ['**/*.{html,js,css,png,webmanifest}'],
      },
    }),
  ],
  test: {
    include: ['tests/unit/**/*.test.ts?(x)'],
  },
})
