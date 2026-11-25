// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { uuidv7 } from '@farm-register/core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Field, Notice, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { toLocalIso } from '@/data/time';
import { animalTitle } from '@/features/animals/display';
import { useGroups } from '@/shell/forms/pickers';

export function GroupsPage() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { projection, registry } = useFarm();
  const can = useCan();
  const groups = useGroups();
  const [name, setName] = useState('');
  const [error, setError] = useState(false);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const result = await store.appendEvents([{ type: 'core.subject_registered', occurred_at: toLocalIso(new Date()), subjects: [{ kind: 'group', id: uuidv7() }], payload: { name: name.trim() } }]);
    setError(!result.ok);
    if (result.ok) setName('');
  };

  return (
    <section className="space-y-6">
      <PageHeader
        title={t('groups.title')}
        actions={
          can('register.write') && groups.length ? (
            <Button asChild size="lg" className="h-11">
              <Link to="/record?type=core.group_assigned">{t('groups.move')}</Link>
            </Button>
          ) : null
        }
      />
      {error ? <Notice tone="error">{t('common.notAllowed')}</Notice> : null}
      {can('register.write') ? (
        <form onSubmit={create} className="flex max-w-xl items-end gap-2">
          <div className="flex-1">
            <Field label={t('groups.name')} htmlFor="group-name">
              <Input id="group-name" value={name} onChange={(e) => setName(e.target.value)} className="h-11 text-base" />
            </Field>
          </div>
          <Button type="submit" size="lg" className="h-11" disabled={!name.trim()}>
            {t('groups.create')}
          </Button>
        </form>
      ) : null}

      {groups.length === 0 ? <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">{t('groups.empty')}</p> : null}
      <ul className="space-y-3">
        {groups.map((g) => (
          <li key={g.id} className="rounded-lg border p-4">
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
                <span className="text-lg font-semibold">{g.name}</span>
                <span className="text-sm text-muted-foreground">{t('groups.members', { count: g.member_ids.length })}</span>
              </summary>
              <ul className="mt-2 flex flex-wrap gap-2">
                {g.member_ids.map((id) => {
                  const a = projection?.subjects.get(id);
                  return a?.kind === 'animal' ? (
                    <li key={id}>
                      <Link to={`/animals/${id}`} className="inline-block rounded border px-3 py-2 text-sm hover:bg-secondary">
                        {animalTitle(a, registry)}
                      </Link>
                    </li>
                  ) : null;
                })}
              </ul>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
