// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Built-in `dairy` production module (roadmap Phase 7): milk recorded per animal or per group
 * and milking, lactations, and a warning for milk sent to the tank from an animal under milk
 * withdrawal. Declarative, through the public module-sdk contract; its lactation-curve tab is
 * sandboxed plugin code (`ui/curve.ts`), run like a third-party plugin's.
 */
import { defineModule, MODULE_API_VERSION } from '@farm-register/module-sdk';

const MILKINGS = ['morning', 'evening', 'day'] as const;
const DESTINATIONS = ['tank', 'discarded', 'young', 'farm'] as const;

export const dairyModule = defineModule({
  id: 'dairy',
  version: '0.1.0',
  apiVersion: MODULE_API_VERSION,
  name: 'module.name',
  // A birth starts the dam's lactation; drying off ends it.
  reads: ['core.birth', 'core.drying_off'],
  // The lactation curve's code may read the module's own events and records, and show a message.
  permissions: ['events.read', 'records.query', 'subjects.read', 'ui.toast', 'ui.navigate'],
  events: {
    'dairy.milk_recorded': {
      schemaVersion: 1,
      scope: 'production.write',
      // One animal, or a group milked together (the volume is the group's).
      subjects: { kinds: { animal: { max: 1 }, group: { max: 1 } }, min: 1, max: 1 },
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['milking', 'volume_l', 'destination'],
        properties: {
          milking: { type: 'string', enum: MILKINGS },
          volume_l: { type: 'number', exclusiveMinimum: 0, maximum: 5000 },
          destination: { type: 'string', enum: DESTINATIONS },
          animal_count: { type: 'integer', minimum: 1, maximum: 10000, description: 'For a group: how many animals were milked.' },
          note: { type: 'string', maxLength: 500 },
        },
      },
    },
    'dairy.lactation_started': {
      schemaVersion: 1,
      scope: 'production.write',
      subjects: { kinds: { animal: { min: 1 } } },
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          lactation_number: { type: 'integer', minimum: 1, maximum: 30 },
        },
      },
    },
  },
  uiSchemas: {
    'dairy.milk_recorded': {
      order: ['milking', 'volume_l', 'destination', 'animal_count', 'note'],
      fields: { milking: { widget: 'toggle' }, destination: { widget: 'toggle' }, animal_count: { subjectKind: 'group' }, note: { widget: 'textarea' } },
      // One animal after another: keep the milking and destination, empty the litres.
      clearOnNext: ['volume_l', 'note', 'animal_count'],
      forSex: 'female',
      frequent: true,
      icon: 'milk',
    },
    'dairy.lactation_started': { forSex: 'female', icon: 'drop' },
  },
  // Milk from an animal under milk withdrawal must not go to the tank (the treatment's
  // withdrawal end date, recorded with it).
  stateChecks: [
    { eventType: 'dairy.milk_recorded', untilDate: 'withdrawal.milk_until', severity: 'warning', message: 'warning.milk_withdrawal', when: { field: 'destination', in: ['tank'] } },
  ],
  projections: [
    {
      id: 'milk',
      on: ['dairy.milk_recorded'],
      record: { kind: 'milk', key: 'subject' },
      ops: [
        { op: 'count', field: 'milkings' },
        { op: 'sum', field: 'total_l', value: { path: 'payload.volume_l' } },
        { op: 'max', field: 'best_l', value: { path: 'payload.volume_l' } },
        { op: 'set', field: 'last_l', value: { path: 'payload.volume_l' } },
        { op: 'set', field: 'last_milked_at', value: { path: 'occurred_at' } },
      ],
    },
    {
      // An animal bought in milk, or a lactation started without a birth recorded here.
      id: 'lactation_start',
      on: ['dairy.lactation_started'],
      record: { kind: 'lactation', key: 'subject', subjectKind: 'animal' },
      ops: [
        { op: 'set', field: 'started_at', value: { path: 'occurred_at' } },
        { op: 'set', field: 'lactation_number', value: { path: 'payload.lactation_number' } },
        { op: 'set', field: 'status', value: { literal: 'in_milk' } },
        { op: 'set', field: 'dried_off_at', value: { literal: null } },
        { op: 'set', field: 'lactation_l', value: { literal: 0 } },
      ],
    },
    {
      // A kidding or calving starts the dam's lactation.
      id: 'lactation_birth',
      on: ['core.birth'],
      record: { kind: 'lactation', key: { path: 'payload.dam_id' } },
      ops: [
        { op: 'set', field: 'started_at', value: { path: 'occurred_at' } },
        { op: 'count', field: 'lactation_number' },
        { op: 'set', field: 'status', value: { literal: 'in_milk' } },
        { op: 'set', field: 'dried_off_at', value: { literal: null } },
        { op: 'set', field: 'lactation_l', value: { literal: 0 } },
      ],
    },
    {
      id: 'lactation_milk',
      on: ['dairy.milk_recorded'],
      record: { kind: 'lactation', key: 'subject', subjectKind: 'animal' },
      ops: [{ op: 'sum', field: 'lactation_l', value: { path: 'payload.volume_l' } }],
    },
    {
      id: 'lactation_end',
      on: ['core.drying_off'],
      record: { kind: 'lactation', key: 'subject', subjectKind: 'animal' },
      ops: [
        { op: 'set', field: 'dried_off_at', value: { path: 'occurred_at' } },
        { op: 'set', field: 'status', value: { literal: 'dry' } },
      ],
    },
  ],
  contributions: {
    animalPanels: [
      {
        id: 'milk',
        title: 'panel.milk',
        record: { kind: 'milk' },
        fields: [
          { field: 'last_l', label: 'field.last_l', format: 'number' },
          { field: 'last_milked_at', label: 'field.last_milked_at', format: 'datetime' },
          { field: 'best_l', label: 'field.best_l', format: 'number' },
          { field: 'total_l', label: 'field.total_l', format: 'number' },
          { field: 'milkings', label: 'field.milkings', format: 'number' },
        ],
      },
      {
        id: 'lactation',
        title: 'panel.lactation',
        record: { kind: 'lactation' },
        fields: [
          { field: 'status', label: 'field.status', format: 'enum' },
          { field: 'started_at', label: 'field.started_at', format: 'date' },
          { field: 'lactation_l', label: 'field.lactation_l', format: 'number' },
          { field: 'lactation_number', label: 'field.lactation_number', format: 'number' },
          { field: 'dried_off_at', label: 'field.dried_off_at', format: 'date' },
        ],
      },
    ],
    navTabs: [
      {
        id: 'milk',
        title: 'tab.milk',
        icon: 'milk',
        record: { kind: 'milk' },
        columns: [
          { field: 'last_l', label: 'field.last_l', format: 'number' },
          { field: 'last_milked_at', label: 'field.last_milked_at', format: 'datetime' },
          { field: 'best_l', label: 'field.best_l', format: 'number' },
          { field: 'total_l', label: 'field.total_l', format: 'number' },
        ],
      },
    ],
    codeTabs: [{ id: 'curve', title: 'tab.curve', entry: 'curve', icon: 'chart' }],
  },
  i18n: {
    en: {
      'module.name': 'Dairy',
      'event.milk_recorded': 'Milk',
      'event.lactation_started': 'Start of lactation',
      'field.milking': 'Milking',
      'field.volume_l': 'Milk (litres)',
      'field.destination': 'Milk goes to',
      'field.animal_count': 'Animals milked',
      'field.note': 'Note',
      'field.lactation_number': 'Lactation no.',
      'enum.milking.morning': 'Morning',
      'enum.milking.evening': 'Evening',
      'enum.milking.day': 'Both milkings',
      'enum.destination.tank': 'Tank (sold or processed)',
      'enum.destination.discarded': 'Kept out / discarded',
      'enum.destination.young': 'Kids or calves',
      'enum.destination.farm': 'Used on the farm',
      'warning.milk_withdrawal': 'Milk withdrawal until {{date}}: this milk must not go to the tank. If it already has, correct the entry and talk to your dairy or your vet.',
      'warning.milk_withdrawal_now': 'Milk withdrawal until {{date}} for {{animals}}: keep this milk out of the tank.',
      'field.status': 'Status',
      'enum.status.in_milk': 'In milk',
      'enum.status.dry': 'Dry',
      'field.lactation_l': 'This lactation (L)',
      'panel.milk': 'Milk',
      'panel.lactation': 'Lactation',
      'field.last_l': 'Last milking (L)',
      'field.last_milked_at': 'Last milked',
      'field.best_l': 'Best milking (L)',
      'field.total_l': 'Total recorded (L)',
      'field.milkings': 'Milkings recorded',
      'field.started_at': 'Lactation started on',
      'field.dried_off_at': 'Dried off on',
      'tab.milk': 'Milk',
      'tab.curve': 'Lactation curve',
    },
    fr: {
      'module.name': 'Lait',
      'event.milk_recorded': 'Lait trait',
      'event.lactation_started': 'Début de lactation',
      'field.milking': 'Traite',
      'field.volume_l': 'Lait (litres)',
      'field.destination': 'Destination du lait',
      'field.animal_count': 'Animaux traits',
      'field.note': 'Remarque',
      'field.lactation_number': 'N° de lactation',
      'enum.milking.morning': 'Matin',
      'enum.milking.evening': 'Soir',
      'enum.milking.day': 'Les deux traites',
      'enum.destination.tank': 'Tank (livré à la laiterie ou transformé)',
      'enum.destination.discarded': 'Écarté / jeté',
      'enum.destination.young': 'Chevreaux ou veaux',
      'enum.destination.farm': 'Consommé à la ferme',
      'warning.milk_withdrawal': "Délai d'attente lait jusqu'au {{date}} : ce lait ne doit pas aller au tank. S'il y est déjà, corrigez l'enregistrement et voyez avec votre laiterie ou votre vétérinaire.",
      'warning.milk_withdrawal_now': "Délai d'attente lait jusqu'au {{date}} pour {{animals}} : écartez ce lait du tank.",
      'field.status': 'État',
      'enum.status.in_milk': 'En lactation',
      'enum.status.dry': 'Tarie',
      'field.lactation_l': 'Cette lactation (L)',
      'panel.milk': 'Lait',
      'panel.lactation': 'Lactation',
      'field.last_l': 'Dernière traite (L)',
      'field.last_milked_at': 'Dernière traite le',
      'field.best_l': 'Meilleure traite (L)',
      'field.total_l': 'Total enregistré (L)',
      'field.milkings': 'Traites enregistrées',
      'field.started_at': 'Début de lactation le',
      'field.dried_off_at': 'Tarie le',
      'tab.milk': 'Lait',
      'tab.curve': 'Courbe de lactation',
    },
  },
});

export default dairyModule;
