# CollabMD 自动化测试与 CI

维护分支：`feat/testing-ci`。验收日期：2026-11-30（Asia/Shanghai）。本次只建立测试、隔离环境和 CI，并修复测试发现的前端 SSE CRLF 解析问题。

## 1. 改造范围与文件清单

第一阶段开始时工作区已有未提交的 AI 上游适配、SSE、Token 和说明文档改动。本次保留这些改动，在当前业务实现上增加测试；第一阶段没有提交、推送或执行生产部署。后续提交和云端 CI 验证记录见 [CI 云端验证](ci-cloud-verification.md)。

| 文件 | 修改目的 |
| --- | --- |
| `.nvmrc` | 固定验收及 CI 使用的 Node.js 24.15.0 |
| `.gitignore` | 忽略测试服务数据、验证副本、浏览器报告和覆盖率产物 |
| `compose.test.yml` | 独立的 `collabmd-tests` Compose 项目，提供 MySQL 8.0 和 Redis 7 |
| `.github/workflows/ci.yml` | Push、Pull Request 的完整检查流程 |
| `backend/package.json`、`backend/package-lock.json` | Vitest、类型检查、迁移及集成测试命令与锁文件 |
| `backend/vitest.config.mts`、`backend/tsconfig.test.json` | 后端单元测试及测试代码类型检查 |
| `backend/test/env.cjs` | 测试专用环境变量、数据库地址校验、随机 JWT 密钥 |
| `backend/test/prepare-db.cjs` | 对独立测试库执行全部历史迁移 |
| `backend/test/run-integration.cjs` | 在隔离环境中执行全部后端集成测试，透传失败退出码 |
| `backend/test/redis.test.cjs` | 验证独立 Redis 的读写、TTL 和删除 |
| `backend/test/test-doc.ts` | 将原来的 Prisma 手动演示改为调用文档服务、带断言及清理的集成测试 |
| `backend/test/collab-reconnect.test.cjs` | 保留原有全部 Yjs 断言；增加测试库校验，使 Node 加载器支持新增的 Vite 环境配置 |
| `backend/test/unit/authRefresh.test.ts` | 真实 JWT 校验及后端刷新并发去重 |
| `backend/test/unit/quality.test.ts` | 真实 AI 质量结果解析、错误及数据规范化 |
| `backend/src/app.ts` | 支持 `PORT`，默认仍为 3000，测试使用 13000 |
| `backend/src/modules/user/config.ts` | 移除原有硬编码 SMTP 后备账号和授权码，使用环境变量 |
| `frontend/package.json`、`frontend/package-lock.json` | Vitest、Playwright、Vue 测试工具及运行命令 |
| `frontend/vitest.config.ts`、`frontend/tsconfig.test.json` | 单元测试配置及源代码、测试、配置文件的类型检查 |
| `frontend/playwright.config.ts` | 自动启动模拟 AI、真实后端和生产构建预览服务 |
| `frontend/src/shared/api/origin.ts` | 通过 `VITE_API_ORIGIN` 配置测试 API 地址，默认仍为 localhost:3000 |
| `frontend/src/shared/api/request.ts` | Axios 使用统一 API 地址；既有 Token 逻辑由测试直接调用 |
| `frontend/src/features/ai/config/aiFeatures.ts` | SSE 使用统一 API 地址 |
| `frontend/src/features/collaboration/composables/useCollabSocket.ts` | WebSocket 使用同一 API 地址，支持 HTTP/HTTPS 对应的 WS/WSS |
| `frontend/src/features/ai/api/streamAIRequest.ts` | 修复 CRLF 事件分隔及跨分片换行解析 |
| `frontend/test/unit/helpers.ts` | effectScope 清理、可控 Promise、内存存储等测试夹具 |
| `frontend/test/unit/streamAIRequest.test.ts` | 流解析、取消、鉴权及异常 |
| `frontend/test/unit/aiAction.test.ts` | AI 请求生命周期及旧请求隔离 |
| `frontend/test/unit/search.test.ts` | 搜索防抖及 requestId 竞态 |
| `frontend/test/unit/authRefresh.test.ts` | 真实 Axios 拦截器的并发刷新及重放 |
| `frontend/test/unit/quality.test.ts` | 实际 remark 规则、AI 异常降级和过期结果 |
| `frontend/test/unit/acceptReview.test.ts` | 真实 Vue 编辑器组件的采纳前范围、原文校验 |
| `frontend/test/unit/reviewRange.test.ts` | 将现有选区映射断言同时纳入 Vitest |
| `frontend/test/e2e/mock-ai.mjs` | 本机 OpenAI 兼容上游，逐段输出并由测试控制完成时机 |
| `frontend/test/e2e/collabmd.spec.ts` | 登录、文档、双浏览器协同及 AI 端到端测试 |
| `frontend/test/verify-regressions.mjs` | 临时注入 8 类业务错误，确认对应断言失败，然后按原始字节恢复源码 |
| `docs/testing-and-ci.md` | 本交付记录 |

