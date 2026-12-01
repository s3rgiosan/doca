import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { parseCli } from '../src/cli.mjs';
import { BridgeError, sendCommand, toRef } from '../src/client.mjs';
import { createFrameReader, encodeFrame, MAX_TO_BROWSER } from '../src/frames.mjs';
import { runHost } from '../src/host.mjs';
import { browserDirs, hostManifest, install, launcherScript, stableNodePath, uninstall } from '../src/install.mjs';
import { clientFor, createDocaMcpServer } from '../src/mcp.mjs';
import { DOCA_EXTENSION_ID, HOST_NAME, listSockets, runDir } from '../src/paths.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const client = { id: 'test', name: 'Test' };

describe('frames', () => {
  it('reads frames split across chunks and joined in one chunk', () => {
    const seen = [];
    const read = createFrameReader((m) => seen.push(m), (e) => seen.push(e.message));
    const both = Buffer.concat([encodeFrame({ a: 1 }), encodeFrame({ b: 'é' })]);
    read(both.subarray(0, 3));
    read(both.subarray(3, 12));
    read(both.subarray(12));
    expect(seen).toEqual([{ a: 1 }, { b: 'é' }]);
  });

  it('refuses a message too large for the browser, and stops on a broken frame', () => {
    expect(() => encodeFrame({ x: 'a'.repeat(MAX_TO_BROWSER) })).toThrow('at most');
    const seen = [];
    const read = createFrameReader((m) => seen.push(m), (e) => seen.push(e.message));
    const bad = Buffer.from('xxxx{nope}');
    bad.writeUInt32LE(6, 0);
    read(bad);
    read(encodeFrame({ after: true }));
    expect(seen).toEqual(['A frame is not valid JSON.']);
  });
});

describe('the Doca IDs in the bridge match the extension', () => {
  it('computes the extension ID from the manifest key', () => {
    const key = readFileSync(join(repo, 'wxt.config.ts'), 'utf8').match(/key: '([^']+)'/)[1];
    const hex = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
    const id = [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
    expect(DOCA_EXTENSION_ID).toBe(id);
  });

  it('uses the host name that Doca connects to', () => {
    const source = readFileSync(join(repo, 'lib', 'api', 'native.ts'), 'utf8');
    expect(source).toContain(`NATIVE_HOST = '${HOST_NAME}'`);
  });
});

