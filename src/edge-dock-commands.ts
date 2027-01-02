export type DockCommandId = 'select' | 'move' | 'rotate' | 'scale' | 'undo' | 'redo' | 'delete';

export interface DockCommand {
  id: DockCommandId;
  label: string;
  key: string;
  ctrlKey?: boolean;
}

/** Each entry mirrors a shortcut handled by the keydown listener in App.tsx. */
export const DOCK_COMMANDS: readonly DockCommand[] = [
  { id: 'select', label: 'Dock: select tool', key: 'Escape' },
  { id: 'move', label: 'Dock: move tool', key: 'g' },
  { id: 'rotate', label: 'Dock: rotate tool', key: 'r' },
  { id: 'scale', label: 'Dock: scale tool', key: 's' },
  { id: 'undo', label: 'Dock: undo', key: 'z', ctrlKey: true },
  { id: 'redo', label: 'Dock: redo', key: 'y', ctrlKey: true },
  { id: 'delete', label: 'Dock: delete selected', key: 'Delete' },
];

export function runDockCommand(command: DockCommand, target: EventTarget = window): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: command.key, ctrlKey: command.ctrlKey ?? false }));
}
