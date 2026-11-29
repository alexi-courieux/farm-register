// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Form hints for core event types. Modules provide theirs in their manifest (`uiSchemas`). */
import type { AppUiSchema } from './schema.ts';

export const CORE_UI: Readonly<Record<string, AppUiSchema>> = {
  // Used to correct a registration; new animals are registered on their own page.
  'core.subject_registered': {
    order: ['name', 'sex', 'birth_date', 'species', 'breed', 'origin', 'dam_id', 'sire_id'],
    fields: { species: { widget: 'species' }, breed: { widget: 'breed' }, sex: { widget: 'toggle' }, dam_id: { widget: 'animal' }, sire_id: { widget: 'animal' }, attributes: { widget: 'hidden' } },
  },
  'core.birth': { order: ['dam_id', 'sire_id', 'ease', 'offspring'], fields: { dam_id: { widget: 'animal' }, sire_id: { widget: 'animal' } } },
  'core.identification': { order: ['scheme', 'value', 'carrier', 'reason', 'replaces'], clearOnNext: ['value', 'replaces'] },
  'core.weighing': { clearOnNext: ['weight_kg'] },
  'core.group_assigned': { fields: { from_group_id: { widget: 'group' } } },
  'core.note': { fields: { text: { widget: 'textarea' } }, clearOnNext: ['text'] },
  'core.breeding': { order: ['method', 'sire_id', 'sire_ref', 'expected_due_date'], fields: { sire_id: { widget: 'animal' } } },
  'core.pregnancy_check': { order: ['result', 'foetus_count', 'method', 'expected_due_date'], fields: { result: { widget: 'toggle' } }, clearOnNext: ['result', 'foetus_count', 'expected_due_date'] },
  'core.treatment': {
    // From stock first, when a module keeps products: picking one fills in the medicine's name.
    order: ['product_ref', 'product_name', 'dose', 'dose_unit', 'route', 'reason', 'administered_by', 'prescription_id', 'duration_days', 'meat_withdrawal_until', 'milk_withdrawal_until'],
    fields: {
      product_ref: { widget: 'productRef', nameTo: 'product_name' },
      prescription_id: { widget: 'prescription' },
      reason: { widget: 'textarea' },
      meat_withdrawal_until: { widget: 'daysAfter' },
      milk_withdrawal_until: { widget: 'daysAfter' },
    },
    prefillFromLast: ['product_name', 'dose', 'dose_unit', 'route', 'administered_by', 'duration_days', 'meat_withdrawal_until', 'milk_withdrawal_until'],
  },
  'core.prescription': {
    // The vet from the contacts first: picking one fills in the name, which stays editable.
    order: ['prescriber_party_id', 'prescriber_name', 'prescription_number', 'issued_on', 'valid_until', 'items', 'notes'],
    fields: { prescriber_party_id: { widget: 'party', partyRoles: ['vet'], nameTo: 'prescriber_name' }, notes: { widget: 'textarea' } },
    // Usually written the day it is recorded: the form's date, changed only for an older one.
    followDate: ['issued_on'],
  },
  'core.vaccination': {
    order: ['product_ref', 'product_name', 'disease', 'dose', 'dose_unit', 'route', 'administered_by', 'prescription_id', 'next_due_on', 'meat_withdrawal_until', 'milk_withdrawal_until'],
    fields: { product_ref: { widget: 'productRef', nameTo: 'product_name' }, prescription_id: { widget: 'prescription' }, meat_withdrawal_until: { widget: 'daysAfter' }, milk_withdrawal_until: { widget: 'daysAfter' } },
    prefillFromLast: ['product_name', 'disease', 'dose', 'dose_unit', 'route', 'administered_by', 'meat_withdrawal_until', 'milk_withdrawal_until'],
  },
  'core.movement': {
    order: ['direction', 'reason', 'party_id', 'holding_number', 'transporter_party_id', 'document_number'],
    fields: { direction: { widget: 'toggle' }, party_id: { widget: 'party' }, transporter_party_id: { widget: 'party', partyRoles: ['transporter'] } },
    rememberLast: ['transporter_party_id'],
  },
  'core.exit': {
    order: ['cause', 'party_id', 'holding_number', 'carcass_party_id', 'document_number', 'transporter_party_id', 'reason'],
    fields: {
      // A breeder who once sold to the farm may buy from it too; "other" covers the rest.
      party_id: { widget: 'party', partyRoles: ['buyer', 'slaughterhouse', 'seller', 'other'] },
      carcass_party_id: { widget: 'party', partyRoles: ['rendering'] },
      transporter_party_id: { widget: 'party', partyRoles: ['transporter'] },
      reason: { widget: 'textarea' },
    },
    rememberLast: ['carcass_party_id', 'transporter_party_id'],
  },
};

/**
 * Text fields that offer what was typed before, in any entry (a medicine's name in a
 * treatment, a vaccination or a prescription's lines), most recent first.
 */
export const SUGGEST_FROM_PAST: ReadonlySet<string> = new Set(['product_name', 'disease', 'dose_unit', 'administered_by', 'prescriber_name', 'sire_ref']);

/** Core types recorded from the generic form. Registration, birth, contacts and corrections have their own screens. */
export const GENERIC_CORE_TYPES = [
  'core.weighing',
  'core.treatment',
  'core.vaccination',
  'core.prescription',
  'core.group_assigned',
  'core.group_left',
  'core.movement',
  'core.exit',
  'core.breeding',
  'core.pregnancy_check',
  'core.weaning',
  'core.drying_off',
  'core.identification',
  'core.note',
] as const;
