import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import path from 'node:path';
import { minify } from 'html-minifier-terser';

const HTML_MINIFY_OPTIONS = {
  collapseWhitespace: true,
  conservativeCollapse: true,
  removeComments: true,
  minifyCSS: true,
  minifyJS: { format: { comments: false } },
  removeRedundantAttributes: true,
  useShortDoctype: true,
  keepClosingSlash: true,
};

// Minifies the emitted HTML (inline CSS + JS included) in place. Runs BEFORE
// the PWA plugin's closeBundle so the service-worker precache revisions are
// hashed from the final minified files.
function minifyHtmlPlugin() {
  return {
    name: 'echo-minify-html',
    apply: 'build',
    async closeBundle() {
      const outDir = path.resolve(process.cwd(), 'dist');
      for (const file of ['index.html', 'why.html']) {
        const p = path.join(outDir, file);
        if (!fs.existsSync(p)) continue;
        const src = fs.readFileSync(p, 'utf8');
        const out = await minify(src, HTML_MINIFY_OPTIONS);
        fs.writeFileSync(p, out);
      }
    },
  };
}

export default defineConfig({
  base: '/echo-manifold/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5174,
  },
  preview: {
    port: 4173,
  },
  plugins: [
    minifyHtmlPlugin(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false, // we handle SW registration ourselves so we can show the update toast
      includeAssets: ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'fonts/geist-latin-wght-normal.woff2', 'fonts/geist-mono-latin-wght-normal.woff2'],
      manifest: {
        id: '/echo-manifold/',
        name: 'ECHO · Harmonic Manifold',
        short_name: 'ECHO',
        description: 'A generative audio engine — 30 formulas, 7 modes + Perlin Drift, 5 intent sessions and one-tap MP3/WAV export. WebAudio only, offline-capable.',
        start_url: '/echo-manifold/',
        scope: '/echo-manifold/',
        display: 'standalone',
        orientation: 'portrait-primary',
        background_color: '#05050a',
        theme_color: '#05050a',
        categories: ['music', 'entertainment', 'productivity'],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        globIgnores: ['marketing/**'],
        cleanupOutdatedCaches: true,
        navigateFallback: '/echo-manifold/index.html',
        navigateFallbackDenylist: [/^\/api/],
        runtimeCaching: [
          {
            // External CDN font fallbacks — none in this app, but defensive
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
            handler: 'CacheFirst',
            options: { cacheName: 'google-fonts-cache', expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 } }
          },
          {
            urlPattern: /\.(?:png|jpg|jpeg|svg|gif|webp|ico)$/i,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'images-cache', expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 30 } }
          }
        ]
      },
      devOptions: {
        enabled: false // SW only in production builds
      }
    })
  ],
});
