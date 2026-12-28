# WASD 在线社区

基于 WASD 1.0 的公开站点。前端保留 React 和 Vite，在线服务使用 Hono、Cloudflare Workers、D1 和 R2。站点从空白数据库启动，体验账号和本机数据不会导入。

## 注册与匹配

- 点击“登录 / 注册”，选择“注册”，填写昵称、账号和至少 8 位独立密码。账号使用 3 到 40 个英文字母、数字或下划线。无需邮箱，暂不支持邮件找回。也可选择由 Sites 提供的 ChatGPT 登录，首次使用时创建玩家昵称。
- 选择相同游戏与模式进入公共队列。排队中的“复制匹配链接”会预选这两个条件。链接不包含账号、队列票据或房间 ID，也不会预留队友。
- 两位玩家有 60 秒准备。双方均准备后才会显示对方填写的游戏 ID。无心跳 45 秒后席位失效。退出后清除房间文字记录。加为好友后可另开私信，开麦选项指游戏内语音偏好。
- 登录名和密码不随个人资料公开。玩家昵称、头像、简介、偏好、公开发布的内容与活动报名可以被其他访客看到。图片使用公开链接。请勿发布隐私信息。玩家可在编辑资料页注销自己的 WASD 账号。

## 维护

使用 Node.js 24 和 npm 在当前目录执行下列命令。

```sh
npm ci
npm ci --prefix deploy --ignore-scripts
npm run typecheck
npm test
npm run build
node deploy/check.mjs
```

自动化测试使用 Node 内置 SQLite 执行相同迁移和 API，通过内存对象模拟文件存储。构建脚本将 Vite 输出的完整前端及 Worker 打包进 `dist/server/index.js`，并复制部署配置与迁移。实际运行需要 Sites 提供的 `DB` 和 `BUCKET` 绑定。D1 每批操作事务化，排队、消息去重、报名名额检查与计数均在服务端处理。以后只追加迁移，请勿修改已部署的 SQL。

站点配置为 `.openai/hosting.json`，部署需要对应站点的发布权限。Git 不存放凭证、实际数据或上传文件。原项目独立版与 PostgreSQL 版保留在 `codex/wasd-release` 分支。

## main 自动发布

推送或合并到 `main` 后，GitHub Actions 和 Cloudflare Workers Builds 会同时开始工作。正式网址为 [WASD 游戏社区](https://wasd-gaming.shiningorchid8.chatgpt.site)。只允许可信人员写入主分支。Cloudflare 使用项目已有的构建令牌，GitHub 仅用短期 OIDC 凭据发布，无需在 GitHub 保存 Cloudflare API 令牌。

1. [WASD production](https://github.com/6999ljh-png/wasd-gaming-community/actions/workflows/deploy.yml) 检查类型、测试业务接口、打包前后端，在隔离 D1 上验证迁移、登录和上传。
2. 两个 Cloudflare 构建都跟踪此仓库的 `main`。它们独立打包同一份 API，只有当前未接收流量的 Worker 可以更新。构建命令为 `node deploy/worker-build.mjs build a`，部署命令为 `node deploy/worker-build.mjs deploy a`。第二个 Worker 把两个命令末尾的 `a` 改为 `b`。构建环境使用 Node 24 和 `WASD_D1_ID`，后者是共享数据库 `wasd-1096243462-data` 的 UUID。生产地址和存储校验值在 `deploy/production.json`。预览分支不使用生产库。
3. GitHub 等待候选 API 的提交、代码摘要、服务配置和存储标识均一致，再向 Sites 发送与发布内容绑定的凭据。入口验证仓库、工作流、分支、环境和提交，签名通知候选 API 执行代码中打包的增量迁移。不会接收外部 SQL。
4. 新 API 通过探测后，Sites 原子切换前端和后端地址。首次切换时，若原站已有玩家、帖子、活动或上传记录，须先安排受控迁移。不要清空原库。图片保留在原站 R2，头像和帖子图片通过短时授权操作。原网址和 ChatGPT 登录保持不变。
5. 查看 [线上版本](https://wasd-gaming.shiningorchid8.chatgpt.site/version.json) 的 `commit`、`target` 和 [接口状态](https://wasd-gaming.shiningorchid8.chatgpt.site/api/1/health) 的 `X-WASD-API-Commit` 响应头。重复运行已上线提交只做校验。

### 开发和恢复

- 前端位于 `src/`，业务接口从 `worker/app.mjs` 挂载。Cloudflare Builds 独立运行 `node scripts/build-worker.mjs --api-only`，避免依赖前端 Vite 构建。
- 在 `drizzle/` 追加依次编号的 `NNNN_description.sql`，每条语句用 `--> statement-breakpoint` 分隔。只允许新增表、索引、兼容字段。必填新列须有常量默认值。保留已执行的所有文件及原内容。D1 的 `d1_migrations` 表记录文件名和哈希，待应用语句与记录在同一事务中提交。
- 候选后端准备 D1 或健康检查临时返回 `503` 时，发布任务最多自动重试三次，分别等待 5、15 和 30 秒。每次重新核对 `main` 的最新提交并取得短期签名。提交变更、权限错误或构建不匹配时立即停止。
- 构建、迁移或切换前的预检最终失败时保留当前版本。若 Cloudflare 构建失败，先在对应 Worker 的 Builds 页面重试当前主分支，再重跑同一提交的 GitHub 发布。回退业务代码使用新提交，并保留已应用的兼容迁移，不重置数据库。
- Sites 的固定入口负责登录、路由、媒体存储及签名。更改网关自身、`.openai/hosting.json`、平台绑定或签名密钥时要通过 Sites 另行更新入口。`WASD_GATEWAY_JWK` 只在 Sites 的加密环境中，`deploy/gateway-public.json` 只含公钥。
