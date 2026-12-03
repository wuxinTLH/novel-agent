# Novel Agent

Language / 语言: [简体中文 (default)](README_zhCN.md) · [English](README_en.md) · [Root README](../README.md)

A local-first novel-writing workbench, deployment-mode prerelease `v0.0.5a`. It supports multiple projects and workflows, worldbuilding, character generation, chapter editing and generation, reference assets, model profiles, themes, and persistent data. The default remains single-user access without login. Authentication and tenant isolation require explicit local administration. **This is not a production deployment solution for the public Internet.**

Version history and release notes are maintained only in the [CHANGELOG](../CHANGELOG.md) and [GitHub Releases](https://github.com/wuxinTLH/novel-agent/releases). Project Skills are described in the [agent capability guide](../docs/agent-capabilities.md); the optional Playwright MCP bundle is **not installed, not running and not an application dependency**.

## Header / Footer and license

NavigationHeader and NavigationFooter separately own the top bar and global footer. Administrators may configure independent colors, font size, padding and an optional company copyright name (hidden by default). The footer retains the fixed © SakuraMikku project link. See [site appearance](../docs/en/site-appearance.md). This project uses the [MIT License](../LICENSE), copyright 2026-2099 SakuraMikku, with a [Chinese reference translation](../LICENSE.zh-CN.md).

## Quick start

Use patched Node.js **22.23.4+ within 22.x or 24.22.2+ within 24.x** (24.22.2 recommended; see `.node-version` / `.nvmrc`), and run commands from the repository root. Older patches and other majors are unsupported; restart services after upgrading. See the [Node.js security baseline](../docs/node-security.md).

```powershell
npm ci
npm run browser:install
npm run dev
```

Development UI: `http://127.0.0.1:5173`; API: `http://127.0.0.1:3001`.

For a production build:

```powershell
npm run build
npm start
```

Production `npm start` and Docker use bounded core supervision: no retries for startup errors, at most five crash restarts per five minutes, and no business-request replay. See [core supervision](../docs/en/deployment-modes.md#core-process-supervision).

The production UI is served at `http://127.0.0.1:3001` by default. `CoreModel` accepts only local/server (unset: local; invalid: fail). Local binds only `127.0.0.1`, without LAN access. Server binds `0.0.0.0`, requires enabled auth for business startup, forces hardened/audit and must be reached only through a same-origin real HTTPS proxy. See [deployment modes](../docs/en/deployment-modes.md), [security-hardening gaps](../docs/en/security-hardening.md) and the [auth contract](../packages/server/src/features/auth/README.md). Server requires an SMS provider before startup, verifies phone possession before registration, and requires bound-phone SMS on every password login; configured Turnstile is enforced on registration, login and SMS issuance. Access lasts 60 minutes, rotating refresh seven days with a persisted 30-day idle cap (eight days offline cannot refresh); unbound accounts fail closed. Native local defaults remain unchanged. The client refreshes eligible reads without automatically replaying writes; real vendor delivery and deployment still require independent acceptance. Fanqie login requires an interactive desktop on the machine running the backend to operate the isolated Chromium window; a headless remote server cannot complete the first manual login.

Build separately with root `npm run build:web` and `npm run build:server` (including backend Workers/SQL assets). `SERVE_WEB` defaults to `true`; `false` runs APIs/uploads without a web build, HTML, themes or SPA fallback. When hosting, `WEB_DIST_DIR` chooses a trusted static output directory, default application-root `dist`; relative paths also resolve from the application root. A separate static server must proxy `/api` and `/uploads` on the same browser origin to one backend, without enabling cross-origin business CORS or removing Cookie/Origin/CSRF checks. HTTPS additionally requires an explicit trusted origin. See [separate deployment](../docs/en/user-guide.md#separate-builds-and-same-origin-deployment).

Only in `CoreModel=local`, for optional local aliases, enable the loopback gateway explicitly. This keeps one backend process, one tenant Worker owner, and one data-directory lock:

```powershell
$env:GATEWAY_ENABLED='true'
$env:GATEWAY_PORTS='5173,5174,5175'
$env:GATEWAY_TARGET='http://127.0.0.1:3001'
npm start
```

The gateway binds only to `127.0.0.1`, permits only an HTTP loopback target, and preserves methods, paths, cookies, Origins, and statuses. Configured aliases are explicitly admitted by both the entry and tenant Worker origin policies without trusting forwarding headers. Defaults: 1 MiB requests, 16 MiB responses, 32 concurrent requests, 30-second total deadline. It buffers bounded exchanges, does not relay SSE/WebSockets, and never retries writes. Development mode still uses Vite `5173` and API `3001`; avoid port conflicts.

Aliases are entrances to the same application, not separate users or data instances. Cookies on the same host are shared across ports. Use real logout/login to switch authenticated users; focus/visibility revalidation checks server identity and clears/reloads stale UI only when identity changes, preserving drafts for unchanged sessions. Run `npm run build` then `npm run smoke:auth` for disposable identity tests; do not change authentication on a real data directory.

## Hardening and container delivery

The [hardening and Level 4 MLPS gap guide](../docs/en/security-hardening.md) ([中文](../docs/security-hardening.md)) distinguishes application controls from OS/network, Chinese cryptography/HSM, centralized tamper-resistant audit, dual control and assessment prerequisites. **There is no Level 4 compliance or certification claim.** Shared HTTP defenses, bounded audit chaining and limited `SECURITY_PROFILE=hardened` startup checks do not change single-instance/non-HA restrictions; native local authentication defaults off; server requires it enabled.

The [Dockerfile](../Dockerfile) and [Compose example](../compose.yaml) provide non-root/read-only/minimal-capability settings with separate data/backup volumes. Build/runtime both use `${CoreModel:-server}`: default server forces hardened/audit and offers an isolated Init page for a completely fresh data directory; business startup still requires enabled authentication, actual HTTPS origin/independent keys and a real TLS proxy. Explicit standard or disabled audit fails. Host ports default to loopback; container local binds only internal loopback and is unreachable through published ports. Prefer native local for desktop use. No Chromium is included, so first interactive Fanqie login is unsupported in the default remote container. Compose static validation passed, but Docker Engine was unavailable: image build/run were not verified. GitHub prerelease publication is not production or compliance acceptance.


## Server first-start Init

On a completely fresh Server data directory, open `/init` (the root redirects there). Supply the owner token from `NOVEL_INIT_TOKEN` or the private `DATA_DIR/.init-token` file. Docker environment settings are detected automatically: public values are prefilled, secrets show configured status only, and missing fields remain blank with prompts. Complete only the selected SMS provider and create the first super administrator. Save, manually restart, then refresh to enter normal authenticated mode. Existing installations retain the offline CLI path. Init does not mount business APIs or access the Docker socket. See [deployment instructions](../docs/en/deployment-modes.md).

## Super novel workflow

Choose the optional super novel preset when creating a novel workflow. Existing graphs and the default three-stage chapter template remain unchanged. The expanded chain is world import → context retrieval → outline → conflict → foreshadow → chapter planning → prose generation → consistency review. The first two stages assemble local project material/canonical earlier chapters without model calls; the remaining authoring stages use configured models and add cost. Explicit node asset selections restrict setting inputs. Future chapters and unadopted candidates must not become established historical facts.

Prepare settings and canonical chapters, create the preset, then inspect assets, models and prompts. Import is execution input, not an asset/manuscript mutation. Context has finite size limits, not unlimited memory. Editing earlier manuscripts still invalidates dependent outputs. Demo or partial execution does not bypass review, adoption revisions or publication approval.

## Personal models and global API keys

Personal models and API keys are isolated per user. Administrators and super administrators manage shared models under **Administration → Global API Keys**. Users can view and select available shared models in settings, workflows, and chapter analysis, but cannot read key values or edit or delete shared entries. A node that follows the default uses the current user’s selection, not an automatic shared credential. If the shared model is disabled or revoked, explicitly choose another model; there is no silent fallback. See the [user guide](../docs/en/user-guide.md) and [role matrix](../docs/en/roles-permissions.md).

## Documentation

Use the [English documentation index](../docs/en/README.md) for all guides, package/component references and historical reports. Chinese-first guides now have maintained English counterparts; already-English technical references are kept canonical rather than duplicated:

- [Complete user guide](../docs/en/user-guide.md): setup, chapters, authentication, publication queues, and maintenance.
- [Fanqie integration](../docs/en/fanqie-integration.md): supported operations and troubleshooting.
- [Services and tenant boundaries](../docs/en/services.md).
- [Roles and permissions](../docs/en/roles-permissions.md).
- [SQLconnect and storage profiles](../docs/sqlconnect.md).
- [Theme extensions](../public/themes/README_en.md).
- [Feature completion and acceptance record](../docs/en/acceptance-checklist.md).
- [File admission and safety](../docs/en/file-sandbox.md).
- [Platforms and MV3 extension](../docs/en/platform-extension.md).
- [English unreleased changelog summary](../CHANGELOG.md#english-unreleased-summary).

## Main features

### Projects, workflows, and writing

- `/workflow`: create and switch independent chapter, worldbuilding, character, or blank workflows. Arrange nodes in layered, horizontal, vertical, or grid layouts without changing execution semantics.
- `/assets`: manage worldbuilding, characters, plot, and chapter reference material. Worldbuilding workflows save setting text, not novel chapters. `/assets/knowledge` is a separate knowledge-fact page for character/relationship/timeline/foreshadow/fact records, tags and chapter links. Unsaved knowledge changes require confirmation before replacing the editor, creating a new entry, leaving in-app or switching projects; refresh/close uses the browser warning, not autosave.
- The node picker offers grid, list and detailed-menu views, remembered in same-origin browser localStorage as `novel-agent.node-picker.view`. Invalid/unavailable storage defaults to grid; presentation does not change the graph or concurrency.
- `/chapters`: edit, generate, compare, and export chapters. Manually add one chapter or import TXT as UTF-8 or GB18030/GBK; limits are 2,000,000 bytes per file and 200,000 characters per chapter. Existing chapter numbers are not overwritten. Saving locally does not upload or submit anything remotely.
- New chapter workflows use **planning → prose generation → consistency review**, normally three model calls per chapter (excluding failures/repairs/custom nodes), without rewriting saved graphs/prompts. Production node concurrency is 1–8, default 1: independent safe branches may overlap, but linear dependencies, writer/review barriers and chapter commits remain sequential. Optional conflict, twist, climax and foreshadow nodes are author-selected additions, not mandatory default stages.
- Workflow nodes can follow the current user’s default or select a model explicitly. Missing, disabled, or deleted explicit models require configuration repair rather than a silent fallback. Character nodes support templates and a count of 1–100.
- Manual regeneration produces a candidate that must be adopted explicitly. Automatic mode may adopt the result only after review, hard validation, and original-version checks; failure stops the batch and preserves recovery material.

### Auxiliary interactions and asset downloads

Multi-select assets and download one ZIP with independent world-stage folders (including empty groups) and an ungrouped folder; images are safely reconstructed as PNG. Clearing library filters returns focus to search without resetting sort. Confirmations initially focus Cancel and support Tab cycling and Escape cancellation. TXT imports confirm before replacing unsaved prose; knowledge reads distinguish failures from successful empty results and preserve editor drafts on retry. See the [user guide](../docs/en/user-guide.md).

### Analysis, review and project management

- **Chapter analysis:** explicitly choose a live model and request a chapter-number range or the latest N saved chapters. Reports persist independently for repeated reading, without changing manuscripts, history or candidates, or publishing anything. Reopening a report does not call the model. See [chapter analysis](../docs/en/chapter-analysis.md).
- **Project deletion:** library cards delete the specified project without first activating it. Last-project, running-workflow and platform-busy safeguards remain. When the server permits it, a separately confirmed local-only deletion can preserve unknown platform records and duplicate-prevention evidence; it neither deletes remote content nor clears uncertainty or permits resending. See [platform guidance](../docs/en/fanqie-integration.md).
- **Usage, review and continuity:** [Token statistics](../docs/en/token-usage.md) are admin/superadmin-only (strict local administration still applies without auth). The review workbench collapses and supports full-length reading. Editing/restoring a canonical chapter invalidates generation contexts for that chapter onward, requiring relevant upstream dependencies to be regenerated; later manuscripts are not automatically rewritten.
- **Language and time:** fixed interface copy covers authoring, accounts, platforms and administration; user text, names, prompts, model output and unknown diagnostics remain unchanged. Timestamp display is fixed UTC+8 without changing API/storage timestamps. Application logs default to Asia/Shanghai; `LOG_TIME_ZONE` accepts a valid IANA zone. Usage date buckets remain UTC-based.

Feature availability does not establish live-model, platform, database or other external-service acceptance.

### World stages and chapter management

- **World stages:** create, rename and filter groups for worldbuilding text, uploaded references and map images; move records between a stage and Ungrouped. Existing assets remain ungrouped. Grouping organizes the library only: it does not filter generation context, and an empty node asset selection still references all assets. Choose explicit node references to limit context. Only empty stages can be deleted.
- **Chapter paging and bulk deletion:** choose 20 / 50 / 100 chapters per page. Bulk mode defaults off, requires its explicit button, and resets on project switch/unmount. Select-all affects the current page only; explicitly selected chapters remain selected across pages with a total count, never an implicit whole-project selection. Selections pin revisions. Save or discard unsaved drafts for every selected chapter, including cached drafts, before deleting. The server atomically checks permissions, running state and all revisions; stale items reject the whole batch without partial deletion. Each batch permits at most 500 chapters. Deletion removes local canonical chapters and their embedded history, invalidates related workflow output, and preserves the chapter-number high-water mark: survivors are not renumbered and deleted numbers are not automatically reused. It never deletes remote platform text or withdraws in-flight remote requests.
- **Shell and workflow families:** mode/account status sits below the sidebar logo; the permission-gated administration entry sits below the guide. Language is left of the theme control in the top bar. Creation buttons and dialogs match the current novel/character/worldbuilding family (创建小说流 / 创建人物流 / 创建世界观流), preserving matching templates and active family selections. Shared dialogs animate entry, exit and resize, respecting reduced motion while retaining focus, busy-state and dirty-edit safeguards.

### Platform state and automatic verification

An explicitly selected account may reuse its login window still owned by this backend; new connections remain separate and restart never adopts orphaned browsers. Idle polling/focus synchronization reads local connections, receipts and queue records only, not remote works, reconciliation or writes. Author identity readiness is separate from works-list readiness: require independent list-loading evidence; failure/incomplete loading is not an empty list.

Automatic verification requires explicit `autoApprove:true` in a newly prepared immutable preview; approving an old manual preview does not enable it retroactively. An execution exception with a durably pinned exact chapter ID permits at most one read-only reconciliation under the original account lock. Author, book, volume, historical title, full text/paragraphs and required review receipt must match; only persisted proof permits continuing queued chapters. Never retry the failed write. Missing IDs or unproven results remain unknown for manual exact-ID, read-only handling from the chapter's official edit link. Manual reconciliation still pauses remaining work pending explicit resumption. CAPTCHA and unknown dialogs remain manual. See [Fanqie integration](../docs/en/fanqie-integration.md).

### Models

`/settings` provides multiple model profiles and supports Chat Completions, Responses API, and Anthropic Messages. Configure a valid base URL, model ID, and API key before live generation. Demo mode produces fixed templates and is not a measure of model quality. Existing model profiles are not reset to demo on every restart. Model API keys are encrypted, never returned to the browser, and not embedded in project content; endpoints targeting local, private-network, or cloud metadata addresses are blocked.

### Fanqie publication

The integration uses Playwright against the author website, not an official Fanqie API. Create the remote book and volumes in the official dashboard first. In `/platforms`, follow **verify account → bind book → select chapters → preview and approve → check results**. Login, passwords, QR codes, and CAPTCHA remain manual; do not paste cookies or tokens into the app.

The queue supports draft creation, exact draft reuse or same-ID overwrite, read-back verification, and review submission, with 1–50 chapters per batch. Review submission requires an explicit AI-use declaration. **Submitted for review does not mean approved or publicly published.** Risk controls, extra declarations, and unknown confirmation pages require manual handling.

Local auto-approval is off by default and is a per-project browser preference. Workflow publication continuation is a separate persistent workflow setting: select the exact account binding, volume, draft/review action, and required AI declaration. Only a successful complete live workflow with validated, saved chapters can continue automatically; demo, single-node, failed, canceled, conflicting, and incomplete runs do not upload. Neither setting disables account, content, version, or idempotency checks.

For unknown remote results, use read-only reconciliation, not blind retries. An exact remote chapter ID may be supplied from that chapter's official edit link; the account, book, volume, title, full text, and any review receipt must match. Unproven results remain unknown. Restart does not replay publication operations. Hiding local history does not remove server-side duplicate protection; the separate advanced backup-and-clear action can permit duplicate uploads and must be used with care.

A fixed, securely supplied `PLATFORM_SECRETS_KEY` is required to retain encrypted platform sessions across backend restarts. Without it, sessions remain in memory. Saved sessions can still expire and require manual login; the app does not invent a token-refresh API.

### Export and temporary reading

Export saved canonical chapters as Markdown, DOCX, or EPUB. Unsaved editor text and unadopted candidates are excluded. PDF uses a dedicated browser print view / Save as PDF, not server-side PDF generation; check fonts and pagination manually.

Temporary DOCX reading accepts a single file up to 8 MiB; legacy `.doc` must be converted to DOCX first. Copies remain only in backend memory for 30 minutes and disappear on restart; they are not imported into chapters or uploaded to a third party. Limits include 10 documents per project, 64 documents / 64 MiB per process, and two concurrent conversions. DOCX content is sanitized and resource-limited. **PDF uploads are currently rejected** because reliable PDF content reconstruction is unavailable; header/trailer checks do not admit original files. OCR and text extraction are unavailable. Browser print / Save as PDF export remains supported. See [document-module boundaries](../packages/server/src/features/documents/README.md) and [file safety boundaries](../docs/文件沙箱.md).

## Interface language and account settings

The default locale is Simplified Chinese (`zh-CN`). Use the top-bar **LanguageSwitcher**, left of the theme control, to select English (`en`). The choice is stored in the current browser's localStorage under `novel-locale`, not synchronized as an account preference. Frontend translations live in `packages/web/src/locals/`.

Fixed interface copy now spans authoring, chapters, platforms, accounts and administration. User-authored names, manuscripts, prompts, model output and unknown backend diagnostics remain unchanged; Chinese user content in English mode is not a translation failure. This is not a promise that every external message is localized. See the [localization boundaries](../packages/web/src/locals/README.md).

In administration, open **System and security → Account feature configuration** (AccountAdminSettings). Registration, email verification, password recovery, and MFA appear as grouped switches with descriptions and an enabled count. The separate OIDC switch has expandable connection/secret details. Switch cards and OIDC fields use a responsive two-column grid on wide screens and one column on narrow screens. Changes require **Save configuration**; blank client-secret input preserves the stored secret, which is never returned in plaintext. These settings do not enable the independent authentication master switch.

Themes include light, dark, system-following, and blue/pink/white. The separate theme menu is next to the language menu and supports keyboard selection; theme choice is browser-local. Blue/pink/white uses a soft full-page gradient with white reading cards, high-contrast dark blue/pink controls and visible keyboard focus. The menu can reload the independent CSS registry. Failed loads preserve the current theme, with a light fallback on first load; custom images and other themes are not recolored. See the [English theme extension guide](../public/themes/README_en.md).

## Optional authentication and account capabilities

Native local authentication and optional registration, email verification, recovery, OIDC, MFA and Turnstile default off. Server requires enabled authentication before business startup; a completely fresh Server data directory may use the isolated Init page. Stop the service and back up data before local administrative CLI changes. Supply `NOVEL_BOOTSTRAP_PASSWORD` securely through the environment (local: at least 12 characters; server: at least 15 Unicode characters; at most 1024 bytes); never put a real password in command arguments, documentation, logs, or Git:

```powershell
npm run admin -- bootstrap-admin --username admin --confirm
npm run admin -- enable-auth --owner <UUID> --confirm
```

The first command creates the initial super administrator locally, without opening a bootstrap endpoint in the normal business router; it does not enable authentication. Use its returned `ownerId` UUID explicitly when assigning existing data and enabling authentication. First login never automatically takes ownership of old data. `enable-auth --no-legacy --confirm` is only for a new directory without legacy business data/assets or SQL activation. Restart after changes. For custom data directories, pass `--data-dir <PATH>` explicitly; do not assume the admin CLI uses `DATA_DIR` or loads `.env`.

When authentication is off, administrative access requires a real loopback socket and local Host/Origin checks, plus administrative CSRF for writes. Local has no LAN direct access; server requires authentication. When enabled, access follows role/module permissions: super administrator, administrator, operations administrator, and writer are distinct roles, not a simple inherited privilege hierarchy. See [exact permissions and legacy-role compatibility](../docs/roles-permissions.md).

New server credentials require at least 15 Unicode characters (at most 1024 bytes), reject limited-common-blocklist/low-character-diversity/account-name-derived passwords and current-password reuse; existing credentials are not retroactively invalidated. Sessions are issued after authentication, including enrolled MFA when configured; server retains at most 5 active sessions per user, revoking the session with the earliest expiresAt on overflow. Local retains its existing policy.

Optional account extensions require explicit configuration:

- SMTP is enabled only with `NOVEL_SMTP_ENABLED=true` and securely supplied `NOVEL_SMTP_HOST`, `NOVEL_SMTP_USER`, `NOVEL_SMTP_PASSWORD`, and `NOVEL_SMTP_FROM`. Port defaults to 587, or 465 with `NOVEL_SMTP_SECURE=true`. TLS certificate validation remains on; explicitly enabled but incomplete configuration fails startup.
- Public registration creates only a normal user after mandatory email confirmation, without automatically logging in. Single-use mail tokens expire after 15 minutes. Password recovery revokes sessions but does not remove MFA. Never share completion links or screenshots containing tokens.
- OIDC requires explicit issuer, clientId, authorization/token/JWKS endpoints, HTTPS redirect URI, and optional clientSecret. The callback is `/api/auth/account/oidc/callback`. The provider must support authorization code + PKCE S256; state, nonce, JWKS signature, and exact issuer/audience checks apply. An administrator must map the exact issuer + subject to an existing user separately. There is no email-based auto-linking or automatic registration.
- MFA uses TOTP and 10 one-time recovery codes shown only once. A business session is issued only after the second factor. Used counters/codes cannot be replayed; enabling/removing MFA revokes old sessions, and a bound factor cannot be bypassed by disabling the global MFA switch.
- Turnstile requires real site/secret keys, matching action/hostname, and successful server-side online verification. It is not a substitute for deployment security.

For mail links and OIDC, provide your own TLS reverse proxy and set `NOVEL_TRUSTED_PUBLIC_ORIGIN=https://novel.example.com` to your real single HTTPS origin (no credentials, path, query, fragment, or wildcard). Preserve the browser Host including a non-default port, clear untrusted forwarding headers, and prevent external direct access to the backend. The service does not trust `X-Forwarded-*` or provide TLS itself. This setting enables Secure authentication cookies: use the HTTPS entry, align account `publicOrigin` and OIDC `redirectUri`, and do not continue HTTP login. It neither enables authentication nor relaxes local administration checks.

Real SMTP, OIDC providers, Turnstile, and HTTPS/cookie/proxy deployments still require independent acceptance testing. Do not downgrade to an older schema after configuring account extensions without a migration plan. See [authentication configuration](../packages/server/src/features/auth/README.md).

## Data, SQL migration, and backup

### Storage and security boundaries

Local JSON in `data/` is the default. SQL activation moves supported business documents and canonical project/chapter/asset/workflow entities to the configured v3 profiles; uploads, model/platform credentials, encryption keys, and browser profiles remain local. Do not commit data or secrets.

- Model API keys are encrypted, but SQLconnect database passwords in `sqlconnect.json` are **plaintext**. Protect OS accounts, directories, Windows ACLs, and backups.
- Local `auth.key` is created/tightened to `0600`; Windows ACLs still require separate configuration. Keep required encryption keys safe.
- Business writes require tenant-bound `X-Platform-CSRF`; authenticated mode additionally requires a valid session and `X-CSRF-Token`. Login does not remove existing origin/private-network HTTP restrictions.
- Only one instance may use a data directory. SQL locks/CAS do not provide distributed runtime leases. The single-instance control plane coordinates verified platform-account locks across tenants, but cannot coordinate other hosts, official dashboards, or other apps.
- v3 workers reuse connection pools and acknowledge actual COMMIT. Ordinary storage admission is per owner; snapshots/import/migration are exclusive. Same-tenant synchronous waits and authentication-control-plane SQL can still block within bounds. At most 32 tenant runtimes are supported; this is not a multi-instance deployment promise.

### Explicit v3 migration

SQLconnect connection testing and reserved-table initialization do **not** migrate business data or enable authentication. Configure trusted `storage-profiles.json` profiles and owner mappings, create the target database yourself, and stop every runtime sharing the target. See [profile configuration](../docs/sqlconnect.md#v3-storage-profiles).

```powershell
npm run maintenance -- migrate-all --owner <UUID> --destination <EXTERNAL_BACKUP> --confirm
```

The owner must be explicit. The backup destination must be outside the data directory and not already exist. The command locks, creates a complete application backup, validates all tenant mappings, imports into empty targets, verifies read-back, and activates storage; it is not an online automatic switch. For custom directories add `--data-dir <PATH>`. The maintenance CLI loads root `.env`, but `DATA_DIR` does not replace the explicit directory argument. Activated SQL failures fail closed rather than falling back to stale JSON; connection maintenance is offline.

MySQL, PostgreSQL, and SQL Server adapters exist, but **MySQL/SQL Server have only simulated validation**. Real PostgreSQL v2 acceptance does not prove v3 compatibility; v3 live acceptance remains outstanding. The old `npm run admin -- migrate-sql --owner <UUID> --confirm` is legacy single-owner PostgreSQL v2, not the v3 migration. Existing SQL activation is not an in-place upgrade path; do not delete activation manifests to force migration. See [migration procedure](../docs/使用手册.md#全量迁移到-v3-关系存储).

### Backup and restore

Administration can queue full-application backups, integrity checks by managed backup ID, and offline restore plans. Backup temporarily blocks and drains **all tenants and the control plane**, closes workers/browsers, snapshots under a quiescence barrier, then resumes admission; it fails if safe draining cannot be achieved. Progress is by stage, not bytes. Queue/history/artifact defaults are 8/100/20; restart interruptions are not retried automatically. Managed backups are sensitive and stored outside the data directory (normally `.data-managed-backups`), without browser downloads or arbitrary path input.

Actual restore and migration remain offline CLI operations:

```powershell
npm run maintenance -- backup --destination <PATH> --confirm
# Local-only backup: no database-config needed
npm run maintenance -- restore --source <PATH> --data-dir <NEW> --confirm
# SQL backup: explicitly supply trusted target profiles
npm run maintenance -- restore --source <PATH> --database-config <EXPLICIT_TARGET_PROFILES> --data-dir <NEW> --confirm
```

Stop all relevant runtimes first. Backups contain the safe local tree, binaries/empty directories, and application repository owners/documents/entities/revisions/receipts across configured v3 profiles; **not a full database dump**. Locks, temporary files, old admin-backups, and maintenance artifacts are excluded. Environment-only `MODEL_SECRETS_KEY` / `PLATFORM_SECRETS_KEY` are not included: preserve them independently. Legacy version-1 SQL activation is unsupported by this backup tool and requires a separate `pg_dump` plus local-directory/key backup.

Restore rejects nonempty local/application-database targets by default and uses explicit target profiles, not source addresses from the backup. File rollback copies do not guarantee atomic cross-database rollback. A failure journal `.maintenance-journal.json` blocks startup until an operator safely reconciles persistent state; do not just delete it and retry. Restore revokes authentication sessions and does not replay remote publication. Integrity checks and restore plans do not prove decryptability, business correctness, or database compatibility. See [full backup/restore boundaries](../docs/使用手册.md#全量应用备份与恢复).

## Verification

```powershell
npm run typecheck
npm test
npm run build
```

Tests use temporary directories and local stubs, not real models or platform accounts. After building, `npm run smoke`, `npm run smoke:auth`, and `node scripts/smoke-administration.mjs` provide browser checks of their documented local flows; they do not prove real database, Cloudflare, SMTP/OIDC, or platform publication acceptance.

Real database scripts require explicit safe environment configuration and can write test data/create databases. Read the [Chinese validation notes](README_zhCN.md#验证) before running them. The [storage benchmark report](../scripts/benchmark-storage-report.md) is **SIMULATED** admission testing without real SQL/network/disk I/O, not a production database performance claim.

## Repository layout

The npm workspaces are `space.syjx.agent.novel.web` and `space.syjx.agent.novel.server`. Existing root commands remain supported.

```text
packages/web/src/app/             Pages and route assembly
packages/web/src/components/      Feature-organized UI components
packages/web/src/hooks/           Writing/workflow/platform logic
packages/web/src/locals/          Partial frontend localization
packages/web/src/services/        Browser API clients
packages/server/src/core/         HTTP, assembly, locking, tenancy
packages/server/src/features/     Business services and tests
packages/server/src/infrastructure/ Database/storage/security
shared/                           Shared types, validation, presets
public/themes/                    Independent theme CSS/registry
scripts/                          Build resources and acceptance checks
```

See the [web package](../packages/web/README_en.md) and [server package](../packages/server/README_en.md). Builds still produce root `dist/` (web) and `build/` (server/shared), copying SQL resources automatically; the production entry is `build/packages/server/src/index.js`. Default data remains root `data/`, and root `.env` discovery is independent of the workspace command's current directory.
