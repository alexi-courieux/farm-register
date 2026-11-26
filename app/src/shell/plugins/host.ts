// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The app side of the plugin RPC bridge (Phase 7). Every request from sandboxed plugin code is
 * checked here: the method's capability must be in the manifest's `permissions` (plugin
 * permissions), events are read only from the plugin's own namespace or the types it declares
 * in `reads`, appended only in its own namespace and through `appendEvents` (the person's
 * scopes and the validators), and only animals and groups can be read (contacts hold personal
 * data). Answers carry no authors or devices.
 */
import type { FarmEvent, ValidationIssue } from '@farm-register/core';
import { effectiveEvents, namespaceOf } from '@farm-register/core';
import { METHOD_CAPABILITY, type JsonValue, type ModuleManifest, type RpcMethod, type RpcMethods } from '@farm-register/module-sdk';
import type { RpcRequest, RpcResponse } from '@farm-register/module-sdk/rpc-client';
import type { AppendResult, EventDraft, FarmSnapshot } from '@/data/farm-store';

export interface HostContext {
  manifest: ModuleManifest;
  /** Whether the person using the app has this scope now (reads need register.read). */
  can: (scope: string) => boolean;
  snapshot: FarmSnapshot;
  append: (drafts: EventDraft[]) => Promise<AppendResult>;
  toast: (message: string, tone: 'info' | 'success' | 'warning' | 'error') => void;
  navigate: (to: string) => void;
  /** A module warning in words, for the person. */
  warningText: (w: ValidationIssue) => string;
  /** How the app names an animal (work number, name...). */
  animalTitle: (id: string) => string | undefined;
}

class RpcFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const READABLE_KINDS = new Set(['animal', 'group']);
const MAX_ITEMS = 5000;
const MAX_IDS = 1000;
const MAX_APPEND = 100;

/**
 * Core event types holding personal data (contacts' names and addresses, a prescriber's name,
 * free-text notes): never given to plugin code, whatever its `reads` say (ADR 0003).
 */
const PERSONAL_TYPES = new Set(['core.party_registered', 'core.party_updated', 'core.prescription', 'core.note']);

/**
 * What plugin code sees of an animal: identity and herd facts. Not its health history
 * (treatments, withdrawals, vaccinations), its buyers and sellers, the events about it, or other
 * modules' data.
 */
const ANIMAL_FIELDS = ['id', 'kind', 'species', 'sex', 'birth_date', 'breed', 'name', 'dam_id', 'sire_id', 'status', 'registered_at', 'identifiers', 'group_ids', 'offspring_ids', 'parturitions', 'last_parturition_at', 'weaned_at', 'dried_off_at', 'weight'] as const;

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value ?? null)) as JsonValue;

/** The log as the register shows it (core rules: struck-out events left out, corrections applied), without authors or devices. */
function registerEvents(events: readonly FarmEvent[], types: ReadonlySet<string>): JsonValue[] {
  return effectiveEvents(events)
    .events.filter((e) => types.has(e.type))
    .map((e) => json({ id: e.id, type: e.type, occurred_at: e.occurred_at, subjects: e.subjects, payload: e.payload }));
}

