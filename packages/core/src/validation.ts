// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import Ajv2020, { type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { FarmEvent } from './events.ts';
import { DEFS_SCHEMA, ENVELOPE_SCHEMA } from './generated/schemas.ts';
import { getPath, isPresent } from './paths.ts';
import type { EventTypeInfo, Registry } from './registry.ts';

export interface ValidationIssue {
  code: string;
  message: string;
  /** JSON pointer into the event, when it points at a field. */
  path?: string;
  /** Values for the message (e.g. a date), and the module whose strings hold `code`. */
  params?: Readonly<Record<string, string>>;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationIssue[];
  /** Accepted, but worth showing (e.g. a field a country module recommends). */
  warnings: ValidationIssue[];
}

/** What the validator may look up in the local log and projections. */
export interface ValidationContext {
  getEvent?: (id: string) => FarmEvent | undefined;
  /** Species of an animal, if known. */
  getAnimalSpecies?: (id: string) => string | undefined;
  /** An animal's current projected state, for module state checks. */
  getAnimal?: (id: string) => unknown;
  /** The animals of a group present on the farm, for state checks on an entry about the group. */
  getGroupMembers?: (groupId: string) => readonly string[];
}

const DAY_MS = 86_400_000;

/**
 * A birth for a mother who already has one recorded within 30 days of it: probably the same
 * kidding entered twice (a newborn that came later is added to the existing birth instead).
 * A warning, not an error: the farmer knows best.
 */
export function duplicateBirthWarnings(event: Pick<FarmEvent, 'id' | 'type' | 'occurred_at' | 'payload'>, ctx: ValidationContext): ValidationIssue[] {
  if (event.type !== 'core.birth') return [];
  const dam = ctx.getAnimal?.(String(event.payload['dam_id'] ?? '')) as { event_ids?: readonly string[] } | undefined;
  const day = Date.parse(event.occurred_at.slice(0, 10));
  for (const id of dam?.event_ids ?? []) {
    const other = ctx.getEvent?.(id);
    if (!other || other.id === event.id || other.type !== 'core.birth' || other.payload['dam_id'] !== event.payload['dam_id']) continue;
    if (Math.abs(Date.parse(other.occurred_at.slice(0, 10)) - day) < 30 * DAY_MS) {
      return [{ code: 'birth_already_recorded', message: `A birth of this mother is already recorded on ${other.occurred_at.slice(0, 10)}`, path: '/payload/dam_id', params: { date: other.occurred_at.slice(0, 10) } }];
    }
  }
  return [];
}

/**
 * Module state checks of an event (ADR 0003): each animal it is about, or each animal of the
 * group it is about, whose date at `untilDate` is on or after the event's day. Exported so a form
 * can warn before saving, with the same rule as the validator.
 */
export function stateCheckIssues(event: Pick<FarmEvent, 'type' | 'occurred_at' | 'subjects' | 'payload'>, registry: Registry, ctx: ValidationContext): { errors: ValidationIssue[]; warnings: ValidationIssue[] } {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const day = event.occurred_at.slice(0, 10);
  for (const check of registry.stateChecks(event.type)) {
    if (check.when && !check.when.in.includes(getPath(event.payload, check.when.field) as never)) continue;
    const animals = event.subjects.flatMap((s) => (s.kind === 'animal' ? [s.id] : s.kind === 'group' ? [...(ctx.getGroupMembers?.(s.id) ?? [])] : []));
    for (const id of new Set(animals)) {
      const until = getPath(ctx.getAnimal?.(id), check.untilDate);
      if (typeof until === 'string' && day <= until.slice(0, 10)) {
        (check.severity === 'error' ? errors : warnings).push({ code: check.message, message: `${id}: ${check.untilDate} is ${until}`, path: '/subjects', params: { date: until, moduleId: check.moduleId, animal: id } });
      }
    }
  }
  return { errors, warnings };
}

export interface EventValidator {
  validate(event: unknown, ctx?: ValidationContext): ValidationResult;
  /** Validates a payload against an event type's schema only. */
  validatePayload(type: string, payload: unknown): ValidationIssue[];
  /** Validates the envelope only (events imported from a backup, whose module may be disabled here). */
  validateEnvelope(event: unknown): ValidationIssue[];
}

const X_KEYWORDS = ['x-event-type', 'x-schema-version', 'x-subjects', 'x-required-for-kind'];

