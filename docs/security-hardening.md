# 服务端安全加固与等保四级目标差距

[English](en/security-hardening.md) · [项目说明](../README.md) · [权限矩阵](roles-permissions.md)

> **范围与状态：应用控制已与主实施者确认；部署与测评仍须独立验收。** 本文是面向高保障部署的应用控制与差距清单，不是正式标准逐条对照、定级报告、测评报告或认证。以等保四级为目标不等于系统达到四级；增加 HTTP 防护、Docker 或日志不能得出该结论。适用要求、系统边界和证据应由责任单位、专业人员及测评机构在实际环境中确认。本文不引用或编造标准条款原文。

本次源码核查、优先整改、明确未实现功能与责任方验收见[安全差距台账](security-gap-assessment.md)。台账与测试结果更新前，不将实施中项目视为已经通过。

## 1. 当前边界

- `CoreModel` 只接受 local/server，未设置默认 local，非法值启动失败。local 仅监听 `127.0.0.1`，无 LAN 直连，认证默认关闭；server 监听 `0.0.0.0`，正常业务必须先启用认证（全新目录仅可进入隔离 Init），强制 hardened / 审计并仅通过同源真实 HTTPS 代理访问，防火墙阻断直连。完整契约见[部署模式](deployment-modes.md)。
- 同一数据目录只允许运行一个实例；租户 Worker、SQL CAS、平台账号锁不等于跨主机分布式租约。**本方案不是高可用、双活、异地容灾或故障自动切换架构。** 不要通过增加 Compose 副本共享数据目录 / owner。
- 本轮新增共享 HTTP 应用边界、显式严格启动策略、有界审计链及容器最小权限配置。已核对实现与主实施者参数；最终测试及 Docker 实机验证结果须另行记录，不以本文代替验收证据。
- 应用测试只能证明对应临时目录 / 模拟环境中的行为，不能代替真实代理、身份提供商、数据库、容器宿主机或测评验收。

## 2. 应用控制与部署责任映射

| 控制方向       | 已有应用控制                                                                                                                       | 仍需实施 / 验证的条件与差距                                                                                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 身份鉴别       | 全新 Server 可使用隔离令牌 Init，已有实例使用本地 CLI 引导；认证显式启用，旧数据 owner 显式分配；server 工作树每次密码登录强制绑定手机号 SMS，未绑定拒绝，可选 TOTP / 预映射 OIDC；凭据变化撤销会话 | 默认 local 免登录不适合高保障部署。server SMS 不是硬件因素、实名或认证等级证明；需逐账号迁移手机号、验证供应商投递、制定独立恢复 / 管理员紧急访问及身份生命周期制度 |
| 访问控制       | 服务端逐端点角色 / 模块权限；独立租户运行时；来源和 CSRF 校验；运维角色不能任意写安全配置                                          | 四角色不是操作系统 / 数据库 / 网络设备权限体系，也不提供全面三权分立、强制访问控制或数据密级隔离。须验证所有接口、导出与维护路径的授权矩阵                                      |
| HTTP 边界      | 同源策略、请求限流、业务 no-store、CSP / 防嵌入 / nosniff 等响应头；可信 HTTPS origin 显式配置，不信任转发头                       | 本轮共享 HTTP 应用边界统一入口 / 租户头部、方法与路径检查、服务端 UUID；原始 HTTP 解析失败仍可能先被 Node 拒绝。反向代理必须保留 Host、清除外来转发头、限制请求和连接并屏蔽后端直连 |
| 数据及密钥     | 模型 / 平台凭据采用应用加密；模型出站阻止本机、私网及元数据目标；认证密钥本地保存                                                  | 当前应用加密不是国密合规证明；无已验证的国密协议栈、密码产品、HSM / KMS 接入或密钥双人管理。SQLconnect 密码仍为明文；需单独保护配置、数据库 TLS、备份和端点                     |
| 文件与隔离     | 文件准入、重构、限额、超时；缺少可靠重构时拒绝 PDF；上传路径与历史读取检查                                                         | 子进程 / Worker 不是 OS 沙箱或恶意代码检测。容器也共享宿主内核；须配置最小权限、补丁、强制访问控制、出站策略及所需检测                                                          |
| 审计追踪       | 账号 / 管理 / 发布已有业务记录；本轮提供可选的有界 SHA-256 前向链接审计（hardened 强制启用），仅记录请求元数据而非完整用户操作审计 | 本地哈希链不是签名、可信时间戳、远程见证或不可篡改存储；掌握主机和日志写权限者可重写整链。需独立集中采集、访问隔离、告警和满足实际要求的留存，不能以轮转代替归档                |
| 备份与可用性   | 全应用备份、全租户静默屏障、完整性检查；恢复 / 迁移必须停服，失败日志阻止启动                                                      | 不是完整数据库 dump；环境密钥单独保存；无跨库原子回滚承诺。须做离线恢复与密钥可解密演练、制定 RPO / RTO、容量 / 故障预案；单实例仍有停机窗口                                    |
| 安全管理与运维 | 权限分离、离线管理 CLI、受管备份目录、有限的维护任务队列                                                                           | 尚无通用双人复核 / 双人授权执行机制；界面确认不是双人控制。还需组织制度、变更审批、供应链治理、应急演练及持续审计                                                               |

