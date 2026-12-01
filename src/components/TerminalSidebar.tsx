import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/appStore';
import { useCopy } from './shared/useCopy';
import { useHint } from './shared/useHint';
import ConnectLog, { formatLogs } from './ConnectLog';
import SnippetPromptModal from './SnippetPromptModal';
import { fill, placeholders } from '../snippets';
import { EditIcon } from './shared/icons';
import { THEMES } from '../styles/themes';
import type { NamedTheme } from '../styles/themes';

interface Props {
  /** The active tab's id. Everything here is keyed by tab, not by session. */
  activeSessionId: string | null;
  /** A codeprint went to the terminal. App closes the panel on a phone,
   *  where it covers the terminal the command just went to. */
  onSent?: () => void;
}


/**
 * The three-bar preview of a colour scheme.
 *
 * Written out twice in this file, once for saved themes and once for built-in
 * ones, and a third time in ThemePicker, which already had .theme-thumb-bar
 * for it. Only the colours are dynamic.
 */
function ThemeSwatch({ theme }: { theme: NamedTheme }) {
  // Optional in NamedTheme: a custom theme need not set every colour.
  const bars: [string, string | undefined][] = [
    ['65%', theme.green],
    ['45%', theme.foreground],
    ['55%', theme.blue],
  ];
  return (
    <div className="term-sidebar-theme-swatch" style={{ background: theme.background }}>
      {bars.map(([width, color], i) => (
        <div key={i} className="theme-thumb-bar" style={{ width, background: color }} />
      ))}
    </div>
  );
}

