import type { DeletedSummary } from '../messages';

/** What the Recently deleted section shows under its text, next to any error line. */
export type DeletedView = 'loading' | 'none' | 'empty' | 'list';

/**
 * Returns what the section shows. `rows` is null until a load succeeds. A failed first load shows
 * the error only, and a failed later load keeps the last list.
 */
export function deletedView(rows: DeletedSummary[] | null, failed: boolean): DeletedView {
  if (rows === null) {
    return failed ? 'none' : 'loading';
  }
  return rows.length === 0 ? 'empty' : 'list';
}