已有 `backend/test/ai-flow.test.cjs`、`frontend/test/streamAIRequest.test.cjs` 和 `frontend/test/aiReviewRange.test.mjs` 继续执行，未删除或弱化断言。README、AI 模块中其他预先存在的修改不计为本次新增改动。

## 2. 测试用例与设计目的

单元测试直接导入业务模块。仅在网络、数据库、路由跳转等边界模拟依赖；没有复制被测业务算法。采纳测试挂载真实 `MyMdEditor.vue`，只替代第三方编辑器外壳，使用真实 CodeMirror `EditorState` 检查替换后的正文。

### 前端 Vitest：32 项

| 测试文件 | 用例与目的 | 数量 |
| --- | --- | ---: |
| `streamAIRequest.test.ts` | LF、CRLF 下逐字节分割 UTF-8/emoji、跨事件边界、同批多个事件及心跳；完整保留 token 顺序 | 2 |
| 同上 | 实际传递 POST、鉴权头、请求体和 AbortSignal | 1 |
| 同上 | 等待读取时取消，传播 AbortError 并释放 reader | 1 |
| 同上 | 无完成事件、损坏 JSON、SSE error 均拒绝且释放 reader | 3 |
| 同上 | JSON 429 保留具体消息、非 JSON 429 给出降级消息、503 保留状态 | 3 |
| 同上 | 无可读响应体时拒绝 | 1 |
| `aiAction.test.ts` | 取消时实际 abort，迟到 token/异常不能改状态；新请求替代旧请求，旧 token/done/异常不能污染新结果；作用域销毁取消请求 | 3 |
| `search.test.ts` | 旧请求成功、失败均不能覆盖新回调或提前清除新请求 loading；连续输入防抖，清空查询使在途结果失效 | 3 |
| `authRefresh.test.ts` | 三个并发 401 只刷新一次、轮换 Token 后逐一重放；刷新失败拒绝全部等待者并允许重新登录后再刷新；重放仍 401 时不无限刷新 | 3 |
| `quality.test.ts` | AI 网络失败和损坏结果均保留实际 remark 规则问题；正文变化 abort 并丢弃旧 AI 结果；只合并指定行有原文证据的问题 | 4 |
| `acceptReview.test.ts` | 原文匹配时只替换目标范围；范围仍有效但原文改变时拒绝；负起点、反向区间、越界均不 dispatch | 5 |
| `reviewRange.test.ts` | 选区外反复编辑后正确映射；两端边界插入保留为选区外内容；选区内/交叉编辑使候选稿失效 | 3 |

### 后端 Vitest：11 项

| 测试文件 | 用例与目的 | 数量 |
| --- | --- | ---: |
| `authRefresh.test.ts` | 三个同用户刷新复用一次数据库更新，使用真实 JWT 签发/校验；更新失败后清除去重状态，重试可成功 | 2 |
| 同上 | access 类型、被替换、过期、损坏的 Token 均拒绝且不更新数据库 | 4 |
| `quality.test.ts` | 非 JSON、缺少 issues、null、空输出均返回业务错误；解析 fenced JSON，过滤错误行号和严重级别 | 5 |

### 保留和补齐的集成测试

