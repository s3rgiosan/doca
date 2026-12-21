import { beforeEach, describe, expect, it } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { newWorkspace } from '@/lib/model/workspace';
import {
  DELETED_TTL_MS,
  forgetDeleted,
  getDeleted,
  listDeleted,
  migrateSessionDeleted,
  rememberDeleted,
  type DeletedWorkspace,
} from '@/lib/store/deleted';

const entry = (id: string, deletedAt: number): DeletedWorkspace => ({
  ws: newWorkspace({ id, name: id, deviceId: 'd', now: 0 }),
  windowId: null,
  skipFallback: false,
  notOpened: [],
  deletedAt,
});

const storedIds = async (area: 'local' | 'session') => Object.keys(((await browser.storage[area].get('deleted')).deleted ?? {}) as object);

describe('deleted store', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('keeps copies in local storage', async () => {
    await rememberDeleted(entry('a', 1));
    expect(await storedIds('local')).toEqual(['a']);
    expect(await storedIds('session')).toEqual([]);
  });

  it('keeps the 10 newest copies', async () => {
    for (let i = 0; i <= 10; i++) {
      await rememberDeleted(entry(`w${i}`, i));
    }
    expect((await listDeleted(10)).map((d) => d.ws.id)).toEqual(['w10', 'w9', 'w8', 'w7', 'w6', 'w5', 'w4', 'w3', 'w2', 'w1']);
  });

  it('hides a copy after 30 days', async () => {
    await rememberDeleted(entry('a', 0));
    expect(await getDeleted('a', DELETED_TTL_MS - 1)).not.toBeNull();
    expect(await getDeleted('a', DELETED_TTL_MS)).toBeNull();
    expect(await listDeleted(DELETED_TTL_MS)).toEqual([]);
  });

  it('drops expired copies on a write', async () => {
    await rememberDeleted(entry('a', 0));
    await rememberDeleted(entry('b', DELETED_TTL_MS));
    expect(await storedIds('local')).toEqual(['b']);
  });

  it('forgets a copy', async () => {
    await rememberDeleted(entry('a', 1));
    await forgetDeleted('a');
    expect(await getDeleted('a', 1)).toBeNull();
  });

  it('moves session copies to local storage', async () => {
    await browser.storage.session.set({ deleted: { a: entry('a', 5), old: entry('old', 0) } });
    await rememberDeleted(entry('b', 6));
    await migrateSessionDeleted(DELETED_TTL_MS + 1);
    expect((await listDeleted(DELETED_TTL_MS + 1)).map((d) => d.ws.id)).toEqual(['b', 'a']);
    expect(await storedIds('session')).toEqual([]);
  });

  it('migrates nothing when the session holds no copies', async () => {
    await rememberDeleted(entry('a', 1));
    await migrateSessionDeleted(2);
    expect((await listDeleted(2)).map((d) => d.ws.id)).toEqual(['a']);
  });
});
