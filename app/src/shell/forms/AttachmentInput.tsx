// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Take a photo or pick a file (prescription, passport, delivery note). Saved on the device with the event. */
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

export function AttachmentInput({ files, onChange }: { files: File[]; onChange: (files: File[]) => void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">
        {t('common.attachments')}
      </label>
      <input
        id={id}
        type="file"
        accept="image/*,application/pdf"
        capture="environment"
        className="block w-full text-sm file:mr-3 file:h-11 file:rounded-md file:border-0 file:bg-secondary file:px-4 file:text-sm file:font-medium"
        onChange={(e) => {
          onChange([...files, ...Array.from(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      {files.length ? (
        <ul className="space-y-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 rounded border px-3 py-1 text-sm">
              <span className="truncate">{f.name}</span>
              <Button type="button" variant="ghost" size="sm" onClick={() => onChange(files.filter((_, j) => j !== i))}>
                {t('common.remove')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
