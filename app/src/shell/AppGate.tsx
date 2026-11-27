// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Shows setup on first launch (or "Add a farm"), then "who's recording?", then the app. An
 * invitation link (/join?token=…) opens the join screen in a new farm database (main.tsx).
 */
import { useTranslation } from 'react-i18next';
import { Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { useFarm } from '@/data/farm-context';
import { useFarms, useFarmsManager } from '@/data/sync-context';
import { SetupPage } from '@/features/setup/SetupPage';
import { AppLayout } from './AppLayout';
import { WhoIsRecording } from './WhoIsRecording';

/** "Your access to X was removed": its data was deleted from this device (ADR 0010). */
function FarmRemovedNotice() {
  const { t } = useTranslation();
  const { notice } = useFarms();
  const farms = useFarmsManager();
  if (!notice) return null;
  return (
    <div className="mx-auto max-w-5xl px-4 pt-4">
      <Notice tone="warning">
        {t(notice.kind === 'farm_offline' ? 'farms.offline' : notice.kind === 'farm_deleted_online' ? 'farms.deletedOnline' : 'farms.removed', { name: notice.name })}{' '}
        <Button variant="link" className="h-auto p-0" onClick={() => farms.dismissNotice()}>
          {t('farms.understood')}
        </Button>
      </Notice>
    </div>
  );
}

export function AppGate() {
  const { t } = useTranslation();
  const { status, error, currentUser } = useFarm();
  const { invitation } = useFarms();

  if (status === 'loading') return <p className="p-8 text-center text-muted-foreground">{t('app.loading')}</p>;
  if (status === 'error') {
    return (
      <div className="p-8">
        <Notice tone="error">{t('app.error', { message: error })}</Notice>
      </div>
    );
  }
  if (status === 'needs_setup') {
    return (
      <>
        <FarmRemovedNotice />
        <SetupPage {...(invitation ? { invitation } : {})} />
      </>
    );
  }
  if (!currentUser) return <WhoIsRecording />;
  return (
    <>
      <FarmRemovedNotice />
      <AppLayout />
    </>
  );
}
