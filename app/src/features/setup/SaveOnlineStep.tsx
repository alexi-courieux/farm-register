// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Right after a farm is set up on this device: "Save your register online" (ADR 0013). The farm
 * already works on the phone; going online is the main button, keeping it on this phone only is
 * one plain tap away. Signing in here puts the farm on the server, as in Settings (ADR 0010).
 */
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import type { OnlineOffer } from '@/data/device';
import { useFarm, useFarmStore } from '@/data/farm-context';
import { useFarmsManager, useSyncEngine } from '@/data/sync-context';
import { SignInForm } from '@/features/sync/SignInForm';
import { LanguageSwitch } from '@/shell/LanguageSwitch';
import { skipped } from './online-offer';

export function SaveOnlineStep({ offer }: { offer: OnlineOffer }) {
  const { t } = useTranslation();
  const store = useFarmStore();
  const sync = useSyncEngine();
  const farms = useFarmsManager();
  const { farm, currentUser } = useFarm();
  if (!farm || !currentUser) return null;

  return (
    <main className="mx-auto max-w-xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap-reverse items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('setup.online.title')}</h1>
        <LanguageSwitch />
      </div>
      <p>{t('setup.online.intro', { name: farm.name })}</p>
      <ul className="space-y-2">
        {(['safe', 'shared', 'offline'] as const).map((k) => (
          <li key={k} className="flex items-start gap-2">
            <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
            <span>{t(`setup.online.benefits.${k}`)}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">{t('setup.online.free')}</p>
      <SignInForm
        askName
        defaultName={currentUser.name}
        sendLabel={t('setup.online.sendCode')}
        submitLabel={t('setup.online.save')}
        secondaryAction={
          <Button type="button" variant="outline" size="lg" onClick={() => void farms.setOnlineOffer(farm.id, skipped(offer))}>
            {t('setup.online.skip')}
          </Button>
        }
        onSignedIn={async (account) => {
          await sync.connectFarm(store, account, currentUser.id);
          await farms.setOnlineOffer(farm.id, { ...offer, state: 'done' });
        }}
      />
      <p className="text-sm text-muted-foreground">{t('setup.online.later')}</p>
    </main>
  );
}
