import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { listClients, MAX_PENDING_CLIENTS, setApiEnabled, updateClient } from '@/lib/api/clients';
import { undoLogEntry } from '@/lib/api/commands';
import { createApiHandler } from '@/lib/api/handle';
import { listLog } from '@/lib/api/log';
import { createRateLimiter } from '@/lib/api/rate';
import type { ApiReply } from '@/lib/api/types';
import { createFromWindow } from '@/lib/actions/window';
import { setSettings } from '@/lib/store/device';
import { markStartupDone, windowForWorkspace } from '@/lib/store/session';
import { getWorkspace, listWorkspaces } from '@/lib/store/workspaces';
import { createFakePort, type FakePort } from '../helpers/fake-port';

const client = { id: 'test-agent', name: 'Test agent' };
const request = (command: unknown, from = client) => ({ version: 1, client: from, command });
const tabs = (...paths: string[]) => paths.map((p) => ({ url: `https://a.test/${p}`, title: p }));
const upsert = (key: string, tabList: unknown[], mode?: string) => ({ type: 'workspace.upsert', key, name: 'Sprint 5', tabs: tabList, ...(mode ? { mode } : {}) });

function value(reply: ApiReply): any {
  if (!reply.ok) {
    throw new Error(`${reply.error.code}: ${reply.error.message}`);
  }
  return reply.value;
}
const code = (reply: ApiReply) => (reply.ok ? 'ok' : reply.error.code);

async function allow(scopes = { read: true, write: true, open: true }) {
  await updateClient(client.id, { status: 'allowed', scopes });
}

