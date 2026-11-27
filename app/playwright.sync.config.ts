// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Sync end-to-end tests (ADR 0010): several browsers against the real server. Run with
 * `pnpm test:sync`, which starts the end-to-end server and sets FARM_E2E_SERVER.
 */
import { defineConfig, devices } from '@playwright/test';

const PORT = 4174;

export default defineConfig({
  testDir: './e2e-sync',
  forbidOnly: !!process.env['CI'],
  reporter: process.env['CI'] ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    actionTimeout: 15_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `pnpm build && pnpm preview --port ${PORT} --strictPort`,
    // No default server: these tests drive their own local server (FARM_E2E_SERVER).
    env: { VITE_SERVER_URL: '' },
    port: PORT,
    reuseExistingServer: !process.env['CI'],
  },
});