| 文件 | 用例与目的 | 运行器计数 |
| --- | --- | ---: |
| `frontend/test/streamAIRequest.test.cjs` | 已有 HTTP 消息、429 降级、UTF-8 分片断言 | 3 |
| `frontend/test/aiReviewRange.test.mjs` | 已有选区外映射、边界插入、交叉编辑失效断言 | 3 |
| `backend/test/ai-flow.test.cjs` | 本地 HTTP 上游与真实 AI 客户端、Express SSE 中继；限流重试、重试上限、额度不足、总超时、分片 UTF-8/CRLF、唯一 done、质量检查 JSON 请求及限流错误 | 8 |
| `backend/test/collab-reconnect.test.cjs` | 原有 Yjs 双客户端断线补传、握手中再断线、服务重启恢复历史、主动离开不重连、REST 更新后的快照与接口字段兼容 | 5 |
| `backend/test/redis.test.cjs` | 隔离 Redis 存储、读取、TTL 及删除 | 1 |
| `backend/test/test-doc.ts` | 真实文档服务事务创建、拥有者、创建者协作关系、私有列表、返回字段 | 1 |

后端 Node Test Runner 的 15 项包含 2 个父级测试及 13 个叶子用例；统计保持运行器原始口径。

### Playwright：7 项

每个用例创建随机临时账号，通过真实密码登录 UI；协作用例为两个不同账号建立独立 BrowserContext，通过真实邀请接口和接受邀请 UI 加入同一文档。退出时只清理当前夹具创建的数据库记录。

1. 登录、新建、编辑、保存，刷新后从数据库恢复准确正文。
2. 两个上下文双向编辑，经 WebSocket/Yjs 收敛，并验证数据库落盘。
3. 流式候选稿逐段可见，完成前不可采纳，原文和协作者正文保持不变；采纳后才同步正式正文。
4. 生成中点击“忽略”，浏览器请求实际取消，候选装饰消失，刷新后原文保持。
5. 生成中协作者修改目标范围，候选稿立即失效，远端正文保留。
6. 生成完成后协作者修改目标范围，禁止采纳过期候选稿，远端正文保留。
7. 协作者在目标范围外插入内容，候选范围正确映射，采纳时保留远端插入内容。

流式完成由本地模拟上游的 `/complete` 接口控制，避免依赖固定 sleep 判断生成中状态。E2E 读取真实 CodeMirror 文档状态，不把候选稿 Decoration 或其产生的视觉空行误认为正文。此读取使用当前锁定 CodeMirror 版本的 DOM 桥接；升级编辑器后需检查该辅助函数。

## 3. 验收结果

使用最终源码及锁文件实际运行，结果如下；没有跳过或标记 todo 的用例。

| 验收项目 | 通过 | 失败 |
| --- | ---: | ---: |
| 前端 Vitest | 32 | 0 |
| 后端 Vitest | 11 | 0 |
| 已有前端 Node 回归测试 | 6 | 0 |
| 后端 Node 集成测试（含 Yjs） | 15 | 0 |
| Playwright Chromium E2E | 7 | 0 |
| 合计（运行器原始计数，含 2 个父级测试） | 71 | 0 |

错误注入另外统计：**8/8 类业务错误被捕获**，触发 14 条预期失败断言；这些预期失败不计入正常验收的失败数。全部临时源码修改已恢复。前后端 TypeScript 检查、测试代码类型检查、前后端生产构建均成功；两个锁文件的干净 `npm ci` 均成功。CI YAML 解析及 `docker compose config --quiet` 校验成功。

本地环境为 Windows、Node.js 24.15.0、npm 11.6.1、MySQL 8.0.44、Redis 5.0.14.1。Docker daemon 在本机未运行，因此本地实际连接的是专门新建的原生测试实例；CI 配置使用 MySQL 8.0 / Redis 7 容器。没有连接现有的 3306/6379 服务，也没有停止原有 3000/5173 开发服务。

原工作区 `npm ci` 曾被这些现有进程锁定的 Prisma DLL、esbuild 二进制阻止。为完成干净安装验收，将最终源码和锁文件复制到 `.local/verification`，排除 `.env`、`node_modules` 和构建产物后，重新 `npm ci` 并完整运行所有检查、测试、错误注入及生产构建。原工作区依赖已恢复，并再次通过前后端类型检查。逐项原始日志与退出码位于 `.local/verification/logs`；代码与锁文件内容已对照一致。