export default function TerminalSidebar({ activeSessionId, onSent }: Props) {
  const {
    settings, customThemes, codeprints, sessions, servers,
    addCodeprint, updateCodeprint, deleteCodeprint, sendInput,
    sessionThemeOverrides, setSessionTheme,
  } = useAppStore(useShallow((s) => ({ settings: s.settings, customThemes: s.customThemes, codeprints: s.codeprints, sessions: s.sessions, servers: s.servers, addCodeprint: s.addCodeprint, updateCodeprint: s.updateCodeprint, deleteCodeprint: s.deleteCodeprint, sendInput: s.sendInput, sessionThemeOverrides: s.sessionThemeOverrides, setSessionTheme: s.setSessionTheme })));
  const { copied, failed, copy } = useCopy();

  const hint = useHint();

  const [section, setSection] = useState<'codeprints' | 'theme' | 'log'>('codeprints');

  // The connection transcript is kept on the session after it connects, so it
  // stays reviewable instead of vanishing with the connecting view.
  const logs = sessions.find((s) => s.tab_id === activeSessionId)?.logs ?? [];
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCommand, setNewCommand] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  // The card being edited swaps for the same form the new one uses.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCommand, setEditCommand] = useState('');

  function startEdit(id: string, name: string, command: string) {
    setEditingId(id);
    setEditName(name);
    setEditCommand(command);
  }

  function saveEdit() {
    if (!editingId || !editName.trim() || !editCommand.trim()) return;
    updateCodeprint(editingId, { name: editName.trim(), command: editCommand });
    setEditingId(null);
  }

  // The same order TerminalView resolves in: the session's own choice, then
  // the host's, then the default. Without the middle one a host with its own
  // theme had the global one marked as active here.
  const activeServerId = sessions.find((s) => s.tab_id === activeSessionId)?.server_id;
  const currentTheme = activeSessionId
    ? (sessionThemeOverrides[activeSessionId]
      ?? servers.find((s) => s.id === activeServerId)?.theme
      ?? settings.theme)
    : settings.theme;

  // A codeprint with placeholders stops here for its values; the rest go
  // straight through.
  const [prompt, setPrompt] = useState<{ name: string; text: string; run: boolean } | null>(null);

  function send(text: string, run: boolean) {
    if (!activeSessionId) return;
    const payload = run ? text + '\n' : text;
    sendInput(activeSessionId, Array.from(new TextEncoder().encode(payload)));
    onSent?.();
  }

  function sendToTerminal(name: string, text: string, run: boolean) {
    if (!activeSessionId) return;
    if (placeholders(text).length > 0) setPrompt({ name, text, run });
    else send(text, run);
  }

  function saveCodeprint() {
    if (!newName.trim() || !newCommand.trim()) return;
    addCodeprint({ name: newName.trim(), command: newCommand });
    setNewName('');
    setNewCommand('');
    setShowNewForm(false);
  }

  function cancelNew() {
    setShowNewForm(false);
    setNewName('');
    setNewCommand('');
  }

  return (
    <div className="term-sidebar">
      {prompt && (
        <SnippetPromptModal
          title={prompt.name}
          command={prompt.text}
          onSubmit={(values) => { send(fill(prompt.text, values), prompt.run); setPrompt(null); }}
          onCancel={() => setPrompt(null)}
        />
      )}
      <div className="term-sidebar-tabs">
        <button
          className={`term-sidebar-tab${section === 'codeprints' ? ' active' : ''}`}
          onClick={() => setSection('codeprints')}
        >
          Codeprints
        </button>
        <button
          className={`term-sidebar-tab${section === 'theme' ? ' active' : ''}`}
          onClick={() => setSection('theme')}
        >
          Theme
        </button>
        <button
          className={`term-sidebar-tab${section === 'log' ? ' active' : ''}`}
          onClick={() => setSection('log')}
        >
          Log
        </button>
      </div>

      {section === 'log' && (
        <div className="term-sidebar-body">
          <div className="term-sidebar-log-head">
            <span>Connection log</span>
            <button
              className="btn-secondary btn-sm"
              disabled={logs.length === 0}
              onClick={() => void copy(formatLogs(logs))}
              title={hint('Copy the connection log')}
            >
              {copied ? 'Copied' : failed ? 'Copy failed' : 'Copy'}
            </button>
          </div>
          <ConnectLog
            logs={logs}
            emptyText="No connection log for this session."
            autoScroll={false}
          />
        </div>
      )}

      {section === 'codeprints' && (
        <div className="term-sidebar-body">
          {showNewForm ? (
            <div className="term-sidebar-new-form">
              <input
                className="term-sidebar-name-input"
                placeholder="Name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                autoFocus
              />
              <textarea
                className="term-sidebar-cmd-input"
                placeholder="Command"
                value={newCommand}
                onChange={(e) => setNewCommand(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveCodeprint(); }}
                rows={4}
              />
              <p className="form-hint form-hint-flush">
                <code>{'{{name}}'}</code> asks for a value when used; <code>{'{{name:default}}'}</code> offers one.
              </p>
              <div className="term-sidebar-form-btns">
                <button className="btn-secondary btn-sm" onClick={cancelNew}>Cancel</button>
                <button
                  className="btn-primary btn-sm"
                  onClick={saveCodeprint}
                  disabled={!newName.trim() || !newCommand.trim()}
                >
                  Save
                </button>
              </div>
            </div>
          ) : (
            <button className="term-sidebar-new-btn" onClick={() => setShowNewForm(true)}>
              + New Codeprint
            </button>
          )}

          <div className="term-sidebar-codeprints">
            {codeprints.length === 0 && !showNewForm && (
              <div className="term-sidebar-empty">No codeprints yet</div>
            )}
            {codeprints.map((cp) => editingId === cp.id ? (
              <div key={cp.id} className="term-sidebar-new-form">
                <input
                  className="term-sidebar-name-input"
                  placeholder="Name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  autoFocus
                />
                <textarea
                  className="term-sidebar-cmd-input"
                  placeholder="Command"
                  value={editCommand}
                  onChange={(e) => setEditCommand(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveEdit(); if (e.key === 'Escape') setEditingId(null); }}
                  rows={4}
                />
                <div className="term-sidebar-form-btns">
                  <button className="btn-secondary btn-sm" onClick={() => setEditingId(null)}>Cancel</button>
                  <button
                    className="btn-primary btn-sm"
                    onClick={saveEdit}
                    disabled={!editName.trim() || !editCommand.trim()}
                  >
                    Save
                  </button>
                </div>
              </div>
            ) : (
              <div
                key={cp.id}
                className={`term-sidebar-cp${hoveredId === cp.id ? ' hovered' : ''}`}
                onMouseEnter={() => setHoveredId(cp.id)}
                onMouseLeave={() => setHoveredId(null)}
              >
                <div className="term-sidebar-cp-name">{cp.name}</div>
                <div className="term-sidebar-cp-cmd">{cp.command}</div>
                {hoveredId === cp.id && (
                  <button
                    className="term-sidebar-cp-edit"
                    title={hint('Edit')}
                    onClick={() => startEdit(cp.id, cp.name, cp.command)}
                  >
                    <EditIcon size={13} />
                  </button>
                )}
                {hoveredId === cp.id && (
                  <div className="term-sidebar-cp-actions">
                    <button
                      className="term-sidebar-cp-btn"
                      title={hint('Paste into terminal')}
                      onClick={() => sendToTerminal(cp.name, cp.command, false)}
                    >
                      Paste
                    </button>
                    <button
                      className="term-sidebar-cp-btn term-sidebar-cp-run"
                      title={hint('Paste and run')}
                      onClick={() => sendToTerminal(cp.name, cp.command, true)}
                    >
                      Run
                    </button>
                    <button
                      className="term-sidebar-cp-del"
                      title={hint('Delete')}
                      onClick={() => deleteCodeprint(cp.id)}
                    >
                      ✕
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {section === 'theme' && (
        <div className="term-sidebar-body term-sidebar-theme-list">
          {Object.keys(customThemes).length > 0 && (
            <>
              <div className="term-sidebar-group-label">Custom</div>
              {Object.entries(customThemes).map(([id, t]) => (
                <button
                  key={id}
                  className={`term-sidebar-theme-item${currentTheme === id ? ' active' : ''}`}
                  onClick={() => activeSessionId && setSessionTheme(activeSessionId, id)}
                  title={hint(t.name)}
                >
                  <ThemeSwatch theme={t} />
                  <span className="term-sidebar-theme-name">{t.name}</span>
                </button>
              ))}
              <div className="term-sidebar-group-label">Built-in</div>
            </>
          )}
          {Object.entries(THEMES).map(([id, t]) => (
            <button
              key={id}
              className={`term-sidebar-theme-item${currentTheme === id ? ' active' : ''}`}
              onClick={() => activeSessionId && setSessionTheme(activeSessionId, id)}
              title={hint(t.name)}
            >
              <ThemeSwatch theme={t} />
              <span className="term-sidebar-theme-name">{t.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
