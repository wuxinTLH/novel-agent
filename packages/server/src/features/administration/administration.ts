import express, { type Request } from 'express';
import { z } from 'zod';
import { tokenUsageLedger, usageRange } from './token-usage.js';
import { SiteAppearanceStore, appearanceHandler } from './appearance.js';
import { operationalLogs, operationalLogsHandler } from './operational-logs.js';
import { hasPermission, type Permission } from '../../../../../shared/permissions.js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { AuthService } from '../auth/auth.js';
import { createGlobalModelRegistry } from '../models/global-models.js';
import { createOnlineMaintenanceRouter, type OnlineMaintenanceManager } from './online-maintenance.js';
import {
  readStorageManifest,
  readStorageProfiles,
  writeStorageProfiles,
} from '../../infrastructure/storage/storage-config.js';

function loopback(value: string | undefined): boolean {
  return value === '127.0.0.1' || value === '::1' || value === '::ffff:127.0.0.1';
}
function localHost(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}
/** Neither forwarded headers nor a LAN client can confer local administrator authority. */
export function isLocalAdministrator(req: Request): boolean {
  return (
    loopback(req.socket.remoteAddress) &&
    localHost(`http://${req.get('host') || ''}`) &&
    (!req.get('origin') || localHost(req.get('origin')!)) &&
    req.get('sec-fetch-site') !== 'cross-site'
  );
}
export function createAdministrationRouter(options: {
  dir: string;
  auth: AuthService;
  tenantCount?: () => number;
  onlineMaintenance?: OnlineMaintenanceManager;
  appearance?: SiteAppearanceStore;
  globalModels?: Pick<ReturnType<typeof createGlobalModelRegistry>, 'list' | 'save' | 'delete'>;
}) {
  const router = express.Router();
  const token = randomBytes(32).toString('hex');
  const local = (req: Request) => !options.auth.enabled && isLocalAdministrator(req);
  const equalToken = (req: Request) => {
    const supplied = req.get('x-admin-csrf') || '';
    const left = Buffer.from(supplied),
      right = Buffer.from(token);
    return left.length === right.length && timingSafeEqual(left, right);
  };
  const permitted = (req: Request, permission: Permission) =>
    options.auth.enabled ? hasPermission(options.auth.session(req)?.user.role, permission) : local(req);
  const authorized = (req: Request) =>
    permitted(req, 'admin.access') &&
    (options.auth.enabled ? options.auth.requireCsrf(req) : equalToken(req));
  router.use(express.json({ limit: '1mb' }));
  router.get('/session', (req, res) => {
    if (local(req)) return res.json({ available: true, mode: 'local', csrfToken: token });
    if (options.auth.enabled && permitted(req, 'admin.access'))
      return res.json({ available: true, mode: 'authenticated' });
    res
      .status(403)
      .json({ code: 'ADMIN_FORBIDDEN', error: '管理员入口仅限本机管理模式或具有管理权限的已登录账号。' });
  });
  router.use((req, res, next) => {
    const read = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const allowed =
      permitted(req, 'admin.access') &&
      (read || (options.auth.enabled ? options.auth.requireCsrf(req) : equalToken(req)));
    if (!allowed)
      return res.status(403).json({ code: 'ADMIN_FORBIDDEN', error: '管理员权限或操作凭据无效。' });
    // Classify every management endpoint explicitly; unknown routes never inherit access.
    const route = req.path.toLowerCase().replace(/\/$/, '') || '/';
    let permission: Permission | undefined;
    if (route === '/site-appearance' && (read || req.method === 'PUT')) permission = 'appearance.manage';
    else if (route === '/logs' && read) permission = 'logs.read';
    else if (route === '/log-alerts' && (read || req.method === 'PUT')) permission = 'alerts.manage';
    else if (route === '/token-usage' && read) permission = 'usage.read';
    else if (
      (route === '/global-models' && (read || req.method === 'POST')) ||
      (/^\/global-models\/[^/]+$/.test(route) && ['PUT', 'DELETE'].includes(req.method))
    ) permission = 'models.global.manage';
    else if (route === '/status') permission = 'admin.status.read';
    else if (route === '/storage') permission = read ? 'storage.read' : 'storage.manage';
    else if (route === '/maintenance') permission = 'maintenance.commands';
    else if (route === '/online-maintenance' || (read && /^\/online-maintenance\/tasks\/[^/]+$/.test(route)))
      permission = 'maintenance.read';
    else if (req.method === 'POST' && /^\/online-maintenance\/backups\/[^/]+\/validate$/.test(route))
      permission = 'maintenance.validate';
    else if (route === '/online-maintenance/tasks' && req.method === 'POST') {
      const kinds: Record<string, Permission> = {
        backup: 'maintenance.backup',
        validate: 'maintenance.validate',
        'restore-plan': 'maintenance.restorePlan',
      };
      permission = typeof req.body?.kind === 'string' ? kinds[req.body.kind] : undefined;
    } else if (/^\/online-maintenance\/tasks\/[^/]+\/cancel$/.test(route)) permission = 'maintenance.cancel';
    else if (route.startsWith('/users')) permission = read ? 'users.read' : 'users.manage';
    else if (route.startsWith('/turnstile') || route.startsWith('/account/'))
      permission = read ? 'security.read' : 'security.manage';
    if (!permission || !permitted(req, permission))
      return res
        .status(403)
        .json({ code: 'ADMIN_PERMISSION_REQUIRED', error: '此角色没有执行该操作的权限。' });
    next();
  });
  const globalModels = options.globalModels ?? createGlobalModelRegistry(options.dir);
  const saveGlobalModel = (req: Request<{ id?: string }>, res: express.Response, status: number) => {
    try {
      return res.status(status).json(globalModels.save(req.body, req.params.id));
    } catch (error) {
      // Strict schema issues can echo caller-provided property names from a credential-bearing body.
      if (error instanceof z.ZodError)
        return res.status(400).json({ code: 'INVALID_INPUT', error: '全局模型配置无效。', retryable: false });
      throw error;
    }
  };
  router.get('/global-models', (_req, res) => res.json(globalModels.list()));
  router.post('/global-models', (req, res) => saveGlobalModel(req, res, 201));
  router.put('/global-models/:id', (req, res) => saveGlobalModel(req, res, 200));
  router.delete('/global-models/:id', (req, res) => {
    globalModels.delete(req.params.id);
    res.status(204).end();
  });
  const logs = operationalLogs(options.dir);
  router.get('/logs', operationalLogsHandler(logs, 'logs'));
  router.get('/log-alerts', operationalLogsHandler(logs, 'alerts'));
  router.put('/log-alerts', operationalLogsHandler(logs, 'update'));
  const appearance = options.appearance ?? new SiteAppearanceStore(options.dir);
  router.get('/site-appearance', appearanceHandler(appearance));
  router.put('/site-appearance', appearanceHandler(appearance, true));
  if (options.onlineMaintenance)
    router.use(
      '/online-maintenance',
      createOnlineMaintenanceRouter({
        manager: options.onlineMaintenance,
        // The preceding mandatory gate already validates administrator + write CSRF.
        authorize: (_req, _res, next) => next(),
      }),
    );
  router.get('/token-usage', (req, res) => {
    try { usageRange(req.query.from, req.query.to, req.query.model); }
    catch { return res.status(400).json({ code: 'TOKEN_USAGE_RANGE_INVALID', error: '请提供有效 UTC 日期，范围最多包含 31 天。' }); }
    try { return res.json(tokenUsageLedger(options.dir).query(req.query.from, req.query.to, req.query.model)); }
    catch { return res.status(503).json({ code: 'TOKEN_USAGE_STORAGE_UNAVAILABLE', error: 'Token 统计存储不可用。' }); }
  });
  const profiles = () => readStorageProfiles(options.dir);
  router.get('/status', (_req, res) => {
    const config = profiles();
    const manifest = readStorageManifest(options.dir);
    res.json({
      mode: options.auth.enabled ? 'authenticated' : 'local',
      authenticationEnabled: options.auth.enabled,
      configured: options.auth.managementConfigured(),
      storage: {
        backend: manifest?.backend || 'local-json',
        active: !!manifest,
        profiles:
          config?.profiles.map((p) => ({
            id: p.id,
            label: p.label,
            driver: p.connection.driver,
            database: p.connection.database,
            ownerCount: config.ownerProfiles.filter((o) => o.profileId === p.id).length,
          })) || [],
      },
      runtime: { tenantCount: options.tenantCount?.() || 0 },
      maintenance: { offlineRequired: true, onlineBackupAvailable: !!options.onlineMaintenance },
    });
  });
  router.get('/storage', (_req, res) => {
    const config = profiles();
    if (!config) return res.json({ version: 3, defaultProfileId: '', profiles: [], ownerProfiles: [] });
    res.json({
      ...config,
      profiles: config.profiles.map((p) => {
        const { password, ...connection } = p.connection;
        return { ...p, connection: { ...connection, hasPassword: !!password } };
      }),
    });
  });
  router.put('/storage', (req, res) => {
    if (readStorageManifest(options.dir))
      return res
        .status(409)
        .json({ code: 'ACTIVE_STORAGE_CONFIG_LOCKED', error: '请停服后离线修改已启用的业务数据库配置。' });
    const previous = profiles();
    const body = req.body;
    if (body && Array.isArray(body.profiles))
      for (const profile of body.profiles) {
        if (!profile || !profile.connection) continue;
        delete profile.connection.hasPassword;
        if (profile.connection.password === undefined) {
          const old = previous?.profiles.find((p) => p.id === profile.id);
          // Preserve a password only for the exact same connection identity.
          if (
            old &&
            ['driver', 'host', 'port', 'database', 'user'].every(
              (key) =>
                (old.connection as unknown as Record<string, unknown>)[key] === profile.connection[key],
            )
          )
            profile.connection.password = old.connection.password;
        }
      }
    writeStorageProfiles(options.dir, body);
    res.json({ ok: true });
  });
  router.get('/maintenance', (_req, res) =>
    res.json({
      offlineRequired: true,
      commands: [
        {
          label: '首次创建超级管理员',
          command: 'npm run admin -- bootstrap-admin --username <用户名> --confirm',
          description:
            '停服后执行；密码仅通过 NOVEL_BOOTSTRAP_PASSWORD 环境变量提供。完成后重启；不会自动开启认证。',
        },
        {
          label: '完整备份',
          command: 'npm run maintenance -- backup --destination <数据目录外的新目录> --confirm',
          description: '先停止服务；应用数据与数据库必须保持静默。备份包含敏感密钥，请限制访问。',
        },
        {
          label: '恢复到新目录',
          command: 'npm run maintenance -- restore --source <备份目录> --data-dir <空目录> --confirm',
          description: '默认仅接受空目标；数据库目标必须显式指定，不能自动连接备份中的地址。',
        },
        {
          label: '迁移全部用户',
          command:
            'npm run maintenance -- migrate-all --owner <原数据所属用户UUID> --destination <数据目录外的新备份目录> --confirm',
          description: '先完整备份；显式校验全部用户映射和数据库目标，再启用存储。',
        },
      ],
    }),
  );
  // Authenticated administrators retain normal password reauthentication semantics.
  // Only the explicitly local, authentication-off surface can use owner management authority.
  router.use(
    options.auth.enabled
      ? options.auth.router
      : options.auth.createManagementRouter((req) => {
          if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return local(req);
          return authorized(req);
        }),
  );
  return router;
}
