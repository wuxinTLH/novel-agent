/** Keep the synchronous gate held across confirmation AND the upload, before React rerenders. */
export async function runManualChapterUpload<T>(
  gate: { current: boolean },
  content: string,
  confirm: () => Promise<boolean>,
  upload: () => Promise<T>,
  apply: (result: T) => void,
  setPending: (pending: boolean) => void,
): Promise<void> {
  if (gate.current) return;
  gate.current = true;
  setPending(true);
  try {
    if (content.length > 0 && !(await confirm())) return;
    const result = await upload();
    apply(result);
  } finally {
    gate.current = false;
    setPending(false);
  }
}
