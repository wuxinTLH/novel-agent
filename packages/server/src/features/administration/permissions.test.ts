import test from 'node:test';
import { once } from 'node:events';
import { z } from 'zod';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AuthService } from '../auth/auth.js';
import type { OnlineMaintenanceManager } from './online-maintenance.js';
import { createAdministrationRouter } from './administration.js';
import { installHttpFallbacks } from '../../core/http.js';

test('management endpoint permission matrix denies operations high-risk requests before execution', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-role-policy-'));
  let calls = 0;
  const auth = {
    enabled: true,
    session: (req: express.Request) => ({ user: { role: req.get('x-test-role') } }),
    requireCsrf: (req: express.Request) => req.get('x-test-csrf') === 'valid',
    managementConfigured: () => true,
    router: express.Router(),
  } as unknown as AuthService;
  const manager = {
    capabilities: () => ({ backupAvailable: true }),
    list: () => [],
    create: (body: unknown) => {
      calls++;
      return body;
    },
    get: () => ({ id: 'test' }),
    cancel: () => {
      calls++;
      return {};
    },
  } as unknown as OnlineMaintenanceManager;
  const app = express();
  app.use('/api/admin', createAdministrationRouter({ dir, auth, onlineMaintenance: manager }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const request = (role: string, route: string, method = 'GET', body?: unknown, csrf = 'valid') =>
    fetch(`http://127.0.0.1:${address.port}/api/admin${route}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-test-role': role, 'x-test-csrf': csrf },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  try {
    for (const role of ['writer', 'user', 'garbage'])
      assert.equal((await request(role, '/status')).status, 403);
    for (const role of ['superadmin', 'admin', 'operations']) {
      assert.equal((await request(role, '/session')).status, 200);
      assert.equal((await request(role, '/status')).status, 200);
      assert.equal((await request(role, '/storage')).status, 200);
    }
    for (const route of ['/users', '/turnstile', '/account/config', '/maintenance', '/logs', '/log-alerts'])
      assert.equal((await request('operations', route)).status, 403);
    for (const role of ['superadmin', 'admin']) {
      assert.equal((await request(role, '/logs')).status, 200);
      assert.equal((await request(role, '/log-alerts')).status, 200);
      assert.equal((await request(role, '/log-alerts', 'PUT', {}, 'invalid')).status, 403);
    }
    for (const role of ['operations', 'writer', 'user', 'garbage']) {
      assert.equal((await request(role, '/LOGS/')).status, 403);
      assert.equal((await request(role, '/LOG-ALERTS/')).status, 403);
      assert.equal((await request(role, '/log-alerts', 'PUT', {})).status, 403);
    }
    assert.equal((await request('operations', '/storage', 'PUT', {})).status, 403);
    assert.equal(
      (await request('operations', '/online-maintenance/tasks', 'POST', { kind: 'restore-plan' })).status,
      403,
    );
    assert.equal((await request('operations', '/online-maintenance/tasks/test/cancel', 'POST')).status, 403);
    assert.equal(calls, 0);
    assert.equal(
      (await request('operations', '/online-maintenance/tasks', 'POST', { kind: 'backup' }, 'invalid'))
        .status,
      403,
    );
    for (const kind of ['backup', 'validate'])
      assert.equal((await request('operations', '/online-maintenance/tasks', 'POST', { kind })).status, 202);
    assert.equal(
      (await request('operations', '/online-maintenance/backups/test/validate', 'POST')).status,
      202,
    );
    assert.equal((await request('operations', '/online-maintenance/tasks/test')).status, 200);
    assert.equal(calls, 3);
    assert.equal((await request('admin', '/turnstile', 'PUT', {})).status, 403);
    assert.equal((await request('operations', '/unregistered')).status, 403);
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const modelPath = '/api/admin/global-models';
const fixtureKey = 'fixture-only-model-key';
const modelInput = { name: 'Fixture model', model: 'fixture-model', baseUrl: 'https://models.example.test/v1', apiKey: fixtureKey };
const publicModel = {
  id: 'global-00000000-0000-4000-8000-000000000001',
  name: modelInput.name,
  model: modelInput.model,
  baseUrl: modelInput.baseUrl,
  scope: 'global',
  protocol: 'chat-completions',
  enabled: true,
  hasKey: true,
  createdAt: '2026-01-01T00:00:00.000Z',
} as const;
const modelItemPath = modelPath + '/' + publicModel.id;
const writes = [
  ['POST', modelPath, modelInput],
  ['PUT', modelItemPath, { enabled: false }],
  ['DELETE', modelItemPath, undefined],
] as const;

async function withGlobalModelFixture(enabled: boolean, run: (fixture: {
  request: (route: string, method?: string, input?: unknown, headers?: Record<string, string>) => Promise<Response>;
  calls: unknown[][];
  failList: () => void;
}) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-global-model-role-'));
  const calls: unknown[][] = [];
  const auth = {
    enabled,
    session: (req: express.Request) => ({ user: { role: req.get('x-test-role') } }),
    requireCsrf: (req: express.Request) => req.get('x-test-csrf') === 'valid',
    router: express.Router(),
    createManagementRouter: () => express.Router(),
  } as unknown as AuthService;
  let listFails = false;
  const app = express();
  app.use('/api/admin', createAdministrationRouter({ dir, auth, globalModels: {
    list() {
      calls.push(['list']);
      if (listFails) throw new Error('internal failure with ' + fixtureKey);
      return [publicModel];
    },
    save(input, id) {
      calls.push(['save', input, id]);
      if (input && typeof input === 'object' && Object.hasOwn(input, fixtureKey)) {
        z.strictObject({}).parse(input);
      }
      return { ...publicModel, enabled: id === undefined };
    },
    delete(id) { calls.push(['delete', id]); },
  } }));
  installHttpFallbacks(app, dir, { serveWeb: false });
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const request = (route: string, method = 'GET', input?: unknown, headers?: Record<string, string>) =>
      fetch('http://127.0.0.1:' + address.port + route, {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        ...(input === undefined ? {} : { body: JSON.stringify(input) }),
      });
    await run({ request, calls, failList: () => { listFails = true; } });
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('global model routes deny unauthenticated, writer, and operations before invoking the registry', async () => {
  await withGlobalModelFixture(true, async ({ request, calls }) => {
    for (const role of ['', 'writer', 'operations']) {
      const headers = { 'x-test-role': role, 'x-test-csrf': 'valid' };
      for (const [method, route, input] of [['GET', modelPath, undefined], ...writes] as const) {
        assert.equal((await request(route, method, input, headers)).status, 403);
      }
      assert.equal((await request(modelPath.toUpperCase() + '/', 'GET', undefined, headers)).status, 403);
    }
    for (const role of ['admin', 'superadmin']) {
      const headers = { 'x-test-role': role, 'x-test-csrf': 'wrong' };
      for (const [method, route, input] of writes) {
        assert.equal((await request(route, method, input, headers)).status, 403);
      }
    }
    assert.deepEqual(calls, []);
  });
});

test('admin and superadmin CRUD return the expected status and redacted payload', async () => {
  await withGlobalModelFixture(true, async ({ request, calls, failList }) => {
    for (const role of ['admin', 'superadmin']) {
      const headers = { 'x-test-role': role, 'x-test-csrf': 'valid' };
      const list = await request(modelPath, 'GET', undefined, { 'x-test-role': role });
      assert.equal(list.status, 200);
      assert.deepEqual(await list.json(), [publicModel]);
      const created = await request(modelPath, 'POST', modelInput, headers);
      assert.equal(created.status, 201);
      assert.deepEqual(await created.json(), publicModel);
      const updated = await request(modelItemPath, 'PUT', { enabled: false }, headers);
      assert.equal(updated.status, 200);
      assert.deepEqual(await updated.json(), { ...publicModel, enabled: false });
      const deleted = await request(modelItemPath, 'DELETE', undefined, headers);
      assert.equal(deleted.status, 204);
      assert.equal(await deleted.text(), '');
    }
    const expected = [['list'], ['save', modelInput, undefined], ['save', { enabled: false }, publicModel.id], ['delete', publicModel.id]];
    assert.deepEqual(calls, [...expected, ...expected]);
    const invalid = await request(modelPath, 'POST', { [fixtureKey]: 'unexpected field' }, {
      'x-test-role': 'admin', 'x-test-csrf': 'valid',
    });
    assert.equal(invalid.status, 400);
    const invalidBody = await invalid.text();
    assert.equal(JSON.parse(invalidBody).code, 'INVALID_INPUT');
    assert.ok(!invalidBody.includes(fixtureKey));
    failList();
    const failed = await request(modelPath, 'GET', undefined, { 'x-test-role': 'admin' });
    assert.equal(failed.status, 500);
    const failure = await failed.text();
    assert.equal(JSON.parse(failure).code, 'INTERNAL_ERROR');
    assert.ok(!failure.includes(fixtureKey));
  });
});

test('auth-off global models require the existing local origin and admin CSRF checks', async () => {
  await withGlobalModelFixture(false, async ({ request, calls }) => {
    const { csrfToken } = await request('/api/admin/session').then((response) => response.json());
    const headers = { 'x-admin-csrf': csrfToken };
    assert.equal((await request(modelPath, 'GET', undefined, { origin: 'http://elsewhere.example' })).status, 403);
    for (const [method, route, input] of writes) {
      assert.equal((await request(route, method, input)).status, 403);
      assert.equal((await request(route, method, input, { ...headers, origin: 'http://elsewhere.example' })).status, 403);
    }
    assert.deepEqual(calls, []);
    assert.equal((await request(modelPath)).status, 200);
    assert.equal((await request(modelPath, 'POST', modelInput, headers)).status, 201);
    assert.deepEqual(calls, [['list'], ['save', modelInput, undefined]]);
  });
});
