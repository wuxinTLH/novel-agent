import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { bindAppDialogFocus } from './appDialogFocus';

import { useLocale } from '../../locals/useLocale';

type ConfirmOptions = { title?: string; confirmText?: string; danger?: boolean };
type Request = { message: string; options: ConfirmOptions; resolve: (value: boolean) => void; opener: HTMLElement | null };
const DialogContext = createContext<(message: string, options?: ConfirmOptions) => Promise<boolean>>(
  async () => false,
);

export function useConfirm() {
  return useContext(DialogContext);
}
export function DialogProvider({ children }: { children: React.ReactNode }) {
  const { t } = useLocale();
  const titleId = useId();
  const descriptionId = useId();
  const panel = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [request, setRequest] = useState<Request | null>(null);
  const pending = useRef<Request | null>(null);
  const confirm = useCallback((message: string, options: ConfirmOptions = {}) => {
    // Fail closed on concurrent requests instead of orphaning the first promise.
    if (pending.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const next = { message, options, resolve, opener: document.activeElement instanceof HTMLElement ? document.activeElement : null };
      pending.current = next;
      setRequest(next);
    });
  }, []);
  const close = useCallback((value: boolean) => {
    const current = pending.current;
    pending.current = null;
    setRequest(null);
    current?.resolve(value);
  }, []);
  useLayoutEffect(() => {
    if (!request || !panel.current || !cancel.current) return;
    return bindAppDialogFocus(panel.current, cancel.current, request.opener, () => close(false));
  }, [request, close]);
  useEffect(() => () => {
    pending.current?.resolve(false);
    pending.current = null;
  }, []);
  return (
    <DialogContext.Provider value={confirm}>
      {children}
      {request && (
        <div className="app-dialog-backdrop" role="presentation">
          <section
            ref={panel}
            tabIndex={-1}
            className="app-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
          >
            <h2 id={titleId}>{request.options.title || (t("请确认"))}</h2>
            <p id={descriptionId}>{request.message}</p>
            <div>
              <button ref={cancel} type="button" className="button secondary" onClick={() => close(false)}>
                {t("取消")}
              </button>
              <button
                type="button"
                className={`button ${request.options.danger ? 'danger' : 'primary'}`}
                onClick={() => close(true)}
              >
                {request.options.confirmText || (t("确定"))}
              </button>
            </div>
          </section>
        </div>
      )}
    </DialogContext.Provider>
  );
}
