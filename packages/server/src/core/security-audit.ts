import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

type AuditEvent = { event: string; requestId?: string; method?: string; status?: number; durationMs?: number; reason?: string };
const genesis = '0'.repeat(64);
const digest = /^[a-f0-9]{64}$/;

/** Local integrity evidence only: complete deletion or a valid full-chain rewrite needs an external witness. */
export class SecurityAuditLog {
  private previous = genesis;
  private sequence = 0;
  private failed = false;
  private readonly file: string;
  private current?: { dev: number; ino: number; size: number };

  constructor(private readonly directory: string, private readonly maxBytes = 8 * 1024 * 1024, private readonly retained = 8) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isSafeInteger(retained) || retained < 1) throw new Error('SECURITY_AUDIT_LIMITS_INVALID');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.checkDirectory();
    this.file = path.join(directory, 'security-audit.jsonl');
    const segments = this.segments();
    // Oldest retained segment is an untrusted boundary: eviction legitimately removes its predecessor.
    for (const index of segments.reverse()) {
      const file = index === 0 ? this.file : this.file + '.' + index;
      const stat = this.checkFile(file);
      const text = fs.readFileSync(file, 'utf8');
      if (!text.endsWith('\n')) throw new Error('SECURITY_AUDIT_INTEGRITY_FAILED');
      const lines = text.slice(0, -1).split('\n');
      for (const line of lines) {
        let record: unknown;
        try { record = JSON.parse(line); } catch { throw new Error('SECURITY_AUDIT_INTEGRITY_FAILED'); }
        this.validateRecord(record);
        const { hash, ...payload } = record;
        if ((this.sequence > 0 && (payload.sequence !== this.sequence + 1 || payload.previous !== this.previous)) ||
          (payload.sequence === 1 && payload.previous !== genesis) || this.hash(payload) !== hash) throw new Error('SECURITY_AUDIT_INTEGRITY_FAILED');
        this.previous = hash;
        this.sequence = payload.sequence;
      }
      if (index === 0) this.current = stat;
    }
  }
  private checkDirectory() {
    const stat = fs.lstatSync(this.directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('SECURITY_AUDIT_PATH_UNSAFE');
  }
  private checkFile(file: string) {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size < 1 || stat.size > this.maxBytes) throw new Error('SECURITY_AUDIT_INVALID');
    return stat;
  }
  private segments() {
    const base = path.basename(this.file);
    const indexes: number[] = [];
    for (const name of fs.readdirSync(this.directory)) {
      if (name === base) indexes.push(0);
      else if (name.startsWith(base + '.')) {
        const suffix = name.slice(base.length + 1);
        const index = Number(suffix);
        if (!/^[1-9][0-9]*$/.test(suffix) || !Number.isSafeInteger(index) || index > this.retained) throw new Error('SECURITY_AUDIT_INVALID');
        indexes.push(index);
      }
    }
    indexes.sort((a, b) => a - b);
    if (indexes.some((index, position) => index !== position)) throw new Error('SECURITY_AUDIT_INTEGRITY_FAILED');
    return indexes;
  }
  private validateRecord(record: unknown): asserts record is AuditEvent & { sequence: number; previous: string; time: string; hash: string } {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('SECURITY_AUDIT_INTEGRITY_FAILED');
    const r = record as Record<string, unknown>;
    const fields = ['sequence', 'previous', 'time', 'event', 'requestId', 'method', 'status', 'durationMs', 'reason', 'hash'];
    const bounded = (value: unknown, length: number) => typeof value === 'string' && value.length <= length;
    if (Object.keys(r).some(key => !fields.includes(key)) ||
      !Number.isSafeInteger(r.sequence) || Number(r.sequence) < 1 ||
      typeof r.previous !== 'string' || !digest.test(r.previous) || typeof r.hash !== 'string' || !digest.test(r.hash) ||
      typeof r.time !== 'string' || !Number.isFinite(Date.parse(r.time)) || new Date(r.time).toISOString() !== r.time ||
      !bounded(r.event, 64) || (r.requestId !== undefined && !bounded(r.requestId, 64)) ||
      (r.method !== undefined && !bounded(r.method, 16)) || (r.reason !== undefined && !bounded(r.reason, 64)) ||
      // The HTTP kernel uses zero only before a request has a response status.
      (r.status !== undefined && !(r.event === 'request.accepted' && r.status === 0) &&
        (!Number.isInteger(r.status) || Number(r.status) < 100 || Number(r.status) > 599)) ||
      (r.durationMs !== undefined && (typeof r.durationMs !== 'number' || !Number.isFinite(r.durationMs) || r.durationMs < 0))) throw new Error('SECURITY_AUDIT_INTEGRITY_FAILED');
  }
  private hash(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
  write(event: AuditEvent) {
    if (this.failed) throw new Error('SECURITY_AUDIT_UNAVAILABLE');
    try {
      this.checkDirectory();
      if (!Number.isSafeInteger(this.sequence + 1)) throw new Error();
      // Explicit projection: never serialize arbitrary request/user data. Keep the versionless format.
      const payload = { sequence: this.sequence + 1, previous: this.previous, time: new Date().toISOString(), event: event.event.slice(0, 64), requestId: event.requestId?.slice(0, 64), method: event.method?.slice(0, 16), status: event.status, durationMs: event.durationMs, reason: event.reason?.slice(0, 64) };
      const hash = this.hash(payload);
      this.validateRecord({ ...payload, hash });
      const bytes = Buffer.from(JSON.stringify({ ...payload, hash }) + '\n');
      if (bytes.length > this.maxBytes) throw new Error();
      // Readdir/lstat also sees dangling links; existsSync would silently miss them.
      const indexes = this.segments();
      if (this.current) {
        const st = this.checkFile(this.file);
        if (st.dev !== this.current.dev || st.ino !== this.current.ino || st.size !== this.current.size) throw new Error();
        if (st.size + bytes.length > this.maxBytes) {
          // Preflight every source/destination before any rename. Interrupted rotations are
          // not repaired on startup: gaps, missing/empty current, and broken links fail closed.
          for (const index of indexes) this.checkFile(index === 0 ? this.file : this.file + '.' + index);
          for (const i of indexes.slice().reverse()) {
            if (i > 0 && i < this.retained) fs.renameSync(this.file + '.' + i, this.file + '.' + (i + 1));
          }
          fs.renameSync(this.file, this.file + '.1');
          this.current = undefined;
        }
      } else if (indexes.length) throw new Error();
      const fd = fs.openSync(this.file, this.current ? 'a' : 'wx', 0o600);
      try {
        const st = fs.fstatSync(fd);
        if (!st.isFile() || st.nlink !== 1 || (this.current && (st.dev !== this.current.dev || st.ino !== this.current.ino || st.size !== this.current.size))) throw new Error();
        let offset = 0;
        while (offset < bytes.length) {
          const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
          if (!written) throw new Error('AUDIT_SHORT_WRITE');
          offset += written;
        }
        fs.fsyncSync(fd);
        this.current = fs.fstatSync(fd);
      } finally { fs.closeSync(fd); }
      this.previous = hash; this.sequence++;
    } catch { this.failed = true; throw new Error('SECURITY_AUDIT_UNAVAILABLE'); }
  }
}
