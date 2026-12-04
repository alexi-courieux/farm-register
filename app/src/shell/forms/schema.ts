// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Turns an event type's payload schema + UI hints into form fields, and form values back into a payload. */
import { DEFS_SCHEMA, type EventTypeInfo } from '@farm-register/core';
import type { EventUiSchema, FieldUi } from '@farm-register/module-sdk';

const DEFS_URN = 'urn:farm-register:schema:defs#/$defs/';

export type SchemaNode = {
  type?: string;
  format?: string;
  enum?: string[];
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  required?: string[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  maxLength?: number;
  uniqueItems?: boolean;
  $ref?: string;
};

/**
 * App-only widgets on top of the SDK ones:
 * - `toggle`: an enum as big buttons (sex, direction), easier with gloves than a list.
 * - `productRef`: the product a treatment used, from stock (`product_ref`), when a module keeps products.
 * - `daysAfter`: a date entered as a number of days after the event date (withdrawal periods,
 *   which vets prescribe in days); the payload still stores the end date.
 */
export type AppFieldUi = Omit<FieldUi, 'widget'> & {
  widget?: FieldUi['widget'] | 'prescription' | 'species' | 'breed' | 'toggle' | 'daysAfter' | 'productRef';
  /** For `party`: picking a contact writes its name in this text field (the prescribing vet's name). */
  nameTo?: string;
};
export type AppUiSchema = {
  order?: readonly string[];
  fields?: Readonly<Record<string, AppFieldUi>>;
  /** Fields prefilled from the last entry of this type (the product used last time). */
  prefillFromLast?: readonly string[];
  /** Fields emptied by "Save and next"; the others (date, product) are kept for the next animal. */
  clearOnNext?: readonly string[];
  /** Fields prefilled from the last entry of this type, whatever the animals (the usual transporter). */
  rememberLast?: readonly string[];
  /** Date fields that start at the form's date and follow it until changed (a prescription's issue date). */
  followDate?: readonly string[];
  /** See the SDK's EventUiSchema (a module's new subject, details given again). */
  newSubject?: string;
  prefillFromRecord?: string;
  nextSubject?: boolean;
};

export interface FormField {
  name: string;
  schema: SchemaNode;
  ui: AppFieldUi;
  required: boolean;
}

/** Inlines refs to the shared definitions (uuid, date, product_ref...). */
export function resolve(node: SchemaNode | undefined): SchemaNode {
  if (!node) return {};
  if (node.$ref?.startsWith(DEFS_URN)) {
    const defs = (DEFS_SCHEMA as { $defs: Record<string, SchemaNode> }).$defs;
    const { $ref, ...rest } = node;
    return { ...resolve(defs[$ref.slice(DEFS_URN.length)]), ...rest };
  }
  return node;
}

export function formFields(info: EventTypeInfo, ui: AppUiSchema | EventUiSchema | undefined): FormField[] {
  const schema = info.schema as SchemaNode;
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const order = [...(ui?.order ?? []), ...Object.keys(props).filter((k) => !ui?.order?.includes(k))];
  return order
    .filter((name) => name in props)
    .map((name) => ({ name, schema: resolve(props[name]), ui: (ui?.fields?.[name] ?? {}) as AppFieldUi, required: required.has(name) }))
    .filter((f) => f.ui.widget !== 'hidden');
}

/** A text field, a checkbox, a list, a list of rows, or a nested object (a treatment's product). */
export type FormValue = string | boolean | string[] | FormValues[] | FormValues | undefined;
export interface FormValues {
  [key: string]: FormValue;
}

/** Converts form values (strings) to a payload following the schema; drops empty values. */
export function toPayload(values: FormValues, schema: SchemaNode): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(values)) {
    const node = resolve(schema.properties?.[name]);
    const v = convert(raw, node);
    if (v !== undefined) out[name] = v;
  }
  return out;
}

function convert(raw: FormValue, node: SchemaNode): unknown {
  if (raw === undefined || raw === '') return undefined;
  if (node.type === 'boolean') return raw === true || raw === 'true' ? true : undefined;
  if (node.type === 'number' || node.type === 'integer') {
    const n = Number(String(raw).replace(',', '.'));
    return Number.isNaN(n) ? raw : n;
  }
  if (node.type === 'array') {
    if (!Array.isArray(raw) || raw.length === 0) return undefined;
    const items = resolve(node.items);
    if (items.type === 'object') {
      const rows = (raw as FormValues[]).map((r) => toPayload(r, items)).filter((r) => Object.keys(r).length);
      return rows.length ? rows : undefined;
    }
    return raw;
  }
  if (node.type === 'object' && raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = toPayload(raw, node);
    return Object.keys(obj).length ? obj : undefined;
  }
  if (typeof raw === 'string') return raw.trim() === '' ? undefined : raw.trim();
  return raw;
}

/** Form values from an existing payload (to correct an event). */
export function fromPayload(payload: Record<string, unknown>): FormValues {
  const out: FormValues = {};
  for (const [k, v] of Object.entries(payload)) {
    if (Array.isArray(v)) out[k] = v.every((x) => typeof x === 'string') ? (v as string[]) : (v as Record<string, unknown>[]).map(fromPayload);
    else if (typeof v === 'boolean') out[k] = v;
    else if (v !== null && typeof v === 'object') out[k] = fromPayload(v as Record<string, unknown>);
    else if (v !== undefined) out[k] = String(v);
  }
  return out;
}
