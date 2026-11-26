// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Settings: the farm's connection to a server (ADR 0010). A farm stays on this device until its
 * owner puts it on a server; then it syncs on its own, and the people on this device sign in.
 */
import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Field, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { accountsOn, type Account } from '@/data/device';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import type { LocalUser } from '@/data/farm-store';
import { useFarms, useFarmsManager, useSyncEngine, useSyncStatus } from '@/data/sync-context';
import type { PendingSignIn } from '@/data/sync';
import { SignInForm, useApiErrorText } from './SignInForm';

export function useLastSync(): string {
  const { t, i18n } = useTranslation();
  const status = useSyncStatus();
  if (!status.last_sync_at) return '';
  const time = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(status.last_sync_at));
  return t('sync.lastSync', { time });
}

/** The account of the person recording now, if they signed in on this device. */
export function useCurrentAccount(): Account | undefined {
  const { currentUser, syncServer } = useFarm();
  const { device } = useFarms();
  if (!syncServer || !currentUser?.account_id) return undefined;
  return accountsOn(device, syncServer).find((a) => a.user_id === currentUser.account_id);
}

export function SyncSection() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const sync = useSyncEngine();
  const status = useSyncStatus();
  const lastSync = useLastSync();
  const errorText = useApiErrorText();
  const { syncServer, currentUser, pending, rejected, authorNames } = useFarm();
  const { device } = useFarms();
  const can = useCan();
  const [connecting, setConnecting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const owner = can('farm.settings') && can('members.manage');

  if (!syncServer) {
    if (!owner) return <p className="text-sm text-muted-foreground">{t('sync.askOwner')}</p>;
    return (
      <div className="space-y-3">
        <p className="text-sm">{t('sync.localIntro')}</p>
        <p className="text-sm text-muted-foreground">{t('sync.localWhy')}</p>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {connecting && currentUser ? (
          <SignInForm
            askName
            defaultName={currentUser.name}
            submitLabel={t('sync.putOnServer')}
            onSignedIn={async (account) => {
              try {
                await sync.connectFarm(store, account, currentUser.id);
                setConnecting(false);
              } catch (err) {
                setError(errorText(err));
              }
            }}
          />
        ) : (
          <Button className="h-11" onClick={() => setConnecting(true)}>
            {t('sync.putOnServer')}
          </Button>
        )}
      </div>
    );
  }

  const accounts = accountsOn(device, syncServer);
  const stateText = status.state === 'syncing' ? t('sync.state.syncing') : status.state === 'offline' ? t('sync.state.offline') : status.state === 'error' ? t('sync.state.error', { message: errorText(Object.assign(new Error(status.error ?? ''), {})) }) : pending ? t('sync.state.pending', { count: pending }) : t('sync.state.synced');

  return (
    <div className="space-y-3">
      <p className="text-sm">{t('sync.serverIs', { server: syncServer })}</p>
      <Notice tone={status.state === 'error' ? 'error' : status.state === 'offline' || pending ? 'warning' : 'success'}>
        {stateText}
        {lastSync ? <span className="block text-xs opacity-80">{lastSync}</span> : null}
      </Notice>
      {status.error ? <p className="text-sm text-destructive">{t(`sync.errors.${status.error}`, { defaultValue: status.error })}</p> : null}
      {status.waiting.length ? <Notice tone="warning">{t('sync.waitingFor', { names: status.waiting.map((id) => authorNames[id] ?? '?').join(', ') })}</Notice> : null}
      {rejected.length ? (
        <Notice tone="warning">
          <Link to="/review" className="font-medium underline">
            {t('sync.toReview', { count: rejected.length })}
          </Link>
        </Notice>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="h-11" disabled={status.state === 'syncing'} onClick={() => void sync.sync()}>
          {t('sync.syncNow')}
        </Button>
        {can('members.manage') ? (
          <Button asChild variant="outline" className="h-11">
            <Link to="/members">{t('members.title')}</Link>
          </Button>
        ) : null}
      </div>

      <h3 className="pt-2 font-medium">{t('sync.accountsHere')}</h3>
      <ul className="divide-y">
        {accounts.map((a) => (
          <li key={a.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              <span className="block font-medium">{a.display_name || a.email}</span>
              <span className="block text-sm text-muted-foreground">{a.email}</span>
            </span>
            <Button variant="ghost" size="sm" onClick={() => void sync.signOut(a)}>
              {t('sync.signOut')}
            </Button>
          </li>
        ))}
      </ul>
      {adding ? (
        <SignInForm
          lockServer={syncServer}
          onSignedIn={async (account) => {
            try {
              await sync.addPerson(store, account);
              setAdding(false);
            } catch (err) {
              setError(errorText(err));
            }
          }}
        />
      ) : (
        <Button variant="outline" className="h-11" onClick={() => setAdding(true)}>
          {t('sync.addPerson')}
        </Button>
      )}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </div>
  );
}

/** Shared phone: gives a profile of this device an account, so Marie records under her own name everywhere. */
export function ProfileAccountButton({ profile }: { profile: LocalUser }) {
  const { t, i18n } = useTranslation();
  const store = useFarmStore();
  const sync = useSyncEngine();
  const manager = useCurrentAccount();
  const errorText = useApiErrorText();
  const can = useCan();
  const { syncServer } = useFarm();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<PendingSignIn>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!syncServer || profile.account_id || profile.disabled_at || !manager || !can('members.manage')) return null;
  if (!open) {
    return (
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        {t('sync.giveAccount')}
      </Button>
    );
  }
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="w-full space-y-3 rounded-md border p-3">
      <p className="text-sm">{t('sync.giveAccountHelp', { name: profile.name })}</p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {pending ? (
        <>
          <Notice>{t('sync.codeSent', { email: pending.email })}</Notice>
          <Field label={t('sync.codeFor', { name: profile.name })} htmlFor={`code-${profile.id}`}>
            <Input id={`code-${profile.id}`} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="h-12 text-lg tracking-widest" />
          </Field>
          <Button className="h-11" disabled={busy || code.replace(/\D/g, '').length < 8} onClick={() => void run(async () => {
            await sync.finishProfileLink(store, manager, profile.id, pending, code);
            setOpen(false);
          })}>
            {t('sync.linkProfile')}
          </Button>
        </>
      ) : (
        <>
          <Field label={t('sync.emailOf', { name: profile.name })} htmlFor={`email-${profile.id}`}>
            <Input id={`email-${profile.id}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-11 text-base" />
          </Field>
          <div className="flex gap-2">
            <Button className="h-11" disabled={busy || !email.includes('@')} onClick={() => void run(async () => setPending(await sync.startProfileLink(store, manager, profile.id, email, i18n.resolvedLanguage === 'fr' ? 'fr' : 'en')))}>
              {t('sync.sendCode')}
            </Button>
            <Button variant="outline" className="h-11" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** The farms on this device: switch, or add one (set up or join). */
export function FarmsSection() {
  const { t } = useTranslation();
  const farms = useFarmsManager();
  const { device } = useFarms();
  const { farm } = useFarm();
  return (
    <div className="space-y-3">
      <ul className="divide-y">
        {device.farms.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="font-medium">{f.name}</span>
            {f.id === farm?.id ? (
              <span className="text-sm text-muted-foreground">{t('farms.open')}</span>
            ) : (
              <Button variant="outline" size="sm" className="h-10" onClick={() => void farms.switchTo(f.id)}>
                {t('farms.switch')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Button variant="outline" className="h-11" onClick={() => void farms.startNew()}>
        {t('farms.add')}
      </Button>
    </div>
  );
}
