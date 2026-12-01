# Doca bridge

The Doca bridge lets apps and agents on this computer use Doca's command API. It has three parts:

- `doca-host`: the native messaging host. The browser starts it when Doca connects and stops it when Doca disconnects. It listens on a Unix socket in `~/.doca/run/` that only your user can open.
- `doca-mcp`: an MCP server over stdio, for agents such as Claude Code.
- `doca`: a command-line client, for scripts.

The bridge runs on macOS and Linux. It needs Node.js 22.12 or later and Doca 1.3.0 or later.

## Set up

1. Install the packages:

   ```bash
   cd bridge
   npm install
   ```

2. Register the host with your browser. The default is Chrome. Use `--browser brave`, `--browser chromium` or `--browser all` for others:

   ```bash
   node src/install.mjs install
   ```

   This writes `~/.doca/bin/doca-host`, a launcher with the absolute path of the Node.js that ran the installer, and the host manifest `io.github.s3rgiosan.doca.json` in the browser's `NativeMessagingHosts` folder. The manifest allows only Doca (`chrome-extension://amgfiklccheliknilepbhfihobjniiim/`). If you move the `bridge` folder or change your Node.js, run `install` again.

3. In Doca, open **Settings**, then **Connections**, and turn on **Let apps and agents use Doca**. Accept the browser prompt. The section shows **Connected to the Doca bridge**. If it says the bridge is not reachable, restart the browser.

4. The first command from a new app or agent shows it in **Connections** as waiting. Click **Allow**, then pick what it may do.

`node src/install.mjs status` shows which browsers have the host. `node src/install.mjs uninstall` removes it.

The Brave folders follow the pattern of the other Chromium browsers. The Chrome and Chromium folders come from the Chrome documentation.

## Use from Claude Code

```bash
claude mcp add doca -- node /absolute/path/to/Doca/bridge/src/mcp.mjs
```

The server offers four tools: `list_workspaces`, `get_workspace`, `upsert_workspace` and `open_workspace`. Doca sees each MCP client as its own client, with the ID `mcp-<client name>` (for example `mcp-claude-code`), so you allow each agent on its own. Set `DOCA_CLIENT_ID` and `DOCA_CLIENT_NAME` to choose the ID and the name.

## Use from scripts

```bash
node src/cli.mjs list
node src/cli.mjs upsert --key project:sprint-5 --name "Project · Sprint 5" --tab https://example.com/a --tab https://example.com/b
node src/cli.mjs open project:sprint-5
```

`open` focuses the workspace window, or opens the workspace in a new window. It never switches the window you work in. With Doca's **Keep pinned tabs** on, the new window gets a pinned copy of the pinned tabs of your last window.

`--tabs file.json` (or `--tabs -` for stdin) reads a JSON list of `{ "url", "title" }`. The client is `doca-cli` unless you pass `--client-id` and `--client-name`, or set `DOCA_CLIENT_ID` and `DOCA_CLIENT_NAME`. Each client ID needs its own approval in Doca.

Your own program can talk to the socket directly: connect to the newest `~/.doca/run/host-*.sock`, write one line `{"id": 1, "request": { "version": 1, "client": {…}, "command": {…} }}`, and read one line `{"id": 1, "reply": …}`. The commands and replies are in Doca's README, under "Command API".

## How it fits together

```
agent or script ──(MCP stdio or CLI)──> Unix socket ──> doca-host ──(native messaging)──> Doca
```

Each browser starts its own host, with its own socket. A client uses the newest socket that answers. The host writes its log to stderr. It writes only messages to stdout, because the browser reads stdout as the message stream.
