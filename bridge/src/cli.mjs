#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { sendCommand, toRef } from './client.mjs';

const USAGE = `Usage: doca <command> [options]

Commands:
  list                          List the workspaces.
  get <id|key>                  Show one workspace and its tabs.
  open <id|key>                 Focus the workspace window, or open it in a new window.
  upsert --key <key> --name <name> [--tab <url>]... [--tabs <file|->] [--color <color>] [--mode merge|replace]
                                Make the workspace with this key, or add its missing tabs.

Options:
  --client-id <id>              The client ID that Doca shows (default: doca-cli, or DOCA_CLIENT_ID).
  --client-name <name>          The client name that Doca shows (default: Doca CLI, or DOCA_CLIENT_NAME).
  --socket <path>               Talk to this host socket.

--tabs reads a JSON list of { "url", "title" } from a file, or from stdin with "-".`;

/** Parses the arguments into a command for Doca. Throws with a short message for bad input. */
export function parseCli(argv, env = process.env, readText = (path) => readFileSync(path === '-' ? 0 : path, 'utf8')) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      key: { type: 'string' },
      name: { type: 'string' },
      tab: { type: 'string', multiple: true },
      tabs: { type: 'string' },
      color: { type: 'string' },
      mode: { type: 'string' },
      'client-id': { type: 'string' },
      'client-name': { type: 'string' },
      socket: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [verb, target] = positionals;
  const client = {
    id: values['client-id'] ?? env.DOCA_CLIENT_ID ?? 'doca-cli',
    name: values['client-name'] ?? env.DOCA_CLIENT_NAME ?? 'Doca CLI',
  };
  const options = values.socket ? { socketPath: values.socket } : {};
  if (values.help || verb === undefined) {
    return { help: true };
  }
  switch (verb) {
    case 'list':
      return { client, options, command: { type: 'workspace.list' } };
    case 'get':
    case 'open':
      if (!target) {
        throw new Error(`doca ${verb} needs a workspace ID or key.`);
      }
      return { client, options, command: { type: `workspace.${verb}`, ref: toRef(target) } };
    case 'upsert': {
      if (!values.key || !values.name) {
        throw new Error('doca upsert needs --key and --name.');
      }
      const tabs = (values.tab ?? []).map((url) => ({ url }));
      if (values.tabs) {
        const list = JSON.parse(readText(values.tabs));
        if (!Array.isArray(list)) {
          throw new Error('--tabs must hold a JSON list.');
        }
        tabs.push(...list);
      }
      return {
        client,
        options,
        command: {
          type: 'workspace.upsert',
          key: values.key,
          name: values.name,
          tabs,
          ...(values.color ? { color: values.color } : {}),
          ...(values.mode ? { mode: values.mode } : {}),
        },
      };
    }
    default:
      throw new Error(`Unknown command "${verb}". Run doca --help.`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let parsed;
  try {
    parsed = parseCli(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  }
  if (parsed.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(0);
  }
  try {
    const value = await sendCommand(parsed.client, parsed.command, parsed.options);
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${error.code ? `${error.code}: ` : ''}${error.message}\n`);
    process.exit(1);
  }
}
