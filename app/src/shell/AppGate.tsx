// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Shows setup on first launch, then "who's recording?", then the app. */
import { useTranslation } from 'react-i18next';
import { Notice } from '@/components/form';
import { useFarm } from '@/data/farm-context';
import { SetupPage } from '@/features/setup/SetupPage';
import { AppLayout } from './AppLayout';
import { WhoIsRecording } from './WhoIsRecording';

export function AppGate() {
  const { t } = useTranslation();
  const { status, error, currentUser } = useFarm();
  if (status === 'loading') return <p className="p-8 text-center text-muted-foreground">{t('app.loading')}</p>;
  if (status === 'error') {
    return (
      <div className="p-8">
        <Notice tone="error">{t('app.error', { message: error })}</Notice>
      </div>
    );
  }
  if (status === 'needs_setup') return <SetupPage />;
  if (!currentUser) return <WhoIsRecording />;
  return <AppLayout />;
}
