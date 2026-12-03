# CollabMD CI 云端验证

执行日期：2026-11-30（Asia/Shanghai）。本阶段只审查和提交已有改动、验证 GitHub Actions、建立主分支质量门禁，不新增测试、业务功能或生产部署。

## 提交边界

- 前置修复提交 `e8c91a0`：记录原工作区已有的通义兼容模式、限流重试、SSE 和错误消息修复，以及相应文档配置；移除源码与既有评审文档中的真实 SMTP 后备凭据。
- 工程化提交 `367ebf1`：第一阶段已验收的 Vitest、Playwright、原有 Yjs 集成测试、隔离数据库和 Redis、锁文件、CI、最小测试端口配置及维护文档。
- 后续文档提交仅补充本阶段实际运行结果、门禁证据和 CD 方案，不修改测试或业务逻辑。
- 其他性能报告、截图、基准脚本及原有方案文档保留在工作区，不随本 PR 提交。自动生成的声明文件没有实质差异，不纳入提交。

## 敏感信息审查

使用官方 Gitleaks v8.30.1 扫描现有 Git 历史及待提交完整文件快照，报告均为脱敏结果。通用规则未发现匹配项，但额外的已知值精确检查确认，原源码与 `docs/project-review-report.md` 包含同一组真实 SMTP 账号及授权码，已清除当前版本中的对应值。没有为了通过检查添加忽略规则。

**维护者仍需在邮箱服务端撤销或轮换已暴露的 SMTP 授权码。** 删除当前文件中的凭据无法使 Git 历史中的凭据失效。本阶段不重写已发布 Git 历史，不访问邮箱后台，不修改服务器配置。

GitHub 身份由本机既有 Git Credential Manager 提供，仅在进程内用于 GitHub API；未写入仓库、环境示例、命令日志或报告。测试库、Redis、模拟 AI 均保持本机隔离配置，不使用生产 Secrets。锁文件下载 URL 不包含用户名或密码。

## 云端运行结果

