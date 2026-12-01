import { connect } from 'node:net';
import { createLineReader } from './frames.mjs';
import { listSockets } from './paths.mjs';

export const API_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 30_000;

export class BridgeError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const NOT_RUNNING =
  'The Doca bridge is not running. Open the browser with Doca, turn on Settings > Connections in Doca, and run `doca-bridge install` once.';

function sendOnSocket(path, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = connect(path);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new BridgeError('timeout', `Doca did not answer within ${timeoutMs / 1000} seconds.`));
    }, timeoutMs);
    const finish = (fn, value) => {
      clearTimeout(timer);
      socket.destroy();
      fn(value);
    };
    socket.once('error', (error) => finish(reject, error));
    socket.on(
      'data',
      createLineReader(
        (message) => {
          if (message.id !== 1) {
            return;
          }
          if (message.error) {
            finish(reject, new BridgeError('bridge', message.error));
          } else {
            finish(resolve, message.reply);
          }
        },
        (error) => finish(reject, error),
      ),
    );
    socket.once('connect', () => socket.write(`${JSON.stringify({ id: 1, request: payload })}\n`));
  });
}

/**
 * Sends one command to Doca and returns the reply value. A reply with `ok: false` throws a
 * `BridgeError` with Doca's error code. With no `socketPath`, the newest host that answers is used.
 */
export async function sendCommand(client, command, { socketPath, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const request = { version: API_VERSION, client, command };
  const candidates = socketPath ? [socketPath] : listSockets();
  if (candidates.length === 0) {
    throw new BridgeError('not_running', NOT_RUNNING);
  }
  let lastError = null;
  for (const path of candidates) {
    let reply;
    try {
      reply = await sendOnSocket(path, request, timeoutMs);
    } catch (error) {
      if (error instanceof BridgeError) {
        throw error;
      }
      // A host that stopped leaves its socket behind. Try the next one.
      lastError = error;
      continue;
    }
    if (!reply || typeof reply !== 'object') {
      throw new BridgeError('failed', 'Doca sent an empty reply.');
    }
    if (!reply.ok) {
      throw new BridgeError(reply.error?.code ?? 'failed', reply.error?.message ?? 'Doca refused the command.');
    }
    return reply.value;
  }
  throw new BridgeError('not_running', `${NOT_RUNNING} (${lastError?.message ?? 'no socket answered'})`);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A workspace ID names any workspace. Other text is the client's own key. */
export function toRef(text) {
  return UUID_PATTERN.test(text) ? { id: text } : { key: text };
}
