import { useEffect, useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import type { ApiClient } from '../api/clients';
import { NATIVE_HOST, type BridgeState } from '../api/native';
import type { ApiScope } from '../api/types';
import { sendMessage, type ApiState } from '../messages';
import { useAction } from './useAction';

const SCOPE_LABEL: Record<ApiScope, string> = {
  write: 'Make and change workspaces',
  open: 'Open workspaces in windows',
  read: 'Read workspace tabs (addresses and titles)',
};
const SCOPE_ORDER: ApiScope[] = ['write', 'open', 'read'];
/** The newest activity entries that the section lists. */
const LOG_SHOWN = 20;
/** How often the section reads the state again while it is open, so new clients and changes show. */
const REFRESH_MS = 3000;

interface Props {
  Heading: 'h2' | 'h3';
  headingId: string;
}

/** The bridge status line. It is empty while the setting is off, because the checkbox already says so. */
function bridgeText(bridge: BridgeState, enabled: boolean, permitted: boolean): string {
  if (!enabled) {
    return '';
  }
  if (!permitted) {
    return 'Doca needs the permission to talk to the Doca bridge. Turn the setting off and on to ask again.';
  }
  switch (bridge.state) {
    case 'connected':
      return 'Connected to the Doca bridge.';
    case 'connecting':
      return 'Waiting for the Doca bridge.';
    case 'error':
      return `The Doca bridge is not reachable: ${bridge.message} Doca tries again at ${new Date(bridge.retryAt).toLocaleTimeString()}.`;
    default:
      return 'Starting.';
  }
}

const time = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });

/**
 * Lets the user turn the command API on, allow or block each app or agent, choose what each one may do,
 * and undo the changes they made. The changes here apply at once; they are not part of Save settings.
 */
/** Where a message shows: next to the switch, at the top of the client list, in one client's panel, or in one activity entry. */
type NoticeScope = 'switch' | 'clients' | `client:${string}` | `log:${string}`;

interface Notice {
  scope: NoticeScope;
  ok: boolean;
  text: string;
}

/** How long a success message stays. An error stays until the next action. */
const NOTICE_MS = 4000;

