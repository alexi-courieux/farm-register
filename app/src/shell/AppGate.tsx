// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Shows setup on first launch (or "Add a farm"), then "who's recording?", then the app (after
 * the offer to save a new farm online). An
 * invitation link (/join?token=…) opens the join screen in a new farm database (main.tsx).
 */
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { useCan, useFarm } from '@/data/farm-context';
import { useFarms, useFarmsManager } from '@/data/sync-context';
import { showOnlineStep } from '@/features/setup/online-offer';
import { SaveOnlineStep } from '@/features/setup/SaveOnlineStep';
import { SetupPage } from '@/features/setup/SetupPage';
import { AppLayout } from './AppLayout';
import { WhoIsRecording } from './WhoIsRecording';

const NOTICE_TEXT = {
  farm_removed: 'farms.removed',
  farm_deleted_online: 'farms.deletedOnline',
  farm_offline: 'farms.offline',
  device_signed_out: 'farms.signedOut',
} as const;

/** "Your access to X was removed": its data was deleted from this device (ADR 0010). */
function FarmRemovedNotice() {
  const { t } = useTranslation();
  const { notice } = useFarms();
  const farms = useFarmsManager();
  if (!notice) return null;
  return (
    <div className="mx-auto max-w-5xl px-4 pt-4">
      <Notice tone="warning">
        {t(NOTICE_TEXT[notice.kind], { name: notice.name })}{' '}
        <Button variant="link" className="h-auto p-0" onClick={() => farms.dismissNotice()}>
          {t('farms.understood')}
        </Button>
      </Notice>
    </div>
  );
}

/** The app, or first the offer to save a farm just set up online (ADR 0013). */
function FarmApp() {
  const { farm, syncServer } = useFarm();
  const { device } = useFarms();
  const can = useCan();
  const offer = device.farms.find((f) => f.id === farm?.id)?.online_offer;
  if (offer && showOnlineStep({ offer, syncServer, owner: can('farm.settings') && can('members.manage') })) return <SaveOnlineStep offer={offer} />;
  return (
    <>
      <FarmRemovedNotice />
      <AppLayout />
    </>
  );
}

export function AppGate() {
  const { t } = useTranslation();
  const { status, error, currentUser } = useFarm();
  const { invitation } = useFarms();
  const navigate = useNavigate();
  // A farm just set up, joined or restored opens on its home page, not on the page "Add a farm"
  // was chosen from (Settings).
  const wasSetup = useRef(false);
  useEffect(() => {
    if (status === 'needs_setup') wasSetup.current = true;
    else if (status === 'ready' && wasSetup.current) {
      wasSetup.current = false;
      void navigate('/', { replace: true });
    }
  }, [status, navigate]);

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
  return <FarmApp />;
}
