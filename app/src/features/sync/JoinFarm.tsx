// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Join a farm that is on a server: sign in (or continue with an account already on this phone,
 * a vet adding a farm), then pick one of your farms or use an invitation. An invitation that came
 * with a link is accepted right after sign-in.
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { FarmAccess } from '@/data/api';
import type { Account } from '@/data/device';
import { useFarms, useSyncEngine } from '@/data/sync-context';
import { SignInForm, useApiErrorText } from './SignInForm';

export function JoinFarm({ invitation: initialInvitation = '' }: { invitation?: string }) {
  const { t } = useTranslation();
  const sync = useSyncEngine();
  const errorText = useApiErrorText();
  const { device } = useFarms();
  const [account, setAccount] = useState<Account>();
  const [signingIn, setSigningIn] = useState(false);
  const [farms, setFarms] = useState<FarmAccess[]>();
  const [invitation, setInvitation] = useState(initialInvitation);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const join = async (a: Account, access: FarmAccess) => {
    setBusy(true);
    setError('');
    try {
      await sync.joinFarm(a, access);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const chooseAccount = async (a: Account) => {
    setAccount(a);
    setError('');
    if (initialInvitation) {
      // Came from an invitation link: no need to tap again.
      setBusy(true);
      try {
        await join(a, await sync.acceptInvitation(a, initialInvitation));
        return;
      } catch (err) {
        setError(errorText(err));
        setBusy(false);
      }
    }
    try {
      setFarms(await sync.farmsToJoin(a));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const accept = async (e: FormEvent) => {
    e.preventDefault();
    if (!account) return;
    setBusy(true);
    setError('');
    try {
      await join(account, await sync.acceptInvitation(account, invitation));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  if (!account) {
    const known = device.accounts;
    return (
      <div className="space-y-3">
        {error ? <Notice tone="error">{error}</Notice> : null}
        {known.length && !signingIn ? (
          <>
            <ul className="space-y-2">
              {known.map((a) => (
                <li key={`${a.server}|${a.user_id}`}>
                  <Button variant="outline" size="lg" className="h-14 w-full justify-start text-base" onClick={() => void chooseAccount(a)}>
                    {t('sync.continueAs', { email: a.email })}
                  </Button>
                </li>
              ))}
            </ul>
            <Button variant="link" className="h-12 px-0" onClick={() => setSigningIn(true)}>
              {t('sync.otherAccount')}
            </Button>
          </>
        ) : (
          <>
            <p className="text-muted-foreground">{t('sync.joinIntro')}</p>
            <SignInForm askName onSignedIn={chooseAccount} {...(initialInvitation ? { invitation: initialInvitation } : {})} {...(known.length ? { onCancel: () => setSigningIn(false) } : {})} />
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('sync.signedInAs', { email: account.email })}</p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {busy ? <Notice>{t('sync.opening')}</Notice> : null}
      {farms === undefined ? (
        busy ? null : <p className="text-muted-foreground">{t('app.loading')}</p>
      ) : farms.length ? (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">{t('sync.yourFarms')}</h2>
          <ul className="space-y-2">
            {farms.map((f) => (
              <li key={f.farm.id}>
                <Button variant="outline" size="lg" className="h-14 w-full justify-between text-base" disabled={busy} onClick={() => void join(account, f)}>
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
        <Button type="submit" className="h-12" disabled={busy || !invitation.trim()}>
          {t('sync.joinWithInvitation')}
        </Button>
      </form>
    </div>
  );
}
