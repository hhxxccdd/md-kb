# CollabMD 受限部署与 CD

日期：2026-12-03。CI PR #4、部署 PR #6、传输修复 PR #7/#8 均按质量门禁合入 main。首次成功应用版本为 `b4f276734ead457d44d8488bf891d285d00d6342`；[main CI](https://github.com/hhxxccdd/md-kb/actions/runs/47045194022) 与[自动 CD](https://github.com/hhxxccdd/md-kb/actions/runs/47045630572) 均成功。服务器 `101.42.44.65:22` 已完成受限部署；专用 deploy 账号、密钥登录、随机数据库/JWT 配置和五项 GitHub Environment Secrets 均已配置，真实值不进入仓库。`CD_ENABLED=true`，后续 main 的成功 Push CI 自动触发发布。不新增业务功能或测试用例。

## 当前访问方式

在本次配置所用 Windows 电脑的 PowerShell 中运行以下命令，保持该窗口打开，然后访问 `http://127.0.0.1:18080`：

```powershell
ssh -i "$env:USERPROFILE\.ssh\collabmd_deploy" -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -N -L 127.0.0.1:18080:127.0.0.1:8080 -p 22 deploy@101.42.44.65
```

在页面自行注册，使用用户名和密码登录。没有预置账号；部署验收所建的临时账号、文档、图片和 Redis 验证键已定向清理，没有重置数据库。SMTP 未配置，邮箱验证码登录暂不可用。AI 保持关闭。私钥保存在本机用户目录 `.ssh/collabmd_deploy`，不在项目目录；不要分享私钥。应用、MySQL、Redis 均未开放公网服务端口。

## 方案与文件

GitHub runner 构建后端、前端 Nginx 镜像，拉取 MySQL / Redis 并按官方仓库 digest 生成缓存标签。服务器已有对应缓存时只追加本次发布标签；缺少时才把该基础镜像一起打包。前后端每次都由 runner 构建并传输。镜像以 `docker save` 打包，以 8 MiB 分片通过八路并行、固定主机密钥的 SSH/SCP 传输。所有分片成功后才按序拼接、解包及部署；任一传输失败则终止。服务器仅 `docker load`，Compose 全部 `pull_policy: never`。服务器不从 Docker Hub 下载任何镜像，也不在 2 GB 内存机器上编译前端。

| 文件 | 用途 |
| --- | --- |
| `backend/Dockerfile`、`frontend/Dockerfile` | Linux amd64 镜像、生产构建、版本标签；后端非 root 运行 |
| `.dockerignore`、`.gitignore`、`.gitattributes` | 排除秘密和本地产物，Shell 脚本固定 LF |
| `compose.prod.yml` | 4 个容器、健康检查、内存和日志上限、独立持久卷、仅回环端口 |
| `deploy/nginx.conf` | SPA、API、上传、WebSocket、关闭 SSE 缓冲；不记录含 token 的 WS 查询参数 |
| `deploy/deploy.sh` | 离线载入、迁移前备份、部署健康验证、失败时回退应用 |
| `deploy/rollback.sh` | 显式回退到已成功的应用版本，保留数据库版本 |
| `deploy/production.env.example`、`deploy/app.env.example` | 占位配置，不包含真实凭据 |
| `.github/workflows/cd.yml` | main 成功 CI 后自动发布；支持首次手动触发，但仍要求该 main SHA 有成功 Push CI |
| `backend/package.json`、锁文件 | 将运行迁移必需的 Prisma CLI 移至生产依赖，仍固定 5.22 |
| `backend/src/app.ts` | 数据库/Redis 就绪检查 `/api/health` 及版本号 |
| `backend/src/modules/doc/upload.ts` | 生产图片改为同源相对 URL |
| `frontend/src/shared/api/origin.ts` | 生产显式 `same-origin`，开发保持旧默认地址 |
| `backend/src/modules/ai/controller.ts`、`client.ts` | 生产 AI 默认关闭、输入长度及输出 token 上限 |
| `frontend/test/e2e/collabmd.spec.ts` | 已有登录夹具等待动画提示消失，修复云端点击被遮挡的竞态；不新增用例 |

