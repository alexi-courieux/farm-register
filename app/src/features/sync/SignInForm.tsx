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
import { useFarms, useSyncEngine } from '@/data/sync-context';
import type { PendingSignIn } from '@/data/sync';

/**
 * The server people connect to by default: the one this web app came from when it is a farm
 * server (the self-hosted image serves both), else the build's VITE_SERVER_URL (the SaaS), else
 * the server last used on this device.
 */
export function useDefaultServer(): string {
  const { device } = useFarms();
  const lastUsed = device.accounts.at(-1)?.server ?? '';
  const [probed, setServer] = useState<string>(() => normalizeServerUrl(import.meta.env['VITE_SERVER_URL'] ?? ''));
  const server = probed || lastUsed;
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

/** A sync error code (from the sync status) in words. */
export function useSyncErrorText(): (code: string) => string {
  const { t } = useTranslation();
  return useCallback((code: string) => t(`sync.errors.${code}`, { defaultValue: t('sync.errors.sync_failed') }), [t]);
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

/**
 * The server address, tucked away under "Advanced" when it is already known: most people never
 * need to see it. Open when there is nothing to prefill.
 */
export function ServerField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  const [open] = useState(() => !value);
  const field = (
    <Field label={t('sync.server')} htmlFor="signin-server" help={t('sync.serverHelp')}>
      <Input id="signin-server" type="url" inputMode="url" autoComplete="url" placeholder="https://" value={value} onChange={(e) => onChange(e.target.value)} className="h-11 text-base" />
    </Field>
  );
  if (open) return field;
  return (
    <details className="rounded-md border px-3 py-2">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm text-muted-foreground">{t('sync.advancedServer', { server: hostOf(value) })}</summary>
      <div className="pt-2">{field}</div>
    </details>
  );
}

const hostOf = (server: string) => {
  try {
    return new URL(server).host;
  } catch {
    return server;
  }
};

export function SignInForm({
  onSignedIn,
  onCancel,
  askName,
  defaultName = '',
  defaultEmail = '',
  invitation,
  submitLabel,
  lockServer,
}: {
  /** Called with the new account. Throw to show the error and let the person try again. */
  onSignedIn: (account: Account) => Promise<void> | void;
  onCancel?: () => void;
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
  const [server, setServer] = useState<string>();
  const [email, setEmail] = useState(defaultEmail);
  const [name, setName] = useState(defaultName);
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<PendingSignIn>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);
  const serverValue = lockServer ?? server ?? defaultServer;
  const language = i18n.resolvedLanguage === 'fr' ? 'fr' : 'en';

  const run = async (fn: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const sendCode = () => sync.signInStart(serverValue, email, { language, ...(invitation ? { invitation } : {}) });

  const start = (e: FormEvent) => {
    e.preventDefault();
    if (!normalizeServerUrl(serverValue)) {
      setError(t('sync.errors.invalid_server'));
      return;
    }
    void run(async () => setPending(await sendCode()));
  };

  const finish = (e: FormEvent) => {
    e.preventDefault();
    if (!pending) return;
    void run(async () => {
      const account = await sync.signInFinish(pending, code, askName ? name : undefined);
      await onSignedIn(account);
    });
  };

  const cancel = onCancel ? (
    <Button type="button" variant="outline" size="lg" className="h-12" onClick={onCancel}>
      {t('common.cancel')}
    </Button>
  ) : null;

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
            {busy ? t('sync.working') : (submitLabel ?? t('sync.signIn'))}
          </Button>
          <Button type="button" variant="outline" size="lg" className="h-12" onClick={() => setPending(undefined)}>
            {t('common.back')}
          </Button>
        </div>
        <Button
          type="button"
          variant="link"
          className="h-12 px-0"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setPending(await sendCode());
              setResent(true);
            })
          }
        >
          {t('sync.resendCode')}
        </Button>
        {resent ? <p className="text-sm text-muted-foreground">{t('sync.codeResent')}</p> : null}
      </form>
    );
  }

  return (
    <form onSubmit={start} className="space-y-4">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {lockServer ? null : <ServerField key={defaultServer} value={serverValue} onChange={setServer} />}
      {serverValue.startsWith('http://') ? <Notice tone="warning">{t('sync.plainHttp')}</Notice> : null}
      <Field label={t('sync.email')} htmlFor="signin-email">
        <Input id="signin-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="h-11 text-base" />
      </Field>
      {askName ? (
        <Field label={t('sync.displayName')} htmlFor="signin-name" help={t('sync.displayNameHelp')}>
          <Input id="signin-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className="h-11 text-base" />
        </Field>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" className="h-12 flex-1 text-base" disabled={busy || !email.includes('@')}>
          {busy ? t('sync.working') : t('sync.sendCode')}
        </Button>
        {cancel}
      </div>
    </form>
  );
}
