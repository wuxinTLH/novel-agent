# Shared contracts

This directory contains TypeScript contracts used by the server and browser. Shared types describe the API shape; the server still enforces authorization, tenant isolation, input validation and secret redaction.

- [Model profiles](types.ts): `ModelProfile.scope` is optional for compatibility with personal profiles; `scope: "global"` identifies a read-only shared profile in business APIs. `hasKey` indicates presence only. A tenant’s active model ID can refer to a personal or eligible shared profile; it does not grant catalog write access or carry the key. See [server model settings](../packages/server/src/features/models/README.md).
- [Model runtime options](model-runtime.ts): shared bounds, estimates and preflight rules for model parameters. Actual requests and secret resolution remain server-side.
- [Permissions](permissions.ts): `models.global.manage` grants admins and superadmins control of the shared registry, not access to any tenant’s personal keys. See the [permission matrix](../docs/en/roles-permissions.md).
- [Chapter analysis](chapter-analysis.ts) and [workflow scheduling](workflow-scheduler.integration.md): model selections refer to IDs; credentials are not part of workflow graphs or analysis requests.
