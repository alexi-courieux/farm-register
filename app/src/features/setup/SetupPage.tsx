// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** First launch: the farm, its species and country modules, and the owner's profile. */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckboxRow, Field, NativeSelect, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFarmStore } from '@/data/farm-context';
import { BUILT_IN_MODULES, COUNTRY_MODULES, SPECIES_MODULES } from '@/data/modules';
import { moduleNamespace } from '@/i18n/modules';
import { ImportBackupInput } from '@/features/settings/Backup';
import { LanguageSwitch } from '@/shell/LanguageSwitch';

export function SetupPage() {
  const { t } = useTranslation();
  const store = useFarmStore();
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
    } catch (err) {
      setError(t('common.error', { message: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-xl space-y-6 px-4 py-8">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('setup.title')}</h1>
        <LanguageSwitch />
      </div>
      <p className="text-muted-foreground">{t('setup.intro')}</p>
      <form onSubmit={submit} className="space-y-5">
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label={t('setup.farmName')} htmlFor="setup-name" required>
          <Input id="setup-name" value={form.name} onChange={(e) => set({ name: e.target.value })} required className="h-11 text-base" />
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
          <Input id="setup-holding" inputMode="numeric" value={form.holding} onChange={(e) => set({ holding: e.target.value })} className="h-11 text-base" />
        </Field>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{t('setup.species')} *</legend>
          {SPECIES_MODULES.map((id) => (
            <CheckboxRow key={id} label={speciesName(id)} checked={form.species.includes(id)} onChange={(on) => set({ species: on ? [...form.species, id] : form.species.filter((s) => s !== id) })} />
          ))}
        </fieldset>
        <Field label={t('setup.ownerName')} htmlFor="setup-owner" required>
          <Input id="setup-owner" value={form.owner} onChange={(e) => set({ owner: e.target.value })} required className="h-11 text-base" />
        </Field>
        <Field label={t('common.labelOptional', { label: t('setup.pin') })} htmlFor="setup-pin" help={t('setup.pinHelp')}>
          <Input id="setup-pin" type="password" inputMode="numeric" pattern="\d{4,8}" autoComplete="new-password" value={form.pin} onChange={(e) => set({ pin: e.target.value })} className="h-11 text-base" />
        </Field>
        <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={busy || !form.name.trim() || !form.owner.trim()}>
          {t('setup.submit')}
        </Button>
      </form>
      <section className="space-y-2 border-t pt-6">
        <h2 className="text-lg font-semibold">{t('backup.restoreTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('backup.restoreHelp')}</p>
        <ImportBackupInput />
      </section>
    </main>
  );
}
