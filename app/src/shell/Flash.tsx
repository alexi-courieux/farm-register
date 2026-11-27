// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** A message carried across a navigation (after saving), so the farmer always sees that it worked. */
import type { ValidationIssue } from '@farm-register/core';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { Notice } from '@/components/form';
import { useFarm } from '@/data/farm-context';
import { moduleNamespace } from '@/i18n/modules';
import { useLabels } from '@/lib/labels';

export interface FlashState {
  flash?: { message?: string; warnings?: ValidationIssue[] };
}

/** A warning from a module (a requirement or a state check): its code is the module's message key. */
export function useWarningText(): (w: ValidationIssue) => string {
  const { t } = useTranslation();
  const { modules } = useFarm();
  const labels = useLabels();
  return (w) => {
    const m = w.params?.['moduleId'] ?? modules.find((x) => Object.values(x.i18n ?? {}).some((strings) => w.code in strings))?.id;
    const params = w.params?.['date'] ? { ...w.params, date: labels.date(w.params['date']) } : w.params;
    // A core warning: its text is in the app's strings.
    if (!m) return t(`warnings.${w.code}`, { defaultValue: w.message, ...params });
    return params ? t(w.code, { ns: moduleNamespace(m), defaultValue: w.message, ...params }) : labels.module(m, w.code);
  };
}

export function Flash() {
  const { t } = useTranslation();
  const location = useLocation();
  const warningText = useWarningText();
  const flash = (location.state as FlashState | null)?.flash;
  if (!flash) return null;
  return (
    <div className="mb-4 space-y-2">
      {flash.message ? <Notice tone="success">{flash.message}</Notice> : null}
      {flash.warnings?.length ? <Notice tone="warning">{t('record.warnings', { list: flash.warnings.map(warningText).join(' ') })}</Notice> : null}
    </div>
  );
}
