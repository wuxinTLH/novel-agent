import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SecurityAuditLog } from './security-audit.js';
import { createHash } from 'node:crypto';

test('audit writes projected chained records, survives restart and rejects modified history', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
  try {
    const log = new SecurityAuditLog(dir);
    log.write({ event: 'request.accepted', requestId: 'one', method: 'POST' });
    new SecurityAuditLog(dir).write({ event: 'request.completed', status: 200 });
    const file = path.join(dir, 'security-audit.jsonl');
    const records = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.equal(records[1].previous, records[0].hash);
    assert.equal(records[1].sequence, 2);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('POST', 'EVIL'));
    assert.throws(() => new SecurityAuditLog(dir), /SECURITY_AUDIT_INTEGRITY_FAILED/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('audit rotates bounded segments, resumes last segment and poisons after write failure', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
  try {
    const log = new SecurityAuditLog(dir, 700, 2);
    for (let i = 0; i < 12; i++) log.write({ event: 'request.completed', status: 200 });
    assert.ok(fs.readdirSync(dir).length <= 3);
    new SecurityAuditLog(dir, 700, 2).write({ event: 'service.starting' });
    const file = path.join(dir, 'security-audit.jsonl');
    fs.unlinkSync(file); fs.mkdirSync(file);
    assert.throws(() => log.write({ event: 'request.accepted' }), /SECURITY_AUDIT_UNAVAILABLE/);
    fs.rmdirSync(file);
    assert.throws(() => log.write({ event: 'request.accepted' }), /SECURITY_AUDIT_UNAVAILABLE/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

function fixture(run: (dir: string, file: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
  try { run(dir, path.join(dir, 'security-audit.jsonl')); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function rotated(dir: string) {
  const log = new SecurityAuditLog(dir, 700, 3);
  for (let i = 0; i < 16; i++) log.write({ event: 'request.completed', status: 200 });
  return log;
}
function rewrite(file: string, change: (record: Record<string, unknown>) => void) {
  const records = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  change(records[0]);
  fs.writeFileSync(file, records.map(({ hash: _hash, ...payload }) => JSON.stringify({ ...payload, hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') })).join('\n') + '\n');
}
for (const attack of ['tamper', 'missing-middle', 'missing-current', 'empty-current', 'empty-middle', 'sequence', 'previous', 'oversize', 'directory', 'hardlink', 'unexpected-index']) {
  test('audit checks retained history: ' + attack, () => fixture((dir, file) => {
    rotated(dir);
    const middle = file + '.2';
    if (attack === 'tamper') fs.writeFileSync(middle, fs.readFileSync(middle, 'utf8').replace('request.completed', 'request.corrupted'));
    if (attack === 'missing-middle') fs.unlinkSync(middle);
    if (attack === 'missing-current') fs.unlinkSync(file);
    if (attack === 'empty-current') fs.writeFileSync(file, '');
    if (attack === 'empty-middle') fs.writeFileSync(middle, '');
    if (attack === 'sequence') rewrite(file, r => { r.sequence = Number(r.sequence) + 10; });
    if (attack === 'previous') rewrite(file, r => { r.previous = 'f'.repeat(64); });
    if (attack === 'oversize') fs.writeFileSync(middle, 'x'.repeat(701));
    if (attack === 'directory') { fs.unlinkSync(middle); fs.mkdirSync(middle); }
    if (attack === 'hardlink') fs.linkSync(middle, path.join(dir, 'other'));
    if (attack === 'unexpected-index') fs.renameSync(middle, file + '.04');
    assert.throws(() => new SecurityAuditLog(dir, 700, 3), /SECURITY_AUDIT_/);
  }));
}
test('audit rejects symbolic links including dangling retained links', t => fixture((dir, file) => {
  rotated(dir);
  fs.unlinkSync(file + '.2');
  try { fs.symlinkSync(path.join(dir, 'absent'), file + '.2'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EPERM') { t.skip('symlink privilege unavailable'); return; } throw error; }
  assert.throws(() => new SecurityAuditLog(dir, 700, 3), /SECURITY_AUDIT_/);
}));
for (const [maxBytes, retained] of [[0, 2], [-1, 2], [NaN, 2], [Infinity, 2], [700.5, 2], [700, 0], [700, -1], [700, 1.5], [700, Infinity], [700, NaN]]) {
  test('audit rejects invalid limits ' + maxBytes + '/' + retained, () => fixture(dir => {
    assert.throws(() => new SecurityAuditLog(dir, maxBytes, retained), /SECURITY_AUDIT_/);
  }));
}
for (const change of [
  (r: Record<string, unknown>) => { r.event = 1; },
  (r: Record<string, unknown>) => { r.extra = 'unexpected'; },
  (r: Record<string, unknown>) => { r.previous = 'invalid'; },
  (r: Record<string, unknown>) => { r.time = 'yesterday'; },
  (r: Record<string, unknown>) => { r.status = '200'; },
  (r: Record<string, unknown>) => { r.durationMs = -1; },
]) test('audit validates versionless record schema, not only its hash', () => fixture((dir, file) => {
  new SecurityAuditLog(dir).write({ event: 'test' });
  rewrite(file, change);
  assert.throws(() => new SecurityAuditLog(dir), /SECURITY_AUDIT_/);
}));
test('audit rejects records larger than a segment before writing', () => fixture((dir, file) => {
  const log = new SecurityAuditLog(dir, 100, 2);
  assert.throws(() => log.write({ event: 'test' }), /SECURITY_AUDIT_UNAVAILABLE/);
  assert.equal(fs.existsSync(file), false);
}));
test('audit rejects interrupted rotation on restart and poisons the writer', t => fixture((dir, file) => {
  const log = rotated(dir);
  const rename = fs.renameSync;
  let calls = 0;
  t.mock.method(fs, 'renameSync', (...args: Parameters<typeof fs.renameSync>) => {
    calls++;
    if (calls === 2) throw new Error('injected rotation failure');
    return rename(...args);
  });
  assert.throws(() => { for (let i = 0; i < 4; i++) log.write({ event: 'test' }); }, /SECURITY_AUDIT_UNAVAILABLE/);
  t.mock.restoreAll();
  assert.throws(() => log.write({ event: 'test' }), /SECURITY_AUDIT_UNAVAILABLE/);
  assert.throws(() => new SecurityAuditLog(dir, 700, 3), /SECURITY_AUDIT_/);
}));
test('audit accepts oldest-segment eviction and resumes exact global sequence without a version field', () => fixture((dir, file) => {
  rotated(dir);
  const before = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1)!);
  new SecurityAuditLog(dir, 700, 3).write({ event: 'restart' });
  const after = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1)!);
  assert.equal(after.sequence, before.sequence + 1);
  assert.equal(after.previous, before.hash);
  assert.equal('version' in after, false);
  const oldest = JSON.parse(fs.readFileSync(file + '.3', 'utf8').split('\n')[0]);
  assert.ok(oldest.sequence > 1);
}));
for (const change of ['sequence', 'previous']) test('audit checks single-record current boundary: ' + change, () => fixture((dir, file) => {
  rotated(dir);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n')[0] + '\n');
  rewrite(file, r => { if (change === 'sequence') r.sequence = Number(r.sequence) + 10; else r.previous = 'f'.repeat(64); });
  assert.throws(() => new SecurityAuditLog(dir, 700, 3), /SECURITY_AUDIT_INTEGRITY_FAILED/);
}));
for (const attack of ['unlink', 'truncate', 'replace']) test('audit poisons live writer after current ' + attack, () => fixture((dir, file) => {
  const log = new SecurityAuditLog(dir);
  log.write({ event: 'test' });
  const original = fs.readFileSync(file);
  if (attack === 'unlink') fs.unlinkSync(file);
  if (attack === 'truncate') fs.writeFileSync(file, '');
  if (attack === 'replace') { fs.renameSync(file, path.join(dir, 'moved')); fs.writeFileSync(file, original); }
  assert.throws(() => log.write({ event: 'test' }), /SECURITY_AUDIT_UNAVAILABLE/);
  if (attack === 'unlink') assert.equal(fs.existsSync(file), false);
  fs.writeFileSync(file, original);
  assert.throws(() => log.write({ event: 'test' }), /SECURITY_AUDIT_UNAVAILABLE/);
}));
for (const failure of ['create', 'partial-write']) test('audit rejects rotation interrupted at ' + failure, t => fixture((dir, file) => {
  const log = rotated(dir);
  const open = fs.openSync;
  const write = fs.writeSync;
  t.mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
    if (args[1] === 'wx' && failure === 'create') throw new Error('injected create failure');
    return open(...args);
  });
  if (failure === 'partial-write') t.mock.method(fs, 'writeSync', (fd: number, buffer: Uint8Array, offset: number, length: number) => {
    write(fd, buffer, offset, Math.min(length, 5));
    throw new Error('injected partial write');
  });
  assert.throws(() => { for (let i = 0; i < 4; i++) log.write({ event: 'test' }); }, /SECURITY_AUDIT_UNAVAILABLE/);
  t.mock.restoreAll();
  assert.throws(() => log.write({ event: 'test' }), /SECURITY_AUDIT_UNAVAILABLE/);
  assert.throws(() => new SecurityAuditLog(dir, 700, 3), /SECURITY_AUDIT_/);
}));
for (const content of ['null\n', '[]\n', '{bad json}\n', '\n', 'missing newline']) test('audit rejects malformed record framing: ' + JSON.stringify(content), () => fixture((dir, file) => {
  fs.writeFileSync(file, content);
  assert.throws(() => new SecurityAuditLog(dir), /SECURITY_AUDIT_/);
}));
test('audit rotation preflights retained hardlinks before moving any segment', () => fixture((dir, file) => {
  const log = rotated(dir);
  fs.linkSync(file + '.2', path.join(dir, 'other'));
  const before = fs.readFileSync(file + '.3', 'utf8');
  assert.throws(() => { for (let i = 0; i < 4; i++) log.write({ event: 'test' }); }, /SECURITY_AUDIT_UNAVAILABLE/);
  assert.equal(fs.readFileSync(file + '.3', 'utf8'), before);
  assert.throws(() => log.write({ event: 'test' }), /SECURITY_AUDIT_UNAVAILABLE/);
}));

test('audit resumes previously saved versionless accepted status-zero records', () => fixture((dir, file) => {
  new SecurityAuditLog(dir).write({ event: 'request.accepted', status: 200 });
  rewrite(file, r => { r.status = 0; });
  const before = JSON.parse(fs.readFileSync(file, 'utf8'));
  new SecurityAuditLog(dir).write({ event: 'request.completed', status: 200 });
  const records = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(records[1].previous, before.hash);
  assert.equal(records[1].sequence, 2);
}));
for (const event of ['request.completed', 'request.denied', 'test']) test('audit rejects status zero outside request.accepted: ' + event, () => fixture((dir, file) => {
  new SecurityAuditLog(dir).write({ event, status: 200 });
  rewrite(file, r => { r.status = 0; });
  assert.throws(() => new SecurityAuditLog(dir), /SECURITY_AUDIT_INTEGRITY_FAILED/);
  const log = new SecurityAuditLog(path.join(dir, 'fresh'));
  assert.throws(() => log.write({ event, status: 0 }), /SECURITY_AUDIT_UNAVAILABLE/);
}));
