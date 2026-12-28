# WASD 在线社区

[打开 WASD](https://wasd.6999ljh.workers.dev/) · [发布记录](https://github.com/6999ljh-png/wasd-gaming-community/actions/workflows/deploy.yml) · [线上版本](https://wasd.6999ljh.workers.dev/version.json) · [服务状态](https://wasd.6999ljh.workers.dev/api/1/health)

React 和 Vite 构建的前端、Hono API、登录、匹配和上传文件均由 Cloudflare 提供。网站直接使用自己的域名，分享链接和安装到桌面的入口均跟随当前域名。

## 注册与匹配

- 点击“登录 / 注册”，选择“注册”，填写昵称、账号和至少 8 位独立密码。账号使用 3 到 40 个英文字母、数字或下划线。账号密码注册无需邮箱。建议立即在「我的 → 账号安全中心」绑定邮箱或 Steam。
- Google 新用户通过验证后，只需填写玩家昵称并完成注册安全检查。已有 WASD 资料的玩家请选「已有账号」，用原登录名和密码绑定，避免创建第二份资料。
- 选择相同游戏与模式进入公共队列。排队中的“复制匹配链接”会预选这两个条件。链接不包含账号、队列票据或房间 ID，也不会预留队友。
- 随机双排可选择区服、熟练度与开麦偏好，选择会按账号和游戏保存在当前浏览器中。双方都指定区服时必须一致，任何一方要求相同语音偏好时必须一致。双方都填写熟练度时先找同等级，双方都等满 12 秒可相差一级，都等满 30 秒才放开等级。任一方选「不限」时该项不受限。已拉黑的玩家不会配成队友。
- 想和指定好友组队，打开[好友](https://wasd.6999ljh.workers.dev/#/friends)或私信，点手柄图标。也可以在「随机双排」里选好游戏、模式与区服，再点「邀请好友」。邀请 2 分钟内有效，好友接受后直接组成专属双人房，无需进入公共队列。
- 点底部的邀请卡片即可接受、婉拒或撤回。每人同时只能发出一份邀请，最多收到五份。发出邀请后请先撤回再进入公共队列。接受邀请或开始随机匹配会清空其他收到的邀请。发出邀请的设备退出登录或被撤销后，待处理的邀请失效。
- 排队或进房后，点右上角的减号收起。继续在站内浏览时，底部卡片会提示匹配结果和队伍新消息，点它即可返回。要结束匹配请点「取消搜索」或「退出房间」。未发送的私信和队伍消息仅在当前页面内存中暂存，刷新或退出账号后清空。退出房间也会清空该房间的草稿。
- 两位玩家有 60 秒准备。双方均准备后才会显示对方填写的游戏 ID。无心跳 45 秒后席位失效。退出后清除房间文字记录，已提交的单条举报证据会保留到处理完成。加为好友后可另开私信，开麦选项指游戏内语音偏好。
- 登录名和密码不随个人资料公开。玩家昵称、头像、简介、偏好、公开发布的内容与活动报名可以被其他访客看到。头像与发帖图片在发布后公开。请勿发布隐私信息。玩家可在编辑资料页注销自己的 WASD 账号。

## 好友、隐私与社区管理

- 已有好友关系会保留。新申请需对方同意，14 天后失效。发起人可以取消，被拒绝后 24 小时内不能再次申请。只有好友可以私信。
- 登录后，在线页面会收到好友申请、双排邀请、私信、匹配状态和队伍聊天的更新提示。好友页和队伍聊天显示「实时同步」或「定时刷新」。网络断开、页面在后台或设备不支持实时连接时，以重新拉取的记录为准。页面恢复后自动重连。这里的更新只在站内显示。
- 在[隐私与安全](https://wasd.6999ljh.workers.dev/#/privacy)中可单独关闭好友申请、好友双排邀请或在线状态。关闭邀请会清空收到的待处理邀请，保留已加入的房间。解除好友关系会一并结束双方的专属房间和待处理邀请。拉黑会解除好友关系、取消双方的申请、结束两人共同的匹配房间，阻止彼此私信和再次匹配。解除拉黑后需要重新申请。公开内容仍可被未登录访客浏览。
- 可以举报玩家、帖子、评论、活动以及收到的单条私信或房间消息。房间消息请在离开前举报。后台只展示被举报的消息，无法查看整段对话。「我的举报」可查看最近 30 条进度。处理完毕会清空举报中的证据文本、附件链接和补充说明。
- [社区管理](https://wasd.6999ljh.workers.dev/#/admin)要求通过「账号安全中心 → 邮箱验证码」绑定管理员邮箱，再用当前 WASD 密码为本次登录解锁 15 分钟。只使用 Google 登录、填写同名邮箱作为登录名或修改昵称都不会取得权限。可手动锁定，退出或解绑后权限立即失效。
- 管理员可以审核内容、移除被举报的帖子或消息、禁言、封禁、提前解除限制。封禁会退出所有设备并结束匹配。限制可选 1 小时、1 天、7 天或 30 天。每次决定都要填写理由，操作记录仅供管理端查看。
- 管理员名单由部署方在 D1 的 `moderation_owners` 表维护，线上接口无权增加管理员。仅保存管理员已核实邮箱对应的 `account_links.subject` 摘要，使用与邮箱验证服务一致的归一化规则。不要将邮箱地址、摘要或私钥提交到仓库。移除管理员时应一并清理该身份对应的 `moderation_sessions`。

## 注册与发帖保护

Cloudflare Turnstile 用于注册、频繁尝试密码登录与短时间内连续发帖。普通登录不主动加载验证框。验证必须匹配正式站点域名与当前操作，验证服务异常时可在保留输入的情况下重试。后端同时执行账号和请求来源限速。

生产部署通过 `WASD_TURNSTILE=1` 启用验证。站点公钥在 `worker/challenge.mjs` 中，验证密钥只配置为 A、B 两个私有 Worker 的 `TURNSTILE_SECRET`，不得放到前端、GitHub 或构建日志。更换域名或轮换密钥时同步核对组件允许的域名与两套绑定。候选版本缺少密钥会中止发布。测试使用本地模拟的验证服务。

## 登录与安全

- 点击「使用 Gmail 验证码登录」可用 Gmail 验证邮箱归属。「邮箱验证码」支持 Gmail 和其他邮箱。两者使用同一条邮箱绑定，验证码均由 Cloudflare Access 发送，在 Cloudflare 验证页填写。也可以选择「Steam 登录」在 Steam 官网授权。首次验证后，选「已有账号」并输入原 WASD 账号与密码可保留原有社区数据。选「新建账号」会创建独立的玩家资料。
- Google 一键登录启用后，Google 官方按钮会替代 Gmail 专用验证码按钮。Gmail 仍可走「邮箱验证码」。Google 绑定使用账号的稳定标识 `sub`，和邮箱验证码分别管理。即使邮箱一样，也要使用原 WASD 密码确认绑定。
- 使用 Google 快速创建的账号默认没有 WASD 登录名和密码。添加或移除通行密钥、设置首个登录名和密码、注销时须重新验证同一个 Google 账号。验证仅限当前设备和本次操作，3 分钟内有效。绑定其他登录方式或解绑 Google 前请先设置密码。
- 在支持 WebAuthn 的系统浏览器打开「我的 → 账号安全中心 → 通行密钥 → 添加密钥」，验证身份后按设备提示操作。每个账号最多 8 把，可用面容、指纹或设备 PIN 登录。设备持有私钥，WASD 保存公钥和凭据标识，不接收生物识别信息。移除单把密钥会退出其他设备，系统保存的副本可以自行删除。
- 旧登录名即使长得像邮箱，也没有验证过归属。先用原密码登录，打开[账号安全中心](https://wasd.6999ljh.workers.dev/#/security)主动绑定邮箱、Steam 或已启用的 Google 登录。每个外部身份只能绑定一个 WASD 账号，每个玩家每种方式限绑一个。绑定、解绑和修改密码都需要当前密码。
- 「忘记密码？」只使用已绑定的身份。完成验证后请在同一个浏览器中于 10 分钟内提交新密码。修改或重设密码会让所有旧会话和未使用的找回凭据失效。通过找回流程重设密码还会撤销全部通行密钥，需要重新添加。在安全中心用当前身份修改密码时会保留已有密钥。解绑一种登录方式也会退出其他设备。若忘记密码且未曾绑定有效的找回方式，无法证明归属并自助重置。
- 默认记住登录 30 天。取消勾选后使用会话 Cookie，服务端最多保留 24 小时。安全中心支持单独退出设备或退出全部其他设备。设备名称来自浏览器报告的系统与浏览器类型。
- D1 保存外部身份的摘要和遮挡后的显示名称。验证码在 Cloudflare Access 输入，Steam 密码只在 Steam 输入。WASD 不保存验证码、Steam 密码或第三方登录令牌。注销 WASD 账号会清除本站绑定，第三方的验证记录按各自服务的保留规则管理。

### Google 一键登录

由项目所有者在 [Google Auth Platform 客户端](https://console.developers.google.com/auth/clients) 选择或创建 Web 应用类型的 OAuth 2.0 客户端。将 `https://wasd.6999ljh.workers.dev` 加入「已获授权的 JavaScript 来源」，无需添加重定向 URI。面向普通玩家时按 Google 的要求配置外部受众和发布状态。参见 [Google 官方设置说明](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)。

在 D1 的 `google_auth_config` 表配置唯一一行，`id` 为 1，`client_id` 为该 Web 应用的公开客户端 ID。也可通过 Worker 的 `GOOGLE_CLIENT_ID` 环境变量覆盖。没有配置时，页面保留 Gmail 验证码登录入口，不加载 Google 的 SDK。任何环境都无需向网站提供 Google 客户端密钥。

Google Identity Services 的官方按钮在登录、找回和主动绑定时使用。浏览器通过同源 POST 提交签名凭据，Worker 校验签名、签发者、受众、邮箱验证状态、有效期、一次性随机数和发起验证的浏览器。WASD 不申请读取 Gmail 邮件的权限，不保留原始身份令牌。Google 一键登录独立于 Cloudflare Access 的邮箱验证码席位。

### 验证服务配置

邮箱使用 Cloudflare Access 的独立 OIDC 应用「WASD 邮箱验证」。仅允许 One-time PIN 登录方式，开放 `openid` 和 `email` 两个范围，使用授权码和 S256 PKCE。回调地址固定为 `https://wasd.6999ljh.workers.dev/api/1/auth/email/callback`。Access 组织会保留通过验证的身份并计算席位。[免费计划](https://www.cloudflare.com/plans/zero-trust-services/)的上限为 50 个用户，按整个组织计算。[配额用尽](https://developers.cloudflare.com/cloudflare-one/team-and-resources/users/seat-management/)会阻止新用户通过这种方式验证。公开推广前请检查名额，规模扩大时可迁移到带自有发信域名的事务邮件服务。账号密码和 Steam 独立运行。

Steam 登录使用 [OpenID 2.0](https://partner.steamgames.com/doc/features/auth#website)，服务器向固定的 Steam 社区端点复核签名响应，回调为 `/api/1/auth/steam/callback`。所有验证流程都要求原浏览器的一次性状态和安全 Cookie。更换域名时同步修改生产站点地址、Access 回调和已登记的 OIDC 配置。`worker/auth-providers.mjs` 内的 Client ID 是公开标识，无需客户端密钥。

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

本地测试只使用临时 SQLite、D1 和 KV。最后一步会用 Wrangler 试打包，并在 Miniflare 中验证入口、两套应用服务、静态文件、迁移、登录和图片上传删除。双账号测试会经过实际 WebSocket 升级，核对权限、站内提示、匹配状态和会话撤销。测试还会在保留会话和头像的情况下切换服务，确认账号和图片仍然可用。测试签名密钥只存在内存中。邮箱、Google 与 Steam 的上游响应使用本地模拟，覆盖回调、一次性验证、账号绑定、设备失效和找回。不会发送真实邮件或要求开发者登录 Steam。

浏览器测试需要先构建前端和 Worker。首次运行先执行 `npx playwright install webkit chromium`，然后执行以下命令。

```sh
npx playwright test tests/home-layout.spec.mjs tests/safety-flow.spec.mjs tests/identity-flow.spec.mjs tests/party-flow.spec.mjs
```

WebKit 检查手机布局、好友与隐私、社区管理、匹配偏好、实时提醒与断线回退。双排测试以独立的浏览器会话访问本地 Worker、D1 和 Durable Objects，验证邀请、撤回、隐私开关、房间恢复与双方确认后交换游戏 ID。Chromium 使用虚拟验证器、本地 Google 和注册验证服务，验证快速创建账号、通行密钥添加、登录与撤销、首个密码设置。测试所用账号和签名材料均为临时数据。

## 从 main 发布

1. 推送或合并到 `main`。GitHub Actions 执行类型检查、测试、构建和本地集成验证。Cloudflare Workers Builds 同时制作相同的前端和后端。两个构建都关闭了预览分支。
2. `wasd` 是唯一公开的 Worker。它根据共享 D1 的 `wasd_publication` 记录，通过服务绑定 A 或 B 把请求交给对应的私有 Worker。只更新当前未接收用户流量的服务。每个服务的前端使用 Workers Static Assets，API 和图片路径分别是 `/api/1/` 和 `/media/`。
3. GitHub 将提交、静态资源、Worker、数据库迁移和存储标识与候选版本逐项比对。只有 production 环境中当前主分支的发布工作流能用短期 OIDC 身份批准切换。GitHub 无需保存 Cloudflare 令牌。
4. 候选版本检查静态首页和 KV，随后在事务中执行增量迁移，最后原子切换 D1 的版本记录。临时准备错误会重试三次。核对失败或迁移报错会保留旧版服务。发布成功后会逐个检查线上文件的内容和提交号，并核对 API 版本、健康状态及未登录会话。
5. 如果构建失败，修复后向主分支提交更新。若只是服务暂时不可用，可在 Cloudflare 重试对应构建，然后重新运行同一提交的 GitHub 工作流。要回退业务代码，请保留已应用的 SQL，使用新提交重新发布。

## 存储与配置

- 在 `drizzle/` 按顺序追加 `NNNN_description.sql`，每条语句用 `--> statement-breakpoint` 分隔。可以新增表、索引和兼容字段。已应用的文件名及校验值记录在 D1 的 `d1_migrations` 中，不能改写。
- D1 `wasd-1096243462-data` 存储账号、匹配、帖子、图片归属和发布状态。Workers KV `wasd-1096243462-images` 保存头像及帖子图片。单张最大 5 MiB，新图片最多 3600 万像素，长宽各不超过 10000 像素。上传和读取时过滤 JPEG、PNG、WebP 和 GIF 中的定位、注释等元数据，保留 JPEG 显示方向。未发布的草稿仅上传者可预览，24 小时后失效。公开读取前检查 D1 中的头像和帖子引用。删除帖子、替换头像、注销时先撤销无引用文件的访问，再清理 KV。升级前未被引用的图片不会自动删除。中断的清理会在后续登录、上传或注销时重试。KV 的跨地区同步可能有短暂延迟，请留意[免费额度](https://developers.cloudflare.com/kv/platform/pricing/)。
- A 和 B 对应 `wasd-gaming-community`、`wasd-gaming-community-b`。两者在构建设置中使用 `NODE_VERSION=24`、`WASD_D1_ID` 和 `WASD_KV_ID`。构建命令为 `node deploy/worker-build.mjs build a`，部署命令为 `node deploy/worker-build.mjs deploy a`。B 将末尾的 a 换成 b。存储校验值与正式网址在 `deploy/production.json`。
- A、B 各自绑定名为 `SIGNALS` 的 SQLite Durable Object 类 `PlayerSignals`，由 `deploy/builds.mjs` 声明和迁移。每个玩家单独连接，休眠时由运行时回复心跳。连接不传递聊天正文、玩家 ID 或令牌。通知时重新检查 D1 会话，所有数据仍从已有 HTTP 接口按权限读取。发布切换后浏览器通过 `/api/1/updates` 识别服务变化并重连。更换正式域名还会改变通行密钥的 RP ID，须提前确保玩家有其他可用登录方式。
- 固定路由源码在 `worker/router.mjs`。路由层的绑定名为 `A`、`B`、`DB` 和 `WASD_ORIGIN`。修改这个基础入口、域名或账号资源绑定时需同步 Cloudflare 配置。正常的前端、API、登录、图片处理和增量数据库更新只需要提交 `main`。
