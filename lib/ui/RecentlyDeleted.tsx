import { useEffect, useState } from 'preact/hooks';
import { sendMessage, type DeletedSummary } from '../messages';
import { deletedView } from './deleted-view';
import { tabCount } from './tab-preview';
import { useAction } from './useAction';
import { WorkspaceDot } from './WorkspaceDot';

interface Props {
  Heading: 'h2' | 'h3';
  headingId: string;
}

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });

/**
 * Lists the workspaces deleted in the last 30 days, newest first. **Restore** brings one back closed,
 * and the list loads again after each reply, so a copy that another page restored or that expired goes away.
 */
export function RecentlyDeleted({ Heading, headingId }: Props) {
  const [rows, setRows] = useState<DeletedSummary[] | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, run] = useAction();

  const load = async () => {
    const reply = await sendMessage({ type: 'list-deleted' });
    setFailed(!reply.ok);
    if (!reply.ok) {
      setNotice({ ok: false, text: reply.error });
      return;
    }
    setRows(reply.value as DeletedSummary[]);
  };

  useEffect(() => {
    void load();
  }, []);

  const restore = (row: DeletedSummary) =>
    run(async () => {
      const reply = await sendMessage({ type: 'restore-workspace', wsId: row.wsId, open: false });
      setNotice({ ok: reply.ok, text: reply.ok ? `Restored “${row.name}”.` : reply.error });
      await load();
    });

  const view = deletedView(rows, failed);

  return (
    <section aria-labelledby={headingId} class="recently-deleted">
      <Heading id={headingId}>Recently deleted</Heading>
      <p class="muted">Doca keeps deleted workspaces for 30 days. A restored workspace shows in the sidebar, closed.</p>
      {notice &&
        (notice.ok ? (
          <p role="status" class="notice">
            {notice.text}
          </p>
        ) : (
          <p role="alert" class="notice error">
            {notice.text}
          </p>
        ))}
      {view === 'loading' && <p class="muted">Loading…</p>}
      {view === 'empty' && <p class="muted">No workspace was deleted in the last 30 days.</p>}
      {view === 'list' && rows !== null && (
        <ul class="clients">
          {rows.map((row) => (
            <li key={row.wsId} class="client deleted-item">
              <div class="client-head">
                <WorkspaceDot ws={{ id: row.wsId, color: row.color }} />
                <span class="client-name">{row.name}</span>
                <span class="muted client-meta">
                  {tabCount(row.tabCount)} · deleted {day(row.deletedAt)}
                </span>
              </div>
              <div class="row">
                <button class="secondary" disabled={busy} aria-label={`Restore ${row.name}`} onClick={() => void restore(row)}>
                  Restore
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