describe('host and client', () => {
  let home;
  let input;
  let output;
  let stop;
  let socketPath;
  const fromHost = [];

  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), 'doca-'));
    process.env.DOCA_HOME = home;
    input = new PassThrough();
    output = new PassThrough();
    fromHost.length = 0;
    output.on('data', createFrameReader((m) => fromHost.push(m), () => undefined));
    socketPath = join(runDir(), 'host-1.sock');
    stop = await runHost({ input, output, socketPath });
  });

  afterEach(() => {
    stop?.();
    delete process.env.DOCA_HOME;
    rmSync(home, { recursive: true, force: true });
  });

  const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
  /** Plays Doca: answers the next request frame with `reply`. */
  const answerNext = async (reply) => {
    for (let i = 0; i < 50 && !fromHost.some((m) => m.request); i += 1) {
      await tick();
    }
    const frame = fromHost.find((m) => m.request);
    fromHost.splice(fromHost.indexOf(frame), 1);
    input.write(encodeFrame({ id: frame.id, reply }));
    return frame;
  };

  it('answers the hello and keeps the socket for this user only', async () => {
    input.write(encodeFrame({ type: 'hello', apiVersion: 1 }));
    await tick();
    expect(fromHost[0]).toMatchObject({ type: 'hello', bridge: 'doca-bridge' });
    expect(statSync(socketPath).mode & 0o777).toBe(0o600);
    expect(statSync(runDir()).mode & 0o777).toBe(0o700);
  });

  it('passes a command to Doca and the reply back', async () => {
    const pending = sendCommand(client, { type: 'workspace.list' });
    const frame = await answerNext({ ok: true, value: [{ id: 'w' }] });
    expect(frame.request).toEqual({ version: 1, client, command: { type: 'workspace.list' } });
    await expect(pending).resolves.toEqual([{ id: 'w' }]);
  });

  it('turns a refusal from Doca into an error with its code', async () => {
    const pending = sendCommand(client, { type: 'workspace.list' });
    await answerNext({ ok: false, error: { code: 'pending', message: 'Allow it in Doca.' } });
    await expect(pending).rejects.toMatchObject({ code: 'pending', message: 'Allow it in Doca.' });
  });

  it('tells waiting clients when Doca disconnects, and removes its socket', async () => {
    const pending = sendCommand(client, { type: 'workspace.list' });
    for (let i = 0; i < 50 && !fromHost.some((m) => m.request); i += 1) {
      await tick();
    }
    input.end();
    await expect(pending).rejects.toThrow('Doca closed the connection.');
    expect(existsSync(socketPath)).toBe(false);
  });

  it('removes a socket left by a host that stopped, and the client skips it', async () => {
    const stale = join(runDir(), 'host-2.sock');
    const server = createServer();
    await new Promise((resolve) => server.listen(stale, resolve));
    await new Promise((resolve) => server.close(resolve));
    writeFileSync(stale, '');
    expect(listSockets()).toContain(stale);
    const pending = sendCommand(client, { type: 'workspace.list' });
    await answerNext({ ok: true, value: 'ok' });
    await expect(pending).resolves.toBe('ok');
  });
});

