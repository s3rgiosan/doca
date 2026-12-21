# Local release: manual checks

Do these checks in Chrome and in Brave. Load the build from `.output/chrome-mv3` as described in `README.md`. Write "pass" or "fail" in each browser column, and add notes for each failure.

| # | Check | Chrome | Brave | Notes |
|---|---|---|---|---|
| 1 | Workspaces survive a browser restart with no Google or GitHub account. | | | |
| 2 | A restored workspace with 30 tabs opens with all tabs but one discarded (check `chrome://discards`). | | | |
| 3 | Every bound window gets its binding back after a browser restart. | | | |
| 4 | Switching focuses the right window, including a minimized window. | | | |
| 5 | After a workspace's window closes and the browser restarts, a window with some of the same URLs does not bind to that workspace. | | | |
| 6 | **Move to…** an open workspace moves the tabs into its window. **Move to…** a closed workspace adds the tabs to it and closes them here. Dragging a tab onto a workspace in the sidebar moves it. With **Keep pinned tabs** on, pinned tabs show no checkbox and cannot be dragged. | | | |
| 7 | Memory of the Doca tab with 10 windows open (Task Manager). | | | |
| 8 | Memory drops on 30 idle tabs after the timeout. Active, pinned and audible tabs, the Doca tab and allowlisted hosts are not discarded. | | | |
| 9 | An export from one browser imports into the other with the same workspaces and tabs. | | | |
| 10 | The `Alt+Shift+W` shortcut opens the popup, and the popup moves the current tab. The `doca` address bar keyword switches workspaces. | | | |
| 11 | Switching workspace in the Doca tab keeps one window. The old workspace's tabs, including a tab opened just before the switch, are all there when you switch back. | | | |
| 12 | **New workspace** and **Rename** set a name and one of 8 colours. The dot shows in the sidebar, the page heading and the pickers. | | | |
| 13 | After a delete or a move, **Undo** brings back the workspace or the tabs. Deleting a workspace that is open in another window closes that window, and **Undo** opens it again in a new window with the same tabs. With **Keep pinned tabs** on, the pinned tabs of that window stay open. Deleting the workspace of the current window closes that window with no **Undo** message. | | | |
| 14 | Settings with unsaved edits ask **Save changes?** in the Doca tab. The settings page asks before it closes. | | | |
| 15 | Resting the pointer on a sidebar workspace, other than the current one, shows a card with its saved tabs. The card stays open while the pointer moves onto it, and `Escape`, a click or a scroll closes it. Keyboard focus on the workspace opens it too. | | | |
| 16 | With **Keep pinned tabs** on, switching workspace keeps the pinned tabs open and opens no second copy of them. With the setting off, pinned tabs close and come back with their workspace. | | | |
| 17 | **Connections** is off by default, and Doca asks for no extra permission at install. Turning it on shows the browser prompt for the native messaging permission; declining keeps it off. With no bridge installed, the section says the bridge is not reachable and names the host `io.github.s3rgiosan.doca`. | | | |
| 18 | With the bridge installed (`node bridge/src/install.mjs install`), a new client shows as waiting and its commands fail with `pending`. After **Allow**, `workspace.upsert` makes a closed workspace, `workspace.open` opens it, and a second upsert adds the new tabs to the open window, discarded. **Undo** in **Activity** removes the added tabs, then the workspace. | | | |
| 19 | With **Keep pinned tabs** on and a pinned tab in the window of an open workspace, a merge with the address of that pinned tab adds no second copy. `workspace.open` on a closed workspace opens a new window with no pinned tabs, and the current window keeps its workspace and tabs. | | | |
| 20 | With the workspace of a client open in a window, a `workspace.upsert` with `mode` `replace` keeps the listed tabs, opens the missing ones, closes the others (also a tab you opened yourself), and puts the tabs in the order of the list. **Undo** in **Activity** brings back the tabs in that window. | | | |
| 21 | After the **Undo** message is gone, **Settings → Recently deleted** lists the deleted workspace with its colour, tab count and date. **Restore** brings it back closed in the sidebar, with its tabs. The list is still there after a browser restart and after a reload of Doca. | | | |
