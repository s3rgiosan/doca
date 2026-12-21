# Restore recently deleted workspaces

## Intent

A deleted workspace can come back only through the **Undo** button of the message that shows after the delete, for 10 seconds. When the user misses it, the workspace is lost, even though Doca still holds a full copy in session storage. Session storage clears when the browser quits or Doca reloads or updates, so the copy goes away exactly when the user needs it most. With this change, Settings lists the recently deleted workspaces, and each one has a **Restore** button that works after a restart too.

## Goals

- The copies of deleted workspaces live in local storage, so they survive a browser restart and a reload or update of Doca.
- Doca keeps a copy for 30 days, and at most the 10 newest copies.
- A new Settings section, **Recently deleted**, after **Backup**. It lists each copy with its colour dot, name, tab count and delete date, newest first, with a **Restore** button.
- **Restore** from the list brings the workspace back closed. It shows in the sidebar, and the user opens it as any other workspace.
- With no copies, the section says that no workspace was deleted in the last 30 days.

## Non-goals

- No change to the **Undo** message. It restores as today and opens the window again when the workspace was open.
- No **Delete forever** or **Empty** button. Copies expire on their own.
- No change to Export and Import. Deleted workspaces stay out of the export file.
- No restore through the Command API.

## Anti-goals

- A copy that is restored twice, or a restore that pairs with the tombstone of the old ID.
- A window that opens on its own from a list restore.
- Copies that stay on disk past 30 days.

## Approaches

- **A. Copies in local storage, list in the Doca tab sidebar.** One click from the workspaces, but one more entry in the sidebar.
- **B. Copies in local storage, list in Settings (picked).** Same storage change as A. The list sits with Backup, away from the sidebar.
- **C. Keep the tabs on the tombstone and clear the deleted flag to restore.** Dropped: the tombstone is empty on purpose, so sync can delete the workspace on other devices, and a restore takes a new ID so no merge pairs it with the tombstone.

The user picked B.

## Design

- `lib/store/session.ts`: the `deleted` item moves to `local:deleted` (likely into a new `lib/store/deleted.ts`, since it is no longer session data). `rememberDeleted`, `getDeleted` and `forgetDeleted` keep their signatures. A new `listDeleted(now)` returns the copies newest first.
- Pruning: each read hides and each write drops copies older than 30 days (`DELETED_TTL_MS`), and each write keeps the 10 newest (`DELETED_KEPT`, as today). Each worker start removes expired copies from storage.
- No migration: Chrome clears session storage when the extension reloads or updates, so copies kept by an earlier version are gone before new code runs. At boot, `pruneDeleted` removes expired copies from `local:deleted`.
- An undo of **Move to…** that removes the empty workspace it made keeps no copy (`deleteWorkspace` with `remember: false`).
- `restoreWorkspace` gets an option to restore closed. **Undo** keeps today's behaviour. The list restore uses the closed path: no `openWorkspace`, and the skip flag of the startup overlap fallback set to `true`, as `onWindowRemoved` sets it for a workspace whose window closed, so a window with some of the same URLs at a later startup does not take the workspace over. The recorded `windowId` is ignored on that path, since it can point to a window of an earlier browser session.
- Messages: `list-deleted` returns `{ wsId, name, color, tabCount, deletedAt }[]`. `restore-workspace` gets an optional `open: false`. The Settings section reads and restores through these messages, so the settings page and the Doca tab both work.
- Settings: a new `deleted` entry in `SECTIONS` after `backup`, with the Trash icon. The section reloads its list after a restore and shows the result in the status line ("Restored “Name”."). An error shows in the alert line.
- README: a line in **Settings** for **Recently deleted**, and a line in **Use** next to the delete text.
- Tests: storage pruning by age and count, the boot pruning, a closed restore that opens no window, a second restore of the same copy that fails, and the Settings section list and restore.

## Left to the builder

- The exact date format in the list.
- Whether `list-deleted` and the closed restore share one handler with the Undo path.