MySQL / Redis 不暴露主机端口。默认数据卷 `collabmd_mysql_data`、`collabmd_redis_data`、`collabmd_uploads`；生产不要更改 DATA_PREFIX。任何部署/回滚均不运行 `down -v`。应用内存限制 384 MB，MySQL 512 MB、Redis 96 MB、Nginx 64 MB；仍需观察真实 2 GB 机器的内存和磁盘。只保留近两三个应用版本及必要镜像，备份定期另存；脚本不自动删除数据或旧镜像。首次建议至少有 8 GB 可用空间。镜像目前为 amd64，服务器必须 `uname -m` 返回 x86_64。

## 本地验收

已在 Windows Docker Desktop 的 Linux 容器中实际验证，未连接云服务器：

| 项目 | 结果 |
| --- | --- |
| 前后端 TypeScript 检查和本地生产构建 | 全部通过 |
| 两个 Dockerfile 的完整镜像构建 | 全部通过，后端 Prisma Client/CLI 可用 |
| Compose 配置、CI/CD YAML 解析 | 通过 |
| 部署和回滚脚本 `bash -n` | 通过（在 Debian 容器中执行） |
| Nginx `nginx -t` | 通过 |
| 隔离 MySQL 的 11 个历史迁移 | 全部成功 |
| 四个生产服务健康检查 | 全部 healthy |
| Nginx 同源登录、建文档、图片上传/读取、WebSocket 同步握手 | 通过 |
| 全部容器删除并重建，保留卷 | 原文档、账号及图片均保留 |
| SSE 经 Nginx 逐段返回 | 使用本地模拟模型验证首段在完成信号前可读，不消耗 API 额度 |
| 生产 AI 默认关闭 | 已登录请求返回 503，通过 |
| Redis AOF 持久化 | 写入值后重启 Redis，仍可读取 |
| 四镜像离线归档 | 实际 gzip 导出及 docker load 成功 |
| 改动文件敏感信息扫描 | Gitleaks 无匹配项，真实 env 未进入构建上下文 |
| 已有相关回归 | Vitest 43、前端原有回归 6、AI 集成 8 项通过，0 失败；未新增用例 |

云端首次部署分支 Push CI 曾有一个 E2E 等待编辑器超时，而同提交 PR CI 成功。已检查失败截图和 trace：新建按钮点击坐标位于登录成功提示框动画覆盖的边缘，点击后没有任何编辑器资源请求。修复仅在已有登录夹具中等待该临时提示消失，再进入双上下文场景；保留全部用例、断言和原超时时间，不增加重试。

## 云端运行记录