验证中修复了实际 SSE 缺陷：原前端只使用 LF 分隔事件，收到 CRLF 流时会报“完成事件前断开”。逐字节 CRLF 用例先失败，增加缓冲区换行规范化后通过，错误注入删除该修复时再次失败。浏览器用例改用生产预览服务以避开 Vite 开发预构建的首次重载；AI 候选装饰产生的视觉空行改由真实编辑器文档状态区分。原手动文档示例的类型及数据清理也已补齐，没有删除断言。

### 关键测试检错能力

`npm run test:regressions --prefix frontend` 先运行目标套件的正常基线，再逐个修改真实业务源码，要求对应业务断言失败，并在 `finally` 中按原始字节恢复文件。不会通过删断言或跳过测试制造通过。

| 临时注入的错误 | 应触发的断言 |
| --- | --- |
| 删除 SSE CRLF 规范化 | CRLF 逐字节分片解析失败 |
| 删除实际 `abort()` | signal 未取消、作用域清理失败 |
| 让所有 AI 请求都被视为当前请求 | 迟到 token/done/异常污染状态 |
| 删除搜索 requestId 的成功结果校验 | 旧搜索回调执行或清空查询后返回旧结果 |
| 取消前端刷新 Promise 去重 | 并发 401 产生多个刷新请求 |
| 取消采纳前原文比较 | 过期候选稿错误替换最新正文 |
| AI 失败时清空规则结果 | remark 结果丢失 |
| 取消后端刷新 Promise 去重 | 同用户并发刷新产生多次数据库更新 |

输出报告：`frontend/.local/regressions.json`。该命令会短暂修改源码，应单独运行，不要同时开启监听构建或其他测试，也不要在运行中强制终止进程。

## 4. 测试环境隔离

- Compose 项目名固定为 `collabmd-tests`，避免清理其他 Compose 项目。
- MySQL：`127.0.0.1:13306/collabmd_test`；Redis：`127.0.0.1:16379`。
- 测试库使用临时本机容器，未配置账号密码或生产 Secrets，端口仅绑定回环地址。
- 全部后端集成测试通过包装器覆盖 `DATABASE_URL`、Redis、AI 地址及 JWT 配置，不继承 `.env` 中的生产连接值。
- `COLLAB_TEST_DATABASE_URL` 如需覆盖，仅接受回环 MySQL 且数据库名以 `_test` 结尾；迁移脚本不执行 reset/drop。
- 后端测试端口为 13000，模拟上游为 13001，前端预览为 15173；不复用已运行的应用实例，端口占用会直接失败。
- AI 客户端只访问本地模拟上游，测试用 API Key 为无效占位值；JWT 密钥及 E2E 账号密码在运行时随机生成；不发送真实邮件。
- 历史迁移混用了大小写表名，因此测试 MySQL 启用 `lower_case_table_names=1`，与原 Windows 环境一致；保留原迁移内容及校验和。

## 5. CI 阶段及失败逻辑

工作流在每次 Push 和 Pull Request 触发，使用 Ubuntu 和 Node.js 24.15.0，只授予仓库读取权限，不使用生产 Secrets。

1. Checkout，通过两个锁文件配置 npm 缓存，分别 `npm ci` 安装后端、前端依赖。
2. 生成 Prisma Client。
3. 启动独立 MySQL、Redis 容器并等待健康检查；对测试库执行全部 11 个历史迁移。
4. 前后端 TypeScript 检查，额外包含新测试和测试配置；维持原有 strict 等设置。
5. 分别执行后端、前端 Vitest，以及原有前端回归测试。
6. 执行原有 AI/Yjs 后端集成测试，以及 Redis 和文档持久化测试。
7. 安装 Chromium 和系统依赖，执行 Playwright；自动构建测试前端并运行预览服务、真实后端和模拟 AI。
8. 执行 8 类错误注入验证；正常基线失败、错误未被预期断言捕获、测试进程异常退出，均失败。
9. 分别执行后端和前端正式生产构建。
10. 无论成功失败都上传浏览器报告、失败截图/trace 和错误注入结果，保留 7 天；最后清理该测试 Compose 项目的容器及卷。

