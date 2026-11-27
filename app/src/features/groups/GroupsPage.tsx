// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ArrowRightLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ActionFeedback, useAction } from '@/components/ActionFeedback';
import { PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { useCan, useFarm } from '@/data/farm-context';
import { animalTitle } from '@/features/animals/display';
import { GroupForm } from './GroupForm';
import { useGroups } from '@/shell/forms/pickers';

export function GroupsPage() {
  const { t } = useTranslation();
  const { projection, registry } = useFarm();
  const can = useCan();
  const groups = useGroups();
  const created = useAction();

  return (
    <section className="space-y-6">
      <PageHeader
        title={t('groups.title')}
        actions={
          can('register.write') && groups.length ? (
            <Button asChild>
              <Link to="/record?type=core.group_assigned">
                <ArrowRightLeft aria-hidden="true" />
                {t('groups.move')}
              </Link>
            </Button>
          ) : null
        }
      />
      {can('register.write') ? (
        <div className="max-w-xl">
          <GroupForm onSaved={(_, name) => created.done(t('groups.created', { name }))} onChange={() => created.reset()} />
          <ActionFeedback action={created} />
        </div>
      ) : null}

      {groups.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">{t('groups.empty')}</p> : null}
      <ul className="space-y-3">
        {groups.map((g) => (
          <li key={g.id} className="rounded-xl border bg-card p-4">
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
