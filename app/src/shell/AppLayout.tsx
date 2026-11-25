// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { NavLink, Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { LANGUAGES, setLanguage } from '@/i18n';
import { cn } from '@/lib/utils';

/**
 * App shell: header, navigation and the current page. Module contributions
 * (nav tabs, panels) are rendered here from Phase 2.
 */
export function AppLayout() {
  const { t, i18n } = useTranslation();

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <span className="text-lg font-semibold">{t('app.name')}</span>
          <fieldset className="flex gap-1">
            <legend className="sr-only">{t('language.label')}</legend>
            {LANGUAGES.map((language) => (
              <Button
                key={language}
                size="sm"
                variant={i18n.resolvedLanguage === language ? 'default' : 'ghost'}
                aria-pressed={i18n.resolvedLanguage === language}
                lang={language}
                onClick={() => setLanguage(language)}
              >
                {t(`language.${language}`)}
              </Button>
            ))}
          </fieldset>
        </div>
        <nav aria-label={t('nav.main')} className="mx-auto flex max-w-5xl gap-1 px-4 pb-2">
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              cn(
                'rounded-md px-3 py-2 text-sm font-medium',
                isActive ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:bg-secondary/60',
              )
            }
          >
            {t('nav.herd')}
          </NavLink>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
