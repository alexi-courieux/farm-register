// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Settings: the farm's connection to a server (ADR 0010). A farm stays on this device until its
 * owner puts it on a server; then it syncs on its own, and the people on this device sign in.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '@/components/ConfirmDialog';
import { CheckboxRow, Field, Notice, PageHeader } from '@/components/form';
import { BackgroundSync, backgroundSyncAvailable } from '@/data/background-sync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Device } from '@/data/api';
import { accountsOn, type Account } from '@/data/device';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import type { LocalUser } from '@/data/farm-store';
import { useFarms, useFarmsManager, useSyncEngine, useSyncStatus } from '@/data/sync-context';
import type { PendingSignIn } from '@/data/sync';
import { SignInForm, useApiErrorText, useSyncErrorText } from './SignInForm';

/**
 * Sync while the app is closed (Android, ADR 0011). A setting of this phone, for all its farms;
 * on by default, as people expect entries to reach the others without opening the app.
 */
function BackgroundSyncSwitch() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState<boolean>();
  useEffect(() => {
    void BackgroundSync.isEnabled()
      .then((r) => setEnabled(r.enabled))
      .catch(() => setEnabled(undefined));
  }, []);
  if (enabled === undefined) return null;
  return (
    <CheckboxRow
      label={t('sync.background')}
      description={t('sync.backgroundHelp')}
      checked={enabled}
      onChange={(on) => {
        setEnabled(on);
        void BackgroundSync.setEnabled({ enabled: on }).catch(() => setEnabled(!on));
      }}
    />
  );
}

export function useLastSync(): string {
  const { t, i18n } = useTranslation();
  const status = useSyncStatus();
  if (!status.last_sync_at) return '';
  const time = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(status.last_sync_at));
  return t('sync.lastSync', { time });
}

