// A pending upload can disable its opener until after the confirmation has closed.
// Observe that state transition rather than guessing a network-dependent timeout.
const pendingRestores = new WeakMap<Document, () => void>();
export function restoreAppDialogOpener(panel: HTMLElement, opener: HTMLElement | null) {
  if (!opener?.isConnected) return;
  const document = panel.ownerDocument;
  pendingRestores.get(document)?.();
  if (!opener.matches(':disabled')) { opener.focus(); return; }
  const Observer = document.defaultView?.MutationObserver;
  if (!Observer) return;
  const stop = () => {
    observer.disconnect();
    document.removeEventListener('focusin', focusin, true);
    if (pendingRestores.get(document) === stop) pendingRestores.delete(document);
  };
  const focusin = (event: FocusEvent) => {
    if (event.target !== document.body && !panel.contains(event.target as Node)) stop();
  };
  const observer = new Observer(() => {
    if (!opener.isConnected) { stop(); return; }
    const layers = document.querySelectorAll<HTMLElement>('[aria-modal="true"]');
    const top = layers.item(layers.length - 1);
    if (top && top !== panel && !top.contains(opener)) { stop(); return; }
    if (opener.matches(':disabled')) return;
    const active = document.activeElement;
    stop();
    if (!active || active === document.body || panel.contains(active)) opener.focus();
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
  document.addEventListener('focusin', focusin, true);
  pendingRestores.set(document, stop);
}

/** Keep keyboard ownership consistent with Modal: the last aria-modal is topmost. */
export function bindAppDialogFocus(panel: HTMLElement, cancel: HTMLButtonElement, opener: HTMLElement | null, dismiss: () => void) {
  const document = panel.ownerDocument;
  pendingRestores.get(document)?.();
  const isTopmost = () => {
    const layers = document.querySelectorAll('[aria-modal="true"]');
    return layers.item(layers.length - 1) === panel;
  };
  const available = () => Array.from(panel.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]'))
    .filter((element) => element.tabIndex >= 0 && !element.hidden && !element.closest('[inert]') && element.getClientRects().length > 0);
  if (isTopmost()) cancel.focus();
  const keydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !isTopmost()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation(); // Lower Modal listeners share this document capture target.
      dismiss(); // Escape is always cancellation, including danger confirmations.
    } else if (event.key === 'Tab') {
      const elements = available();
      const active = document.activeElement;
      const first = elements[0], last = elements.at(-1);
      if (!first) {
        event.preventDefault();
        panel.focus();
      } else if (event.shiftKey && (active === first || !elements.includes(active as HTMLElement))) {
        event.preventDefault();
        last!.focus();
      } else if (!event.shiftKey && (active === last || !elements.includes(active as HTMLElement))) {
        event.preventDefault();
        first.focus();
      }
    }
  };
  document.addEventListener('keydown', keydown, true);
  return () => {
    document.removeEventListener('keydown', keydown, true);
    restoreAppDialogOpener(panel, opener);
  };
}
