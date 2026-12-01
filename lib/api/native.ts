import { storage } from 'wxt/utils/storage';
import { API_VERSION, type ApiReply } from './types';

/** The name of the native messaging host that the Doca bridge installs. */
export const NATIVE_HOST = 'io.github.s3rgiosan.doca';

/** The state of the link to the bridge, for the Connections section in Settings. */
export type BridgeState =
  | { state: 'off' }
  | { state: 'connecting'; since: number }
  | { state: 'connected'; since: number }
  | { state: 'error'; message: string; at: number; retryAt: number };

const stateItem = storage.defineItem<BridgeState>('session:api.bridge', { fallback: { state: 'off' } });

export function getBridgeState(): Promise<BridgeState> {
  return stateItem.getValue();
}

/** The parts of a `runtime.Port` that the bridge uses. */
export interface NativePort {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

export interface BridgeDeps {
  connect(): NativePort;
  /** The error of the last disconnect, for example "Specified native messaging host not found." */
  lastError(): string | undefined;
  handle(raw: unknown, now: number): Promise<ApiReply>;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
}

/** The first retry waits this long. Each failed retry doubles the wait, up to the maximum. */
export const RETRY_FIRST_MS = 5_000;
export const RETRY_MAX_MS = 5 * 60_000;
const MAX_ID_LENGTH = 64;

/**
 * Keeps one native messaging port to the bridge while the API is on. The bridge sends
 * `{ id, request }` and gets `{ id, reply }` back. Doca sends `{ type: 'hello', apiVersion }` first.
 * A frame without a usable `id` is ignored, because its reply would have nowhere to go.
 * While the port is open, Chrome keeps the service worker running (Chrome 105 and later).
 */
export function createNativeBridge(deps: BridgeDeps) {
  let port: NativePort | null = null;
  let wanted = false;
  let retryTimer: unknown = null;
  let retryMs = RETRY_FIRST_MS;

  const setState = (state: BridgeState) => void stateItem.setValue(state).catch(() => undefined);

  const onMessage = (connected: NativePort) => (message: unknown) => {
    if (typeof message !== 'object' || message === null) {
      return;
    }
    const { id, request } = message as { id?: unknown; request?: unknown };
    if ((typeof id !== 'string' && typeof id !== 'number') || String(id).length > MAX_ID_LENGTH) {
      return;
    }
    void deps
      .handle(request, deps.now())
      .then((reply) => {
        if (port === connected) {
          connected.postMessage({ id, reply });
        }
      })
      .catch(() => undefined);
  };

  const scheduleRetry = (message: string) => {
    const at = deps.now();
    setState({ state: 'error', message, at, retryAt: at + retryMs });
    retryTimer = deps.setTimer(() => {
      retryTimer = null;
      open();
    }, retryMs);
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
  };

  const open = () => {
    if (!wanted || port) {
      return;
    }
    let connected: NativePort;
    try {
      connected = deps.connect();
    } catch (error) {
      scheduleRetry(error instanceof Error ? error.message : String(error));
      return;
    }
    port = connected;
    setState({ state: 'connecting', since: deps.now() });
    connected.onMessage.addListener((message) => {
      if (port === connected) {
        // The first frame from the bridge shows that the host runs.
        retryMs = RETRY_FIRST_MS;
        setState({ state: 'connected', since: deps.now() });
      }
      onMessage(connected)(message);
    });
    connected.onDisconnect.addListener(() => {
      if (port !== connected) {
        return;
      }
      port = null;
      if (wanted) {
        scheduleRetry(deps.lastError() ?? 'The Doca bridge closed the connection.');
      }
    });
    try {
      connected.postMessage({ type: 'hello', apiVersion: API_VERSION });
    } catch {
      // A host that is missing closes the port, and onDisconnect handles it.
    }
  };

  return {
    /** Opens the port, unless it is open or a retry waits. */
    start() {
      wanted = true;
      if (retryTimer === null) {
        open();
      }
    },
    /** Closes the port and stops the retries. */
    stop() {
      wanted = false;
      if (retryTimer !== null) {
        deps.clearTimer(retryTimer);
        retryTimer = null;
      }
      retryMs = RETRY_FIRST_MS;
      const current = port;
      port = null;
      current?.disconnect();
      setState({ state: 'off' });
    },
    /** Tries again at once, for example after the user installs the bridge. */
    retryNow() {
      if (!wanted) {
        return;
      }
      if (retryTimer !== null) {
        deps.clearTimer(retryTimer);
        retryTimer = null;
      }
      retryMs = RETRY_FIRST_MS;
      open();
    },
  };
}
