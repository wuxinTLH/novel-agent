# Assets

## Selected ZIP export

POST /api/projects/:projectId/assets/export accepts only `{ ids: UUID[] }`, 1–100 unique IDs. The existing project lookup, authentication, origin and CSRF policies apply (including POST running-project guards); the multi-select asset toolbar exposes the download action in both deployment modes. No project, revision, workflow or uploaded file is changed.

Every declared world stage gets its own directory, including empty stages. Only selected world assets use their stage folder; other categories and ungrouped assets use 未分组. Folder and file segments are NFC, cross-platform sanitized and UTF-8 bounded; case-insensitive collisions receive stable numeric suffixes before extensions, based on canonical project order. A stage named 未分组 remains independent of the reserved ungrouped folder.

Text is the exact current asset.content encoded UTF-8, not its original upload or revision history (2 MiB per file). Images must reference an exact /uploads/UUID.(png|jpg|jpeg|webp) tenant path. In accordance with the existing mandatory file-consumption policy, images are passed through readSafeImage on every export (shared bounded upload lease, 16 MiB stored-input/output limit), re-encoded as PNG and named .png; they are deliberately not byte-exact original uploads. Missing files, symlinks, upload-root junctions, directories, traversal and external URLs fail the whole archive. Exports snapshot selected metadata/text before asynchronous reads, allow at most two concurrent archives per runtime, and cap aggregate uncompressed output at 32 MiB.

Success is application/zip with attachment filename (ASCII fallback and safe UTF-8 filename*) and Cache-Control: no-store. Strict-body validation: INVALID_INPUT/400; repeated IDs: ASSET_EXPORT_DUPLICATE_IDS/400; missing/foreign selection: ASSET_EXPORT_ASSET_NOT_FOUND/404; invalid image reference/root: ASSET_EXPORT_UNSAFE_IMAGE/422; missing image: UPLOAD_NOT_FOUND/404; unsafe stored file: UPLOAD_UNSAFE/422; text per-file limit: ASSET_EXPORT_FILE_TOO_LARGE/413; aggregate limit: ASSET_EXPORT_TOO_LARGE/413; concurrent archive limit: ASSET_EXPORT_BUSY/429; disconnected/cancelled export: ASSET_EXPORT_ABORTED/499 (or existing UPLOAD_ABORTED). Other decoder/lease errors retain the existing file-sandbox status/code. No partial ZIP is returned on failure.


Asset management routes live here.

World assets may have `worldStageId?: string`, referencing a group in the same project's `worldStages`. JSON create and multipart upload accept an optional `worldStageId`; omitted means ungrouped. Multipart upload accepts only two bounded metadata fields (`category`, `worldStageId`), preserving file scanning and lease cleanup. Invalid/foreign groups or non-world assignments return `INVALID_WORLD_STAGE`/400, and uploads revalidate after asynchronous scanning.

Asset PATCH accepts `worldStageId: string | null` alongside required `expectedRevision`; null removes membership. Omitted membership preserves the existing group. Moving a grouped asset out of category `world` requires explicit null (otherwise 400). Image metadata-only moves are supported; image content editing remains forbidden. Every successful patch archives/increments the asset revision, including membership-only changes; stale revisions return `REVISION_CONFLICT`/409. All responses retain the full Project contract. Legacy absent fields remain valid.