async function run<M extends RpcMethod>(method: M, params: RpcMethods[M]['params'], ctx: HostContext): Promise<unknown> {
  const { manifest, snapshot } = ctx;
  const own = (type: string) => namespaceOf(type) === manifest.id;
  switch (method) {
    case 'events.list': {
      const p = params as RpcMethods['events.list']['params'];
      const allowed = (t: string) => typeof t === 'string' && !PERSONAL_TYPES.has(t) && (own(t) || (manifest.reads ?? []).includes(t));
      if (!Array.isArray(p.types) || !p.types.length || p.types.length > 50 || !p.types.every(allowed)) throw new RpcFailure('not_permitted', 'Only the module’s own event types and those in `reads`');
      let list = registerEvents(snapshot.events, new Set(p.types));
      if (p.subjectId) list = list.filter((e) => (e as { subjects: { id: string }[] }).subjects.some((s) => s.id === p.subjectId));
      if (p.since) list = list.filter((e) => String((e as { occurred_at: string }).occurred_at) >= (p.since as string));
      return list.slice(-MAX_ITEMS);
    }
    case 'subjects.get':
    case 'subjects.list': {
      const all = [...(snapshot.projection?.subjects.values() ?? [])].filter((s) => READABLE_KINDS.has(s.kind));
      const snap = (s: (typeof all)[number]) => {
        if (s.kind !== 'animal') return { kind: s.kind, id: s.id, data: json({ id: s.id, kind: s.kind, name: (s as { name?: string }).name }) as Record<string, JsonValue> };
        const data: Record<string, unknown> = { title: ctx.animalTitle(s.id) };
        for (const f of ANIMAL_FIELDS) if (s[f] !== undefined) data[f] = s[f];
        // The module's own attributes only.
        data['attributes'] = Object.fromEntries(Object.entries(s.attributes).filter(([k]) => k.startsWith(`${manifest.id}.`)));
        return { kind: s.kind, id: s.id, data: json(data) as Record<string, JsonValue> };
      };
      if (method === 'subjects.get') {
        const requested = (params as RpcMethods['subjects.get']['params']).ids;
        if (!Array.isArray(requested) || requested.length > MAX_IDS) throw new RpcFailure('invalid', `At most ${MAX_IDS} ids`);
        const ids = new Set(requested);
        return all.filter((s) => ids.has(s.id)).map(snap);
      }
      const p = params as RpcMethods['subjects.list']['params'];
      if (!READABLE_KINDS.has(p.kind)) throw new RpcFailure('not_permitted', 'Only animals and groups can be read');
      const sorted = all.filter((s) => s.kind === p.kind).toSorted((a, b) => a.id.localeCompare(b.id));
      const from = p.after ? sorted.filter((s) => s.id > (p.after as string)) : sorted;
      return from.slice(0, Math.min(p.limit ?? MAX_ITEMS, MAX_ITEMS)).map(snap);
    }
    case 'records.query': {
      const p = params as RpcMethods['records.query']['params'];
      const records = [...(snapshot.projection?.records.values() ?? [])].filter((r) => r.module_id === manifest.id && r.kind === p.kind && (!p.subject || r.subject === p.subject));
      return records.slice(0, Math.min(p.limit ?? MAX_ITEMS, MAX_ITEMS)).map((r) => ({ moduleId: r.module_id, kind: r.kind, id: r.id, ...(r.subject ? { subject: r.subject } : {}), data: json(r.data) }));
    }
    case 'events.append': {
      const p = params as RpcMethods['events.append']['params'];
      if (!Array.isArray(p.events) || p.events.length > MAX_APPEND) throw new RpcFailure('invalid', `At most ${MAX_APPEND} events at a time`);
      if (!p.events.every((e) => typeof e?.type === 'string' && own(e.type))) throw new RpcFailure('not_permitted', 'A plugin appends only events of its own namespace');
      const result = await ctx.append(p.events.map((e) => ({ type: e.type, occurred_at: e.occurred_at, subjects: e.subjects, payload: e.payload as Record<string, unknown> })));
      if (result.ok) {
        // What the person must know about it (milk under withdrawal...) is shown in the app, not only to the plugin.
        if (result.warnings.length) ctx.toast(result.warnings.map((w) => ctx.warningText(w)).join(' '), 'warning');
        return { accepted: result.events.map((e) => e.id), rejected: [], warnings: result.warnings.map((w) => w.code) };
      }
      return { accepted: [], rejected: result.errors.length ? result.errors.map((e) => ({ index: e.index ?? 0, reason: result.reason === 'forbidden' ? 'forbidden' : e.code })) : [{ index: 0, reason: result.reason }] };
    }
    case 'ui.toast': {
      const p = params as RpcMethods['ui.toast']['params'];
      ctx.toast(String(p.message).slice(0, 300), p.tone ?? 'info');
      return null;
    }
    case 'ui.navigate': {
      const to = String((params as RpcMethods['ui.navigate']['params']).to);
      // App pages only, without a query: never another site, never a prefilled form.
      if (!/^\/[a-z0-9/_-]*$/i.test(to)) throw new RpcFailure('invalid', 'Navigate to an app path such as /animals');
      ctx.navigate(to);
      return null;
    }
    default:
      throw new RpcFailure('not_available', `${method} is not available yet`);
  }
}

/** Answers one request from plugin code. Never throws: failures become `{ error }` answers. */
export async function handleRpc(request: RpcRequest, ctx: HostContext): Promise<RpcResponse> {
  const { id, method, params } = request;
  try {
    if (typeof method !== 'string' || !Object.hasOwn(METHOD_CAPABILITY, method)) throw new RpcFailure('unknown_method', 'Unknown method');
    const capability = METHOD_CAPABILITY[method];
    if (!(ctx.manifest.permissions ?? []).includes(capability)) throw new RpcFailure('not_permitted', `The module didn't ask for ${capability}`);
    if (!params || typeof params !== 'object') throw new RpcFailure('invalid', 'params must be an object');
    // Plugin code reads only what the person using the app may read.
    if (['events.list', 'subjects.get', 'subjects.list', 'records.query'].includes(method) && !ctx.can('register.read')) throw new RpcFailure('forbidden', 'This person may not read the register');
    return { id, result: await run(method, params as never, ctx) };
  } catch (e) {
    if (e instanceof RpcFailure) return { id, error: { code: e.code, message: e.message } };
    return { id, error: { code: 'failed', message: e instanceof Error ? e.message : String(e) } };
  }
}
