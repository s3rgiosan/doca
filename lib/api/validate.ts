import { EXTERNAL_KEY_PATTERN, MAX_IMPORT_TABS, MAX_IMPORT_TEXT_LENGTH } from '../io/transfer';
import { isWorkspaceColor, normalizeUrl } from '../model/workspace';
import { API_VERSION, ApiError, type ApiClientInfo, type ApiCommand, type ApiRequest, type ApiTab, type WorkspaceRef } from './types';

/** The most tabs that one command can carry. */
export const MAX_COMMAND_TABS = 200;
/** The most tabs that a workspace can have after a merge. It is the import limit. */
export const MAX_WORKSPACE_TABS = MAX_IMPORT_TABS;
export const MAX_URL_LENGTH = 2048;
export const MAX_CLIENT_NAME_LENGTH = 100;

const CLIENT_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const invalid = (message: string) => new ApiError('invalid', message);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads the envelope and the client. The command is read on its own, after the consent checks. */
export function parseEnvelope(raw: unknown): { client: ApiClientInfo; command: unknown } {
  if (!isRecord(raw)) {
    throw invalid('The request is not an object.');
  }
  if (raw.version !== API_VERSION) {
    throw invalid(`This version of Doca reads API version ${API_VERSION}.`);
  }
  if (!isRecord(raw.client) || typeof raw.client.id !== 'string' || !CLIENT_ID_PATTERN.test(raw.client.id)) {
    throw invalid('client.id must be 1 to 64 characters: lowercase letters, digits, ".", "_" or "-", starting with a letter or digit.');
  }
  const name = typeof raw.client.name === 'string' ? raw.client.name.trim() : '';
  if (name === '' || name.length > MAX_CLIENT_NAME_LENGTH) {
    throw invalid(`client.name must be 1 to ${MAX_CLIENT_NAME_LENGTH} characters.`);
  }
  return { client: { id: raw.client.id, name }, command: raw.command };
}

/** Reads and checks a command. It throws an `ApiError` with the code `invalid` for a bad command. */
export function parseCommand(raw: unknown): ApiCommand {
  if (!isRecord(raw) || typeof raw.type !== 'string') {
    throw invalid('The command has no type.');
  }
  switch (raw.type) {
    case 'workspace.list':
      return { type: 'workspace.list' };
    case 'workspace.get':
    case 'workspace.open':
      return { type: raw.type, ref: parseRef(raw.ref) };
    case 'workspace.upsert':
      return parseUpsert(raw);
    default:
      throw invalid(`Unknown command "${raw.type.slice(0, 50)}".`);
  }
}

/** Builds a full request for tests and for transports that already split the parts. */
export function parseRequest(raw: unknown): ApiRequest {
  const { client, command } = parseEnvelope(raw);
  return { version: API_VERSION, client, command: parseCommand(command) };
}

function parseRef(raw: unknown): WorkspaceRef {
  if (isRecord(raw) && typeof raw.id === 'string' && UUID_PATTERN.test(raw.id)) {
    return { id: raw.id };
  }
  if (isRecord(raw) && typeof raw.key === 'string' && EXTERNAL_KEY_PATTERN.test(raw.key)) {
    return { key: raw.key };
  }
  throw invalid('ref must be { id } with a workspace ID or { key } with a workspace key.');
}

function parseUpsert(raw: Record<string, unknown>): ApiCommand {
  if (typeof raw.key !== 'string' || !EXTERNAL_KEY_PATTERN.test(raw.key)) {
    throw invalid('key must be 1 to 200 characters: letters, digits, ".", "_", ":", "/" or "-".');
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (name === '' || name.length > MAX_IMPORT_TEXT_LENGTH) {
    throw invalid(`name must be 1 to ${MAX_IMPORT_TEXT_LENGTH} characters.`);
  }
  if (raw.color !== undefined && !isWorkspaceColor(raw.color)) {
    throw invalid('color is not a Doca colour.');
  }
  const mode = raw.mode ?? 'merge';
  if (mode !== 'merge' && mode !== 'replace') {
    throw invalid('mode must be "merge" or "replace".');
  }
  return {
    type: 'workspace.upsert',
    key: raw.key,
    name,
    ...(raw.color === undefined ? {} : { color: raw.color }),
    tabs: parseTabs(raw.tabs),
    mode,
  };
}

/** Checks each tab and drops repeated addresses. Only http and https addresses are accepted. */
export function parseTabs(raw: unknown): ApiTab[] {
  if (!Array.isArray(raw)) {
    throw invalid('tabs must be a list.');
  }
  if (raw.length > MAX_COMMAND_TABS) {
    throw invalid(`A command can carry at most ${MAX_COMMAND_TABS} tabs.`);
  }
  const seen = new Set<string>();
  const tabs: ApiTab[] = [];
  raw.forEach((item, index) => {
    if (!isRecord(item) || typeof item.url !== 'string') {
      throw invalid(`Tab ${index + 1} has no url.`);
    }
    if (item.url.length > MAX_URL_LENGTH || !isWebUrl(item.url)) {
      throw invalid(`Tab ${index + 1} must have an http or https url of at most ${MAX_URL_LENGTH} characters.`);
    }
    if (item.title !== undefined && typeof item.title !== 'string') {
      throw invalid(`The title of tab ${index + 1} must be text.`);
    }
    const key = normalizeUrl(item.url);
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, MAX_IMPORT_TEXT_LENGTH) : '';
    tabs.push(title === '' ? { url: item.url } : { url: item.url, title });
  });
  return tabs;
}

function isWebUrl(text: string): boolean {
  try {
    const { protocol } = new URL(text);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
