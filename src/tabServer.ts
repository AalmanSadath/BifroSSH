import type { Server, SessionTab } from './types';

/**
 * The host a tab is for, as the views around a terminal read it.
 *
 * A saved host is looked up. A local shell and a quick connect have none, so
 * one is made up from what the tab knows: the views only read its name,
 * address, theme and the like, and every setting is the plain default. This
 * was two object literals written out in App's render, built again for every
 * tab on every render.
 */
export function tabServer(tab: SessionTab, servers: Server[]): Server | undefined {
  const saved = servers.find((s) => s.id === tab.server_id);
  if (saved) return saved;
  if (tab.kind === 'local') {
    return { ...blankServer(tab.server_name), host: 'this computer', os: 'local' };
  }
  if (tab.quick_info) {
    const { host, port, username } = tab.quick_info;
    return { ...blankServer(tab.server_name), host, port, username };
  }
  return undefined;
}

function blankServer(name: string): Server {
  return {
    id: '', name, host: '', port: 0,
    identity_id: null, theme: null, connection_timeout: null, os: '',
    username: null, encrypted_password: null, key_id: null,
    auth_kind: null, proxy_jump: null, proxy_command: null,
    forward_agent: false, forward_x11: false, host_key_changes: 'block',
    log_sessions: false, group: null, run_on_connect: null, hide_run_on_connect: true,
    notes: null, term: null, env: null, monitor: null, tags: [],
  };
}
