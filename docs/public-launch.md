# CollabMD 公网 IP HTTPS 上线

日期：2026-12-04。维护者明确改为公网直接访问；不购买域名、不引入付费服务。原受限部署的历史记录见 [deployment-and-cd.md](deployment-and-cd.md)。目标入口为 `https://101.42.44.65`。只有证书可信、外部访问和应用版本校验完成后才记为公网已启用。

## 配置与执行步骤

1. 在 `feat/public-launch` 审查并提交生产依赖安全修复和 HTTPS 配置，等待原有 CI 全部通过后合入 main。
2. main Push CI 成功后自动 CD。Runner 构建前后端，并按 digest 缓存/离线传输官方 `caddy:2-alpine` 镜像；服务器不访问 Docker Hub。
3. 核查云防火墙允许 TCP 80/443。TCP 22 继续用于维护；不开放 3000、3306、6379、8080。公网探针只返回随机验证字串，不能以本机代理环境下的 TCP connect 结果代替实际 HTTP 响应。
4. 在服务器运行 `bash /opt/collabmd/current/deploy/enable-public.sh 101.42.44.65`。该脚本只启动 HTTPS 入口；原前后端、数据库和上传数据不重建。证书或版本校验失败则停止入口、撤销启用标记，保留原私有应用。
5. 启用成功后直接访问 HTTPS IP，无需 SSH 隧道。HTTP 入口自动跳转 HTTPS；Caddy 自动申请和续期 Let’s Encrypt 的 shortlived IP 证书。
6. 后续 CD 根据服务器 `shared/public.env` 自动保持公网模式，重建应用和入口后，同时核对内部与外部 HTTPS 的健康和版本。不能用 `-k` / `--insecure` 跳过证书校验。

Caddy 仅处理 TLS、证书续期和入口转发；已有 Nginx 继续处理 SPA、API、WebSocket、SSE 及上传。增加一个 128 MiB 上限的轻量容器；不安装宿主 Nginx/Certbot，不新增 Cron 或额外集群。

## 文件与数据

- `compose.public.yml`：可选的 80/443 入口；前后端、MySQL、Redis 和原上传卷保持原配置。
- `deploy/Caddyfile`：公开 IP 的受信任 ACME 证书、无 SNI 的 IP 访问支持，以及 SSE 自动即时转发（不使用会阻断提前取消传播的 flush_interval -1）。
- `deploy/runtime.sh`：统一私有/公网 Compose 调用，检查前后端版本和可信 HTTPS。
- `deploy/enable-public.sh`：一次性启用标记、启动入口、失败时回退。
- `deploy/deploy.sh`、`deploy/rollback.sh`：发布/回滚同步处理公网入口；回到缺少 HTTPS 配置的旧私有版本时先关闭入口。
- `deploy/nginx.conf`：为注册、登录及邮箱验证码请求添加按客户端 IP 的限流；不改业务 API 或测试断言。
- `.github/workflows/cd.yml`：离线传输 HTTPS 镜像和公网 Compose；保留 main 成功 CI 前置条件。
- `.github/workflows/ci.yml`：增加前后端生产依赖审计，高危/严重漏洞阻止 CI。
- 前后端 `package.json` / `package-lock.json`：修复已知生产依赖漏洞。Nodemailer 更新至 10.6.3，Vue 更新至 3.5.47；不使用 audit fix --force。
- `.gitignore`：忽略服务器运行标记 `public.env`。

新增持久卷 `collabmd_tls_data`、`collabmd_tls_config` 保存证书、账户及续期配置；原有 `collabmd_mysql_data`、`collabmd_redis_data`、`collabmd_uploads` 不变。证书私钥不进入 Git、镜像或聊天记录。不要删除持久卷或更改 DATA_PREFIX。

## 已完成的本地验证

- 后端、前端类型检查和生产构建均通过。
- Vitest 43、原有前端回归 6、后端集成及 Yjs 15、Playwright 7，共 71 项通过、0 失败、0 跳过。
- 8/8 业务错误注入均由对应断言发现；未新增、删除或跳过测试用例。
- 前后端 `npm audit --omit=dev` 均为 0 项。前端开发工具仍有 5 项 moderate 告警，不进入生产镜像；未强制降级测试工具规避告警。
- Nginx `nginx -t`、Caddy 2.11.9 配置校验、Shell `bash -n`、公网/生产 Compose 合并校验均通过。
- 独立测试数据库仍使用本机 13306 / Redis 16379，不连接生产数据库。模型响应仍为本机模拟，不消耗真实 API 额度。

## 验收与回滚

正式公网验收需记录真实 main CI/CD 链接、发布 SHA、可信证书 SAN/有效期、HTTP 跳转、外部页面/API/上传/WebSocket 结果及数据保留结果。当前文件的准备记录不能代替后续实际验收。

执行回滚时使用包含 `runtime.sh` 的新版回滚脚本，并传入已成功版本的完整 SHA。回到最初的旧私有版本会关闭公网入口；再恢复新版时继续使用新版脚本的完整 release 路径。回滚不降级数据库，不删除 MySQL、Redis、图片或证书卷。

AI 和 SMTP 延续原部署的关闭/未配置状态。启用真实 AI 前应设置供应商硬预算和专用额度。截图中暴露的 ubuntu 密码及 Git 历史中的 SMTP 凭据需维护者轮换；此改造不会把真实密钥写入仓库。镜像操作系统层的完整漏洞扫描仍需后续补充。

参考：[Let’s Encrypt IP 证书](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability)、[Caddy ACME profile](https://caddyserver.com/docs/caddyfile/directives/tls)、[IP 访问的默认 SNI](https://caddyserver.com/docs/caddyfile/options#default-sni)。
