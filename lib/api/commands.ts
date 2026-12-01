import { switchToWorkspace } from '../actions/open';
import { saveWindow } from '../actions/save';
import { colorForNew, deleteWorkspace, openMissingTabs } from '../actions/window';
import type { BrowserPort, PortTab } from '../browser/port';
import { parseManagerUrl } from '../model/manager-url';
import { newWorkspace, normalizeUrl, workspaceColor, type SavedTab, type Workspace } from '../model/workspace';
import { getDeviceId, getSettings } from '../store/device';
import { getTabMap, setRestoring, windowForWorkspace } from '../store/session';
import { getWorkspace, listWorkspaces, putWorkspace, updateWorkspace } from '../store/workspaces';
import { addLogEntry, getLogEntry, markUndone, type ApiUndo } from './log';
import { ApiError, type ApiClientInfo, type ApiCommand, type ApiTab, type WorkspaceRef } from './types';
import { MAX_WORKSPACE_TABS } from './validate';

type Upsert = Extract<ApiCommand, { type: 'workspace.upsert' }>;

/** Runs a checked command for a client that has the scope. Returns the reply value. */
export function runCommand(port: BrowserPort, command: ApiCommand, client: ApiClientInfo, now: number): Promise<unknown> {
  switch (command.type) {
    case 'workspace.list':
      return listForClient(port, client);
    case 'workspace.get':
      return getForClient(port, command.ref, client);
    case 'workspace.upsert':
      return upsert(port, command, client, now);
    case 'workspace.open':
      return openForClient(port, command.ref, client);
  }
}

/** A key names a workspace only for the client that gave it, so two clients never meet on one key. */
async function findByKey(key: string, clientId: string): Promise<Workspace | null> {
  return (await listWorkspaces()).find((ws) => ws.externalKey === key && ws.source === clientId) ?? null;
}

async function resolve(ref: WorkspaceRef, clientId: string): Promise<Workspace> {
  const ws = 'id' in ref ? await getWorkspace(ref.id) : await findByKey(ref.key, clientId);
  if (!ws || ws.deleted) {
    throw new ApiError('not_found', 'This workspace does not exist.');
  }
  return ws;
}

/** The window that shows the workspace, when it is still open. */
async function openWindow(port: BrowserPort, wsId: string): Promise<number | null> {
  const windowId = await windowForWorkspace(wsId);
  return windowId !== null && (await port.getWindow(windowId)) !== null ? windowId : null;
}

async function summary(port: BrowserPort, ws: Workspace, clientId: string) {
  return {
    id: ws.id,
    name: ws.name,
    color: workspaceColor(ws),
    ...(ws.source === clientId && ws.externalKey !== undefined ? { key: ws.externalKey } : {}),
    tabCount: ws.tabs.length,
    open: (await openWindow(port, ws.id)) !== null,
  };
}

async function listForClient(port: BrowserPort, client: ApiClientInfo) {
  const workspaces = await listWorkspaces();
  return Promise.all(workspaces.map((ws) => summary(port, ws, client.id)));
}

async function getForClient(port: BrowserPort, ref: WorkspaceRef, client: ApiClientInfo) {
  const ws = await resolve(ref, client.id);
  return {
    ...(await summary(port, ws, client.id)),
    tabs: ws.tabs.map((tab) => ({ url: tab.finalUrl || tab.url, title: tab.title, pinned: tab.pinned })),
  };
}

/** The pinned tabs of a window, without the Doca tab. With Keep pinned tabs on, these belong to the window. */
function windowPinned(port: BrowserPort, tabs: PortTab[]): PortTab[] {
  return tabs.filter((tab) => tab.pinned && parseManagerUrl(port.managerBase, tab.url) === null);
}

const tabUrl = (tab: PortTab) => normalizeUrl(tab.pendingUrl || tab.url);

/**
 * The addresses pinned in the window when Keep pinned tabs is on. These tabs belong to the window, not
 * the workspace, so a client must not open them a second time.
 */
async function keptPinnedUrls(port: BrowserPort, windowId: number): Promise<Set<string>> {
  if (!(await getSettings()).keepPinnedTabs) {
    return new Set();
  }
  const win = await port.getWindow(windowId);
  return new Set(windowPinned(port, win?.tabs ?? []).map(tabUrl));
}

/**
 * Sets the tabs of an open workspace window to the saved list. A window tab whose address is on the list
 * stays, the missing tabs open in the background, and the other tabs close. The Doca tab stays, and so do
 * the pinned tabs when Keep pinned tabs is on. The tabs end in the order of the list.
 */
