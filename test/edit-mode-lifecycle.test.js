import test from 'node:test';
import assert from 'node:assert/strict';

import { installEditModeMethods } from '../src/interactions/edit-mode.js';
import { installInputInteractionMethods } from '../src/interactions/input-handlers.js';

class EditModeLifecycleHarness {
  constructor(editMode = false) {
    this.editMode = editMode;
    this.renderRoot = { querySelector: () => null };
    this.shadowRoot = { querySelector: () => null };
    this.cardContainer = {
      classList: { toggle() {} },
      querySelectorAll: () => [],
    };
    this.persistCalls = 0;
    this.responsiveSyncs = [];
  }

  _persistCurrentResponsiveProfileToMemory_() {
    this.persistCalls += 1;
  }

  _syncResponsiveProfileForViewport_(options) {
    this.responsiveSyncs.push(options);
  }
}

installEditModeMethods(EditModeLifecycleHarness.prototype);
installInputInteractionMethods(EditModeLifecycleHarness.prototype);

test('view-mode synchronization does not force a responsive card rebuild', () => {
  const harness = new EditModeLifecycleHarness(false);

  harness._toggleEditMode(false);

  assert.equal(harness.persistCalls, 0);
  assert.deepEqual(harness.responsiveSyncs, [{ force: false }]);
});

test('a real edit-mode exit persists and rebuilds the active responsive layout', () => {
  const harness = new EditModeLifecycleHarness(true);

  harness._toggleEditMode(false);

  assert.equal(harness.persistCalls, 1);
  assert.deepEqual(harness.responsiveSyncs, [{ force: true }]);
});

test('edit mode is the only mode with non-passive canvas pan listeners', t => {
  const listeners = new Map();
  for (const [key, value] of Object.entries({
    window: {
      addEventListener: (name, handler, options) => listeners.set(name, { handler, options }),
      removeEventListener: name => listeners.delete(name),
    },
    document: { addEventListener() {}, removeEventListener() {} },
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const harness = new EditModeLifecycleHarness();
  harness._canEditDashboard_ = () => true;
  harness._playEditRipple = () => {};

  harness._installTouchPan_();
  assert.equal(listeners.size, 0);
  harness._toggleEditMode(true);
  assert.equal(listeners.get('touchmove')?.options.passive, false);
  harness._toggleEditMode(false);
  assert.equal(listeners.size, 0);
});
