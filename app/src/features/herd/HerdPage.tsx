// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useTranslation } from 'react-i18next';

/** Herd overview. Counts by species, sex, group and status arrive in Phase 2. */
export function HerdPage() {
  const { t } = useTranslation();

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">{t('herd.title')}</h1>
      <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">{t('herd.empty')}</p>
    </section>
  );
}
