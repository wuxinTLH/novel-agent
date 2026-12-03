# User guide

[中文原文](../使用手册.md) · [English documentation index](README.md) · [English overview](../../README/README_en.md)

This is the operational English counterpart of the Chinese user guide, not a claim of a fully translated UI. UI labels may remain Chinese. Deployment-mode prerelease v0.0.5a defaults to local-only use, authentication off; server business startup requires enabled authentication and hardened/audit checks; a fresh directory can use isolated Init. Do not expose the default service to the public Internet.

## Install and start

Use Node.js `^22.23.4 || ^24.22.2` (24.22.2 recommended); older patches and other majors are unsupported. Restart actual services after upgrading. Docker uses Node 24.22.2; see the [security baseline](../node-security.md). Run from the repository root:

```powershell
npm ci
npm run browser:install
npm run dev
```

Development uses UI `http://127.0.0.1:5173` and API `http://127.0.0.1:3001`. For a production build run `npm run build`, then `npm start`, and open `http://127.0.0.1:3001`. `CoreModel` accepts only local/server (unset: local; invalid: fail). Local binds only `127.0.0.1`, not LAN; server binds `0.0.0.0` only behind a same-origin real HTTPS proxy. See [deployment modes](deployment-modes.md) for prerequisites and container-local published-port limitations. Fanqie login requires a visible Chromium window on the backend machine; a LAN browser does not provide remote desktop control.

## Separate builds and same-origin deployment

Integrated hosting remains the default (`SERVE_WEB=true`): the backend serves root `dist/` and SPA routes. Root `npm run build:web` builds only the frontend; `npm run build:server` builds the backend, Workers and SQL resources. `npm run build` still type-checks and builds both. Retain the root workspace manifest, complete backend output and runtime dependencies when deploying.

- Set `SERVE_WEB=false` in the backend environment for API-only operation without a frontend build. It serves no HTML, themes or SPA fallback; unknown paths return JSON 404. `/api` and `/uploads` retain existing authentication, tenant and file reconstruction policies. Only literal `true`/`false` values are accepted; other values fail startup.
- With hosting enabled, `WEB_DIST_DIR` selects a trusted frontend output directory (default `dist`). Relative paths resolve from the application root, not the current directory; absolute paths are supported. Hosting requires `index.html`. Never point it at data, backups or source code. API-only mode does not expose that directory.
- A separate static server must serve the complete web output, including themes, and proxy browser `/api` and `/uploads` paths unchanged to the same backend instance. Apply SPA fallback only to frontend routes, never rewrite API/upload errors into HTML. The frontend keeps relative same-origin requests: no new cross-origin business CORS, and no removal of Origin, Cookie or CSRF checks.
- Preserve browser Host (including port), Origin, Cookie and CSRF headers, response cookies and statuses; clear untrusted forwarding headers and block external direct backend access. `X-Forwarded-*` is not trusted. Local is loopback-only; extra aliases need explicit gateway configuration. Server forbids that gateway and requires its configured exact HTTPS origin. For HTTPS, configure the exact `NOVEL_TRUSTED_PUBLIC_ORIGIN` and follow the Secure-cookie/account-callback requirements below. This does not enable authentication or relax local administration.

A separate static process is not a second backend or a public-Internet safety guarantee. The operator owns that server's cache/security headers and must retain equivalent CSP, `nosniff` and anti-framing protection rather than relax active-content/framing policy; built-in hosting still long-caches hashed resources and revalidates HTML. Independently accept HTML, API-only mode, API 404s, uploaded-image reads, login cookies and CSRF through the actual proxy entry.

## Workspace and authoring

- `/workflow`: create, switch, edit, arrange and execute independent workflows. Character and worldbuilding shortcuts create separate workflows. A project must retain at least one workflow; deleting one does not delete chapters or assets.
- `/assets`: manage worldbuilding, characters, plot and chapter reference material.
- `/chapters`: edit saved manuscripts, generate candidates, compare revisions and export.
- `/platforms`: platform overview and the guided Fanqie page.
- `/settings`: model profiles, protocols, credentials, execution mode and optional SQLconnect.

