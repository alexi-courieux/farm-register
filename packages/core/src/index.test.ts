// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { MODULE_API_VERSION } from '@farm-register/module-sdk';
import { SUPPORTED_MODULE_API_VERSIONS } from './index.ts';

describe('core', () => {
  it('supports the module API version of the SDK it is built with', () => {
    expect(SUPPORTED_MODULE_API_VERSIONS).toContain(MODULE_API_VERSION);
  });
});