async function setWindowTabs(port: BrowserPort, wsId: string, windowId: number, tabs: SavedTab[], now: number): Promise<void> {
  // Saves wait while the tabs change, so a save cannot write a half-changed window.
  await setRestoring(wsId, now);
  try {
    const written = await updateWorkspace(wsId, (ws) => (ws.deleted ? null : { ...ws, tabs }), now);
    if (!written) {
      return;
    }
    await openMissingTabs(port, windowId, written);
    const win = await port.getWindow(windowId);
    if (!win) {
      return;
    }
    const { keepPinnedTabs } = await getSettings();
    const stays = (tab: PortTab) => parseManagerUrl(port.managerBase, tab.url) !== null || (keepPinnedTabs && tab.pinned);
    const savedIdOf = new Map<string, string>();
    for (const saved of written.tabs) {
      savedIdOf.set(normalizeUrl(saved.url), saved.id);
      savedIdOf.set(normalizeUrl(saved.finalUrl), saved.id);
    }
    // One window tab per saved tab. A second tab with the same address closes.
    const shown = new Map<string, number>();
    const close: number[] = [];
    for (const tab of win.tabs) {
      if (stays(tab)) {
        continue;
      }
      const savedId = savedIdOf.get(tabUrl(tab));
      if (savedId !== undefined && !shown.has(savedId)) {
        shown.set(savedId, tab.id);
      } else {
        close.push(tab.id);
      }
    }
    // A window closes with its last tab, so one tab stays when every tab would close.
    if (close.length > 0 && close.length === win.tabs.length) {
      close.shift();
    }
    if (close.length > 0) {
      await port.removeTabs(close);
    }
    const order = written.tabs.filter((saved) => !saved.pinned).flatMap((saved) => {
      const tabId = shown.get(saved.id);
      return tabId === undefined ? [] : [tabId];
    });
    if (order.length > 1) {
      await port.moveTabs(order, windowId, -1);
    }
  } finally {
    await setRestoring(wsId, null);
  }
  await saveWindow(port, windowId, now);
}

/**
 * Focuses the workspace window, or opens the workspace in a new window, like Open in new window in Doca.
 * A client works in the background, so it never switches the window that the user works in.
 */
async function openForClient(port: BrowserPort, ref: WorkspaceRef, client: ApiClientInfo) {
  const ws = await resolve(ref, client.id);
  await switchToWorkspace(port, ws.id);
  return { id: ws.id };
}

const toSaved = (tab: ApiTab, index: number): SavedTab => ({
  id: crypto.randomUUID(),
  url: tab.url,
  finalUrl: tab.url,
  title: tab.title ?? tab.url,
  pinned: false,
  index,
});

const plural = (n: number) => `${n} ${n === 1 ? 'tab' : 'tabs'}`;

/**
 * Makes the workspace with the client's key, or updates it. A new workspace is saved closed; the
 * client opens it with `workspace.open`. An update keeps the name and the colour, which the user may
 * have changed. A merge into an open window opens the new tabs there in the background, discarded.
 * A replace into an open window also closes the tabs that are not on the list.
 */
