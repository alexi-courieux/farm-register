// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  MODULE_API_VERSION,
  type DeclarativeProjection,
  type ExportDefinition,
  type ScheduleRule,
  type FieldRequirement,
  type StateCheck,
  type IdentifierFormat,
  type JsonSchema,
  type ModuleManifest,
  type ReminderRule,
  type ScopeRule,
  type SpeciesDefinition,
  type SubjectRules,
} from '@farm-register/module-sdk';
import { namespaceOf } from './events.ts';
import { CORE_PAYLOAD_SCHEMAS, PERMISSIONS } from './generated/schemas.ts';
import { CORE_EVENT_TYPES, type CoreEventType } from './generated/core-events.ts';

/** Everything the kernel knows about one event type, core or module. */
export interface EventTypeInfo {
  type: string;
  /** `core`, or the module id. */
  moduleId: string;
  schemaVersion: number;
  schema: JsonSchema;
  subjects: SubjectRules;
  /** `$target` means the scope of the event it corrects or voids. */
  scope: ScopeRule;
  /** Payload fields required for some subject kinds (core.subject_registered). */
  requiredForKind?: Readonly<Record<string, readonly string[]>>;
}

export interface Registry {
  /** Enabled modules, dependencies first. */
  readonly modules: readonly ModuleManifest[];
  readonly scopes: Readonly<Record<string, string>>;
  readonly species: readonly (SpeciesDefinition & { moduleId: string })[];
  readonly identifierFormats: readonly IdentifierFormat[];
  readonly projections: readonly (DeclarativeProjection & { moduleId: string })[];
  readonly reminders: readonly (ReminderRule & { moduleId: string })[];
  readonly exports: readonly (ExportDefinition & { moduleId: string })[];
  readonly schedules: readonly (ScheduleRule & { moduleId: string })[];
  eventType(type: string): EventTypeInfo | undefined;
  eventTypes(): readonly EventTypeInfo[];
  requirements(eventType: string): readonly FieldRequirement[];
  stateChecks(eventType: string): readonly (StateCheck & { moduleId: string })[];
}

export interface RegistryOptions {
  supportedApiVersions?: readonly number[];
}

export class RegistryError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`Invalid modules:\n- ${problems.join('\n- ')}`);
    this.name = 'RegistryError';
    this.problems = problems;
  }
}

const ID = /^[a-z][a-z0-9_]*$/;
const CORE_SCOPES: Readonly<Record<string, string>> = PERMISSIONS.scopes;

function isValidRegExp(pattern: string): boolean {
  try {
    return RegExp(pattern) instanceof RegExp;
  } catch {
    return false;
  }
}

function toScopeRule(scope: string | ScopeRule): ScopeRule {
  return typeof scope === 'string' ? { scope } : scope;
}

function coreEventTypes(): EventTypeInfo[] {
  return CORE_EVENT_TYPES.map((type: CoreEventType) => {
    const schema = CORE_PAYLOAD_SCHEMAS[type];
    const rawScope = PERMISSIONS.event_types[type] as string | ScopeRule;
    return {
      type,
      moduleId: 'core',
      schemaVersion: schema['x-schema-version'] as number,
      schema,
      subjects: schema['x-subjects'] as SubjectRules,
      scope: toScopeRule(rawScope),
      requiredForKind: schema['x-required-for-kind'] as Record<string, string[]> | undefined,
    };
  });
}

/** Dependencies first; ties keep the input order. Reports missing dependencies and cycles. */
function orderByDependencies(manifests: readonly ModuleManifest[], problems: string[]): ModuleManifest[] {
  const byId = new Map(manifests.map((m) => [m.id, m]));
  const ordered: ModuleManifest[] = [];
  const state = new Map<string, 'visiting' | 'done'>();

  const visit = (m: ModuleManifest, path: string[]): void => {
    const s = state.get(m.id);
    if (s === 'done') return;
    if (s === 'visiting') {
      problems.push(`${m.id}: dependency cycle (${[...path, m.id].join(' -> ')})`);
      return;
    }
    state.set(m.id, 'visiting');
    for (const dep of m.dependsOn ?? []) {
      const d = byId.get(dep);
      if (d) visit(d, [...path, m.id]);
      else problems.push(`${m.id}: depends on ${dep}, which is not enabled`);
    }
    state.set(m.id, 'done');
    ordered.push(m);
  };
  for (const m of manifests) visit(m, []);
  return ordered;
}

/** The modules a module may read events from: core, itself and its (transitive) dependencies. */
function visibleNamespaces(m: ModuleManifest, byId: Map<string, ModuleManifest>): Set<string> {
  const seen = new Set<string>(['core', m.id]);
  const stack = [...(m.dependsOn ?? [])];
  while (stack.length) {
    const id = stack.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(byId.get(id)?.dependsOn ?? []));
  }
  return seen;
}

