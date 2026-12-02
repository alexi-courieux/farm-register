// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Links to the server's public privacy policy and account deletion pages (the same pages the app
 * stores ask for). They live on the server because they say who runs it; with no server known
 * on this device, there is nothing to link to.
 */
import { useTranslation } from 'react-i18next';
import { useDefaultServer } from '@/features/sync/SignInForm';

export function LegalLinks() {
  const { t, i18n } = useTranslation();
  const server = useDefaultServer();
  if (!server) return null;
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const link = 'inline-flex min-h-12 items-center font-medium text-primary underline underline-offset-4';
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{t('legal.deleteHelp')}</p>
      <div className="flex flex-wrap gap-x-6">
        <a className={link} href={`${server}/privacy?lang=${lang}`} target="_blank" rel="noopener noreferrer">
          {t('legal.privacy')}
        </a>
        <a className={link} href={`${server}/delete-account?lang=${lang}`} target="_blank" rel="noopener noreferrer">
          {t('legal.deleteAccount')}
        </a>
      </div>
    </div>
  );
}
