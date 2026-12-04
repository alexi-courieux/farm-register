// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * First launch, or "Add a farm": start a farm on this device (free, no account, works offline)
 * or join a farm that is on a server (ADR 0010).
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckboxRow, Field, FormActions, NativeSelect, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFarmStore } from '@/data/farm-context';
import { useFarms, useFarmsManager } from '@/data/sync-context';
import { JoinFarm } from '@/features/sync/JoinFarm';
import { cn } from '@/lib/utils';
import { BUILT_IN_MODULES, COUNTRY_MODULES, SPECIES_MODULES } from '@/data/modules';
import { moduleNamespace } from '@/i18n/modules';
import { ImportBackupInput } from '@/features/settings/Backup';
import { useCanGoOnline } from '@/features/sync/SignInForm';
import { today } from '@/data/time';
import { LanguageSwitch } from '@/shell/LanguageSwitch';

export function SetupPage({ invitation }: { invitation?: string } = {}) {
  const { t } = useTranslation();
  const store = useFarmStore();
  const farms = useFarmsManager();
  const { previousFarm, device } = useFarms();
  // Asked while the form is filled in, so starting the farm never waits on the network.
  const online = useCanGoOnline();
  const [chosen, setMode] = useState<'start' | 'join'>();
  // An invitation, or a vet adding a farm with an account already on this phone: joining is likelier.
  const mode = chosen ?? (invitation || (previousFarm && device.accounts.length) ? 'join' : 'start');
  const [form, setForm] = useState({ name: '', holding: '', country: 'fr', species: [] as string[], owner: '', pin: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const moduleName = (id: string) => t('module.name', { ns: moduleNamespace(id), defaultValue: id });
  const speciesName = (id: string) => {
    const m = BUILT_IN_MODULES.find((x) => x.id === id);
    return m ? t(`species.${id}`, { ns: moduleNamespace(id), defaultValue: moduleName(id) }) : id;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.species.length) {
      setError(t('setup.needSpecies'));
      return;
    }
    setBusy(true);
    try {
      await store.setupFarm({ name: form.name, holding_number: form.holding, country: form.country, species: form.species, owner: { name: form.owner, ...(form.pin ? { pin: form.pin } : {}) } });
      // Next: offer to save it online (ADR 0013). Not possible now (offline, no server that takes
      // new accounts): the reminder may offer it later, when it is.
      const farmId = store.getSnapshot().farm?.id;
      if (farmId) await farms.setOnlineOffer(farmId, { state: online.can ? 'pending' : 'skipped', since: today() });
    } catch (err) {
      setError(t('common.error', { message: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-xl space-y-6 px-4 py-8">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{mode === 'join' ? t('setup.joinTitle') : t('setup.title')}</h1>
        <LanguageSwitch />
      </div>
      {previousFarm ? (
        <Button variant="outline" onClick={() => void farms.cancelNew()}>
          {t('farms.backToFarm')}
        </Button>
      ) : null}
      <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <legend className="sr-only">{t('setup.how')}</legend>
        {(['start', 'join'] as const).map((m) => (
          <label key={m} className={cn('flex min-h-14 cursor-pointer items-start gap-3 rounded-md border px-3 py-2 text-base font-medium has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50', mode === m ? 'border-primary bg-primary/10' : 'hover:bg-secondary')}>
            <input type="radio" name="setup-mode" className="mt-1 size-5 shrink-0 accent-primary" checked={mode === m} onChange={() => setMode(m)} />
            <span>
              {t(`setup.mode.${m}`)}
              <span className="block text-sm font-normal text-muted-foreground">{t(`setup.modeHelp.${m}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {mode === 'join' ? <JoinFarm {...(invitation ? { invitation } : {})} /> : null}
      {mode === 'start' ? (
      <>
      <p className="text-muted-foreground">{t('setup.intro')}</p>
      <form onSubmit={submit} className="space-y-5">
        {error ? <Notice tone="error" reveal={error}>{error}</Notice> : null}
        <Field label={t('setup.farmName')} htmlFor="setup-name" required>
          <Input id="setup-name" value={form.name} onChange={(e) => set({ name: e.target.value })} required />
        </Field>
        <Field label={t('setup.country')} htmlFor="setup-country" required>
          <NativeSelect id="setup-country" value={form.country} onChange={(e) => set({ country: e.target.value })}>
            {COUNTRY_MODULES.map((id) => (
              <option key={id} value={id}>
                {moduleName(id)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t('setup.holdingNumber')} htmlFor="setup-holding">
          <Input id="setup-holding" inputMode="numeric" value={form.holding} onChange={(e) => set({ holding: e.target.value })} />
        </Field>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{t('setup.species')} *</legend>
          {SPECIES_MODULES.map((id) => (
            <CheckboxRow key={id} label={speciesName(id)} checked={form.species.includes(id)} onChange={(on) => set({ species: on ? [...form.species, id] : form.species.filter((s) => s !== id) })} />
          ))}
        </fieldset>
        <Field label={t('setup.ownerName')} htmlFor="setup-owner" required>
          <Input id="setup-owner" value={form.owner} onChange={(e) => set({ owner: e.target.value })} required />
        </Field>
        <Field label={t('common.labelOptional', { label: t('setup.pin') })} htmlFor="setup-pin" help={t('setup.pinHelp')}>
          <Input id="setup-pin" type="password" inputMode="numeric" pattern="\d{4,8}" autoComplete="new-password" value={form.pin} onChange={(e) => set({ pin: e.target.value })} />
        </Field>
        <FormActions sticky={false}>
          <Button type="submit" size="lg" disabled={busy || !form.name.trim() || !form.owner.trim()}>
            {t('setup.submit')}
          </Button>
        </FormActions>
      </form>
      <section className="space-y-2 border-t pt-6">
        <h2 className="text-lg font-semibold">{t('backup.restoreTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('backup.restoreHelp')}</p>
        <ImportBackupInput />
      </section>
      </>
      ) : null}
    </main>
  );
}
