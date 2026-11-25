// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Saves a file from the app (a backup, an export). On phones the browser offers to share or save it. */
export function downloadFile(name: string, data: Blob | Uint8Array | string, type = 'application/octet-stream'): void {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A file name from a farm name and today's date: `la-chevrerie-register-2026-11-25.pdf`. */
export function fileName(farmName: string | undefined, what: string, date: string, ext: string): string {
  const slug = (farmName ?? 'farm')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'farm'}-${what}-${date}.${ext}`;
}