- 部署 PR：[#6](https://github.com/hhxxccdd/md-kb/pull/6)，已合入；[main CI](https://github.com/hhxxccdd/md-kb/actions/runs/47029372068) 全部通过。
- [首次自动 CD](https://github.com/hhxxccdd/md-kb/actions/runs/47029929204) 已完成镜像构建和 SSH 认证，但单路 SCP 在约 5 分钟内只传输约 12 MiB，无法在原 30 分钟内传完约 400 MB。维护者代理主动取消此次运行；当时尚未启动应用或执行迁移，不能记为部署成功。
- 据实调整为四路并行 SSH 分片传输，部署作业时限 90 分钟；没有改变 CI 时限、测试断言、迁移及健康检查标准。后续发布和服务器验收以实际 CD 日志为准。
- [第二次 CD](https://github.com/hhxxccdd/md-kb/actions/runs/47032485906) 镜像构建 93 秒成功，但最终一个分片仍未完成，作业在约 90 分钟后被取消（GitHub conclusion 为 cancelled，日志 `The operation was canceled`）。没有执行解包、迁移或启动应用，不能计为部署通过。
- 根据该实测调整：官方 MySQL/Redis 镜像通过 digest 缓存，减少重复传输；本次将本地验收时已拉取、digest 与该次 runner 日志一致的两个官方镜像以 SSH 离线预热到服务器。后续新服务器缺少缓存时，CD 仍会自动把缺少的基础镜像打包传输。改为 8 MiB / 八路并行，部署作业时限 180 分钟。CI 标准及业务代码不变。
- 传输调整 PR [#7](https://github.com/hhxxccdd/md-kb/pull/7) 的 Push/PR CI 均成功，合入 main 为 `e01cdcc9fbbd0febc50cc443c5fadec30b2586f2`。[该 main CI](https://github.com/hhxxccdd/md-kb/actions/runs/47032030407) 再次全部通过：Vitest 43、原有前端回归 6、后端集成 15、Playwright 7，共 71 项通过、0 失败；8/8 业务错误注入均被相应断言发现。

| 该 main CI 阶段 | 结果 | 实际耗时 |
| --- | --- | --- |
| 前后端依赖安装 | 成功 | 3 秒 / 4 秒 |
| 隔离 MySQL/Redis 启动、迁移 | 成功 | 22 秒 / 1 秒 |
| 前后端类型检查 | 成功 | 7 秒 |
| 后端 / 前端 Vitest | 成功 | 1 秒 / 1 秒 |
| 前端原有回归 / 后端集成 | 成功 | 1 秒 / 8 秒 |
| Chromium 安装 / Playwright | 成功 | 13 秒 / 106 秒 |
| 错误注入验证 | 成功 | 10 秒 |
| 后端 / 前端生产构建 | 成功 | 1 秒 / 12 秒 |

### 最终成功发布与服务器验收

- PR [#8](https://github.com/hhxxccdd/md-kb/pull/8) 的完整 Push/PR CI 均成功后合入；最终 [main CI](https://github.com/hhxxccdd/md-kb/actions/runs/47045194022) 再次通过 71 项测试，0 失败；8/8 错误注入均被发现。
- [成功 CD](https://github.com/hhxxccdd/md-kb/actions/runs/47045630572) 的运行日志确认两个官方基础镜像缓存命中，本次发布包为 152 MiB；应用镜像构建及打包耗时 85 秒，SSH 传输、镜像载入、迁移及健康验收阶段合计 27 分钟。2026-12-03 14:19:55（北京时间）输出 `Healthy release: b4f276734ead457d44d8488bf891d285d00d6342`。

| 最终 main CI 阶段 | 结果 | 实际耗时 |
| --- | --- | --- |
| 后端 / 前端依赖安装 | 成功 | 3 秒 / 4 秒 |
| 隔离 MySQL/Redis 启动、迁移 | 成功 | 22 秒 / 1 秒 |
| 前后端类型检查 | 成功 | 7 秒 |
| 后端 / 前端 Vitest | 成功 | 1 秒 / 1 秒 |
| 前端原有回归 / 后端集成 | 成功 | 1 秒 / 8 秒 |
| Chromium 安装 / Playwright | 成功 | 14 秒 / 106 秒 |
| 错误注入验证 | 成功 | 11 秒 |
| 后端 / 前端生产构建 | 成功 | 2 秒 / 14 秒 |

| 服务器验收项目 | 结果 |
| --- | --- |
| 四个服务、API 就绪检查和前端版本文件 | 全部 healthy；版本均为首次成功 SHA |
| 数据库兼容及备份 | `lower_case_table_names=1`；11 个迁移完成；部署前 SQL gzip 备份完整性通过 |
| 同源访问 | 经本机 SSH 隧道读取 SPA、注册/登录、创建文档、图片上传与读取、WebSocket 握手及真实同步消息均成功 |
| 全部四个容器删除重建 | 原账号仍能登录、文档正文一致、上传图片逐字节一致；Redis AOF 验证键仍存在 |
| 回滚脚本实际运行 | 对唯一已成功版本重新应用，backend/web 重建、版本检查及 current 切换流程成功；数据保留。首次没有旧成功版本，**尚未完成跨版本回滚演练** |
| AI 额度保护 | 真实服务器已登录 AI 请求返回 503；`AI_ENABLED=false`，无真实模型调用 |
| 网络与配置 | 仅发布 `127.0.0.1:8080`；无数据库/Redis 主机端口；两个真实 env 文件均为 deploy 所有、600 权限；Docker 开机启动已启用 |
| 资源快照 | 容器重建后空闲内存占用：MySQL 约 125 MiB、backend 36 MiB、Redis 3.4 MiB、web 3.4 MiB；宿主可用内存约 1.2 GiB、磁盘约 39 GiB |

失败运行与成功运行的日志、测试计数及阶段时间均已实际读取；本地取证副本保存在被 Git 忽略的 `.local/deployment`。临时验收脚本未加入测试套件。后续维护时以 `/api/health`、`/version.json`、`/opt/collabmd/current/version` 读取当前版本，不依赖此处首次发布的历史 SHA。

公网隔离核验中，本机网络代理使原始 TCP connect 出现假阳性（连服务器未监听的 65000 端口也会接受连接），该探测不能计为通过。后续 HTTP、MySQL 握手及 Redis PING 均未得到公网服务响应；独立外部 HTTP 请求连接失败；服务器 `ss` 和 Docker `PortBindings` 交叉确认仅 web 发布到 `127.0.0.1:8080`，其余三项 `PortBindings` 均为空。测试套件断言未作任何删减。

早期本地验证使用独立 Compose 项目 `collabmd-deploy-validation`、前缀 `collabmd_deploy_validation` 的卷及随机临时凭据，与真实部署分离。已有 CI 测试标准不变。云端首次发布、持久化及同版本重新应用已完成，跨版本回滚仍需后续第二个成功版本。

## 服务器首次准备（由维护者操作）

1. 腾讯云防火墙和 Ubuntu 防火墙仅允许维护者 IP 访问 SSH。不要开放 3000、3306、6379、8080 或公网 HTTP。后续 GitHub 托管 runner 的 SSH 出站 IP 不是固定值：需采用受控更新的 Actions 地址范围或临时放行 SSH；不要为了 CD 放开数据库/HTTP。首次可在手动运行窗口临时允许 runner SSH，结束后收紧。长期可再决定是否采用免费自托管 runner，当前未部署它。
2. 使用已有 SSH 管理账号确认 Docker Compose 可用，并检查架构、可用内存/磁盘及已有服务。以下示例使用 `deploy`，请先创建专用账号并配置仅用于本项目的 SSH 公钥；Docker 组等价于较高主机权限，保护好部署私钥。

若尚无 deploy 账号，先执行 `sudo adduser --disabled-password --gecos '' deploy`，再执行下列准备命令。

```bash
uname -m
free -h
df -h /opt
docker version
docker compose version
sudo usermod -aG docker deploy
sudo install -d -m 750 -o deploy -g deploy /opt/collabmd/{incoming,releases,shared}
```

新组权限需要新登录会话生效。配置专用公钥后实际验证该账号可非交互执行 docker，避免使用密码式 sudo。

3. 将本仓库两个 `.example` 文件复制到服务器的 `/opt/collabmd/shared/production.env` 和 `app.env`，在服务器本地编辑，权限设为 600。用 `openssl rand -hex 32` 分别生成 MYSQL_ROOT_PASSWORD、MYSQL_PASSWORD、JWT_SECRET，禁止复用；数据库密码必须使用十六进制，避免 DATABASE_URL 转义问题。实际密码不要粘贴到聊天或仓库。先保留 `AI_ENABLED=false`、SMTP 与 AI Key 为空。

```bash
chmod 600 /opt/collabmd/shared/production.env /opt/collabmd/shared/app.env
```

4. 为 CI 建立专用 SSH 密钥，在服务器 `authorized_keys` 安装公钥；私钥只填 GitHub Environment。维护者通过腾讯云控制台或已验证的 SSH 会话读取 `/etc/ssh/ssh_host_ed25519_key.pub`，核对主机指纹后制作 known_hosts 行。不要在 workflow 中用未核验的 `ssh-keyscan` 自动信任主机。

## GitHub 配置与首次发布

在仓库 Settings → Environments 创建 `production`，限制部署分支为 main。设置这些 Environment Secrets：

| 名称 | 内容 |
| --- | --- |
| `DEPLOY_HOST` | 服务器公网 IPv4 或已存在的主机名 |
| `DEPLOY_USER` | 专用部署账号，如 deploy |
| `DEPLOY_PORT` | SSH 数字端口，例如 22 |
| `DEPLOY_SSH_KEY` | 专用 Ed25519 私钥，完整多行，不提交文件 |
| `DEPLOY_KNOWN_HOSTS` | 经线下核验的 known_hosts 行，非 22 端口使用 `[host]:port` 格式 |

数据库、JWT、AI、SMTP 凭据保存在服务器 shared 文件中，不放进 GitHub 镜像构建参数或镜像。重建环境时，先保持仓库 Actions Variable `CD_ENABLED` 未设置/false。通过受保护 PR 将 CI 和部署配置合并到 main，等待 main 的 Push CI 全部成功。服务器准备好后，设置仓库变量 `CD_ENABLED=true`；如需手动触发，从 **main** 运行 CD。workflow_run 工作流必须已在默认分支存在才会自动触发；本次部署已由 main CI 的完成事件自动触发并验证成功。

CD 会再次确认目标 SHA 是 main 最新提交且有成功 Push CI；串行构建、传包和部署。后续 main 的成功 Push CI 将自动触发 CD。若 production 设置了必需审批，则部署还需审批；要无人值守自动发布应在首次验收后自行取消必需审批。CD 配置默认关闭，避免未配置服务器时误连。

在个人电脑打开隧道，然后访问 `http://127.0.0.1:8080`：

```bash
ssh -N -L 8080:127.0.0.1:8080 -p 22 deploy@SERVER_IP
```

首次人工验收：登录并创建文档、上传图片、刷新确认保存、两个独立浏览器协作；检查 `/api/health` 与 `/version.json` 的版本一致。重建应用容器后图片与文档仍存在。AI 开关关闭时应明确拒绝请求，不消耗额度。需要检验 SSE 时，在供应商后台设置预算/限额和专用低额度 Key 后再临时启用，验证逐段生成和取消后恢复关闭。现有 SSE/WS 配置已具备；真实公网/隧道链路仍需此次人工验收。

## 数据库迁移兼容

新安装使用全新的、专用的 MySQL 8 卷，**初始化前**固定 `lower_case_table_names=1`。历史迁移混用大小写表名，这与原 Windows 数据库兼容；脚本先检查该值，再执行原有 `prisma migrate deploy`，不修改历史迁移校验和，不执行 reset/db push。

如果已有数据库：先核查版本、表名大小写、`_prisma_migrations`、文档及 Yjs 快照并导出备份，再决定是否导入新实例。不能将设置 0 初始化的数据目录直接改成 1。没有 Prisma 历史的非空库会被脚本拒绝，必须先在独立恢复副本比较真实 schema 与迁移，确认哪些迁移已实际完成后再用 Prisma 5.22 的 migrate resolve 逐项建立 baseline；禁止把所有迁移盲目标记为已执行。存在失败迁移时也必须人工核查 DDL 状态。尚未获得现有生产数据库信息，不能声称旧库迁移已经完成。

发布前停止旧后端以 flush 内存中的 Yjs，再使用 mysqldump 备份到 shared/backups，随后迁移。备份失败或迁移失败则停止发布，旧后端可能已停止；需维护者检查并决定恢复/重新启动，脚本不会冒险自动降级数据库。MySQL 和 Redis 镜像只在首次创建时启用，新应用发布保持已有基础服务镜像；基础服务升级独立安排。

## 应用回滚

查看 `/opt/collabmd/previous-version` 和各 release/version，选定已成功部署的完整 SHA：

```bash
bash /opt/collabmd/current/deploy/rollback.sh PREVIOUS_FULL_SHA
```

回滚只重建 backend/web、保留持久卷，核对健康及版本后切换 current；不会回滚 MySQL/Redis 或数据库 schema。自动健康失败回退也属于应用回退。后续有数据库变更时必须保证旧程序能读取新 schema，否则需要维护者按照已验证的备份恢复流程操作。首次部署没有旧版本可回退。

## 敏感信息、额度与遗留问题

- 2026-12-03 实跑 `npm audit --omit=dev`：后端 12 项（3 moderate、8 high、1 critical）；前端 13 项（2 moderate、11 high）。原始结果在 `.local/deployment/*-audit.json`。未用 force 升级或掩盖告警；受限验证不等于安全上线验收，公网开放前应修复并复验依赖。镜像操作系统漏洞扫描尚待补充。
- 生产 AI 默认禁用。启用后仍有既有每分钟 10 次限流、输入 30000 字符上限、输出默认 1024 且最多 4096 token。它们不能代替供应商总预算；需额外在供应商后台设置硬预算或专用额度。模型在客户端取消后可能继续产生上游费用，现有后端尚无完整上游取消保证。
- Git 历史中的 SMTP 授权码必须由维护者撤销/轮换；当前文件去掉明文不代表旧码失效。
- 不购买域名、不开放公网明文 HTTP。当前没有 HTTPS，仅适用于 SSH 隧道内的受限验证；公开访问前需另行处理 TLS 与注册/登录滥用防护。
- 首次部署没有旧成功版本，跨版本回滚演练待第二次成功发布后完成；同版本重新应用已验证。跨境 SSH 传输仍较慢，本次缓存后传包及部署约 27 分钟；基础镜像 digest 改变或新机器无缓存时包会增大，需观察传输进度和磁盘保留量。
- 原 ubuntu 密码曾在维护者提供的截图中暴露，应在确认密钥登录后由维护者更换；本任务不擅自重置现有登录密码。首次 SSH 主机密钥采用初次连接登记，并从已认证服务器读取比对，尚非通过独立控制台渠道核验。未修改腾讯云防火墙；长期 SSH 来源限制需结合 GitHub runner 动态地址安排。

## 本地维护命令

完整测试依赖、独立测试数据库和本地命令见 [testing-and-ci.md](testing-and-ci.md)。以下构建命令不需要生产凭据：

```powershell
npm run typecheck --prefix backend
npm run typecheck --prefix frontend
npm run build --prefix backend
npm run build --prefix frontend
$releaseSha = (git rev-parse HEAD).Trim()
docker build --build-arg "APP_VERSION=$releaseSha" -t "collabmd-backend:$releaseSha" -f backend/Dockerfile .
docker build --build-arg "APP_VERSION=$releaseSha" -t "collabmd-web:$releaseSha" -f frontend/Dockerfile .
```

后续发布步骤：提交 PR → 等待现有质量门禁全部通过 → 合入 main → 等待 main Push CI 成功 → 自动 CD 构建、SSH 传输、备份和迁移 → 核对健康及版本。无需在服务器执行 `docker pull` 或本地编译。出现异常先保留 Actions 日志与数据库备份；只有目标 release 已成功且 schema 向后兼容时才执行应用回滚。

参考：[Compose 就绪依赖](https://docs.docker.com/compose/how-tos/startup-order/)、[GitHub workflow_run](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)、[Prisma baseline 概念](https://www.prisma.io/docs/orm/prisma-migrate/workflows/baselining)；本项目继续使用 Prisma 5.22，不照搬新主版本命令。
