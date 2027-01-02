import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DOCK_COMMANDS, runDockCommand } from '../src/edge-dock-commands.ts';

test('every dock shortcut is still handled by App.tsx', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  for (const command of DOCK_COMMANDS) {
    assert.ok(app.includes(`'${command.key}'`), `App.tsx no longer handles ${command.id}`);
  }
});

test('running a command dispatches the matching keydown event', () => {
  const original = globalThis.KeyboardEvent;
  globalThis.KeyboardEvent = class extends Event {
    constructor(type, init) {
      super(type);
      Object.assign(this, init);
    }
  };
  try {
    const target = new EventTarget();
    const seen = [];
    target.addEventListener('keydown', event => seen.push([event.key, event.ctrlKey]));
    runDockCommand(DOCK_COMMANDS.find(command => command.id === 'undo'), target);
    assert.deepEqual(seen, [['z', true]]);
  } finally {
    globalThis.KeyboardEvent = original;
  }
});
