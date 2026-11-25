// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Shared farm phone: pick who is recording (with a PIN if they set one), so each entry gets the right author. */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFarm, useFarmStore } from '@/data/farm-context';
import type { LocalUser } from '@/data/farm-store';

export function WhoIsRecording() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { users, farm } = useFarm();
  const [chosen, setChosen] = useState<LocalUser>();
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);

  const pick = async (user: LocalUser) => {
    if (user.hasPin) {
      setChosen(user);
      return;
    }
    await store.switchUser(user.id);
  };

  const submitPin = async (e: FormEvent) => {
    e.preventDefault();
    if (!chosen) return;
    const ok = await store.switchUser(chosen.id, pin);
    setError(!ok);
    setPin('');
  };

  return (
    <main className="mx-auto max-w-md space-y-6 px-4 py-10">
      <p className="text-sm text-muted-foreground">{farm?.name}</p>
      <h1 className="text-2xl font-semibold">{t('users.whoIsRecording')}</h1>
      {chosen ? (
        <form onSubmit={submitPin} className="space-y-4">
          <p className="text-lg font-medium">{chosen.name}</p>
          {error ? <Notice tone="error">{t('users.wrongPin')}</Notice> : null}
          <Field label={t('users.pin')} htmlFor="pin">
            <Input id="pin" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} className="h-12 text-lg" />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="lg" className="h-12 flex-1 text-base" disabled={!pin}>
              {t('users.continue')}
            </Button>
            <Button type="button" variant="outline" size="lg" className="h-12" onClick={() => setChosen(undefined)}>
              {t('common.back')}
            </Button>
          </div>
        </form>
      ) : (
        <ul className="space-y-2">
          {users
            .filter((u) => !u.disabled_at)
            .map((u) => (
              <li key={u.id}>
                <Button variant="outline" size="lg" className="h-14 w-full justify-between text-base" onClick={() => void pick(u)}>
                  <span>{u.name}</span>
                  <span className="text-sm text-muted-foreground">{t(`users.roles.${u.role}`)}</span>
                </Button>
              </li>
            ))}
        </ul>
      )}
    </main>
  );
}
