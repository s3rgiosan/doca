import { storage } from 'wxt/utils/storage';
import { serial } from '../store/queue';
import { API_SCOPES, ApiError, type ApiClientInfo, type ApiScope } from './types';

/**
 * A client that asked Doca to do something. A new client is pending and has no scopes. Only the
 * user changes the status and the scopes, in Settings.
 */
export interface ApiClient {
  id: string;
  name: string;
  status: 'pending' | 'allowed' | 'blocked';
  scopes: Record<ApiScope, boolean>;
  firstSeenAt: number;
  lastSeenAt: number;
}

/** The most clients that wait for the user. More new clients are refused until the user handles them. */
export const MAX_PENDING_CLIENTS = 20;

const NO_SCOPES: Record<ApiScope, boolean> = { read: false, write: false, open: false };

const enabledItem = storage.defineItem<boolean>('local:api.enabled', { fallback: false });
const clientsItem = storage.defineItem<ApiClient[]>('local:api.clients', { fallback: [] });

/** The command API is off until the user turns it on. */
export function isApiEnabled(): Promise<boolean> {
  return enabledItem.getValue();
}

export function setApiEnabled(enabled: boolean): Promise<void> {
  return serial(() => enabledItem.setValue(enabled));
}

export function listClients(): Promise<ApiClient[]> {
  return clientsItem.getValue();
}

/**
 * Finds the client, or saves it as pending. The last-seen time is updated. A known client keeps the
 * name that the user first saw, so a client cannot pass itself off as another by renaming.
 */
export function touchClient(info: ApiClientInfo, now: number): Promise<ApiClient> {
  return serial(async () => {
    const clients = await clientsItem.getValue();
    const known = clients.find((c) => c.id === info.id);
    if (known) {
      const updated = { ...known, lastSeenAt: now };
      await clientsItem.setValue(clients.map((c) => (c.id === info.id ? updated : c)));
      return updated;
    }
    if (clients.filter((c) => c.status === 'pending').length >= MAX_PENDING_CLIENTS) {
      throw new ApiError('pending', 'Doca has too many clients waiting for approval. Handle them in Doca Settings first.');
    }
    const created: ApiClient = { id: info.id, name: info.name, status: 'pending', scopes: { ...NO_SCOPES }, firstSeenAt: now, lastSeenAt: now };
    await clientsItem.setValue([...clients, created]);
    return created;
  });
}

/** Sets the status and the scopes of a client. A blocked or pending client has no scopes. */
export function updateClient(id: string, change: { status?: ApiClient['status']; scopes?: Partial<Record<ApiScope, boolean>> }): Promise<void> {
  return serial(async () => {
    const clients = await clientsItem.getValue();
    if (!clients.some((c) => c.id === id)) {
      throw new Error('This client does not exist.');
    }
    if (change.status !== undefined && !['pending', 'allowed', 'blocked'].includes(change.status)) {
      throw new Error('This client status does not exist.');
    }
    await clientsItem.setValue(
      clients.map((c) => {
        if (c.id !== id) {
          return c;
        }
        const status = change.status ?? c.status;
        const merged = { ...c.scopes, ...pickScopes(change.scopes) };
        return { ...c, status, scopes: status === 'allowed' ? merged : { ...NO_SCOPES } };
      }),
    );
  });
}

export function removeClient(id: string): Promise<void> {
  return serial(async () => {
    const clients = await clientsItem.getValue();
    await clientsItem.setValue(clients.filter((c) => c.id !== id));
  });
}

/** Throws an `ApiError` when the client may not use the scope. */
export function authorize(client: ApiClient, scope: ApiScope): void {
  if (client.status === 'pending') {
    throw new ApiError('pending', `Doca has not allowed "${client.name}" yet. Allow it in Doca Settings, under Connections.`);
  }
  if (client.status === 'blocked') {
    throw new ApiError('blocked', `Doca blocks "${client.name}".`);
  }
  if (!client.scopes[scope]) {
    throw new ApiError('forbidden', `"${client.name}" does not have the ${scope} permission in Doca.`);
  }
}

function pickScopes(scopes: Partial<Record<ApiScope, boolean>> | undefined): Partial<Record<ApiScope, boolean>> {
  const out: Partial<Record<ApiScope, boolean>> = {};
  for (const scope of API_SCOPES) {
    const value = scopes?.[scope];
    if (typeof value === 'boolean') {
      out[scope] = value;
    }
  }
  return out;
}
