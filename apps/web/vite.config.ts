import { execFileSync } from 'node:child_process';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/** How far the working copy is past the last release, e.g. `+5.g1a1e4e9`; empty on the release itself. */
function buildMark(): string {
  const git = (...args: string[]) =>
    execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const [, ahead, commit] =
      /-(\d+)-(g[0-9a-f]+)$/.exec(git('describe', '--tags', '--long', '--match', 'v*')) ?? [];
    return Number(ahead) ? `+${ahead}.${commit}` : '';
  } catch {
    return ''; // no git, or a clone without tags
  }
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // Same-origin in the browser; the dev server proxies /api to the Rust API.
  const apiTarget = env.VITE_API_PROXY_TARGET || 'http://localhost:8080';
  const proxy = {
    '/api': { target: apiTarget, changeOrigin: true },
    '/health': { target: apiTarget, changeOrigin: true },
    '/ogc': { target: apiTarget, changeOrigin: true },
  };

  return {
    // Only the dev server: a released build is identified by its version alone.
    define: { __BUILD_MARK__: JSON.stringify(command === 'serve' ? buildMark() : '') },
    plugins: [
      react(),
      VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
        manifest: {
          name: 'GeoHub',
          short_name: 'GeoHub',
          description: 'Platform GIS: peta, dataset, berbagi aman, dan pengumpulan data lapangan offline.',
          lang: 'id',
          start_url: '/field',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          background_color: '#0f172a',
          theme_color: '#0f172a',
          icons: [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          shortcuts: [
            { name: 'Field', url: '/field', description: 'Pengumpulan data lapangan' },
            { name: 'Map Studio', url: '/apps/map-studio' },
            { name: 'Catalogue', url: '/catalogue' },
          ],
        },
        workbox: {
          // App shell is precached; API data is never cached by the SW
          // (the field app keeps its own IndexedDB copy, scoped per user).
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/health/, /^\/ogc/],
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              // Organization logo, hero image and tab icon: URLs carry ?v=, so a cached copy is never stale.
              urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/api\/branding\/[^/]+\/(logo|hero|favicon)$/.test(url.pathname),
              handler: 'CacheFirst',
              options: {
                cacheName: 'branding',
                expiration: { maxEntries: 8 },
                cacheableResponse: { statuses: [200] },
              },
            },
            {
              // Basemap styles, glyphs, sprites and tiles (OpenFreeMap / OSM / Esri):
              // keep what the user has viewed so maps still render offline.
              // `no-store`: an area being downloaded for offline use, which Field keeps itself.
              urlPattern: ({ url, request }) =>
                request.cache !== 'no-store' &&
                /(^|\.)openfreemap\.org$|(^|\.)tile\.openstreetmap\.org$|(^|\.)arcgisonline\.com$|(^|\.)cartocdn\.com$|(^|\.)opentopomap\.org$|^demotiles\.maplibre\.org$/.test(url.hostname),
              handler: 'CacheFirst',
              options: {
                cacheName: 'basemap',
                expiration: { maxEntries: 4000, maxAgeSeconds: 30 * 24 * 3600 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
      }),
    ],
    build: {
      target: 'es2020',
      sourcemap: false,
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            maplibre: ['maplibre-gl'],
            editor: ['maplibre-gl-geo-editor', '@geoman-io/maplibre-geoman-free'],
            echarts: ['echarts/core', 'echarts/charts', 'echarts/components', 'echarts/renderers'],
            grid: ['react-grid-layout'],
          },
        },
      },
    },
    server: { port: 5173, host: '0.0.0.0', proxy },
    preview: { port: 5173, host: '0.0.0.0', proxy },
  };
});