正式交付 PR：[PR #4](https://github.com/hhxxccdd/md-kb/pull/4)，目标分支为 `main`，保留打开供维护者审查，未合并。提交本报告后，最新文档提交也需继续通过相同的全量 CI；最终提交及其检查结果可从 PR 的最新 `checks` 查看。

### 实际运行地址与结果

| 用途 | 提交 | 事件 | 结果 | 创建至完成耗时 | Actions |
| --- | --- | --- | --- | --- | --- |
| 工程化首次运行 | `367ebf1` | Push | 全部通过 | 3 分 33 秒 | [46346161258](https://github.com/hhxxccdd/md-kb/actions/runs/46346161258) |
| 正式 PR 首次运行 | `367ebf1` | Pull Request | 全部通过 | 3 分 20 秒 | [46346710219](https://github.com/hhxxccdd/md-kb/actions/runs/46346710219) |
| 门禁错误代码 | `a86d240` | Push | 预期失败 | 54 秒 | [46346765260](https://github.com/hhxxccdd/md-kb/actions/runs/46346765260) |
| 门禁错误代码 | `a86d240` | Pull Request | 预期失败 | 1 分钟 | [46346770499](https://github.com/hhxxccdd/md-kb/actions/runs/46346770499) |
| 门禁恢复代码 | `4201551` | Push | 全部通过 | 3 分 12 秒 | [46346998295](https://github.com/hhxxccdd/md-kb/actions/runs/46346998295) |
| 门禁恢复代码 | `4201551` | Pull Request | 全部通过 | 3 分 21 秒 | [46347004230](https://github.com/hhxxccdd/md-kb/actions/runs/46347004230) |

耗时来自 GitHub API 的 `created_at` 与 `updated_at`，包含排队、初始化及收尾。运行环境为 GitHub 的 Ubuntu runner、Node.js 24.15.0、MySQL 8.0 和 Redis 7 容器。已读取实际 job 日志，确认正常测试为前端 Vitest 32、后端 Vitest 11、已有前端回归 6、后端集成 15、Playwright 7，共 **71 项通过、0 失败**；后端计数包含 2 个父级测试。另有 **8/8 类错误注入被捕获**，不计作正常测试失败。

### 各阶段结果与耗时

以下取首次成功运行 `46346161258` 的步骤时间，所有列出的步骤均为 `success`。

| 阶段 | 耗时 | 实际结果 |
| --- | ---: | --- |
| Checkout | 2 秒 | 成功 |
| Node.js 与 npm 缓存配置 | 4 秒 | 成功 |
| 安装后端依赖 | 5 秒 | `npm ci` 成功 |
| 安装前端依赖 | 10 秒 | `npm ci` 成功 |
| 生成 Prisma Client | 1 秒 | 成功 |
| 启动隔离 MySQL / Redis | 21 秒 | 容器健康检查通过 |
| 测试库迁移 | 1 秒 | 11 个历史迁移全部执行 |
| 前后端 TypeScript 检查 | 12 秒 | 源代码、测试及配置均通过 |
| 后端 Vitest | 1 秒 | 11 项通过 |
| 前端 Vitest | 3 秒 | 32 项通过 |
| 已有前端回归 | 0 秒 | 6 项通过 |
| 后端集成 / Yjs | 10 秒 | 15 项通过 |
| Chromium 与系统依赖安装 | 19 秒 | 成功 |
| Playwright E2E | 73 秒 | 7 项通过 |
| 关键错误注入验证 | 15 秒 | 8/8 类错误被对应断言捕获 |
| 后端生产构建 | 2 秒 | 成功 |
| 前端生产构建 | 20 秒 | 成功 |
| 上传报告 | 2 秒 | 成功，保留 7 天 |
| 清理测试容器和卷 | 1 秒 | 成功 |

0 秒为 API 的秒级计时粒度，不代表跳过。总耗时还包含 job 初始化、缓存保存、checkout 收尾和步骤间开销。仓库没有已有 ESLint 配置，因此没有额外新增 lint 阶段。

### CI 失败与修复记录

正确代码首次 Push 和 PR 运行均成功，没有非预期 CI 失败，也没有为适配 Linux runner 修改工作流或降低检查标准。唯一失败来自下述门禁负向验证；修复方式为恢复被删除的真实业务代码，不修改测试或断言。

## 质量门禁

审查时仓库为公开仓库，当前账号具有管理员权限，GitHub Actions 已启用。现已通过 GitHub API 为 `main` 配置并回读验证以下规则：

- 必需状态检查为 `checks`，绑定 GitHub Actions App ID `15368`，避免其他来源同名状态冒充。
- `strict: true`，要求分支与主分支保持同步。
- `enforce_admins: true`，管理员也不能绕过必需检查。
- 要求通过 Pull Request 合并，批准人数为 0；未额外要求第二位审阅者。
- 禁止强推和删除主分支。

### 负向验证与恢复

独立分支为 `test/ci-quality-gate-20261130`，验证 PR 为 [PR #5](https://github.com/hhxxccdd/md-kb/pull/5)。该 PR 已在恢复代码并确认通过后关闭，未合并；远端验证分支保留正确代码供审计。

1. 错误提交 `a86d240b66fb81f2608dd75b55d6a4e0a14cd0bc` 仅删除 `streamAIRequest.ts` 中一行 CRLF 规范化代码，没有改 workflow、增加测试或改断言。
2. Push 与 PR 的实际运行都在 `Vitest frontend` 步骤失败。失败用例为既有的 CRLF 逐字节分片解析，报错为流在完成事件前断开；前端结果为 31 通过、1 失败。
3. 2026-11-30 11:25:01（Asia/Shanghai）读取 GitHub API，PR #5 的 `statusCheckRollup=FAILURE`、`mergeStateStatus=BLOCKED`；必需检查确为 GitHub Actions 的 `checks`，且管理员约束已启用。`mergeable=MERGEABLE` 仅表示无文本冲突，不能代替门禁状态。
4. 恢复提交 `4201551288df24f473e1fac2d000768fddd1a76a` 通过 `git revert` 恢复该行；已比较其完整文件树与正确工程化提交 `367ebf1` 一致。
5. 恢复后的 Push 与 PR 均全量通过。2026-11-30 14:35:09（Asia/Shanghai）回读得到 `statusCheckRollup=SUCCESS`、`mergeStateStatus=CLEAN`，随后关闭验证 PR。

失败运行中后续步骤按默认失败即终止而未执行；恢复后所有必要步骤实际通过，没有通过跳过用例取得成功。验证期间未尝试合并错误代码，也未合并正确代码；主分支始终为 `99013f0742965ac40d5b69903a47fca43099531d`。

脱敏的原始 API 快照、实际 job 日志及扫描报告保存在本机 `.local/phase2`（被 Git 忽略）。GitHub 上的失败、恢复成功记录和关闭的 PR 提供远端审计入口。SMTP 撤销和既有依赖漏洞处理仍是维护者后续事项；没有声称凭据已被服务端撤销，也没有执行生产发布。

## 后续 CD 实施方案

本阶段不部署。建议后续采用以下最小流程：

1. 仅对受保护 `main` 的成功 CI 发布版本制品，包含前端 `dist`、后端 `dist`、后端依赖锁文件及 Prisma schema/migrations；记录来源提交和版本。
2. 部署任务绑定 GitHub Environment，先预发布验证，再由维护者批准生产发布；生产凭据只配置在 Environment/服务器环境中，不进入制品或仓库。若使用云平台可优先接入 OIDC；已有服务器则单独配置受限部署账号和凭据。
3. 服务器按版本建立发布目录，在发布目录安装锁定的后端生产依赖、生成 Prisma Client。生产迁移独立审查并备份数据库，禁止复用 `test:db`、测试 URL 或测试 Compose。
4. 验证进程启动、登录/文档读写及 WebSocket/SSE 连通，再切换到新版本；生产反向代理需单独检查 WebSocket 转发、SSE 缓冲和超时配置。
5. 保留上一版本目录，健康检查失败则切回并重启旧版本。涉及不兼容数据库变更时，应事先准备兼容发布及数据库恢复方案。

环境、账号、路径、进程管理及代理修改需在单独的 CD 任务中确定和实施。本次没有新增部署 workflow，也没有执行服务器命令。
