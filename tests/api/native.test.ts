import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createNativeBridge, getBridgeState, RETRY_FIRST_MS, RETRY_MAX_MS, type NativePort } from '@/lib/api/native';
import type { ApiReply } from '@/lib/api/types';

/** A native port whose far end the test drives. */
function fakeNative() {
  const sent: unknown[] = [];
  const messageListeners: Array<(m: unknown) => void> = [];
  const disconnectListeners: Array<() => void> = [];
  let disconnected = false;
  const port: NativePort = {
    postMessage: (m) => sent.push(m),
    disconnect: () => {
      disconnected = true;
    },
    onMessage: { addListener: (fn) => messageListeners.push(fn) },
    onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
  };
  return {
    port,
    sent,
    receive: (m: unknown) => messageListeners.forEach((fn) => fn(m)),
    close: () => disconnectListeners.forEach((fn) => fn()),
    get disconnected() {
      return disconnected;
    },
  };
}

function setup(opts: { lastError?: string; connectThrows?: boolean } = {}) {
  const ports: ReturnType<typeof fakeNative>[] = [];
  const timers: Array<{ run: () => void; ms: number; cleared: boolean }> = [];
  const handled: unknown[] = [];
  let clock = 1000;
  const bridge = createNativeBridge({
    connect: () => {
      if (opts.connectThrows) {
        throw new Error('no host');
      }
      const native = fakeNative();
      ports.push(native);
      return native.port;
    },
    lastError: () => opts.lastError,
    handle: async (raw): Promise<ApiReply> => {
      handled.push(raw);
      return { ok: true, value: 'done' };
    },
    now: () => clock,
    setTimer: (run, ms) => {
      const timer = { run, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => {
      (timer as { cleared: boolean }).cleared = true;
    },
  });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { bridge, ports, timers, handled, flush, tick: (ms: number) => (clock += ms) };
}

describe('native messaging bridge', () => {
  beforeEach(() => fakeBrowser.reset());

  it('says hello, answers each framed request with its id, and ignores frames without an id', async () => {
    const t = setup();
    t.bridge.start();
    const native = t.ports[0]!;
    expect(native.sent[0]).toEqual({ type: 'hello', apiVersion: 1 });
    native.receive({ type: 'hello', bridge: 'test' });
    native.receive({ id: 7, request: { version: 1 } });
    native.receive({ request: { version: 1 } });
    native.receive({ id: 'x'.repeat(65), request: {} });
    await t.flush();
    expect(t.handled).toEqual([{ version: 1 }]);
    expect(native.sent[1]).toEqual({ id: 7, reply: { ok: true, value: 'done' } });
    expect(await getBridgeState()).toMatchObject({ state: 'connected' });
  });

  it('retries with a growing wait after the host disconnects, and keeps the error for Settings', async () => {
    const t = setup({ lastError: 'Specified native messaging host not found.' });
    t.bridge.start();
    t.ports[0]!.close();
    await t.flush();
    expect(t.timers[0]!.ms).toBe(RETRY_FIRST_MS);
    expect(await getBridgeState()).toMatchObject({ state: 'error', message: 'Specified native messaging host not found.' });
    t.timers[0]!.run();
    t.ports[1]!.close();
    expect(t.timers[1]!.ms).toBe(RETRY_FIRST_MS * 2);
    for (let i = 0; i < 10; i += 1) {
      t.timers.at(-1)!.run();
      t.ports.at(-1)!.close();
    }
    expect(t.timers.at(-1)!.ms).toBe(RETRY_MAX_MS);
  });

  it('stops: closes the port, cancels the retry and reports off', async () => {
    const t = setup({ connectThrows: true });
    t.bridge.start();
    expect(t.timers).toHaveLength(1);
    t.bridge.stop();
    expect(t.timers[0]!.cleared).toBe(true);
    await t.flush();
    expect(await getBridgeState()).toEqual({ state: 'off' });

    const u = setup();
    u.bridge.start();
    u.bridge.stop();
    expect(u.ports[0]!.disconnected).toBe(true);
    u.ports[0]!.close();
    expect(u.timers).toHaveLength(0);
  });

  it('does not answer on a port that closed while the request ran', async () => {
    const t = setup();
    t.bridge.start();
    const first = t.ports[0]!;
    first.receive({ id: 1, request: {} });
    t.bridge.stop();
    await t.flush();
    expect(first.sent).toEqual([{ type: 'hello', apiVersion: 1 }]);
  });

  it('opens one port only, and retries at once on request', () => {
    const t = setup({ connectThrows: true });
    t.bridge.start();
    t.bridge.start();
    expect(t.timers).toHaveLength(1);
    t.bridge.retryNow();
    expect(t.timers[0]!.cleared).toBe(true);
    expect(t.timers).toHaveLength(2);
  });
});
