import { describe, expect, it } from 'vitest';
import { tabServer } from './tabServer';
import { server, tab } from './store/fixtures';

describe('tabServer', () => {
  it('finds a saved host', () => {
    const saved = server({ id: 'a', name: 'alpha' });
    expect(tabServer(tab({ tab_id: 't', server_id: 'a' }), [saved])).toBe(saved);
  });

  it('makes one up for a local shell', () => {
    const s = tabServer(tab({ tab_id: 't', server_id: '', kind: 'local', server_name: 'Local' }), []);
    expect(s).toMatchObject({ id: '', name: 'Local', host: 'this computer', port: 0, os: 'local', username: null });
  });

  it('makes one up for a quick connect from what was typed', () => {
    const s = tabServer(tab({ tab_id: 't', server_id: '', server_name: 'me@box', quick_info: { host: 'box', port: 2222, username: 'me' } }), []);
    expect(s).toMatchObject({ id: '', name: 'me@box', host: 'box', port: 2222, username: 'me', os: '' });
  });

  it('has nothing for a tab whose host was deleted', () => {
    expect(tabServer(tab({ tab_id: 't', server_id: 'gone' }), [])).toBeUndefined();
  });
});
