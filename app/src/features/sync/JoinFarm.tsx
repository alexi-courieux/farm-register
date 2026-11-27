// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Join a farm that is on a server. The invitation comes first (a code, or the link from the
 * invitation email, which also says which server); then the person signs in with their email,
 * unless an account on this phone can be used (a vet adding a farm). Someone who already belongs
 * to a farm can sign in instead and pick it.
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { normalizeServerUrl, type FarmAccess } from '@/data/api';
import { accountsOn, type Account } from '@/data/device';
import { useFarms, useSyncEngine } from '@/data/sync-context';
import { ServerField, SignInForm, useApiErrorText, useDefaultServer } from './SignInForm';

/** "https://farm.example.org/join#token=abc" → the token and the server; a bare code → the code. */
export function parseInvitation(input: string): { token: string; server?: string } {
  const text = input.trim();
  const m = /[?&#](?:token|invitation)=([^&#\s]+)/.exec(text);
  if (!m?.[1]) return { token: text };
  try {
    const url = new URL(text);
    return { token: decodeURIComponent(m[1]), server: normalizeServerUrl(url.origin) || undefined };
  } catch {
    return { token: decodeURIComponent(m[1]) };
  }
}

export function JoinFarm({ invitation: initialInvitation = '' }: { invitation?: string }) {
  const { t } = useTranslation();
  const sync = useSyncEngine();
  const errorText = useApiErrorText();
  const defaultServer = useDefaultServer();
  const { device } = useFarms();
  const [step, setStep] = useState<'code' | 'account' | 'member'>('code');
  const [input, setInput] = useState(initialInvitation);
  const [typedServer, setTypedServer] = useState<string>();
  const [newAccount, setNewAccount] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [memberEmail, setMemberEmail] = useState('');
  const [farms, setFarms] = useState<{ account: Account; list: FarmAccess[] }>();

  const parsed = parseInvitation(input);
  // A pasted link says which server; otherwise the default, unless the person typed another.
  const server = typedServer ?? parsed.server ?? defaultServer;
  const known = accountsOn(device, normalizeServerUrl(server));

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  /** Accepts the invitation with an account, then downloads the farm. */
  const joinWith = (account: Account) => run(async () => sync.joinFarm(account, await sync.acceptInvitation(account, parsed.token)));

  const showFarms = (account: Account) =>
    run(async () => {
      setFarms({ account, list: await sync.farmsToJoin(account) });
      setBusy(false);
    });

  const next = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    // An email address instead of a code: someone who already belongs to a farm (its owner on a
    // new phone) needs no invitation, just to sign in.
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.trim())) {
      setMemberEmail(input.trim());
      setStep('member');
      return;
    }
    if (!normalizeServerUrl(server)) {
      setError(t('sync.errors.invalid_server'));
      return;
    }
    setStep('account');
  };

  const status = (
    <>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {busy ? <Notice>{t('sync.opening')}</Notice> : null}
    </>
  );

  // Already a member of a farm (its owner, or invited before): sign in and pick it.
  if (step === 'member') {
    if (farms) {
      return (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">{t('sync.signedInAs', { email: farms.account.email })}</p>
          {status}
          {farms.list.length ? (
            <ul className="space-y-2">
              {farms.list.map((f) => (
                <li key={f.farm.id}>
                  <Button variant="outline" size="lg" className="h-14 w-full justify-between text-base" disabled={busy} onClick={() => void run(async () => sync.joinFarm(farms.account, f))}>
                    <span>{f.farm.name}</span>
                    <span className="text-sm text-muted-foreground">{t(`users.roles.${f.role}`, { defaultValue: f.role })}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <Notice>{t('sync.noFarmYet')}</Notice>
          )}
          <Button variant="outline" className="h-12" onClick={() => setStep('code')}>
            {t('common.back')}
          </Button>
        </div>
      );
    }
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground">{t('sync.memberIntro')}</p>
        {status}
        {device.accounts.map((a) => (
          <Button key={`${a.server}|${a.user_id}`} variant="outline" size="lg" className="h-14 w-full justify-start text-base" disabled={busy} onClick={() => void showFarms(a)}>
            {t('sync.continueAs', { email: a.email })}
          </Button>
        ))}
        <SignInForm key={memberEmail} defaultEmail={memberEmail} onSignedIn={showFarms} onCancel={() => setStep('code')} />
      </div>
    );
  }

  // The invitation is known: who accepts it?
  if (step === 'account') {
    return (
      <div className="space-y-3">
        {status}
        {known.length && !newAccount ? (
          <>
            {known.map((a) => (
              <Button key={a.user_id} variant="outline" size="lg" className="h-14 w-full justify-start text-base" disabled={busy} onClick={() => void joinWith(a)}>
                {t('sync.continueAs', { email: a.email })}
              </Button>
            ))}
            <Button variant="link" className="h-12 px-0" onClick={() => setNewAccount(true)}>
              {t('sync.otherAccount')}
            </Button>
          </>
        ) : (
          <>
            <p className="text-muted-foreground">{t('sync.joinEmail')}</p>
            <SignInForm askName lockServer={normalizeServerUrl(server)} invitation={parsed.token} submitLabel={t('sync.joinFarm')} onSignedIn={joinWith} onCancel={() => setStep('code')} />
          </>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={next} className="space-y-4">
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Field label={t('sync.invitationCode')} htmlFor="join-invitation" help={t('sync.invitationHelp')}>
        <Input id="join-invitation" value={input} onChange={(e) => setInput(e.target.value)} className="h-12 text-base" autoComplete="off" autoCapitalize="off" spellCheck={false} />
      </Field>
      <ServerField key={parsed.server ?? defaultServer} value={server} onChange={setTypedServer} />
      <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={!parsed.token}>
        {t('sync.continue')}
      </Button>
      <div className="space-y-2 border-t pt-4">
        <p className="text-sm text-muted-foreground">{t('sync.alreadyMemberHelp')}</p>
        <Button type="button" variant="outline" size="lg" className="h-12 w-full text-base" onClick={() => setStep('member')}>
          {t('sync.alreadyMember')}
        </Button>
      </div>
    </form>
  );
}
