// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Full backup of a farm, for portability (no lock-in): a zip with the event log as NDJSON
 * (one event per line, in recording order), the attachments, and what is needed to open it
 * again (farm, enabled modules, people's names and roles, never their PINs).
 *
 *   manifest.json        { format, version, exported_at, farm, enabled_modules, users }
 *   events.ndjson        the event log, unchanged
 *   attachments.ndjson   one line per attachment: id, media_type, name, size_bytes, created_at
 *   attachments/<id>     the files
 */
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import type { FarmEvent } from '@farm-register/core';

export const ARCHIVE_FORMAT = 'farm-register-backup';
export const ARCHIVE_VERSION = 1;

export interface ArchiveUser {
  id: string;
  name: string;
  role: string;
  disabled_at?: string;
}

export interface ArchiveAttachment {
  id: string;
  media_type: string;
  name?: string;
  size_bytes?: number;
  created_at: string;
}

export interface ArchiveManifest {
  format: typeof ARCHIVE_FORMAT;
  version: number;
  exported_at: string;
  farm: { id: string; name: string; country: string; holding_number?: string; address?: string; holder?: string };
  enabled_modules: string[];
  users: ArchiveUser[];
}

export interface Archive {
  manifest: ArchiveManifest;
  events: unknown[];
  attachments: { meta: ArchiveAttachment; data: Uint8Array }[];
}

export class ArchiveError extends Error {
  constructor(readonly code: 'not_a_backup' | 'newer_version' | 'other_farm' | 'invalid_event', detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ArchiveError';
  }
}

const ndjson = (rows: readonly unknown[]) => strToU8(rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));

export function writeArchive(manifest: ArchiveManifest, events: readonly FarmEvent[], attachments: readonly { meta: ArchiveAttachment; data: Uint8Array }[]): Uint8Array {
  const files: Record<string, Uint8Array> = {
    'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
    'events.ndjson': ndjson(events),
    'attachments.ndjson': ndjson(attachments.map((a) => a.meta)),
  };
  // Photos and PDFs are already compressed: store them as they are.
  for (const a of attachments) files[`attachments/${a.meta.id}`] = a.data;
  return zipSync(files, { level: 6 });
}

function parseLines(data: Uint8Array | undefined): unknown[] {
  if (!data) return [];
  return strFromU8(data)
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as unknown);
}

export function readArchive(zip: Uint8Array): Archive {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip);
  } catch {
    throw new ArchiveError('not_a_backup');
  }
  const raw = files['manifest.json'];
  if (!raw) throw new ArchiveError('not_a_backup');
  const manifest = JSON.parse(strFromU8(raw)) as ArchiveManifest;
  if (manifest.format !== ARCHIVE_FORMAT || !manifest.farm?.id) throw new ArchiveError('not_a_backup');
  if (manifest.version > ARCHIVE_VERSION) throw new ArchiveError('newer_version');
  const metas = parseLines(files['attachments.ndjson']) as ArchiveAttachment[];
  return {
    manifest,
    events: parseLines(files['events.ndjson']),
    attachments: metas.flatMap((meta) => {
      const data = files[`attachments/${meta.id}`];
      return data ? [{ meta, data }] : [];
    }),
  };
}
