// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Built-in `fr` country module: official identifier formats and register rules
 * for France. Every rule cites its source; see docs/regulations/fr/ for the
 * details, what is legal requirement vs guidance, and what still needs checking
 * with a farmer or vet. Declarative only, like a third-party plugin.
 */
import { defineModule, MODULE_API_VERSION } from '@farm-register/module-sdk';

const SOURCE_CATTLE = 'https://idele.fr/fileadmin/medias/Images/ITA-identification/Plaquette_RFID_bovine_bd.pdf';
const SOURCE_GOATS = 'https://tarn.gouv.fr/contenu/telechargement/12153/121174/file/plaquetteidentificationcaprine.pdf';
const SOURCE_REGISTER = 'docs/regulations/fr/register.md';

export const frModule = defineModule({
  id: 'fr',
  version: '0.1.0',
  apiVersion: MODULE_API_VERSION,
  name: 'module.name',
  identifiers: [
    {
      // FR + 10 digits; the first two are the département of birth. The electronic
      // tag holds the same number on 12 positions (two leading zeros), after 250.
      country: 'FR',
      species: ['cattle'],
      scheme: 'national_id',
      prefix: 'FR',
      pattern: '^FR\\d{10}$',
      description: 'id.cattle',
      workNumberDigits: 4,
      eid: { countryNumeric: '250', digits: 12 },
      source: SOURCE_CATTLE,
    },
    {
      // Since July 2005: FR + 6-digit marking code (from the EdE) + 5-digit order number.
      // Electronic: 250 + the 11 digits padded to 12 with a leading zero.
      country: 'FR',
      species: ['goat'],
      scheme: 'national_id',
      prefix: 'FR',
      pattern: '^FR\\d{11}$',
      description: 'id.goat',
      workNumberDigits: 5,
      eid: { countryNumeric: '250', digits: 12 },
      source: SOURCE_GOATS,
    },
    {
      // Born before July 2005 (salmon tags): FR + 8-digit EdE number + 4- or 5-digit order number.
      country: 'FR',
      species: ['goat'],
      scheme: 'national_id',
      prefix: 'FR',
      pattern: '^FR\\d{12,13}$',
      description: 'id.goat_legacy',
      legacy: true,
      source: SOURCE_GOATS,
    },
  ],
  requirements: [
    {
      // To verify with a farmer or vet (docs/regulations/fr/register.md): the register
      // records the origin or destination of every movement.
      eventType: 'core.movement',
      require: ['party_id'],
      severity: 'warning',
      message: 'requirement.movement_party',
      source: SOURCE_REGISTER,
    },
    {
      eventType: 'core.exit',
      when: { field: 'cause', in: ['sale', 'slaughter'] },
      require: ['party_id'],
      severity: 'warning',
      message: 'requirement.exit_party',
      source: SOURCE_REGISTER,
    },
  ],
  i18n: {
    en: {
      'module.name': 'France',
      'id.cattle': 'French cattle ID: FR followed by 10 digits',
      'id.goat': 'French goat ID: FR followed by 11 digits',
      'id.goat_legacy': 'French goat ID, tagged before July 2005',
      'requirement.movement_party': 'The French register records where animals come from or go to.',
      'requirement.exit_party': 'The French register records the buyer or slaughterhouse.',
    },
    fr: {
      'module.name': 'France',
      'id.cattle': 'Numéro national bovin : FR suivi de 10 chiffres',
      'id.goat': 'Numéro national caprin : FR suivi de 11 chiffres',
      'id.goat_legacy': 'Numéro national caprin, identifié avant juillet 2005',
      'requirement.movement_party': "Le registre d'élevage indique la provenance ou la destination des animaux.",
      'requirement.exit_party': "Le registre d'élevage indique l'acheteur ou l'abattoir.",
    },
  },
});

export default frModule;
