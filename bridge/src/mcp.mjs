#!/usr/bin/env node
/**
 * An MCP server over stdio that gives agents Doca's commands as tools. Doca sees each MCP client
 * (for example Claude Code) as its own client, so the user allows each agent on its own.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { sendCommand } from './client.mjs';
import { BRIDGE_VERSION } from './host.mjs';

const COLORS = ['red', 'orange', 'amber', 'green', 'teal', 'blue', 'purple', 'pink'];

const slug = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);

/**
 * The client that Doca shows. `DOCA_CLIENT_ID` and `DOCA_CLIENT_NAME` win. Otherwise the MCP client's
 * own name gives `mcp-<name>`, so Claude Code and another agent get separate permissions.
 */
export function clientFor(mcpClientName, env = process.env) {
  const base = slug(mcpClientName || '') || 'agent';
  return {
    id: env.DOCA_CLIENT_ID || `mcp-${base}`,
    name: env.DOCA_CLIENT_NAME || `${mcpClientName || 'MCP agent'} (MCP)`,
  };
}

const refShape = {
  id: z.string().optional().describe('The Doca workspace ID. Names any workspace.'),
  key: z.string().optional().describe('The key this agent gave the workspace in workspace upsert.'),
};

const toRef = ({ id, key }) => {
  if (id) {
    return { id };
  }
  if (key) {
    return { key };
  }
  throw new Error('Give id or key.');
};

/** Builds the server. `send` sends one command to Doca for the given client; tests replace it. */
export function createDocaMcpServer(send = sendCommand) {
  const server = new McpServer({ name: 'doca', version: BRIDGE_VERSION });
  const client = () => clientFor(server.server.getClientVersion()?.name);

  const run = async (command) => {
    try {
      const value = await send(client(), command);
      return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
    } catch (error) {
      const hint = error.code === 'pending' || error.code === 'forbidden' ? ' Ask the user to allow this agent in Doca Settings > Connections.' : '';
      return { isError: true, content: [{ type: 'text', text: `${error.code ? `${error.code}: ` : ''}${error.message}${hint}` }] };
    }
  };

  server.registerTool(
    'list_workspaces',
    {
      title: 'List Doca workspaces',
      description: 'Lists the Doca browser workspaces: ID, name, colour, tab count, whether a window shows it, and the key when this agent made it.',
      annotations: { readOnlyHint: true },
    },
    () => run({ type: 'workspace.list' }),
  );

  server.registerTool(
    'get_workspace',
    {
      title: 'Get a Doca workspace',
      description: 'Returns one Doca workspace with the address, title and pinned state of each saved tab. Give id or key.',
      inputSchema: refShape,
      annotations: { readOnlyHint: true },
    },
    (args) => run({ type: 'workspace.get', ref: toRef(args) }),
  );

  server.registerTool(
    'upsert_workspace',
    {
      title: 'Make or fill a Doca workspace',
      description:
        'Makes a Doca workspace with this key, or adds its missing tabs. A new workspace is saved closed; use open_workspace to show it. ' +
        'mode "merge" (default) keeps the tabs that are there; "replace" sets the tab list and fails while the workspace is open in a window. ' +
        'Tabs must be http or https, at most 200 per call.',
      inputSchema: {
        key: z.string().describe('A stable key for this workspace, for example "project:sprint-5". Letters, digits, ".", "_", ":", "/" or "-".'),
        name: z.string().describe('The workspace name, used when Doca makes the workspace.'),
        tabs: z.array(z.object({ url: z.string(), title: z.string().optional() })).describe('The tabs, in order.'),
        color: z.enum(COLORS).optional().describe('The colour, used when Doca makes the workspace.'),
        mode: z.enum(['merge', 'replace']).optional(),
      },
    },
    (args) => run({ type: 'workspace.upsert', ...args }),
  );

  server.registerTool(
    'open_workspace',
    {
      title: 'Open a Doca workspace',
      description:
        'Focuses the window of the Doca workspace, or opens the workspace in a new window. It never switches the window the user works in. ' +
        "When the user keeps pinned tabs, the new window gets a pinned copy of the pinned tabs of the user's last window. Give id or key.",
      inputSchema: refShape,
    },
    (args) => run({ type: 'workspace.open', ref: toRef(args) }),
  );

  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await createDocaMcpServer().connect(new StdioServerTransport());
}
