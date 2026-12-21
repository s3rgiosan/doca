# Recently Deleted Workspaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep copies of deleted workspaces in local storage for 30 days and let the user restore them from a new **Recently deleted** section in Settings.

**Architecture:** The copies move out of `lib/store/session.ts` into a new `lib/store/deleted.ts` backed by `local:deleted`, with pruning by age and count. `restoreWorkspace` gains a closed restore. Two message changes (`list-deleted`, `restore-workspace` with `open: false`) feed a new `RecentlyDeleted` Settings section modelled on `Connections`.

**Tech Stack:** TypeScript, WXT 0.21 (`wxt/utils/storage`, `wxt/testing/fake-browser`), Preact, Vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-21-recently-deleted-design.md`

## Global Constraints

- Copies are kept 30 days: `DELETED_TTL_MS = 30 * 24 * 60 * 60 * 1000`.
- At most the 10 newest copies: `DELETED_KEPT = 10` (unchanged value).
- Storage key: `local:deleted`. The old `session:deleted` is read once at boot, moved, then removed.
- **Undo** (`restore-workspace` without `open`) behaves exactly as today.
- A restore from the list never opens a window, and sets the startup skip flag of the restored ID to `true`.
- Restore always writes a new ID; the tombstone of the old ID stays.
- Deleted workspaces stay out of Export and Import. No Command API change.
- Code comments in STE, describing the code as it is now.
- Commit on `main`. Run `npm run build` after every code change.

## Review Focus

1. A copy that expires between the list load and the click on **Restore**: the restore refuses with "This workspace can no longer be restored." and the list reloads without it. Test in Task 2.
2. The same copy restored twice, once by **Undo** and once from the list (or from the settings page and the Doca tab at once): the second refuses, and only one live workspace exists. Covered by the existing "restores a workspace once only" test; Task 3 reloads the list after every reply, ok or not.
3. Copies left in `session:deleted` by the version before this one cannot be migrated: Chrome clears session storage when the extension reloads or updates. The final review replaced the migration with `pruneDeleted(now)` at boot.
4. A copy read after 30 days that was never pruned by a write (no delete since): `listDeleted` and `getDeleted` both hide it. Test in Task 1.
5. A restored name that equals a live workspace name: the restore succeeds and both show. No test needed beyond the existing restore test; Doca allows equal names.

---

### Task 1: Deleted-copy store in local storage

**Files:**
- Create: `lib/store/deleted.ts`
- Modify: `lib/store/session.ts:12` (remove `deletedItem`), `lib/store/session.ts:~127-163` (remove `DeletedWorkspace`, `DELETED_KEPT`, `rememberDeleted`, `getDeleted`, `forgetDeleted`)
- Modify: `lib/actions/window.ts:5-16` (import from `../store/deleted`)
- Modify: `tests/actions/undo.test.ts:10` (import `getDeleted` from `@/lib/store/deleted`, pass `now`)
- Test: `tests/store/deleted.test.ts`

**Interfaces:**
- Produces, all in `lib/store/deleted.ts`:
  - `interface DeletedWorkspace` (moved as is from `session.ts`)
  - `const DELETED_KEPT = 10`, `const DELETED_TTL_MS = 2_592_000_000`
  - `rememberDeleted(entry: DeletedWorkspace): Promise<void>` — prunes with `entry.deletedAt` as now
  - `getDeleted(wsId: string, now: number): Promise<DeletedWorkspace | null>` — null when expired
  - `forgetDeleted(wsId: string): Promise<void>`
  - `listDeleted(now: number): Promise<DeletedWorkspace[]>` — newest first, expired left out
  - `migrateSessionDeleted(now: number): Promise<void>`
- Writes go through `serial` from `./queue`, and copy the record before a change, as `session.ts` does.

- [ ] **Step 1: Write the failing tests** in `tests/store/deleted.test.ts` (`beforeEach`: `fakeBrowser.reset()`; helper `entry(id, deletedAt)` builds a `DeletedWorkspace` from `newWorkspace({ id, name: id, deviceId: 'd', now: 0 })`, `windowId: null`, `skipFallback: false`, `notOpened: []`):
  - `keeps copies in local storage`: `rememberDeleted(entry('a', 1))`, then `expect(await browser.storage.local.get('deleted')).toHaveProperty('deleted.a')` and `browser.storage.session.get('deleted')` has no `deleted`.
  - `keeps the 10 newest copies`: remember `w0`..`w10` with `deletedAt` 0..10; `(await listDeleted(10)).map((d) => d.ws.id)` equals `['w10', 'w9', …, 'w1']`.
  - `hides a copy after 30 days`: remember `a` at `0`; `getDeleted('a', DELETED_TTL_MS - 1)` not null; `getDeleted('a', DELETED_TTL_MS)` null; `listDeleted(DELETED_TTL_MS)` equals `[]`.
  - `drops expired copies on a write`: remember `a` at `0`, then `b` at `DELETED_TTL_MS`; stored `deleted` keys equal `['b']`.
  - `forgets a copy`: remember `a`, `forgetDeleted('a')`, `getDeleted('a', 1)` null.
  - `moves session copies to local storage`: `browser.storage.session.set({ deleted: { a: entry('a', 5), old: entry('old', 0) } })`, local holds `b` at `6`; `migrateSessionDeleted(DELETED_TTL_MS + 1)`; `listDeleted(DELETED_TTL_MS + 1)` ids equal `['b', 'a']`, and `browser.storage.session.get('deleted')` has no `deleted`.
  - `migrates nothing when the session holds no copies`: local holds `a`; migrate; `listDeleted` ids equal `['a']`.

- [ ] **Step 2: Run, expect FAIL**

Run: `npx vitest run tests/store/deleted.test.ts`
Expected: FAIL, cannot resolve `@/lib/store/deleted`.

- [ ] **Step 3: Implement `lib/store/deleted.ts`** and remove the moved code from `session.ts`. Pruning: drop `deletedAt <= now - DELETED_TTL_MS`, sort by `deletedAt` descending, keep `DELETED_KEPT`. `migrateSessionDeleted` reads `storage.getItem('session:deleted')`, merges into the local record (local wins on equal IDs), prunes, writes, then `storage.removeItem('session:deleted')`. Update the `session.ts` header comment so it no longer mentions deleted copies. Update the imports in `lib/actions/window.ts`, and in `restoreWorkspace` call `getDeleted(wsId, now)`.

- [ ] **Step 4: Update `tests/actions/undo.test.ts:65`** to `expect(await getDeleted('w', 3)).toBeNull()` with the new import.

- [ ] **Step 5: Run, expect PASS**

Run: `npm test && npx tsc --noEmit`
Expected: all tests pass, no type errors.

- [ ] **Step 6: Build and commit**

```bash
npm run build
git add lib/store/deleted.ts lib/store/session.ts lib/actions/window.ts tests/store/deleted.test.ts tests/actions/undo.test.ts
git commit -m "feat: keep deleted workspaces in local storage for 30 days"
```

### Task 2: Closed restore and messages

**Files:**
- Modify: `lib/actions/window.ts:196-223` (`restoreWorkspace`)
- Modify: `lib/messages.ts:34` (Message union), `lib/messages.ts:83-84` (handler)
- Test: `tests/actions/undo.test.ts`

**Interfaces:**
- Consumes: `getDeleted(wsId, now)`, `listDeleted(now)`, `DELETED_TTL_MS` from Task 1.
- Produces:
  - `restoreWorkspace(port: BrowserPort, wsId: string, now: number, options?: { open?: boolean }): Promise<string>` — `open` defaults to `true` (today's behaviour).
  - `interface DeletedSummary { wsId: string; name: string; color?: WorkspaceColor; tabCount: number; deletedAt: number }` exported from `lib/messages.ts`.
  - Message `{ type: 'restore-workspace'; wsId: string; open?: boolean }` — `open: false` passes `{ open: false }`.
  - Message `{ type: 'list-deleted' }` — reply value `DeletedSummary[]`, newest first.

- [ ] **Step 1: Write the failing tests** in the `restoreWorkspace` describe of `tests/actions/undo.test.ts`:
  - `restores a workspace closed when asked, with no window`: `windowWith` + `createFromWindow`, delete at 2, `restoreWorkspace(port, wsId, 3, { open: false })`; `windowForWorkspace(id)` is `null`; the window count from `port.getWindows()` equals the count before the restore; `getWorkspace(id)!.tabs.map((t) => t.url)` equals the deleted URLs; `getSkipFallback()` has `id`.
  - `sets the skip flag on a closed restore`: closed workspace with `setSkipFallback('w', false)`, delete, restore with `{ open: false }`; `getSkipFallback()` has the new id.
  - `refuses a copy older than 30 days`: delete at `0`, `restoreWorkspace(port, 'w', DELETED_TTL_MS, { open: false })` rejects with `can no longer be restored`, and `listWorkspaces()` is empty.
  - `lists deleted workspaces for the settings`: put `a` (teal, 2 tabs) and `b` (no colour, 0 tabs); delete `a` at 2, `b` at 3; `handleMessage({ type: 'list-deleted' }, port, () => 4)` equals `{ ok: true, value: [{ wsId: 'b', name: 'b', tabCount: 0, deletedAt: 3 }, { wsId: 'a', name: 'a', color: 'teal', tabCount: 2, deletedAt: 2 }] }` (no `color` key when the workspace has none).
  - `answers a closed restore-workspace message`: delete, then `handleMessage({ type: 'restore-workspace', wsId: 'w', open: false }, port, () => 3)` is ok and `windowForWorkspace(value)` is `null`.

- [ ] **Step 2: Run, expect FAIL**

Run: `npx vitest run tests/actions/undo.test.ts`
Expected: FAIL on the five new tests (unknown message, window opens, wrong skip flag).

- [ ] **Step 3: Implement.** In `restoreWorkspace`, when `options.open === false`: write the restored record, `forgetDeleted`, apply `notOpened` as today, `setSkipFallback(id, true)`, return `id`, and ignore `deleted.windowId`. Update its docblock. Add the two message cases; `list-deleted` maps `listDeleted(now())` to `DeletedSummary`.

- [ ] **Step 4: Run, expect PASS**

Run: `npm test && npx tsc --noEmit`
Expected: all pass, no type errors.

- [ ] **Step 5: Build and commit**

```bash
npm run build
git add lib/actions/window.ts lib/messages.ts tests/actions/undo.test.ts
git commit -m "feat: restore a deleted workspace closed and list deleted copies"
```

### Task 3: Settings section, boot migration and docs

**Files:**
- Create: `lib/ui/RecentlyDeleted.tsx`
- Modify: `lib/ui/Settings.tsx:14-21` (`Section`, `SECTIONS`), `lib/ui/Settings.tsx:~212` (render), the `Settings` docblock (`:33-36`)
- Modify: `entrypoints/background.ts:36-42` (boot)
- Modify: `lib/ui/settings.css` only if the list needs layout that existing classes do not give
- Modify: `README.md` (Use, Settings), `CHANGELOG.md` (new `## [Unreleased]` with `### Added`)

