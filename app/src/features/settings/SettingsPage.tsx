// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ROLES } from '@farm-register/core';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActionFeedback, useAction } from '@/components/ActionFeedback';
import { CheckboxRow, ChoiceButtons, Field, FormActions, NativeSelect, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { BUILT_IN_MODULES, COUNTRY_MODULES, FARM_MODULES, PRODUCTION_MODULES, SPECIES_MODULES } from '@/data/modules';
import { moduleNamespace } from '@/i18n/modules';
import { setThemePref, useThemePref, type ThemePref } from '@/lib/theme';
import { LanguageSwitch } from '@/shell/LanguageSwitch';
import { FarmsSection, ProfileAccountButton, SyncSection } from '@/features/sync/SyncSection';
import { BackupSection } from './Backup';
import { LegalLinks } from './LegalLinks';
import { RemoveFarmSection } from './RemoveFarm';

/** Light or dark: a choice of this device, not of the farm (see lib/theme). */
function AppearanceSection() {
  const { t } = useTranslation();
  const pref = useThemePref();
  return (
    <Section title={t('settings.appearance')}>
      <ChoiceButtons
        legend={t('settings.appearanceHelp')}
        name="theme"
        value={pref}
        onChange={(value) => setThemePref(value as ThemePref)}
        options={[
          { value: 'system', label: t('settings.themeSystem') },
          { value: 'light', label: t('settings.themeLight') },
          { value: 'dark', label: t('settings.themeDark') },
        ]}
      />
    </Section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 text-card-foreground">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { farm, enabledModules, users, events, syncServer } = useFarm();
  const can = useCan();
  const manage = can('farm.settings');
  const members = can('members.manage');
  const [farmForm, setFarmForm] = useState({ name: farm?.name ?? '', holding: farm?.holding_number ?? '', address: farm?.address ?? '', holder: farm?.holder ?? '' });
  const [user, setUser] = useState({ name: '', role: 'employee', pin: '' });
  // Each action answers next to its own button: a message at the top of this long page is missed.
  const farmSave = useAction();
  const moduleAction = useAction();
  const userAdd = useAction();
  const rebuild = useAction();

  const moduleName = (id: string) => t('module.name', { ns: moduleNamespace(id), defaultValue: id });

  const editFarm = (patch: Partial<typeof farmForm>) => {
    setFarmForm({ ...farmForm, ...patch });
    farmSave.reset();
  };
  const saveFarm = (e: FormEvent) => {
    e.preventDefault();
    void farmSave.run(async () => {
      await store.updateFarm({ name: farmForm.name.trim(), holding_number: farmForm.holding.trim() || undefined, address: farmForm.address.trim() || undefined, holder: farmForm.holder.trim() || undefined });
      return t('common.saved');
    });
  };

  const toggle = (id: string, on: boolean) =>
    void moduleAction.run(async () => {
      const result = await store.setModuleEnabled(id, on);
      if (!result.ok) throw new Error(result.error ?? '');
      return t(on ? 'settings.moduleOn' : 'settings.moduleOff', { name: moduleName(id) });
    });

  const editUser = (patch: Partial<typeof user>) => {
    setUser({ ...user, ...patch });
    userAdd.reset();
  };
  const addUser = (e: FormEvent) => {
    e.preventDefault();
    const name = user.name.trim();
    void userAdd.run(async () => {
      await store.addUser({ name, role: user.role, ...(user.pin ? { pin: user.pin } : {}) });
      setUser({ name: '', role: 'employee', pin: '' });
      return t('users.added', { name });
    });
  };

  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title={t('settings.title')} actions={<LanguageSwitch />} />
      <AppearanceSection />

      {manage ? (
        <Section title={t('settings.farm')}>
          <form onSubmit={saveFarm} className="space-y-3">
            <Field label={t('setup.farmName')} htmlFor="farm-name">
              <Input id="farm-name" value={farmForm.name} onChange={(e) => editFarm({ name: e.target.value })} />
            </Field>
            <Field label={t('setup.holdingNumber')} htmlFor="farm-holding">
              <Input id="farm-holding" value={farmForm.holding} onChange={(e) => editFarm({ holding: e.target.value })} />
            </Field>
            <Field label={t('settings.address')} htmlFor="farm-address" help={t('settings.addressHelp')}>
              <Textarea id="farm-address" value={farmForm.address} rows={2} onChange={(e) => editFarm({ address: e.target.value })} />
            </Field>
            <Field label={t('settings.holder')} htmlFor="farm-holder">
              <Input id="farm-holder" value={farmForm.holder} onChange={(e) => editFarm({ holder: e.target.value })} />
            </Field>
            <FormActions sticky={false}>
              <Button type="submit" size="lg" disabled={farmSave.busy}>
                {t('common.save')}
              </Button>
            </FormActions>
            <ActionFeedback action={farmSave} />
          </form>
        </Section>
      ) : null}

      {manage ? (
        <Section title={t('settings.modules')}>
          <p className="text-sm text-muted-foreground">{t('settings.modulesHelp')}</p>
          {[...SPECIES_MODULES, ...COUNTRY_MODULES, ...PRODUCTION_MODULES, ...FARM_MODULES]
            .filter((id) => BUILT_IN_MODULES.some((m) => m.id === id))
            .map((id) => (
              <CheckboxRow key={id} label={moduleName(id)} checked={enabledModules.includes(id)} onChange={(on) => toggle(id, on)} />
            ))}
          <ActionFeedback action={moduleAction} />
        </Section>
      ) : null}

      <Section title={t('sync.title')}>
        <SyncSection />
      </Section>

      <Section title={t('settings.people')}>
        <ul className="divide-y">
          {users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="block font-medium">{u.name}</span>
                <span className="block text-sm text-muted-foreground">
                  {t(`users.roles.${u.role}`)}
                  {u.disabled_at ? ` · ${t('users.disabled')}` : ''}
                  {u.account_id ? ` · ${t('sync.hasAccount')}` : ''}
                </span>
              </span>
              <span className="flex flex-wrap gap-1">
                <ProfileAccountButton profile={u} />
                {members && u.role !== 'owner' && !u.account_id ? (
                  <Button variant="ghost" size="sm" onClick={() => void store.updateUser(u.id, { disabled: !u.disabled_at })}>
                    {u.disabled_at ? t('users.enable') : t('users.disable')}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        {members ? (
          <form onSubmit={addUser} className="space-y-3 border-t pt-3">
            <h3 className="font-medium">{t('users.add')}</h3>
            <Field label={t('users.name')} htmlFor="user-name">
              <Input id="user-name" value={user.name} onChange={(e) => editUser({ name: e.target.value })} />
            </Field>
            <Field label={t('users.role')} htmlFor="user-role" help={t(`users.roleHelp.${user.role}`)}>
              <NativeSelect id="user-role" value={user.role} onChange={(e) => editUser({ role: e.target.value })}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {t(`users.roles.${r}`)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label={t('common.labelOptional', { label: t('users.pin') })} htmlFor="user-pin" help={t('setup.pinHelp')}>
              <Input id="user-pin" type="password" inputMode="numeric" autoComplete="new-password" value={user.pin} onChange={(e) => editUser({ pin: e.target.value })} />
            </Field>
            <FormActions sticky={false}>
              <Button type="submit" size="lg" disabled={!user.name.trim() || userAdd.busy}>
                {t('common.add')}
              </Button>
            </FormActions>
            <ActionFeedback action={userAdd} />
          </form>
        ) : null}
      </Section>

      <Section title={t('farms.title')}>
        <FarmsSection />
      </Section>

      {manage || can('exports.run') ? (
        <Section title={t('backup.title')}>
          <BackupSection />
        </Section>
      ) : null}

      {manage ? (
      <Section title={t('settings.troubleshooting')}>
        <p className="text-sm">{t('settings.eventsCount', { count: events.length })}</p>
        <p className="text-sm text-muted-foreground">{t('settings.rebuildHelp')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            disabled={rebuild.busy}
            onClick={() =>
              void rebuild.run(async () => {
                store.rebuildProjections();
                return t('settings.rebuilt', { count: events.length });
              })
            }
          >
            {t('settings.rebuild')}
          </Button>
          <ActionFeedback action={rebuild} />
        </div>
      </Section>
      ) : null}

      <Section title={t('legal.title')}>
        <LegalLinks />
      </Section>

      {manage || syncServer ? (
        <Section title={t('removeFarm.title')}>
          <RemoveFarmSection />
        </Section>
      ) : null}
    </div>
  );
}
