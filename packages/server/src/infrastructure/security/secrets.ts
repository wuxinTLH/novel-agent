import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

type SecretEntry = { iv: string; tag: string; data: string };

// This directory is supplied by the tenant runtime and must remain trusted/private.
// Bound both allocation and parsing even if a regular file grows while being read.
const MAX_SECRET_FILE_BYTES = 8 * 1024 * 1024;
function regularFile(file: string) {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1)
    throw new Error('凭据文件必须为独立普通文件。');
  return stat;
}
function readPrivateFile(file: string, limit: number): string | undefined {
  const before = regularFile(file);
  if (!before) return undefined;
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0),
  );
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== before.dev || stat.ino !== before.ino)
      throw new Error('凭据文件在读取时发生变化。');
    if (stat.size > limit) throw new Error('凭据文件超过大小限制。');
    const buffer = Buffer.alloc(limit + 1);
    let length = 0,
      count: number;
    while (
      length < buffer.length &&
      (count = fs.readSync(fd, buffer, length, buffer.length - length, null)) > 0
    )
      length += count;
    if (length > limit) throw new Error('凭据文件超过大小限制。');
    return buffer.toString('utf8', 0, length);
  } finally {
    fs.closeSync(fd);
  }
}
function validId(id: string) {
  return id.length > 0 && id.length <= 1024 && !id.includes('\0');
}
function canonicalBase64(value: unknown, bytes?: number): value is string {
  return (
    typeof value === 'string' &&
    Buffer.from(value, 'base64').toString('base64') === value &&
    (bytes === undefined || Buffer.from(value, 'base64').length === bytes)
  );
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function parseEntries(source: string): Record<string, SecretEntry> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error('凭据文件格式无效。');
  }
  if (!record(parsed) || Object.keys(parsed).length !== 2 || parsed.version !== 1 || !record(parsed.entries))
    throw new Error('凭据文件格式或版本无效。');
  const entries: Record<string, SecretEntry> = Object.create(null);
  if (Object.keys(parsed.entries).length > 10000) throw new Error('凭据条目超过限制。');
  for (const [id, entry] of Object.entries(parsed.entries)) {
    if (
      !validId(id) ||
      !record(entry) ||
      Object.keys(entry).length !== 3 ||
      !canonicalBase64(entry.iv, 12) ||
      !canonicalBase64(entry.tag, 16) ||
      !canonicalBase64(entry.data)
    )
      throw new Error('凭据条目格式无效。');
    entries[id] = { iv: entry.iv, tag: entry.tag, data: entry.data };
  }
  return entries;
}
function writePrivateFile(file: string, source: string, createOnly = false) {
  if (Buffer.byteLength(source) > MAX_SECRET_FILE_BYTES) throw new Error('凭据文件超过大小限制。');
  regularFile(file);
  const temporary = file + '.' + crypto.randomUUID() + '.tmp';
  let fd: number | undefined;
  let owned = false;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    owned = true;
    fs.writeFileSync(fd, source, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    regularFile(file);
    // A new local key must never replace a concurrently installed key.
    if (createOnly) fs.linkSync(temporary, file);
    else {
      fs.renameSync(temporary, file); // Publication/commit point; no fallible work after this.
      owned = false;
    }
  } finally {
    try {
      if (fd !== undefined) fs.closeSync(fd);
    } finally {
      if (owned && fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }
}
function saveEntries(file: string, entries: Record<string, SecretEntry>) {
  const source = JSON.stringify({ version: 1, entries });
  if (Buffer.byteLength(source) > MAX_SECRET_FILE_BYTES) throw new Error('凭据文件超过大小限制。');
  parseEntries(source);
  writePrivateFile(file, source);
}

export class ModelSecretStore {
  private file: string;
  private keyFile: string;
  private key: Buffer;
  private entries: Record<string, SecretEntry> = {};

  constructor(dir: string) {
    this.file = path.join(dir, 'model-secrets.enc');
    this.keyFile = path.join(dir, 'model-secrets.key');
    const source = readPrivateFile(this.file, MAX_SECRET_FILE_BYTES);
    const configured = process.env.MODEL_SECRETS_KEY;
    if (configured) this.key = crypto.createHash('sha256').update(configured).digest();
    else {
      const keySource = readPrivateFile(this.keyFile, 1024);
      if (keySource !== undefined) {
        if (!canonicalBase64(keySource.trim(), 32)) throw new Error('模型密钥文件无效。');
        this.key = Buffer.from(keySource.trim(), 'base64');
      } else {
        if (source !== undefined) throw new Error('模型密钥文件缺失；原文件未修改。');
        this.key = crypto.randomBytes(32);
        writePrivateFile(this.keyFile, this.key.toString('base64'), true);
      }
    }
    if (source === undefined) return;
    this.entries = parseEntries(source);
    for (const id of Object.keys(this.entries))
      if (this.get(id) === undefined) throw new Error('模型密钥无法解密，请检查密钥；原文件未修改。');
  }

  get(id: string) {
    const entry = Object.hasOwn(this.entries, id) ? this.entries[id] : undefined;
    if (!entry) return undefined;
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, Buffer.from(entry.iv, 'base64'));
      decipher.setAAD(Buffer.from(`model:${id}`));
      decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(entry.data, 'base64')), decipher.final()]).toString(
        'utf8',
      );
    } catch {
      return undefined;
    }
  }

  set(id: string, value: string) {
    if (!value) return this.delete(id);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(`model:${id}`));
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const next = {
      ...this.entries,
      [id]: {
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        data: encrypted.toString('base64'),
      },
    };
    saveEntries(this.file, next);
    this.entries = next;
  }

  delete(id: string) {
    const existed = Object.hasOwn(this.entries, id);
    if (existed) {
      const next = { ...this.entries };
      delete next[id];
      saveEntries(this.file, next);
      this.entries = next;
    }
    return existed;
  }
}

