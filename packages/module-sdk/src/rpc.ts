// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: MIT

/**
 * Plugin RPC API v0: the only way sandboxed plugin code (Phase 7) talks to the app.
 * Each method needs the matching capability in the manifest's `permissions`, and
 * every event appended through it is also checked against the user's scopes.
 * Built-in modules use the same API, so it's exercised from the start.
 */
import type { Capability, JsonValue } from './manifest.ts';

export interface SubjectSnapshot {
  kind: string;
  id: string;
  data: Readonly<Record<string, JsonValue>>;
}

export interface RecordSnapshot {
  moduleId: string;
  kind: string;
  id: string;
  subject?: string;
  data: Readonly<Record<string, JsonValue>>;
}

export interface EventDraft {
  /** Must be in the plugin's own namespace. */
  type: string;
  occurred_at: string;
  subjects: { kind: string; id: string }[];
  payload: Record<string, JsonValue>;
}

/** Request and response of each RPC method. */
export interface RpcMethods {
  'subjects.get': { params: { ids: string[] }; result: SubjectSnapshot[] };
  'subjects.list': { params: { kind: string; limit?: number; after?: string }; result: SubjectSnapshot[] };
  'events.list': { params: { types: string[]; subjectId?: string; since?: string }; result: JsonValue[] };
  /** At most 100 events at a time. Warnings (codes) are shown to the person by the app too. */
  'events.append': { params: { events: EventDraft[] }; result: { accepted: string[]; rejected: { index: number; reason: string }[]; warnings?: string[] } };
  'records.query': { params: { kind: string; subject?: string; limit?: number }; result: RecordSnapshot[] };
  'ui.navigate': { params: { to: string }; result: null };
  'ui.toast': { params: { message: string; tone?: 'info' | 'success' | 'warning' | 'error' }; result: null };
  'scan.request': { params: { purpose: 'animal' | 'item' }; result: { value: string } | null };
  'files.export': { params: { name: string; mediaType: string; data: string }; result: null };
  'net.fetch': { params: { url: string; method?: string; headers?: Record<string, string>; body?: string }; result: { status: number; body: string } };
  'jobs.schedule': { params: { id: string; everyMinutes: number }; result: null };
}

export type RpcMethod = keyof RpcMethods;

/** The capability each method requires. */
export const METHOD_CAPABILITY: Readonly<Record<RpcMethod, Capability>> = {
  'subjects.get': 'subjects.read',
  'subjects.list': 'subjects.read',
  'events.list': 'events.read',
  'events.append': 'events.append',
  'records.query': 'records.query',
  'ui.navigate': 'ui.navigate',
  'ui.toast': 'ui.toast',
  'scan.request': 'scan.request',
  'files.export': 'files.export',
  'net.fetch': 'net.fetch',
  'jobs.schedule': 'jobs.schedule',
};

/** Transport-agnostic client a sandboxed plugin uses (postMessage bridge in Phase 7). */
export interface RpcClient {
  call<M extends RpcMethod>(method: M, params: RpcMethods[M]['params']): Promise<RpcMethods[M]['result']>;
}
