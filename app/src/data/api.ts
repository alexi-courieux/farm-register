// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Client of the sync server's API (schema/api/openapi.yaml, types generated in generated/api.ts).
 * Every call can fail with an ApiError (the server's error code) or a NetworkError (no
 * connection): callers treat the second as "try again later", never as a refusal.
 */
import type { FarmEvent } from '@farm-register/core';
import type {
  Author,
  CreatedInvitation,
  CreateInvitationRequest,
  Device,
  EmailStartRequest,
  EmailStartResponse,
  FarmAccess,
  FarmDevice,
  FarmModule,
  Invitation,
  Me,
  MembershipPeriod,
  PullResponse,
  PushResponse,
  Passkey,
  PasskeyChallenge,
  ServerInfo,
  StepUpRequest,
  Session,
  SetMemberRequest,
  SignOutDeviceRequest,
} from './generated/api.ts';

export type * from './generated/api.ts';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** For a 429 (`rate_limited`): how long the server asked to wait, from its Retry-After. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export class NetworkError extends Error {
  constructor(message = 'The server could not be reached') {
    super(message);
    this.name = 'NetworkError';
  }
}

export type Fetch = typeof fetch;

/** A host on this computer or a private network (a self-hosted server at home). */
export function isLocalHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home.arpa')) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/**
 * "https://farm.example.org/" → "https://farm.example.org". Empty for something that isn't a
 * server address. Plain http only for this computer or the local network: elsewhere the
 * sign-in code, the token and the register would travel in clear.
 */
export function normalizeServerUrl(raw: string): string {
  let s = raw.trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocalHost(u.hostname))) return '';
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

/** Retry-After in seconds (what the server sends), as milliseconds; undefined if absent or a date. */
export function readRetryAfter(res: Response): number | undefined {
  const v = res.headers.get('Retry-After');
  if (!v || !/^\d+$/.test(v.trim())) return undefined;
  return Number(v) * 1000;
}

export class ApiClient {
  constructor(
    readonly server: string,
    private readonly token?: string,
    private readonly fetchImpl: Fetch = (...args) => globalThis.fetch(...args),
    private readonly timeoutMs = 30_000,
  ) {}

  withToken(token: string): ApiClient {
    return new ApiClient(this.server, token, this.fetchImpl, this.timeoutMs);
  }

