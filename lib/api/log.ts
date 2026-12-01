import { storage } from 'wxt/utils/storage';
import type { SavedTab } from '../model/workspace';
import { serial } from '../store/queue';

/** What Undo needs for one change. */
export type ApiUndo =
  | { kind: 'created'; wsId: string }
  | { kind: 'merged'; wsId: string; addedTabIds: string[] }
  | { kind: 'replaced'; wsId: string; previousTabs: SavedTab[] };

/** One change that a client made. Reads and opens are not logged, because they change no workspace. */
export interface ApiLogEntry {
  id: string;
  at: number;
  clientId: string;
  clientName: string;
  wsId: string;
  wsName: string;
  /** A short text for the activity list, for example "Made the workspace with 12 tabs". */
  summary: string;
  /** Null when the change cannot be undone any more. */
  undo: ApiUndo | null;
  undone: boolean;
}

/** The log keeps the newest entries. */
export const MAX_LOG_ENTRIES = 200;
/** Only the newest entries keep their undo data, because a replaced tab list can be large. */
export const UNDO_KEPT = 20;

const logItem = storage.defineItem<ApiLogEntry[]>('local:api.log', { fallback: [] });

/** Returns the entries, newest first. */
export function listLog(): Promise<ApiLogEntry[]> {
  return logItem.getValue();
}

export function addLogEntry(entry: Omit<ApiLogEntry, 'id' | 'undone'>): Promise<ApiLogEntry> {
  return serial(async () => {
    const created: ApiLogEntry = { ...entry, id: crypto.randomUUID(), undone: false };
    const entries = [created, ...(await logItem.getValue())]
      .slice(0, MAX_LOG_ENTRIES)
      .map((e, index) => (index < UNDO_KEPT ? e : { ...e, undo: null }));
    await logItem.setValue(entries);
    return created;
  });
}

export async function getLogEntry(id: string): Promise<ApiLogEntry | null> {
  return (await logItem.getValue()).find((e) => e.id === id) ?? null;
}

export function markUndone(id: string): Promise<void> {
  return serial(async () => {
    const entries = await logItem.getValue();
    await logItem.setValue(entries.map((e) => (e.id === id ? { ...e, undone: true, undo: null } : e)));
  });
}