Refresh preserves the route. Unknown routes show a 404 and return after five seconds. Workflow arrangement (layered, horizontal, vertical or grid) changes positions only, not dependencies or execution semantics. Project settings edit title, type, synopsis and a PNG/JPEG/WebP cover up to 4 MiB. Avatars are cropped and stored only in the current browser after server-side file checking.

### Keyboard operation and draft protection

The library already supports search, type filters and sorting. Clearing filters returns focus to search while preserving sort and the selected project. Confirmation dialogs initially focus Cancel, constrain Tab / Shift+Tab, cancel on Escape and restore the connected opener; cancelling never performs deletion or restoration. Uploading TXT over an existing manual-chapter draft requires replacement confirmation; cancellation or read failure preserves the draft. Failed knowledge reads are not successful empty results, and retries do not deliberately clear editor drafts; only a successful current query displays its results or empty state.

### Header / Footer and site appearance

`NavigationHeader` and the global `NavigationFooter` are separate; the footer is not the workflow action bar. Administration → Site appearance requires `appearance.manage` (admin/superadmin only). Preview and save independent background/text/accent/border colors, font size and vertical padding. Colors accept only empty or `#RRGGBB`, font size is an integer 12–24 px and padding an integer 0–32 px. No arbitrary CSS, HTML, scripts or URLs are accepted. Empty colors inherit the theme; explicit colors override the corresponding navigation theme colors.