  private async raw(method: string, path: string, body?: BodyInit, contentType?: string): Promise<Response> {
    const headers: Record<string, string> = {};
    if (contentType) headers['Content-Type'] = contentType;
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.server}${path}`, { method, headers, ...(body !== undefined ? { body } : {}), signal: controller.signal });
    } catch (e) {
      throw new NetworkError(e instanceof Error ? e.message : String(e));
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      let code = res.status >= 500 ? 'server_error' : 'error';
      let message = res.statusText;
      try {
        const err = (await res.json()) as { error?: { code?: string; message?: string } };
        code = err.error?.code ?? code;
        message = err.error?.message ?? message;
      } catch {
        // Not JSON: a proxy's error page.
      }
      // A proxy or a server that is starting: try again later, like no connection.
      if (res.status === 502 || res.status === 503 || res.status === 504) throw new NetworkError(message);
      throw new ApiError(res.status, code, message, readRetryAfter(res));
    }
    return res;
  }

  private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.raw(method, path, body === undefined ? undefined : JSON.stringify(body), body === undefined ? undefined : 'application/json');
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  private farm(farmId: string, rest = ''): string {
    return `/v1/farms/${encodeURIComponent(farmId)}${rest}`;
  }

  info = () => this.json<ServerInfo>('GET', '/v1/info');
  emailStart = (body: EmailStartRequest) => this.json<EmailStartResponse>('POST', '/v1/auth/email/start', body);
  emailVerify = (body: { login_id: string; code: string; device: { id: string; name?: string; platform?: string }; display_name?: string; invitation?: string }) => this.json<Session>('POST', '/v1/auth/email/verify', body);
  logout = () => this.json<void>('POST', '/v1/auth/logout');
  /** Passkeys (ADR 0015): sign in with one, or add, list, remove and check this person's own. */
  passkeyStart = () => this.json<PasskeyChallenge>('POST', '/v1/auth/passkey/start');
  passkeyVerify = (body: { challenge_id: string; credential: Record<string, unknown>; device: { id: string; name?: string; platform?: string } }) => this.json<Session>('POST', '/v1/auth/passkey/verify', body);
  myPasskeys = () => this.json<Passkey[]>('GET', '/v1/me/passkeys');
  /** Adding a passkey needs a step-up: a code emailed for 'add_passkey', or one of this person's passkeys (passkeyCheck). */
  passkeyAddStart = (proof: StepUpRequest) => this.json<PasskeyChallenge>('POST', '/v1/me/passkeys/start', proof);
  passkeyAdd = (body: { challenge_id: string; credential: Record<string, unknown>; name?: string; language?: 'en' | 'fr' }) => this.json<Passkey>('POST', '/v1/me/passkeys', body);
  passkeyCheck = () => this.json<PasskeyChallenge>('POST', '/v1/me/passkeys/check');
  removePasskey = (id: string, language?: 'en' | 'fr') => this.json<void>('DELETE', `/v1/me/passkeys/${encodeURIComponent(id)}${language ? `?language=${language}` : ''}`);
  me = () => this.json<Me>('GET', '/v1/me');
  myDevices = () => this.json<Device[]>('GET', '/v1/me/devices');
  /**
   * Signs another of this person's devices out for good, with a code just emailed to them
   * (emailStart with purpose 'sign_out_device'): it deletes the farms it held through this account (ADR 0010).
   */
  signOutDevice = (deviceId: string, body?: SignOutDeviceRequest) => this.json<void>('DELETE', `/v1/me/devices/${encodeURIComponent(deviceId)}`, body);

  createFarm = (body: { id: string; name: string; settings?: Record<string, unknown> }) => this.json<FarmAccess>('POST', '/v1/farms', body);
  getFarm = (farmId: string) => this.json<FarmAccess>('GET', this.farm(farmId));
  /** Removes the farm from the server, for everyone (a full owner, who types the farm's name). */
  deleteFarm = (farmId: string, confirmName: string) => this.json<void>('DELETE', this.farm(farmId), { confirm_name: confirmName });
  updateFarm = (farmId: string, body: { name?: string; settings?: Record<string, unknown> }) => this.json<unknown>('PATCH', this.farm(farmId), body);

  members = (farmId: string) => this.json<MembershipPeriod[]>('GET', this.farm(farmId, '/members'));
  setMember = (farmId: string, userId: string, body: SetMemberRequest) => this.json<MembershipPeriod>('PUT', this.farm(farmId, `/members/${encodeURIComponent(userId)}`), body);
  removeMember = (farmId: string, userId: string) => this.json<void>('DELETE', this.farm(farmId, `/members/${encodeURIComponent(userId)}`));
  invitations = (farmId: string) => this.json<Invitation[]>('GET', this.farm(farmId, '/invitations'));
  invite = (farmId: string, body: CreateInvitationRequest) => this.json<CreatedInvitation>('POST', this.farm(farmId, '/invitations'), body);
  withdrawInvitation = (farmId: string, id: string) => this.json<void>('DELETE', this.farm(farmId, `/invitations/${encodeURIComponent(id)}`));
  acceptInvitation = (token: string) => this.json<FarmAccess>('POST', '/v1/invitations/accept', { token });
  devices = (farmId: string) => this.json<FarmDevice[]>('GET', this.farm(farmId, '/devices'));
  blockDevice = (farmId: string, deviceId: string, block: boolean) => this.json<void>(block ? 'PUT' : 'DELETE', this.farm(farmId, `/devices/${encodeURIComponent(deviceId)}/block`));

  authors = (farmId: string) => this.json<Author[]>('GET', this.farm(farmId, '/authors'));
  putAuthor = (farmId: string, authorId: string, body: { name: string; user_id?: string }) => this.json<Author>('PUT', this.farm(farmId, `/authors/${encodeURIComponent(authorId)}`), body);

  modules = (farmId: string) => this.json<FarmModule[]>('GET', this.farm(farmId, '/modules'));
  putModule = (farmId: string, moduleId: string, body: { version: string; enabled: boolean; manifest: unknown }) => this.json<FarmModule>('PUT', this.farm(farmId, `/modules/${encodeURIComponent(moduleId)}`), body);

  push = (farmId: string, events: readonly FarmEvent[]) => this.json<PushResponse>('POST', this.farm(farmId, '/events'), { events });
  pull = (farmId: string, since: number, limit = 500) => this.json<PullResponse>('GET', this.farm(farmId, `/events?since=${since}&limit=${limit}`));

  /** Sends events through the owner's import (events whose author has no account: ADR 0010). */
  async importEvents(farmId: string, events: readonly FarmEvent[]): Promise<PushResponse> {
    const body = events.map((e) => JSON.stringify(e)).join('\n') + '\n';
    const res = await this.raw('POST', this.farm(farmId, '/import.ndjson'), body, 'application/x-ndjson');
    return (await res.json()) as PushResponse;
  }

  async putAttachment(farmId: string, id: string, data: Blob, mediaType: string): Promise<void> {
    await this.raw('PUT', this.farm(farmId, `/attachments/${encodeURIComponent(id)}`), data, mediaType || 'application/octet-stream');
  }

  async getAttachment(farmId: string, id: string): Promise<Blob> {
    return (await this.raw('GET', this.farm(farmId, `/attachments/${encodeURIComponent(id)}`))).blob();
  }
}
