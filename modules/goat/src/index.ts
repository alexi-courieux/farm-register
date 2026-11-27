// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Built-in `goat` species module. Declarative only: it uses nothing but the public
 * module-sdk contract, exactly as a third-party plugin would.
 */
import { defineModule, MODULE_API_VERSION } from '@farm-register/module-sdk';

const BREEDS = ['alpine', 'saanen', 'poitevine', 'rove', 'pyreneenne', 'corse', 'provencale', 'lorraine', 'fosses', 'massif_central', 'angora', 'boer', 'creole', 'cross', 'other'];

export const goatModule = defineModule({
  id: 'goat',
  version: '0.1.0',
  apiVersion: MODULE_API_VERSION,
  name: 'module.name',
  reads: ['core.birth'],
  species: [
    {
      id: 'goat',
      name: 'species.goat',
      // About 150 days (5 months) is the usual figure for goats.
      gestationDays: 150,
      newborn: 'newborn',
      breeds: BREEDS.map((id) => ({ id, name: `breed.${id}`, ...(id === 'cross' ? { crossbred: true } : {}) })),
    },
  ],
  projections: [
    {
      // One record per doe: kiddings, kids born (stillborn included) and the largest litter.
      id: 'kidding_summary',
      on: ['core.birth'],
      record: { kind: 'kidding_summary', key: { path: 'payload.dam_id' } },
      species: ['goat'],
      ops: [
        { op: 'count', field: 'kiddings' },
        { op: 'sum', field: 'kids_born', value: { path: 'payload.offspring.length' } },
        { op: 'max', field: 'largest_litter', value: { path: 'payload.offspring.length' } },
        { op: 'set', field: 'last_kidding_at', value: { path: 'occurred_at' } },
      ],
    },
  ],
  reminders: [
    {
      // Common practice for dairy kids is weaning at about 8 weeks; this is a prompt, not a rule.
      id: 'weaning',
      title: 'reminder.weaning',
      from: { animal: 'birth_date' },
      offsetDays: 56,
      window: { before: 7, after: 28 },
      species: ['goat'],
      where: [{ path: 'weaned_at', exists: false }],
      scope: 'register.write',
      // A kidding season's weanings: one row, recorded at once.
      group: { title: 'reminder.group.weaning', record: 'core.weaning' },
    },
  ],
  contributions: {
    animalPanels: [
      {
        id: 'kidding',
        title: 'panel.kidding',
        record: { kind: 'kidding_summary' },
        species: ['goat'],
        fields: [
          { field: 'kiddings', label: 'field.kiddings', format: 'number' },
          { field: 'kids_born', label: 'field.kids_born', format: 'number' },
          { field: 'largest_litter', label: 'field.largest_litter', format: 'number' },
          { field: 'last_kidding_at', label: 'field.last_kidding_at', format: 'date' },
        ],
      },
    ],
  },
  i18n: {
    en: {
      'module.name': 'Goats',
      'panel.kidding': 'Kidding',
      'field.kiddings': 'Kiddings',
      'field.kids_born': 'Kids born',
      'field.largest_litter': 'Largest litter',
      'field.last_kidding_at': 'Last kidding',
      'species.goat': 'Goat',
      'reminder.weaning': 'Wean {{animal}} (8 weeks old on {{date}})',
      'reminder.group.weaning_one': 'Wean {{count}} kid',
      'reminder.group.weaning_other': 'Wean {{count}} kids',
      newborn: 'Kid {{n}}',
      'breed.alpine': 'Alpine',
      'breed.saanen': 'Saanen',
      'breed.poitevine': 'Poitevine',
      'breed.rove': 'Rove',
      'breed.pyreneenne': 'Pyrenean',
      'breed.corse': 'Corsican',
      'breed.provencale': 'Provençale',
      'breed.lorraine': 'Lorraine',
      'breed.fosses': 'Fossés',
      'breed.massif_central': 'Massif Central',
      'breed.angora': 'Angora',
      'breed.boer': 'Boer',
      'breed.creole': 'Creole',
      'breed.cross': 'Crossbred',
      'breed.other': 'Other',
    },
    fr: {
      'module.name': 'Caprins',
      'panel.kidding': 'Mises bas',
      'field.kiddings': 'Mises bas',
      'field.kids_born': 'Chevreaux nés',
      'field.largest_litter': 'Plus grande portée',
      'field.last_kidding_at': 'Dernière mise bas',
      'species.goat': 'Chèvre',
      'reminder.weaning': 'Sevrer {{animal}} (8 semaines le {{date}})',
      'reminder.group.weaning_one': 'Sevrer {{count}} chevreau',
      'reminder.group.weaning_other': 'Sevrer {{count}} chevreaux',
      newborn: 'Chevreau {{n}}',
      'breed.alpine': 'Alpine',
      'breed.saanen': 'Saanen',
      'breed.poitevine': 'Poitevine',
      'breed.rove': 'Rove',
      'breed.pyreneenne': 'Chèvre des Pyrénées',
      'breed.corse': 'Corse',
      'breed.provencale': 'Provençale',
      'breed.lorraine': 'Lorraine',
      'breed.fosses': 'Chèvre des Fossés',
      'breed.massif_central': 'Chèvre du Massif Central',
      'breed.angora': 'Angora',
      'breed.boer': 'Boer',
      'breed.creole': 'Créole',
      'breed.cross': 'Croisée',
      'breed.other': 'Autre',
    },
  },
});

export default goatModule;
