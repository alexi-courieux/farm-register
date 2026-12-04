// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Full backup of the register (event log + attachments) and restoring or merging one. */
import { cn } from '@/lib/utils';
import { Upload } from 'lucide-react';
import { useState } from 'react';
import { useLabels } from '@/lib/labels';
import { useTranslation } from 'react-i18next';
import { Notice } from '@/components/form';
import { Button, buttonVariants } from '@/components/ui/button';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { ArchiveError } from '@/data/archive';
import { today } from '@/data/time';
import { downloadFile, fileName } from '@/lib/download';

export function ImportBackupInput({ onDone }: { onDone?: (text: string) => void }) {
  const { t } = useTranslation();
  const store = useFarmStore();
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string }>();
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-2">
      <label className={cn(buttonVariants({ variant: 'outline' }), 'w-fit cursor-pointer has-focus-visible:ring-[3px] has-focus-visible:ring-ring has-focus-visible:ring-offset-2')}>
        <Upload aria-hidden="true" />
          {busy ? t('backup.importing') : t('backup.import')}
        <input
          type="file"
          accept=".zip,application/zip"
          className="sr-only"
          disabled={busy}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setBusy(true);
            try {
              const r = await store.importBackup(new Uint8Array(await file.arrayBuffer()));
              const text = t('backup.imported', { added: r.added, skipped: r.skipped, attachments: r.attachments });
              setMessage({ tone: 'success', text });
              onDone?.(text);
            } catch (err) {
              const code = err instanceof ArchiveError ? err.code : 'not_a_backup';
              setMessage({ tone: 'error', text: t(`backup.errors.${code}`) });
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
    </div>
  );
}

const lastBackupKey = (farmId: string | undefined) => `farm-register.last-backup.${farmId ?? ''}`;
function readLastBackup(farmId: string | undefined): string | null {
  try {
    return localStorage.getItem(lastBackupKey(farmId));
  } catch {
    return null;
  }
}
function writeLastBackup(farmId: string | undefined, date: string): void {
  try {
    localStorage.setItem(lastBackupKey(farmId), date);
  } catch {
    // Private mode or blocked storage: the note is a convenience only.
  }
}

/** Downloads the farm's full backup (event log and attachments) as one .zip file. */
export function ExportBackupButton() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { farm } = useFarm();
  const [busy, setBusy] = useState(false);
  const labels = useLabels();
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [last, setLast] = useState(() => readLastBackup(farm?.id));
  return (
    <>
      {failed ? <Notice tone="error">{t('common.fileFailed')}</Notice> : null}
      {saved ? <Notice tone="success">{t('backup.saved', { file: saved })}</Notice> : null}
      <p className="text-sm text-muted-foreground">{last ? t('backup.last', { date: labels.date(last) }) : t('backup.never')}</p>
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setFailed(false);
          setSaved(null);
          try {
            const name = fileName(farm?.name, 'backup', today(), 'zip');
            await downloadFile(name, await store.exportBackup(), 'application/zip');
            setSaved(name);
            writeLastBackup(farm?.id, today());
            setLast(today());
          } catch (error) {
            console.error('Backup failed', error instanceof Error ? error.name : 'unknown');
            setFailed(true);
          } finally {
            setBusy(false);
          }
        }}
      >
        {t('backup.export')}
      </Button>
    </>
  );
}

export function BackupSection() {
  const { t } = useTranslation();
  const can = useCan();
  if (!can('exports.run') && !can('farm.settings')) return null;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t('backup.help')}</p>
      {can('exports.run') ? <ExportBackupButton /> : null}
      {can('farm.settings') ? (
        <>
          <p className="text-sm text-muted-foreground">{t('backup.importHelp')}</p>
          <ImportBackupInput />
        </>
      ) : null}
    </div>
  );
}
