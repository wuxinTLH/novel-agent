# 小说创作工作台后端

中文 | [English](README_en.md)

工作区包名：`space.syjx.agent.novel.server`。源码位于 `src/`，由根工作区统一安装、启动、测试与构建。

## 生产守护入口

`npm start` 使用独立核心守护入口，开发热更新保持原样。Linux/POSIX 就绪后异常退出有界退避，Windows 因缺少后代进程约束而失败关闭、不自动重启；启动失败不重试；信号与私有 IPC 先请求核心优雅关闭，不删除数据锁或重放业务请求。完整预算与运维边界见[部署指南](../../docs/deployment-modes.md#核心进程守护)。

## 目录与责任

- `src/index.ts`：进程入口，负责环境加载、数据锁、服务装配、监听与关闭。
- `src/core/`：应用装配、HTTP 策略、功能注册及应用根目录定位。
  - `tenancy/`：用户作用域、租户应用和隔离租户 Worker；不是独立部署的服务。
- `src/infrastructure/`：被业务功能复用的技术能力。
  - `storage/`：文档存储边界、存储配置、PostgreSQL 与关系存储、同步桥和数据库 Worker。
  - `storage/sql/`：数据库初始化与迁移资源；构建时复制到对应编译输出目录。
  - `database/`：SQLconnect 连接设置、数据库探测与显式初始化入口和方言驱动。
  - `security/`：模型与平台本地加密凭据存取。
- `src/features/`：按业务责任组织，路由与对应业务逻辑、测试尽量放在一起。
  - `auth/`：认证、会话与用户身份边界。
  - `administration/`：本机管理 API、管理员 CLI、全量备份恢复与维护 CLI。
  - `projects/`：作品默认值、作品数据与迁移、项目 API 和变更操作。
  - `assets/`：资料和上传文件 API。
  - `chapters/`：章节编辑与手动创建。
  - `workflow/`：工作流 API、图结构校验和完成后的发布接续。
  - `generation/`：模型调用执行器与生成校验；`routes/` 保留独立的生成 API 模块。
  - `models/`：模型库、运行设置与模型提供者。
  - `platforms/`：平台适配、浏览器/扩展桥、会话、发布预览与持久化发布队列。

## 跨目录边界

- 前后端共享协议继续位于仓库根目录 `shared/`，不复制为两套定义。
- 根目录 `public/` 是前端静态资源源文件；根目录 `dist/` 是默认前端生产构建产物。可选 [Web 托管模块](src/core/web-hosting.ts)默认提供静态访问与 SPA fallback；API 错误与未知 API fallback 仍由 HTTP 层处理，不回退 HTML。
- 根命令 `npm run build:server` 独立构建后端、Worker 与 SQL 资源，`npm run build:web` 独立构建前端。`SERVE_WEB=false` 关闭 HTML / 主题 / SPA 托管，无需前端产物；默认 `true`，其它字符串拒绝启动。`WEB_DIST_DIR` 默认为应用根目录 `dist`，相对路径以应用根目录解析，可设可信绝对目录；有 `index.html` 才托管，勿指向数据 / 备份 / 源码目录。
- 独立静态服务器须将 `/api`、`/uploads` 同源代理到单一后端，保留 Host / Origin / Cookie / CSRF 与状态，不为业务接口开放跨源 CORS。HTTPS 需显式可信 origin；不信任转发头或放宽本机管理。见[部署指南](../../docs/使用手册.md#前后端独立构建与同源部署)。
- `.env`、默认 `data/` 及相对 `DATA_DIR` 均以工作区/部署根目录为基准，而不是进程当前目录或后端包目录；现有用户数据无需搬迁。
- 后端编译产物位于根目录 `build/packages/server/src/`；租户 Worker、数据库 Worker 与其调用模块保持相对位置。SQL 资源随构建输出复制到 `infrastructure/storage/sql/`。
- 应用根目录通过向上查找包含 `workspaces` 且名称为 `novel-agent` 的根清单定位；生产部署需保留根清单。不要仅凭当前目录推断数据位置。
- 管理与维护操作仍通过根目录命令 `npm run admin -- ...`、`npm run maintenance -- ...` 执行；目录整理不改变认证、数据格式或发布安全边界。

## 安全与模型凭据

[核心 HTTP 边界](src/core/README.md#request-admission-and-audit)在路由与审计前限制请求准入；代理后的客户端共享实际 socket 对端预算，仍须由代理独立限制流量。审计启用时，写入失败会关闭后续准入；保留段在启动时整体验证。本地哈希链不能代替独立审计见证或合规验收，见[安全加固指南](../../docs/security-hardening.md)。

[模型配置](src/features/models/README.md)区分租户私有凭据与管理员维护的共享全局目录。后者保留在 `DATA_DIR/global-models/`，即使业务使用 SQL 也须纳入全量备份；租户只能选择已启用且有密钥的共享模型，不能读出密钥或改写目录。

## 站点外观控制面

[站点外观](../../docs/site-appearance.md)由 administration 装配一个全局文件存储。公开 `GET /api/site-appearance`（含 HEAD）只返回非秘密样式；管理面 GET / PUT `/api/admin/site-appearance` 均需 `appearance.manage`（admin/superadmin），保留管理 / 会话 CSRF。严格有界样式与完整修订替换契约位于 `shared/site-appearance.ts`，不接受任意 CSS / HTML / URL。公司名称默认空，固定 © SakuraMikku 项目链接不属于可写字段。

`DATA_DIR/site-appearance.json` 即使在 SQL 模式也保留本地，是应用全局控制面而非租户业务回退。单实例 fsync / rename 持久化、409 冲突拒绝覆盖、损坏 / 写失败关闭；完整数据树备份须保留此文件，恢复仍停服。API 字段和错误码见[管理模块](src/features/administration/README.md)。项目 [MIT](../../LICENSE) 版权为 2026-2099 SakuraMikku，附[中文参考译文](../../LICENSE.zh-CN.md)。

## 运行日志时区

后端运行日志默认使用 `Asia/Shanghai`（UTC+8），时间格式为 `yyyy:mm:dd HH:mm`，不显示时区后缀。例如 `[2026:11:07 13:03] [INFO] ...`。可通过部署环境变量 `LOG_TIME_ZONE` 配置 IANA 时区，例如 `LOG_TIME_ZONE=UTC` 或 `LOG_TIME_ZONE=America/New_York`；也可在应用根目录的环境配置中设置，重启后生效。无效时区以 `LOG_TIME_ZONE_INVALID` 在监听与数据写入前拒绝启动。

此配置只影响运行日志文本，不修改全局 `TZ`、业务时间戳、统计 UTC 分桶、安全审计哈希链中的标准 ISO 时间或管理/维护 CLI 的机器可读 JSON 输出。


## 超级小说工作流

新建小说工作流可显式选择“超级小说工作流”，不替换已有图，也不改变默认三阶段章节模板。扩展链路为：世界观导入 → 上下文获取 → 大纲 → 冲突 → 伏笔 → 章节规划 → 正文生成 → 一致性审校。前两个节点在本地整理当前作品资料与正式历史章节，不调用模型；其余创作节点按显式模型配置运行，因此更完整的链路也有更高调用成本。节点关联资料可限制世界观输入；历史上下文只允许当前章之前的正式章节，候选稿与未来章节不能作为已发生事实。

先整理作品设定和正式章节，再创建扩展模板并检查节点关联资料、模型和提示词。导入是运行输入，不会改写世界观资料或正式正文；上下文受长度限制，不能承诺无限历史记忆。修改历史正文后仍需重新生成失效的依赖。演示/局部执行不等于完整真实生成，更不会绕过审校、采纳修订检查或平台预览批准。

## 工作流默认值与并发

新建章节模板仍为三个创作节点：章节规划（`plan`）→ 正文生成（`draft`，类型 `writer`）→ 一致性审校（`review`，类型 `audit`），外加系统开始/结束节点。世界观、剧情编排可独立使用；作者按需添加的可选节点不改变默认模板。

`maxParallelNodes` 接受 1–8 的整数，省略时按串行（1）运行。生成引擎将并发上限限制为 8，且仅调度依赖已就绪的节点；提高上限不会让线性图自动并行。这是源码契约说明，不代表已完成线上验收。

`CoreModel` accepts only `local` / `server` (unset: local; invalid: fail). Local binds only `127.0.0.1`; server binds `0.0.0.0`, requires enabled auth for business (fresh directories may enter isolated Init), hardened/audit, exact HTTPS origin, independent >=32-character keys and gateway off behind a same-origin real TLS proxy. See [deployment modes](../../docs/deployment-modes.md).
