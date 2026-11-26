// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: MIT

/// <reference lib="dom" />

/**
 * The plugin side of the RPC bridge (Phase 7). Plugin code runs in a sandboxed iframe with no
 * network and no access to the app's storage; the app hands it a MessagePort when it starts,
 * and every request goes through that port, checked by the app against the manifest's
 * `permissions` and the signed-in person's scopes.
 *
 * Imported separately (`@farm-register/module-sdk/rpc-client`): it needs the browser.
 *
 *   const app = await connectToApp();
 *   const records = await app.call('records.query', { kind: 'milk' });
 */
import type { RpcClient, RpcMethod, RpcMethods } from './rpc.ts';

/** Bridge protocol version, sent by the app with the port. */
export const RPC_PROTOCOL = 0;

/** What the app tells a plugin when it starts it. */
export interface PluginContext {
  moduleId: string;
  entry: string;
  /** `en`, `fr`... */
  language: string;
  theme: 'light' | 'dark';
}

export interface ConnectMessage {
  type: 'farm-register:connect';
  protocol: number;
  context: PluginContext;
}

export interface RpcRequest {
  id: number;
  method: RpcMethod;
  params: unknown;
}

export type RpcResponse = { id: number; result: unknown } | { id: number; error: { code: string; message: string } };

/** An RPC call the app refused or that failed. `code` is `not_permitted`, `forbidden`, `invalid`... */
export class RpcError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

export interface AppConnection extends RpcClient {
  context: PluginContext;
}

/** Waits for the app to hand over its port, then returns a client for the RPC API. */
export function connectToApp(target: Window = globalThis as unknown as Window): Promise<AppConnection> {
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as Partial<ConnectMessage> | null;
      // Only the parent page (the app) can start the bridge.
      if (event.source !== target.parent || data?.type !== 'farm-register:connect' || !event.ports[0]) return;
      target.removeEventListener('message', onMessage);
      const port = event.ports[0];
      let next = 1;
      const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
      port.addEventListener('message', (e: MessageEvent<RpcResponse>) => {
        const pending = waiting.get(e.data.id);
        if (!pending) return;
        waiting.delete(e.data.id);
        if ('error' in e.data) pending.reject(new RpcError(e.data.error.code, e.data.error.message));
        else pending.resolve(e.data.result);
      });
      port.start();
      resolve({
        context: data.context as PluginContext,
        call<M extends RpcMethod>(method: M, params: RpcMethods[M]['params']): Promise<RpcMethods[M]['result']> {
          const id = next++;
          return new Promise((res, rej) => {
            waiting.set(id, { resolve: res as (v: unknown) => void, reject: rej });
            port.postMessage({ id, method, params } satisfies RpcRequest);
          });
        },
      });
    };
    target.addEventListener('message', onMessage);
  });
}