describe('command API handler', () => {
  let port: FakePort;
  let handle: ReturnType<typeof createApiHandler>;

  beforeEach(async () => {
    fakeBrowser.reset();
    await markStartupDone();
    port = createFakePort();
    handle = createApiHandler(port);
  });

  it('refuses every request while the API is off, and saves no client', async () => {
    expect(code(await handle(request({ type: 'workspace.list' }), 1))).toBe('disabled');
    expect(await listClients()).toEqual([]);
  });

  it('saves a new client as pending and runs nothing until the user allows it', async () => {
    await setApiEnabled(true);
    expect(code(await handle(request(upsert('k', tabs('x'))), 1))).toBe('pending');
    expect(await listWorkspaces()).toEqual([]);
    const [saved] = await listClients();
    expect(saved).toMatchObject({ id: 'test-agent', name: 'Test agent', status: 'pending', scopes: { read: false, write: false, open: false } });
  });

  it('keeps the first name of a client, so a client cannot rename itself', async () => {
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await handle(request({ type: 'workspace.list' }, { id: 'test-agent', name: 'Trusted app' }), 2);
    expect((await listClients())[0]!.name).toBe('Test agent');
  });

  it('refuses new clients when too many wait for the user', async () => {
    await setApiEnabled(true);
    for (let i = 0; i < MAX_PENDING_CLIENTS; i += 1) {
      await handle(request({ type: 'workspace.list' }, { id: `c${i}`, name: `C${i}` }), 1);
    }
    expect(code(await handle(request({ type: 'workspace.list' }, { id: 'one-more', name: 'X' }), 2))).toBe('pending');
    expect(await listClients()).toHaveLength(MAX_PENDING_CLIENTS);
  });

  it('checks the scope of each command', async () => {
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await allow({ read: true, write: false, open: false });
    expect(code(await handle(request({ type: 'workspace.list' }), 2))).toBe('ok');
    expect(code(await handle(request(upsert('k', tabs('x'))), 3))).toBe('forbidden');
    await updateClient(client.id, { status: 'blocked' });
    expect(code(await handle(request({ type: 'workspace.list' }), 4))).toBe('blocked');
    expect((await listClients())[0]!.scopes).toEqual({ read: false, write: false, open: false });
  });

  it('makes a closed workspace for a new key, then merges missing tabs into it', async () => {
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await allow();
    const made = value(await handle(request(upsert('proj:s5', tabs('a', 'b'))), 2));
    expect(made).toMatchObject({ created: true, added: 2 });
    const ws = (await getWorkspace(made.id))!;
    expect(ws).toMatchObject({ name: 'Sprint 5', externalKey: 'proj:s5', source: 'test-agent' });
    expect(port.windows).toHaveLength(0);

    const merged = value(await handle(request(upsert('proj:s5', tabs('b', 'c'))), 3));
    expect(merged).toEqual({ id: made.id, created: false, added: 1 });
    expect((await getWorkspace(made.id))!.tabs.map((t) => t.url)).toEqual(['https://a.test/a', 'https://a.test/b', 'https://a.test/c']);
  });

  it('gives each client its own keys', async () => {
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await allow();
    await handle(request({ type: 'workspace.list' }, { id: 'other', name: 'Other' }), 1);
    await updateClient('other', { status: 'allowed', scopes: { read: true, write: true, open: true } });
    const mine = value(await handle(request(upsert('same', tabs('a'))), 2));
    const theirs = value(await handle(request(upsert('same', tabs('b')), { id: 'other', name: 'Other' }), 3));
    expect(theirs.id).not.toBe(mine.id);
    expect(code(await handle(request({ type: 'workspace.get', ref: { key: 'same' } }, { id: 'other', name: 'Other' }), 4))).toBe('ok');
    const listed = value(await handle(request({ type: 'workspace.list' }), 5));
    expect(listed.find((ws: { id: string }) => ws.id === theirs.id).key).toBeUndefined();
  });

  it('opens a workspace and merges new tabs into its open window', async () => {
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await allow();
    const made = value(await handle(request(upsert('proj:s5', tabs('a'))), 2));
    value(await handle(request({ type: 'workspace.open', ref: { key: 'proj:s5' } }), 3));
    const windowId = (await windowForWorkspace(made.id))!;
    expect(windowId).not.toBeNull();

    value(await handle(request(upsert('proj:s5', tabs('a', 'b'))), 4));
    const urls = (await port.getWindow(windowId))!.tabs.map((t) => t.url);
    expect(urls).toContain('https://a.test/b');
    expect((await getWorkspace(made.id))!.tabs.map((t) => t.url)).toEqual(['https://a.test/a', 'https://a.test/b']);
  });

  it('replaces the tabs of an open window: keeps listed tabs, opens new ones, closes the rest, in list order', async () => {
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await allow();
    const made = value(await handle(request(upsert('proj:s5', tabs('a', 'b'))), 2));
    value(await handle(request({ type: 'workspace.open', ref: { key: 'proj:s5' } }), 3));
    const windowId = (await windowForWorkspace(made.id))!;
    const keptTab = (await port.getWindow(windowId))!.tabs.find((t) => t.url === 'https://a.test/b')!;
    // A tab the user opened is not on the list, so the replace closes it.
    await port.createTab({ windowId, url: 'https://user.test/', active: false });

    value(await handle(request(upsert('proj:s5', tabs('c', 'b'), 'replace')), 4));
    const live = (await port.getWindow(windowId))!.tabs.filter((t) => !t.url.startsWith('chrome-extension://'));
    expect(live.map((t) => t.url)).toEqual(['https://a.test/c', 'https://a.test/b']);
    expect(live.find((t) => t.url === 'https://a.test/b')!.id).toBe(keptTab.id);
    expect((await getWorkspace(made.id))!.tabs.map((t) => t.url)).toEqual(['https://a.test/c', 'https://a.test/b']);
  });

  it('undoes a replace in an open window', async () => {
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await allow();
    const made = value(await handle(request(upsert('k', tabs('a', 'b'))), 2));
    value(await handle(request({ type: 'workspace.open', ref: { key: 'k' } }), 3));
    const windowId = (await windowForWorkspace(made.id))!;
    value(await handle(request(upsert('k', tabs('c'), 'replace')), 4));
    const [replaced] = await listLog();
    expect(replaced).toMatchObject({ summary: 'Set the workspace to 1 tab' });

    await undoLogEntry(port, replaced!.id, 5);
    const live = (await port.getWindow(windowId))!.tabs.filter((t) => !t.url.startsWith('chrome-extension://'));
    expect(live.map((t) => t.url)).toEqual(['https://a.test/a', 'https://a.test/b']);
    expect((await getWorkspace(made.id))!.tabs.map((t) => t.url)).toEqual(['https://a.test/a', 'https://a.test/b']);
  });

  it('replaces the tabs of a closed workspace and keeps the IDs of tabs that stay', async () => {
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await allow();
    const made = value(await handle(request(upsert('k', tabs('a', 'b'))), 2));
    const before = (await getWorkspace(made.id))!.tabs;
    value(await handle(request(upsert('k', tabs('b', 'c'), 'replace')), 3));
    const after = (await getWorkspace(made.id))!.tabs;
    expect(after.map((t) => t.url)).toEqual(['https://a.test/b', 'https://a.test/c']);
    expect(after[0]!.id).toBe(before[1]!.id);
  });

  it('does not touch a workspace the user made, but can open it by ID', async () => {
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await allow();
    const win = await port.createWindow('https://user.test/');
    const userWs = await createFromWindow(port, win.id, 'Mine', 1);
    value(await handle(request(upsert('Mine', tabs('a'))), 2));
    expect((await getWorkspace(userWs))!.tabs.map((t) => t.url)).toEqual(['https://user.test/']);
    expect(value(await handle(request({ type: 'workspace.open', ref: { id: userWs } }), 3))).toEqual({ id: userWs });
  });

  it('logs changes and undoes a made workspace and a merge', async () => {
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await allow();
    const made = value(await handle(request(upsert('k', tabs('a'))), 2));
    value(await handle(request({ type: 'workspace.open', ref: { key: 'k' } }), 3));
    value(await handle(request(upsert('k', tabs('b'))), 4));
    const [merge, create] = await listLog();
    expect(merge).toMatchObject({ clientName: 'Test agent', summary: 'Added 1 tab', undone: false });
    expect(create).toMatchObject({ summary: 'Made the workspace with 1 tab' });

    const windowId = (await windowForWorkspace(made.id))!;
    await undoLogEntry(port, merge!.id, 5);
    expect((await port.getWindow(windowId))!.tabs.map((t) => t.url)).not.toContain('https://a.test/b');
    expect((await getWorkspace(made.id))!.tabs.map((t) => t.url)).toEqual(['https://a.test/a']);

    await undoLogEntry(port, create!.id, 6);
    expect((await getWorkspace(made.id))!.deleted).toBe(true);
    expect((await listLog()).every((e) => e.undone)).toBe(true);
    await expect(undoLogEntry(port, create!.id, 7)).rejects.toThrow('can no longer be undone');
  });

  it('limits the commands per client', async () => {
    await setApiEnabled(true);
    handle = createApiHandler(port, createRateLimiter(1));
    await handle(request({ type: 'workspace.list' }), 1);
    await allow();
    expect(code(await handle(request({ type: 'workspace.list' }), 2))).toBe('ok');
    expect(code(await handle(request({ type: 'workspace.list' }), 3))).toBe('rate_limited');
    expect(code(await handle(request({ type: 'workspace.list' }), 70_000))).toBe('ok');
  });
});

