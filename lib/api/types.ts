import type { WorkspaceColor } from '../model/workspace';

/** The version of the request envelope. A request with another version is refused. */
export const API_VERSION = 1;

/** What a client may do. Each scope is granted by the user in Settings. */
export type ApiScope = 'read' | 'write' | 'open';

export const API_SCOPES: readonly ApiScope[] = ['read', 'write', 'open'];

/** A tab in a command: only an address and an optional title. */
export interface ApiTab {
  url: string;
  title?: string;
}

/** Names a workspace by its Doca ID, or by the key that the calling client gave it. */
export type WorkspaceRef = { id: string } | { key: string };

export type ApiCommand =
  | { type: 'workspace.list' }
  | { type: 'workspace.get'; ref: WorkspaceRef }
  | {
      type: 'workspace.upsert';
      key: string;
      /** Used when the workspace is made. An update keeps the name and the colour the user sees. */
      name: string;
      color?: WorkspaceColor;
      tabs: ApiTab[];
      /** `merge` adds missing tabs and keeps the others. `replace` sets the tab list. */
      mode: 'merge' | 'replace';
    }
  | { type: 'workspace.open'; ref: WorkspaceRef };

/** The scope that each command needs. */
export const COMMAND_SCOPE: Record<ApiCommand['type'], ApiScope> = {
  'workspace.list': 'read',
  'workspace.get': 'read',
  'workspace.upsert': 'write',
  'workspace.open': 'open',
};

/** Who sends a request. The ID is the client's own stable name, for example `doca-mcp`. */
export interface ApiClientInfo {
  id: string;
  name: string;
}

export interface ApiRequest {
  version: typeof API_VERSION;
  client: ApiClientInfo;
  command: ApiCommand;
}

export type ApiErrorCode =
  | 'disabled'
  | 'pending'
  | 'blocked'
  | 'forbidden'
  | 'invalid'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'failed';

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export type ApiReply = { ok: true; value: unknown } | { ok: false; error: { code: ApiErrorCode; message: string } };
