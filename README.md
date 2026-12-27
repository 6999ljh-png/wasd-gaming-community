# WASD 游戏社区 1.0

从选择游戏到找到队友、进入房间，再到互加好友、约下一局。保留原项目的 React、TypeScript、Vite 和 Supabase 结构，新增可在本机独立运行的版本。[原始设计稿](https://www.figma.com/design/NR9eJoy1Hw2HQtK2oXXkY8/wasd)

## 先玩一局

**已下载成品包**　完整解压后，Windows 双击 `sample.cmd`，Mac 双击 `sample.command`。切换到空白社区时，用 `start.cmd` 或 `start.command`。详见[启动、使用和备份说明](runtime/使用说明.md)。

**从源码运行**　在仓库根目录使用 Node.js 24 和 npm。

```sh
npm ci
npm run demo
```

打开 http://127.0.0.1:3001 。体验版会创建示例玩家、动态和活动，无需 Supabase 账号。点“开始匹配”，选游戏和模式，再点“开始匹配”。搜索时点“打开队友窗口”，用第二个玩家开始匹配。两个窗口都可以发消息、确认准备和加好友。

双方在 60 秒内确认准备后，才会显示各自填写的游戏 ID。站内提供文字聊天，开麦选项表示愿意在游戏中使用语音。超过 45 秒没有心跳的席位会失效。房间内保留最近 50 条消息，退出后清除。好友私信独立保存，界面显示最近 100 条。

## 开始自己的社区

```sh
# 首次运行或修改源码后构建。运行过 npm run demo 时已有构建产物
npm run pack:app
npm start
```

自用版在 http://127.0.0.1:3000 。用邮箱和密码注册本机账号，邮箱只用作登录名。两个独立浏览器或普通窗口和无痕窗口可分别登录不同账号。自用版没有示例玩家，匹配需要另一位玩家按相同条件入队。

- 首页、游戏专区、搜索、热门讨论、排行榜和游戏库可直接浏览。进入资料页可编辑头像、偏好和游戏时长，下载带二维码的玩家名片。
- 论坛支持图文发帖、回复、收藏、点赞和表情互动。活动可创建、报名、退出和取消，名额由数据库统一控制。
- 好友和消息页提供私信及未读提醒。支持简体中文、繁体中文、英语、深浅主题和手机布局。按 Ctrl+K 或 ⌘K 打开搜索。
- 本机版使用 Node.js、PGlite 和服务器发送事件，复用线上版的 Hono 路由及 SQL。个人数据在 `standalone/my-data`，示例数据在 `standalone/sample-data`。两个目录独立，包含账号、数据库和上传的图片。停服后再复制备份。不要把包含个人数据的目录打包分享。
- 独立版默认只监听本机，无邮箱找回功能。分享链接和名片二维码指向当前服务。离线页只缓存连接提示，不缓存私信和 API 响应。

## 构建与测试

```sh
npm run typecheck
npm test
npm run pack:app
npm run test:app
# 若系统没有 /usr/bin/chromium，首次执行浏览器测试前先安装 Chromium
npx playwright install chromium
npm run test:portable
npm run test:e2e
# 安装 Deno 2 后检查线上函数入口
npm run check:edge
```

| 命令 | 验证内容 |
|---|---|
| `npm test` | 在内存 PostgreSQL 中执行迁移、接口、权限、计数及并发行为测试 |
| `npm run test:app` | 在临时数据目录启动独立版，检查注册、重启恢复、退出登录、两个体验身份与重复启动保护 |
| `npm run test:portable` | 重新打包后用 Chromium 操作真实本机服务和数据库，覆盖双人房间、发布、通知、活动、资料、语言和移动端 |
| `npm run test:e2e` | 构建前端并运行托管模式浏览器测试。Supabase 身份和 Realtime 传输由本地环境模拟，实际执行应用接口和 SQL |

在没有个人数据的干净源码目录里完成 `npm run pack:app` 后，用 Python 3.9 或更新版本生成通用压缩包。

```sh
python3 runtime/release.py --out dist
```

如需同时生成自带 Node.js 的 Windows x64 和 Apple 芯片 Mac 包，将 [Node.js 24.22.3 官方发行文件](https://nodejs.org/dist/v24.22.3/) 中的 `node-v24.22.3-win-x64.zip` 和 `node-v24.22.3-darwin-arm64.tar.gz` 放入同一目录，运行时追加 `--runtimes 目录路径`。脚本核对 SHA-256 后，按白名单收录代码、静态资源、迁移、运行时和许可证。

## 多人在线部署

托管版使用 Supabase Auth、PostgreSQL、Storage、Realtime 和 Edge Functions。部署不会上传本机示例内容。请先在测试项目用两个真实账号验收，再切换正式环境。涉及已有项目时先备份数据。

1. 在 Supabase SQL Editor 中按顺序执行尚未应用的迁移。也可从 `src` 目录关联项目后用 `supabase db push` 管理迁移。已安装前三个迁移的项目只需执行第四个。
   1. [双排和实时信号](src/supabase/migrations/20261227000100_duo.sql)
   2. [好友私信](src/supabase/migrations/20261227000200_friend_chat.sql)
   3. [论坛表情](src/supabase/migrations/20261227000300_post_reactions.sql)
   4. [社区互动、活动和通知](src/supabase/migrations/20261227000400_community.sql)
2. 第一份迁移保留已有 `kv_store_b33c7dce` 数据，并收紧浏览器直接访问权限。如有其他直接写该表的客户端，请同步改用服务端接口。只把 `public.wasd_signals` 加入 Supabase Realtime 发布。行级策略只允许用户读取自己的信号，房间和消息正文由认证接口返回。
3. 在 Auth 设置站点 URL、回调地址和邮箱验证策略。为函数提供 `SUPABASE_URL`、`SUPABASE_ANON_KEY` 和仅后端可用的 `SUPABASE_SERVICE_ROLE_KEY`。头像和帖子图片会使用公开 Storage 存储桶 `make-b33c7dce-avatars` 和 `make-b33c7dce-posts`。管理接口要求服务端授予 `app_metadata.role` 值 `admin`。
4. 安装并登录 Supabase CLI，进入 `src` 目录执行 `supabase functions deploy make-server-b33c7dce --project-ref <项目引用>`。保留函数 JWT 校验。
5. 在仓库根目录的 `.env.local` 或托管平台构建环境同时设置 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_ANON_KEY`。使用同一项目的 URL 和公开 anon JWT。两项都不设置时会沿用原始导出的 `src/utils/supabase/info.tsx`，开发前请确认目标。**切勿把服务角色密钥写入前端变量。**
6. 在仓库根目录执行 `npm run dev` 可调试托管版前端。执行 `npm run build` 后将 `build/` 发布到站点根目录。仓库内含 Vercel 配置。验收邮箱验证、图片上传、两账号匹配、刷新重连、双方准备、退出房间后继续私信、活动名额与通知。

入口文件为 `index.html` 和 `src/main.tsx`。本说明适用于 1.0，`src` 下随早期设计导出的开发记录仅供参考。
