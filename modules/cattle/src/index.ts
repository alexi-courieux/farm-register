// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Built-in `cattle` species module. Declarative only: it uses nothing but the public
 * module-sdk contract, exactly as a third-party plugin would.
 */
import { defineModule, MODULE_API_VERSION } from '@farm-register/module-sdk';

const BREEDS = [
  'prim_holstein', 'montbeliarde', 'normande', 'charolaise', 'limousine', 'blonde_aquitaine', 'salers', 'aubrac',
  'abondance', 'tarentaise', 'simmental', 'brune', 'jersiaise', 'parthenaise', 'gasconne', 'rouge_des_pres', 'cross', 'other',
];

const NAMES_EN: Record<string, string> = {
  prim_holstein: "Prim'Holstein", montbeliarde: 'Montbéliarde', normande: 'Normande', charolaise: 'Charolais', limousine: 'Limousin',
  blonde_aquitaine: "Blonde d'Aquitaine", salers: 'Salers', aubrac: 'Aubrac', abondance: 'Abondance', tarentaise: 'Tarentaise',
  simmental: 'Simmental', brune: 'Brown Swiss', jersiaise: 'Jersey', parthenaise: 'Parthenaise', gasconne: 'Gascon',
  rouge_des_pres: 'Rouge des Prés', cross: 'Crossbred', other: 'Other',
};
const NAMES_FR: Record<string, string> = {
  ...NAMES_EN, charolaise: 'Charolaise', limousine: 'Limousine', simmental: 'Simmental française', brune: 'Brune',
  jersiaise: 'Jersiaise', gasconne: 'Gasconne', cross: 'Croisée', other: 'Autre',
};
const breedStrings = (names: Record<string, string>) => Object.fromEntries(BREEDS.map((id) => [`breed.${id}`, names[id] ?? id]));

export const cattleModule = defineModule({
  id: 'cattle',
  version: '0.1.0',
  apiVersion: MODULE_API_VERSION,
  name: 'module.name',
  reads: ['core.birth'],
  species: [
    {
      id: 'cattle',
      name: 'species.cattle',
      // About 283 days (9 months and a bit) is the usual figure for cattle.
      gestationDays: 283,
      newborn: 'newborn',
      breeds: BREEDS.map((id) => ({ id, name: `breed.${id}`, ...(id === 'cross' ? { crossbred: true } : {}) })),
    },
  ],
  projections: [
    {
      // One record per cow: calvings and calves born (stillborn included).
      id: 'calving_summary',
      on: ['core.birth'],
      record: { kind: 'calving_summary', key: { path: 'payload.dam_id' } },
      species: ['cattle'],
      ops: [
        { op: 'count', field: 'calvings' },
        { op: 'sum', field: 'calves_born', value: { path: 'payload.offspring.length' } },
        { op: 'set', field: 'last_calving_at', value: { path: 'occurred_at' } },
      ],
    },
  ],
  contributions: {
    animalPanels: [
      {
        id: 'calving',
        title: 'panel.calving',
        record: { kind: 'calving_summary' },
        species: ['cattle'],
        fields: [
          { field: 'calvings', label: 'field.calvings', format: 'number' },
          { field: 'calves_born', label: 'field.calves_born', format: 'number' },
          { field: 'last_calving_at', label: 'field.last_calving_at', format: 'date' },
        ],
      },
    ],
  },
  i18n: {
    en: {
      'module.name': 'Cattle',
      'species.cattle': 'Cattle',
      newborn: 'Calf {{n}}',
      'panel.calving': 'Calving',
      'field.calvings': 'Calvings',
      'field.calves_born': 'Calves born',
      'field.last_calving_at': 'Last calving',
      ...breedStrings(NAMES_EN),
    },
    fr: {
      'module.name': 'Bovins',
      'species.cattle': 'Bovin',
      newborn: 'Veau {{n}}',
      'panel.calving': 'Vêlages',
      'field.calvings': 'Vêlages',
      'field.calves_born': 'Veaux nés',
      'field.last_calving_at': 'Dernier vêlage',
      ...breedStrings(NAMES_FR),
    },
  },
});

export default cattleModule;