**Interfaces:**
- Consumes: `migrateSessionDeleted(now)` (Task 1); messages `list-deleted` and `restore-workspace` with `open: false`, `DeletedSummary` (Task 2).
- Produces: `RecentlyDeleted({ Heading, headingId }: { Heading: 'h2' | 'h3'; headingId: string })`, the same props as `Connections`.

- [ ] **Step 1: Boot migration.** In the `createBoot` callback, call `await migrateSessionDeleted(Date.now())` first, before `isStartupDone()`.

- [ ] **Step 2: Section component.** `RecentlyDeleted` loads `list-deleted` on mount, through `sendMessage` and `useAction` as `Connections` does. Each row: `WorkspaceDot` (`{ id: row.wsId, color: row.color }`), the name, `"<n> tabs"` (`"1 tab"` for one), the delete date, and a **Restore** button. The accessible name of the button contains the workspace name. After every restore reply, the list loads again. Status copy: `Restored “<name>”.`; on error, the reply error in the alert line. Empty list copy: `No workspace was deleted in the last 30 days.` Intro copy above the list: `Doca keeps deleted workspaces for 30 days. A restored workspace shows in the sidebar, closed.`

- [ ] **Step 3: Wire it into Settings.** Add `'deleted'` to `Section` and `{ id: 'deleted', label: 'Recently deleted', icon: Trash }` after `backup` in `SECTIONS`. Render `<RecentlyDeleted Heading={Heading} headingId={`${minutesId}-deleted`} />`. Add the section to the `Settings` docblock list.

- [ ] **Step 4: Docs.** README **Settings**: a **Recently deleted** bullet after **Backup** (30 days, the 10 newest, restored closed). README **Use**: after the delete bullet, one sentence that a missed **Undo** can still be undone from **Settings → Recently deleted**. Replace "so the delete cannot be undone" in the bullet about deleting the workspace of the current window. CHANGELOG `[Unreleased]` → `### Added`: one full sentence for the section.

- [ ] **Step 5: Verify**

Run: `npm test && npx tsc --noEmit && npm run build`
Expected: all pass; build writes `.output/chrome-mv3`.

- [ ] **Step 6: Manual check in the browser.** Reload Doca on the extensions page. Delete a workspace, let the message expire, open **Settings → Recently deleted**, click **Restore**: the workspace shows closed in the sidebar and the row goes away. Restart the browser with a second deleted workspace: it is still listed. Check the same section on the settings page.

- [ ] **Step 7: Commit**

```bash
git add lib/ui/RecentlyDeleted.tsx lib/ui/Settings.tsx entrypoints/background.ts README.md CHANGELOG.md
git commit -m "feat: restore recently deleted workspaces from Settings"
```
