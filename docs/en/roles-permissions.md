# Roles and module permissions

[中文原文](../roles-permissions.md) · [English index](README.md)

## Roles and exact weights

| ID | Role | Weight |
| --- | --- | ---: |
| `superadmin` | Super administrator | 1000 |
| `operations` | Operations administrator | 100 |
| `admin` | Administrator | 99 |
| `writer` | Writer | 10 |

Weights are display/sort metadata, **not permission inheritance**. Operations having 100 does not grant administrator powers at 99. New features must declare explicit role permissions, never authorize through a weight comparison or “not writer.”

## Authorization matrix

| Permission | Superadmin | Admin | Operations | Writer |
| --- | :---: | :---: | :---: | :---: |
| `workspace.use` | ✓ | ✓ | ✓ | ✓ |
| `admin.access`, `admin.status.read` | ✓ | ✓ | ✓ | — |
| `users.read`, `users.manage` | ✓ | ✓ | — | — |
| `roles.manage` | ✓ | — | — | — |
| `storage.read` | ✓ | ✓ | ✓ | — |
| `storage.manage`, `sql.initialize` | ✓ | ✓ | — | — |
| `maintenance.read`, `maintenance.backup`, `maintenance.validate` | ✓ | ✓ | ✓ | — |
| `maintenance.restorePlan`, `maintenance.cancel`, `maintenance.commands` | ✓ | ✓ | — | — |
| `appearance.manage` (Header / Footer site appearance) | ✓ | ✓ | — | — |
| `models.global.manage` (application-wide shared model configuration) | ✓ | ✓ | — | — |
| `usage.read` (aggregate Token usage metadata only) | ✓ | ✓ | — | — |
| `logs.read`, `alerts.manage` (operational logs and alert configuration) | ✓ | ✓ | — | — |
| `security.read` | ✓ | ✓ | — | — |
| `security.manage` | ✓ | — | — | — |

Super administrators can manage known target roles. Administrators can manage writers and operations users, not peers/superadmins, and cannot assign roles. Operations/writers cannot manage users. Unknown actor, target or permission fails closed, never defaults to administrator.

## Compatibility and enforcement

Legacy `user` normalizes to `writer`, without privilege escalation. Native local authentication defaults off; server requires enabled auth before business startup; only a completely fresh Server directory may use isolated Init first (see [deployment modes](deployment-modes.md)). Existing explicit CLI activation remains; role migration neither enables it nor adds an environment switch. Unauthenticated local management keeps its socket/Host/Origin/credential/CSRF checks.

The online-maintenance component's optional `role` supports local/legacy superadmin display only when literally omitted (`undefined`). Authenticated parents must pass the verified actual role; omission is not an authentication fallback and other unknown values reject. Frontend hides unauthorized actions and rechecks submission, but the server authorizes every request independently; hidden buttons are not a security boundary.

## Site appearance and public reads

`appearance.manage` protects both administrative appearance reads and writes, for `superadmin` / `admin` only. `GET /api/site-appearance` (including HEAD) intentionally exposes nonsecret appearance, not anonymous management privileges or any relaxation of other APIs' session/tenant boundaries. Settings are application-global: operations/writers can see saved navigation appearance, but cannot manage it. See [site appearance](site-appearance.md) for fields and backup rules.

## Global model management

`models.global.manage` protects `GET /api/admin/global-models` (list), `POST` at the same path (create), and `PUT` (update) and `DELETE` (delete) at `/api/admin/global-models/:id`. Only superadmins and admins can use these management endpoints. With authentication disabled, the existing local administrator checks still apply. Writes require the applicable CSRF token in either mode. List and save responses never return plaintext API keys. This permission does not grant access to another tenant’s private model configuration.

All signed-in roles can manage personal models in their own tenant and use enabled global models with a configured key as their active model or for workflow nodes and chapter analysis. Global entries are read-only through personal model endpoints; selection neither copies the key nor changes a site-wide default. Disabling, clearing the key, or deleting an entry does not cause existing references to fall back to another model or key. Anonymous server requests cannot list or select global models.

## Maintenance boundaries

Operations may inspect status, create full-application backups and validate integrity; they cannot cancel, plan restore or use admin-only commands. Online backup covers **all tenants/control plane/configured business databases**, not a user's export. It includes secrets, needs explicit impact confirmation and temporarily pauses all tenants. Without reliable global quiescence, use stopped-service CLI.

The browser provides no artifact downloads, arbitrary filesystem paths or online restore. Integrity validation does not prove decryptability, business semantics or successful startup. Restore plans only instruct; they do not execute. Actual migration/restore requires a maintenance window, host-authorized offline CLI, external key retention, empty-target/mapping checks and journal review. Web roles/weights grant no OS/database/CLI privileges.

## Regression entry points

```sh
node node_modules/tsx/dist/cli.mjs --test shared/permissions.test.ts
```

Tests cover exact weights/matrix, legacy normalization, unknown rejection and target-role limits. The unified `node scripts/test.mjs` entry must include shared `.test.ts` discovery. These are reproducible local checks, not external security certification.
