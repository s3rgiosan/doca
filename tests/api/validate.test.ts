import { describe, expect, it } from 'vitest';
import { MAX_COMMAND_TABS, parseCommand, parseEnvelope, parseTabs } from '@/lib/api/validate';

const envelope = (over: Record<string, unknown> = {}) => ({ version: 1, client: { id: 'test-agent', name: 'Test agent' }, command: { type: 'workspace.list' }, ...over });

describe('command API validation', () => {
  it('reads a valid envelope and trims the client name', () => {
    const parsed = parseEnvelope(envelope({ client: { id: 'test-agent', name: '  Test agent  ' } }));
    expect(parsed.client).toEqual({ id: 'test-agent', name: 'Test agent' });
  });

  it.each([
    ['no object', null],
    ['another version', envelope({ version: 2 })],
    ['an upper-case client id', envelope({ client: { id: 'Agent', name: 'A' } })],
    ['an empty client name', envelope({ client: { id: 'a', name: '   ' } })],
  ])('refuses an envelope with %s', (_label, raw) => {
    expect(() => parseEnvelope(raw)).toThrow(expect.objectContaining({ code: 'invalid' }));
  });

  it('reads an upsert with merge as the default mode', () => {
    const command = parseCommand({ type: 'workspace.upsert', key: 'project:s5', name: ' Sprint 5 ', tabs: [{ url: 'https://a.test/', title: 'A' }] });
    expect(command).toEqual({ type: 'workspace.upsert', key: 'project:s5', name: 'Sprint 5', tabs: [{ url: 'https://a.test/', title: 'A' }], mode: 'merge' });
  });

  it.each([
    ['a key with spaces', { key: 'a b' }],
    ['an empty name', { name: '' }],
    ['an unknown colour', { color: 'black' }],
    ['an unknown mode', { mode: 'append' }],
    ['tabs that are not a list', { tabs: 'x' }],
  ])('refuses an upsert with %s', (_label, over) => {
    const raw = { type: 'workspace.upsert', key: 'k', name: 'N', tabs: [], ...over };
    expect(() => parseCommand(raw)).toThrow(expect.objectContaining({ code: 'invalid' }));
  });

  it('refuses an unknown command and a bad ref', () => {
    expect(() => parseCommand({ type: 'workspace.delete' })).toThrow('Unknown command');
    expect(() => parseCommand({ type: 'workspace.open', ref: { id: 'not-a-uuid' } })).toThrow('ref must be');
    expect(parseCommand({ type: 'workspace.open', ref: { key: 'k:1' } })).toEqual({ type: 'workspace.open', ref: { key: 'k:1' } });
  });

  it('accepts only http and https tabs and drops repeated addresses', () => {
    expect(parseTabs([{ url: 'https://a.test/#x' }, { url: 'https://a.test/' }, { url: 'http://b.test/', title: '  B  ' }])).toEqual([
      { url: 'https://a.test/#x' },
      { url: 'http://b.test/', title: 'B' },
    ]);
    expect(() => parseTabs([{ url: 'javascript:alert(1)' }])).toThrow('http or https');
    expect(() => parseTabs([{ url: 'file:///etc/passwd' }])).toThrow('http or https');
    expect(() => parseTabs(Array.from({ length: MAX_COMMAND_TABS + 1 }, (_, i) => ({ url: `https://a.test/${i}` })))).toThrow('at most');
  });
});