详细现有行为见[认证说明](../packages/server/src/features/auth/README.md)、[服务边界](services.md)、[文件沙箱](文件沙箱.md)、[SQL 配置](sqlconnect.md)及[完整操作手册](使用手册.md)。

## 3. 部署前置条件：不能由应用代码代替

1. **系统与物理环境**：明确保护对象、数据分类、系统边界和责任人；完成机房 / 云平台安全、可信管理终端、补丁、基线、恶意代码防护和主机审计。Windows 文件模式不能代替 NTFS ACL；Linux 也须核对目录所有者与挂载权限。
2. **网络分区**：区分入口代理、应用、数据库、管理面和审计面；默认拒绝、精确放行。仅代理可到后端，数据库仅应用可达，管理面独立控制。应用 SSRF 检查不等于全主机出站防火墙；模型、SMTP、OIDC、平台浏览器等出站须单独审查。
3. **安全接入**：部署受维护的 TLS 终止、证书生命周期管理与真实 HTTPS 验收。配置 `NOVEL_TRUSTED_PUBLIC_ORIGIN` 为精确 HTTPS origin；服务自身不提供 TLS，不因配置该值自动启用认证。独立前端保持 `/api` / `/uploads` 同源。
4. **密码与秘密**：按适用密码要求选择经核验的国密 / 密码产品、协议、HSM / KMS 和密钥管理方案，评估商用密码应用安全性要求。现有 AES / SHA / TOTP 不应改名宣传成国密能力。秘密不要进入镜像、Git、命令参数或普通日志；轮换前验证旧数据解密与恢复路径。
5. **独立审计**：采集认证、权限、配置、业务高风险操作、容器、主机、代理和数据库日志；保护传输与采集身份，统一时钟，明确保留期、容量阈值、采集失败处理和告警响应。集中存储应与应用管理员权限隔离，并配置适用的不可变 / 防删除保护。
6. **组织与测评**：将开发、运维、安全审计职责及冲突权限分离；配置双人审批和受控紧急访问；形成实际配置、测试、日志与演练证据。定级、备案、建设整改及测评按实际适用要求执行，不以 README 或镜像标签替代。

## 4. 认证启用的安全顺序

