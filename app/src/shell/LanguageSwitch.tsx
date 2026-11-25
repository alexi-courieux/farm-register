// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { LANGUAGES, setLanguage } from '@/i18n';

export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  return (
    <fieldset className="flex gap-1">
      <legend className="sr-only">{t('language.label')}</legend>
      {LANGUAGES.map((language) => (
        <Button
          key={language}
          type="button"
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
  );
}
