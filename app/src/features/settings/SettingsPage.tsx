// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ROLES } from '@farm-register/core';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckboxRow, Field, NativeSelect, Notice, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { BUILT_IN_MODULES, COUNTRY_MODULES, PRODUCTION_MODULES, SPECIES_MODULES } from '@/data/modules';
import { moduleNamespace } from '@/i18n/modules';
import { LanguageSwitch } from '@/shell/LanguageSwitch';
import { FarmsSection, ProfileAccountButton, SyncSection } from '@/features/sync/SyncSection';
import { BackupSection } from './Backup';
import { RemoveFarmSection } from './RemoveFarm';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg border p-4">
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
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string }>();

  const moduleName = (id: string) => t('module.name', { ns: moduleNamespace(id), defaultValue: id });

  const saveFarm = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await store.updateFarm({ name: farmForm.name.trim(), holding_number: farmForm.holding.trim() || undefined, address: farmForm.address.trim() || undefined, holder: farmForm.holder.trim() || undefined });
      setMessage({ tone: 'success', text: t('common.saved') });
    } catch (err) {
      setMessage({ tone: 'error', text: t('common.error', { message: err instanceof Error ? err.message : String(err) }) });
    }
  };

  const toggle = async (id: string, on: boolean) => {
    const result = await store.setModuleEnabled(id, on);
    setMessage(result.ok ? undefined : { tone: 'error', text: result.error ?? '' });
  };

  const addUser = async (e: FormEvent) => {
    e.preventDefault();
    await store.addUser({ name: user.name, role: user.role, ...(user.pin ? { pin: user.pin } : {}) });
    setUser({ name: '', role: 'employee', pin: '' });
  };

  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title={t('settings.title')} actions={<LanguageSwitch />} />
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

      {manage ? (
        <Section title={t('settings.farm')}>
          <form onSubmit={saveFarm} className="space-y-3">
            <Field label={t('setup.farmName')} htmlFor="farm-name">
              <Input id="farm-name" value={farmForm.name} onChange={(e) => setFarmForm({ ...farmForm, name: e.target.value })} className="h-11 text-base" />
            </Field>
            <Field label={t('setup.holdingNumber')} htmlFor="farm-holding">
              <Input id="farm-holding" value={farmForm.holding} onChange={(e) => setFarmForm({ ...farmForm, holding: e.target.value })} className="h-11 text-base" />
            </Field>
            <Field label={t('settings.address')} htmlFor="farm-address" help={t('settings.addressHelp')}>
              <Textarea id="farm-address" value={farmForm.address} rows={2} onChange={(e) => setFarmForm({ ...farmForm, address: e.target.value })} className="text-base" />
            </Field>
            <Field label={t('settings.holder')} htmlFor="farm-holder">
              <Input id="farm-holder" value={farmForm.holder} onChange={(e) => setFarmForm({ ...farmForm, holder: e.target.value })} className="h-11 text-base" />
            </Field>
            <Button type="submit" className="h-11">
              {t('common.save')}
            </Button>
          </form>
        </Section>
      ) : null}

      {manage ? (
        <Section title={t('settings.modules')}>
          <p className="text-sm text-muted-foreground">{t('settings.modulesHelp')}</p>
          {[...SPECIES_MODULES, ...COUNTRY_MODULES, ...PRODUCTION_MODULES]
            .filter((id) => BUILT_IN_MODULES.some((m) => m.id === id))
            .map((id) => (
              <CheckboxRow key={id} label={moduleName(id)} checked={enabledModules.includes(id)} onChange={(on) => void toggle(id, on)} />
            ))}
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
              <Input id="user-name" value={user.name} onChange={(e) => setUser({ ...user, name: e.target.value })} className="h-11 text-base" />
            </Field>
            <Field label={t('users.role')} htmlFor="user-role" help={t(`users.roleHelp.${user.role}`)}>
              <NativeSelect id="user-role" value={user.role} onChange={(e) => setUser({ ...user, role: e.target.value })}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {t(`users.roles.${r}`)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label={t('common.labelOptional', { label: t('users.pin') })} htmlFor="user-pin" help={t('setup.pinHelp')}>
              <Input id="user-pin" type="password" inputMode="numeric" autoComplete="new-password" value={user.pin} onChange={(e) => setUser({ ...user, pin: e.target.value })} className="h-11 text-base" />
            </Field>
            <Button type="submit" className="h-11" disabled={!user.name.trim()}>
              {t('common.add')}
            </Button>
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
        <Button
          variant="outline"
          className="h-11"
          onClick={() => {
            store.rebuildProjections();
            setMessage({ tone: 'success', text: t('settings.rebuilt', { count: events.length }) });
          }}
        >
          {t('settings.rebuild')}
        </Button>
      </Section>
      ) : null}

      {manage || syncServer ? (
        <Section title={t('removeFarm.title')}>
          <RemoveFarmSection />
        </Section>
      ) : null}
    </div>
  );
}
