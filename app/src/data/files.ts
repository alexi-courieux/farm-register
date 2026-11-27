// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Key-value storage for the database file and attachment blobs. IndexedDB in the
 * browser (it survives reloads and works offline); in memory for tests.
 */
export interface FileStore {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** Every key starting with `prefix`. */
  keys(prefix: string): Promise<string[]>;
}

export class MemoryFileStore implements FileStore {
  readonly data = new Map<string, unknown>();
  async get(key: string) {
    return this.data.get(key);
  }
  async put(key: string, value: unknown) {
    this.data.set(key, value);
  }
  async delete(key: string) {
    this.data.delete(key);
  }
  async keys(prefix: string) {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }
}

const DB_NAME = 'farm-register';
const STORE = 'files';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.addEventListener('success', () => resolve(req.result), { once: true });
    req.addEventListener('error', () => reject(req.error ?? new Error('IndexedDB request failed')), { once: true });
  });
}

export class IndexedDbFileStore implements FileStore {
  private db?: Promise<IDBDatabase>;
  private frozen = false;

  /** No more writes from this page: the storage went to another tab (storage-lock.ts). */
  freeze(): void {
    this.frozen = true;
  }

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.addEventListener('upgradeneeded', () => req.result.createObjectStore(STORE), { once: true });
      req.addEventListener('success', () => resolve(req.result), { once: true });
      req.addEventListener('error', () => reject(req.error ?? new Error('Cannot open IndexedDB')), { once: true });
    });
    return this.db;
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    return (await this.open()).transaction(STORE, mode).objectStore(STORE);
  }

  async get(key: string): Promise<unknown> {
    return request((await this.store('readonly')).get(key));
  }

  /**
   * Writes resolve only once the transaction has committed: a request's success
   * doesn't mean the data is on disk, and a reload right after could lose it.
   */
  private async write(fn: (store: IDBObjectStore) => IDBRequest): Promise<void> {
    if (this.frozen) throw new Error('The register is open in another tab');
    const tx = (await this.open()).transaction(STORE, 'readwrite', { durability: 'strict' });
    const done = new Promise<void>((resolve, reject) => {
      tx.addEventListener('complete', () => resolve(), { once: true });
      tx.addEventListener('error', () => reject(tx.error ?? new Error('IndexedDB write failed')), { once: true });
      tx.addEventListener('abort', () => reject(tx.error ?? new Error('IndexedDB write aborted')), { once: true });
    });
    fn(tx.objectStore(STORE));
    await done;
  }

  async put(key: string, value: unknown): Promise<void> {
    await this.write((s) => s.put(value, key));
  }

  async delete(key: string): Promise<void> {
    await this.write((s) => s.delete(key));
  }

  async keys(prefix: string): Promise<string[]> {
    const keys = await request((await this.store('readonly')).getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`)));
    return keys.map(String);
  }
}
