// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Sign in to a sync server with an emailed code (ADR 0009): address, then the code. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, NetworkError, normalizeServerUrl } from '@/data/api';
import type { Account } from '@/data/device';
import { useSyncEngine } from '@/data/sync-context';
import type { PendingSignIn } from '@/data/sync';

/**
 * The server people connect to by default: the one this web app came from when it is a farm
 * server (the self-hosted image serves both), else the build's VITE_SERVER_URL (the SaaS).
 */
export function useDefaultServer(): string {
  const [server, setServer] = useState<string>(() => normalizeServerUrl(import.meta.env['VITE_SERVER_URL'] ?? ''));
  useEffect(() => {
    const origin = globalThis.location?.origin;
    if (!origin?.startsWith('http')) return;
    let gone = false;
    fetch(`${origin}/v1/info`)
      .then(async (r) => (r.ok && ((await r.json()) as { version?: string }).version !== undefined ? origin : undefined))
      .then((found) => {
        if (found && !gone) setServer(found);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, []);
  return server;
}

/** A translated message for a sign-in or sync error. */
export function useApiErrorText(): (err: unknown) => string {
  const { t } = useTranslation();
  return useCallback(
    (err: unknown) => {
      if (err instanceof NetworkError) return t('sync.errors.offline');
      if (err instanceof ApiError) return t(`sync.errors.${err.code}`, { defaultValue: t('sync.errors.other', { message: err.message }) });
      return t('common.error', { message: err instanceof Error ? err.message : String(err) });
    },
    [t],
  );
}

export function SignInForm({
  onSignedIn,
  askName,
  defaultName = '',
  defaultEmail = '',
  invitation,
  submitLabel,
  lockServer,
}: {
  onSignedIn: (account: Account) => Promise<void> | void;
  /** Ask for a display name (used when this sign-in creates the account). */
  askName?: boolean;
  defaultName?: string;
  defaultEmail?: string;
  invitation?: string;
  submitLabel?: string;
  /** The server is fixed (a farm already on one). */
  lockServer?: string;
}) {
  const { t, i18n } = useTranslation();
  const sync = useSyncEngine();
  const errorText = useApiErrorText();
  const defaultServer = useDefaultServer();
  const [server, setServer] = useState('');
  const [email, setEmail] = useState(defaultEmail);
  const [name, setName] = useState(defaultName);
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<PendingSignIn>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const serverValue = lockServer ?? (server || defaultServer);
  const language = i18n.resolvedLanguage === 'fr' ? 'fr' : 'en';

  const start = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!normalizeServerUrl(serverValue)) {
      setError(t('sync.errors.invalid_server'));
      return;
    }
    setBusy(true);
    try {
      setPending(await sync.signInStart(serverValue, email, { language, ...(invitation ? { invitation } : {}) }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const finish = async (e: FormEvent) => {
    e.preventDefault();
    if (!pending) return;
    setError('');
    setBusy(true);
    try {
      const account = await sync.signInFinish(pending, code, askName ? name : undefined);
      await onSignedIn(account);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  if (pending) {
    return (
      <form onSubmit={finish} className="space-y-4">
        <Notice>{t('sync.codeSent', { email: pending.email })}</Notice>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label={t('sync.code')} htmlFor="signin-code" help={t('sync.codeHelp')}>
          <Input id="signin-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="h-12 text-lg tracking-widest" />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="lg" className="h-12 flex-1 text-base" disabled={busy || code.replace(/\D/g, '').length < 8}>
            {submitLabel ?? t('sync.signIn')}
          </Button>
          <Button type="button" variant="outline" size="lg" className="h-12" onClick={() => setPending(undefined)}>
            {t('common.back')}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={start} className="space-y-4">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {lockServer ? (
        <p className="text-sm text-muted-foreground">{t('sync.serverIs', { server: lockServer })}</p>
      ) : (
        <Field label={t('sync.server')} htmlFor="signin-server" help={t('sync.serverHelp')}>
          <Input id="signin-server" type="url" inputMode="url" autoComplete="url" placeholder="https://" value={serverValue} onChange={(e) => setServer(e.target.value)} className="h-11 text-base" />
        </Field>
      )}
      <Field label={t('sync.email')} htmlFor="signin-email">
        <Input id="signin-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="h-11 text-base" />
      </Field>
      {askName ? (
        <Field label={t('sync.displayName')} htmlFor="signin-name" help={t('sync.displayNameHelp')}>
          <Input id="signin-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className="h-11 text-base" />
        </Field>
      ) : null}
      <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={busy || !email.includes('@')}>
        {t('sync.sendCode')}
      </Button>
    </form>
  );
}
