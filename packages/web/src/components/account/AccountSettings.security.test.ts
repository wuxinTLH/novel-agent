import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Wiring regression only; real challenge/session semantics are covered by server tests.
const source = readFileSync(new URL('./AccountSettings.tsx', import.meta.url), 'utf8');
test('email change requests fresh current password without browser persistence', () => {
  assert.match(source, /type="password" required value={currentPassword} autoComplete="current-password"/);
  assert.ok(source.includes("request('/api/auth/account/email', 'POST', { email, currentPassword })"));
  assert.match(source, /finally\s*\{\s*setCurrentPassword\(''\)/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|document.cookie/);
});
test('email completion clears proof and invalidates the frontend session', () => {
  const start = source.indexOf("request('/api/auth/account/email/complete'");
  assert.ok(start > 0);
  const completion = source.slice(start, start + 250);
  assert.ok(completion.includes("setToken('')"));
  assert.ok(completion.includes("setCurrentPassword('')"));
  assert.ok(completion.includes('onSessionRevoked()'));
});
