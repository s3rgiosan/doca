import { describe, expect, it } from 'vitest';
import type { DeletedSummary } from '@/lib/messages';
import { deletedView } from '@/lib/ui/deleted-view';

const row: DeletedSummary = { wsId: 'a', name: 'A', tabCount: 1, deletedAt: 1 };

describe('deletedView', () => {
  it('shows loading until the first reply', () => {
    expect(deletedView(null, false)).toBe('loading');
  });

  it('shows only the error when the first load fails', () => {
    expect(deletedView(null, true)).toBe('none');
  });

  it('shows the empty text for an empty list', () => {
    expect(deletedView([], false)).toBe('empty');
  });

  it('shows the list', () => {
    expect(deletedView([row], false)).toBe('list');
  });

  it('keeps the last list when a later load fails', () => {
    expect(deletedView([row], true)).toBe('list');
  });
});
