import { openWorkspace, switchToWorkspace } from '../actions/open';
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
 * Focuses the workspace window, or opens the workspace in a new window. A client works in the background,
 * so it never switches the window that the user works in. With Keep pinned tabs on, the new window gets a
 * pinned copy of each pinned tab of the window the user had focused last, as a switch in that window would keep them.
 */
async function openForClient(port: BrowserPort, ref: WorkspaceRef, client: ApiClientInfo) {
  const ws = await resolve(ref, client.id);
  if ((await openWindow(port, ws.id)) !== null) {
    await switchToWorkspace(port, ws.id);
    return { id: ws.id };
  }
  const { keepPinnedTabs } = await getSettings();
  const lastId = keepPinnedTabs ? await port.getLastFocusedWindowId() : null;
  const last = lastId === null ? null : await port.getWindow(lastId);
  const pinned = last ? windowPinned(port, last.tabs) : [];
  const windowId = await openWorkspace(port, ws.id);
  if (pinned.length > 0) {
    const win = await port.getWindow(windowId);
    const open = new Set(windowPinned(port, win?.tabs ?? []).map(tabUrl));
    let index = 1;
    for (const tab of pinned) {
      if (open.has(tabUrl(tab))) {
        continue;
      }
      open.add(tabUrl(tab));
      try {
        await port.createTab({ windowId, url: tab.pendingUrl || tab.url, index: index++, pinned: true, active: false });
      } catch (error) {
        console.warn(`Doca could not copy the pinned tab ${tab.url}`, error);
      }
    }
  }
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
    if (windowId !== null) {
      throw new ApiError('conflict', 'The workspace is open in a window. Use mode "merge", or close the window first.');
    }
    const kept = new Map(existing.tabs.map((tab) => [normalizeUrl(tab.url), tab]));
    const tabs = cmd.tabs.slice(0, MAX_WORKSPACE_TABS).map((tab, index) => {
      const same = kept.get(normalizeUrl(tab.url));
      return same ? { ...same, index } : toSaved(tab, index);
    });
    await updateWorkspace(existing.id, (ws) => (ws.deleted ? null : { ...ws, tabs }), now);
    await log(client, existing, `Set the workspace to ${plural(tabs.length)}`, { kind: 'replaced', wsId: existing.id, previousTabs: existing.tabs }, now);
    return { id: existing.id, created: false, added: tabs.length };
  }

  const known = new Set(existing.tabs.flatMap((tab) => [normalizeUrl(tab.url), normalizeUrl(tab.finalUrl)]));
  // With Keep pinned tabs on, the window's pinned tabs are not saved in the workspace, so an address that is
  // already pinned in the window would open a second time.
  if (windowId !== null && (await getSettings()).keepPinnedTabs) {
    const win = await port.getWindow(windowId);
    for (const tab of windowPinned(port, win?.tabs ?? [])) {
      known.add(tabUrl(tab));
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
 * added (and closes them in an open window), or puts back the tabs that a replace changed.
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
    if ((await openWindow(port, undo.wsId)) !== null) {
      throw new Error('Close the window of this workspace, then undo again.');
    }
    await updateWorkspace(undo.wsId, (current) => (current.deleted ? null : { ...current, tabs: undo.previousTabs }), now);
  }
  await markUndone(entryId);
}