function ajvIssues(errors: ErrorObject[] | null | undefined, prefix: string, code: string): ValidationIssue[] {
  return (errors ?? []).map((e) => {
    // Ajv puts a missing property on its parent object: point at the property, so forms can highlight it.
    const missing = e.keyword === 'required' ? (e.params as { missingProperty?: string }).missingProperty : undefined;
    const path = `${prefix}${e.instancePath}${missing ? `/${missing}` : ''}`;
    return { code, message: `${path} ${e.message ?? 'is invalid'}`, path };
  });
}

export function createValidator(registry: Registry): EventValidator {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  ajv.addVocabulary(X_KEYWORDS);
  ajv.addSchema(DEFS_SCHEMA as object);
  const validateEnvelope = ajv.compile(ENVELOPE_SCHEMA as object);

  const compiled = new Map<string, ValidateFunction>();
  const payloadValidator = (info: EventTypeInfo): ValidateFunction => {
    let fn = compiled.get(info.type);
    if (!fn) {
      // Compile without $id so module schemas can't clash with each other or with core ids.
      const { $id: _id, ...schema } = info.schema as Record<string, unknown>;
      fn = ajv.compile(schema);
      compiled.set(info.type, fn);
    }
    return fn;
  };

  const validatePayload = (type: string, payload: unknown): ValidationIssue[] => {
    const info = registry.eventType(type);
    if (!info) return [{ code: 'unknown_event_type', message: `Unknown event type ${type}` }];
    const fn = payloadValidator(info);
    return fn(payload) ? [] : ajvIssues(fn.errors, '/payload', 'invalid_payload');
  };

  const validate = (input: unknown, ctx: ValidationContext = {}): ValidationResult => {
    const errors: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];
    const done = () => ({ ok: errors.length === 0, errors, warnings });

    if (!validateEnvelope(input)) {
      errors.push(...ajvIssues(validateEnvelope.errors, '', 'invalid_envelope'));
      return done();
    }
    const event = input as unknown as FarmEvent;
    const info = registry.eventType(event.type);
    if (!info) {
      errors.push({ code: 'unknown_event_type', message: `Unknown or disabled event type ${event.type}`, path: '/type' });
      return done();
    }
    if (event.schema_version > info.schemaVersion) {
      errors.push({ code: 'newer_schema_version', message: `${event.type} v${event.schema_version} is newer than this app supports (v${info.schemaVersion})`, path: '/schema_version' });
      return done();
    }

    errors.push(...validatePayload(event.type, event.payload));
    errors.push(...checkSubjects(event, info));

    const firstKind = event.subjects[0]?.kind;
    for (const field of (firstKind && info.requiredForKind?.[firstKind]) || []) {
      if (!isPresent(event.payload[field])) {
        errors.push({ code: 'missing_field', message: `/payload/${field} is required for a ${firstKind}`, path: `/payload/${field}` });
      }
    }

    for (const req of registry.requirements(event.type)) {
      if (req.when) {
        const value = getPath(event.payload, req.when.field);
        if (req.when.present !== undefined && isPresent(value) !== req.when.present) continue;
        if (req.when.in && !req.when.in.includes(value as never)) continue;
      }
      for (const field of req.require) {
        if (!isPresent(getPath(event.payload, field))) {
          (req.severity === 'error' ? errors : warnings).push({ code: req.message, message: `/payload/${field} is required here (${req.message})`, path: `/payload/${field}` });
        }
      }
    }

    if (errors.length) return done();
    errors.push(...checkDomain(event, registry, ctx, validatePayload));
    const checked = stateCheckIssues(event, registry, ctx);
    errors.push(...checked.errors);
    warnings.push(...checked.warnings, ...duplicateBirthWarnings(event, ctx));
    return done();
  };

  return { validate, validatePayload, validateEnvelope: (input) => (validateEnvelope(input) ? [] : ajvIssues(validateEnvelope.errors, '', 'invalid_envelope')) };
}

