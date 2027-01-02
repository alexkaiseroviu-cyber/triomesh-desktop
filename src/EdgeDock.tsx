import { useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, MousePointer2, Move3D, Redo2, Rotate3D, Trash2, Undo2 } from 'lucide-react';
import { DOCK_COMMANDS, runDockCommand, type DockCommandId } from './edge-dock-commands';

const ICONS: Record<DockCommandId, typeof Undo2> = {
  select: MousePointer2, move: Move3D, rotate: Rotate3D, scale: Maximize2, undo: Undo2, redo: Redo2, delete: Trash2,
};

const button = {
  display: 'grid', placeItems: 'center', width: 44, height: 44, padding: 0,
  border: 0, background: 'none', color: 'inherit', cursor: 'pointer',
} as const;

/** Transparent, collapsible right-edge dock adapted from the A.V.I.R.A. edge/notch bar design. */
export function EdgeDock() {
  const [open, setOpen] = useState(false);
  return (
    <nav
      aria-label="Edge dock"
      onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}
      style={{
        position: 'fixed', right: 'env(safe-area-inset-right, 0px)', top: '50%', transform: 'translateY(-50%)',
        zIndex: 20, display: 'flex', flexDirection: 'column', maxHeight: '90vh', overflowY: 'auto',
        color: '#F2F4F7', filter: 'drop-shadow(0 0 3px rgba(0,0,0,.7))',
      }}
    >
      {open && DOCK_COMMANDS.map(command => {
        const Icon = ICONS[command.id];
        return (
          <button key={command.id} type="button" style={button} title={command.label} aria-label={command.label} onClick={() => runDockCommand(command)}>
            <Icon size={18} aria-hidden="true" />
          </button>
        );
      })}
      <button type="button" style={button} aria-expanded={open} aria-label="Edge dock" onClick={() => setOpen(value => !value)}>
        {open ? <ChevronRight size={18} aria-hidden="true" /> : <ChevronLeft size={18} aria-hidden="true" />}
      </button>
    </nav>
  );
}
