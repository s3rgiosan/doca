<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/doca-dark.png">
    <img src="assets/doca.png" alt="Doca icon" width="128" height="128">
  </picture>
</p>

# Doca

Workspaces that dock in their own window.

Doca is a browser extension. It is built for Chromium-based browsers such as Chrome and Brave, from Chrome 111. Each workspace owns one browser window. A pinned Doca tab at the first position of that window lists your workspaces and the tabs of the window.

Doca works offline and needs no account. It stores your workspaces only in this browser.

## Install

1. Download `doca-<version>-chrome.zip` from the [latest release](https://github.com/s3rgiosan/Doca/releases/latest).
2. Unzip it to a folder that you keep. The browser loads Doca from that folder.
3. Open the extensions page of your browser, for example `chrome://extensions` in Chrome or `brave://extensions` in Brave.
4. Turn on Developer mode.
5. Click **Load unpacked** and select the unzipped folder.

To update, unzip the new release into the same folder and click the reload button of Doca on the extensions page.

## Use

- Click the Doca toolbar button, or press `Alt+Shift+W`, to move the current tab to another workspace. Type to find the workspace, or type a new name to make one.
- In a window with no workspace, the same popup saves all the tabs of the window to a new or an existing workspace.
- On the Doca tab, the toolbar popup lists the tabs of the workspace. Click a tab to go to it.
- In the Doca tab, click **New workspace** to make a workspace. Pick a name and one of 8 colours. A workspace shows its colour as a dot in the sidebar, in the page heading and in the workspace lists. Use **Rename** in the ⋯ menu to change the name and the colour.
- Click a workspace to switch to it in the same window. Doca saves the current workspace and closes its tabs first. The first saved tab of the new workspace loads and becomes active at once. The other tabs load when you click them.
- To open a workspace in a second window, use **Open in new window** in its ⋯ menu. You can also hold Ctrl (Windows and Linux) or Cmd (macOS) and click the workspace.
- In the Doca tab, rest the pointer on a workspace in the sidebar, or move the keyboard focus to it, to see its saved tabs. The card lists the first 10 tabs. Press `Escape` to close it.
- Use the search box in the Doca tab to find tabs. Click the clear button, or press `Escape`, to clear the search.
- To move tabs, select them and use **Move to…**, or drag one tab onto a workspace in the sidebar. Once a tab is selected, **Select all** selects every tab that the search shows. **Move to…** can also make a new workspace for the tabs. A message shows after the move, with an **Undo** button.
- To delete a workspace, use **Delete** in its ⋯ menu. A message shows after the delete, with an **Undo** button. After the message goes away, restore the workspace from **Settings → Recently deleted**.
- When the workspace is open in a window, the delete closes its tabs, and the window closes with them. With **Keep pinned tabs** on, the pinned tabs stay, because they belong to the window. **Undo** opens the workspace again in a new window.
- If you delete the workspace of the window you are in, that window closes. Doca shows no message. Restore the workspace from **Settings → Recently deleted**.
- Type `doca`, a space and a workspace name in the address bar to go to that workspace. Doca suggests matching workspaces as you type.
- Apps and agents on this computer, such as Claude Code, can make, fill and open workspaces once you turn on **Connections** in Settings and allow them. See [Command API](#command-api).
- With no workspace, the Doca tab shows **New workspace**. Until Doca loads, it shows a loading message.
- The theme follows the light or dark setting of your system.

## Settings

Open **Settings** at the bottom of the sidebar. You can also open the settings page of the extension from the browser extensions page.

- **Tab suspender.** Set the minutes after which an idle tab is suspended. The default is 20. `0` means never. The setting is the same for all workspaces. Doca does not suspend the active tab, pinned tabs, tabs that play sound, and the Doca tab.
- **Allowlist.** List the hosts whose tabs Doca never suspends, one per line. A host also covers its subdomains.
- **Pinned tabs.** Turn on **Keep pinned tabs** to keep pinned tabs open when the window switches to another workspace. Pinned tabs then belong to the window. Doca does not save them in a workspace. The setting is off by default.
- **Connections.** Turn on **Let apps and agents use Doca** to let apps and agents on this computer make, fill and open workspaces through the Doca bridge. Doca then asks for the permission to talk to the bridge. A new app or agent shows here as waiting, and it can do nothing until you click **Allow**. For each allowed one, choose what it may do: make and change workspaces, open workspaces in windows, and read workspace tabs (off by default). **Block** stops it, and **Remove** forgets it. **Activity** lists the last changes that apps and agents made, with **Undo**. The setting is off by default.
- **Backup.** **Export** downloads your workspaces as a JSON file. **Import** reads such a file and adds its workspaces. Import never replaces a workspace. A workspace that already exists is added again with "(imported)" after its name. Export your workspaces from time to time. The export file is your only backup.
- **Recently deleted.** Lists the workspaces that you deleted in the last 30 days, at most the 10 newest. **Restore** brings a workspace back with its name, colour and tabs. It shows in the sidebar, closed. The list stays after the browser restarts.

When you close the settings in the Doca tab with edits that are not saved, Doca asks **Save changes?**. The settings page asks the browser to confirm before you leave it with edits that are not saved.

## Permissions

Doca asks for these permissions:

- `tabs`: to read, open, move, close and suspend tabs.
- `storage`: to save your workspaces and settings in this browser.
- `alarms`: to save changes on a timer and to suspend idle tabs.

Doca asks for one more permission only when you turn on **Connections**:

- `nativeMessaging`: to talk to the Doca bridge, a program on this computer that passes requests from apps and agents to Doca. While the link to the bridge is open, the background service of Doca keeps running.

Doca declares no host permissions and has no content scripts. It does not read the content of pages.

## Command API

Apps and agents talk to Doca through the Doca bridge in the `bridge` folder, which registers the native messaging host `io.github.s3rgiosan.doca`. It includes an MCP server for agents and a command-line client. See [bridge/README.md](bridge/README.md) to set it up. The bridge sends `{ id, request }` and gets `{ id, reply }` back. A request is:

```json
{
  "version": 1,
  "client": { "id": "my-agent", "name": "My agent" },
  "command": { "type": "workspace.upsert", "key": "project:sprint-5", "name": "Project · Sprint 5", "tabs": [{ "url": "https://example.com/task/1", "title": "Task 1" }] }
}
```

| Command | Needs | Does |
|---|---|---|
| `workspace.list` | read | Lists the workspaces, with no tabs. |
| `workspace.get` | read | Returns one workspace and its tabs. `ref` is `{ "id": … }` or `{ "key": … }`. |
| `workspace.upsert` | write | Makes the workspace with the client's `key`, closed, or updates it. `mode` is `merge` (default: adds missing tabs, keeps the others) or `replace` (sets the tab list; in an open window it also closes the tabs that are not on the list, except the Doca tab and, with **Keep pinned tabs** on, the pinned tabs). An update keeps the name and the colour. |
| `workspace.open` | open | Focuses the window of the workspace, or opens it in a new window, like **Open in new window**. It never switches a window you work in. |

Rules:

- With **Keep pinned tabs** on, a merge into an open workspace skips an address that is already pinned in its window.
- A key names a workspace only for the client that gave it. A client cannot change a workspace that you or another client made.
- Tab addresses must be `http` or `https`. A command carries at most 200 tabs, and a workspace has at most 1000.
- A client can send 60 commands a minute.
- A reply is `{ "ok": true, "value": … }` or `{ "ok": false, "error": { "code", "message" } }`. The codes are `disabled`, `pending`, `blocked`, `forbidden`, `invalid`, `not_found`, `conflict`, `rate_limited` and `failed`.

## Development

### Requirements

- Node 22.12 or later
- A Chromium-based browser

### Build

1. Install the packages:

   ```bash
   npm install
   ```

2. Build the extension:

   ```bash
   npm run build
   ```

3. Open the extensions page of your browser, for example `chrome://extensions` in Chrome or `brave://extensions` in Brave.
4. Turn on Developer mode.
5. Click **Load unpacked** and select `.output/chrome-mv3`.
6. Click the Doca toolbar button. The popup opens.

### Test

Run the unit tests with `npm test`. Record the manual checks in `docs/local-release-checks.md`.

To make a zip file for the browser store, run `npx wxt zip`.

### Release

1. Update the version in `package.json` and add its section to `CHANGELOG.md`.
2. Commit, then push a tag with the version, for example `1.0.2`.

The release workflow runs the type check and the tests, builds the zip and publishes a GitHub release with the zip and the changelog section.

## License

Doca is released under the [MIT License](LICENSE).
