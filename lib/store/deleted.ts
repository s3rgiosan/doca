import { storage } from 'wxt/utils/storage';
import type { Workspace } from '../model/workspace';
import { serial } from './queue';

// Local storage keeps the copies after a browser restart and after a reload or update of Doca.
// Each write copies the stored record first, because `getValue` returns the shared fallback object when the key is missing.
const deletedItem = storage.defineItem<Record<string, DeletedWorkspace>>('local:deleted', { fallback: {} });

/** The key that earlier versions used. Session storage clears when the browser quits. */
const SESSION_KEY = 'session:deleted';

/** A workspace as it was before its delete, so that a restore can bring it back. */
export interface DeletedWorkspace {
  /** The record before the delete, with its tabs. */
  ws: Workspace;
  /** The window that showed the workspace, or null when it was closed. */
  windowId: number | null;
  /** The skip flag of the startup overlap fallback before the delete. */
  skipFallback: boolean;
  /** Saved tab IDs that could not open in the window of the workspace. */
  notOpened: string[];
  deletedAt: number;
}

/** The number of deleted workspaces that a restore can bring back. Older ones are forgotten. */
export const DELETED_KEPT = 10;

/** How long a copy stays restorable: 30 days. */
export const DELETED_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Returns the copies that are not expired at `now`, newest first, at most `DELETED_KEPT`. */
function prune(all: Record<string, DeletedWorkspace>, now: number): DeletedWorkspace[] {
  return Object.values(all)
    .filter((item) => item.deletedAt > now - DELETED_TTL_MS)
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, DELETED_KEPT);
}

function toRecord(items: DeletedWorkspace[]): Record<string, DeletedWorkspace> {
  return Object.fromEntries(items.map((item) => [item.ws.id, item]));
}

/** Keeps the copy. The delete time of the copy is the current time for the pruning. */
export function rememberDeleted(entry: DeletedWorkspace): Promise<void> {
  return serial(async () => {
    const all = { ...(await deletedItem.getValue()), [entry.ws.id]: entry };
    await deletedItem.setValue(toRecord(prune(all, entry.deletedAt)));
  });
}

/** Returns the copy of the workspace, or null when there is none or it expired at `now`. */
export async function getDeleted(wsId: string, now: number): Promise<DeletedWorkspace | null> {
  return prune(await deletedItem.getValue(), now).find((item) => item.ws.id === wsId) ?? null;
}

/** Returns the copies that are not expired at `now`, newest first. */
export async function listDeleted(now: number): Promise<DeletedWorkspace[]> {
  return prune(await deletedItem.getValue(), now);
}

export function forgetDeleted(wsId: string): Promise<void> {
  return serial(async () => {
    const all = { ...(await deletedItem.getValue()) };
    delete all[wsId];
    await deletedItem.setValue(all);
  });
}

/** Moves the copies in session storage to local storage. A local copy wins over a session copy of the same workspace. */
export function migrateSessionDeleted(now: number): Promise<void> {
  return serial(async () => {
    const session = await storage.getItem<Record<string, DeletedWorkspace>>(SESSION_KEY);
    if (!session) {
      return;
    }
    const all = { ...session, ...(await deletedItem.getValue()) };
    await deletedItem.setValue(toRecord(prune(all, now)));
    await storage.removeItem(SESSION_KEY);
  });
}
