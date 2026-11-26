// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Join a farm that is on a server: sign in, then pick one of your farms or enter an invitation. */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { FarmAccess } from '@/data/api';
import type { Account } from '@/data/device';
import { useSyncEngine } from '@/data/sync-context';
import { SignInForm, useApiErrorText } from './SignInForm';

export function JoinFarm({ invitation: initialInvitation = '' }: { invitation?: string }) {
  const { t } = useTranslation();
  const sync = useSyncEngine();
  const errorText = useApiErrorText();
  const [account, setAccount] = useState<Account>();
  const [farms, setFarms] = useState<FarmAccess[]>();
  const [invitation, setInvitation] = useState(initialInvitation);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async (a: Account) => {
    try {
      setFarms(await sync.farmsToJoin(a));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const join = async (access: FarmAccess) => {
    if (!account) return;
    setBusy(true);
    setError('');
    try {
      await sync.joinFarm(account, access);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const accept = async (e: FormEvent) => {
    e.preventDefault();
    if (!account) return;
    setBusy(true);
    setError('');
    try {
      await join(await sync.acceptInvitation(account, invitation));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  if (!account) {
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground">{t('sync.joinIntro')}</p>
        <SignInForm
          askName
          onSignedIn={async (a) => {
            setAccount(a);
            await load(a);
          }}
          {...(initialInvitation ? { invitation: initialInvitation } : {})} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('sync.signedInAs', { email: account.email })}</p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {farms === undefined ? (
        <p className="text-muted-foreground">{t('app.loading')}</p>
      ) : farms.length ? (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">{t('sync.yourFarms')}</h2>
          <ul className="space-y-2">
            {farms.map((f) => (
              <li key={f.farm.id}>
                <Button variant="outline" size="lg" className="h-14 w-full justify-between text-base" disabled={busy} onClick={() => void join(f)}>
                  <span>{f.farm.name}</span>
                  <span className="text-sm text-muted-foreground">{t(`users.roles.${f.role}`, { defaultValue: f.role })}</span>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <Notice>{t('sync.noFarmYet')}</Notice>
      )}
      <form onSubmit={accept} className="space-y-3 border-t pt-4">
        <Field label={t('sync.invitationCode')} htmlFor="join-invitation" help={t('sync.invitationHelp')}>
          <Input id="join-invitation" value={invitation} onChange={(e) => setInvitation(e.target.value)} className="h-11 text-base" autoComplete="off" />
        </Field>
        <Button type="submit" className="h-11" disabled={busy || !invitation.trim()}>
          {t('sync.joinWithInvitation')}
        </Button>
      </form>
    </div>
  );
}
