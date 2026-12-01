# Security infrastructure

[Secret stores](secrets.ts) use AES-256-GCM for persisted model and platform credentials. Personal model and platform stores use the injected tenant directory; the [shared model registry](../../features/models/README.md) uses a separate `DATA_DIR/global-models/` directory. Never copy a tenant key into the shared catalog implicitly.

`MODEL_SECRETS_KEY` supplies encryption material, or the local model store uses its own `model-secrets.key`. Missing local key material with existing ciphertext, malformed stores, wrong keys and unsafe file entries fail closed without resetting the store. `PLATFORM_SECRETS_KEY` enables persistent platform credentials; without it the store is memory-only.

Persisted stores require single-link regular files, bounded reads (8 MiB per encrypted store), and a validated versioned envelope. Writes use an exclusive temporary file, fsync and rename; in-memory entries change after successful publication. This is not a transaction with model metadata, a guarantee against power loss, or protection against a host administrator. Protect data directories, OS ACLs, backups, and external keys; preserve the encrypted files and matching key material for offline recovery. See [model commit failure handling](../../features/models/README.md#commit-failure-boundary).
