// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

/**
 * Saves a file from the app (a backup, an export). In a browser it downloads; in the Android
 * and iOS apps, whose WebView ignores downloads, it opens the share sheet (save to Files or
 * Drive, send by email, print...).
 */
export async function downloadFile(name: string, data: Blob | Uint8Array | string, type = 'application/octet-stream'): Promise<void> {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type });
  if (Capacitor.isNativePlatform()) return shareFile(name, blob);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function shareFile(name: string, blob: Blob): Promise<void> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  // The cache is private to the app and cleared by Android when space runs low: the shared copy is the one kept.
  const { uri } = await Filesystem.writeFile({ path: name, data: btoa(binary), directory: Directory.Cache });
  try {
    await Share.share({ title: name, files: [uri] });
  } catch (error) {
    // Closing the share sheet without choosing is not an error.
    if (!/cancel/i.test(String((error as Error)?.message ?? error))) throw error;
  }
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
