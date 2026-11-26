// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Human labels for species, breeds, event types, fields and enum values, from the app and module strings. */
import { namespaceOf } from '@farm-register/core';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useFarm } from '@/data/farm-context';
import { moduleNamespace } from '@/i18n/modules';

export interface Labels {
  species(id: string): string;
  breed(species: string, breed: string | undefined): string;
  eventType(type: string): string;
  field(type: string, field: string): string;
  /** With `type`, a module's own value labels come first (`enum.<field>.<value>` in its strings). */
  enumValue(field: string, value: string, type?: string): string;
  module(moduleId: string, key: string): string;
  user(id: string): string;
  date(value: string | undefined): string;
  /** A number in the user's format: "12,5" in French. */
  number(value: number): string;
  /** A weight in the user's number format: "42,5 kg" in French. */
  weight(kg: number): string;
}

export function useLabels(): Labels {
  const { t, i18n } = useTranslation();
  const { registry, authorNames } = useFarm();
  return useMemo(() => {
    const speciesModule = (species: string) => registry?.species.find((s) => s.id === species)?.moduleId;
    const fmt = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium' });
    const num = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 2 });
    const kg = new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'unit', unit: 'kilogram', maximumFractionDigits: 2 });
    return {
      species: (id) => {
        const m = speciesModule(id);
        return m ? t(`species.${id}`, { ns: moduleNamespace(m), defaultValue: id }) : id;
      },
      breed: (species, breed) => {
        if (!breed) return '';
        const m = speciesModule(species);
        return m ? t(`breed.${breed}`, { ns: moduleNamespace(m), defaultValue: breed }) : breed;
      },
      eventType: (type) => {
        const ns = namespaceOf(type);
        const name = type.slice(ns.length + 1);
        return ns === 'core' ? t(`events.core.${name}`, { defaultValue: name }) : t(`event.${name}`, { ns: moduleNamespace(ns), defaultValue: name });
      },
      field: (type, field) => {
        const ns = namespaceOf(type);
        return ns === 'core' ? t(`fields.${field}`, { defaultValue: field }) : t(`field.${field}`, { ns: moduleNamespace(ns), defaultValue: t(`fields.${field}`, { defaultValue: field }) });
      },
      enumValue: (field, value, type) => {
        const ns = type ? namespaceOf(type) : 'core';
        const core = t(`enum.${field}.${value}`, { defaultValue: value });
        return ns === 'core' ? core : t(`enum.${field}.${value}`, { ns: moduleNamespace(ns), defaultValue: core });
      },
      module: (moduleId, key) => t(key, { ns: moduleNamespace(moduleId), defaultValue: key }),
      user: (id) => authorNames[id] ?? t('common.unknownUser'),
      weight: (value) => kg.format(value),
      number: (value) => num.format(value),
      date: (value) => {
        if (!value) return '';
        const d = new Date(value.length === 10 ? `${value}T12:00:00` : value);
        return Number.isNaN(d.getTime()) ? value : fmt.format(d);
      },
    };
  }, [t, i18n.resolvedLanguage, registry, authorNames]);
}
