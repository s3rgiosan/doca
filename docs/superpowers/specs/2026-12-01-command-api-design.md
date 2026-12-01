# Command API for other apps and agents

## Intent

Other apps and agents can ask Doca to make or update a workspace, for example "a workspace for this project's sprint with these 20 tabs". Doca stays independent: it knows no caller by name in its code. Every caller is a client that the user allows in Settings, and every change shows in an activity log with Undo.

## Goals

- One versioned command API with the same validation and consent for every caller.
- Commands:
  - `workspace.list`: the live workspaces, with no tabs.
  - `workspace.get`: one workspace with its tabs.
  - `workspace.upsert`: make or update the workspace with a caller key. `merge` adds missing tabs and keeps the others. `replace` sets the tab list.
  - `workspace.open`: focus the workspace window, or open the workspace in a new window. A client never switches a window that the user works in. With Keep pinned tabs on, the new window gets a pinned copy of each pinned tab of the last focused window.
- A workspace that a client made carries `externalKey` (the caller's key) and `source` (the client ID). A second upsert with the same key updates that workspace.
- Consent:
  - The API is off by default.
  - A client that is not known is saved as pending, with no scopes. Nothing runs until the user allows it.
  - Three scopes per client: `read` (tab URLs and titles), `write` (make and change workspaces), `open` (open and focus windows). The user grants each one.
- An activity log of the last 200 changes. Undo removes a workspace that a client made, or the tabs that a merge added.
- A rate limit per client.
- Transport comes later and stays outside the core. Step 2 adds native messaging, so that a local bridge (MCP server, CLI) can reach Doca. The core does not depend on it.

## Non-goals

- No caller-specific code (no dashboard, no Teamwork, no Relay).
- No delete command. A client cannot delete a workspace. The user deletes it in Doca.
- No access to page content. Doca still reads only tab URLs and titles.

## Anti-goals

- A web page that can drive Doca without the user's consent.
- A second copy of a tab that is pinned in the window, when Keep pinned tabs is on.
- A `replace` that closes tabs in an open window. `replace` on a workspace with an open window is refused; the caller uses `merge` or the user closes the window first.

## Approaches

- **A. Core API plus native messaging bridge (picked).** One consent model, and no open network port. Agents reach Doca through a small local process.
- **B. `externally_connectable` for web pages.** The match patterns are fixed in the manifest, so a generic Doca would have to open its API to broad patterns and filter origins later. Agents that are not web pages cannot use it.
- **C. WebSocket from Doca to a local server.** One process, but the localhost port is open to any page and the worker needs a keepalive.

## Validation

- `key`: 1 to 200 characters from `A-Z a-z 0-9 . _ : / -`.
- `name`: 1 to 200 characters after trimming, like an imported name.
- `tabs`: at most 200 per command. Each URL is `http` or `https` and at most 2048 characters. A title is at most 200 characters. Repeated URLs are dropped.
- A merge never makes a workspace with more than 1000 tabs, the import limit.

## Changes to existing code

- `Workspace` gets optional `externalKey` and `source`.
- Export keeps both fields. Import keeps `externalKey` only when no stored workspace and no earlier workspace in the file has it.