Company name is optional and empty by default, omitting its copyright line; configured names are plain text. The footer always retains the fixed [© SakuraMikku](https://github.com/wuxinTLH/novel-agent) author link, not removable through configuration. Reset changes the draft only; save commits. On conflict, reload/review manually without automatic overwrite or write replay. This application-global control-plane configuration lives in `DATA_DIR/site-appearance.json`, not browser preferences or tenant settings, even with SQL business storage. Include it in full backups/stopped-service restores. See [site appearance](site-appearance.md) for complete steps, fields, APIs and errors.

The project uses the [MIT License](../../LICENSE), copyright `2026-2099 SakuraMikku`. The [Chinese reference translation](../../LICENSE.zh-CN.md) defers to English for ambiguity. Dependencies retain their own licenses.

### v0.0.5a analysis and current increment

- **Chapter analysis:** from manuscripts, choose a manual chapter-number range or the latest N saved chapters, select a live model and explicitly start analysis. Independently persisted reports can be reopened without another model call. Analysis never edits canonical text, history or candidates, or triggers publication. Save manuscript edits first; see [chapter analysis](chapter-analysis.md) for limits, statuses and APIs.
- **Project-card deletion:** delete the specified card without first changing the active project. At least one project must remain; running/platform-busy safeguards apply. If the server permits, a separately confirmed local-only deletion can retain unknown publication records and duplicate-prevention evidence. It does not delete remote text, clear uncertainty or permit resending. See [platform guidance](fanqie-integration.md); hiding records, read-only reconciliation and preserving-record deletion are different operations.
- **Usage and review:** [Token statistics](token-usage.md) covers admin/superadmin access, UTC date aggregation, estimates versus provider usage and synthetic-test limitations. Review can collapse as a group, expand long text and stack comparisons on small screens; explicit adoption, revision and dirty-edit protections remain.
- **Continuity:** saving/restoring canonical chapter n invalidates generation contexts targeting n or later in active and inactive workflows. Old output remains inspectable, but standalone downstream runs must regenerate invalid upstream dependencies. Later manuscript chapters are not rewritten automatically.
- **Language and time:** fixed interface copy spans authoring, accounts, platforms and administration; user names, prose, prompts, model responses and unknown diagnostics remain verbatim. Frontend timestamps use fixed UTC+8 `yyyy:mm:dd HH:mm`, without changing stored/API times. Application logs default to Asia/Shanghai; backend `LOG_TIME_ZONE` accepts a valid IANA zone such as `UTC`, with invalid values producing `LOG_TIME_ZONE_INVALID`. This wrapper does not rewrite third-party output or CLI JSON; usage date buckets remain UTC.

This section describes release scope, not paid-model, platform, database, SMS or other live-service acceptance.

### v0.0.4a authoring and shell updates

- **World stages:** create, rename and filter groups for worldbuilding text, uploaded references and map images; move records between a stage and Ungrouped. Existing assets remain ungrouped. Grouping organizes the library only: it does not filter generation context, and an empty node asset selection still references all assets. Choose explicit node references to limit context. Only empty stages can be deleted.
- **Chapter paging and bulk deletion:** choose 20 / 50 / 100 chapters per page. Bulk mode defaults off, requires its explicit button, and resets on project switch/unmount. Select-all affects the current page only; explicitly selected chapters remain selected across pages with a total count, never an implicit whole-project selection. Selections pin revisions. Save or discard unsaved drafts for every selected chapter, including cached drafts, before deleting. The server atomically checks permissions, running state and all revisions; stale items reject the whole batch without partial deletion. Each batch permits at most 500 chapters. Deletion removes local canonical chapters and their embedded history, invalidates related workflow output, and preserves the chapter-number high-water mark: survivors are not renumbered and deleted numbers are not automatically reused. It never deletes remote platform text or withdraws in-flight remote requests.
- **Shell and workflow families:** mode/account status sits below the sidebar logo; the permission-gated administration entry sits below the guide. Language is left of the theme control in the top bar. Creation buttons and dialogs match the current novel/character/worldbuilding family (创建小说流 / 创建人物流 / 创建世界观流), preserving matching templates and active family selections. Shared dialogs animate entry, exit and resize, respecting reduced motion while retaining focus, busy-state and dirty-edit safeguards.

### Current platform state and automatic verification

An explicitly selected account may reuse its login window still owned by this backend; new connections remain separate and restart never adopts orphaned browsers. Idle polling/focus synchronization reads local connections, receipts and queue records only, not remote works, reconciliation or writes. Author identity readiness is separate from works-list readiness: require independent list-loading evidence; failure/incomplete loading is not an empty list.

Automatic verification requires explicit `autoApprove:true` in a newly prepared immutable preview; approving an old manual preview does not enable it retroactively. An execution exception with a durably pinned exact chapter ID permits at most one read-only reconciliation under the original account lock. Author, book, volume, historical title, full text/paragraphs and required review receipt must match; only persisted proof permits continuing queued chapters. Never retry the failed write. Missing IDs or unproven results remain unknown for manual exact-ID, read-only handling from the chapter's official edit link. Manual reconciliation still pauses remaining work pending explicit resumption. CAPTCHA and unknown dialogs remain manual. See [Fanqie integration](fanqie-integration.md).

### Knowledge facts and node-picker views

`/assets/knowledge` is a dedicated page under reference assets. Search/filter characters, relationships, timelines, foreshadowing and facts; edit tags and chapter links using existing project authorization and revision-conflict checks. Authors remain responsible for factual accuracy. Unsaved knowledge changes prompt before replacing the editor, creating another record, leaving in-app or switching projects. Refresh/close uses the browser's native warning, subject to browser restrictions. Cancel preserves input; these prompts are not persistent drafts or autosave—save important edits explicitly.

The node picker offers grid, list and detailed-menu presentations with the same search/add behavior. It remembers `novel-agent.node-picker.view` in same-origin browser localStorage across reload/panel reopening, not account sync or cross-host/port persistence. Invalid or unavailable storage defaults to grid without preventing in-session switching. This presentation preference does not change graph contents, dependencies, default templates or execution concurrency.

### Bulk asset ZIP downloads

Select materials in `/assets` and click **批量下载 / Download selected** in the multi-selection toolbar. The ZIP contains an independent directory for every worldbuilding group (including empty groups); selected materials go into their assigned group. Other categories and unassigned materials go into `未分组`. Only selected current content is exported, without revision history or source changes.

Unsafe filename characters are replaced and case-insensitive name collisions receive numeric suffixes. Images are safely reconstructed as PNG; text is UTF-8. A batch is limited to 100 assets and 32 MiB of content. Missing selections or over-limit batches fail as a whole rather than silently producing a partial archive.

### Worldbuilding and characters

Create a worldbuilding workflow, enter or expand setting text and optionally name the output. It saves setting prose, not chapter planning, audit commentary or novel chapters. Character workflows save character assets. Character nodes accept name, gender, personality, history, template and an integer count of 1–100. Blank fields may be generated from available material.

### Chapter generation and scheduling

New chapter graphs use **chapter planning → prose generation → consistency review**: three ordinary model calls per chapter, excluding failures, repairs and custom nodes. Existing saved graphs and prompts are not automatically rewritten. Prepare worldbuilding or overall plot in separate setting workflows or add custom nodes deliberately. Conflict, reversal and climax presets, where offered, are optional author-selected additions, not mandatory default stages.

Production node concurrency is configurable from **1 to 8** and defaults to 1 when absent. Only independent eligible branches can overlap; a linear three-node graph remains sequential. Writer/review barriers and chapter commits remain sequential, as do chapter batches. Higher caps may trigger simultaneous paid calls. Prose and setting workflow modes must match; changing mode is not a way to bypass required writer nodes.

1. Configure a real model or explicitly select demo mode.
2. Open target/requirements configuration from workflows or chapters.
3. Choose continuation, one specific chapter or a chapter range; save project/chapter requirements.
4. Run the intended complete workflow. Demo output is a fixed template, not evidence of model quality.
5. In manual mode, regeneration produces a candidate for explicit adoption. Automatic mode adopts only after review, hard text validation and original-revision checks. Failure preserves recovery material and stops the batch.

Select a node to inspect its prompt, associated assets and upstream context. Empty asset selection means all assets. Nodes can follow the current user’s default model or specify one explicitly; a deleted, disabled or unconfigured explicit model causes an error rather than silent fallback. Existing prompts are preserved when presets evolve. Start nodes do not call a model.

### Add chapters without a model

In chapters, choose **添加正文（上传 / 手动编写）**. Enter chapter number, title and body, or select UTF-8 / GB18030 (GBK-compatible) and upload one TXT. Encoding is explicit, not guessed. Limits: 2,000,000 bytes per file, 200,000 body characters, 120 title characters and integer chapter number 1–1,000,000. The body cannot be blank. A filename supplies the initial title only if none is entered. Import strips an initial BOM and normalizes line endings; it neither splits chapters nor removes title paragraphs.

Preview and edit before saving a canonical chapter. Existing numbers conflict rather than overwrite. The same request ID and content are idempotent; reusing an ID with changed content is rejected. Errors preserve input. Check whether the chapter was saved before retrying; do not change chapter numbers blindly. Local save never uploads or submits remotely.

### Export and temporary reading

Export Markdown, DOCX or EPUB from saved canonical chapters in chapter-number order. Unsaved editor text, unadopted candidates and temporary documents are excluded. **准备 PDF 打印** opens a manuscript-specific browser print view; choose Print / Save as PDF and inspect fonts and pagination. It is not server-side PDF generation or a cross-reader layout guarantee.

Temporary reading currently accepts DOCX up to 8 MiB. Convert legacy `.doc` to DOCX yourself. **PDF upload is rejected**, even if an old UI label or historical paragraph mentions PDF reading: reliable PDF content reconstruction is unavailable. There is no OCR or PDF text extraction. DOCX is reconstructed as sanitized text structure; images, links, styling and active content are discarded. It does not import chapters or upload to third parties.

Copies remain in server memory for 30 minutes, disappear on restart, and can be deleted early. Limits: 10 per project, 64 per runtime / 64 MiB, two concurrent processors. DOCX ZIP validation permits 512 entries, 32 MiB actual expansion, 200:1 per-entry ratio and five seconds; conversion permits ten seconds, 4 MiB output and 128 MiB V8 old-space. Heap limits are not OS RSS limits; sanitization is not antivirus. See [file safety](file-sandbox.md).

## Fanqie publication

See the [integration guide](fanqie-integration.md) for status handling and API contracts. This uses Playwright on the official author website, not an official publishing API. Create remote books and volumes in the official dashboard first.

1. Open Fanqie from the platform overview. Follow **verify account → bind book → select chapters → preview and approve → check results**. Results remain accessible if login expires.
2. Open manual login on the backend desktop. Complete passwords, QR codes and CAPTCHA yourself; do not paste tokens or cookies. Click identity verification and confirm the live stable author ID, not merely a cached nickname.
3. Explicitly choose the account, read works and bind the exact remote work. Binding does not upload. Refresh is read-only; unbinding does not delete remote content. To change accounts, use a new connection and explicit rebinding.
4. Read volumes. One volume may be selected automatically; multiple volumes require an explicit choice. New chapters require a volume.
5. Select 1–50 saved canonical chapters, draft or review action, and the exact target. Review requires an explicit truthful AI declaration: `useAi=1` yes, `useAi=2` no.
6. With auto-approval off, prepare complete previews, inspect every title/body/version/account/book/volume/remote ID and overwrite fingerprint, then approve and start. Preparation is read-only. Plans distinguish create, exact reuse and same-ID overwrite of an editable draft. Published/reviewing/ambiguous or changed drafts are not forcibly overwritten.
7. Inspect per-chapter read-back and exact receipts. Saved draft means verified draft, and submitted for review means a matching review receipt—not approval or public publication. Extra declarations, CAPTCHA and unknown confirmation screens require manual handling.

The separate chapter-number/title editor supports `第1章 标题` and `第 1 章 标题` only when the number agrees with the local chapter. It does not rewrite prose to make comparisons pass.

### Two independent automation settings

The platform checkbox enables local auto-approval, off by default and stored per project in this browser as `publication-auto-approve:<projectId>`. Preparation can then approve/start without a second human confirmation, including the single-chapter entry. Account, content, version, duplicate and AI-declaration checks remain.

Workflow continuation is separately persisted per workflow. Choose automatic generation, then explicitly save an enabled publication target containing `linkId`, `volumeId`, `action` and review `useAi`. Merely selecting automatic generation or local auto-approval does not configure continuation. Only a complete successful **live** run with validated canonical chapters from that run can continue. Demo, single-node, failed/canceled/incomplete runs, candidates and revision conflicts do not upload. Manual chapter creation does not trigger continuation. Disabling continuation does not withdraw operations already sent.

### Pause, uncertainty and history

Pause takes effect after the current chapter; it does not roll back in-flight writes. Refresh local status before retrying an interrupted request. Unknown results block sending. Use **只读核对远端结果（不重发）** and exact saved remote IDs; if absent, supply an accurate chapter ID from that chapter's official edit link, never a book ID or a title-based guess. Reconciliation matches account, book, volume, historical full text/title and review receipt. Missing or conflicting evidence stays unknown. Successful reconciliation pauses remaining work for explicit resumption. Restart never automatically replays uploads or continuation.

Hiding inactive history only changes this browser's display; server audit and duplicate protection remain. The separate advanced backup-and-clear action removes local project platform previews, receipts, operations and all batches, including hidden ones, and can permit duplicate uploads. Check the official dashboard first. Neither operation deletes remote prose or canonical local chapters; clearing does not remove bindings or resend content.

Use a fixed securely injected `PLATFORM_SECRETS_KEY` for encrypted sessions across backend restarts. Without it, sessions are in memory only. The application synchronizes actual updated browser cookies/localStorage; it does not invent a token-refresh protocol. Changed/lost keys cannot decrypt old credentials. Expiry and risk controls still require manual login.

## Models and data safety

Multiple model profiles support Chat Completions, Responses API and Anthropic Messages. Supply a valid URL/model/API key for live mode. Profiles persist locally in tenant `models.json` or in explicitly activated SQL; keys remain local, encrypted and never returned to the browser. Existing profiles are not reset to demo. Local/private-network/cloud-metadata model endpoints are rejected. Model parameters, usage estimates and budget preflight are not guarantees of a provider billing cap.

Personal models and API keys are isolated per user. Administrators and super administrators manage shared models under **Administration → Global API Keys**. Users can view and select available shared models in settings, workflows, and chapter analysis, but cannot read key values or edit or delete shared entries. A node that follows the default uses the current user’s selection, not an automatic shared credential. If the shared model is disabled or revoked, explicitly choose another model; there is no silent fallback.

Protect the whole data directory, uploads, browser state and backups. SQLconnect passwords are plaintext, unlike encrypted model keys. Local `auth.key` uses POSIX `0600`, but Windows ACLs need separate care. Business writes require tenant-bound `X-Platform-CSRF`; authentication adds a valid session and `X-CSRF-Token`. One data directory supports one application instance, not distributed generation/publishing safety.

## Authentication and local administration

A fresh Server directory can use the [isolated first-start Init wizard](deployment-modes.md); for offline administration, stop the service, create a complete backup and use the local CLI. It takes the data lock; pass `--data-dir <PATH>` explicitly for a custom directory. Do not assume the admin CLI inherits service `DATA_DIR` or loads `.env`. Mutations require `--confirm`.

Securely inject `NOVEL_BOOTSTRAP_PASSWORD` (local: 12 or more characters; server: at least 15 Unicode characters; at most 1024 bytes), never through arguments, screenshots or Git:

```powershell
npm run admin -- bootstrap-admin --username admin --confirm
npm run admin -- enable-auth --owner <UUID> --confirm
```

Record the existing active user's returned owner UUID, not username. Bootstrap creates the first super administrator but does not enable authentication. First login never acquires legacy data automatically. `enable-auth --no-legacy --confirm` is only for a new directory with no legacy business/assets or SQL activation. `assign-legacy --owner <UUID> --confirm` separately assigns legacy ownership without changing authentication; it is not a cross-tenant copy command. Restart after changes. Only local can start with authentication disabled; server fails startup. To deliberately disable authentication, stop service and use `disable-auth --allow-public-access --confirm`; this acknowledges unauthenticated exposure, not Internet safety.

When authentication is off, management requires the real socket loopback address, local Host/Origin, cross-site rejection and `X-Admin-CSRF` for writes. Local has no direct LAN access; server requires authentication. Authenticated management follows the [explicit four-role matrix](roles-permissions.md), not weight inheritance. Super administrators cannot browse other tenants' private business content. Changing email or phone requires a fresh current-password check. Phone replacement also requires SMS verification. Password changes/resets, disabling and role changes revoke affected sessions; the last active super administrator is protected. Logout does not cancel already-started work.

New server credentials require at least 15 Unicode characters (at most 1024 bytes), reject limited-common-blocklist/low-character-diversity/account-name-derived passwords and current-password reuse; existing credentials are not retroactively invalidated. Sessions are issued after authentication, including enrolled MFA when configured; server retains at most 5 active sessions per user, revoking the session with the earliest expiresAt on overflow. Local retains its existing policy.

Stable verified user IDs select immutable owner runtimes. Legacy data keeps the original directory; others use `DATA_DIR/users/<SHA-256(user UUID)>`. Client-supplied user/owner IDs are not trusted; unauthenticated requests do not fall back to shared data. At most 32 tenant runtimes are supported.

### Optional mail, OIDC, MFA and Turnstile

Optional account features remain off by default. Native local authentication defaults off; server requires it enabled before startup. Configure SMTP only with `NOVEL_SMTP_ENABLED=true` and securely injected `NOVEL_SMTP_HOST`, `NOVEL_SMTP_USER`, `NOVEL_SMTP_PASSWORD`, `NOVEL_SMTP_FROM`. Port defaults to 587, or 465 with `NOVEL_SMTP_SECURE=true`. Certificate validation stays enabled; explicitly enabled incomplete configuration fails startup.

Administration → System and security → Account feature configuration groups registration, email verification, recovery and MFA switches and expandable OIDC connection/secret fields. Click Save configuration; editing does not save or enable authentication. Blank secret input preserves the saved secret. Registration creates only a writer after mandatory email confirmation, not an auto-login. Single-use mail tokens expire in 15 minutes; links use `/account/complete#purpose=...&token=...`. Password recovery revokes sessions but retains MFA and does not reveal whether an email exists.

OIDC requires explicit HTTPS issuer/client/endpoints/JWKS/callback configuration, code + PKCE S256, state/browser binding, nonce and exact issuer/audience/signature checks. Callback: `/api/auth/account/oidc/callback`. Administrators map exact issuer + subject to an existing user with `PUT /api/admin/account/oidc/users/:id`; no email-based auto-link or registration. TOTP setup requires a current code; ten one-time recovery codes are shown once. Login issues no business session before the second factor. Used counters/codes cannot replay, removing/enabling factors revokes sessions, and global disabling cannot bypass a bound factor.

Mail/OIDC require a separately configured TLS proxy and `NOVEL_TRUSTED_PUBLIC_ORIGIN=https://novel.example.com` replaced with one exact HTTPS origin (no credentials/path/query/fragment/wildcards). Preserve browser Host including port, clear untrusted forwarding headers and block direct external backend access. The app does not trust `X-Forwarded-*` or provide TLS. Authentication cookies become Secure; use HTTPS and align account `publicOrigin`/OIDC redirect. This does not enable authentication or relax local administration. Turnstile additionally requires real keys and matching action/hostname with online server verification. Real SMTP/OIDC/Turnstile/proxy deployments remain independently unaccepted; do not downgrade account schemas without a plan.

## SQL and maintenance

[SQLconnect](../sqlconnect.md) is already an English technical reference. Its saved connection/test/reserved-table initialization is not storage migration or authentication. Create databases yourself, verify TLS (off only on loopback), and protect plaintext credentials. Initialization can partially commit; explicitly repair/retry, not assume transactional DDL.

For v3, prepare trusted `storage-profiles.json` default/multiple profiles and owner mappings. Stop **all** runtimes sharing targets, including other hosts, select a nonexistent external backup destination, and run:

```powershell
npm run maintenance -- migrate-all --owner <UUID> --destination <EXTERNAL_BACKUP> --confirm
```

Append `--data-dir <PATH>` explicitly if needed. Maintenance loads the root `.env`, but `DATA_DIR` does not replace the argument. It backs up first, validates all mappings, imports into empty targets, verifies read-back and activates. Existing SQL activation is not an in-place upgrade path: do not delete manifests. Active SQL errors fail closed, not back to stale JSON. v3 canonical entities/revisions/receipts commit transactionally; credentials/uploads/browser state remain local. Persistent DB pools acknowledge actual COMMIT. Same-tenant synchronous waits and auth-control-plane SQL can still block; owner admission allows independent owners while snapshots/imports/migrations are exclusive. MySQL/SQL Server are simulated-only, and PostgreSQL v2 success is not v3 acceptance.

### Online backup and offline restore

Administration → Backup and maintenance offers three steps: create full backup, validate selected backup, generate offline restore plan. Backup pauses and drains **all tenants and the control plane**, closes Workers/browsers and snapshots under a global barrier; failure to drain refuses the backup. Defaults: queue 8, terminal history 100, artifacts 20. Progress is stage-based, cancellation waits for a safe checkpoint and is unavailable during committing. Restart marks interruptions and never retries automatically.

Managed artifacts live outside data (normally `.data-managed-backups`), not downloadable through the browser. Select a recent backup or enter an existing managed UUID, not a path. Validation/plan checks structure/hashes, not decryptability, business correctness or live DB compatibility; neither executes restore nor connects backed-up source addresses. Protect ACLs, capacity and external keys.

Offline commands:

```powershell
npm run maintenance -- backup --destination <PATH> --confirm
npm run maintenance -- restore --source <PATH> --data-dir <NEW> --confirm
# SQL restore additionally requires explicit trusted target profiles:
npm run maintenance -- restore --source <PATH> --database-config <EXPLICIT_TARGET_PROFILES> --data-dir <NEW> --confirm
```

Include the global control-plane `DATA_DIR/site-appearance.json` when created: it remains a local file, not a tenant SQL document. Business-database-only backups or browser theme preferences cannot restore site appearance. After a stopped-service restore, inspect Header/Footer, company name and the fixed author link; online snapshots still require global quiescence.

A full application backup includes safe local binaries/empty directories and all configured v3 repository owners/documents/entities/revisions/receipts, **not a whole database dump**. It excludes `.instance.lock`, `.instance.lock.recovery`, `admin-backups`, `.maintenance-journal.json`, `*.tmp`, `.maintenance-*`; unsafe paths, symbolic/hard links are rejected. Environment-only `MODEL_SECRETS_KEY` / `PLATFORM_SECRETS_KEY` must be saved separately. Legacy version-1 SQL activation is unsupported here: use separate `pg_dump` plus the complete local tree and keys.

Restore requires new/empty files and v3 application targets. SQL target profiles must explicitly cover source IDs/mappings; source database addresses are never trusted. Local rollback copies do not provide atomic cross-database rollback. A failure journal blocks startup: reconcile actual committed states and backups, never just delete the journal. Restore revokes auth sessions and never replays remote publication. There is no scheduled backup or distributed maintenance guarantee.

Legacy `npm run admin -- migrate-sql --owner <UUID> --confirm` remains single-owner PostgreSQL v2, not v3. It requires an existing active identity, planned legacy ownership, no extra tenant layout and an empty owner target. The DB user needs `USAGE, CREATE ON SCHEMA public`; PostgreSQL `42501` requires appropriate minimal grants, not superuser. It stores four document snapshots (`projects`, `models`, platform connections and publication queue), leaves secrets/uploads local and uses blocking per-operation connections. Its partial `admin-backups` is not a full backup. Preserve local tree and database independently; there is no one-click SQL rollback.

## Interface and verification

Language selection (`zh-CN` / `en`) is browser-local under `novel-locale`; fixed UI copy spans authoring, accounts, platforms and administration, while user content and unknown/external diagnostics remain verbatim; this is not proof that every runtime response is translated. Themes are light, dark, system and blue/pink/white. The separate theme menu reloads registry/CSS; failure preserves the active theme or uses initial light fallback. Hashed CSS/JS/fonts may cache one year; HTML uses `no-cache`. See the [theme guide](../../public/themes/README.md).

Run `npm run typecheck`, `npm test` and `npm run build` for local validation. Tests use temporary directories/stubs, not real paid models or platform accounts. Browser smoke and historic counts are described in the [acceptance record](acceptance-checklist.md); historical results do not prove the present working tree or external services. The [storage report](../../scripts/benchmark-storage-report.md) is simulated, not live SQL performance. Live DB scripts require explicit disposable credentials and opt-in; read their instructions before running. No external acceptance is claimed by this translation.
