import { useState } from 'react';
import { CHEVRON } from './PortalDropdown';

/**
 * A primary "add" button with a caret beside it for the other ways to add:
 * Add Key and its Generate, Add Forwarding and its three kinds. Each panel
 * wrote out the same button pair, scrim and menu with its own open state.
 */
export default function SplitAddButton({
  label,
  onAdd,
  caretLabel,
  options,
  className,
}: {
  label: string;
  onAdd: () => void;
  /** What the caret is called to a screen reader. */
  caretLabel: string;
  options: { label: string; onSelect: () => void }[];
  /** The wrapper's class, for where the panel places it. */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={className} style={className ? undefined : { position: 'relative' }}>
      <div className="add-key-btn-group">
        <button className="add-key-btn-main btn-primary btn-sm" onClick={onAdd}>{label}</button>
        <button
          className="add-key-btn-caret btn-primary btn-sm"
          onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
          aria-label={caretLabel}
        >
          {CHEVRON}
        </button>
      </div>
      {open && (
        <>
          <div className="dropdown-scrim" onClick={() => setOpen(false)} />
          <div className="key-dropdown">
            {options.map((o) => (
              <button key={o.label} onClick={() => { setOpen(false); o.onSelect(); }}>{o.label}</button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
