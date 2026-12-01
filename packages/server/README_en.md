# Novel Writing Workbench Backend

[中文](README.md) | English

Workspace package: `space.syjx.agent.novel.server`. Source lives in `src/`; installation, development, tests and builds are coordinated by the root workspace.

## Security and model credentials

The [core HTTP boundary](src/core/README.md#request-admission-and-audit) bounds admission before routing and auditing. Clients behind one proxy share its socket-peer budget, so the proxy still needs its own traffic limits. An enabled audit sink fails closed on write failure, and startup verifies the retained segments as one chain. Local hashing is not independent audit evidence or compliance acceptance; see the [hardening guide](../../docs/en/security-hardening.md).

[Model settings](src/features/models/README.md) separate tenant-private credentials from the administrator-managed shared catalog. Keep `DATA_DIR/global-models/` in full backups even with SQL business storage. Tenants can select enabled, keyed shared models without seeing the key or editing the catalog.

## Layout and responsibilities

- `src/index.ts`: process entry, environment loading, data-directory lock, service composition, listening and shutdown.
- `src/core/`: application composition, HTTP policy, feature registration and application-root discovery.
  - `tenancy/`: user scopes, tenant applications and isolated tenant Workers; not a separately deployed service.
- `src/infrastructure/`: technical capabilities reused by features.
  - `storage/`: document-store boundaries, storage configuration, PostgreSQL and relational persistence, synchronization bridge and database Worker.
  - `storage/sql/`: initialization and migration resources, copied into the matching compiled output directory during builds.
  - `database/`: SQLconnect settings, database probes, explicit initialization entry points and dialect drivers.
  - `security/`: local encrypted credential persistence for models and platforms.
- `src/features/`: business responsibilities, with routes, implementation and tests kept together where possible.
  - `auth/`: authentication, sessions and user identity boundaries.
  - `administration/`: local management API, administrator CLI, full-application backup/restore and maintenance CLI.
  - `projects/`: defaults, project data and migrations, project APIs and mutations.
  - `assets/`: reference material and uploaded-file APIs.
  - `chapters/`: chapter editing and manual creation.
  - `workflow/`: workflow APIs, graph validation and post-completion publication continuation.
  - `generation/`: model-call execution and generation validation; `routes/` keeps the HTTP generation API separate.
  - `models/`: model library, runtime settings and providers.
  - `platforms/`: adapters, browser/extension bridges, sessions, publication previews and persistent publication queues.

## Cross-directory boundaries

- Shared frontend/backend protocols remain in root `shared/`; do not duplicate their definitions.
- Root `public/` contains frontend static sources; root `dist/` is default frontend output. The optional [web-hosting module](src/core/web-hosting.ts) provides static/SPA delivery; HTTP API errors/unknown APIs never fall back to HTML.
- Root `npm run build:server` independently builds backend/Workers/SQL resources; `npm run build:web` builds the frontend. `SERVE_WEB=false` disables HTML/themes/SPA delivery without needing frontend artifacts; default is `true`, and other strings fail startup. `WEB_DIST_DIR` defaults to application-root `dist`; relative paths resolve from that root and trusted absolute paths are supported. Hosting requires `index.html`; never select data/backups/source directories.
- A separate static server must proxy `/api` and `/uploads` on the same browser origin to one backend, preserving Host/Origin/Cookie/CSRF/status. Do not enable cross-origin business CORS. HTTPS needs explicit trusted-origin configuration; forwarding headers are not trusted and local administration stays restricted. See [deployment instructions](../../docs/en/user-guide.md#separate-builds-and-same-origin-deployment).
- `.env`, default `data/` and relative `DATA_DIR` resolve from the workspace/deployment root, not the current process directory or backend package. Existing user data does not need to move.
- Compiled backend output lives in root `build/packages/server/src/`. Tenant/database Workers retain their relative position to calling modules. SQL resources are copied to `infrastructure/storage/sql/` in that output.
- Root discovery walks upward for a manifest named `novel-agent` containing `workspaces`. Retain that root manifest in production; do not infer data paths from the current directory alone.
- Administration and maintenance still use root commands `npm run admin -- ...` and `npm run maintenance -- ...`. The layout does not change authentication, data formats or publication safety boundaries.

## Site appearance control plane

[Site appearance](../../docs/en/site-appearance.md) uses one global file store assembled by administration. Public `GET /api/site-appearance` (including HEAD) returns nonsecret appearance only. Administrative GET/PUT `/api/admin/site-appearance` both require `appearance.manage` (admin/superadmin) and retain administration/session CSRF. `shared/site-appearance.ts` defines bounded styles and complete revision-checked replacement, not arbitrary CSS/HTML/URLs. Company name defaults empty; the fixed © SakuraMikku project link is not writable.

`DATA_DIR/site-appearance.json` remains local even with SQL storage: global control-plane state, not tenant business fallback. Single-instance fsync/rename persistence rejects conflicts with 409 and fails closed on corruption/write errors. Full data-tree backups must retain this file; restore remains offline. See [administration internals](src/features/administration/README.md) for fields/errors. The [MIT license](../../LICENSE) carries 2026-2099 SakuraMikku copyright, with a [Chinese reference translation](../../LICENSE.zh-CN.md).

## Workflow defaults and concurrency

New chapter templates keep three creative nodes: planning (`plan`) → writing (`draft`, kind `writer`) → consistency review (`review`, kind `audit`), between system start/end nodes. Worldbuilding and outlining remain available separately. Optional author-added nodes do not change this default.

`maxParallelNodes` accepts integers from 1 to 8; an omitted setting runs serially (1). The generation engine bounds execution to 8 and schedules only dependency-ready nodes; a higher cap does not make a linear graph run in parallel. These are source-level contracts, not a claim of live deployment acceptance.

`CoreModel` accepts only `local` / `server` (unset: local; invalid: fail). Local binds only `127.0.0.1`; server binds `0.0.0.0`, requires enabled auth for normal business routes (a fresh directory may enter isolated Init), hardened/audit, exact HTTPS origin, independent >=32-character keys and gateway off behind a same-origin real TLS proxy. See [deployment modes](../../docs/en/deployment-modes.md).
