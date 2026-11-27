// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** The "Create a group" form, on the Groups page and in the "New" dialog of a group picker. */
import { uuidv7 } from '@farm-register/core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, FormActions, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFarmStore } from '@/data/farm-context';
import { toLocalIso } from '@/data/time';

export function GroupForm({ onSaved, onChange, idPrefix = 'group', stacked = false }: { onSaved: (id: string, name: string) => void; onChange?: () => void; idPrefix?: string; stacked?: boolean }) {
  const { t } = useTranslation();
  const store = useFarmStore();
  const [name, setName] = useState('');
  const [failed, setFailed] = useState(false);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    // In a dialog over an event form: the dialog is portalled, but React still bubbles the submit to the outer form.
    e.stopPropagation();
    const trimmed = name.trim();
    if (!trimmed) return;
    const id = uuidv7();
    const result = await store.appendEvents([{ type: 'core.subject_registered', occurred_at: toLocalIso(new Date()), subjects: [{ kind: 'group', id }], payload: { name: trimmed } }]);
    if (!result.ok) return setFailed(true);
    setName('');
    setFailed(false);
    onSaved(id, trimmed);
  };

  const field = (
    <Field label={t('groups.name')} htmlFor={`${idPrefix}-name`}>
      <Input
        id={`${idPrefix}-name`}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setFailed(false);
          onChange?.();
        }}
      />
    </Field>
  );
  const error = failed ? <Notice tone="error">{t('common.notAllowed')}</Notice> : null;

  // In a dialog: the name on its own line and a big Save below, as in the other forms.
  if (stacked)
    return (
      <form onSubmit={create} className="space-y-4">
        {error}
        {field}
        <FormActions sticky={false}>
          <Button type="submit" size="lg" disabled={!name.trim()}>
            {t('common.save')}
          </Button>
        </FormActions>
      </form>
    );

  return (
    <form onSubmit={create} className="space-y-2">
      {error}
      <div className="flex items-end gap-2">
        <div className="flex-1">{field}</div>
        <Button type="submit" disabled={!name.trim()}>
          {t('groups.create')}
        </Button>
      </div>
    </form>
  );
}
