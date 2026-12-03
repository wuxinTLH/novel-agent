import { apiBlob, downloadBlob } from './api';
import { runtimeT } from '../locals/runtimeTranslate';

/** Bound the title by UTF-8 bytes without splitting surrogate pairs. */
export function assetArchiveName(title: string): string {
  const safe = title.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, '_').trim().replace(/[. ]+$/g, '');
  const encoder = new TextEncoder();
  let bounded = '';
  for (const character of safe) {
    if (encoder.encode(bounded + character).length > 160) break;
    bounded += character;
  }
  return (bounded.replace(/[. ]+$/g, '') || '_') + '-assets.zip';
}

/** Never trigger a browser download after the originating scope was replaced. */
export async function exportSelectedAssets(
  projectId: string, title: string, ids: string[], signal: AbortSignal,
  isCurrent: () => boolean,
  save: (name: string, blob: Blob) => void = downloadBlob,
): Promise<void> {
  if (!ids.length || signal.aborted || !isCurrent()) return;
  const blob = await apiBlob('/projects/' + encodeURIComponent(projectId) + '/assets/export', {
    method: 'POST', body: JSON.stringify({ ids: [...ids] }), signal,
    headers: { Accept: 'application/zip' },
  });
  if (signal.aborted || !isCurrent()) return;
  if (blob.type.split(';')[0].trim().toLowerCase() !== 'application/zip')
    throw new Error(runtimeT("服务器返回了无法读取的数据。"));
  save(assetArchiveName(title), blob);
}