function checkSubjects(event: FarmEvent, info: EventTypeInfo): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const rules = info.subjects;
  const counts = new Map<string, number>();
  const ids = new Set<string>();
  for (const s of event.subjects) {
    counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1);
    if (ids.has(s.id)) issues.push({ code: 'duplicate_subject', message: `Subject ${s.id} is listed twice`, path: '/subjects' });
    ids.add(s.id);
  }
  // A correction or void carries the subjects of the event it targets, whatever their kind
  // (a stock item, a kind a plugin declares), so the schema's core kinds don't limit it.
  const anyKind = info.type === 'core.correction' || info.type === 'core.void';
  for (const kind of counts.keys()) {
    if (!anyKind && !(kind in rules.kinds)) issues.push({ code: 'subject_kind_not_allowed', message: `${info.type} does not accept subjects of kind ${kind}`, path: '/subjects' });
  }
  for (const [kind, { min, max }] of Object.entries(rules.kinds)) {
    const n = counts.get(kind) ?? 0;
    if (min !== undefined && n < min) issues.push({ code: 'too_few_subjects', message: `${info.type} needs at least ${min} ${kind} subject(s)`, path: '/subjects' });
    if (max !== undefined && n > max) issues.push({ code: 'too_many_subjects', message: `${info.type} accepts at most ${max} ${kind} subject(s)`, path: '/subjects' });
  }
  const total = event.subjects.length;
  if (rules.min !== undefined && total < rules.min) issues.push({ code: 'too_few_subjects', message: `${info.type} needs at least ${rules.min} subject(s)`, path: '/subjects' });
  if (rules.max !== undefined && total > rules.max) issues.push({ code: 'too_many_subjects', message: `${info.type} accepts at most ${rules.max} subject(s)`, path: '/subjects' });
  return issues;
}

/** A birth's subjects are exactly its dam and every offspring, once each. */
function birthSubjectsMatch(payload: Record<string, unknown>, subjects: FarmEvent['subjects']): boolean {
  const offspring = ((payload['offspring'] as { id: string }[] | undefined) ?? []).map((o) => o.id);
  const expected = new Set([payload['dam_id'] as string, ...offspring]);
  const actual = new Set(subjects.map((s) => s.id));
  return expected.size === offspring.length + 1 && actual.size === subjects.length && actual.size === expected.size && [...expected].every((id) => actual.has(id));
}

/** Rules that need other events or the registry, beyond JSON Schema. */
function checkDomain(
  event: FarmEvent,
  registry: Registry,
  ctx: ValidationContext,
  validatePayload: (type: string, payload: unknown) => ValidationIssue[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const p = event.payload;

  if (event.type === 'core.subject_registered' && event.subjects[0]?.kind === 'animal') {
    if (!registry.species.some((s) => s.id === p['species'])) {
      issues.push({ code: 'unknown_species', message: `Species ${String(p['species'])} is not provided by an enabled module`, path: '/payload/species' });
    }
  }

  if (event.type === 'core.identification' && p['scheme'] === 'national_id') {
    const value = String(p['value']);
    const animalId = event.subjects[0]?.id;
    const species = animalId ? ctx.getAnimalSpecies?.(animalId) : undefined;
    const formats = registry.identifierFormats.filter((f) => value.startsWith(f.prefix) && (!species || f.species.includes(species)));
    if (formats.length && !formats.some((f) => new RegExp(f.pattern).test(value))) {
      issues.push({ code: 'invalid_identifier', message: `${value} does not match the official ${formats[0]?.country} format`, path: '/payload/value' });
    }
  }

  if (event.type === 'core.birth' && !birthSubjectsMatch(p, event.subjects)) {
    issues.push({ code: 'birth_subjects_mismatch', message: 'Subjects must be the dam and every offspring, once each', path: '/subjects' });
  }

  if (event.type === 'core.correction' || event.type === 'core.void') {
    const target = ctx.getEvent?.(p['target_event_id'] as string);
    if (!target) {
      issues.push({ code: 'target_not_found', message: 'The event to correct or void is not in the log', path: '/payload/target_event_id' });
    } else if (event.type === 'core.correction') {
      if (target.type === 'core.correction' || target.type === 'core.void') {
        issues.push({ code: 'cannot_correct_correction', message: 'Correct the original event instead, or void this correction', path: '/payload/target_event_id' });
      } else {
        const changes = p['changes'] as { payload?: Record<string, unknown>; subjects?: FarmEvent['subjects'] };
        if (changes.payload !== undefined) {
          const payloadIssues = validatePayload(target.type, changes.payload).map((i) => ({ ...i, path: `/payload/changes${i.path ?? ''}` }));
          issues.push(...payloadIssues);
          // A corrected birth (e.g. a newborn that came later) must still list the dam and every newborn.
          if (!payloadIssues.length && target.type === 'core.birth' && !birthSubjectsMatch(changes.payload, changes.subjects ?? target.subjects)) {
            issues.push({ code: 'birth_subjects_mismatch', message: 'Subjects must be the dam and every offspring, once each', path: '/payload/changes/subjects' });
          }
        }
      }
    }
  }

  return issues;
}
