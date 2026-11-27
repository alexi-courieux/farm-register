// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Removes the open farm's copy from this device (its database, photos and documents). Harmless
 * for a farm whose records are all on its server: signing in again brings it back. Anything only
 * this device holds is lost for good, so the warning says what and the person types the farm name.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Field, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { accountsOn } from '@/data/device';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { useFarms, useFarmsManager, useSyncEngine, useSyncStatus } from '@/data/sync-context';
import { useSyncErrorText } from '@/features/sync/SignInForm';
import { ExportBackupButton } from './Backup';

/** Case, accents and spaces don't matter: "gaec du pre" confirms "GAEC du Pré". */
const loose = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();

/** How long removing waits for a last sync before giving up (a weak signal in the barn). */
const LAST_SYNC_WAIT_MS = 10_000;

/** Long labels (a farm name, French) wrap instead of running off a narrow phone. */
const WRAP = 'h-auto min-h-12 whitespace-normal py-2 text-left';

function SyncNow() {
  const { t } = useTranslation();
  const sync = useSyncEngine();
  const status = useSyncStatus();
  const syncErrorText = useSyncErrorText();
  const [tried, setTried] = useState(false);
  const syncing = status.state === 'syncing';
  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        className="h-12"
        disabled={syncing}
        onClick={() => {
          setTried(true);
          void sync.sync();
        }}
      >
        {syncing ? t('sync.state.syncing') : t('sync.syncNow')}
      </Button>
      {tried && status.state === 'offline' ? <Notice tone="warning">{t('removeFarm.offline')}</Notice> : null}
      {tried && status.state === 'error' ? <Notice tone="error">{t('sync.state.error', { message: syncErrorText(status.error ?? '') })}</Notice> : null}
    </div>
  );
}

export function RemoveFarmSection() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const farms = useFarmsManager();
  const sync = useSyncEngine();
  const status = useSyncStatus();
  const navigate = useNavigate();
  const { farm, syncServer, currentUser } = useFarm();
  const { device } = useFarms();
  const can = useCan();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'failed' | 'stillSending'>();
  if (!farm) return null;

  const risk = store.unsentData();
  const atRisk = risk.events + risk.files + risk.rejected > 0;
  // Anyone may drop a copy the server fully holds; losing records takes the farm's manager.
  if (!can('farm.settings') && (!risk.online || atRisk)) {
    return (
      <div className="space-y-3">
        <p className="text-sm">{t('removeFarm.askManager')}</p>
        {risk.online ? <SyncNow /> : null}
      </div>
    );
  }
  const mustType = !risk.online || atRisk;
  const confirmed = !mustType || loose(typed) === loose(farm.name);
  const syncing = status.state === 'syncing';
  const accounts = syncServer ? accountsOn(device, syncServer) : [];
  const email = (accounts.find((a) => a.user_id === currentUser?.account_id) ?? accounts[0])?.email;

  const remove = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (risk.online && atRisk) {
        // One last try to send what's waiting. Offline it fails at once; on a weak signal, stop
        // waiting rather than delete under a sync still running.
        const done = await Promise.race([sync.sync().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), LAST_SYNC_WAIT_MS))]);
        if (!done) {
          setError('stillSending');
          setBusy(false);
          return;
        }
      }
      await farms.removeFarm(farm.id);
      void navigate('/');
    } catch (e) {
      console.error('Removing the farm failed', e instanceof Error ? e.name : 'unknown');
      setError('failed');
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">{risk.online ? t('removeFarm.help') : t('removeFarm.helpLocal')}</p>
        <Button variant="outline" className={`${WRAP} border-destructive/50 text-destructive`} onClick={() => setOpen(true)}>
          {t('removeFarm.start', { name: farm.name })}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!risk.online ? (
        <Notice tone="error">
          <strong className="block">{t('removeFarm.localTitle')}</strong>
          {t('removeFarm.localBody', { count: risk.events })}
        </Notice>
      ) : atRisk ? (
        <Notice tone="error">
          <strong className="block">{t('removeFarm.unsentTitle')}</strong>
          <ul className="mt-1 list-disc pl-5">
            {risk.events ? <li>{t('removeFarm.unsentEvents', { count: risk.events })}</li> : null}
            {risk.files ? <li>{t('removeFarm.unsentFiles', { count: risk.files })}</li> : null}
            {risk.rejected ? <li>{t('removeFarm.unsentRejected', { count: risk.rejected })}</li> : null}
          </ul>
          <span className="mt-1 block">{t('removeFarm.unsentAdvice')}</span>
        </Notice>
      ) : (
        <Notice tone="info">{email ? t('removeFarm.safeAccount', { email }) : t('removeFarm.safe')}</Notice>
      )}

      {risk.online && atRisk ? <SyncNow /> : null}
      {mustType && can('exports.run') ? (
        <div className="space-y-2">
          <p className="text-sm">{t('removeFarm.backupFirst')}</p>
          <ExportBackupButton />
        </div>
      ) : null}

      {mustType ? (
        <Field label={t('removeFarm.typeName', { name: farm.name })} htmlFor="remove-farm-name">
          <Input id="remove-farm-name" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} className="h-12 text-base" />
        </Field>
      ) : null}
      {error ? <Notice tone="error">{t(`removeFarm.${error}`)}</Notice> : null}
      {/* Cancel first and well apart: a gloved thumb aiming for it must not land on delete. */}
      <div className="flex flex-col gap-6 pt-2">
        <Button
          variant="outline"
          className="h-12 w-full"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            setTyped('');
            setError(undefined);
          }}
        >
          {t('common.cancel')}
        </Button>
        <Button variant="destructive" className={`${WRAP} w-full justify-center text-center`} disabled={!confirmed || busy || syncing} onClick={() => void remove()}>
          {busy ? t('removeFarm.removing') : !risk.online ? t('removeFarm.confirmLoss') : atRisk ? t('removeFarm.confirmUnsent') : t('removeFarm.confirmSafe')}
        </Button>
      </div>
    </div>
  );
}