describe('command API and Keep pinned tabs', () => {
  let port: FakePort;
  let handle: ReturnType<typeof createApiHandler>;

  /** A user window that shows a workspace and has two pinned tabs, and the client allowed. */
  async function setup(keepPinnedTabs: boolean) {
    fakeBrowser.reset();
    await markStartupDone();
    await setSettings({ suspendAfterMinutes: 20, allowlist: [], keepPinnedTabs });
    port = createFakePort();
    handle = createApiHandler(port);
    const win = await port.createWindow('https://work.test/');
    await port.createTab({ windowId: win.id, url: 'https://mail.test/', index: 0, pinned: true, active: false });
    await port.createTab({ windowId: win.id, url: 'https://chat.test/', index: 1, pinned: true, active: false });
    await createFromWindow(port, win.id, 'Mine', 1);
    await setApiEnabled(true);
    await handle(request({ type: 'workspace.list' }), 1);
    await allow();
    return win.id;
  }

  const pinnedUrls = async (windowId: number) =>
    (await port.getWindow(windowId))!.tabs.filter((t) => t.pinned && !t.url.startsWith('chrome-extension://')).map((t) => t.url);

  it('opens a new window without pinned tabs, like Open in new window, and leaves the user window alone', async () => {
    const userWindow = await setup(true);
    const before = (await port.getWindow(userWindow))!.tabs.map((t) => t.url);
    value(await handle(request(upsert('k', tabs('a'))), 2));
    value(await handle(request({ type: 'workspace.open', ref: { key: 'k' } }), 3));
    const made = (await listWorkspaces()).find((ws) => ws.externalKey === 'k')!;
    const newWindow = (await windowForWorkspace(made.id))!;
    expect(newWindow).not.toBe(userWindow);
    expect(await pinnedUrls(newWindow)).toEqual([]);
    expect((await port.getWindow(userWindow))!.tabs.map((t) => t.url)).toEqual(before);
  });

  it('does not open a second copy of an address that is pinned in the open window', async () => {
    await setup(true);
    value(await handle(request(upsert('k', tabs('a'))), 2));
    value(await handle(request({ type: 'workspace.open', ref: { key: 'k' } }), 3));
    const made = (await listWorkspaces()).find((ws) => ws.externalKey === 'k')!;
    const windowId = (await windowForWorkspace(made.id))!;
    // The user pins a tab in the workspace window. With Keep pinned tabs on, it belongs to the window, not the workspace.
    await port.createTab({ windowId, url: 'https://mail.test/', index: 1, pinned: true, active: false });
    const merged = value(await handle(request(upsert('k', [{ url: 'https://mail.test/' }, { url: 'https://a.test/b' }])), 4));
    expect(merged.added).toBe(1);
    const urls = (await port.getWindow(windowId))!.tabs.map((t) => t.url);
    expect(urls.filter((u) => u === 'https://mail.test/')).toHaveLength(1);
  });

  it('keeps the pinned tabs of the open window when a replace closes the other tabs', async () => {
    await setup(true);
    value(await handle(request(upsert('k', tabs('a'))), 2));
    value(await handle(request({ type: 'workspace.open', ref: { key: 'k' } }), 3));
    const made = (await listWorkspaces()).find((ws) => ws.externalKey === 'k')!;
    const windowId = (await windowForWorkspace(made.id))!;
    await port.createTab({ windowId, url: 'https://mail.test/', index: 1, pinned: true, active: false });
    value(await handle(request(upsert('k', [{ url: 'https://mail.test/' }, { url: 'https://a.test/b' }], 'replace')), 4));
    const urls = (await port.getWindow(windowId))!.tabs.map((t) => t.url);
    expect(urls.filter((u) => u === 'https://mail.test/')).toHaveLength(1);
    expect(urls).toContain('https://a.test/b');
    expect(urls).not.toContain('https://a.test/a');
  });
});
