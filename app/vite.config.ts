// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

/**
 * HTTPS with the local certificates from scripts/phone-certs.mjs, if they exist: phones on the
 * same Wi-Fi only get offline mode and PINs on a secure origin. `pnpm phone` serves the built
 * app (with its service worker) at https://<this-pc-ip>:4443.
 */
const certDir = fileURLToPath(new URL('./.certs/', import.meta.url));
const https = existsSync(`${certDir}server.key`) ? { key: readFileSync(`${certDir}server.key`), cert: readFileSync(`${certDir}server.crt`) } : undefined;

export default defineConfig(({ mode, isPreview }) => ({
  // Listen on the local network too, to try the app on a phone (same Wi-Fi). The preview
  // reuses these settings: it stays plain HTTP (the e2e tests) unless in mode "phone".
  server: { host: true, https: isPreview && mode !== 'phone' ? undefined : https },
  plugins: [
    react(),
    tailwindcss(),
    // Offline after the first visit: the app shell and the SQLite WebAssembly file are precached.
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Farm Register',
        short_name: 'Farm Register',
        description: 'Offline-first animal register for small farms.',
        theme_color: '#3f6212',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,wasm}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: '/index.html',
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test-setup.ts'],
  },
}));