export class SecretStore {
  private values = new Map<string, string>();
  private file: string;
  private key?: Buffer;
  private entries: Record<string, SecretEntry> = {};

  constructor(dir: string) {
    this.file = path.join(dir, 'platform-secrets.enc');
    const secret = process.env.PLATFORM_SECRETS_KEY;
    if (secret) this.key = crypto.createHash('sha256').update(secret).digest();
    const source = this.key ? readPrivateFile(this.file, MAX_SECRET_FILE_BYTES) : undefined;
    if (source !== undefined) {
      this.entries = parseEntries(source);
      for (const id of Object.keys(this.entries))
        if (this.get(id) === undefined) throw new Error('平台凭据无法解密，请检查密钥；原文件未修改。');
    }
  }

  get persistent() {
    return !!this.key;
  }
  has(id: string) {
    return this.persistent ? Object.hasOwn(this.entries, id) : this.values.has(id);
  }
  get(id: string) {
    if (!this.persistent) return this.values.get(id);
    const entry = Object.hasOwn(this.entries, id) ? this.entries[id] : undefined;
    if (!entry || !this.key) return undefined;
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, Buffer.from(entry.iv, 'base64'));
      decipher.setAAD(Buffer.from(id));
      decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(entry.data, 'base64')), decipher.final()]).toString(
        'utf8',
      );
    } catch {
      return undefined;
    }
  }
  set(id: string, value: string) {
    if (!this.persistent) {
      this.values.set(id, value);
      return;
    }
    if (!this.key) throw new Error('平台凭据密钥未配置。');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(id));
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const next = {
      ...this.entries,
      [id]: {
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        data: encrypted.toString('base64'),
      },
    };
    this.save(next);
    this.entries = next;
  }
  delete(id: string) {
    if (!this.persistent) return this.values.delete(id);
    const existed = Object.hasOwn(this.entries, id);
    if (existed) {
      const next = { ...this.entries };
      delete next[id];
      this.save(next);
      this.entries = next;
    }
    return existed;
  }
  clearMemory() {
    this.values.clear();
    this.entries = {};
    this.key?.fill(0);
    this.key = undefined;
  }
  private save(entries: Record<string, SecretEntry>) {
    saveEntries(this.file, entries);
  }
}