/**
 * Builds the registry for a farm's enabled modules. Throws a RegistryError listing
 * every problem, so a broken manifest never half-loads.
 */
export function createRegistry(manifests: readonly ModuleManifest[], options: RegistryOptions = {}): Registry {
  const supported = options.supportedApiVersions ?? [MODULE_API_VERSION];
  const problems: string[] = [];

  const seenIds = new Set<string>();
  for (const m of manifests) {
    if (!ID.test(m.id) || m.id === 'core') problems.push(`${m.id}: invalid module id`);
    if (seenIds.has(m.id)) problems.push(`${m.id}: enabled twice`);
    seenIds.add(m.id);
    if (!supported.includes(m.apiVersion)) {
      problems.push(`${m.id}: apiVersion ${m.apiVersion} is not supported (supported: ${supported.join(', ')})`);
    }
  }

  const modules = orderByDependencies(manifests, problems);
  const byId = new Map(manifests.map((m) => [m.id, m]));

  const scopes: Record<string, string> = { ...CORE_SCOPES };
  const eventTypes = new Map<string, EventTypeInfo>(coreEventTypes().map((e) => [e.type, e]));
  const species: (SpeciesDefinition & { moduleId: string })[] = [];
  const identifierFormats: IdentifierFormat[] = [];
  const requirements: FieldRequirement[] = [];
  const stateChecks: (StateCheck & { moduleId: string })[] = [];
  const projections: (DeclarativeProjection & { moduleId: string })[] = [];
  const reminders: (ReminderRule & { moduleId: string })[] = [];
  const exports: (ExportDefinition & { moduleId: string })[] = [];
  const schedules: (ScheduleRule & { moduleId: string })[] = [];

  for (const m of modules) {
    for (const k of m.subjectKinds ?? []) {
      if (['animal', 'group', 'party'].includes(k.kind) || !ID.test(k.kind)) problems.push(`${m.id}: subject kind ${k.kind} is invalid or a core kind`);
      // One module per kind: the app names and picks them from that module's records.
      const other = modules.find((o) => o !== m && (o.subjectKinds ?? []).some((x) => x.kind === k.kind));
      if (other && modules.indexOf(other) < modules.indexOf(m)) problems.push(`${m.id}: subject kind ${k.kind} is already declared by ${other.id}`);
    }
    for (const [scope, label] of Object.entries(m.scopes ?? {})) {
      if (!scope.startsWith(`${m.id}.`)) problems.push(`${m.id}: scope ${scope} must start with "${m.id}."`);
      else scopes[scope] = label;
    }
  }

  for (const m of modules) {
    const visible = visibleNamespaces(m, byId);

    for (const [type, def] of Object.entries(m.events ?? {})) {
      if (namespaceOf(type) !== m.id || !ID.test(type.slice(m.id.length + 1))) {
        problems.push(`${m.id}: event type ${type} must be named "${m.id}.<event>"`);
        continue;
      }
      const scope = toScopeRule(def.scope);
      for (const s of [scope.scope, ...(scope.when ?? []).map((w) => w.scope)]) {
        if (!(s in scopes)) problems.push(`${m.id}: event type ${type} uses unknown scope ${s}`);
      }
      if (!Number.isInteger(def.schemaVersion) || def.schemaVersion < 1) {
        problems.push(`${m.id}: event type ${type} needs a schemaVersion >= 1`);
      }
      // Subjects of core kinds, or of a kind this module or a dependency declares (a stock item).
      const kinds = new Set(['animal', 'group', 'party', ...[...visible].flatMap((ns) => (byId.get(ns)?.subjectKinds ?? []).map((k) => k.kind))]);
      for (const kind of Object.keys(def.subjects.kinds)) {
        if (!kinds.has(kind)) problems.push(`${m.id}: event type ${type} uses subject kind ${kind}, which no module it can see declares`);
      }
      eventTypes.set(type, { type, moduleId: m.id, schemaVersion: def.schemaVersion, schema: def.schema, subjects: def.subjects, scope });
    }

    for (const read of m.reads ?? []) {
      if (!visible.has(namespaceOf(read))) problems.push(`${m.id}: reads ${read}, but ${namespaceOf(read)} is not a dependency`);
    }

    for (const sp of m.species ?? []) {
      if (species.some((x) => x.id === sp.id)) problems.push(`${m.id}: species ${sp.id} is already provided by another module`);
      else species.push({ ...sp, moduleId: m.id });
    }

    identifierFormats.push(...(m.identifiers ?? []));
    requirements.push(...(m.requirements ?? []));
    stateChecks.push(...(m.stateChecks ?? []).map((c) => ({ ...c, moduleId: m.id })));

    for (const p of m.projections ?? []) {
      for (const type of p.on) {
        const ns = namespaceOf(type);
        if (ns !== m.id && !(m.reads ?? []).includes(type)) {
          problems.push(`${m.id}: projection ${p.id} uses ${type}, which is not in its namespace or "reads"`);
        }
      }
      projections.push({ ...p, moduleId: m.id });
    }

    for (const r of m.reminders ?? []) {
      if (!ID.test(r.id) || reminders.some((x) => x.moduleId === m.id && x.id === r.id)) problems.push(`${m.id}: reminder id ${r.id} is invalid or used twice`);
      if (!(r.scope in scopes)) problems.push(`${m.id}: reminder ${r.id} uses unknown scope ${r.scope}`);
      if ('event' in r.from && namespaceOf(r.from.event) !== m.id && !(m.reads ?? []).includes(r.from.event)) {
        problems.push(`${m.id}: reminder ${r.id} uses ${r.from.event}, which is not in its namespace or "reads"`);
      }
      if (r.window.before < 0 || r.window.after < 0) problems.push(`${m.id}: reminder ${r.id} has a negative window`);
      reminders.push({ ...r, moduleId: m.id });
    }

    for (const x of m.exports ?? []) {
      if (!ID.test(x.id) || exports.some((y) => y.moduleId === m.id && y.id === x.id)) problems.push(`${m.id}: export id ${x.id} is invalid or used twice`);
      if (x.scope && !(x.scope in scopes)) problems.push(`${m.id}: export ${x.id} uses unknown scope ${x.scope}`);
      for (const sec of x.sections) {
        if (!['inventory', 'movements', 'treatments', 'events', 'records'].includes(sec.rows)) problems.push(`${m.id}: export ${x.id} has unknown rows ${String(sec.rows)}`);
        if (sec.rows === 'events' && !sec.events?.length) problems.push(`${m.id}: export ${x.id} section ${sec.id} needs event types`);
        if (sec.rows === 'records' && !sec.records) problems.push(`${m.id}: export ${x.id} section ${sec.id} needs a record kind`);
      }
      exports.push({ ...x, moduleId: m.id });
    }

    for (const sch of m.schedules ?? []) {
      if (!ID.test(sch.id) || schedules.some((y) => y.moduleId === m.id && y.id === sch.id)) problems.push(`${m.id}: schedule id ${sch.id} is invalid or used twice`);
      if (!m.events?.[sch.event]) problems.push(`${m.id}: schedule ${sch.id} appends ${sch.event}, which is not one of the module's own event types`);
      schedules.push({ ...sch, moduleId: m.id });
    }
  }

  // Event types used in reads/requirements must exist once every module is loaded.
  for (const m of modules) {
    for (const read of m.reads ?? []) {
      if (!eventTypes.has(read) && visibleNamespaces(m, byId).has(namespaceOf(read))) problems.push(`${m.id}: reads unknown event type ${read}`);
    }
    // A module may only add rules to its own event types, or to those it declares in `reads`;
    // and only warnings on others' (it must never stop the farmer recording the register).
    const mayRule = (type: string) => namespaceOf(type) === m.id || (m.reads ?? []).includes(type);
    for (const r of m.requirements ?? []) {
      if (!eventTypes.has(r.eventType)) problems.push(`${m.id}: requirement on unknown event type ${r.eventType}`);
      else if (!mayRule(r.eventType)) problems.push(`${m.id}: requirement on ${r.eventType}, which it neither owns nor reads`);
    }
    for (const r of m.reminders ?? []) {
      const record = r.group?.record;
      if (record && !eventTypes.has(record)) problems.push(`${m.id}: reminder ${r.id} records unknown event type ${record}`);
    }
    for (const c of m.stateChecks ?? []) {
      if (!eventTypes.has(c.eventType)) problems.push(`${m.id}: state check on unknown event type ${c.eventType}`);
      else if (!mayRule(c.eventType)) problems.push(`${m.id}: state check on ${c.eventType}, which it neither owns nor reads`);
      else if (c.severity === 'error' && namespaceOf(c.eventType) !== m.id) problems.push(`${m.id}: a state check on ${c.eventType} can only warn`);
    }
  }
  for (const f of identifierFormats) {
    if (!isValidRegExp(f.pattern)) {
      problems.push(`identifier format ${f.country}/${f.species.join(',')}: invalid pattern ${f.pattern}`);
    }
  }

  if (problems.length) throw new RegistryError(problems);

  return {
    modules,
    scopes,
    species,
    identifierFormats,
    projections,
    reminders,
    exports,
    schedules,
    eventType: (type) => eventTypes.get(type),
    eventTypes: () => [...eventTypes.values()],
    requirements: (eventType) => requirements.filter((r) => r.eventType === eventType),
    stateChecks: (eventType) => stateChecks.filter((c) => c.eventType === eventType),
  };
}
