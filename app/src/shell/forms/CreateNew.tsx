// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * "New" next to a picker: create the missing contact, group or prescription over the
 * form being filled in (nothing typed is lost), then come back with it picked.
 */
import { Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useCan, useFarm } from '@/data/farm-context';
import { GroupForm } from '@/features/groups/GroupForm';
import { PartyForm } from '@/features/parties/PartyForm';
import { EventForm } from './EventForm';

function useCanRecord(type: string): boolean {
  const { registry } = useFarm();
  const can = useCan();
  const scope = registry?.eventType(type)?.scope;
  return !!scope && can(scope.scope);
}

/** The picker with a "New" button beside it, and the dialog it opens. */
function WithNew({ type, title, buttonName, picker, children }: { type: string; title: string; buttonName: string; picker: ReactNode; children: (done: (name: string) => void) => ReactNode }) {
  const { t } = useTranslation();
  const allowed = useCanRecord(type);
  const [open, setOpen] = useState(false);
  // Something typed in the dialog: a stray tap on the overlay or Back mustn't throw it away.
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState('');
  const [confirm, confirmDialog] = useConfirm();
  if (!allowed) return <>{picker}</>;

  const show = (next: boolean) => {
    setOpen(next);
    if (next) setSaved('');
    setDirty(false);
  };
  const close = async () => {
    if (!dirty || (await confirm({ title: t('picker.discardTitle'), action: t('picker.discard'), destructive: true }))) show(false);
  };

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-[min(100%,12rem)] flex-1">{picker}</div>
        <Button type="button" variant="outline" className="shrink-0" onClick={() => show(true)} aria-label={buttonName}>
          <Plus aria-hidden="true" />
          {t('picker.new')}
        </Button>
      </div>
      <p className="text-sm font-medium text-success" aria-live="polite">
        {saved ? t('picker.created', { name: saved }) : ''}
      </p>
      <Dialog open={open} onOpenChange={(next) => (next ? show(true) : void close())}>
        {/* Full screen on a phone: the form gets the whole width and scrolls under the keyboard. */}
        <DialogContent className="max-sm:h-dvh max-sm:max-h-none max-sm:max-w-none max-sm:content-start max-sm:rounded-none max-sm:p-4 max-sm:pt-[calc(1rem+var(--safe-top))] max-sm:pb-[calc(1rem+var(--safe-bottom))]">
          <DialogHeader className="text-left">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{t('picker.newHelp')}</DialogDescription>
          </DialogHeader>
          <div onChangeCapture={() => setDirty(true)}>
            {open
              ? children((name) => {
                  show(false);
                  setSaved(name);
                })
              : null}
          </div>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </div>
  );
}

export function WithNewParty({ field, picker, roles, onCreated }: { field: string; picker: ReactNode; roles?: readonly string[]; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <WithNew type="core.party_registered" title={t('parties.create')} buttonName={t('picker.newContactFor', { field })} picker={picker}>
      {(done) => (
        <PartyForm
          idPrefix="new-party"
          compact
          initialRoles={roles?.slice(0, 1)}
          onSaved={(id, name) => {
            onCreated(id);
            done(name);
          }}
        />
      )}
    </WithNew>
  );
}

export function WithNewGroup({ field, picker, onCreated }: { field: string; picker: ReactNode; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <WithNew type="core.subject_registered" title={t('groups.create')} buttonName={t('picker.newGroupFor', { field })} picker={picker}>
      {(done) => (
        <GroupForm
          idPrefix="new-group"
          stacked
          onSaved={(id, name) => {
            onCreated(id);
            done(name);
          }}
        />
      )}
    </WithNew>
  );
}

export function WithNewPrescription({ picker, onCreated }: { picker: ReactNode; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <WithNew type="core.prescription" title={t('picker.newPrescription')} buttonName={t('picker.newPrescription')} picker={picker}>
      {(done) => (
        <EventForm
          type="core.prescription"
          inDialog
          onDone={(result) => {
            const event = result.events[0];
            if (event) onCreated(event.id);
            done(t('picker.prescriptionName', { name: String(event?.payload['prescriber_name'] ?? '') }));
          }}
        />
      )}
    </WithNew>
  );
}