export function Connections({ Heading, headingId }: Props) {
  const [state, setState] = useState<ApiState | null>(null);
  const [permitted, setPermitted] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, run] = useAction();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const report = (scope: NoticeScope, ok: boolean, text: string) => {
    if (timer.current) {
      clearTimeout(timer.current);
    }
    setNotice({ scope, ok, text });
    if (ok) {
      timer.current = setTimeout(() => setNotice(null), NOTICE_MS);
    }
  };

  /** The message of one place, as a status for a success and an alert for an error. */
  const noticeAt = (scope: NoticeScope) =>
    notice?.scope === scope ? (
      notice.ok ? (
        <p role="status" class="notice">
          {notice.text}
        </p>
      ) : (
        <p role="alert" class="notice error">
          {notice.text}
        </p>
      )
    ) : null;

  const load = async () => {
    const reply = await sendMessage({ type: 'api-state' });
    if (!reply.ok) {
      report('switch', false, reply.error);
      return;
    }
    setState(reply.value as ApiState);
    setPermitted(await browser.permissions.contains({ permissions: ['nativeMessaging'] }).catch(() => false));
  };

  useEffect(() => {
    void load();
    const refresh = setInterval(() => void load(), REFRESH_MS);
    return () => {
      clearInterval(refresh);
      if (timer.current) {
        clearTimeout(timer.current);
      }
    };
  }, []);

  /** Sends one change, shows the result at `scope`, and reads the state again. */
  const change = (msg: Parameters<typeof sendMessage>[0], scope: NoticeScope, done: string) =>
    run(async () => {
      const reply = await sendMessage(msg);
      report(scope, reply.ok, reply.ok ? done : reply.error);
      await load();
    });

  const toggle = (enabled: boolean) => {
    if (!enabled) {
      void change({ type: 'api-set-enabled', enabled: false }, 'switch', 'Connections are off.');
      return;
    }
    // The browser shows the permission prompt only for a request made during the click.
    const asked = browser.permissions.request({ permissions: ['nativeMessaging'] });
    void run(async () => {
      const granted = await asked.catch(() => false);
      if (!granted) {
        report('switch', false, 'Doca needs the permission to talk to the Doca bridge. Connections stay off.');
        return;
      }
      const reply = await sendMessage({ type: 'api-set-enabled', enabled: true });
      report('switch', reply.ok, reply.ok ? 'Connections are on.' : reply.error);
      await load();
    });
  };

  const setScope = (client: ApiClient, scope: ApiScope, on: boolean) =>
    change({ type: 'api-update-client', id: client.id, scopes: { [scope]: on } }, `client:${client.id}`, 'Saved.');

  if (!state) {
    return (
      <section aria-labelledby={headingId}>
        <Heading id={headingId}>Connections</Heading>
        <p class="muted">Loading…</p>
        {noticeAt('switch')}
      </section>
    );
  }

  const log = state.log.slice(0, LOG_SHOWN);
  return (
    <section aria-labelledby={headingId} class="connections">
      <Heading id={headingId}>Connections</Heading>
      <p class="muted">
        Apps and agents on this computer can ask Doca to make, fill and open workspaces through the Doca bridge. A new app or agent can do nothing
        until you allow it here.
      </p>
      <label class="check">
        <input type="checkbox" checked={state.enabled} disabled={busy} onChange={(event) => toggle(event.currentTarget.checked)} />
        Let apps and agents use Doca
      </label>
      {state.enabled && <p class="muted">{bridgeText(state.bridge, state.enabled, permitted)}</p>}
      {state.enabled && state.bridge.state === 'error' && (
        <p class="muted">
          The bridge registers itself as the native messaging host <code>{NATIVE_HOST}</code>.
        </p>
      )}
      {noticeAt('switch')}

      <h4>Apps and agents</h4>
      {noticeAt('clients')}
      {state.clients.length === 0 ? (
        <p class="muted">No app or agent has asked yet.</p>
      ) : (
        <ul class="clients">
          {state.clients.map((client) => (
            <li key={client.id} class="client">
              <div class="client-head">
                <span class="client-name">{client.name}</span>
                <span class="muted client-meta">
                  {client.id} · {client.status === 'pending' ? 'waiting for you' : client.status} · last seen {time(client.lastSeenAt)}
                </span>
              </div>
              {client.status === 'allowed' && (
                <div class="client-scopes">
                  {SCOPE_ORDER.map((scope) => (
                    <label key={scope} class="check">
                      <input type="checkbox" checked={client.scopes[scope]} disabled={busy} onChange={(event) => void setScope(client, scope, event.currentTarget.checked)} />
                      {SCOPE_LABEL[scope]}
                    </label>
                  ))}
                </div>
              )}
              <div class="row">
                {client.status !== 'allowed' && (
                  <button
                    class="primary"
                    disabled={busy}
                    onClick={() =>
                      void change(
                        { type: 'api-update-client', id: client.id, status: 'allowed', scopes: { write: true, open: true, read: false } },
                        `client:${client.id}`,
                        'Allowed. It can make, change and open workspaces.',
                      )
                    }
                  >
                    Allow
                  </button>
                )}
                {client.status !== 'blocked' && (
                  <button class="secondary" disabled={busy} onClick={() => void change({ type: 'api-update-client', id: client.id, status: 'blocked' }, `client:${client.id}`, 'Blocked.')}>
                    Block
                  </button>
                )}
                <button class="danger-button" disabled={busy} onClick={() => void change({ type: 'api-remove-client', id: client.id }, 'clients', `Removed ${client.name}.`)}>
                  Remove
                </button>
              </div>
              {noticeAt(`client:${client.id}`)}
            </li>
          ))}
        </ul>
      )}

      <h4>Activity</h4>
      {log.length === 0 ? (
        <p class="muted">No changes yet.</p>
      ) : (
        <ul class="activity">
          {log.map((entry) => (
            <li key={entry.id} class="activity-item">
              <div class="activity-main">
                <div>
                  <span>
                    {entry.clientName}: {entry.summary} in “{entry.wsName}”
                  </span>
                  <span class="muted"> · {time(entry.at)}</span>
                  {entry.undone && <span class="muted"> · undone</span>}
                </div>
                {entry.undo && !entry.undone && (
                  <button class="secondary" disabled={busy} onClick={() => void change({ type: 'api-undo', entryId: entry.id }, `log:${entry.id}`, 'Change undone.')}>
                    Undo
                  </button>
                )}
              </div>
              {noticeAt(`log:${entry.id}`)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