describe('client without a host', () => {
  it('says how to start the bridge', async () => {
    const home = mkdtempSync(join(tmpdir(), 'doca-'));
    process.env.DOCA_HOME = home;
    try {
      await expect(sendCommand(client, { type: 'workspace.list' })).rejects.toMatchObject({ code: 'not_running' });
    } finally {
      delete process.env.DOCA_HOME;
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('tells a workspace ID from a key', () => {
    expect(toRef('00000000-0000-4000-8000-000000000001')).toEqual({ id: '00000000-0000-4000-8000-000000000001' });
    expect(toRef('proj:s5')).toEqual({ key: 'proj:s5' });
  });
});

describe('installer', () => {
  it('writes a launcher with this Node.js and a manifest that only Doca can use', () => {
    const home = mkdtempSync(join(tmpdir(), 'doca-'));
    process.env.DOCA_HOME = join(home, '.doca');
    try {
      const written = install({ browsers: ['chrome', 'brave'], nodePath: '/opt/node it/bin/node', os: 'darwin', home });
      const [launcher, chromeFile] = written;
      expect(readFileSync(launcher, 'utf8')).toBe(launcherScript('/opt/node it/bin/node', join(repo, 'bridge', 'src', 'host.mjs')));
      expect(readFileSync(launcher, 'utf8')).toContain(`exec '/opt/node it/bin/node'`);
      expect(statSync(launcher).mode & 0o777).toBe(0o700);
      expect(chromeFile).toBe(join(browserDirs('darwin', home).chrome, `${HOST_NAME}.json`));
      expect(JSON.parse(readFileSync(chromeFile, 'utf8'))).toEqual(hostManifest(launcher));
      expect(hostManifest(launcher).allowed_origins).toEqual([`chrome-extension://${DOCA_EXTENSION_ID}/`]);
      expect(uninstall({ browsers: ['chrome', 'brave', 'chromium'], os: 'darwin', home })).toHaveLength(2);
    } finally {
      delete process.env.DOCA_HOME;
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('uses the Homebrew link instead of a versioned Node.js folder', () => {
    const exists = (path) => path === '/opt/homebrew/bin/node' || path === '/opt/homebrew/opt/node@22/bin/node';
    expect(stableNodePath('/opt/homebrew/Cellar/node/26.13.1_4/bin/node', exists)).toBe('/opt/homebrew/bin/node');
    expect(stableNodePath('/opt/homebrew/Cellar/node@22/22.20.0/bin/node', exists)).toBe('/opt/homebrew/opt/node@22/bin/node');
    expect(stableNodePath('/opt/homebrew/Cellar/node/26.13.1_4/bin/node', () => false)).toBe('/opt/homebrew/Cellar/node/26.13.1_4/bin/node');
    expect(stableNodePath('/Users/me/.nvm/versions/node/v22.12.0/bin/node', exists)).toBe('/Users/me/.nvm/versions/node/v22.12.0/bin/node');
  });

  it('refuses Windows and an unknown browser', () => {
    expect(() => browserDirs('win32', '/h')).toThrow('macOS and Linux');
    const home = mkdtempSync(join(tmpdir(), 'doca-'));
    process.env.DOCA_HOME = join(home, '.doca');
    try {
      expect(() => install({ browsers: ['firefox'], os: 'linux', home })).toThrow('Unknown browser');
    } finally {
      delete process.env.DOCA_HOME;
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('CLI', () => {
  it('builds commands', () => {
    expect(parseCli(['list'], {})).toMatchObject({ client: { id: 'doca-cli', name: 'Doca CLI' }, command: { type: 'workspace.list' } });
    expect(parseCli(['open', 'proj:s5'], { DOCA_CLIENT_ID: 'x' })).toMatchObject({ client: { id: 'x' }, command: { type: 'workspace.open', ref: { key: 'proj:s5' } } });
    const upsert = parseCli(['upsert', '--key', 'k', '--name', 'N', '--tab', 'https://a.test/', '--tabs', 'f.json', '--mode', 'replace'], {}, () => '[{"url":"https://b.test/","title":"B"}]');
    expect(upsert.command).toEqual({ type: 'workspace.upsert', key: 'k', name: 'N', tabs: [{ url: 'https://a.test/' }, { url: 'https://b.test/', title: 'B' }], mode: 'replace' });
    expect(() => parseCli(['upsert', '--key', 'k'], {})).toThrow('--key and --name');
    expect(() => parseCli(['delete'], {})).toThrow('Unknown command');
    expect(parseCli([], {})).toEqual({ help: true });
  });
});

describe('MCP server', () => {
  it('names the client after the MCP client, and passes tool calls to Doca', async () => {
    expect(clientFor('Claude Code', {})).toEqual({ id: 'mcp-claude-code', name: 'Claude Code (MCP)' });
    expect(clientFor(undefined, { DOCA_CLIENT_ID: 'mine' }).id).toBe('mine');

    const calls = [];
    const server = createDocaMcpServer(async (from, command) => {
      calls.push({ from, command });
      if (command.type === 'workspace.open') {
        throw new BridgeError('pending', 'Not allowed yet.');
      }
      return { id: 'w1', created: true, added: 1 };
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const mcp = new Client({ name: 'Test Agent', version: '1.0.0' });
    await mcp.connect(clientSide);

    const tools = (await mcp.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(['get_workspace', 'list_workspaces', 'open_workspace', 'upsert_workspace']);

    const made = await mcp.callTool({ name: 'upsert_workspace', arguments: { key: 'k', name: 'N', tabs: [{ url: 'https://a.test/' }] } });
    expect(JSON.parse(made.content[0].text)).toEqual({ id: 'w1', created: true, added: 1 });
    expect(calls[0]).toEqual({ from: { id: 'mcp-test-agent', name: 'Test Agent (MCP)' }, command: { type: 'workspace.upsert', key: 'k', name: 'N', tabs: [{ url: 'https://a.test/' }] } });

    const refused = await mcp.callTool({ name: 'open_workspace', arguments: { key: 'k' } });
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain('pending: Not allowed yet. Ask the user to allow this agent');
    await mcp.close();
  });
});