仓库没有已有 ESLint 配置或 lint 命令，本次未另外引入 ESLint。Vitest 禁止 `.only`，Playwright 禁止 `.only` 且不自动重试。所有必要步骤默认失败即终止；不存在 `continue-on-error`、`|| true` 或吞掉检查错误的配置。报告上传和服务清理由 `if: always()` 执行，不能将前面失败改为成功。

配置参考：[Vitest Mocking](https://vitest.dev/guide/mocking)、[Playwright webServer](https://playwright.dev/docs/test-webserver)、[GitHub Actions workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)。

## 6. 本地运行命令

需要 Node.js 24.15.0、npm、Docker Compose。先停止同一份工作区的开发进程，再执行 `npm ci`，避免 Windows 原生二进制被占用。已有开发实例必须保留时，可以复制当前源码和锁文件到独立目录后验收，不复制 `.env` 或 `node_modules`。

从仓库根目录依次执行：

```sh
npm ci --prefix backend
npm ci --prefix frontend
npm exec --prefix backend -- prisma generate --schema backend/prisma/schema.prisma
docker compose -f compose.test.yml up -d --wait --wait-timeout 180
npm run test:db --prefix backend
npm run typecheck --prefix backend
npm run typecheck --prefix frontend
npm test --prefix backend
npm test --prefix frontend
npm run test:legacy --prefix frontend
npm run test:integration --prefix backend
npm exec --prefix frontend -- playwright install --with-deps chromium
npm run test:e2e --prefix frontend
npm run test:regressions --prefix frontend
npm run build --prefix backend
npm run build --prefix frontend
docker compose -f compose.test.yml down --volumes
```

Windows 安装浏览器时可以使用 `npm exec --prefix frontend -- playwright install chromium`。单元测试不需要数据库或 Redis；只跑单元测试时可以省略 Compose、迁移和浏览器步骤。调试浏览器用例可在 frontend 目录执行 `npx playwright test --headed`，查看报告执行 `npx playwright show-report`。`test:watch` 提供 Vitest 监听模式。

没有 Docker 时，可以自行启动独立的本机 MySQL 和 Redis，使用上述端口和库名；MySQL 必须在初始化时设置兼容的表名大小写策略，并先创建空测试库。不要把测试变量设置成生产数据库。

## 7. 尚未解决的问题与后续 CD

1. 第二阶段已完成远端 GitHub Actions 验证：正常 Push/PR 全量通过，独立错误分支失败并被主分支门禁阻止，恢复后再次通过。实际地址、耗时与状态证据见 [CI 云端验证](ci-cloud-verification.md)。
2. 历史迁移存在跨平台表名大小写依赖，目前通过测试 MySQL 配置兼容；没有修改已应用迁移。后续可单独设计和验证 Linux 大小写敏感数据库迁移方案。
3. npm audit 仍报告前端 20 项（1 low、7 moderate、12 high）、后端 12 项（3 moderate、8 high、1 critical）依赖告警。记录为待处理项，没有使用 `audit fix --force` 扩大此次改造范围，也没有把 audit 当作已通过的检查。
4. Vite 构建仍有大 chunk 警告，未调高警告阈值或进行无关拆包。
5. 本轮 E2E 覆盖 Chromium；Firefox、WebKit 和外部 CDN 故障不在验收范围。AI 取消验证覆盖浏览器请求终止，当前后端在浏览器断开后主动取消模型上游的完整链路尚未建立测试保证。
6. 源码和既有评审文档当前版本中的 SMTP 明文凭据均已移除，但 Git 历史中已有的凭据需由维护者在对应服务端撤销/轮换；本次不访问服务器或修改生产配置。

建议后续单独接入 CD：先将 `CI / checks` 配为受保护分支的必需检查；由受保护主分支的成功 CI 触发制品发布，构建一次并传递同一版本制品；通过 GitHub Environments 管理部署权限与密钥，优先使用 OIDC；先部署预发布环境做健康检查，再人工批准生产发布，保留上一版本用于回滚。生产数据库迁移应独立审查和备份，不能复用测试库初始化命令。本次未新增部署 workflow，未执行任何部署。
