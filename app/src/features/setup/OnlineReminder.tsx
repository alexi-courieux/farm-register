// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * On the home page, once, for a farm kept on this phone at setup: "Your register is only on this
 * phone" (ADR 0013). Shown when the register is worth losing; "Don't remind me" ends it for this farm.
 */
import { CloudUpload } from 'lucide-react';
import type { AnimalState } from '@farm-register/core';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import type { OnlineOffer } from '@/data/device';
import { useCan, useFarm } from '@/data/farm-context';
import { useFarms, useFarmsManager } from '@/data/sync-context';
import { today } from '@/data/time';
import { useCanGoOnline } from '@/features/sync/SignInForm';
import { showOnlineReminder } from './online-offer';

export function OnlineReminder() {
  const { device } = useFarms();
  const { farm, syncServer, projection } = useFarm();
  const can = useCan();
  const offer = device.farms.find((f) => f.id === farm?.id)?.online_offer;
  const animals = [...(projection?.subjects.values() ?? [])].filter((s): s is AnimalState => s.kind === 'animal' && s.status === 'present').length;
  // Everything this device knows first: the server is asked only once the reminder is due.
  const due = !!farm && !!offer && showOnlineReminder({ offer, syncServer, owner: can('farm.settings') && can('members.manage'), canGoOnline: true, animals, today: today() });
  return due && farm && offer ? <ReminderCard farmId={farm.id} offer={offer} /> : null;
}

function ReminderCard({ farmId, offer }: { farmId: string; offer: OnlineOffer }) {
  const { t } = useTranslation();
  const farms = useFarmsManager();
  const online = useCanGoOnline();
  if (online.can !== true) return null;

  return (
    <section className="space-y-3 rounded-xl border border-primary/40 bg-primary/5 p-4" aria-labelledby="online-reminder-title">
      <div className="flex items-start gap-3">
        <CloudUpload aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-primary" />
        <div className="space-y-1">
          <h2 id="online-reminder-title" className="text-lg font-semibold">
            {t('setup.online.reminder.title')}
          </h2>
          <p className="text-sm">{t('setup.online.reminder.text')}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="lg" onClick={() => void farms.setOnlineOffer(farmId, { ...offer, state: 'pending', reminded: true })}>
          {t('setup.online.save')}
        </Button>
        <Button size="lg" variant="outline" onClick={() => void farms.setOnlineOffer(farmId, { ...offer, state: 'dismissed' })}>
          {t('setup.online.reminder.stop')}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t('setup.online.later')}</p>
    </section>
  );
}