全新 Server Core 数据目录另支持[独立 Init 向导](deployment-modes.md#server-core-首次启动-init)：必须持有部署初始化令牌，只识别允许的进程环境配置，不访问 Docker socket，不开放普通认证或业务路由。未配置 HTTPS 时只通过受控宿主回环 / 隧道初始化；不能把明文端口暴露到 LAN / 公网。完成后令牌失效、要求人工重启，仍执行全部正常 hardened / 审计 / 短信检查。已有账号、业务、未知文件或损坏状态不能重新引导；以下离线 CLI 流程继续用于已有实例。初始化配置包含秘密，必须与认证数据一起保护和备份。

1. 隔离网络并停止服务；备份数据、外部密钥及数据库，确认回滚 / 恢复步骤。
2. 安全注入 `NOVEL_BOOTSTRAP_PASSWORD`，执行本地 CLI；自定义数据目录必须显式传 `--data-dir`，不要假设 CLI 使用 `DATA_DIR`。

```powershell
$env:CoreModel='server' # CLI 不自动加载 .env；使引导采用服务端密码策略
npm run admin -- bootstrap-admin --username admin --phone <E164_PHONE> --data-dir <DATA_DIRECTORY> --confirm
npm run admin -- enable-auth --owner <RETURNED_OWNER_UUID> --data-dir <DATA_DIRECTORY> --confirm
# 旧用户先停服、备份，再逐个离线绑定并撤销旧会话：
npm run admin -- set-phone --username <EXISTING_USERNAME> --phone <E164_PHONE> --data-dir <DATA_DIRECTORY> --confirm
```

已有数据必须明确 owner；仅全新空目录可选择 `--no-legacy`。创建用户、设置 MFA 或配置代理均不会自动开启认证。不要把真实密码写进命令参数。

3. 配置精确 HTTPS origin、代理、防火墙与 SMS 提供商；server 缺少合规的 `NOVEL_SMS_PROVIDER=aliyun` / `tencent` 及对应凭据、签名 / 模板时拒绝启动。所选 Alibaba China Dysmsapi/2017-05-25 或 Tencent SMS v20210111 须由运营方自行申请、审核模板与签名，并在真实环境验收投递，配置校验不保证送达。配置 Turnstile 时注册、密码登录和注册 / 登录 / 绑定短信发放须服务端校验；提供站点密钥并核对代理来源与相关日志。完成后测试匿名拒绝、每次密码登录二次短信、未绑定用户拒绝、跨角色 / 租户拒绝、CSRF、会话撤销与 HTTPS Cookie。
4. 核对管理员短信登录 / 额外 TOTP；手机遗失须停服并按受控流程离线 `set-phone`，**TOTP 恢复码不能绕过短信**。服务端持久化会话采用 access 60 分钟、轮换 refresh 7 天、空闲上限 30 天，**断网 8 天后 refresh 已失效，不能离线 30 天保持登录**。客户端只对可安全重试的读取作刷新后重试，不自动重放可能已提交的写入；重新登录应显式核对原操作结果。
5. 原生 local 默认 `SECURITY_PROFILE=standard`，可显式选择 hardened；server 强制 hardened，显式 `SECURITY_PROFILE=standard` 拒绝启动。其他值启动失败。严格模式要求：认证已经启用、有效 `NOVEL_TRUSTED_PUBLIC_ORIGIN` HTTPS origin、网关关闭、`MODEL_SECRETS_KEY` 与 `PLATFORM_SECRETS_KEY` 各至少 32 字符且不同，并强制启用安全审计。32 字符检查不是熵评估；请分别生成高熵秘密。它只检查有限配置，不能证明真实代理 TLS、真实短信投递、组织级别 MFA 策略、网络隔离或合规，也不强制非 root / 只读根。

### 请求边界、超时与审计参数

共享边界在审计前使用固定 10 秒窗口：每个真实 socket 对端最多 300 次准入、全局 1000 次、最多 4096 个对端条目，不信任转发头；代理后的客户端共享同一对端预算。超限返回 429，首个拒绝及下一窗口首个请求触发上一窗口累计汇总，不逐条同步写盘，也不承诺空闲时定时刷出。异步审计最多 128 个未结算调用、超时 5 秒；失败后准入 503。该策略不替代代理连接/带宽控制或抗分布式攻击。

共享 HTTP 边界允许 `GET/HEAD/POST/PUT/PATCH/DELETE/OPTIONS`，拒绝含糊编码、路径穿越、编码斜杠 / 反斜杠及含糊请求 framing，使用服务端 UUID 而非信任客户端 request-id。默认 URL 上限 16 KiB、应用层头部预检 32 KiB / 100 个、声明 Content-Length 预检 64 MiB；后者不是实际流量计量，JSON / 上传等解析器仍有各自更紧限额，Node 原始解析器也可能更早拒绝。合法 query 值不按路径语法处理。共享响应头不代表独立静态服务器已配同等策略。

Node 服务头部接收时限 15 秒、请求接收时限 120 秒、keep-alive 5 秒、最多 100 个头、每 socket 最多 1000 个请求。请求接收超时不是长生成 / SSE 响应绝对期限；代理应独立制定连接、读写、容量和异常流量策略，不盲目缩短长任务响应时限。

`SECURITY_AUDIT` 只接受 `true` / `false`（其他显式值启动失败），local standard 未设置时关闭；`true` 显式开启，local hardened 强制启用。server 强制开启，显式 `SECURITY_AUDIT=false` 拒绝启动。日志位于数据目录下 `security-audit/security-audit.jsonl`，每段 8 MiB，保留当前段及 8 个轮转段（最多 9 个文件）。目录创建模式 `0700`、文件 `0600`，仍须核对已有权限 / Windows ACL。记录 SHA-256 前链、递增序号、时间及请求 UUID / 方法 / 状态 / 耗时 / 固定原因；不记录原始 URL、query、请求体、头部或用户身份，故不是完整的可归责业务审计。

路由准入前等待写入及 fsync；失败返回 503，不继续业务处理。完成事件写入失败不能撤销已经发生的操作或响应，但使审计对象失效，之后的业务准入失败关闭。启动验证全部保留段的格式、哈希和跨段序号/前链，拒绝缺失中段及非规范文件；运行中当前段被删除、截断或替换将使后续写入失败关闭。最老保留边界没有可信锚：全部删除、合法整链重写或移除最老段仍不能靠本地检查可靠发现，需要独立远端锚定 / 采集对照。日志仍可被主机管理员重写或删除。轮转将淘汰最旧段，必须在淘汰前独立采集 / 归档；未提供远程见证、不可抵赖、可信时间戳或内置集中采集器。

### 联系方式与模型凭据变更

手机号绑定/变更及可选邮箱变更要求当前密码。新联系方式的验证挑战绑定账号、凭据和授权状态、原联系方式及发起会话；异步返回后与提交时均重新核对。成功撤销旧会话和刷新凭据；不等同于旧联系方式审批、独立通知或硬件重验。

个人及全局供应商 API 密钥均不返回浏览器。全局条目只允许公网 HTTPS，已有密钥的条目更改地址或协议须提供不同的新密钥；留空保留原值，显式清除则条目不再可选。应用出站检查不代替网络隔离，启用共享密钥前须核验目标和数据政策，并在供应商侧设置预算、配额和独立撤销；停用不会撤回已发送请求或撤销供应商密钥。

个人模型变更先通过活动文档存储写入 `model-settings-commit.json` 的 pending 标记，再提交加密秘密与模型配置，最后标记完成。失败恢复旧内存配置并阻断该模型提供者的新模型准入；pending/损坏标记会阻止提供者初始化。秘密先私有写入并同步再发布，不代表跨文件/SQL 原子提交或掉电保证。故障时停服并保全标记、密文、解密材料和文件/SQL 行，离线核对或恢复一致备份；不得删标记、切换存储绕过或重放未知结果。见[缺口台账](security-gap-assessment.md)。

## 5. 容器运行与验证

[Dockerfile](../Dockerfile) 使用 Node 24.22.2 bookworm-slim 多阶段构建（[安全基线与升级流程](node-security.md)），以非 root `node` 用户（UID 1000）运行；不包含 Chromium。基础镜像标签不是固定摘要，正式流水线应核验并固定 digest、扫描依赖和镜像。[Compose](../compose.yaml) 配置只读根、`/tmp` tmpfs（128 MiB、noexec/nosuid/nodev）、`cap_drop: ALL`、`no-new-privileges`、PID 上限 256、内存 2 GiB、2 CPU。保留运行时默认 seccomp；项目未提供定制 syscall 白名单，宿主机仍须验证实际策略。

运行环境必须保持非 root、只读根文件系统、能力最小化、no-new-privileges，并使用宿主机实际生效的 seccomp / AppArmor / SELinux 等策略，不能使用 privileged、宿主网络或 Docker socket 挂载来绕过限制。数据、临时目录、浏览器资料及外部备份分别评估必要写权限和容量。不得把 Docker 默认 seccomp 当作项目自带专用白名单。

平台首次登录仍需后端机器上的交互式 Chromium；无桌面的容器没有自动完成这一流程的能力。若浏览器在非 root / seccomp 限制下失败，应独立评估受支持的运行环境，不能靠 `--no-sandbox`、提权或关闭整套隔离来宣称安全。

### 本机 Docker 操作与离线引导

需要可运行的 Docker Engine 与 Compose；Docker 管理权限通常可控制宿主机，不能当普通应用用户权限授予。以下命令从仓库根目录运行；主机 `127.0.0.1:3001` 映射只限制发布端口，不代替容器网络策略。

```powershell
docker compose config --quiet
docker compose build
# 首次启动之前完成离线引导；已有运行实例先停止，共用同一命名数据卷
docker compose stop
# 先通过受控方式把 NOVEL_BOOTSTRAP_PASSWORD 注入当前进程环境
docker compose run --rm --no-deps -e NOVEL_BOOTSTRAP_PASSWORD novel-agent node build/packages/server/src/features/administration/admin.js bootstrap-admin --username admin --phone <E164_PHONE> --data-dir /app/data --confirm
docker compose run --rm --no-deps novel-agent node build/packages/server/src/features/administration/admin.js enable-auth --owner <RETURNED_OWNER_UUID> --data-dir /app/data --confirm
# 完成下述真实 HTTPS / 独立密钥配置后，才首次启动
docker compose up -d
```

不要在密码参数中填写真实秘密。该镜像仅含生产依赖，不使用依赖开发工具的 `npm run admin` / `npm run maintenance`；维护入口为 `node build/packages/server/src/features/administration/maintenance-cli.js`。Docker 构建参数默认 `ARG CoreModel=server`，构建校验 local/server，镜像 `ENV CoreModel` 保存所选模式，运行时覆盖仍校验启动。Compose build arg 与运行时均使用 `${CoreModel:-server}`，默认 server 强制 hardened / 审计，拒绝显式 standard / 关闭审计；认证尚未启用或缺少前置条件会启动失败。先离线启用认证，安全配置实际 HTTPS origin、两个独立且各至少 32 字符密钥、网关关闭，再启动到保留 Host 的真实 TLS 代理之后。宿主机发布端口默认回环。**容器 local 仅绑定容器内部回环，不能通过发布端口访问；本机推荐原生 local。** 详见[部署模式](deployment-modes.md)。Compose 环境插值可能由根 `.env` 提供，保护该文件；`docker compose config`（不带 `--quiet`）可能打印展开的秘密。

默认数据卷 `/app/data`、独立备份卷 `/app/.data-managed-backups` 和 `/tmp` 可写；镜像为两个持久目录预设 UID 1000 所有权。自定义 bind mount 必须自行配置 UID / ACL 并测试，否则维护会失败，不能改成根文件系统可写来掩盖。离线维护备份目的地也须显式提供独立可写挂载，且位于数据目录外；备份含秘密、不可使用 `docker compose down -v` 删除唯一数据卷。镜像无 Chromium，默认不支持远程容器中番茄首次交互登录。

本轮检查环境仅有 Docker CLI 29.3.1，Docker Engine pipe 不存在，**未实际构建镜像或运行容器**。主实施者确认 `docker compose config --quiet` 通过；静态检查 / 应用测试不是 Node 24 容器、宿主隔离或真实 TLS 的验证。当前维护的预发布标签仍为 `v0.0.5a`，npm/package SemVer 为 `0.0.5-a`（同标签 / 资产替换已获明确授权；旧下载与校验值已过时，须重新下载并核对替换资产）；实际发布状态由发布者确认，不将预发布视为合规证明。发布资产为 `novel-agent-v0.0.5a.tar.gz`（单个归档同时含跟踪源码、本次 Web / Server 编译产物及提交 manifest）和 `SHA256SUMS.txt`，不是两个源码 / 编译归档。归档排除 node_modules、真实 `.env`、数据、凭据、Token 账本、个人截图、浏览器登录态和本地记忆。实际构建、隔离验证及资产身份校验见[当前发布验证](release-validation-v0.0.5a.md)；[旧发布验证](release-validation-v0.0.4a.md)仅为历史记录，不预先声称上传验证完成。核对新的 SHA-256 和提交 manifest 后，从解压根目录使用 Node `^22.23.4 || ^24.22.2` 执行 `npm ci --omit=dev --ignore-scripts`、`npm rebuild sharp`，再 `node build/packages/server/src/index.js`。GitHub 自动生成的源码归档不含编译产物，须另行安装开发依赖并构建。编译产物不代表已安装依赖或完成容器验收。见[更新记录](../CHANGELOG.md) / [GitHub Releases](https://github.com/wuxinTLH/novel-agent/releases)。

## 6. 交付验收清单

- [ ] 明确保护对象、适用要求、责任人及外部依赖；未作等级 / 认证声明。
- [ ] 认证已显式启用；拒绝匿名与跨角色 / 租户访问；每个账号已绑定手机号，逐次密码登录 SMS / 已启用 TOTP、手机遗失恢复流程有实测证据。
- [ ] SMS 供应商密钥 / 签名 / 模板获批并受控；真实 Alibaba / Tencent 投递及失效处理独立验收。Turnstile 已配置时逐路径验证服务端拒绝无效令牌。验证刷新轮换、7 天过期、30 天空闲上限、离线 8 天不能刷新，确认写请求无自动重放。
- [ ] 真实 HTTPS 入口、Host / Origin / CSRF / Cookie、代理限流及后端不可直连已验证。
- [ ] 非 root、只读根、能力 / seccomp、卷权限、资源限额、重启与维护目录可写性已在目标宿主机实测。
- [ ] 审计外送、链校验、轮转后归档、删除 / 重写检测、时钟与容量告警已演练；没有把本地链等同不可篡改。
- [ ] 国密 / HSM、密钥生命周期、数据库与备份加密等未满足项列入整改，不以现有应用加密冒充。
- [ ] 双人控制、主机 / 网络基线、供应链扫描和漏洞修复、完整恢复及停机预案有证据。
- [ ] 类型检查、针对性回归、完整测试与构建按实际结果记录；Docker / 真实服务 / 测评未运行的项目明确标记，GitHub 发布不改变这些边界。

本清单用于组织工程工作；勾选清单也不构成等保四级达标结论。
