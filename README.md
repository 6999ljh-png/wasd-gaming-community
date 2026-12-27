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

推送或合并到 `main` 后，[WASD production](https://github.com/6999ljh-png/wasd-gaming-community/actions/workflows/deploy.yml) 会检查类型、运行测试、打包页面与 API，并在隔离的 Cloudflare 本地环境重放迁移、验证注册及会话。发布任务只接收通过检查的构建产物和同一提交的迁移。请仅让可信人员写入 `main`。

[原网址](https://wasd-gaming.shiningorchid8.chatgpt.site) 保留 Sites 入口和 ChatGPT 登录。[线上版本](https://wasd-gaming.shiningorchid8.chatgpt.site/version.json) 的 `commit` 和 `run` 对应 GitHub 提交及工作流编号。`target` 有值时，业务 API、玩家 D1 和上传 R2 已切换到绑定的 Cloudflare 账号。未连接时，兼容的页面仍可自动更新，涉及接口或数据库变更的版本会在切换前停止。

### 首次连接 Cloudflare

1. 在希望托管 WASD 的 Cloudflare 账号上启用 Workers 的 `workers.dev` 子域和 R2，确认该账号的用量与费用设置。记录账号 ID。在 [API Tokens](https://dash.cloudflare.com/profile/api-tokens) 创建只限此账号的令牌，授予 Workers Scripts、D1 和 Workers R2 Storage 的编辑权限。
2. 在 [GitHub Actions Secrets](https://github.com/6999ljh-png/wasd-gaming-community/settings/secrets/actions) 新建两项仓库密钥 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN`。也可使用同名 `production` 环境密钥。不要使用 Global API Key，不要把令牌提交到 Git 或发到聊天里。
3. 打开 [WASD production](https://github.com/6999ljh-png/wasd-gaming-community/actions/workflows/deploy.yml)，选择 **Run workflow** 和 `main` 发起新运行，或等下一次推送。不要重跑旧任务。查看发布摘要、线上版本和 `/api/1/health` 返回的 `X-WASD-API-Commit`。

首次运行会按需创建 `wasd-1096243462-data` 和 `wasd-1096243462-media`。后端分别使用 `wasd-1096243462-a` 和 `wasd-1096243462-b`，两个版本共享同一套 D1 和 R2。新后端就绪并通过网关签名验证后，Sites 的 D1 才会一次性改写当前页面版本和后端地址。首次切换前如原站已有玩家、帖子、活动或上传记录，流程会停止。先安排受控迁移和核对数据，切勿清空原库。切换后若授权丢失，流程会停止，保留已启用的服务。

### 开发和回退

- 页面改动在 `src/`。业务接口从 `worker/app.mjs` 挂载，通过 `worker/cloud.mjs` 打包为 `dist/api.mjs`。GitHub 不向网站发送可执行后端代码或 SQL。数据库和后端由 Wrangler 使用 Cloudflare 官方接口部署。
- 在 `drizzle/` 追加顺序编号的 `NNNN_description.sql`，每条语句用 `--> statement-breakpoint` 分隔。自动迁移允许新增表、索引和兼容字段。必填新列须有常量默认值。已执行的文件不能改名、改内容或删除。D1 的迁移记录名包含文件摘要，迁移完成后即使切换失败也要保留这份文件。
- 构建、迁移或新后端检查失败时，线上继续使用原版本。已完成的兼容迁移会保留。若上线后的核验失败，先看 `version.json` 和运行日志。回退业务代码时，用新提交还原有问题的代码并保留已执行的迁移，不要对生产库做重置。
- Sites 上的固定入口负责静态文件、登录、路由与签名验证。其部署逻辑、`.openai/hosting.json`、站点绑定和签名密钥变更仍需要站点所有者通过 Sites 发布。`WASD_GATEWAY_JWK` 只保存在 Sites 的加密环境变量中，`deploy/gateway-public.json` 只含公钥。GitHub 通过与生产工作流、分支和发布包绑定的短期 OIDC 凭证切换版本。
