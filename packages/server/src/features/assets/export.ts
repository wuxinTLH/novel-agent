import { readSafeImage } from '../file-sandbox/safe-read.js';
import path from 'node:path';
import fs from 'node:fs';
import yazl from 'yazl';
import { z } from 'zod';
import type { Asset, Project } from '../../../../../shared/types.js';
import { TEXT_ASSET_MAX_BYTES } from '../../../../../shared/limits.js';

const TOTAL_MAX_BYTES = 32 * 1024 * 1024;
let activeExports = 0;
const imageUrl = /^\/uploads\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg|jpeg|webp))$/i;
export const assetExportSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).strict();
const fail = (status: number, code: string, message: string): never => {
  throw Object.assign(new Error(message), { status, code });
};

export function safeAssetSegment(value: string): string {
  let result = Buffer.from(value, 'utf8').toString('utf8').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, '_').trim().replace(/[. ]+$/g, '');
  if (!result || result === '.' || result === '..') result = '_';
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(result)) result = '_' + result;
  let bounded = '';
  for (const character of result) {
    if (Buffer.byteLength(bounded + character) > 160) break;
    bounded += character;
  }
  return bounded.replace(/[. ]+$/g, '') || '_';
}
function uniqueSegment(base: string, used: Set<string>, extension = ''): string {
  let candidate = base + extension;
  for (let suffix = 2; used.has(candidate.toLowerCase()); suffix++) candidate = base + ' (' + suffix + ')' + extension;
  used.add(candidate.toLowerCase());
  return candidate;
}
function fileParts(asset: Pick<Asset, 'name' | 'mime' | 'url'>): { base: string; extension: string } {
  const rawExtension = path.posix.extname(asset.name);
  const extension = (asset.url !== undefined || asset.mime?.startsWith('image/'))
    ? '.png'
    : /^\.[a-z0-9]{1,16}$/i.test(rawExtension) ? rawExtension : '.txt';
  return { base: safeAssetSegment(rawExtension ? asset.name.slice(0, -rawExtension.length) : asset.name), extension };
}

export async function exportSelectedAssets(project: Project, dir: string, ids: string[], signal?: AbortSignal): Promise<Buffer> {
  if (activeExports >= 2) return fail(429, 'ASSET_EXPORT_BUSY', '资料导出繁忙，请稍后重试。');
  activeExports++;
  try {
    const checkAbort = () => { if (signal?.aborted) fail(499, 'ASSET_EXPORT_ABORTED', '资料导出已取消。'); };
    checkAbort();
    const keys = ids.map(id => id.toLowerCase());
    if (new Set(keys).size !== keys.length) return fail(400, 'ASSET_EXPORT_DUPLICATE_IDS', '所选资料不能重复。');
    if (keys.some(id => !project.assets.some(asset => asset.id.toLowerCase() === id)))
      return fail(404, 'ASSET_EXPORT_ASSET_NOT_FOUND', '所选资料不存在于本作品。');
    // Capture only export fields; do not clone revision history or other project payloads.
    const assets = project.assets.filter(asset => keys.includes(asset.id.toLowerCase())).map(asset => ({
      id: asset.id, name: asset.name, content: asset.content, category: asset.category,
      worldStageId: asset.worldStageId, mime: asset.mime, url: asset.url,
    }));
    const usedFolders = new Set<string>();
    const ungrouped = uniqueSegment('未分组', usedFolders);
    const folders = new Map<string, string>();
    for (const stage of project.worldStages ?? []) folders.set(stage.id, uniqueSegment(safeAssetSegment(stage.name), usedFolders));
    const directories = [ungrouped, ...folders.values()];
    const usedFiles = new Map(directories.map(folder => [folder, new Set<string>()]));
    const files: Array<{ name: string; bytes: Buffer }> = [];
    let total = 0;
    for (const asset of assets) {
      checkAbort();
      let bytes: Buffer;
      if ((asset.url !== undefined || asset.mime?.startsWith('image/'))) {
        const match = asset.url && imageUrl.exec(asset.url);
        if (!match) return fail(422, 'ASSET_EXPORT_UNSAFE_IMAGE', '图片路径不能安全导出。');
        const uploadDirectory = path.join(dir, 'uploads');
        try {
          const root = fs.lstatSync(uploadDirectory);
          if (!root.isDirectory() || root.isSymbolicLink()) fail(422, 'ASSET_EXPORT_UNSAFE_IMAGE', '图片目录不能安全导出。');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail(404, 'UPLOAD_NOT_FOUND', '文件不存在。');
          throw error;
        }
        bytes = await readSafeImage(uploadDirectory, match[1], signal);
        if (bytes.length > TOTAL_MAX_BYTES - total) return fail(413, 'ASSET_EXPORT_TOO_LARGE', '导出内容超过 32 MiB。');
      }
      else {
        const size = Buffer.byteLength(asset.content, 'utf8');
        if (size > TEXT_ASSET_MAX_BYTES) return fail(413, 'ASSET_EXPORT_FILE_TOO_LARGE', '文本资料超过 2 MiB。');
        if (size > TOTAL_MAX_BYTES - total) return fail(413, 'ASSET_EXPORT_TOO_LARGE', '导出内容超过 32 MiB。');
        bytes = Buffer.from(asset.content, 'utf8');
      }
      checkAbort();
      total += bytes.length;
      const folder = asset.category === 'world' && asset.worldStageId ? folders.get(asset.worldStageId) ?? ungrouped : ungrouped;
      const { base, extension } = fileParts(asset);
      files.push({ name: folder + '/' + uniqueSegment(base, usedFiles.get(folder)!, extension), bytes });
    }
    const zip = new yazl.ZipFile();
    const result = new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      zip.on('error', reject);
      zip.outputStream.on('error', reject);
      zip.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk));
      zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    });
    for (const folder of directories) zip.addEmptyDirectory(folder + '/');
    for (const file of files) zip.addBuffer(file.bytes, file.name);
    zip.end();
    const bytes = await result;
    checkAbort();
    return bytes;
  } finally { activeExports--; }
}
