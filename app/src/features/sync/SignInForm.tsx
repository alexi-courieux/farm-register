// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Sign in to a sync server with an emailed code (ADR 0009): address, then the code. */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, FormActions, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, NetworkError, normalizeServerUrl } from '@/data/api';
import { accountsOn, type Account } from '@/data/device';
import { canGoOnline, type Signup } from '@/features/setup/online-offer';
import { useFarms, useSyncEngine } from '@/data/sync-context';
import type { PendingSignIn } from '@/data/sync';
import { isPasskeyCancelled, passkeysUsableFor } from '@/data/passkeys';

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

/**
 * Whether new accounts can be made on a server (`/v1/info`): `undefined` while asking, `unknown`
 * when it can't be reached in a few seconds (offline, no server). Never holds anything up.
 */
export function useSignup(server: string): Signup | undefined {
  const [answer, setAnswer] = useState<{ server: string; signup: Signup }>();
  useEffect(() => {
    const base = normalizeServerUrl(server);
    if (!base) return;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 3000);
    fetch(`${base}/v1/info`, { signal: abort.signal })
      .then(async (r) => (r.ok ? ((await r.json()) as { signup?: string }).signup : undefined))
      .then((signup) => setAnswer({ server, signup: signup === 'open' || signup === 'invite' ? signup : 'unknown' }))
      // Unreachable or too slow. A stale answer is harmless: it is kept with its server's address.
      .catch(() => setAnswer({ server, signup: 'unknown' }))
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [server]);
  if (!normalizeServerUrl(server)) return 'unknown';
  return answer?.server === server ? answer.signup : undefined;
}

/**
 * Whether passkeys can be used for `server` here (ADR 0015): the server offers them and this page
 * runs on its address, in a browser that has them. False while asking.
 */
export function usePasskeysOn(server: string): boolean {
  const base = normalizeServerUrl(server);
  const usable = !!base && passkeysUsableFor(base);
  const [answer, setAnswer] = useState<{ base: string; on: boolean }>();
  useEffect(() => {
    if (!usable) return;
    let live = true;
    fetch(`${base}/v1/info`)
      .then(async (r) => (r.ok ? ((await r.json()) as { sign_in?: string[] }) : undefined))
      .then((info) => live && setAnswer({ base, on: info?.sign_in?.includes('passkey') ?? false }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [base, usable]);
  return usable && answer?.base === base && answer.on;
}

/**
 * Whether the farm could be put on the default server now (ADR 0013): online, a server known,
 * and it takes new accounts or this person already has one there. `undefined` while asking.
 */
export function useCanGoOnline(): { server: string; can: boolean | undefined } {
  const server = useDefaultServer();
  const { device } = useFarms();
  const signup = useSignup(server);
  const online = globalThis.navigator?.onLine ?? true;
  if (signup === undefined && server && online) return { server, can: undefined };
  return { server, can: canGoOnline({ server, signup, online, hasAccount: accountsOn(device, server).length > 0 }) };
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
      // A browser's passkey error: its own text is technical and English.
      if (err instanceof DOMException) {
        if (err.name === 'InvalidStateError') return t('sync.errors.passkey_exists');
        if (err.name === 'NotSupportedError') return t('sync.errors.passkeys_unavailable');
        return t('sync.errors.passkey_failed');
      }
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
      <Input id="signin-server" type="url" inputMode="url" autoComplete="url" placeholder="https://" value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
  if (open) return field;
  return (
    <details className="rounded-xl border bg-card px-3 py-2">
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
  sendLabel,
  secondaryAction,
  lockServer,
  allowPasskey,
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
  /** The first button (sends the code), when "Email me a code" isn't enough. */
  sendLabel?: string;
  /** Another way out on the first screen, beside the main button (instead of Cancel). */
  secondaryAction?: ReactNode;
  /** The server is fixed (a farm already on one). */
  lockServer?: string;
  /**
   * Offer "Sign in with a passkey" (ADR 0015): only where someone who already has an account
   * signs in. A new account can't have a passkey yet.
   */
  allowPasskey?: boolean;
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
  const [busyWith, setBusyWith] = useState<'passkey' | 'email'>();
  const [info, setInfo] = useState('');
  const [resent, setResent] = useState(false);
  const serverValue = lockServer ?? server ?? defaultServer;
  const passkeysOffered = usePasskeysOn(serverValue);
  const passkeys = !!allowPasskey && !askName && !invitation && passkeysOffered;
  // The passkey leads, unless an email address is already there to send a code to.
  const passkeyFirst = passkeys && !defaultEmail;
  const language = i18n.resolvedLanguage === 'fr' ? 'fr' : 'en';

  const run = async (fn: () => Promise<void>, which: 'passkey' | 'email' = 'email') => {
    setError('');
    setInfo('');
    setBusy(true);
    setBusyWith(which);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
      setBusyWith(undefined);
    }
  };

  const passkeySignIn = () =>
    run(async () => {
      let account: Account;
      try {
        account = await sync.signInWithPasskey(serverValue);
      } catch (err) {
        // Closed, timed out, or no passkey on this device: the same to the browser.
        if (isPasskeyCancelled(err)) return setInfo(t('sync.passkeyNotUsed'));
        throw err;
      }
      await onSignedIn(account);
    }, 'passkey');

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
    <Button type="button" variant="outline" onClick={onCancel}>
      {t('common.cancel')}
    </Button>
  ) : null;

  if (pending) {
    return (
      <form onSubmit={finish} className="space-y-4">
        <Notice>{t('sync.codeSent', { email: pending.email })}</Notice>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label={t('sync.code')} htmlFor="signin-code" help={t('sync.codeHelp')}>
          <Input id="signin-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="text-lg tracking-widest" />
        </Field>
        <FormActions sticky={false}>
          <Button type="submit" size="lg" disabled={busy || code.replace(/\D/g, '').length < 8}>
            {busy ? t('sync.working') : (submitLabel ?? t('sync.signIn'))}
          </Button>
          <Button type="button" variant="outline" size="lg" onClick={() => setPending(undefined)}>
            {t('common.back')}
          </Button>
        </FormActions>
        <Button
          type="button"
          variant="link"
          className="min-h-12 px-0"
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
      {info ? <Notice>{info}</Notice> : null}
      {passkeys ? (
        <div className="space-y-2">
          <Button type="button" size="lg" variant={passkeyFirst ? 'default' : 'outline'} className="w-full sm:w-auto" disabled={busy} onClick={() => void passkeySignIn()}>
            {busyWith === 'passkey' ? t('sync.working') : t('sync.passkeySignIn')}
          </Button>
          <p className="text-sm text-muted-foreground">{t('sync.passkeyHint')}</p>
          <p className="pt-2 text-sm text-muted-foreground">{t('sync.orEmail')}</p>
        </div>
      ) : null}
      <Field label={t('sync.email')} htmlFor="signin-email">
        <Input id="signin-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </Field>
      {askName ? (
        <Field label={t('sync.displayName')} htmlFor="signin-name" help={t('sync.displayNameHelp')}>
          <Input id="signin-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      ) : null}
      <FormActions sticky={false}>
        <Button type="submit" size="lg" variant={passkeyFirst ? 'outline' : 'default'} disabled={busy || !email.includes('@')}>
          {busyWith === 'email' ? t('sync.working') : (sendLabel ?? t('sync.sendCode'))}
        </Button>
        {secondaryAction ?? cancel}
      </FormActions>
    </form>
  );
}
