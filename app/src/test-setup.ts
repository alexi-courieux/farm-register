// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach } from 'vitest';

// DOM helpers only for jsdom tests; data-layer tests run in the Node environment.
if (typeof document !== 'undefined') {
  await import('@testing-library/jest-dom/vitest');
  const { cleanup } = await import('@testing-library/react');
  const { default: i18n } = await import('./i18n');
  afterEach(async () => {
    cleanup();
    await i18n.changeLanguage('en');
  });
}
