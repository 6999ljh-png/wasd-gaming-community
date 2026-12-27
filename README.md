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
npm run typecheck
npm test
npm run build
```

自动化测试使用 Node 内置 SQLite 执行相同迁移和 API，通过内存对象模拟文件存储。构建脚本将 Vite 输出的完整前端及 Worker 打包进 `dist/server/index.js`，并复制部署配置与迁移。实际运行需要 Sites 提供的 `DB` 和 `BUCKET` 绑定。D1 每批操作事务化，排队、消息去重、报名名额检查与计数均在服务端处理。以后只追加迁移，请勿修改已部署的 SQL。

站点配置为 `.openai/hosting.json`，部署需要对应站点的发布权限。Git 不存放凭证、实际数据或上传文件。原项目独立版与 PostgreSQL 版保留在 `codex/wasd-release` 分支。

## main 自动发布

每次推送或合并到 `main` 都会触发 [WASD production](https://github.com/6999ljh-png/wasd-gaming-community/actions/workflows/deploy.yml)。也可在 Actions 中选择 `main` 后使用 **Run workflow**。工作流分两步执行。

1. 在 Node.js 24 下按锁文件安装依赖，执行类型检查、测试和生产构建。只有公开前端文件组成的 `dist/frontend.json` 会传入发布任务。
2. 发布任务确认当前 `main` 仍指向本次提交，通过 GitHub OIDC 签发与本次文件内容绑定的短期凭证。站点验证仓库 ID、工作流、分支和生产环境，先写入静态文件，再切换生效版本。最后逐一核对线上文件和 API 健康状态。无需配置个人访问令牌或 Sites 密钥。

在[原站点](https://wasd-gaming.shiningorchid8.chatgpt.site)重新打开或刷新页面即可使用已发布版本，正在匹配的页面不会被强制刷新。[线上版本](https://wasd-gaming.shiningorchid8.chatgpt.site/version.json)中的 `commit` 对应 GitHub 提交，`run` 对应工作流编号。`source: sites` 表示正在使用 Sites 内置版本。

### 发布范围和回退

- 页面、样式、图片、前端功能等变更可直接自动发布。站点只接收受限的静态文件，上传图片、账号、聊天记录和数据库均与发布包隔离。请仅授权可信人员向 `main` 写入代码，特别留意工作流和客户端脚本的改动。
- Workers 服务端、运行依赖、数据库迁移或站点绑定变化时，流程会在切换前停止并提示 `Publish this main revision in Sites`。用原 Sites 项目发布该版完整代码，保留 `DB` 和 `BUCKET`，再重跑最新 `main` 的工作流。公开站点的原生部署需要站点所有者权限，不能在 GitHub 中保存临时 Sites 凭证。
- 构建或文件写入中断不会切换版本。发布后核验失败时，先检查线上版本和 Actions 日志。需要回退前端时，将有问题的提交用 `git revert` 撤销并推到 `main`，新提交会按正常流程发布。请勿重跑旧提交覆盖新代码。
