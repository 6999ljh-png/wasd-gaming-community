# WASD 游戏社区

WASD 用 React、TypeScript 和 Vite 构建前端，用 Supabase Auth、Edge Functions、PostgreSQL 和 Realtime 处理登录、组队与聊天。[原始设计稿](https://www.figma.com/design/NR9eJoy1Hw2HQtK2oXXkY8/wasd)

## 本地开发

在仓库根目录使用 Node.js 24 和 npm。应用入口是 `index.html` 和 `src/main.tsx`。

```sh
npm ci
npm run dev
```

开发服务器默认使用 3000 端口。正常启动页面会连接 `src/utils/supabase/info.tsx` 指定的项目。若只想试跑双排和私信，请使用下方的隔离测试，避免写入线上项目。

## 测试和构建

```sh
npm run typecheck
npm test
npm run build
```

`npm test` 在内存中的 PGlite 数据库执行全部迁移和 Hono 路由测试。浏览器测试使用独立的 Chromium 会话，登录、外部网络和 Realtime 传输由本地测试环境模拟。两个玩家使用同一套 Edge 路由和数据库。

```sh
# 没有 /usr/bin/chromium 时，先安装 Playwright 的浏览器
npx playwright install chromium
# 自动重新构建前端，在 127.0.0.1:4173 启动临时测试服务器
npm run test:e2e
# 安装 Deno 2 后，可单独检查 Edge Function
npm run check:edge
```

## 部署这一版

原站点的匹配接口与本版不同。先确认目标项目，备份数据库，再按顺序更新数据库、函数和前端。推荐先在测试项目验证两个真实账号的登录与 Realtime 连接。

1. 在 Supabase 的 SQL Editor 中按文件名顺序各执行一次 [双排和实时通知](src/supabase/migrations/20261227000100_duo.sql)、[好友私信](src/supabase/migrations/20261227000200_friend_chat.sql)、[论坛表情](src/supabase/migrations/20261227000300_post_reactions.sql)。使用 Supabase CLI 管理迁移的项目可在 `src` 目录关联项目后用 `supabase db push` 代替手工执行。
2. 第一份迁移保留已有的 `kv_store_b33c7dce` 数据，为空项目创建同名表，并限制浏览器直接读写该表。本站统一通过 Edge Function 访问它。如果还有别的客户端直接读写此表，请先迁移这些客户端。
3. 在 Supabase 的 Realtime publication 中确认 `public.wasd_signals` 已启用。该表只有接收者 ID、事件类型和版本，行级策略只允许用户读自己的通知。房间和私信内容由认证接口返回。请勿将房间表或 KV 表加入实时发布。
4. 在 `src` 目录中使用已登录的 Supabase CLI 执行 `supabase functions deploy make-server-b33c7dce --project-ref <项目引用>`。函数入口保留原有 URL。检查函数环境中的 `SUPABASE_URL`、`SUPABASE_ANON_KEY` 和 `SUPABASE_SERVICE_ROLE_KEY`。服务角色密钥只能放在后端。
5. 确认前端的项目引用和公开 anon key 对应同一个 Supabase 项目。在仓库根目录执行 `npm run build`，将 `build/` 作为静态站点目录。Vercel 配置也在仓库根目录。

## 双人验收

1. 分别用普通窗口和无痕窗口登录不同账号。选择相同游戏和模式开始匹配。开麦选项表示愿意使用游戏内语音，网站提供文字聊天。
2. 在房间互发消息，刷新其中一个窗口，确认还能回到原房间。双方有 60 秒确认准备。游戏 ID 可以留空，只有两人都准备后才显示对方填写的 ID。
3. 点击“加为好友”，检查双方的好友列表。沿用原项目的直接互加方式。退出后在好友页继续私信，检查未读数，确认房间聊天没有混入私信。
4. 另测取消排队、切换游戏和断网后重连。房间保存最近 50 条消息，退出后清除。连续 45 秒没有心跳的席位失效，过期数据在下次查询或匹配时清理。好友私信保留历史，当前界面显示最近 100 条。