async function upsert(port: BrowserPort, cmd: Upsert, client: ApiClientInfo, now: number) {
  const existing = await findByKey(cmd.key, client.id);
  if (!existing) {
    const id = crypto.randomUUID();
    const ws = newWorkspace({
      id,
      name: cmd.name,
      deviceId: await getDeviceId(),
      now,
      tabs: cmd.tabs.slice(0, MAX_WORKSPACE_TABS).map(toSaved),
      color: await colorForNew(cmd.color),
      externalKey: cmd.key,
      source: client.id,
    });
    await putWorkspace(ws, now);
    await log(client, ws, `Made the workspace with ${plural(ws.tabs.length)}`, { kind: 'created', wsId: id }, now);
    return { id, created: true, added: ws.tabs.length };
  }

  const windowId = await openWindow(port, existing.id);
  if (cmd.mode === 'replace') {
    let before = existing;
    let wanted = cmd.tabs;
    if (windowId !== null) {
      // Save the window first, so that Undo puts back the tabs as the user last saw them.
      await saveWindow(port, windowId, now);
      before = (await getWorkspace(existing.id)) ?? existing;
      const pinned = await keptPinnedUrls(port, windowId);
      wanted = wanted.filter((tab) => !pinned.has(normalizeUrl(tab.url)));
    }
    const kept = new Map(before.tabs.map((tab) => [normalizeUrl(tab.url), tab]));
    const tabs = wanted.slice(0, MAX_WORKSPACE_TABS).map((tab, index) => {
      const same = kept.get(normalizeUrl(tab.url));
      return same ? { ...same, index } : toSaved(tab, index);
    });
    if (windowId === null) {
      await updateWorkspace(existing.id, (ws) => (ws.deleted ? null : { ...ws, tabs }), now);
    } else {
      await setWindowTabs(port, existing.id, windowId, tabs, now);
    }
    await log(client, before, `Set the workspace to ${plural(tabs.length)}`, { kind: 'replaced', wsId: existing.id, previousTabs: before.tabs }, now);
    return { id: existing.id, created: false, added: tabs.length };
  }

  const known = new Set(existing.tabs.flatMap((tab) => [normalizeUrl(tab.url), normalizeUrl(tab.finalUrl)]));
  if (windowId !== null) {
    for (const url of await keptPinnedUrls(port, windowId)) {
      known.add(url);
    }
  }
  const missing = cmd.tabs.filter((tab) => !known.has(normalizeUrl(tab.url)));
  if (existing.tabs.length + missing.length > MAX_WORKSPACE_TABS) {
    throw new ApiError('invalid', `The workspace would have more than ${MAX_WORKSPACE_TABS} tabs.`);
  }
  if (missing.length === 0) {
    return { id: existing.id, created: false, added: 0 };
  }
  const added = missing.map((tab, i) => toSaved(tab, existing.tabs.length + i));
  const append = (ws: Workspace) => (ws.deleted ? null : { ...ws, tabs: [...ws.tabs, ...added] });
  if (windowId === null) {
    await updateWorkspace(existing.id, append, now);
  } else {
    // Saves wait while the tabs open, so a save cannot drop the new tabs before they show in the window.
    await setRestoring(existing.id, now);
    try {
      const written = await updateWorkspace(existing.id, append, now);
      if (written) {
        await openMissingTabs(port, windowId, written);
      }
    } finally {
      await setRestoring(existing.id, null);
    }
    await saveWindow(port, windowId, now);
  }
  await log(client, existing, `Added ${plural(added.length)}`, { kind: 'merged', wsId: existing.id, addedTabIds: added.map((tab) => tab.id) }, now);
  return { id: existing.id, created: false, added: added.length };
}

async function log(client: ApiClientInfo, ws: Workspace, text: string, undo: ApiUndo, now: number): Promise<void> {
  await addLogEntry({ at: now, clientId: client.id, clientName: client.name, wsId: ws.id, wsName: ws.name, summary: text, undo });
}

/**
 * Undoes a logged change: deletes a workspace that a client made, removes the tabs that a merge
 * added (and closes them in an open window), or puts back the tabs that a replace changed (also in an
 * open window).
 */
export async function undoLogEntry(port: BrowserPort, entryId: string, now: number): Promise<void> {
  const entry = await getLogEntry(entryId);
  if (!entry || !entry.undo) {
    throw new Error('This change can no longer be undone.');
  }
  const undo = entry.undo;
  const ws = await getWorkspace(undo.wsId);
  if (!ws || ws.deleted) {
    await markUndone(entryId);
    return;
  }
  if (undo.kind === 'created') {
    await deleteWorkspace(port, undo.wsId, now);
  } else if (undo.kind === 'merged') {
    const remove = new Set(undo.addedTabIds);
    const windowId = await openWindow(port, undo.wsId);
    if (windowId !== null) {
      const browserTabIds = [...(await getTabMap())].filter(([, savedId]) => remove.has(savedId)).map(([tabId]) => tabId);
      if (browserTabIds.length > 0) {
        await port.removeTabs(browserTabIds);
      }
    }
    await updateWorkspace(
      undo.wsId,
      (current) => {
        if (current.deleted) {
          return null;
        }
        const tabs = current.tabs.filter((tab) => !remove.has(tab.id)).map((tab, index) => ({ ...tab, index }));
        return tabs.length === current.tabs.length ? null : { ...current, tabs };
      },
      now,
    );
    if (windowId !== null) {
      await saveWindow(port, windowId, now);
    }
  } else {
    const windowId = await openWindow(port, undo.wsId);
    if (windowId === null) {
      await updateWorkspace(undo.wsId, (current) => (current.deleted ? null : { ...current, tabs: undo.previousTabs }), now);
    } else {
      await setWindowTabs(port, undo.wsId, windowId, undo.previousTabs, now);
    }
  }
  await markUndone(entryId);
}