/** "Marie, Paul and Sam", in the app's language. */
export function useNameList(): (names: readonly string[]) => string {
  const { i18n } = useTranslation();
  return (names) => new Intl.ListFormat(i18n.resolvedLanguage, { type: 'conjunction' }).format(names);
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
  const syncErrorText = useSyncErrorText();
  const nameList = useNameList();
  const { syncServer, currentUser, pending, rejected, authorNames } = useFarm();
  const { device } = useFarms();
  const can = useCan();
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const owner = can('farm.settings') && can('members.manage');

  if (!syncServer) {
    if (!owner) return <p className="text-sm text-muted-foreground">{t('sync.askOwner')}</p>;
    return (
      <div className="space-y-3">
        <p className="text-sm">{t('sync.localIntro')}</p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>{t('sync.localWhy')}</li>
          <li>{t('sync.localNothingSent')}</li>
          <li>{t('sync.localAllSent')}</li>
          <li>{t('sync.localStillOffline')}</li>
        </ul>
        {connecting && currentUser ? (
          <SignInForm
            askName
            defaultName={currentUser.name}
            submitLabel={t('sync.putOnServer')}
            onCancel={() => setConnecting(false)}
            onSignedIn={async (account) => {
              await sync.connectFarm(store, account, currentUser.id);
              setConnecting(false);
              setConnected(true);
            }}
          />
        ) : (
          <Button onClick={() => setConnecting(true)}>
            {t('sync.putOnServer')}
          </Button>
        )}
      </div>
    );
  }

  const accounts = accountsOn(device, syncServer);
  const waitingNames = status.waiting.map((id) => authorNames[id] ?? t('common.unknownUser'));
  const needsSignIn = status.state === 'error' && (status.error === 'unauthenticated' || status.error === 'device_signed_out' || status.error === 'no_account');
  const stateText =
    status.state === 'syncing'
      ? t('sync.state.syncing')
      : status.state === 'offline'
        ? t('sync.state.offline')
        : status.state === 'error'
          ? t('sync.state.error', { message: syncErrorText(status.error ?? '') })
          : pending
            ? t('sync.state.pending', { count: pending })
            : t('sync.state.synced');

  const removeAccount = async (a: Account) => {
    const own = accounts.length === 1 && pending > 0;
    const text = own ? t('sync.removeAccountConfirmPending', { name: a.display_name || a.email, count: pending }) : t('sync.removeAccountConfirm', { name: a.display_name || a.email });
    if (await confirm({ title: t('sync.removeAccount'), text, action: t('sync.removeAccount'), destructive: true })) void sync.signOut(a);
  };

  return (
    <div className="space-y-3">
      {connected ? <Notice tone="success">{t('sync.connected')}</Notice> : null}
      <p className="text-sm text-muted-foreground">{t('sync.serverIs', { server: syncServer.replace(/^https?:\/\//, '') })}</p>
      <Notice tone={status.state === 'error' ? 'error' : status.state === 'offline' || pending ? 'info' : 'success'}>
        {stateText}
        {lastSync ? <span className="block text-sm">{lastSync}</span> : null}
      </Notice>
      {waitingNames.length ? (
        <Notice tone="warning">
          {t('sync.waitingFor', { names: nameList(waitingNames), count: waitingNames.length })}
        </Notice>
      ) : null}
      {(needsSignIn || waitingNames.length) && !adding ? (
        <Button onClick={() => setAdding(true)}>
          {t('sync.signInAgain')}
        </Button>
      ) : null}
      {rejected.length ? (
        <Notice tone="warning">
          <Link to="/review" className="font-medium underline">
            {t('sync.toReview', { count: rejected.length })}
          </Link>
        </Notice>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={status.state === 'syncing'} onClick={() => void sync.sync()}>
          {t('sync.syncNow')}
        </Button>
        {can('members.manage') ? (
          <Button asChild variant="outline">
            <Link to="/members">{t('members.title')}</Link>
          </Button>
        ) : null}
      </div>

      {backgroundSyncAvailable() ? <BackgroundSyncSwitch /> : null}

      <h3 className="pt-2 font-medium">{t('sync.accountsHere')}</h3>
      <ul className="divide-y">
        {accounts.map((a) => (
          <li key={a.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              <span className="block font-medium">{a.display_name || a.email}</span>
              <span className="block text-sm text-muted-foreground">{a.email}</span>
            </span>
            <Button variant="destructive-outline" onClick={() => void removeAccount(a)}>
              {t('sync.removeAccount')}
            </Button>
            <MyDevices account={a} />
          </li>
        ))}
      </ul>
      {adding ? (
        <SignInForm
          lockServer={syncServer}
          onCancel={() => setAdding(false)}
          onSignedIn={async (account) => {
            await sync.addPerson(store, account);
            setAdding(false);
          }}
        />
      ) : (
        <div className="space-y-1">
          <Button variant="outline" onClick={() => setAdding(true)}>
            {t('sync.addPerson')}
          </Button>
          <p className="text-sm text-muted-foreground">{t('sync.addPersonHelp')}</p>
        </div>
      )}
      <RemoveOnline />
      {confirmDialog}
    </div>
  );
}

/**
 * A full owner removes the farm from the server, for everyone. This device first fetches
 * everything and keeps the whole register, as a farm on this device only; members' copies are
 * deleted at their next connection. Typing the farm's name confirms it.
 */
function RemoveOnline() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const sync = useSyncEngine();
  const account = useCurrentAccount();
  const errorText = useApiErrorText();
  const { farm, currentUser } = useFarm();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [days, setDays] = useState<number>();
  // A full owner only (the server refuses anyone else): the owner role without narrowed access.
  const owner = currentUser?.access?.role === 'owner' && !currentUser.access.revoked_at;
  if (!owner || !account || !farm) return null;
  if (!open) {
    return (
      <div className="space-y-1 border-t pt-4">
        <Button
          variant="destructive-outline"
          onClick={() => {
            setOpen(true);
            // How long the server keeps it for support, to say so.
            sync
              .api(account.server)
              .info()
              .then((i) => setDays(i.removed_farm_days))
              .catch(() => undefined);
          }}
        >
          {t('sync.removeOnline')}
        </Button>
      </div>
    );
  }
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await sync.removeOnline(store, account, name);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 rounded-xl border-2 border-destructive/40 bg-destructive-soft/40 p-4">
      <h3 className="font-semibold">{t('sync.removeOnline')}</h3>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        <li>{days === 0 ? t('sync.removeOnlineWhatNow') : t('sync.removeOnlineWhat', { count: days ?? 30 })}</li>
        <li>{t('sync.removeOnlineHere')}</li>
        <li>{t('sync.removeOnlineMembers')}</li>
        <li>{t('sync.removeOnlineAgain')}</li>
      </ul>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Field label={t('sync.removeOnlineConfirm', { name: farm.name })} htmlFor="remove-online-name">
        <Input id="remove-online-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
          {t('common.cancel')}
        </Button>
        <Button variant="destructive" disabled={busy || name.trim() !== farm.name} onClick={() => void remove()}>
          {busy ? t('sync.working') : t('sync.removeOnlineButton')}
        </Button>
      </div>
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
      <Button variant="outline" onClick={() => setOpen(true)}>
        {t('sync.giveAccount', { name: profile.name })}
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
    <div className="w-full space-y-3 rounded-xl border bg-card p-3">
      <p className="text-sm">{t('sync.giveAccountHelp', { name: profile.name })}</p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {pending ? (
        <>
          <Notice>{t('sync.codeSent', { email: pending.email })}</Notice>
          <Field label={t('sync.codeFor', { name: profile.name })} htmlFor={`code-${profile.id}`}>
            <Input id={`code-${profile.id}`} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="text-lg tracking-widest" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || code.replace(/\D/g, '').length < 8}
              onClick={() =>
                void run(async () => {
                  await sync.finishProfileLink(store, manager, profile.id, pending, code);
                  setOpen(false);
                })
              }
            >
              {busy ? t('sync.working') : t('sync.linkProfile', { name: profile.name })}
            </Button>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <Field label={t('sync.emailOf', { name: profile.name })} htmlFor={`email-${profile.id}`}>
            <Input id={`email-${profile.id}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !email.includes('@')} onClick={() => void run(async () => setPending(await sync.startProfileLink(store, manager, profile.id, email, i18n.resolvedLanguage === 'fr' ? 'fr' : 'en')))}>
              {busy ? t('sync.working') : t('sync.sendCodeTo', { name: profile.name })}
            </Button>
            <Button variant="outline" onClick={() => setOpen(false)}>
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
              <Button variant="outline" onClick={() => void farms.switchTo(f.id)}>
                {t('farms.switch')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Button variant="outline" onClick={() => void farms.startNew()}>
        {t('farms.add')}
      </Button>
    </div>
  );
}

/** /farms: the farm list, reached from the farm name in the header (a vet switching farms). */
export function FarmsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <PageHeader title={t('farms.title')} />
      <FarmsSection />
    </div>
  );
}

/**
 * The devices an account is signed in on, to sign out a lost or sold phone from here. A code
 * emailed to the account confirms it (a stolen phone can't sign out its owner's other devices);
 * at its next connection that phone deletes the farms it held through this account (ADR 0010).
 */
function MyDevices({ account }: { account: Account }) {
  const { t, i18n } = useTranslation();
  const sync = useSyncEngine();
  const { device } = useFarms();
  const errorText = useApiErrorText();
  const [confirm, confirmDialog] = useConfirm();
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<Device[]>();
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<{ device: Device; login_id: string }>();
  const [code, setCode] = useState('');
  const showDate = (iso?: string) => (iso ? new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium' }).format(new Date(iso)) : '');
  const label = (d: Device) => d.name || d.platform || t('members.aDevice');
  const language = i18n.resolvedLanguage === 'fr' ? 'fr' : 'en';

  useEffect(() => {
    if (!open) return;
    let live = true;
    sync
      .api(account.server, account.token)
      .myDevices()
      .then((d) => live && setDevices(d.filter((x) => !x.revoked_at)))
      .catch((e: unknown) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [open, account.server, account.token, sync, errorText]);

  if (!open) {
    return (
      <div className="basis-full">
        <Button variant="link" className="h-auto p-0" onClick={() => setOpen(true)}>
          {t('sync.devices.show')}
        </Button>
      </div>
    );
  }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const start = (d: Device) =>
    run(async () => {
      if (!(await confirm({ title: t('sync.devices.signOut'), text: t('sync.devices.signOutConfirm', { device: label(d) }), action: t('sync.devices.sendCode'), destructive: true }))) return;
      setDone('');
      const res = await sync.api(account.server).emailStart({ email: account.email, language, purpose: 'sign_out_device' });
      setCode('');
      setTarget({ device: d, login_id: res.login_id });
    });
  const finish = (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    void run(async () => {
      await sync.api(account.server, account.token).signOutDevice(target.device.id, { login_id: target.login_id, code: code.replace(/\s+/g, ''), language });
      setDevices((list) => list?.filter((x) => x.id !== target.device.id));
      setDone(t('sync.devices.signedOut', { device: label(target.device) }));
      setTarget(undefined);
    });
  };

  return (
    <div className="basis-full space-y-2">
      <h4 className="text-sm font-medium">{t('sync.devices.title')}</h4>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {done ? <Notice tone="success">{done}</Notice> : null}
      {target ? (
        <form onSubmit={finish} className="space-y-3">
          <Notice>{t('sync.codeSent', { email: account.email })}</Notice>
          <Field label={t('sync.code')} htmlFor={`device-code-${account.user_id}`} help={t('sync.codeHelp')}>
            <Input id={`device-code-${account.user_id}`} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="text-lg tracking-widest" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" disabled={busy || code.replace(/\D/g, '').length < 8}>
              {t('sync.devices.signOutNamed', { device: label(target.device) })}
            </Button>
            <Button type="button" variant="outline" onClick={() => setTarget(undefined)}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      ) : null}
      {!devices && !error ? <p className="text-sm text-muted-foreground">{t('sync.devices.loading')}</p> : null}
      <ul className="divide-y">
        {devices?.map((d) => {
          const here = d.client_device_id === device.device_id;
          return (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="block">{here ? t('members.thisDevice') : label(d)}</span>
                <span className="block text-sm text-muted-foreground">{t('sync.devices.lastSeen', { date: showDate(d.last_seen_at ?? d.created_at) })}</span>
              </span>
              {here || target ? null : (
                <Button variant="destructive-outline" disabled={busy} onClick={() => void start(d)}>
                  {t('sync.devices.signOut')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-muted-foreground">{t('sync.devices.help')}</p>
      {confirmDialog}
    </div>
  );
}
