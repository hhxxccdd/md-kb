# CollabMD 断线重连与改动恢复

## 要解决的问题

旧版在 WebSocket 重连成功后调用 window.location.reload()。断网时输入的内容已经写入当前页面的 Y.Doc，但连接关闭期间没有发送到服务器。刷新销毁这份 Y.Doc，再从服务器读文档，未上传的改动就可能消失。

现在，断线时页面仍然可以编辑。重新连接只创建新的 WebSocket，原来的编辑器和 Y.Doc 会继续使用。浏览器与服务端用 Yjs 交换缺少的更新，把断网期间两边的编辑合在一起。

## 前端怎么做

- EditorPage.vue 移除重连刷新。编辑页显示正在连接、同步中，或者离线时改动暂存在当前页面。收到同步确认后，恢复正常的保存状态提示。
- useCollabSocket.ts 保留原来的 1、2、3、4、5 秒递增重试，后续最多间隔 5 秒。连接与初始同步共享 10 秒超时。主动离开会取消定时器，旧连接的回调也不能影响新连接。
- useDocumentCollaboration.ts 在当前文档生命周期内持有同一份 Y.Doc。断线期间，改动仍由 CodeMirror 的 Yjs 扩展写入本地。切换文档或离开编辑页时才销毁它。
- 收到服务端同步回复后，先沿用 remote 标记应用远端更新，再从当前 Y.Doc 计算客户端要上传的更新。等待服务端回复期间写的文字也进入这次补传。发送补传后产生的新改动，会按 WebSocket 消息顺序继续发送。
- sync-ready 表示服务端已经应用本轮补传。界面上的“已保存”继续由数据库写入成功后的 saved 消息驱动。

## 双向补同步协议

新版浏览器建立连接时带 sync=delta。已打开的旧版前端仍按原有 y-sync 方式接收全量状态，因此升级时可先部署后端，再部署前端。

| 消息 | 方向 | 内容和处理 |
| --- | --- | --- |
| connected | 服务端到浏览器 | 鉴权完成、文档已加载、收消息的监听已挂好。 |
| sync-request | 浏览器到服务端 | 浏览器发送 Y.encodeStateVector(localDoc) 生成的状态向量。 |
| sync-response | 服务端到浏览器 | 服务端按浏览器的状态向量生成缺少的更新，并带上自己的状态向量。 |
| sync-update | 浏览器到服务端 | 浏览器先合并收到的更新，再按服务端的状态向量计算要补传的改动。 |
| sync-ready | 服务端到浏览器 | 服务端确认成功应用补传，浏览器切回已连接状态。 |

例如，A 离线新增“明天开会”，B 在线新增“下午三点”。A 重连后先收到 B 的更新，再把自己的更新补给服务端。服务端将新应用的更新广播给房间内的其他客户端。若补传前又掉线，A 的 Y.Doc 还在，下次用当时的状态向量重新计算并发送。同一份 Yjs 更新被重复应用后，文档只保留一份结果。

## 服务端怎么保存

文档的 Markdown 正文和 Yjs 二进制快照分别保存在 `Document.content` 和 `Document.yjs_state`。普通文档接口通过 `select` 读取原有字段，协同服务加载时读取快照。快照保留 Yjs 的操作记录，服务端重启后会用 Y.applyUpdate 恢复它。同一份 Markdown 如果重新插入到空的 Y.Doc，则会得到不同的操作记录，与旧客户端合并时可能重复显示正文。

老文档首次进入协同编辑时，从现有 Markdown 初始化一次并存下该快照。后续的协同保存沿用现有的 2 秒防抖，按文档串行写入，正文和快照在同一次数据库更新中保存。最后一位协作者离开或服务正常关闭时，仍会主动处理待写入的更新。

本次离线恢复覆盖编辑页保持打开的场景。关掉标签页或手动刷新后再找回未上传的数据，还需要另外把浏览器本地 Y.Doc 持久化到 IndexedDB。

## 如何部署

从独立快照表升级时，先正常停止旧后端并备份数据库。迁移会把已有快照按文档 ID 原样复制到 `Document.yjs_state`，然后删除旧快照表，以及已下线的问答表 `ChatSession`、`ChatMessage` 和未使用的版本表 `DocumentRevision`。

在 backend 目录配置好 DATABASE_URL 后，执行数据库迁移，再生成 Prisma Client 和构建服务端，然后启动新版后端。前端可继续使用原来的接口。

```powershell
npm ci
npx prisma migrate deploy
npx prisma generate
npm run build
```

## 如何验证

安装前端和后端依赖。准备一个专用 MySQL 测试数据库，对它执行迁移并生成 Prisma Client；在 backend 目录用 COLLAB_TEST_DATABASE_URL 指定该库。测试会创建并清理自己的两个用户和一篇文档。

```powershell
$env:DATABASE_URL = 'mysql://user:password@localhost:3306/collab_test'
$env:COLLAB_TEST_DATABASE_URL = $env:DATABASE_URL
$env:JWT_SECRET = 'local-test-only'
npx prisma migrate deploy
npx prisma generate
npm run test:collab
```

自动化测试使用真实 WebSocket、项目前端协同逻辑、Yjs 和 MySQL，覆盖首次同步、两人同时编辑、离线和握手期间输入、补传中断后再次重连、重启后从快照恢复、旧版全量同步，以及主动离开后停止重连。

另外用两个独立的 Chromium 浏览器会话打开了前端生产构建，在实际 CodeMirror 编辑器中分别输入。恢复 A 的连接后，两个页面都出现了双方写的内容，A 没有发生页面导航或刷新。

也可以用两个浏览器登录不同协作者账号打开同一文档。只断开 A 的网络，在 A 输入一行；在仍在线的 B 删除一行、再补一行。恢复 A 的网络后，确认页面没有刷新，A 和 B 都看到新输入的内容，删除的行也没有回来。等页面显示“已保存”后，再打开文档，确认内容仍一致。

参考：[Yjs 文档更新接口](https://docs.yjs.dev/api/document-updates)
