import assert from 'node:assert/strict';
import test from 'node:test';
import { bindAppDialogFocus, restoreAppDialogOpener } from './appDialogFocus';

function fixture() {
  let listener: ((event: KeyboardEvent) => void) | undefined;
  const doc = { activeElement: null as unknown, querySelectorAll: () => ({ length: 1, item: () => top }),
    addEventListener: (_: string, value: typeof listener) => { listener = value; },
    removeEventListener: (_: string, value: typeof listener) => { if (listener === value) listener = undefined; } };
  const element = () => ({ tabIndex: 0, hidden: false, isConnected: true, closest: () => null,
    matches: () => false, getClientRects: () => [1], focus() { doc.activeElement = this; } });
  const cancel = element(), confirm = element(), opener = element();
  let elements = [cancel, confirm];
  const panel = { ownerDocument: doc, querySelectorAll: () => elements, focus() { doc.activeElement = this; } };
  let top: unknown = panel, cancellations = 0;
  const bind = () => bindAppDialogFocus(panel as unknown as HTMLElement, cancel as unknown as HTMLButtonElement,
    opener as unknown as HTMLElement, () => { cancellations++; });
  const key = (key: string, shiftKey = false) => {
    let prevented = false, stopped = false;
    listener?.({ key, shiftKey, defaultPrevented: false, preventDefault() { prevented = true; }, stopImmediatePropagation() { stopped = true; } } as KeyboardEvent);
    return { prevented, stopped };
  };
  return { doc, cancel, confirm, opener, panel, bind, key, get cancellations() { return cancellations; },
    top(value: unknown) { top = value; }, empty() { elements = []; } };
}

test('safe initial Cancel focus and bidirectional wrap, including escaped focus', () => {
  const f = fixture(); const cleanup = f.bind();
  assert.equal(f.doc.activeElement, f.cancel);
  assert.equal(f.key('Tab', true).prevented, true);
  assert.equal(f.doc.activeElement, f.confirm);
  assert.equal(f.key('Tab').prevented, true);
  assert.equal(f.doc.activeElement, f.cancel);
  f.opener.focus(); f.key('Tab'); assert.equal(f.doc.activeElement, f.cancel);
  f.opener.focus(); f.key('Tab', true); assert.equal(f.doc.activeElement, f.confirm);
  cleanup();
});

test('only top layer handles keys; Escape cancels, never confirms', () => {
  const f = fixture(); const cleanup = f.bind(); f.top({});
  assert.equal(f.key('Escape').prevented, false); assert.equal(f.cancellations, 0);
  assert.equal(f.key('Tab', true).prevented, false);
  f.top(f.panel); assert.deepEqual(f.key('Escape'), { prevented: true, stopped: true });
  assert.equal(f.cancellations, 1); cleanup();
});

test('empty focus list stays contained; cleanup restores only connected opener and removes listener', () => {
  const f = fixture(); const cleanup = f.bind(); f.empty();
  f.key('Tab'); assert.equal(f.doc.activeElement, f.panel);
  cleanup(); assert.equal(f.doc.activeElement, f.opener);
  f.key('Escape'); assert.equal(f.cancellations, 0);
  const again = f.bind(); f.opener.isConnected = false; again();
  assert.equal(f.doc.activeElement, f.cancel);
});

function deferredFixture() {
  let notify = () => {}, disconnected = false;
  let onFocus: ((event: { target: unknown }) => void) | undefined;
  const body = {};
  const doc = { body, documentElement: {}, activeElement: body as unknown,
    defaultView: { MutationObserver: class {
      constructor(callback: () => void) { notify = callback; }
      observe() {} disconnect() { disconnected = true; }
    } },
    querySelectorAll: () => ({ length: 0, item: () => null }),
    addEventListener: (_: string, fn: typeof onFocus) => { onFocus = fn; },
    removeEventListener: () => { onFocus = undefined; },
  };
  let disabled = true;
  const opener = { isConnected: true, matches: () => disabled, focus() { doc.activeElement = this; } };
  const panel = { ownerDocument: doc, contains: () => false };
  return { doc, opener, panel, restore: () => restoreAppDialogOpener(panel as unknown as HTMLElement, opener as unknown as HTMLElement),
    notify: () => { if (!disconnected) notify(); }, enable: () => { disabled = false; }, focusElsewhere: () => { doc.activeElement = {}; onFocus?.({ target: doc.activeElement }); },
    get disconnected() { return disconnected; } };
}

test('disabled opener restores on observed enable and releases observer/listener', () => {
  const f = deferredFixture(); f.restore(); f.notify();
  assert.equal(f.doc.activeElement, f.doc.body); assert.equal(f.disconnected, false);
  f.enable(); f.notify(); assert.equal(f.doc.activeElement, f.opener); assert.equal(f.disconnected, true);
});

test('deferred restoration stops when opener detaches or user focuses elsewhere', () => {
  const detached = deferredFixture(); detached.restore(); detached.opener.isConnected = false; detached.notify();
  assert.equal(detached.disconnected, true); assert.equal(detached.doc.activeElement, detached.doc.body);
  const moved = deferredFixture(); moved.restore(); moved.focusElsewhere(); assert.equal(moved.disconnected, true);
  const chosen = moved.doc.activeElement; moved.enable(); moved.notify(); assert.equal(moved.doc.activeElement, chosen);
});

test('a new dialog cancels deferred restoration from its predecessor', () => {
  const f = deferredFixture(); f.restore();
  bindAppDialogFocus(f.panel as unknown as HTMLElement, f.opener as unknown as HTMLButtonElement, null, () => {});
  assert.equal(f.disconnected, true);
  f.enable(); f.notify(); assert.equal(f.doc.activeElement, f.doc.body);
});

test('StrictMode setup-cleanup-setup leaves one active listener and safe focus', () => {
  const f = fixture(); f.bind()(); const cleanup = f.bind();
  assert.equal(f.doc.activeElement, f.cancel); f.key('Escape'); assert.equal(f.cancellations, 1); cleanup();
});
