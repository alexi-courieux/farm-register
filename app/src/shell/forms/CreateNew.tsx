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
import { RegisterAnimalForm, type RegisterAnimalInitial } from '@/features/animals/RegisterAnimalForm';
import { EventForm } from './EventForm';

function useCanRecord(type: string): boolean {
  const { registry } = useFarm();
  const can = useCan();
  const scope = registry?.eventType(type)?.scope;
  return !!scope && can(scope.scope);
}

/**
 * The dialog a "New" opens, full screen on a phone. Something typed in it and a stray tap
 * on the overlay, Escape or Back: it asks before throwing that away.
 */
export function CreateDialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { t } = useTranslation();
  const [dirty, setDirty] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const close = async () => {
    if (!dirty || (await confirm({ title: t('picker.discardTitle'), action: t('picker.discard'), destructive: true }))) {
      setDirty(false);
      onClose();
    }
  };
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) void close();
        }}
      >
        <DialogContent className="max-sm:h-dvh max-sm:max-h-none max-sm:max-w-none max-sm:content-start max-sm:rounded-none max-sm:p-4 max-sm:pt-[calc(1rem+var(--safe-top))] max-sm:pb-[calc(1rem+var(--safe-bottom))]">
          <DialogHeader className="text-left">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{t('picker.newHelp')}</DialogDescription>
          </DialogHeader>
          <div onChangeCapture={() => setDirty(true)}>{open ? children : null}</div>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </>
  );
}

/** The picker with a "New" button beside it, and the dialog it opens. */
function WithNew({ type, title, buttonName, picker, children }: { type: string; title: string; buttonName: string; picker: ReactNode; children: (done: (name: string) => void) => ReactNode }) {
  const { t } = useTranslation();
  const allowed = useCanRecord(type);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState('');
  if (!allowed) return <>{picker}</>;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-[min(100%,12rem)] flex-1">{picker}</div>
        <Button
          type="button"
          variant="outline"
          className="shrink-0"
          aria-label={buttonName}
          onClick={() => {
            setSaved('');
            setOpen(true);
          }}
        >
          <Plus aria-hidden="true" />
          {t('picker.new')}
        </Button>
      </div>
      <p className="text-sm font-medium text-success" aria-live="polite">
        {saved ? t('picker.created', { name: saved }) : ''}
      </p>
      <CreateDialog open={open} onClose={() => setOpen(false)} title={title}>
        {children((name) => {
          setOpen(false);
          setSaved(name);
        })}
      </CreateDialog>
    </div>
  );
}

/** Register an animal that a search didn't find, with the number typed or read, then pick it. */
export function NewAnimalDialog({ open, onClose, initial, onSaved }: { open: boolean; onClose: () => void; initial: RegisterAnimalInitial; onSaved: (id: string, name: string) => void }) {
  const { t } = useTranslation();
  return (
    <CreateDialog open={open} onClose={onClose} title={t('animals.registerTitle')}>
      <RegisterAnimalForm
        inDialog
        initial={initial}
        onSaved={(id, name) => {
          onClose();
          onSaved(id, name);
        }}
      />
    </CreateDialog>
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

/** Opened from a treatment: the prescription starts with its animals and date. */
export function WithNewPrescription({ picker, onCreated, animalIds = [], date }: { picker: ReactNode; onCreated: (id: string) => void; animalIds?: string[]; date?: string }) {
  const { t } = useTranslation();
  return (
    <WithNew type="core.prescription" title={t('picker.newPrescription')} buttonName={t('picker.newPrescription')} picker={picker}>
      {(done) => (
        <EventForm
          type="core.prescription"
          inDialog
          initialAnimals={animalIds}
          initialDate={date}
          initialValues={date ? { issued_on: date } : {}}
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
