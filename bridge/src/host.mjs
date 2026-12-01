#!/usr/bin/env node
/**
 * The native messaging host. The browser starts it when Doca connects, and stops it when Doca disconnects.
 * It passes requests from local clients (the MCP server, the CLI) to Doca and the replies back.
 *
 * - Browser side: stdin and stdout, framed as Chrome native messaging requires. Nothing else may write to stdout.
 * - Client side: a Unix socket in the run folder, only for this user, with one JSON object per line:
 *   the client sends `{ id, request }` and gets `{ id, reply }` back.
 */
import { chmodSync, mkdirSync, unlinkSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { pathToFileURL } from 'node:url';
import { createFrameReader, createLineReader, encodeFrame } from './frames.mjs';
import { listSockets, runDir, socketPathFor } from './paths.mjs';

export const BRIDGE_VERSION = '0.1.0';
const MAX_CLIENT_ID_LENGTH = 64;

const log = (text) => process.stderr.write(`doca-host: ${text}\n`);

/** Removes sockets whose host stopped without cleaning up. A socket that answers stays. */
async function removeStaleSockets() {
  await Promise.all(
    listSockets().map(
      (path) =>
        new Promise((resolve) => {
          const probe = connect(path);
          probe.once('connect', () => {
            probe.destroy();
            resolve();
          });
          probe.once('error', () => {
            try {
              unlinkSync(path);
            } catch {
              // Another host removed it first.
            }
            resolve();
          });
        }),
    ),
  );
}

/**
 * Runs the host on the given streams. Returns a stop function. `onExit` runs once, when the browser
 * side closes or `stop` is called.
 */
export async function runHost({ input = process.stdin, output = process.stdout, socketPath = socketPathFor(process.pid), onExit = () => {} } = {}) {
  mkdirSync(runDir(), { recursive: true, mode: 0o700 });
  chmodSync(runDir(), 0o700);
  await removeStaleSockets();

  /** Requests waiting for Doca: host request ID to the client socket and the client's own ID. */
  const pending = new Map();
  let nextId = 1;
  let stopped = false;

  const toBrowser = (message) => {
    try {
      output.write(encodeFrame(message));
      return true;
    } catch (error) {
      log(error.message);
      return false;
    }
  };
  const toClient = (socket, message) => {
    if (!socket.destroyed) {
      socket.write(`${JSON.stringify(message)}\n`);
    }
  };

  input.on(
    'data',
    createFrameReader(
      (message) => {
        if (message && message.type === 'hello') {
          toBrowser({ type: 'hello', bridge: 'doca-bridge', version: BRIDGE_VERSION });
          return;
        }
        const entry = message && pending.get(message.id);
        if (!entry) {
          return;
        }
        pending.delete(message.id);
        toClient(entry.socket, { id: entry.clientId, reply: message.reply });
      },
      (error) => {
        log(error.message);
        stop();
      },
    ),
  );

  const server = createServer((socket) => {
    socket.on(
      'data',
      createLineReader(
        (message) => {
          const clientId = message?.id;
          if ((typeof clientId !== 'string' && typeof clientId !== 'number') || String(clientId).length > MAX_CLIENT_ID_LENGTH) {
            toClient(socket, { id: null, error: 'Each line must be { "id": string or number, "request": object }.' });
            return;
          }
          const hostId = String(nextId++);
          pending.set(hostId, { socket, clientId });
          if (!toBrowser({ id: hostId, request: message.request })) {
            pending.delete(hostId);
            toClient(socket, { id: clientId, error: 'The request is too large to send to Doca.' });
          }
        },
        (error) => toClient(socket, { id: null, error: error.message }),
      ),
    );
    socket.on('close', () => {
      for (const [hostId, entry] of pending) {
        if (entry.socket === socket) {
          pending.delete(hostId);
        }
      }
    });
    socket.on('error', () => undefined);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      server.off('error', reject);
      resolve();
    });
  });
  chmodSync(socketPath, 0o600);
  log(`listening on ${socketPath}`);

  function stop() {
    if (stopped) {
      return;
    }
    stopped = true;
    server.close();
    try {
      unlinkSync(socketPath);
    } catch {
      // The socket is already gone.
    }
    for (const { socket, clientId } of pending.values()) {
      toClient(socket, { id: clientId, error: 'Doca closed the connection.' });
    }
    pending.clear();
    onExit();
  }

  // The browser closes stdin when Doca disconnects or the browser quits.
  input.on('end', stop);
  input.on('close', stop);
  return stop;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const stop = await runHost({ onExit: () => process.exit(0) }).catch((error) => {
    log(error.message);
    process.exit(1);
  });
  process.on('SIGTERM', () => stop?.());
  process.on('SIGINT', () => stop?.());
}
