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
      breeds: BREEDS.map((id) => ({ id, name: `breed.${id}` })),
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
  i18n: {
    en: {
      'module.name': 'Goats',
      'species.goat': 'Goat',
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
      'species.goat': 'Chèvre',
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
