# 本机服务与桌面外壳

[决策记录 0020](adr/0020-desktop-shell-and-local-service.md)定了形态：用户下载开源版、在自己电脑上跑，浏览器连不到 A 股的数据源和券商、
Key 也不能放进前端，所以前端与数据源之间有一层**自己的本机服务**，桌面外壳用 Electron。这一页写这两样东西现在是什么样（#323 搭的骨架）、各进程怎么分工、
怎么鉴权、前端怎么跟它说话。行情推送的服务端（WebSocket）在 #324 搭好了；OKX 公开行情在 #404、OKX 模拟盘账户（只读，密钥加密存盘）在 #405 接上；模拟盘下单（经执行网关）在 #407 接上。

**不变量：前端只连本机服务，不直连任何数据源或券商；Key 与下单只在本机服务里。**

## 进程模型

```mermaid
flowchart LR
  subgraph shell["桌面外壳（Electron）"]
    main["主进程<br/>只拉起、监管、开窗口"]
    service["本机服务<br/>utilityProcess · Node<br/>packages/service"]
    page["窗口里的界面<br/>katana://app"]
  end
  main -- "init（token）/ shutdown<br/>私有消息通道" --> service
  service -- "ready（端口）" --> main
  main -- "IPC：地址与 token<br/>只给界面的主页面" --> page
  page -- "HTTP · 127.0.0.1:随机端口<br/>Authorization: Bearer" --> service
```

- **桌面外壳**（`packages/desktop`）：主进程不跑业务，只管服务的生死与窗口。服务跑在 Electron 的 utilityProcess 里；窗口用自定义协议
  `katana://app` 载入打包好的界面（来源固定，localStorage / IndexedDB 跨启动稳定；服务的端口每次随机，要是用 `http://127.0.0.1:端口` 托管，每次启动来源都变，工作区存档就丢了）。
- **本机服务**（`packages/service`）：TypeScript，只用 `node:http`。两个入口：`child.ts`（外壳里的 utilityProcess）、`standalone.ts`（开发时 Node 直接跑，`pnpm dev:service`）。
- **开发**：开发服务器（`pnpm dev`）里的界面连独立起的服务：服务监听后写一个只有当前用户读得了的交接文件，开发服务器的插件（`scripts/service-handoff-plugin.ts`）
  在同源的 `/__katana/service` 上把地址与 token 交给页面。也可以让外壳的窗口载入开发服务器（`pnpm desktop:dev`），那时服务仍由外壳拉起。
- **网页版**（[0035](adr/0035-web-edition-served-by-the-local-service.md)）：服务自己托管界面（`web.ts` 入口，`site.ts` 托管静态文件），固定端口 7731，界面与服务同源；启动时的一次性登录链接换会话 cookie，页面凭它向同源的 `/__katana/service` 要地址与 token（与开发服务器的插件同一条路径）。别处托管的页面（静态托管、`vp preview`）仍是「未连接」。

## 鉴权

做法照 OpenChart（`server/index.ts` 的 `localAccess`，2026-10-16 读；只照思路自己写），不照 TSP（CORS 全开、不设密码时本机免鉴权，浏览器里任意网页都能调本机服务）。

每个请求依次过三关（`packages/service/src/access.ts`，一个判断函数，HTTP 请求与以后的 WebSocket 升级共用）：

| 关 | 要求 | 不过 |
|---|---|---|
| Host | 必须是 `127.0.0.1:<实际端口>`（挡 DNS 重绑定：别人的域名解析到 127.0.0.1 时，Host 是他的域名；`localhost` 也不行） | 403，不带 CORS 头 |
| Origin | 必须在启动时给的清单里，逐个全等；没有 Origin 的请求也拒 | 403，不带 CORS 头（网页读不到响应） |
| token | `Authorization: Bearer <token>`，比较的是摘要（常量时间，不泄露长度与前缀）；**不接受查询串** | 401，带 CORS 头（界面读得到「token 不对」，去重新找服务） |

- 预检（OPTIONS）带不了凭据，只过前两关，回 204 与 CORS 头，只给这一个来源。
- token 每次启动随机（32 字节，base64url），只在内存里：桌面版经 utilityProcess 的私有消息通道交给服务，再经预加载脚本交给界面主页面；
  不进命令行参数、环境变量、URL、localStorage、日志。开发时经交接文件（0700 的目录里 0600 的文件，读与写之前都查属主与权限，符号链接不认）。
- 只绑 `127.0.0.1`，端口由系统挑（每次启动不同），不开放配置。
- 允许的来源：桌面版是 `katana://app`（开发时让窗口载入开发服务器，则是开发服务器的来源）；独立起的服务默认 `http://localhost:5173` 与 `http://127.0.0.1:5173`，
  开发服务器换了端口用 `KATANA_SERVICE_ORIGINS`（逗号分隔）或 `--origin` 告诉它。来源只认「协议://主机[:端口]」，不接受通配符、路径、`null`。
- 前端那头也设防：交接来的地址只认 `http://127.0.0.1:<端口>`，指到别处不连，免得 token 发给不该收的人。

## 线上约定（v1）

两层：HTTP 只有几个小接口，行情和一切数据都走**一条 WebSocket**。消息的类型、校验和版本号写在市场包的 `packages/market/src/wire/`
（前端和服务共用一份，出口 `@katanaview/market/wire`，不碰 Node 也不碰 DOM，服务的 Node 入口 `--experimental-strip-types` 能直接加载；
依赖规则 `market-wire-pure`、`market-wire-no-node-builtins`，全局变量由 `scripts/market-wire-purity.test.ts` 扫）。
#324 的方案经用户确认（2026-10-16，`docs/decisions.md`），分五个 PR 落地；下表写清哪些现在有、哪些在后面的 PR。

| 东西 | 内容 | 状态 |
|---|---|---|
| `GET /health` | 三关都过才回，见下 | 有（#323） |
| 消息类型、校验、版本、能力声明 | `wire/protocol.ts` | 有（#324 PR1） |
| 服务一侧的通道多路（`createChannelServer`）与前端一侧的链路（`createLinkCore`、`createRemoteSource`） | `wire/serve.ts`、`wire/link.ts`、`wire/remote.ts`，传输无关；测试用内存传输 `wire/memory-link.ts` | 有（PR1），一致性测试保证经线路与直连逐项相等 |
| `POST /ticket`（换一次性票据）与 `GET /ws`（升级） | 鉴权见下；`ws` 依赖，连接、背压、心跳、限流在 `packages/service/src/{server,connection,outbound}.ts` | 有（PR2），真 WebSocket 的协议测试守着 |
| 数据源适配器与能力声明（`sources.watch`） | `packages/service/src/sources.ts`；适配器的声明可以随连接状态变，变了经 `watch` 通知清单的订阅者；正式入口装配 OKX（见下「OKX 数据源」） | 有（PR2；OKX #404） |
| 开发 / 测试入口：模拟市场数据源、测试车道 | `packages/service/src/standalone.ts` → `dev/`；正式入口（`child.ts`、`index.ts`）的依赖图里没有，打包产物也检查 | 有（PR2） |
| 前端的 WebSocket 链路与经服务的数据源 | `src/connections/{service-link,service-sources,service-feeds}.ts`，见下「前端的行情链路」；默认不用 | 有（PR3） |
| 浏览器测试切到经服务 | 现有面板测试改走服务 | PR4 |
| 交易所账户（只读）与密钥配置 | `account.watch` 订阅、`/connections`（HTTP，密钥不走 WebSocket）、`account` / `trading` 能力键，见下「OKX 模拟盘账户」 | 有（#405） |

### 健康检查

`GET /health`，三关都过才回：

```json
{ "ok": true, "service": "katana-service", "protocol": 2, "version": "0.1.0" }
```

`protocol` 是线上约定的版本：响应形状或鉴权方式有不兼容改动时加一，两边（`packages/service/src/protocol.ts` 的 `PROTOCOL_VERSION`、
`src/connections/service/local-service.ts` 的 `SERVICE_PROTOCOL`）一起改；界面见到不认识的版本显示「协议版本不符」。认证之后没有的路径回 404，GET 以外的方法回 405。
不兼容才加一：加 op、加可选字段、加能力键、加错误码都不算，旧界面照常工作（前端读服务发来的帧是宽松的：认不得的帧类型、字段、错误码一律忽略或当 `internal`）。
WebSocket 的子协议名带版本（`katana.v6`），WebSocket 连上后服务先发 `hello`（协议版本与服务版本）。

### WebSocket 的鉴权

WebSocket 不能带 `Authorization` 头，查询串仍然不行（会进日志与历史）。做法：先用 Bearer 走 HTTP `POST /ticket` 换一张**一次性票据**
（10 秒内有效、只能用一次、绑定来源），再用 `new WebSocket(url, ['katana.v6', 'ticket.<票据>'])` 升级——票据在 `Sec-WebSocket-Protocol` 头里，不在 URL 里。
升级请求先过 Host、Origin 两关（与 HTTP 同一个判断函数 `access.ts`），再验票据；不过的在握手阶段拒绝，不建立连接，所以没有「半认证」连接。服务回的子协议只有 `katana.v6`，不回票据。
断线重连要重新换票据（Bearer 仍在内存里）。

握手阶段依次检查，哪一关不过就回对应的 HTTP 状态、不建立连接：路径不是 `/ws`（404）→ Host、Origin（403，与 HTTP 同一个 `access.checkUpgrade`）→ 连接数到上限（503，同时最多 16 条）→
子协议必须是 `katana.v6` 加恰好一个 `ticket.<票据>`（缺失、多个：401）→ 票据（401）。票据存的是摘要（`sha256`），**出示即作废**（不管后面验得过不过），10 秒过期，绑定换票时的 Origin，
所以缺失、重复使用、过期、伪造、别的来源换的票据，都在握手阶段被拒。换票据时用的是哪个身份（桌面版与开发入口的主身份，或测试车道，见下）记在票据上，升级后这条连接只看得到那个身份的数据。

### 连接：背压、限流、心跳、关闭码

`packages/service/src/connection.ts` 管一条连接（通道的开关、能力判断、续传都在 `wire/`，前端与服务共用）：

- **背压**（`outbound.ts`）：每条通道一个出站队列，**通道之间按帧轮流发**（一块大历史不把别的通道挡在后面），控制帧（`hello`、`pong`、`error`、`done`）先发。
  ws 的 `bufferedAmount` 超过 256 KiB 就暂停发；排队的加 `bufferedAmount` 超过 4 MiB 算「堵了」，超过 16 MiB 关连接（1013）。
  堵着时订阅怎么办由 `wire/serve.ts` 的 `WHEN_CONGESTED` 定：K 线、行情**合并**（同一根、同一个品种只留最新，松下来一次放出）；
  逐笔、强平、盘口不能丢也不能合并，**以 `slow_consumer` 结束这条通道**——逐笔与强平的 `error` 帧带 `since`（发到哪一笔了，一笔都没发过就是订阅那一刻），前端按它重订（隔 250ms），不重不漏；盘口重订就是新的整本。请求的回答不受影响。
- **限流**：客户端一帧最多 64 KiB（ws 的 `maxPayload`，超了 1009）；一条连接最多 256 条通道；`open` 每秒超过 200 个回 `rate_limited`；同时最多 16 条连接。起步值，常量在 `wire/serve.ts` 与 `server.ts`。
- **心跳**：前端每 10 秒发一个 `ping`，服务 30 秒没收到任何帧就按 4408 关（私有码：空闲超时）。
- **关闭码**：1002 协议错误（帧不合法、通道 id 重复）、1003 收到二进制帧、1009 帧太大、1013 出站队列超限、1001 服务关闭（先按 1001 关全部连接，等一秒让握手走完）、4408 空闲超时。

### 开发 / 测试入口与测试车道

`standalone.ts`（`pnpm dev:service`）装配模拟市场当数据源（`dev/sim-source.ts`），是**唯一**有模拟数据的入口；设了 `KATANA_OKX=live`（连 OKX 官方的公开行情）或 `KATANA_OKX=fake`（连本地的假 OKX，离线看整条链路）会多装一个 OKX 数据源（带一个内存里的密钥保险箱，服务一停就没了；`fake` 时账户认的那一组密钥是 `dev/fake-okx-account.ts` 的 `FAKE_CREDENTIALS`），写别的值直接退出；浏览器测试要在测试进程里拨假 OKX 的账户时，自己起假 OKX、用 `KATANA_OKX_FAKE_URL` / `KATANA_OKX_FAKE_WS` 把地址交给服务，服务就不再自己起；桌面外壳打包的 `child.ts` 与 `index.ts` 的依赖图里没有 `dev/` 与市场包的 `sim/`
（依赖规则 `no-sim-in-product`、`service-dev-only-via-dev-entry`；打包产物 `service.cjs` 由 `packages/desktop/scripts/check-service-bundle.mjs` 扫标记，`desktop:build` 时跑）。
模拟源声明的交易所（`venues`）是 `sim` 加 `sse`、`szse`、`bse`：模拟 A 股用真实的交易所代号，规则才会照 `rules.ts` 走（#455，见决策记录 0019），按交易所找数据源时这些品种找到的是模拟源。
Node 直接跑这个入口时，先登记 `dev/ts-resolve.mjs`（模拟市场的引入不带扩展名，是给打包器写的）。固定端口用 `--port` 或 `KATANA_SERVICE_PORT`，正式入口没有这个口子。

**测试车道**：设了 `KATANA_TEST_ADMIN_TOKEN`（`playwright.config.ts` 随机生成）才开。一个服务进程跑完整个浏览器测试，每个用例一条车道：自己的 token、自己手动拨的时钟、自己的回放登记，并行互不干扰。
`POST /__test/lanes {now?}` 新建车道（回 `{ lane, token }`），`POST /__test/lanes/<lane>/clock {now}` 设时间（等这条车道上所有连接的出站帧都写出去才回，所以测试可以紧接着断言），`DELETE /__test/lanes/<lane>` 清理（它的连接按 1001 关、token 作废）。
控制接口要管理 token、Host 是 `127.0.0.1:<端口>`、**没有 Origin**（页面里的脚本带着 Origin，够不着）；车道的 token 不是管理 token，管理 token 也不能当运行 token 换票据。

### 通道

一条连接上多路逻辑通道（形状借自 OpenChart 的 Hose，2026-10-16 读；只照思路自己写）。所有帧是 JSON 文本帧。

客户端 → 服务（**严格**：多一个字段、不认识的类型，都是协议错误，服务要传输层按 1002 关连接）：

| 帧 | 字段 | 说明 |
|---|---|---|
| `open` | `id`、`op`、`params` | 开一条通道。`id` 由客户端起，连接内不重复 |
| `close` | `id` | 取消。服务停掉这条通道（请求会收到 `AbortSignal`），不再回话 |
| `ping` | | 服务回 `pong`；前端每 10 秒发一个，服务据此判断连接还活着 |

服务 → 客户端：

| 帧 | 字段 | 说明 |
|---|---|---|
| `hello` | `protocol`、`version` | 连上后发一次 |
| `data` | `id`、`body` | 请求：`body` 是数组时一次回答可能分好几块发，每块的数组接在前面的后面；订阅：每次推送一帧 |
| `status` | `id`、`live`、`message?` | 订阅的实时状态（对应 `Datafeed` 的 `onStatus`）；`message` 是文字：交易所的原话是字符串，服务自己写的说明是消息描述符 `{ id, message, values? }`，前端在 `createRemoteSource` 的 `translate` 选项里按界面语言翻成字符串再交给图表 |
| `reset` | `id` | 只有 `bars.subscribe` 会发：断线重订时 `since` 之后的历史取满了 2000 根，中间补不全。前端对应 `subscribeBars` 的 `onResetCacheNeeded`，图表整张重取 |
| `done` | `id` | 请求答完。订阅不会 `done`，只有客户端 `close` 或出错才结束 |
| `error` | `id`、`code`、`message`、`reason?`、`since?`、`upstream?` | 这条通道结束了。出错就是通道的结束，不影响连接和别的通道。`upstream` 是上游（交易所）拒绝时的结构化原因 `{ code?, status? }`（#1670）：`code` 是交易所的错误码，只有 HTTP 状态时写成 `http:<状态码>`（如 `http:451`），`status` 是 HTTP 状态码；前端按它出排障的话，认不出的才显示 `message` 原文，不解析 `message` 的文字。数据源的错误对象带 `upstream` 字段，`source_error` 的帧才带 |
| `pong` | | |

出错分两层：**连接级**（帧不合法、通道 id 重复）关连接；**通道级**（参数不对、没有这个源、数据源报错）只发 `error` 帧。错误代码：

| code | 意思 |
|---|---|
| `invalid_request` | 参数不对（校验不过，`message` 写第一处原因） |
| `not_found` | 没有这个 op、数据源，或没有这一段回放（先发 `replay.set`） |
| `unsupported` | 能力声明里没有这项数据，`reason` 写原因；数据源对象上没有对应方法也是这个 |
| `unavailable` | 数据源现在不可用 |
| `source_error` | 数据源拒绝了这次请求（例如不认识的品种），`message` 是给人看的原因 |
| `slow_consumer` | 客户端读得太慢，通道被结束；逐笔、强平的帧带 `since`，前端用它重订 |
| `rate_limited` | 开通道太快，或一条连接上的通道太多 |
| `internal` | 服务自己出错，原因只进服务日志，不外露 |

链路断开时前端一侧自己给所有通道造一个 `disconnected` 错误（不会出现在线上）。

文字的国际化（#1541、#1542）：错误帧的 `message` 是错误原文，不翻（同 `new …Error`）；会显示给用户的说明字段——`status.message`、`reason.text`、数据源的 `name` / `scope` / `note`、账户与交易的拒绝说明——是 `Text = string | Message`，`Message` 的形状与规则见 [国际化](../contributing/i18n.md)。

### op 表

一个 op 对应图表包 `Datafeed` 的一个方法，没有第二套形状。`source` 是数据源 id，`replay` 可选（第几段回放，见下）。`limit` 的「不限」（`Infinity`）在线上写成 `null`。

| op | 种类 | 能力 | 参数 | 回答 |
|---|---|---|---|---|
| `sources.watch` | 订阅 | | | 数据源清单 `{ sources }`，先推一次，变了再推 |
| `replay.set` / `replay.seen` / `replay.end` | 请求 | | 回放时钟参数 / `session`、页面播到的 `time`（回放撮合只走到这里，决策记录 0032）/ `session`、退出时的 `time` | `{ accepted }` / 无 / 无 |
| `historyCache.get` / `historyCache.clear` | 请求 | | 无；只给 `ui` 角色 | `HistoryCacheStatus` `{ persistent, usedBytes }`：本地数据仓库（决策记录 0045，见下「本地数据仓库」）的占用，设置 › 回放用；K 线不自动淘汰，没有上限（逐笔另有天数与上限，见下一行）；`clear` 清空仓库，连逐笔一起（界面要二次确认）；服务没有数据目录时 `persistent` 为假 |
| `tradeArchive.get` / `tradeArchive.set` | 请求 | | `set`：`enabled?`、`instruments?`、`days?`（1–89）、`capBytes?`（≥ 1 GB）、`backfill?`（`recent` \| `all`）、`confirm?`；只给 `ui` 角色 | `TradeArchiveStatus`：开没开、录哪些永续、留几天、上限、占用，每个品种补到哪一刻、还在不在补、缺哪几段、占多少、出没出错。`set` 会删掉存着的、又没带 `confirm` 时什么也不改，回 `confirm: { days, bytes }`；设置 › 回放 › 逐笔成交存档用 |
| `derivatives.watch` | 请求 | | `symbols`（永续品种 id，全量）；只给 `ui` 角色 | `{ watching, requested }`（实际订上几个、列表里有几个永续；界面在没订全时写出来）：服务对这些品种常驻订阅强平流并存档，只认 main 范围的连接，源晚连或换了适配器后自动补订（币安、OKX 都没有强平历史，只能从订阅起累积）；列表变了就增减订阅，界面断开订阅也留着；上限 `WATCH_MAX`，待定（测量票 #2008） |
| `directory.get` | 请求 | directory | | `{ instruments, quotes }`（`quotes` 是 `[ref, Quote24h][]`） |
| `quotes.subscribe` | 订阅 | quotes | `refs` | `[ref, Quote24h][]`，订阅时先推一次 |
| `bars.get` | 请求 | bars | `symbol`、`interval`、`start?`、`end?`、`limit`、`adjust?`（`none` / `forward` / `backward`，见下「复权」） | `Bar[]` |
| `bars.subscribe` | 订阅 | bars | `symbol`、`interval`、`since?`、`adjust?` | `Bar[]`（每次一根；跨根时先推上一根最后的样子） |
| `trades.get` / `liquidations.get` | 请求 | trades / liquidations | `symbol`、`start?`、`end?`、`limit` | `trades.get` 是若干块 `TradeColumns`（列式，见下）；`liquidations.get` 是 `Liquidation[]` |
| `trades.subscribe` / `liquidations.subscribe` | 订阅 | 同上 | `symbol`、`since?: { time, id }` | 每次一批 |
| `depth.subscribe` | 订阅 | depth | `symbol` | `DepthUpdate`（先整本，再增量） |
| `depth.history` | 请求 | depthHistory | `symbol`、`start`、`end`、`step`、`group?`、`depth?` | `DepthSnapshot[]` |
| `volumeAtPrice.get` | 请求 | volumeAtPrice | `symbol`、`start`、`end`、`group?` | `PriceVolume[]` |
| `tradeCoverage.get` | 请求 | trades（`archive`） | `symbol`、`start`、`end` | `TradeCoverage \| null`：存着的逐笔从 `end` 往回连续到哪儿、为什么停在那儿（`complete` 全了、`filling` 还在补、`lost` 补不回来、`end` 再早不会有），和这一段里的缺口；这个品种没有在存是 null |
| `tradeBars.get` | 请求 | trades（`archive`） | `symbol`、`ms`、`tickSize`、`start`、`end?` | 服务从存着的逐笔建好的时间柱（带每个价位的主动买卖量），加上面那份覆盖；缺了成交的柱不给；这个品种没有在存是 null |
| `query.get` | 请求 | query | `dataset`（能力声明 `datasets` 里有的编号）、`params`（对象，数据源按数据集的定义校验） | `DatasetTable`：先一帧表头 `{ dataset, asOf, availableAt, source }`，之后是一块块的行（数组），见下「数据集」 |
| `account.watch` | 订阅 | account | `source`（严格：只有这一个字段，多了是 `invalid_request`）；只给 `ui` 角色 | `AccountEvent`：先一个 `snapshot`（整个账户状态），之后是 `balances` / `positions` / `orders` / `fills` / `alert` / `config` 增量；前后端用同一个 `applyAccountEvent` 折叠（`wire/account.ts`） |

JSON 表示不了 `Infinity`、`NaN`、`undefined`：`limit` 用 `null`；可选字段缺省即没有；schema 拒绝 `NaN`。这类差别最容易让「线上一份、进程内一份」悄悄不同，
所以有一致性测试（`packages/market/src/wire/conformance.test.ts`）：同一组请求分别打在直连的数据源和经线路的数据源上，要求逐项相等。

**历史逐笔是列式的**（#347，协议版本 3）：`trades.get` 的每个 data 帧是一个 `TradeColumns`（`wire/trade-columns.ts`，一块最多 2000 笔），不再是一笔一个对象：
`id`、`time`（第一笔是毫秒 epoch，之后是跟前一笔的差）、`price`、`amount` 各一个数组，`side` 一个字符一笔（b / s / u），`quote` 一个位标志字符一笔（1 有成交前盘口、2 有成交后盘口、
4 成交前盘口与前一笔的成交后盘口相同、不再写），`book` 是要写的盘口数字（每个盘口 bid、bidSize、ask、askSize）。前端 `createRemoteSource` 的 `getTrades` 把每块还原成 `Trade[]`，形状不对就抛错，不猜。
动机：对象式的每笔都带键名，两天的模拟逐笔（约 300 万笔，一分钟一窗要 1621 个请求）实测约 0.9 GB 的 JSON 帧，改成列式后约 0.32 GB（约 280 个请求），解析也只是数字数组。实时订阅（`trades.subscribe`）一次只有几笔，仍是对象数组。
前端取大段逐笔（`src/panels/kit/order/trade-series.ts`）按密度调窗宽（目标每窗约 1 万笔，最宽一小时）并在等上一窗时就发出下一窗，所以服务生成、编码和前端解码、建柱同时在干，请求数也少得多。
没有走二进制帧：JSON 列式加流水线已经达到验收（经服务的耗时不超过进程内），二进制帧要另做链路与分块，等 JSON 不够再说。

大回答分块：一帧里的数组大约不超过 256 KiB（`CHUNK_BYTES`），免得一块大历史把别的通道挡在后面；客户端一帧最多 64 KiB（`MAX_CLIENT_FRAME_BYTES`，超了传输层按 1009 关）。

### 交易模块（决策记录 0029 PR2；界面在 PR3 接上）

`packages/service/src/trading/`：台账 + 网关住在服务里，线路 op 的定义在 `packages/market/src/wire/trading.ts`（`TRADING_OPS`：每个 op 的种类、能调的角色、zod 参数）。
服务里只有 `trading/ops.ts` 引入网关（`service-trading-only-via-ops`），只有 `trading/store.ts` 引入 `node:sqlite`（`service-sqlite-only-in-store`）。
这一步的场所有回放场所（服务里的回放登记 + 这一段回放自己的时钟）和测试用的间谍场所；OKX 模拟盘场所在 #407 接上（见「OKX 模拟盘下单」）。服务只拥有网关账户（回放、模拟、实盘），前端旧的本机账户不迁。

**op（20 个命令、4 条订阅）。** 写命令都带 `cid`。

| 类 | op | 角色 |
|---|---|---|
| 下单 | `order.place`、`order.amend`、`order.cancel`、`order.cancelAll`、`position.close`、`position.reverse`、`position.flatten`、`protection.set`、`margin.set` | ui |
| 预检 | `order.check` | ui、agent |
| 回放账户 | `account.replay.open` / `resume` / `finish` / `delete` | ui |
| 待确认 | `pending.submit` | ui、agent |
| 待确认 | `pending.accept`、`pending.reject` | ui |
| 锁与风控 | `lock.set`、`risk.action`、`risk.reset`、`risk.probe` | ui |
| 台账 | `ledger.annotate` | ui |
| 订阅 | `ledger.watch`（`since` 续传）、`trading.watch`（状态 + fill / reject / `risk.locked` / `replay.ended` / `pending.added` 事件，带 `seq`）、`risk.watch`、`account.quote.watch` | ui |

**角色按凭据定。** 运行的 token 是 `ui`；测试车道另发的 `agentToken` 是 `agent`（只有测试车道造得出）；票据绑定角色。角色表在 `serve.ts` 里先于参数校验查一次（没权限的回 `forbidden`，不泄露参数对不对），`ops.ts` 里再查一次。
`agent` 只有 `order.check` 和 `pending.submit`，没有任何会让场所直接发单的 op。

**锁与分类。** 网关的锁固定是只许减仓（没有开关）：锁着时按 `classify`（决策记录 0029 第 4 节）只拦增加敞口的动作，减仓、撤止盈、收紧保护单放行。锁或风控存储读不出来（内容是乱的、读取抛错）一律按锁着处理。
待确认订单 1 小时没人处理标 `expired`。前端的浏览器网关已在 PR3 删掉，界面只经线路发命令。

**`cid` 去重。** 每个写命令先在 `intents` 表登记（保留 24 小时）：同 `cid`、同 op、同参数回第一次的结果；参数不同回 `invalid`；上次走到一半（登记了没有结果）回 `unknown`，不重跑。

**存储。** 数据目录由外壳经 `init` 消息给（`dataDir`），开发入口用 `KATANA_DATA_DIR`；没给就没有交易模块（交易 op 回 `unavailable`）。测试车道每条一个内存库（可给 `dataDir` 落盘，进程内重启测试用）。
库文件 `<dataDir>/trading.sqlite`（测试车道落盘时 `<车道号>.sqlite`）：WAL，`synchronous=FULL`，`locking_mode=EXCLUSIVE`。表：

| 表 | 内容 |
|---|---|
| `meta` | schema 版本、台账格式版本 |
| `kv` | 交易锁及其元数据、风控状态（一个 JSON 块） |
| `ledger_<种类>` | 台账十三类记录（格式 4），带 `rev` 与墓碑，同 0014 的形状 |
| `pending` | 待确认订单 |
| `inflight` | 在途订单：已落盘、已发给场所、还没收到回话 |
| `intents` | `cid` 登记与结果 |

**先落盘，再发出。** 一个写命令分两个事务：事务 1（`cid` 登记、台账委托、`inflight` 的 `sending`、风控状态）在网关的 `inflight.before` 里 `commitPoint()` 提交，之后才调场所；事务 2（结果、删 `inflight`、`cid` 结果）在命令结束时提交。台账写入走 `LedgerPort.commitSync`：先写库、成功了才并进内存。

**恢复规则（第 7 节）。**
- 启动时 `inflight` 里还有的订单标 `unverified`（`trading.watch` 的状态里列出）：不自动重发，续上回放时也不接回场所（`resumeReplayAccount` 跳过它们）；同一个 `cid` 重试回 `unknown`。
- 同一数据目录只许一个服务进程启用交易模块：第二个进程开库回 `database is locked`，状态 `disabled`，写命令回 `ledger`；进程死了（包括强杀）系统自己放锁，没有锁文件。
- 库打不开、不是数据库、schema 或台账格式对不上、其它进程占着：状态 `unreadable` / `disabled`，换内存库占位，原文件不动，所有写命令（包括减仓）回 `ledger`，不静默放行。
- 库能开、但锁或风控的内容是乱的：网关 fail-closed，按锁着处理，增加敞口的拒、减仓放行；人明确 `lock.set false` 才覆盖。

### 断线续传（`since`）

前端对 `attachDatafeed` 这些消费方是透明的：连接断了，订阅报 `onStatus(false, '本机服务已断开')`；连上以后自动重订并带 `since`，`onStatus(true)`。

- 柱：`since` 是最后一根的开盘时间。服务先订实时，再取 `since` 起最多 2000 根历史（含那一根最新的样子），历史发完按序放出订阅期间排着的，不重不漏。
  取满 2000 根说明中间还有没取到的：服务不发这段残缺的尾巴，改发 `reset` 帧（之后到的实时柱照发），前端经 `onResetCacheNeeded` 叫图表整张重取，图上不留缺口。
- 逐笔、强平：`since` 是最后一笔的 `{ time, id }`，补推最多 10 分钟；比这更久，服务在 `status` 里写「断线太久，中间的成交没补上」，只推 10 分钟内的。
- 盘口：重订就是新的整本。
- 断得比补推上限还久时，K 线会缺中间一段（图表包没有「整张重取」的钩子），另开票，不在 #324。

### 能力声明

一个数据源供哪些交易所由 `SourceInfo.venues` 声明（至少一个，A 股一个连接供沪、深、北三个）；前端按品种的交易所在不在这组里找数据源。行情 `Quote24h` 可带交易所口径的昨收 `prevClose`（数据源给，原样透传）。

服务按「数据源 × 数据集」声明能做什么（`SourceInfo.capabilities`：`directory`、`bars`、`quotes`、`trades`、`tradeQuotes`、`liquidations`、`depth`、`depthHistory`、`volumeAtPrice`、`replay`，加 #405 的 `account`（能不能读交易所账户）与 `trading`（能不能下单；这一版只有「不能」和原因），
加 #441 的 `query`（能按数据集取表）），
每项 `{ ok, reason?, intervals?, adjust?, archive?, replay? }`（`adjust` 只在 `bars` 上，见下「复权」；`replay` 只在 `query` 上，见下「回放的时钟」；`archive` 只在 `trades` 上：服务自己存着逐笔，能问 `tradeCoverage`、`tradeBars`），缺什么写原因（`not_configured` 缺 Key 或没登录、`source_unsupported` 这个源本来就没有、`tier_insufficient` 套餐不够、`disconnected` 源现在断了、`error` 其他；
取数据集时另有 `timeout` 上游超时、`format_changed` 上游格式变了、`non_trading_day` 非交易日、`not_ready` 数据还没出）。
没写的就是没有。前端 `createRemoteSource(link, info)` 只在能力 `ok` 时给 `Datafeed` 对应的可选方法（`getTrades`、`subscribeDepth`……），所以面板沿用现在的「没有方法就显示空态」，
并能把原因写出来。服务一侧：声明里没有、或数据源对象上没有对应方法的 op，一律回 `unsupported` 带原因，不拿别的凑。形状借自 TSP 的 `capabilities.py`（shy3130/tick-stock-panel，2026-10-16 读）。

### 复权

`bars` 能力里写了 `adjust: true` 的数据源能给前、后复权的 K 线（#460）：`bars.get`、`bars.subscribe` 带 `adjust`（`forward` 前复权、`backward` 后复权；`none` 与不写一样）。
没声明的数据源收到前、后复权回 `unsupported`，不把不复权的柱当复权的给；前端也只在声明了的数据源上出复权开关（图表底栏的 ADJ、设置 › 来源的「复权」）。
复权在服务里算（市场包 `adjust.ts` 的 `withAdjustment`，包在适配器的 Datafeed 最外面）：数据源给不复权价和后复权因子，按比例口径
（后复权 = 不复权 × 当天的因子，前复权 = 不复权 × 当天的因子 ÷ 最新因子；开高低收同一个比例，量不调），不用逐次减每股分红的等差口径。
周、月、多日线先取复权好的日线再按周期的桶合（除权日落在一根周线中间时整根乘一个因子是错的）；里面的取数、历史块缓存与本地仓库只看到不复权的请求。
现在有因子的：A 股公开数据（股票用新浪的后复权因子，ETF、LOF 由东方财富的分红与拆分折算记录合成，见下「A 股公开数据」）；开发入口的模拟行情（模拟深主板 004998 在 2026-06-15 有一次 10 送 3 派 5，模拟 ETF 589990 在 2026-08-17 1 拆 2 同时每份派 0.02 元，别的品种没有除权，复权了也不变；模拟数据源也给 `cn.adjustFactors`）。
三种口径互转（`convertBars`）与按某一刻只认已生效因子的 PIT（`factorsAsOf`、`adjustRatio` 的 `asOf`）也在 `adjust.ts`，金样例 `adjust.vectors.json` 用 TSP 的复权实现跑出。图表开着复权时底栏写方式与最近一次因子日期（同一个数据源的 `cn.adjustFactors`）。

### 数据集（#441，决策记录 0030）

数据集是数据源提供的一张能查的表（`wire/dataset.ts`）。编号（如 `cn.limitUp`，点分小驼峰）是标准契约：参数（zod）、字段（名字、给人看的标签、类型 `text` / `number` / `time` / `boolean`、单位、
角色 `key` / `label` / `time` / `value` / `percent` / `category`）与形状（`table` / `series` / `event` / `matrix`：一行代表什么，视图按它挂，决策记录 0058）在 `wire/` 里定义一处（`DatasetDefinition`），不属于某一家；形状对不上字段的（如 `event` 没有时间角色的字段）`describeDataset` 直接拒绝。数据源在能力声明里列出自己能提供的（`SourceInfo.datasets`，
`describeDataset` 把标准定义加上这个源的刷新方式 `push` / `interval` / `once` 与来源 `{ provider, official, note }`，参数转成 JSON Schema 给界面和 Agent 看），并负责把上游的字段、单位、日期、
代码格式换成标准的。单位必须写明，不猜：百分比写 `%`（3.66 表示 3.66%），比例写 `ratio`。照 TSP 的能力路由矩阵（`CONTRIBUTING.md`，2026-10-21 读）。

`query.get` 回一张 `DatasetTable`：`asOf` 是数据描述的是哪一刻，`availableAt` 是什么时候拿得到（复盘时不把收盘后才有的数当成盘前就有），`source` 写实际用了哪个来源（备源要写口径差 `difference`），
`rows` 是一行一个对象（线上先发表头、再把行切块发，全市场快照几千行也不挡别的通道）。取不到不回空表：数据源抛 `source_error`，`reason` 的代码写清是哪一种（见上「能力声明」）。推送型的数据集以后再加订阅。

[扩展运行器](adr/0054-extension-runners-over-mcp.md)对开启缓存的同键请求共用一次计算。还有人在等时，单个面板取消不影响其他面板。
最后一人放弃或任务被强制取消后，即使原进程尚未退出，重取也会提交新任务。旧进程退出时释放并发名额，不改新任务的进度、状态或缓存。

只提供表格、没有 K 线的数据源（`ServedSource.feed` 可选；`servesBars(info)` 为假：没写 `bars`、或写明本来就没有）照样登记、出现在 `sources.watch` 里；它的 K 线这一类请求回 `unsupported`。
前端不把它当行情源：不进 `ServiceSources.list()`，品种路由和「有没有连上」都不看它，表经 `ServiceSources.query(id)` 取。K 线暂时断开（`disconnected`）的仍是行情源。
开发与测试的模拟行情有一张确定性的 `sim.movers`（模拟涨跌排行，`@katanaview/market/sim`），正式构建里没有。

开发服务的 A 股模拟行情在编好原生模块时默认用全市场（#2891，5,000 只）。看板的市场情绪和行情快照会在同一分钟多次读取全市场。
服务按交易日和已开始的分钟线根数复用当前快照的最新价、累计成交额，按场所筛选在复用之后做。午休沿用上午最后一根，收盘读日 K。
开发服务启动时自动准备与当前源码一致的原生模块。更新原生接口后重启开发服务即可，已加载的动态库不能热替换。验证这条路径须使用默认模拟行情，测试车道的固定夹具不覆盖全市场。
加密的标准数据集 `crypto.tickers`（#705，市场包 `wire/crypto.ts`）：一个数据源里 USDT 计价、正在交易的现货与永续的 24 小时行情（最新价、涨跌幅、最高最低、成交额、资金费率，百分比写百分数），筛选器面板用它。币安提供（`binance/tickers.ts`：现货 `ticker/24hr?type=MINI`、U 本位 `ticker/24hr` 与 `premiumIndex`，整张缓存 10 秒；一个产品取不到时给另一半、`source.difference` 写缺了哪一半），模拟行情也有一张。

### 数据接口标准 v1（决策记录 0044，#1613）

数据层的目标形状：记录照 DBN 的 schema 体系（K 线、逐笔、盘口、品种定义、统计、状态，加 A 股的复权因子与除权除息，以及我们已在用的强平与全深度盘口增量两个扩展，K 线可带成交额），价格、数量是 1e-9 刻度的定点整数，品种 id 是「代码.场所」，数据源分 `request`（历史）与 `subscribe`（实时）两半，能力声明是「场所 × schema × 历史或实时」。
契约只在 `@katanaview/market/wire`（`wire/standard/`，zod，导出 JSON Schema 到 `packages/market/schema/`），每个 schema 有一套一致性测试（`packages/market/src/conformance/`），任何源过同一套才能接入。
**这一版只立了标准与一致性套件，线上协议、能力声明、现有连接器还是上面写的样子**；迁移（品种 id 换成「代码.场所」、`Datafeed` 换成 `request` / `subscribe`、能力声明换键）在 #1613 的后续票里。

### 本地数据仓库（决策记录 0045，#1623）

给了数据目录，服务在 `<数据目录>/warehouse/` 开一个本地仓库：行情落在 DBN v3 文件（`.dbn.zst`，外面套 zstd 多帧，每帧前一个带覆盖区间的索引帧）里，**不淘汰、格式公开、能追加、能说清哪些时间段取过**。
有 K 线（`ohlcv-1s/1m/1h/1d`）和逐笔（`trades`，见下「逐笔存档」）；盘口、`definition` 等以后的票。布局、分区、帧与索引、崩溃语义、写入锁、增量更新、缺口与回补的细节与取舍都在 0045，代码在 `packages/service/src/warehouse/`。

- **图表的历史 K 线怎么来：** 连接器的 `bars.get` 经历史块缓存（0033 的 `withHistoryCache`，只包了回放那条路与 A 股日线），缓存的存储是仓库：块 `[start, end)` 整个取过才读本地，没取过的向连接器要、取全一整块再写进仓库；
  没过完的最新一块交给仓库的增量更新（`Warehouse.update`：读已存的、只向连接器要缺的那一段、最后一根存成暂定的、下次替换），再读出整块。**所以已存的历史断网也看得到，最新的一段要网。** 线上协议的 K 线部分不变。
- **进不了仓库的块不存：** 现有的 `Bar` 要换成标准 `ohlcv` 记录（数值按 1e-9 取整，四舍六入五成双）（`packages/market/src/bars-standard.ts`；币安的主动买入量对应 `x_buy_volume`）才进仓库；成交量为负、开盘时间没对齐周期（OKX 北京时间日线）、不是 S1/M1/H1/D，都不存，下次再问连接器。
  旧的块缓存（`history/`、容量上限）已经整个去掉：每次启动写入方把它们删掉，升级后第一次打开会重新下载历史 K 线。
- **只有一个写入方：** 服务进程持 `warehouse/.lock`；同一数据目录的第二个服务进程拿不到锁，只读（读照常，写什么也不做）；每 10 秒再试一次，写入方退出后接手。A 股的每日存档、日序列与盘中分钟序列也只看这把锁（`history.writeLock`），没拿着就只存在自己内存里或不存。
- **回补：** 事件驱动，不轮询：服务启动、数据源断线重连之后、A 股每个交易日北京时间 15:05 之后，按交易日历（A 股 `TRADING_CALENDARS.cn`，加密 7×24）找仓库里没取过的交易日，用登记过的连接器补上（单个品种出错跳过并记日志）。
  取数走各数据源自己的限频请求口，排在实时请求后面（后台优先级）。依据在 0045。
- **导出：** `exportParquet`（`warehouse/export-parquet.ts`）把一个序列的一段时间导成 Parquet，给外部分析工具；这一版没有界面与线上 op。
- **体检：** `pnpm data:check` 对真上游与仓库跑 0044 的契约与不变量、上游对仓库的逐字段对比、仓库的文件解开与缺口，出一张表加一份 JSON；只读（`openWarehouse` 的 `readOnly`），服务开着也能跑。怎么跑、样本怎么改、报告怎么看见 [数据体检](../contributing/data-check.md)，决策在 0046。
- **读的两条路：** 内部（图表、回放、回补、缺口检测）读列式的 TypedArray，不造 bigint 与对象；对外接口、一致性套件按需转成 0044 的 bigint 记录。

#### 逐笔存档（#1786）

服务开着，就把选中的 OKX 正向永续的公开逐笔一直写进仓库（默认 BTC、ETH、SOL 三个 USDT 永续，留 30 天，上限 3 GB，设置 › 回放里改，也能整个关掉；存在 `<数据目录>/trade-archive.json`）。取舍在 0045 第 13 条，代码在 `warehouse/trade-archive.ts`、`trades-store.ts`、`exchanges/okx/trade-port.ts`。

- **连不连得上按成交号判断，不按时间：** 号连着就是没漏；断线、重启、漏推露出的断口，从断口上沿用 `history-trades` 往回补。交易所已经给不出来的，记成补不回来的缺口，如实报给界面。
- **往回补：** 从最新一段往回，几个品种轮流；有人正在看、又没补到他要的那一刻的品种先补。按 OKX 官方限频（每 2 秒 20 次，这里每 230 毫秒 2 次）约每秒 900 笔，排在前台请求后面。默认只补最近 3 天，`backfill: 'all'` 才补满保留天数；补到头就停，不再取。
- **断线重连：** 在录的品种一连上就接着发实时成交，断着的那段只由存档补一次，各路订阅不各取各的；画着的图和统计补完后重建。不在录的品种，最多现取断口里最近的 1,000 笔。
- **存不准的不录：** 价格小数位多于 9 位的（PEPE、SATS）不让加，写明原因。
- **谁在用：** 从逐笔建柱的图（足迹、CVD、Delta、成交量分布）的时间柱走 `tradeBars.get`，服务建好再给；其他柱（成交笔数、量、Delta、Range……）照旧拉逐笔自己建，只是逐笔从本机来。All Prices 与市场统计走 `volumeAtPrice.get`。
  先画已有的，中间正在补的一段先空着，补完整份重建。补不回来的一段，时间柱图上用竖虚线断开，折线类指标在那里断开，CVD 从 0 重新累计。
- **删旧：** 过了天数的整天删；到了上限从最旧的一天删起，删到哪天就不再往那天以前补，今天的不删。

### 回放的时钟

回放的状态仍在前端（`src/connections/sources/replay.ts`），前端用 `replay.set` 把时钟参数 `{ session, rev, step, speed, playing, wall, time }` 同步给服务（`rev` 单调，服务只收更大的，所以重发、乱序都无害）。
服务用同一个纯函数 `replayTime`（在市场包的 `wire/clock.ts`，前端的 `replay.ts` 也引它）算回放时刻，每段回放一个时钟，最多留 8 段；带 `replay` 的请求和订阅用那一段的时钟，
定时最勤 100ms（一步一步走时 K 线要及时跟上）。`replay.end` 让服务丢掉这一段。
行情能回放不等于表能回放：`query` 能力上写了 `replay: true` 的数据源（模拟行情）回放里按这一段回放的时钟出表；币安、OKX 的回放对象只放 K 线与逐笔、没有 `query`，不写这一项，
带 `replay` 的 `query.get` 服务回 `unsupported`，前端（`replayQuery`）也不给回放的取表方法，分析面板显示「回放中：来源不能回放」（PR #2642 评审）。

## 美股 Alpaca 行情（#1995，0051）

`packages/service/src/exchanges/alpaca/`：K 线、逐笔、买一卖一、品种目录（`/v2/assets`，只收 us_equity 且可交易）、交易时段（数据集 `us.sessions`，`/v2/clock` 加 `/v2/calendar`）。密钥由「连接」（`provider: 'alpaca'`，Key ID 与 Secret，服务端只收模拟盘密钥，实盘密钥拒绝）存进保险箱，
`manager.ts` 管验证与存取，连接器只经 `CredentialSource` 在发请求与握手那一刻拿；错误与日志里没有密钥。没有连上的连接时数据源是 `needs_setup`，不出数据。
实时流只开一条（Alpaca 同一端点只许一条连接），按频道与符号同步订阅；线路是 DBN 的 `trades` / `mbp-1` / `ohlcv-*`。开发与浏览器测试用 `dev/fake-alpaca.ts`（环境变量 `KATANA_ALPACA`：`off`、或 JSON `{endpoints, tuning?}`；不设就按真地址装配，没配密钥不发请求）。

## 币安数据源的强平与买一卖一（#369）

- 强平：永续订 `<品种>@forceOrder`，走 `/market`（币安把行情流按路径分成 `/market` 与 `/public`，forceOrder 归 Market；出处与读取日期 2026-10-25 写在 `exchanges/binance/liquidations.ts` 的文件头）。
  币安没有强平历史：本进程只在内存里留每个品种最近 500 笔，用于前端断线重连后的续传（无人订阅 10 分钟后丢弃）。现货没有强平，订阅直接回「没有」。
- 买一卖一：实时逐笔订阅时同时订 `<品种>@bookTicker`（永续走 `/public`，现货与逐笔同一条连接），在 `exchanges/binance/top-of-book.ts` 里配对进 `Trade.before / after`，规则与精度在文件头。
  能力声明里 `tradeQuotes`、`liquidations` 是 `ok`（数据源级的声明分不出现货与永续，品种级的差别写在数据源的 `note` 与订阅状态里）。
- 夹具：永续 forceOrder 的样本不是实录（云端连不上 fapi.binance.com），字段读自文档；永续 bookTicker 与现货 bookTicker 是实录。见 `fixtures/README.md`。

## OKX 数据源（#404）

本机开发服务启用 `KATANA_OKX=live` 时，可另设 `KATANA_UTA_MARKET_PORT` 为本机 UTA 的行情端口（例如 `47731`）。OKX 适配器汇总订阅，每秒读一次 `http://127.0.0.1:<端口>/market`。仅使用同一合约的新鲜报价和五档快照。完整盘口就绪后由 OKX 深度流更新，历史、逐笔与 K 线仍用原通道。未设置端口、UTA 离线或没有对应合约时沿用 OKX。此接口只补充公开行情，不参与账户选择、鉴权或订单执行（#3033）。

仅在 `/info` 明确返回 OKX 且 `trading: false` 的纯行情服务上，按需调用 `POST /subscribe` 和 `POST /unsubscribe`。同一端口合并自选和盘口订阅。最后一个使用者离开时只释放本进程收到新增回执的品种，保留原有订阅。UTA 按品种集合管理，其他进程后来共用同一品种时没有独立引用计数。切换页签时后台自选按各品种所属的已连接数据源订阅。

第一个真数据源：OKX 的公开行情，现货 + 永续，**不需要密钥**。桌面外壳里的服务（`child.ts`）装配它，清单里只有 `okx` 一项（没有模拟行情）；
代码在 `packages/service/src/exchanges/okx/`。公开行情这一层（`exchanges/okx/` 目录本层，不含 `account/`）没有账户、密钥、下单：`exchanges/okx/no-secrets.test.ts` 读源码守着（不许出现密钥、私有接口、交易相关的名字，
调 `okx-api` 的方法必须在公开行情的白名单里）。账户只读在 `exchanges/okx/account/`（#405，见下「OKX 模拟盘账户」）；网关搬进服务、模拟盘下单各是后面的票。

**分层**：

| 文件 | 做什么 |
|---|---|
| `rest.ts`、`stream.ts` | 我们自己的 `OkxRest` / `OkxStream` 接口和它们的实现；`okx-api@3.2.6` 只在这两个文件里被引用（依赖规则 `okx-api-behind-interface`），换库只动这两个文件。`OkxStream` 在 okx-api 的 `WebsocketClient`（连接、心跳、断线重连与重订、公有 / business 端点按通道分流）上加了同一主题多订阅者共用一次订阅，和「重订」一个主题。 |
| `book.ts` | 盘口维护：整本、增量、`prevSeqId` / `seqId` 接续、前 25 档的 CRC32 校验和。纯逻辑。okx-api 不管盘口，这部分自己写。 |
| `depth.ts` | 一路盘口订阅：订 `books` 通道（400 档，公开），验过序号和校验和才往外推；验不过、断档、断线都是同一件事：丢掉手里的盘口，退订再订拿新的整本，到了才再推 `snapshot: true`；连续失败按指数退避。后来者订同一本盘口时让它重订一次（OKX 的整本只发给订阅那一刻的订阅）。 |
| `mapping.ts` | OKX 原始数据换成 `Instrument` / `Quote24h` / `Bar` / `Trade`，含数量换算（永续是张：正向 × 面值，反向 × 面值 ÷ 价格）和周期对照。 |
| `adapter.ts` | `SourceAdapter`：品种目录与 24 小时行情、K 线、逐笔、盘口、行情订阅，能力声明，断线补数。 |
| `liquidations.ts` | 永续强平（#1778）：订 `liquidation-orders` 通道（订阅参数是 `instType: SWAP`，OKX 只能按产品类型订，推来的是整个 SWAP 市场，按 `instId` 挑品种）；`side` 是强平单方向（`sell` = 多头被强平），张数 × 面值换成基础币；按 id 去重，比现在早 60 秒以上的丢弃（60 秒待定）；没有历史，内存里每个品种留最近 500 笔给断线续传。字段读自 OKX 官方文档（2026-11-12），没有对着真实推送验证过。现货没有强平。 |
| `trade-port.ts` | 逐笔存档的取数口（#1786）：订 `trades` 通道、按成交号翻 `history-trades`；只认正向永续。 |
| `live.ts` | 正式运行的装配：真的 okx-api 实现，连 OKX 官方。没有数据目录时造出来不联网、第一次有人用才连；有数据目录时逐笔存档一直录，服务开着就保持连接。 |

**能力声明**（`info()`，随连接状态变）：`directory`、`bars`、`quotes`、`trades`、`depth`、`liquidations`（永续，见 `liquidations.ts`）开；`tradeQuotes`（公开逐笔不带成交前后的买一卖一）、
`depthHistory`、`replay` 都是 `source_unsupported` 并写原因；`volumeAtPrice` 有逐笔存档时开（从存着的逐笔汇总，见下「逐笔存档」），没有数据目录时是 `source_unsupported`（OKX 没有对应的公开接口，不拿 K 线凑）。底层 WebSocket 断了，`bars`、`quotes`、`trades`、`depth`
变成 `disconnected` 并经 `sources.watch` 通知前端（`directory` 走 REST，不跟着掉），重连上自动恢复；断线期间漏掉的 K 线和逐笔重连后用 REST 补上（逐笔按成交编号去重，已发的不重发）。

**K 线周期**：原生 `M1 M3 M5 M15 M30 H1 H2 H4`，以及 ≥ 6 小时的 UTC 版本（`H6 H12 D W MN` 对应 OKX 的 `6Hutc 12Hutc 1Dutc 1Wutc 1Mutc`：不带 `utc` 的日线从北京时间 0 点起算，
对不上我们的桶）；别的周期（`D2`、`D3`、`MN3`、`MN6`、`Y`、`M10`、`M45`……）由 `withResample` 从更小的原生周期合出来。1 秒线本票不接。
历史：近期走 `candles`（每页 300），翻到它没有了换 `history-candles`（每页 100）；一次调用最多翻 5000 根。逐笔：最近的走 `trades`（500 条），更早的按成交编号走 `history-trades`。

**这一版没有的**：资金费率（`funding-rate` 要逐品种取，永续的 `Quote24h.fundingRate` 先空着）、1 秒线、`books-l2-tbt` 等要登录的深档、逐品种的最早数据时刻（`firstTime` 取保守的 2019-01-01）。
行情订阅一次最多推 200 个品种（每个品种一路 WebSocket 订阅），多的只给订阅时的那一次快照。持仓量取 OKX 的美元计 `oiUsd` 当计价币（USDT、USDC、USD 本位近似一比一）。

**待核对（本次开发的网络读不到 okx.com，官方文档一页没打开）**：盘口校验和的拼接规则（取前 25 档、买卖交叉、用原字符串、有符号 CRC32，见 `book.ts` 开头；
算错的后果是「每次都校验失败、盘口一直不出」而不是显示错的盘口）、`seqId` 小于 `prevSeqId` 的含义、每页条数与限频、各字段的单位、周 / 月 UTC 桶是否和我们的规则一致。
这些要在本机连真实行情核一遍，步骤见[桌面外壳与本机服务（开发）](../contributing/desktop.md)。

**假 OKX**（`dev/fake-okx.ts`，数据在 `dev/fake-okx-data.ts`）：本地的 REST + WebSocket 假服务，按 OKX 的格式回**自己构造的**数据（不是录的），只实现适配器用到的接口，
能让测试推盘口增量、造坏校验和、丢包造断档、断开所有连接。适配器测试让真的 okx-api 实现连它（`exchanges/okx/adapter.test.ts`、`exchanges/okx/conformance.test.ts`），所以 `OkxRest` / `OkxStream` 的实现也被测到。
它能证明「适配器按这套规则处理对了」，证明不了「OKX 真的是这套规则」。只在开发 / 测试入口出现：不在 `child.ts` 与 `index.ts` 的依赖图里，`service.cjs` 的标记检查也扫它的名字。

## OKX 模拟盘账户（#405）

OKX 数据源上加**只读**的模拟盘账户：余额、持仓、委托、成交的快照加推送。只接模拟盘（请求带 `x-simulated-trading: 1`，实盘密钥会被 OKX 拒绝）。
代码在 `packages/service/src/exchanges/okx/account/`，密钥保险箱在 `packages/service/src/secrets/`，账户的线上形状与折叠函数在 `packages/market/src/wire/account.ts`。
**账户目录（`account/`）里没有任何下单代码**（下单在 `exchanges/okx/trade/`，#407）：`exchanges/okx/account/no-orders.test.ts` 读源码守着（不许出现下单、撤单、改单、改持仓模式、改杠杆的名字与写方法，调 `okx-api` 的方法必须在账户读接口的白名单里），
假 OKX 在这一版只认 GET；#407 之后另有签名的下单端点（见「OKX 模拟盘下单」），`no-orders.test.ts` 的下单名字白名单只放行 `exchanges/okx/trade/rest.ts`。

**三种连接状态**：界面上是三盏各自独立的灯（连接窗里每个连接一行，`ConnectionRow`，状态由 `src/connections/connect/connection-state.ts` 的 `describeConnection` 算），一盏变了不连累另外两盏。账户通道一次只接一个连接：先点「连接」的模拟盘连接拿到（服务按收到的先后排队，不看 id），其余连上的写「不可用」和被谁占着（`heldBy`），占着的断开或删掉后才轮到下一个。

| 灯 | 来自 | 绿 | 灰 / 黄 / 红 |
|---|---|---|---|
| 行情 | `bars`、`quotes` 能力 | 已连接 | 行情断开：黄；其余不可用：红 |
| 账户 | `account` 能力 | 已连接 | 没填密钥、保险箱用不了、被 OKX 拒绝：灰「未配置」并写原因；断线重连中：黄；读取出错：红 |
| 能否下单 | `trading` 能力 | 这一版不会绿 | 账户只读：灰；账户连着但读到认不得的持仓模式：黄并写原因；账户断了：黄 |

没填密钥时 `account` 是 `not_configured`（原因「还没填 OKX 的 Key」），行情不受影响；本机服务没连上或服务里没装 OKX 数据源时三盏都是灰的并说明哪一种。

**线路**：`account.watch`（订阅，需要 `account` 能力，参数严格只有 `source`）先推 `snapshot`，之后推增量，断线时 `status` 报 `live: false`；能力不 `ok` 时回 `unsupported` 并带原因。
前端 `createRemoteSource` 在 `account` 能力 `ok` 时才给数据源一个 `account` 通道；`ServiceSources.account(id)` 同此。事件里没有任何凭据。

**密钥怎么存**（决策记录 0020 第 3 条的落地，`docs/decisions.md` 2026-10-20）：
- 保险箱（`secrets/vault.ts`）用 AES-256-GCM（`node:crypto`，不加原生依赖）；名字当附加认证数据，所以密文文件不能改名挪作别用；文件权限 0600、目录 0700，先写临时文件再改名。
- 主密钥是随机的 32 字节，由桌面外壳**主进程**用 Electron `safeStorage`（系统钥匙串）加密后放在用户数据目录（`packages/desktop/src/master-key.ts`），明文只在内存里，
  经 utilityProcess 的私有消息通道在 `init` 消息的 `vault` 字段交给服务。服务跑在 utilityProcess 里用不了 `safeStorage`，所以由主进程代管主密钥。
- 钥匙串用不了（Linux 上没装或没解锁 libsecret / kwallet，落到 `basic_text` 也算）：保险箱「不可用」，保存密钥回 409、界面写原因，**不退回明文**。
- 不经外壳单独起的服务（`pnpm dev:service`）没有主密钥：开发入口用内存里的保险箱，服务一停就没了。

**连接列表在服务里（#1688，0037）**：连接对象（id、提供方、环境、名字、自动连接、`on`、手动断开、不保密的设置）存在服务，界面只读它、经它改；浏览器偏好里没有连接列表（存档结构直接换，不迁移）。HTTP `/connection-list`（`packages/service/src/connection-list.ts`，只给 `ui` 角色）：`GET` 全部；`PUT /<id>` 加或改（新连接默认断开，已有的只改名字与自动连接）；`POST /<id>/on {on}` 连上 / 断开（断开记手动；OKX 模拟盘同时连上 / 断开账户通道，先连先得）；`DELETE /<id>`；每个调用都回全部连接。`KATANA_DATA_DIR` 给了就落到 `connections.json`（原子写），没给只在内存；`on` 启动时不信存档，按自动连接与手动断开重算，并据此把账户通道接上。全新安装自带一行币安公开行情。每个调用方（main 与测试车道）各有一份，只有 main 落盘。保险箱里存着而列表里没有的 OKX 连接（旧版本留下的、文件丢了）列表时补一行，所以占着账户通道的连接永远在列表里、可断开可删除。界面一侧 `src/connections/connect/connection-registry.ts`（HTTP）与 `src/workspace/monitors/connection-sync.ts`（服务连上读一份；动作先在内存里改一份再按点的先后发给服务，发完用服务的回答整份换掉；服务没连上时列表是空的、`connectionAction` 直接说连不上服务：不在浏览器里另存一份）。

**密钥怎么交给服务**：HTTP `/connections`（`credential-admin.ts`，每个连接一个保险箱名 `conn-<id>`：列、查、PUT 存（先向 OKX 验一次，验不过不存）、DELETE、POST `/connections/validate` 只验不存、POST `/connections/<id>/connect` 与 `/disconnect` 连上与断开账户通道（#1484：断开后不再用这个连接的密钥向交易所发请求，保险箱不动；存密钥本身不开通道；谁连着由连接列表的 `on` 驱动，见下一段，界面不再单独告诉它）；错误类见该文件头注释），**不走 WebSocket**——线上帧里没有放密钥的地方。过的关同别的接口（Host、Origin、Bearer），另外只给 `ui` 角色，`agent` 角色一律 403；PUT / DELETE 有 CORS 预检。

**同时连几个账户**（`packages/service/src/exchanges/multi-account.ts`）：一个连接一份账户管理器实例，每份只看得见保险箱里自己那一把密钥，会话、重连、对账、错误互不影响；这一层按连接 id 管它们，各家通用。下单用的交易会话按 uid 加环境找，找不到就拒单，不用别的账户的。同一个交易所账户（同 uid、同环境）绑第二次，保存时拒收；保险箱里已经存重的，后连的那个不打开账户通道。`account.watch` 带 `connection` 只看那个连接；不带时，只连着一个就是它的整份，几个都连着时只给告警（余额、持仓不能相加冒充一个账户）。限频（https://www.okx.com/docs-v5/en/ ，2026-12-30 读）：私有 REST 按 User ID，公开 REST 按 IP，WebSocket 建连每秒 3 次按 IP，各账户的私有流建连在一处排队。

**账户数据怎么对到连接**：持仓、委托、成交、权益都挂在台账账户上，账户号 `<provider>:<uid>:<env>` 带着 uid 和环境（委托、成交、由成交推出的持仓带 `accountId`，权益与余额在账户记录的 `venue` 里）；`account.watch` 的快照带 `config.uid` 与 `config.demo`。连接 id 只在一处对：`GET /connections` 的行给出 `id`、`uid`、`env`，前端的 `buildAccountOwners` 按账户号联表。不往台账的每条记录里存连接 id：连接可以删了重绑，uid 才是长期身份。外部下单告警带 `account`（账户号）。

**没记 uid 的旧记录**：连上读到 uid 后补进保险箱的同一条记录，并重新查重（同一个账户归连接顺序靠前的那个，后面的关掉通道，在写台账之前）。保存新连接前，同环境的旧记录先向交易所确认一次 uid；确认不了照常保存，回答里带一句提醒。连接数和账户数没有上限；只有「密钥还没存就先记下要连」的 id 最多 64 个，防没验证过的 id 灌进来。

| 方法 | 做什么 | 状态码 |
|---|---|---|
| `GET` | 现状：保险箱可不可用、有没有存、连接状态与原因、读到的账户配置（层级、持仓模式、权限）。**不含任何密钥，连末四位也没有** | 200 |
| `PUT` | 填 / 换。请求体 JSON `{ apiKey, apiSecret, passphrase }`：先校验格式，再用这组密钥向 OKX 读一次账户配置，通过才加密存盘、开始连接。回现状 | 400 格式不对；409 保险箱不可用；413 请求体超过 4 KiB；415 不是 JSON；422 OKX 拒绝 |
| `DELETE` | 删掉并断开，账户回到「未配置」，行情不受影响。回现状 | 200 |

任何错误回答里都没有请求体的内容。界面只在点添加 / 设置表单的「保存」时发这一次 PUT（`src/connections/connect/connection-vault.ts`），成功就清空输入框；界面不存密钥、不回显，也没有读回来的接口。

**密钥不外露**：okx-api 的 WebSocket 登录失败时自己会把 `apiKey` 打进日志，所以服务只用我们的日志函数，它先过一道脱敏（`createRedactingLogger`）；REST 出错时 axios 的错误里带请求头，
所以先整理成 `OkxApiError`（只留 OKX 的错误码与文案）再往外抛。`account-service.test.ts` 经真的 HTTP 与 WebSocket 填一组特别好认的密钥，扫线上所有帧（两个方向）、服务的控制台输出、HTTP 回答；
`e2e/connection-list.spec.ts` 在浏览器里再扫页面文字、本地存储、帧、控制台、其余请求。

**接入流程**（`exchanges/okx/account/manager.ts`）：
1. 私有 WebSocket 登录，订 `account`、`positions`、`orders` 三个频道（okx-api 管登录、心跳、断线重连与重订）；成交没有单独的频道，从 `orders` 推送里带的成交号与成交字段派生；
2. 三个频道都订上之后，用 REST 读全量（配置、余额、持仓、在途与近期委托、近期成交）——**先订后读**，推送与快照之间不漏；读的这段时间里到的推送先排着，读完按「更新时间较新的覆盖」合进去；
3. 发整体 `snapshot`，之后每条推送变成一个增量事件；
4. WebSocket 断了：`account`、`trading` 变 `disconnected`；okx-api 重连、重订之后回到第 2 步用 REST 对账，断线期间漏掉的成交、变了的委托与持仓经快照补上，成交按 `品种:成交号` 去重，不重不漏。

**持仓模式**：读 `account/config`；净持仓（`net_mode`）和双向持仓（`long_short_mode`）都支持（自己接 OKX 而不用 CCXT，就是为了原生支持双向持仓，#403），概览只显示当前是哪种，不算「不符」。
只有读到认不得的值才在 `trading` 能力里写原因，账户本身仍然是好的；**不改**，也没有改的接口。配置只在连接 / 重连对账时重读，在 OKX 网页端改了模式，要重连后才会反映。

**外部下单**：委托的 `tag` 不是 `katanaConsole`（`KATANA_ORDER_TAG`）的标为外部，发一条 `alert` 事件，界面弹「外部下单」提示并列在账户概览里；只检测，不拦截。第一次读全量只告警还在途的
（用户历史上自己下过的不翻出来吓人），重连对账时发现的新外部委托照常告警。

**假 OKX 的私有部分**（`dev/fake-okx-account.ts`）：REST 验签（密钥、时间戳、口令、签名、模拟盘请求头）、WebSocket 登录验签、账户 / 持仓 / 委托 / 成交的数据与推送，测试能放一张外部委托、改持仓模式、改认可的密钥，`seedHolding()` 一次放一笔持仓（BTC-USDT-SWAP 多 3 张）和一张挂单（#1459 的 e2e 与台账接入测试用；手动看面板时开发入口认 `KATANA_OKX_FAKE_SEED=1`）。
签名规则对照 `okx-api@3.2.6` 的源码，字段名对照它的类型（2026-10-20 读）；错误码与文案来自记忆，**待核对**。它能证明「我们按这套规则签名、按这套格式读」，证明不了「OKX 真的是这套」，
后者要本机用模拟盘密钥实测，步骤见[桌面外壳与本机服务（开发）](../contributing/desktop.md)。只在开发 / 测试入口出现（`service.cjs` 的标记检查也扫它的名字）。

**和决策记录 0029 的关系**：服务只拥有经网关账户（回放、模拟、实盘）的记录，OKX 账户属于这一类（用户 2026-10-20 定，`docs/decisions.md`）；账户状态在内存里折叠给连接窗；只读的那一半（账户、委托、成交、持仓对齐进台账、落盘、经 `ledger.watch` 给面板）在 #1459 做了：账户管理器经交易模块的回报入口（`Trading.reports`）把数据交给网关写台账，做法见 `docs/decisions.md` 2026-11-07「连上的交易所账户进台账」；
下单仍在 OKX 场所那一票（#407）。`account.watch` 和 `/connections` 只给 `ui` 角色（#424）：`agent` 角色订 `account.watch` 回 `forbidden`（先于参数校验），调 `/connections` 回 403 `{ error: 'forbidden' }`。`account.watch` 由数据源的账户适配器供、不归交易模块，所以留在基础 op 表里，用表里的 `roles` 一栏限定角色（`opAllows`，和 `TRADING_OPS` 同一种查表）。

## OKX 模拟盘下单（#407）

模拟盘账户可以经**执行网关**下单；入口只有一个：线路的 `order.place` 等 op → `trading/ops.ts` → 网关 → OKX 场所 → `exchanges/okx/trade/rest.ts`（依赖规则 `okx-api-behind-interface`，`single-entrance.test.ts` 读源码守着：okx-api 的写方法与下单端点只出现在这一个文件，`createOkxVenue` 只被网关调）。
交易锁拦在网关里：锁上时假 OKX 一个请求也收不到；`live` 账户没有场所，下单一律拒（#407 不开放实盘）。

| 文件 | 做什么 |
|---|---|
| `trade/rest.ts` | 下单 / 撤单 / 改单 / 查单 / 附带止盈止损（`attachAlgoOrds`）与撤算法单的 REST 封装。`okx-api` 的 `postPrivate` 会把请求的 `tag` 盖成它自己的经纪商标识，所以子类 `KatanaRestClient` 直接调私有的 `_call`，保证每张单带 `tag: katanaConsole`（对账认「外部下单」靠它）。错误分三种：交易所回的拒绝（确定没成）、没有回话（不知道成没成，待核实）、其余。 |
| `trade/venue.ts` | OKX 场所：数量换算（台账存基础币，永续按面值换成张，张数必须是 `lotSz` 的整数倍，不是就在网关前拒并说明）、`clOrdId`（`client-order-id.ts`，由台账委托号算出，≤32 位字母数字）、净持仓只减仓 `reduceOnly`、双向持仓 `posSide`、括号单的 `attachAlgoOrds` 与算法单撤销、发出后没回话标待核实、重连后按 `clOrdId` 核实。 |
| `account/manager.ts` | 把交易会话（`OkxTradeSession`）交给场所；密钥没有交易权限时 `trading` 能力是 error，原因写「没有交易权限」。 |

结果经场所的 `onUpdate` 回到网关，网关再经 `gateway.reports`（#1459）写进台账：回执（交易所委托号）、拒绝、核实结果、成交都是同一条写入路径，不另开旁路。
**假 OKX 的下单端点**（`dev/fake-okx-account.ts`，只在开发 / 测试入口）：签名的 `POST /trade/order`、`cancel-order`、`amend-order`、`cancel-algos`、`GET /trade/order`，净 / 双向两种持仓模式，模拟成交与持仓变化，能「吞掉下一个回应」来造待核实，`triggerAlgo` 触发止损。
字段名与错误码读自 `okx-api@3.2.6` 的类型（2026-11-07 读）；OKX 官方文档读不到的部分（算法单 OCO 与撤销语义、各错误码的文案）**待核对**，假 OKX 只证明我们按这套格式发、按这套格式读，真 OKX 要本机用模拟盘密钥实测（本票没有测）。
测试：`trading/okx-trading.test.ts`（服务内整条线）、`e2e/okx-trading-ui.spec.ts`（真服务进程 + 假 OKX + 订单表 / 持仓表，已进冒烟集）。

## 交易所连接器

内置的免 Key 公开行情（#325，[0024](adr/0024-binance-public-connector.md)）：`packages/service/src/exchanges/`，每个交易所一个目录（`binance/`、`okx/`），通用件在 `exchanges/` 下不认识任何交易所：

| 文件 | 管什么 |
| --- | --- |
| `backoff.ts` | 指数退避加半抖动，有上限 |
| `limiter.ts` | 滑动窗口里按权重计数，不够就先进先出排队；可用响应头校正已用权重；429 / 418 后整体暂停到 Retry-After |
| `reconnecting-socket.ts` | 断了按退避重连，稳定后归零；半开连接的看门狗；握手被拒的 HTTP 状态单独处理 |
| `binance/*` | 端点与权重表、REST 客户端、组合流连接、品种目录、K 线、逐笔、订单簿对齐、24 小时行情、数据集 `crypto.tickers`；`index.ts` 出 `SourceAdapter` |
| `okx/*` | OKX 公开行情与模拟盘账户只读（见上「OKX」两节）；`adapter.ts` 出 `SourceAdapter` |
| `ashare/*` | A 股公开数据（#462）：每家上游的请求口（限频、熔断）、通达信盘后包、腾讯与东方财富的 K 线、腾讯行情；`index.ts` 出 `SourceAdapter`（见下「A 股公开数据」），`routing.ts`、`router.ts`、`routing-admin.ts` 是能力路由（#1614，见下「能力路由」） |
| `tdx-local/*` | 本地通达信目录（#1616）：读 vipdoc 的 `.day`、`.lc1`、`.lc5`，目录与 K 线（见下「本地通达信目录」）；`index.ts` 出 A 股能力路由的 `AshareProvider`，不是单独的 `SourceAdapter` |

OKX 的 REST 限频用 `limiter.ts`（`okx/rest.ts` 的 `LIMITS`）。WebSocket 不用 `reconnecting-socket.ts`：OKX 的连接、登录签名、文本心跳、断线重订、公有 / business 端点分流都由 `okx-api` 的 `WebsocketClient` 管，换成通用件等于自己重写一遍 OKX 的流协议（#493，`docs/decisions.md`）。

- **一个交易所一个数据源**：`binance` 里现货与 U 本位永续合在一起（ref `BTCUSDT.BINANCE`、`BTCUSDT-PERP.BINANCE`）。能力声明静态；连接的实时状态走每个订阅的 `onStatus`。
- **惰性**：没有订阅者就不连交易所，开关（前端的 `prefs.connections`）关了，前端不订阅，连接随最后一个订阅者走而关。
- **用到的接口**：现货 `exchangeInfo`、`klines`、`aggTrades`、`depth`、`ticker/24hr`，永续 `exchangeInfo`、`klines`、`aggTrades`、`depth`、`ticker/24hr`、`openInterest`；
  流 `kline_<周期>`、`aggTrade`、`depth@100ms`、`!miniTicker@arr`、永续的 `!markPrice@arr`。U 本位流按路径分两条连接（`/market`、`/public`）。
- **补缺口**：K 线重连后从最后一根（没收到过则从订阅时刻所在的那根）起用 REST 补；逐笔按归集 id 补；盘口重取快照再推一次整本（`snapshot: true`）。
- **开发 / 测试**：`dev/fake-binance.ts` 是本机的假交易所（HTTP + WebSocket），单元、服务级、浏览器测试都对着它，回放 `exchanges/binance/fixtures/` 里 2026-10-17 的真实抓取；
  开发入口 `KATANA_BINANCE`：不设 = 连真币安，`off` = 不装配，JSON `{endpoints, tuning?}` = 指向假币安。打包检查扫 `createFakeBinance`、`KATANA_BINANCE`，假的不进 `service.cjs`。

币安账户（#3579）：`exchanges/binance/account/`，经 `exchange-accounts.ts` 装配，一家能连几个，怎么加别家见[怎么加一家交易所](adding-an-exchange.md)。
开发入口 `KATANA_BINANCE_ACCOUNT`：不设 = 填的密钥连真币安（存内存保险箱），`fake` = 起一个本地假币安账户（密钥见 `dev/fake-binance-account.ts` 的 `FAKE_BINANCE_KEYS`，价格跟公开行情），JSON `{endpoints}` = 指向自己起的那个。

## A 股公开数据

免 Key 的 A 股连接（#462，决策记录 0030）：`exchanges/ashare/`，数据源 id `ashare`，一个连接供沪、深、北三个交易所（`venues: ['XSHG', 'XSHE', 'BJSE']`），ref 是品种 id `代码.场所`（`600519.XSHG`、`000001.XSHE`、`920992.BJSE`）。
上游都是公开网页接口、不是官方 API，随时会变；事实与出处在 #447、#462 的调研笔记和各文件开头的注释里。

| 能力 | 上游 | 说明 |
| --- | --- | --- |
| `directory` | 通达信盘后包 `g4day/YYYYMMDD.zip` | 最近一个已发布的包（北京时间 17:30 前从上一个交易日找起，404 往前找）；股票（板块按代码段、ST 按简称）、ETF、指数进目录。给了数据目录就存一份 `ashare/tdx/`，只留最新的 |
| `bars` | 腾讯 `fqkline`、`mkline`；北交所与腾讯失败时东方财富 `push2his` | 原生 `M1 M5 M15 M30 H1 D W MN`，不合成（A 股 60 分钟不按整点切）；只取不复权；日周月分段拉（每段 ≤ 640 根）；分钟只有最近 320 根。量换成股；日线时间是交易日 UTC 0 点，分钟线是开盘时刻。历史日线走和币安回放同一个历史块缓存，存储是本地仓库（`warehouse/`，见下「本地数据仓库」）：过完的块存下来、不再问上游；分钟线不缓存（腾讯只给最近 320 根，过了窗口整块会残缺）。声明 `adjust`：前、后复权由下面的 `cn.adjustFactors` 在服务里按比例算（见上「复权」），股票、ETF、LOF 都能复权 |
| `quotes` | 腾讯 `qt.gtimg.cn` | 所有订阅共用一个轮询（盘中 5 秒、盘后 5 分钟），每批 50 个；带交易所口径的昨收 `prevClose` |
| `query` | 东方财富 `push2ex`（`getTopicZTPool` 等四个） | 涨停四池 `cn.limitUp`、`cn.broken`、`cn.limitDown`、`cn.prevLimitUp`（#627，标准定义在市场包 `wire/cn/pools.ts`），参数是交易日。由四池算出来的连板梯队 `cn.ladder` 与市场情绪 `cn.sentiment`（不写日期时跟四池一样落在最近一个交易日，周末也有数；#631，定义在 `wire/cn/derived.ts`，算法是市场包的纯函数 `cn-pools-derived.ts`，情绪分照搬 TSP 的 `emotion_score.py`；只有四池时只给「投机」分，总分为空），四个池都取到才算。和东方财富 K 线共用一个请求口。上游回的 `qdate` 是它最近一个有池子的交易日、不是数据的日子（2026-11-14 实测：请求 11-12 回 `qdate` 11-13，池子是 11-12 的），所以不拿它跟请求的日子比；保留期里的往日照取，超出保留期（同日实测最近一个交易日往前 14 个交易日，单次实测待核对）回空池子，这种空池子回 `non_trading_day`，不说成「没有涨停」；周末、还没到的日子、当天 09:25 前不发请求，直接回原因；`rc` 不是 0 回 `error`、形状不对回 `format_changed`，都不回空表。解析照搬 stock-sdk（ISC），没装它：它把这些失败吞成空数组 |
| `query`（续） | 东方财富 `datacenter-web.eastmoney.com/api/data/v1/get` | 龙虎榜（#628，定义在 `wire/cn/dragon-tiger.ts`，适配器 `dragon-tiger.ts`）：`cn.dragonTiger` 日榜（报表 `RPT_DAILYBILLBOARD_DETAILSNEW`，参数交易日）一条上榜原因一行，同股多条原因保留多行；`cn.dragonTigerSeats` 一只票的买卖席位（`RPT_BILLBOARD_DAILYDETAILSBUY` / `SELL`，参数交易日加 `symbol`），机构专用席位（营业部代码 `0`）标 `institution`。金额是元，百分比 3.66 表示 3.66%。和东方财富其他接口共用一个请求口。`code=9201` 是空表；别的非 0 码回 `error`、没有 `result` 或 `data` 不是数组回 `format_changed`（stock-sdk 把它们都当空表，这里不行）；有一行的上榜日不是请求的那天回 `format_changed`，不冒充。当天 18:00（北京时间）前的空表回 `not_ready`——龙虎榜几点出两家文档都没写（待核对），这是自定的保守值。日榜进每日存档，席位不存（上游留全史） |
| `query`（续） | 腾讯 `qt.gtimg.cn` + 盘后包的代码表 | 标准定义在市场包 `wire/cn/market.ts`：`cn.snapshot` 全市场 A 股快照（价、涨跌幅、今开、最高、最低、昨收、成交额与量、换手、量比、总 / 流通市值、板块；参数 `venue?`），整张缓存盘中 60 秒、盘后 10 分钟，五千多只一轮约二十秒；每取到一张往涨速缓冲里存一份（`cn.speed`），盘中异动 `cn.intradaySignals` 也由它判（`ashare/signals.ts`）；`cn.indices` 九个主要指数。行业、地域还没有（只有东方财富给）；有一批取不到整张失败并写原因 |
| `query`（续） | 新浪 `realstock/company/{代码}/hfq.js` | `cn.adjustFactors`（参数 `symbol`）：一只的后复权因子，按生效日从早到晚，比例口径（前复权价 = 不复权价 × 因子 ÷ 最新因子），给复权开关 #460 用。新浪限频严，请求口串行、至少隔 5 秒，按需逐只取，每只缓存到北京时间换日；指数不问上游、回空表。ETF、LOF 不用新浪（它给 ETF 的 f 恒为 1，s 列口径前后不一、拆分日跟成交价对不上，#2693 实测），见下一行 |
| `query`（续） | 东方财富基金资料 `fundf10.eastmoney.com/fhsp_{代码}.html` | `cn.adjustFactors` 的 ETF、LOF（#2693，`eastmoney-fund.ts`）：分红表（除息日、每 10 份派现）与拆分表（折算日、1:k），每次事件的前收取生效前最后一根不复权日线（往前一直找，停牌几个月也找得到；走历史块缓存）；一根都找不到的是早于这个源第一根日线的事件（如 510300 上市前的折算），跳过不影响任何一根的前复权价，按同一个比例口径合成因子（市场包 `fundFactors`：派现比例 = 前收 ÷（前收 − 每份派现），拆分比例 = k，从折算日之后的第一根生效）；只算生效时刻在今天以前（含）的事件，按实际生效时刻比（折算日当天折算还没生效）。数据集来源写 `eastmoney`；每只同样缓存到北京时间换日 |
| `query`（续） | 同花顺涨停揭秘 `data.10jqka.com.cn/dataapi/limit_up/limit_up_pool` | `cn.limitUpReasons`（参数是交易日，定义在 `wire/cn/pools.ts`）：涨停池带上游写的涨停原因（多个题材用「+」连起来）、板型、「N天M板」、首封 / 最后封板时刻、开板次数（没开过是空）、封单额（元）、封板成功率。不含北交所（上游就没有），没有行业，不和东方财富的涨停池合并。自己一个请求口，间隔 1 秒加 0–0.3 秒抖动，一页 200 行取完为止。上游的 `data.date` 对不上、或者有一行首封不在那天，回 `non_trading_day`；`status_code` 不是 0（日期太早时是 -1）回 `error`。题材热点 `cn.themes`（#1801，定义在 `wire/cn/themes.ts`，算法是市场包的纯函数 `cn-themes.ts`）由同一张表按「+」拆题材归并算，来源与时刻跟着这张表，不另存档 |
| `query`（续） | 东方财富 `push2ex/getAllStockChanges` | `cn.changes`（#630，定义在 `wire/cn/changes.ts`；参数 `types?`，22 类多选，不写是全部）：全市场盘口异动，一条一行、最新的在前：时刻、品种、名字、类型（英文编号照 stock-sdk）、分组（成交量类 / 价格类，看板药丸按它分）、价格、涨跌幅；成交量类另有成交量（股）与成交额（元）；上游原文在 `detail`。上游只给时分秒，算作最近一个到了 09:15 的交易日（待核对）。按 `tc` 翻页，单页 5000、最多 10 页；到上限还没收全照样回已收到的，在表的 `source.incomplete` 写明。`rc` 不是 0 回 `error`，`data` 为 null 是没有异动（空表），回了没请求的类型码回 `format_changed`。类型码、参数与翻页照搬 stock-sdk（ISC），没装它 |
| `query`（续） | 腾讯 `rank/pt/getRank`（板块）；东方财富 `push2ex/getTopicZDFenBu`、`ulist.np`（涨跌分布） | 标准定义在市场包 `wire/cn/boards.ts`（#629）。`cn.boards`（`tencent-boards.ts`，2026-12-26 从东方财富换来，东方财富的 `clist` 已经一直 502，没有留作备用；参数 `type`：`concept` 概念 / `industry` 申万二级行业）每个板块一行，按涨跌幅排名，带板块指数、涨跌、总市值、换手、上涨家数、成分股只数、领涨股（名字、编号、涨跌幅）。上游没有下跌家数，不给。概念里不是题材的（`cn-label-boards.ts` 的名单）不收。一页 200 条翻完；排行是现排的，盘中翻页会重一个漏一个，按编号去重，数目不够就再翻一遍：还差的写进 `source.incomplete`，整页没给全就是失败。排行不带时刻，`asOf` 取腾讯行情里第一个板块的。自己一个请求口、间隔 150 毫秒，同一种 50 秒内共用一次。`cn.breadth` 一行：涨跌分布的十一档（涨停、7% 以上未封、5–7%、3–5%、0–3%、平盘，跌的一侧对称）加沪深京三个综指的上涨 / 平盘 / 下跌家数与成交额之和，两种口径各自原样给、不互相凑。上游只有最近一个交易日的：不写日期取那一天（盘中是此刻，收盘后、周末、09:25 前是上一个交易日收盘的，2026-11-14 周六实测上游回 `qdate` 20261113），写了往日的交易日回 `source_unsupported`，没到的日子和 09:25 前的当天回 `not_ready`，写了非交易日回 `non_trading_day`；分布的 `qdate` 不是要取的那天回 `not_ready`；家数那一半取不到整张失败。clist 和东方财富 K 线共用 push2 一族的请求口，ulist.np 走 push2delay 自己的口（2026-11-14 实测 clist 502 熔断时它照常回，不能被 clist 拖着），涨跌分布走 push2ex 的口 |
| `query`（续） | 腾讯 `rank/hs/getBoardRankList` | `cn.themeMembers`（`tencent-boards.ts`，#3124，标准定义在 `wire/cn/cycle.ts`；参数 `board`：板块名或编号，`date?`）：一个板块现在的成分，一只一行。名字到编号用 `cn.boards` 的同一份（概念先、行业后，不是题材的照样不收），没有同名的回 `invalid_request`。一页 200 只翻完，跟 `cn.boards` 一样按编号去重、少了再翻一遍，还差的写进 `source.incomplete`。上游没有往日的成分：往日回现在的名单，涨跌幅与成交额是空，写进 `source.incomplete`。连板数取自同一天的涨停池，涨停池取不到就空着。不存档 |
| `query`（续） | 腾讯 `newfqkline/get`（板块日线）、`rank/pt/getRank`（当天） | `cn.boardRankRotation`（`board-days.ts`，#3124，标准定义在 `wire/cn/cycle.ts`）：每天把 `cn.boards` 的全部板块按板块指数涨跌幅排名，排名与信号在 `data-engine` 的 `ashare/rotation.rs`，跟模拟源同一份。往日的一个板块一次请求（最近 65 根，2026-12-26 实测 811 个概念串着取 266 秒、没有被限），只在存档缺天时后台取一遍，存成 `ashare/archive/{日期}/cn.boardDays.{concept,industry}.json`；没取完回 `not_ready` 与进度，一个板块三次取不到就停、5 分钟后接着取。收盘后的那天从排行表存；盘中的那天接在最后、不存。前一个交易日没有日线的板块那天算没数。没用过这张表的不定时取。 |
| `query`（续） | 新浪资金流向 `MoneyFlow.ssl_bkzj_bk`、`ssl_bkzj_ssggzj` | 标准定义在市场包 `wire/cn/flows.ts`（#1801，适配器 `sina-flow.ts`）：`cn.fundFlow`（参数 `type`：`industry` / `concept`，新浪的板块分法，一页 500 取完）一个板块一行，按净流入从多到少，带流入、流出、净流入占成交额、领涨股；`cn.stockFlow`（参数 `side?`：`inflow` 默认 / `outflow`）主力净流入或净流出最多的一页 100 只，只留股票（ETF、债券筛掉），主力是新浪页面的口径。上游没有时间戳，描述的时刻按交易日推。和复权因子共用新浪那一个请求口（5 秒） |
| `query`（续） | 同花顺热榜 `dq.10jqka.com.cn/fuyao/hot_list_data/out/hot_list/v1/stock` | `cn.hotStocks`（参数 `list`：`popularity` 人气榜 / `soaring` 飙升榜，一小时榜；定义在 `wire/cn/attention.ts`，适配器 `ths-hot.ts`）：名次、涨跌幅、热度、名次变化、几天几板标签、概念标签；上游的 AI 解读不收。和涨停揭秘共用同花顺的请求口 |
| `query`（续） | 腾讯分时 `appstock/app/day/query` | `cn.intraday`（参数 `symbol?`，不写是上证、深证成指、创业板指、科创 50、深证综指；定义在 `wire/cn/intraday.ts`，适配器 `intraday.ts`）：最近一个有点的交易日每分钟一行（15:00 之后的盘后固定价格交易不收），带按昨收算的涨跌幅、累计成交额，和上一个交易日同一「HH:MM」的累计成交额；#2661 加了参数 `date?`（在腾讯给的最近 5 个交易日里取那一天，不在里面写上游给到哪几天）和昨收、每分钟成交额、成交额加权均价三列，往日的先读日序列存档（`day-series.ts`）。走腾讯 K 线的三个入口 |
| `query`（续） | 同图表的日线（`bars.ts`） | `cn.dailyBars`（参数 `symbol`、`start?`、`end?`，定义在 `wire/cn/intraday.ts`，适配器 `daily-bars.ts`，#2661）：起止日期里每天一行，开高低收、成交量、对前一天收盘的涨跌幅（多往前取 20 个自然日算第一根） |
| `query`（续） | 金十 `www.jin10.com/flash_newest.js`、财联社电报 `www.cls.cn/v1/roll/get_roll_list`、 东方财富快讯 `np-weblist.eastmoney.com/comm/web/getFastNewsList` | `cn.news`（无参数，定义在 `wire/cn/attention.ts`，适配器 `news.ts`，三家的解析在 `jin10.ts`、`cls.ts`、`eastmoney-news.ts`）：每家最近 50 条 ，归并成一件一行，新的在前：时刻、标题、正文（去掉重复的【标题】与报头日期）、来源标没标重点、关联的沪深京股票、题材、哪几家报的。归并走重点资讯同一套（data-engine 的 `ashare/news.rs`），代表条目按金十、财联社、东方财富的先后取。三家各一个请求口、各缓存 60 秒；一家失败照给别家，`source.incomplete` 写 `Market news unavailable (编号): 原因`，三家都失败才报错。金十会员内容（`lock`）与英文频道（5）不收，财联社广告不收；财联社的签名是 md5(sha1(排好序的查询串))，按参数算。`cn.keyNews`（`key-news.ts`）拿三家没归并过的条目跟巨潮公告一起归并一次 |

- **真接口核对**（2026-10-23）：分钟线标的是柱的结束时刻；腾讯 K 线的量主板是手、科创板是股，东方财富北交所是手。腾讯分钟线 `web.ifzq` 会 301 到解析不了的域名，所以 proxy 入口排第一；东方财富在 `beg=0` 时不管 `lmt`、回全部历史，所以没给起点时按根数估一个起点。
- **限频与熔断**（`http.ts`）：每家一个请求口，串行发；腾讯间隔 150 毫秒、东方财富 1.2 秒加 0–0.4 秒抖动、通达信 1 秒、新浪 5 秒、同花顺 1 秒；403 不重试；连续 3 次失败停 1 分钟，期间直接报原因，「暂停到几点」写北京时间（`zone`，别的数据源不给是 UTC）。腾讯 K 线的三个入口各自冷却 2 分钟。
  排队的算术在 `rate-meter.ts`（容量 1 的令牌桶，口径照 TSP 的 `_Bucket`，金样例 `rate-bucket.vectors.json`）；每个请求口记排队、在途、最近一分钟发出 / 被限 / 冷却中被拒与冷却原因，`rate()` 出只读快照。`index.ts` 把各口登记成限频器（写明经它取哪些数据集），`GET /data-status/rate` 读它们，「数据」面板的「限速排队」一列与详情的「限速」一段按它显示（#3002）。按配置接的源每个数据集一个口（`custom/sources.ts`），同样登记。
  东方财富按域名分五个请求口：push2ex（涨停四池、异动、涨跌分布）、push2 一族（K 线）、push2delay（ulist.np）、datacenter-web（龙虎榜）、快讯，各自排队与熔断；金十、财联社各一个。
  2026-11-12 从境外出口（悉尼）实测：push2 一族连接超时、nginx 502、发完请求被断开、正文读到一半停住，push2ex 与 datacenter-web 约 0.4 秒都回；原先共用一个口时，push2 连败三次的熔断把涨停四池也停了，排在 15 秒超时后面的请求跟着等（#1801）。
  失败原因一律中文：连不上时按 undici 的错误码写（建立连接超时、对方断开了连接……），正文读到一半超时写「请求超时（正文没读完）」，不漏英文原文。
  资金流向、人气榜、分时、快讯的表按参数缓存（盘中 60 秒、盘后 10 分钟，资金流向盘中 50 秒，快讯 60 秒；`table-cache.ts`），看板上几个格子同时取同一张表只问一次上游。
  涨停四池（按池 + 交易日）、涨跌分布、盘口异动（按类型组合）也在服务里共用，共用多久等于各自声明的刷新间隔（60、60、30 秒），从发请求算起：同一轮刷新里各格共用一次，下一轮一定重取。
  2026-11-12 真上游下开「综合看盘」，状态条与情绪格的读数各自取 `cn.sentiment`，一开约 12 次、每次 4 个池子，push2ex 的口上排了约 50 个请求，连板梯队、炸板、跌停 96 秒还没轮到（#1801）。
  盘口异动里的 B 股（深 200、沪 900）跳过，不算格式变了。
- **实时 K 线**：没有推送，盘中每 10 秒取最近两根，有变化才推；失败经 `onStatus` 报原因。
- **还没有**：逐笔、盘口、回放等数据集（跟踪票 #626 与 #462）。东方财富的 push2 一族从部分网络（2026-10-23 与 2026-11-12 的境外出口）经常连不上或被断开，这时北交所 K 线取不到，原因照常传到前端；市场涨跌家数与总成交额（`cn.breadth` 的 ulist.np）走 push2delay 的口，涨跌分布与涨停四池走 push2ex 的口，都不被 push2 的熔断拖累。
- **每日存档**（`archive.ts`、`daily.ts`，#447）：按交易日取的四个池、涨停原因和龙虎榜日榜，那天北京时间 15:05 之后算定了：先读存档 `ashare/archive/{日期}/{编号}.json`，没有再问上游并存下；没定的（盘中、盘前）每次问上游、不存。没有数据目录只存在内存里。
  有数据目录时服务每分钟看一次：最近 30 个自然日里定了的交易日缺哪张就补哪张（启动时那一轮就是补齐），一次只问一个；上游说没有那天不再问，别的失败过 30 分钟再试。
  存档的请求是后台请求（`priority.ts`），各上游的请求口让前台的格子先走（#1801：启动补齐 30 天的四池实测 77 秒以上）。
  09:26–09:30 另存一份昨日涨停池（`cn.prevLimitUp.auction`），那时的价格是集合竞价的结果，开盘后就拿不到了。
- **测试车道**：模拟行情（`dev/sim-source.ts`）带同编号的四个池、涨停原因和连板梯队、市场情绪（市场包 `sim/cn-pools.ts`，模拟 A 股品种，确定性），以及龙虎榜日榜与席位（`sim/cn-dragon-tiger.ts`），给前端的 A 股看板与浏览器测试用。
- **交易日历**：市场包 `rules-cn.ts` 的 `TRADING_CALENDARS.cn`，2015–2025 照搬 exchange_calendars 的 XSHG 预置休市日，2026 手写。
- **开发 / 测试**：`dev/fake-ashare.ts` 是本机的假上游（确定性算出来的数据，不是真行情）；开发入口 `KATANA_ASHARE`：不设 = 连真上游，`off` = 不装配，JSON `{endpoints}` = 指向假上游。打包检查扫 `startFakeAshare`、`KATANA_ASHARE`。

### 盘后管道（#2998）

`close-pipeline/`：每个 A 股交易日 15:35 之后、那天的全市场日线就绪后，跑「取数 → 校验 → 重算增强表」，口径写在 #2998。
取数走研究工作流的两个口（`research/universe.ts`：A 股公开数据读全市场日线存档，模拟行情读品种目录与 K 线），校验用市场包 `data-health.ts` 的日 K 判据，
增强表是市场包 `cn-close-enrich.ts`（TSP `compute_indicators` 的列，金样例对上），存 `<数据目录>/ashare/close/{日期}.json.gz`（一行一只票），运行记录在同目录 `runs.json`（50 条）。
服务开着每分钟看一次（范围的时钟，测试车道拨时钟就能走一遍），开机补最近 30 个自然日里没跑过的交易日，一次一个。
到那天为止存档要存够增强表最长的回看窗口（61 天）才跑；存档补满 260 天后，按不满 260 根算过的日子各重算一次（`refill`）。
HTTP（只给 `ui` 角色）：`GET /close-pipeline` 状态与记录，`POST /close-pipeline/run {date?}` 手动跑（在跑 409、日子不对 400），`GET /close-pipeline/enriched?date=&symbol=` 增强表的一行。
主范围由正式入口开机就起（`production.ts`），别的范围（测试车道、开发入口）第一次有人看时才起，范围没了就停；只有主范围落盘。

### 能力路由（#1614，父规格 #1613）

对外还是一个 `ashare` 数据源（前端、面板、Agent 不用改）；里面有一个组合层（`ashare/router.ts`），把 A 股的七种能力各转给一个数据源；用户没选过的是自动的，内置的「A 股公开数据」在前：

| 能力编号 | 是什么 | 组合层怎么转 |
| --- | --- | --- |
| `directory` | 品种目录 | `directory.get`；只留沪、深、北三个交易所的品种 |
| `bars.daily` | 日K | 周期 `D`、`W`、`MN` 的 `bars.get` / `bars.subscribe` |
| `bars.minute` | 分钟K | 周期 `M1`、`M5`、`M15`、`M30`、`H1` |
| `adjustFactors` | 复权因子 | 复权（见上「复权」）包在组合层最外面，因子从这条路由取，所以日K 与复权因子可以来自不同的源 |
| `quotes` | 实时行情 | `quotes.subscribe` |
| `depth5` | 五档盘口 | `depth.subscribe`（内置的取腾讯行情快照里的五档，断了用新浪的，#2768） |
| `financials` | 财务报表 | 数据集 `cn.financials` 的 `query.get`（#3021）：内置的取东方财富 F10；候选还有模拟行情（只在开发与测试入口）和按配置接的数据源里接了 `cn.financials` 的连接（`custom/ashare-financials.ts`） |

别的数据集（`query.get`，涨停池、快照、`cn.adjustFactors` 这些）不跟能力路由走：一直由内置的取，选源另有一套（偏好 `datasetSources`）。

- **自动换源**（没手动选过的能力；用户 2026-12-30 定）：默认源在前，后面是声明了 `auto` 的 provider（`true` 或能力清单），带 `offline` 的永远排最后（联网的停用了也先问一遍）。一次没取到，同一次就问下一家；连着 3 次没取到停用 60 秒，到点再试，
  又不行就停得更久（翻倍，封顶 5 分钟）。订阅断了先把下一家订上，它给出数据才换过去；停用到点后悄悄订上试，给出数据才换回。换之前 K 线核对重叠的收盘与量级（`sameBasis`），对不上不换。
  规则是纯函数（`ashare/failover.ts`），订阅的换法在 `failover-subscribe.ts`。离线来源（`offline`：本地通达信、`local-days.ts` 的本机日线湖）默认不给：取 K 线的请求带 `offline` 回调、订阅带 `offline: true` 才用，只有界面的图带（线上是 `bars.get` / `bars.subscribe` 的 `offline: 'allow'`，`serve.ts` 只认 `ui` 角色）；提醒、扫描、回测、策略、MCP 工具一律当它不存在，联网的全断了照旧报错。用了离线的，回调拿到来源与数据到哪天，经 `bars.get` 的头帧回到图表状态（`FeedStatus.offline`）。它只给历史：不接订阅（联网的全断了就报断开，原因里写明停在哪天），不进口径账本，给不出不停用它，顶上了也不算联网取到；图上已经是联网数据时，只接口径对得上的更早历史，不动最新一段；翻到它的起点说够不着。图上是离线历史时每 15 秒试一次联网的，取到了就触发一次 `onReset` 让图整段重取，之前不推实时柱。用户自己选定离线来源时照选的给，不受这些限制。本机日线只供 D、W、MN，只认从最新一天往回交易日不缺的那一段，超出这一段的请求报给不了。
  内置公开数据里同样的规则管着腾讯与新浪（实时、五档，`quote-sources.ts`）、腾讯与东方财富（K 线，`bars.ts`）。
- **手动选定的规矩**（用户 2026-11-06 定，见 #1613）：选定的取不到就报原因（`WireError` 带 provider 给的原因码与说明），不偷偷换源；没声明这项能力的源选不上；
  候选只列声明了并且就绪的，声明了没就绪的放进 `pending` 带原因（界面置灰）。选定的源被删了（按配置接的源）或不再提供这项能力，路由还指着它，取数回「选定的数据源 … 不在了 / 不提供 …」。
  改了选择只管新开的取数：已经订着的 K 线、行情不会因为改选择中途换源，重新打开图表才换。
- **能力声明跟着路由变**：`SourceInfo.capabilities` 里 `directory`、`quotes`、`depth`、`bars`（周期取选定源给得出的、`adjust` 取复权因子这条路由能不能用）取生效源现在能不能用，不能用写原因（`bars` 不写 `source_unsupported`，免得被当成只有表格的源）；
  `note` 在原文后面追加和默认不同的路由：「日K ← 模拟行情、实时行情 ← …」（只列和默认不同的）。路由或 provider 的就绪状态变了，经 `sources.watch` 推给界面。
- **存哪**：数据目录的 `ashare/routing.json`（`{ "bars.daily": "tdx-local" }`，只存和默认不同的；坏了当没有、丢掉认不得的键、不保留兼容层）；没有数据目录只在内存里。
- **HTTP 管理接口**（只给 ui 角色，过的关同按配置接的数据源；`ashare/routing-admin.ts`）：`GET /ashare/routing` 回能力路由矩阵 `{ capabilities: [...] }`，一项能力一行
  `{ id, label, default, defaultName, effective, effectiveName, effectiveUpstream?, usable, reason?, candidates: [{ id, name }], pending: [{ id, name, reason }], lastFetch?, auto? }`（`label`、`name` 是消息描述符或原话，界面按语言翻；`defaultName` 给「恢复默认」用：内置没有这项能力时它不在候选里；
  `effectiveUpstream` 是生效源这项能力背后实际问的上游（`AshareProvider.upstream`，内置的写腾讯、新浪、东方财富 F10……）；`lastFetch` 是这项能力服务这次启动以来最近一次真取数 `{ source, at, ok, error? }`，只在内存里，实时行情与五档收到第一份算成；
  `auto` 是自动选用的现状 `{ using, why, retryAt, lastOkAt }`：`using` 是正在用哪家的名字，`why` 是 `preferred` 首选在用 / `switched` 换过了 / `all_down` 全断了，`retryAt` 是首选什么时候再试；手动选定的没有这一项）；
  `PUT /ashare/routing/<能力编号>` 请求体 `{ source }` 选源（选回 `ashare` 就是恢复默认，不校验、永远选得上），回改完的矩阵；能力不认识 404、请求体不对 400、校验不过 422 `{ error: 'unknown_source' | 'not_declared' | 'not_ready', reason? }`。
  界面是「设置 › 数据源」与「连接」窗里的「A 股数据源」（同一个组件 `src/shell/connections/AshareRoutingPane.tsx`，#3021），一行一个能力，顺序同 `ASHARE_CAPABILITIES`。
- **形状的出处**：TSP 的能力路由矩阵（shy3130/tick-stock-panel，MIT，2026-11-06 读 `backend/app/data_providers/capabilities.py`：能力注册表、候选 / pending / usable、`capability_gate` 的「日K ← 源名」标签），代码是 TypeScript 自己写的。
  与 TSP 不同：TSP 偏好里存了不合法的源会静默回退默认，这里不回退。

**A 股日线自动补缺的状态（#2499，`ashare/day-bars.ts`、`day-status.ts`、`history-admin.ts`）**：开着服务就在后台把最近 260 个交易日里没存的盘后包补进本机湖，
一天的数过了检查（`day-check.ts`：代码不重复；开高低收为正且低 ≤ 开 / 收 ≤ 高，停牌股开高低、量、额全 0；股票数比临近一天少不超过 2%）才写；价格对不上的不超过 5 只就只略掉它们（日志记代码）。
日历覆盖的年份（2015–2027）里交易日 404 一律算缺、照常重试，不当休市。一轮里连着 3 天 404、上游不通或写不进湖就停这一轮。
本机湖打不开时不报错，回 `down` 带原因（`latest` 为 null、`stored` 为 0）。
`GET /ashare/history`（只给 ui 角色，别的 403，其它方法 405）回：

```ts
{
  state: 'ok' | 'filling' | 'down' // down：缺着而补缺停住了（上游不通、写不进湖），或最新一天取失败且没有别的缺口能取
  latest: string | null // 已存的最近交易日
  expected: string // 现在应该有的最近交易日（17:30 前是上一个）
  stored: number
  wanted: number // 回补窗口里的交易日数，记着休市的不算
  missing: number
  current: string | null // 正在取哪天
  lastOkAt: number | null // 本次服务开着以来最近一次存下的时刻
  lastError: { id: string; message: string; values?: object } | null // 可翻译的一句话，不带本机路径
  retryAt: number | null // 失败的日子里最早哪时再试
}
```

**一个数据源怎么声明自己能给 A 股的哪些能力（`ashare/routing.ts` 的 `AshareProvider`）**：交一个 provider 登记进 `AshareProviderSet`，再经 `ashareAdapter({ providers })` 接进来
（正式入口在 `production.ts`，开发 / 测试入口在 `dev/run.ts`；固定的几个用 `ashareProviderSet([...])`，会变的一组实现 `AshareProviderSet`：`list()` 加 `watch()`，如按配置接的行情源）：

- `id`（路由里存的就是它，同一个服务里不重复）、`name`、`provides`（声明的能力编号，没声明的选不上）；可选 `intervals`（日K、分钟K 能给哪些周期，不写就是那一类的全部）。
- `unavailable?(capability)`：这项能力现在能不能用，`null` 是能；否则给 `{ code, text }` 原因（文件夹不存在、本机桥连不上、缺 token……）。每次问都会调，要快（自己缓存检测结果）；就绪状态变了用 `watch?(listener)` 通知。
- `open(clock)` 回 `AshareProviderSource`：`directory`、`feed`（`getBars` / `subscribeBars`，五档的 `subscribeDepth`）、`subscribeQuotes`、`factors(symbol, signal)`，只写声明了的那几项；
  形状同 `ServedSource`。**价格一律不复权**，量是股，日线时间是交易日 UTC 0 点（同 `periods.ts` 的约定），ref 是 A 股数据源的写法「代码.场所」（`600519.XSHG`，决策记录 0047）；缺的字段给空、不猜；
  取不到抛带原因的 `WireError`，组合层原样传出去。同一个（provider，时钟）组合层只调一次 `open`。
- 可选 `sample`、`limits`、`probes`：「重新检测」（下一节）拿哪只品种试取（不写是 `600519.XSHG`）、每项能力的请求口限频与一次最多几只（`{ rpm, batch }`，不知道的不写）、能力之外还要检测的数据集（内置的龙虎榜）。
- 开发 / 测试入口里的模拟行情就是这样接进来的（`dev/sim-source.ts` 的 `simAshareProvider`）；正式构建里没有。

**重新检测（#2784，`ashare/probe.ts`）**：对能力路由里的一个源，声明了的能力加它自带的检测逐个**真取一次**（串行，同一个源的请求口本来就排队），每项记结果（成功 / 失败）、开始时刻、耗时、取到了什么、错误原文（不翻）与建议；
没声明的不取，行上写原因；声明了没就绪的照样记一次失败，原文就是没就绪的原因。实时行情与五档在 A 股非交易时段只验连通（取到一次快照就算通，结果带 `connectivityOnly`）。每项最多等 30 秒（品种目录 100 秒，见 `PROBE_TIMEOUT_MS` 的推导）。
结果按源记：每行最近一次、上次成功的时刻，加最近 200 条检测日志（新的在前）；有数据目录就存在 `ashare/probe.json`，没有只在内存里。
接口同在 `ashareRouting` 口子上（`ashare/probe-admin.ts`，只给 ui 角色）：`GET /ashare/probe` 列能检测的源，`GET /ashare/probe/<源编号>` 读检测表，`POST /ashare/probe/<源编号>` 检测一次、跑完回检测表（同一个源正在检测时等那一次）。
界面在「连接 › A 股数据源」的「检测」里（`src/shell/connections/SourceProbePane.tsx`）。

## 本地通达信目录（#1616）

读通达信 vipdoc 里的行情文件（`exchanges/tdx-local/`），品种 id 同 `ashare`（「代码.场所」，`600519.XSHG`）。只读、离线、不复权，没有实时行情；用户界面见[用户文档](../user/tdx-local.md)。
它是 A 股能力路由（上「能力路由」）里的一个 `AshareProvider`（id `tdx-local`），**不是单独的数据源**：对外仍只有一个 `ashare`，沪深京的品种不会在目录里出现两份；用户在「连接 › A 股数据源」里把品种目录、日K、分钟K 指过来就一直用它；没指时日K、分钟K 可被自动选用当备用（见上「自动换源」），品种目录不自动换到它。实时行情、复权因子、五档它没有，选不上。
文件格式与出处、没验证的几处（成交量单位、分钟线时间的含义、北交所）写在 `format.ts` 的文件头，登记在 `THIRD_PARTY_NOTICES.md`。

| 能力 | 怎么给 |
| --- | --- |
| `directory` | 列 `sh|sz|bj/lday/*.day` 的文件名，按 `ashare/symbols.ts` 的 `kindOf` 分股票、ETF、指数；没有名称。24 小时行情是日线最后两根算的（最后一个交易日的收盘）。每次问都列文件夹、按文件的修改时间与大小比，没变的沿用行情，变了才重读那一份；同一时刻的几次问合成一次（`DIRECTORY_TTL_MS`） |
| `bars.daily` | 原生 `D`（`.day`）；`W`、`MN` 由 `D` 合（`withResample`）。文件是定长记录、按时间升序，用二分找 `[start, end]`，只读最近的 `limit` 根；`subscribeBars` 每 5 秒看一次文件的修改时间与大小，变了才读最后两根 |
| `bars.minute` | 原生 `M1`（`.lc1`）、`M5`（`.lc5`）；`M15`、`M30` 由 `M5` 合；60 分钟（`H1`）不提供（A 股的 60 分钟柱不按整点切），provider 的 `intervals` 里没有它，路由报「没有这个周期」 |

- **能力声明随路径变**：没填路径时 `unavailable` 回 `not_configured`、路径不存在 / 没权限 / 不像 vipdoc 回 `error` 带原因：下拉里置灰写原因，已经选了它的能力取数时报它；取目录、取 K 线这时抛带原因的错，不回空表、不回空 K 线。读失败以后重新检查一次，路由订阅 `watch` 时也检查一次。
- **自动识别**（`detect.ts`，#2499）：没填路径时在后台看固定盘（问系统 `DriveInfo`，网络盘、移动盘不看）的根目录与 `Program Files` 下一层名字带 `tdx` 或 `zd_` 开头的文件夹，指数与大票最后一根日线落后不超过 5 个交易日才算，取最新的；盘一个接一个扫，一个盘 5 秒没回应就跳过，本次服务期间不再扫。找到以后只复查那一个（偶尔一次没回应照用，连着 3 次才算没了），没找到时每 10 分钟重找；不写 `tdx-local.json`，自动找到的路径不进报错。`GET /tdx-local` 在能用时带 `origin`（`user` / `auto`）与 `through`，自动找到的路径放 `detected`、`path` 是 null。环境变量 `KATANA_TDX_ROOTS`（路径分隔符隔开）换掉要看的盘，空串是不找，测试都设空。
- **路径与接口**：存在数据目录的 `tdx-local.json`（没有数据目录只在内存里），经 HTTP 的 `GET / PUT / DELETE /tdx-local`（`admin.ts`，只给 `ui` 角色，不在线上帧里，与 `/ashare/routing` 合在服务的 `ashareRouting` 口子上，`credential-admin.ts` 的 `firstAdmin`）填、改、删；`PUT` 先校验（存在、能读、有 `sh|sz|bj/lday`，填安装目录就往里走一层 `vipdoc`），不过回 422 `{error, message}`，什么也不存。路径只是只读文件夹的位置：文件名由 6 位数字代码拼出来，用户填的字符串不进文件名。
- **「连接 › 添加」里的本地通达信**：一行连接，没有环境、没有连接 / 断开与自动连接（路径存着就是连着），行情灯看服务里这个路径现在能不能用（`GET /tdx-local`，前端每 15 秒重问）；它不进开着的数据源（`openSourceIds` 跳过），所以平时图表不会因为有这一行就改用它（公开数据全断时的备用除外），要常用得在「A 股数据源」里指过来。
- **开发 / 测试**：测试用 `tdx-local/test-support.ts` 按 32 字节记录手写样本文件，不提交任何真实行情文件；开发入口在 A 股装配了（`KATANA_ASHARE` 不是 `off`）时装配，不碰外网，路径经 `/tdx-local` 填或自动识别。

## 经济日历（#634）

`exchanges/nasdaq/`，数据源 id `nasdaq`，`venues: ['macro']`，只有 `query` 能力，提供数据集 `macro.calendar`（标准定义在市场包 `wire/macro.ts`）。免 Key，上游是纳斯达克公开的经济日历网页接口 `api.nasdaq.com/api/calendar/economicevents?date=`，一天一个请求。解析照 OpenBB（Apache-2.0）`openbb_platform/providers/nasdaq` 的 economic_calendar 移植，出处与许可证写在 `calendar.ts` 开头，许可证原文在同目录 `LICENSE-openbb.txt`，登记在 `THIRD_PARTY_NOTICES.md`。

- **参数**：`back`（往前几天，0–14）、`days`（往后共几天，1–14）、`country`（ISO-2，可空）、`importance`（`low` 全部、`medium`、`high` 只要不低于这一档的）。
- **时间**：存 UTC。纳斯达克的 `gmt` 列实际是 UTC−4 全年不变（用 2026-10 与 2026-01、03 的周四首申失业金 08:30 / 09:30 对过，2026-11-03 的 ISM 11:00 也对得上）；OpenBB 把它当 GMT，这里不照搬。`24H`、`All Day`、`Tentative` 这类没有钟点的行跳过。界面按显示时区格式化（#193）。
- **`availableAt`**：每行取「事件时刻」与「我们取到的时刻」中较晚的，不早于发布时刻；表的 `asOf` 是各天取到时刻的最早者。
- **重要度**：上游不给，用 `importance.ts` 的关键词清单分高 / 中 / 低，清单是自拟的启发式，不是上游口径。
- **值**：前值 / 预测 / 实际按上游文本解析（`%`、`K`、`M`、`B`、`T` 后缀），单位与数不符的记空，不猜。
- **限频与缓存**：串行请求，间隔 500 毫秒加 0–200 毫秒抖动，退避走 `limiter.ts`、`backoff.ts`；按天缓存，今天与未来 60 秒、过去的日子 10 分钟。上游失败回 `source_error` 带原因，不回空表。
- **开发 / 测试**：`dev/fake-nasdaq.ts` 是本机假上游（确定性，不是真日历）；开发入口 `KATANA_MACRO`：不设 = 连真上游，`off` = 不装配，JSON `{url}` = 指向假上游。测试用的夹具是 2026-10-26 从真上游录的几天（`exchanges/nasdaq/fixtures/`）。
- **待核对**：沙箱环境里纳斯达克把 2026 年的日期回成了 2025 年的内容，真实环境里是否一致没有验证。

## 按配置接的数据源（#450）

`exchanges/custom/`：一份 YAML 描述一个连接，把上游的 HTTP 接口映射到标准数据集（市场包 `wire/cn/datasets.ts` 的 `CN_DATASETS`）。参照本项目当前的自定义数据源说明（[`docs/user/custom-data-sources.md`](../user/custom-data-sources.md)；上游 TSP 参考及其许可证见该文的来源说明）：键名沿用 `response_path`、`field_map`（上游字段 → 标准字段）、`rpm`、`timeout`。配置格式、校验、映射和取一次在 `config.ts`、`mapping.ts`、`query.ts`；进 hub 在 `sources.ts`。管理接口在 `admin.ts`。界面在「连接 › 行情数据源」下面的「按配置接的数据源」（`src/shell/CustomSourcesPane.tsx`、`CustomSourceEditor.tsx`，HTTP 调用在 `src/connections/sources/custom-sources.ts`）。同一个数据集有几个来源时，按偏好 `datasetSources`（数据集 id → 数据源 id）选，选定的取不到就是没有、不换来源（`src/connections/sources/sources.ts` 的 `datasetProvider`，界面 `src/shell/connections/DatasetSourcesPane.tsx`）。用户文档见 [按配置接的数据源](../user/custom-data-sources.md)。

```yaml
id: my-quotes            # 小写字母开头，字母、数字、短横线
name: My quotes
auth: { type: bearer }   # none | bearer | header（header: X-Token）| query（param: token）；token 存保险箱，不写在这里
datasets:
  cn.limitUpReasons:
    url: https://api.example.com/limit-up
    method: GET          # GET 参数放查询串，POST 放 JSON 正文
    params:
      date: { name: trade_date, format: compact_date }   # 标准参数 → 上游参数名；date 可写成 YYYYMMDD，symbol 可选代码写法
    query: { market: a } # 每次都带的固定参数
    response_path: data.list
    field_map: { ts_code: symbol, pct: changePercent, first_time: firstSealedAt, quote.close: price }
    formats: { symbol: suffix, changePercent: fraction, firstSealedAt: beijing_datetime, price: CNY }
    rpm: 30
    timeout: 10
```

- **写法必须声明，不猜**：代码（`ref`、`code`、`suffix` 600519.SH、`prefix` sh600519）、时间（`epoch_ms`、`epoch_s`、`iso` 要带时区、`beijing_datetime`、`date`、`compact_date`）、百分比（`percent` 3.66 或 `fraction` 0.0366）、金额（`CNY`、`10kCNY`、`100mCNY`）、量（`shares`、`lots`）。
- **校验**（问题清单带路径和代码，界面按代码翻文字）：标准定义里 `key`、`time` 角色的字段必须映射；带单位的字段必须写写法；两个上游字段不能对同一个标准字段；没有的数据集、字段、参数都拒；YAML 的重复键在解析时就报。
- **进 hub**：每份配置一个只有 `query` 能力的数据源（供沪、深、北），整组是会变的适配器集合（`sources.ts` 的 `AdapterSet`），加了、换了、删了一个连接，`sources.watch` 推新清单。配置存在数据目录的 `data-sources/{id}.yaml`（用户写的原文，留着注释），启动时读进来；读不了、校验不过、文件名和 id 对不上的跳过并记日志。id 不能和内置的 `okx`、`binance`、`ashare` 重；同一个 id 再存是换掉。每个连接的每个数据集一个请求口。
- **管理接口**（HTTP，只给 ui 角色，过的关同交易所密钥）：`GET /data-sources` 列全部连接（原文、数据集、要不要 token、存没存 token）；`POST /data-sources` 新加（`{text}`，id 取配置里的，已有回 409）；`PUT /data-sources/<id>` 改（路径的 id 要和配置一样）；校验不过 422 带问题清单；`DELETE /data-sources/<id>` 删连接，连同 token；`POST /data-sources/preview` 试取一次（`{text, dataset, params?, token?}`，没存的配置也行，没给 token 用已存的）。
- **token**：走 `/credentials/<id>`（同交易所密钥那一族，要 token 的连接才有），存进保险箱，名字 `source-<id>`；回答与列表里只说存没存。线上帧里没有 token，也没有配置的增删。
- **映射**：空值（null、空串、`-`）是 null，没映射的列是 null；认不出的值整张报 `format_changed`，不丢行、不填 0。通用上游说不清数据描述的是哪一刻，`asOf`、`availableAt` 都记成取到的时刻。缺 token 回 `not_configured`、不发请求。

## 备份里的密钥（#2925）

`backup/`：「设置 › 导入与备份」的密钥一类。别的类别由页面经各自已有的接口读写（`src/workspace/backup/`），只有密钥的值不能出服务，所以单开一组 HTTP `/backup/secrets/*`（`route.ts`，只给 `ui` 角色、只有主范围有）：
`export {passphrase}` 读保险箱里全部名字（`backup-` 开头的除外），整份 `{entries}` 用口令封成信封回给页面；`inspect {file, passphrase?}` 没口令回 `{locked}`，有口令解开后只回名字与 `new / same / changed`；
`apply {file, passphrase, names}` 只写选中的、内容不同的，写之前把这些名字原来的值（没有是 `null`）存进保险箱 `backup-undo-<批次>`，回 `{batch, written, failed}`；`undo {batch}` 放回并删掉那一条。
口令错与信封被改过在 GCM 校验上分不开，一律回 `bad_passphrase`；格式、版本不对或 scrypt 参数超出上限（N ≤ 2^20、r ≤ 16、p ≤ 4）回 `invalid`。口令至少 8 个字符（NIST SP 800-63B 5.1.1.1、Raycast 的导出口令），请求体上限 1 MiB（待定）。

信封（`envelope.ts`）：`{format: "katana-secrets", version: 1, kdf: {name: "scrypt", salt, N, r, p}, cipher: "aes-256-gcm", iv, tag, data}`，base64；派生用 OWASP 给 scrypt 的最低参数 N=2^17、r=8、p=1，附加认证数据是 `katana-secrets:v1`。
备份包本身（ZIP 与 `manifest.json`）在页面里拼和拆，格式见 `src/workspace/backup/backup-format.ts` 与[用户文档](../user/backup-import.md)。

## 自带助手的会话历史（#3022，TSP H06）

自带助手的会话由本机服务的对话引擎（`packages/service/src/chat/engine.ts`）管，接口写在 `chat/route.ts` 的文件头（只给 `ui` 角色）。会话清单以服务为准，页面不另存一份：
`GET /chat/sessions[?q=]` 列出（最后更新的在前；`q` 搜标题与人和 Agent 说的话，内容命中带 `match` 片段），`POST /chat/sessions/<id>/title` 改名（空白改回第一句话），`DELETE /chat/sessions/<id>` 删（正在写先停下，订着 `events` 的流随之断开）。
改名用 POST 子路径不用 PATCH：服务的 CORS 只放 GET / POST / PUT / DELETE。`GET /chat/sessions/<id>` 没带 `revision` 一定回快照。

**落盘**：给了 `KATANA_DATA_DIR` 就一会话一文件存在 `<数据目录>/chat/sessions/<id>.json`（`chat/session-store.ts`，原子替换），只在落点写：人发出一句话、一轮写完或停下、交回工具结果、改名；流式的每一小段不写。
服务重启后读回，落盘时还在写的那一轮接一条 `interrupted` 提示（页面翻成「本机服务在写这一轮时停了」），接着聊时按建会话时选的凭据重新取模型，取不到就停在 `failed` 写明原因。坏文件、文件名与 id 对不上的不认。
会话数上限 200（`MAX_SESSIONS`，起步值，待定），丢最后更新最早的、不丢正在写的。

**接回**：`events` 每帧是整份快照（带 `revision`，不是增量），刷新或在另一处打开正在写的会话，第一帧就是写到哪的全貌，之后接着收。
页面一侧（`src/connections/agent/builtin-chat.ts`）流断了（服务重启、连不上）下一次读不信缓存、重新取；重启后读回的会话 `revision` 从 0 数、比面板收过的小时抛 `ChatGone`，面板重开再收。
OpenAlice 的 Web 对话接口没有列会话的，`ChatBackend.directory` 是可选的，没有它面板写「不提供会话列表」。

**工具调用先认领再执行**（#3023 评审）：两台设备开着同一个会话时，快照里的 `pendingTools` 两边都收得到。页面执行前先 `POST /chat/sessions/<id>/claim {callId, owner}`（`owner` 是页面自己生成的随机标识），服务先到先得：认领到的执行并带同一个 `owner` 交回结果，别的页面拿到 409，不执行，面板写「有 N 个工具调用正在另一个浏览器或设备上执行」；快照里 `claimed` 标出已被认领的。`owner` 对不上的交回结果回 409。认领的页面执行到一半关了，这个调用会一直等着（跟以前没开页面时一样），没有超时收回。

## 本机服务的 MCP（#451，决策记录 [0060](adr/0060-mcp-endpoint-relays-to-the-page.md)）

Claude Code、Codex 等命令行 Agent 经 `http://127.0.0.1:<端口>/mcp` 用 KATANA 的工具和收取问题。端点优先 MCP 2026-07-28：请求带协议元数据，无传输会话；`subscriptions/listen` 在 POST 的 SSE 响应里收通知。同一地址继续服务旧版 2025-11-25 客户端的 `initialize`、`Mcp-Session-Id`、GET 通知流、DELETE 和 `resources/subscribe`。代码在 `packages/service/src/mcp/`。

**平台工具只由页面执行、判权限。** `tools/call` 的平台调用放进**页面待执行队列**（`page-calls/queue.ts`，无人值守任务共用；无人值守运行里四个只读数据集工具不进队列、由服务直接执行，按页面经 `PUT /tasks/dataset-sources` 同步的来源选择取数，见[决策记录 0064](adr/0064-service-runs-readonly-dataset-tools-headless.md)，MCP 不变）：开着的页面每秒（`HOST_POLL_MS`）`GET /page-calls` 取走，用调用带的身份（MCP 来的是 `cli:<令牌名>`，不是无人值守）经 0018 的 guard 执行，执行前先 `POST /page-calls/<callId>/begin`（调用还在且没开始回 200，已超时、已取消、已开始回 404，页面跳过不执行），再 `POST /page-calls/<callId>/result` 交回，服务原样回给 Agent。三个接口只给 ui 角色；每个调用只交给取走它的那一个窗口。超时只对没 begin 的调用生效，begin 之后等页面交回或调用方断开（response close 时取消）。
页面最近一次来过（取、begin、交回都算）在 3 秒（`WINDOW_MS`，三次轮询）之内，或有一个调用在 50 秒之内开始执行还没交回，才算窗口开着：没开就立刻回 isError「KATANA has no open window…」，不排队；开着但 50 秒（`REPLY_MS`，SDK 客户端默认 60 秒减 10 秒余量）没开始执行，回 isError「KATANA's window did not answer within 50 seconds」。

**工具表**由平台工具与服务端的 `chat_reply` 组成。平台工具与自带助手共用（`src/agent/builtin-tools.ts`，名字是路径用下划线连，参数是 `{ args: [...] }`），读写全列、不按权限过滤。页面连上服务后用 `PUT /mcp/tools` 把平台工具交过来（只给 ui 角色），服务存进数据目录的 `mcp-tools.json`，下次启动页面没开也回得出 `tools/list`；页面从没交过工具表时只列 `chat_reply`。

**工具契约**（#3049，对齐 TSP O05）：[`mcp-tools.contract.json`](mcp-tools.contract.json) 是 `tools/list` 那张表的机器可读快照：每个工具的名字、说明、参数 JSON Schema，MCP 规范的工具注解 `readOnlyHint`（读为 true、写为 false），以及 `katana` 一栏（平台函数路径、`read` / `write`、0018 的哪项资源）。
它从平台函数表 `src/agent/ops.ts` 和信箱的 `packages/market/src/wire/mcp-chat.ts` 生成，不从服务存下的 `mcp-tools.json` 读。`chat_reply` 的资源是 `mailbox`，服务按令牌核对话归属。
快照测试守着它：加删、改名、改参数或说明、读写换了而没重新生成就红，失败信息写怎么办；重新生成用 `pnpm contract:mcp`（`scripts/mcp-contract.mjs`，跑那条测试带 `-u`）。
不用 OpenAPI：所有工具都是 JSON-RPC 体里的 `tools/call`，客户端通过 `tools/list` 直接取参数说明。`/mcp/tokens`、`/mcp/tools`、`/mcp/chat` 只给界面用，不是对外的工具。

**令牌**（`mcp/tokens.ts`）：界面按名字发（`POST /mcp/tokens {name}` → `{name, token, url}`，明文只在这一次回答里；`GET /mcp/tokens` 列名字、发放时间、最近使用、每分钟上限、被限次数与最近被限时刻；`DELETE /mcp/tokens/<名字>` 作废；都只给 ui 角色，走原有三关）。名字 1 到 64 个字符、只许小写字母、数字、`-`；同名再发即换新；最多 32 个。32 字节随机数（base64url），只存 sha256 摘要到数据目录的 `mcp-tokens.json`（没有数据目录只在内存），比较是摘要的常量时间比较。令牌记着是哪个范围（`Principal`）发的，工具调用就放进那个范围的队列，所以测试车道里发的令牌只碰到那条车道的页面。第一次调用照 0018 自动登记 `cli:<名字>`，默认只有读界面状态；作废令牌不删授权，作废后的调用回 401。

**限流**（#3049，`mcp/rate-limit.ts` 是纯函数令牌桶，不带 Node 与 DOM）：`/mcp` 过了三关、读完请求体之后，按令牌过令牌桶，一次 HTTP 请求算一次（`initialize`、`tools/list`、`tools/call` 都算）。
默认每分钟 120 次（取 TSP 的默认值，tick-stock-panel e86be45 `api_gateway.py`），每个令牌可在界面里改（`PUT /mcp/tokens/<名字>/limit {perMinute}`，0 到 10000 的整数，**0 = 不限**），存在令牌记录里，改了立即生效：已用掉的次数照旧，调高马上多出额度，调低马上收紧。
桶的容量就是每分钟上限（允许一次用完），每 60000 / 上限 毫秒回一次；内部按整数单位记账；时钟往回拨不回填。桶的状态只在内存里，服务重启回满。
超限回 **429**：`Retry-After`（整秒，向上取整）、`RateLimit-Policy: "mcp";q=<上限>;w=60` 与 `RateLimit: "mcp";a=<剩余>;w=<回满秒数>`（IETF 草案 draft-ietf-httpapi-ratelimit-headers-12 的写法），以及旧草案（-06 及以前）的 `RateLimit-Limit`、`RateLimit-Remaining`、`RateLimit-Reset`（很多客户端只认这三个）；放行的响应也带这些头（不带 `Retry-After`）。上限 0 的令牌一个限流头都不带。
体是 JSON-RPC 错误：`{jsonrpc: "2.0", id: <请求的 id 或 null>, error: {code: -32000, message: "KATANA rate limit for agent …: Try again in N seconds; the full quota is back at <时刻>.", data: {reason: "rate_limited", limitPerMinute, retryAfterSeconds, fullAt}}}`。
每次被限记一次：令牌记录里的 `limitedCount`、`lastLimitedAt`（落盘最多每分钟一次，同「最近使用」），`GET /mcp/tokens` 带出来给界面看。令牌存档 `mcp-tokens.json` 因此升到 version 2，旧的 version 1 不迁移，令牌要重发。
同时等着的调用上限 `MAX_WAITING_CALLS` 照旧，与限流各管各的：限流管「多快」，它管「同时多少」。

**`/mcp` 的三关与别的接口相反**（`server.ts` 在原有三关之前单独处理它）：

| 关 | 要求 | 不过 |
|---|---|---|
| Host | `127.0.0.1:<实际端口>` | 403，不带 CORS 头 |
| Origin | **必须没有**：命令行 Agent 不带 Origin，浏览器里的网页发 POST 一定带 | 403，不带 CORS 头（连预检也是） |
| 令牌 | `Authorization: Bearer <MCP 令牌>`；运行 token、测试车道 token 都不认 | 401 |

地址：网页版端口固定 7731，登记一次一直能用；桌面版的端口每次启动随机，登记的地址下次启动就失效（固定地址与一键登记归 #797）。界面在「连接 → Agent」的「MCP 令牌」（`src/shell/settings/McpTokens.tsx`，调用在 `src/connections/service/mcp-tokens.ts`）：发完只显示一次明文令牌、地址和可复制的 `claude mcp add --transport http --scope user katana <地址> --header "Authorization: Bearer <令牌>"`。

### MCP 对话信箱

对话按令牌名和发放时间存进本机服务的 `mcp-chat.sqlite`（明文，测试车道只在内存里）。客户端重连后能接着读；换发令牌后，新令牌看不到旧对话。

用户点「发送」，页面把问题交给 `/mcp/chat`。服务把[指向这一条消息的地址](../user/agent-interface.md#mcp-信箱)（对话 ID 加消息 ID）写进这个令牌的每条订阅流，有一条写成功就保存问题；投递还没结果时来读这个地址，服务等结果出来再回，没保存的那条读回空。没人订阅、全部断流或全部写入失败，服务回 503，页面把问题退回输入框，不自动重发。新版订阅确认只列本令牌的信箱，不表示消息已送达或已读。

`resources/read` 和 `chat_reply` 直接读写这份对话。只要本机服务还在，关了窗口也能回信。

## 监管

主进程（`packages/desktop/src/service-supervisor.ts`，不碰 Electron，注入 fork，单测用假子进程）：

- **没就绪就报错**：15 秒内没收到 `ready`、或启动中就退出、或发来认不得的消息，杀掉子进程、等它走了，弹「没能启动」并退出。
- **意外退出**：就绪之后自己退出了（不是我们请的），界面的状态灯会变红（「本机服务已断开」），外壳弹「重启本机服务 / 退出」；重启后端口与 token 都是新的，
  主进程通知窗口重新找，界面不用刷新就重新连上。重启失败了再问，直到起来或者用户选退出。
- **退出**：先发 `shutdown`，5 秒没走就强杀，等 `exit` 事件；外壳被强杀时，服务进程也不留下（Electron 的 utilityProcess 随主进程消失，冒烟验证过）。
- **单实例**：再开一个实例会退出，原来的窗口前置。

## 前端怎么连

`src/connections/service/local-service.ts`（不碰 React 与 DOM）：找服务（外壳的桥 `window.katanaDesktop.service()`，或开发时的 `/__katana/service`）、
每 3 秒做一次健康检查、把状态报给界面。状态四种：

| 状态 | 灯 | 文字 | 什么时候 |
|---|---|---|---|
| connected | 绿 | 已连接本机服务 | 健康检查通过 |
| checking | 蓝 | 正在连接本机服务 | 刚开始找 |
| absent | 灰 | 未连接本机服务 | 没有办法找到服务（浏览器里没起服务）：空态，不是错误 |
| disconnected | 红（连上过）/ 琥珀（从没连上过） | 本机服务已断开 / 连不上本机服务 | 找到过地址但连不上，原因在提示里 |

断开后每一轮都重新找地址，服务重启（端口与 token 都变）自动连上；没人看（没有组件订阅）就不检查。界面：右上角的状态灯加一句话，点开是一个小弹出层（`LocalServiceStatus`，#380）：状态、版本、行情通道；出问题时灯变色（本机服务或行情通道里更糟的那个）、写处理办法、有「重新检查」（`monitor.refresh()`）。
文案都在 `connections/connection-view.ts` 的 `describeServiceStatus`，纯函数、有单测。连接窗里不再放本机服务（以前是窗里的一节表格，「行情通道」被挤成竖排，已有回归测试）。
**没有找到服务怎么办（开发者）**：浏览器里开发时 `pnpm dev:all`，或另开终端 `pnpm dev:service`（`KATANA_SERVICE_ORIGINS` 要含界面的来源，换了界面端口时必设）；界面上只写「请用桌面版打开 KATANA」，不放开发命令。
状态变化记进日志面板（来源「本机服务」），不记 token。

## 前端的行情链路

前端怎么经服务收行情（#324；PR5 起这是前端**唯一**的行情来源，前端没有内置的数据源，服务没连上时面板是「未连接」空态）。不碰 React 与 DOM，主线程和两个 Worker 里都能跑。

**每个线程一条链路**（`service-link.ts`）：主线程、画图 Worker、订单流 Worker 各自换票据、各自建 WebSocket、各自重连（图表包决策记录 0006 的「各订各的」，Worker 的行情不绕主线程，主线程卡顿时照常出帧）。
token 只在这个线程的内存里：换票据时放 `Authorization` 头，不进 URL、WebSocket、日志。链路的状态：

| 状态 | 什么时候 | 请求怎么办 |
|---|---|---|
| idle | 没有服务的地址（浏览器里没起服务） | 立刻以 `disconnected` 结束，原因「未连接本机服务」 |
| waiting | 有地址，但这条链路是惰性的（Worker）还没人要用 | 第一个请求把它唤醒 |
| connecting | 换票据、握手中 | **排队**，连上（收到 `hello`）后按先后开出去 |
| up | 连上 | 直接开 |
| retrying | 断了或没连上，等退避 | 立刻以 `disconnected` 结束，原因写在里面 |
| incompatible | `hello` 里的协议版本和界面不一样 | 同上；**不重试** |
| rejected | 换票据回 401（服务重启过）或 403（来源、地址不对） | 同上；不重试，等主线程给新地址 |

退避：500ms 起、每次翻倍、最长 10 秒，连上归零；换了地址马上重来。心跳：连上后每 10 秒发一个 `ping`，25 秒没收到任何帧（`pong` 也算）就当连接死了、断开重连（服务那头 30 秒没帧会按 4408 关，这里先走一步）；
`hello` 5 秒内不来也断开重连。断线重连后订阅由市场包的 `createRemoteSource` 按 `since` 续上（柱用最后一根的开盘时间，逐笔用最后一笔的位置），链路对象在重连、换地址之间是同一个，订阅者不用重接。

**协议版本不符怎么办**（PR3 定，待用户确认）：不重试（重试结果一样）、不接任何通道，状态是 incompatible；顶栏的灯变红，写「行情通道版本不符」，弹出层的处理办法写明
「本机服务和界面的版本对不上（服务 N，界面 M）：请把两边更新到同一个版本」（给用户看的字里不说「协议」「token」）。面板里这时是「本机服务已断开」类的空态（订阅都以 `disconnected` 结束，带同一句原因），不显示任何数。
健康检查（`GET /health`）本来就比协议版本，所以正常情况下版本不符在健康检查那一步就是「连不上本机服务」；这条是 `hello` 这一关的兜底（健康检查之后服务被换成别的版本）。

**数据源**（`service-sources.ts`）：主线程链路一连上就开 `sources.watch`，服务报的清单（能力声明）变了就跟着变；断了留着上次的清单。据清单造数据源：id 是 `service:<服务里的 id>`，名字后面加「（本机服务）」，
`Datafeed` 上只放能力 `ok` 的方法（`createRemoteSource`），缺的能力记在 `missing` 里，面板的「不支持」空态把原因接在后面（「服务说：……」）；没有品种目录的写原因后拒绝。
存下来的连接里有 `service:xxx` 而服务还没连上时，面板是「未连接」空态，清单到了自己接上（连接偏好的校验认 `service:` 开头）。
`sources.ts` 只剩服务的数据源清单、已连接的筛选和回放数据源的选择，没有进程内的数据源，也就没有「两份行情混在一起」的问题。

**Worker 怎么拿到服务**（`service-feeds.ts`）：主线程跟着找服务的监视器走，把「地址加数据源清单」用 `{ type: 'service', endpoint, sources }` 发给两个 Worker（跟 `{ type: 'replay' }` 同一个机制，新建的 Worker 马上收到现在的）；
Worker 先放清单（`sourceById` 马上认得）再换地址，自己换票据、建连接，用到才连。服务暂时连不上时地址留着，链路自己按退避重连；服务重启（端口与 token 都变）监视器重新找到，再发一遍，Worker 的链路重建。
不让主线程换票交给 Worker：那样 Worker 的重连要等主线程，主线程一卡就回来了，违背「Worker 里收行情」的初衷。

**回放**：服务不持有回放的状态。回放开着、回放的交易所（模拟市场）有经服务的、带回放能力的已连接数据源时，回放数据源换成经服务的那份（id `replay-<编号>@service:sim`）：
每个线程把时钟参数（`Replay` 的子集，`rev` 在每次改动时加一）用 `replay.set` 同步给服务，排在这个线程后面所有请求的前面（同一条连接先进先出），所以带 `replay` 的请求到服务时那一段回放一定登记过了；
退出回放发 `replay.end`；链路每次连上重新同步一遍（服务重启后它那头是空的）。几个线程各发各的同一组参数，服务只收更大的 `rev`，重发无害。

**时钟的假设**：经服务的数据源，面板里「现在」（今天从几点起、最近 24 小时）用本机系统时钟 `Date.now()`，服务的墙钟也是本机的，同一台机器上两边一致。服务不在本机时（以后若支持）要换成服务报的时间，现在没有这个口。

**桌面主进程不带 `ws`**：服务包多了两个只含 `access`、`protocol` 的子出口（`@katanaview/service/access`、`@katanaview/service/protocol`），主进程只从这两处取 `generateToken` 和服务消息的类型，
打进 `main.cjs` 的就不再有 `ws`；`pnpm desktop:build` 的检查（`check-service-bundle.mjs`）不带参数时也扫 `main.cjs`。

## 分层

```
前端：src → @katanaview/market → @katanaview/chart        （不引入 service、desktop）
本机服务：packages/service                                  （只经出口用 market；线上约定走 @katanaview/market/wire；
                                                              trading/ops.ts 是唯一引入 execution 的文件，trading/store.ts 是唯一引入 node:sqlite 的文件）
纯核心：@katanaview/execution → @katanaview/ledger           （不带 Node 与 DOM；现在前端在浏览器里用，决策记录 0029 的后续步骤搬进服务）
桌面外壳：packages/desktop → packages/service 的出口         （只用消息约定）
```

规则写成了 `.dependency-cruiser.cjs` 的 `frontend-not-service`、`service-standalone`、`desktop-standalone`，见[边界与不变量](boundaries.md)。
前端与外壳之间的桥（`window.katanaDesktop`）形状在两边各写一份（`src/connections/service/local-service.ts` 的 `DesktopBridge`、`packages/desktop/src/preload.ts`）：前端不进外壳的依赖图，外壳也不进前端的。

## A 股异动事件源与规则（#2236、#3038）

`packages/service/src/watch/cn-watch.ts`：每 30 秒（车道上是每拨一次时钟）、只在交易日的盘中（09:15–11:30、13:00–15:00，收盘后多取两个间隔，`inCnWatchHours`）按开着的「A 股异动规则」取数：
有个股规则才取 `cn.changes`（只要 `CN_WATCH_CHANGE_TYPES` 七类），盯「全部板块」的才取 `cn.boards`，选了板块的逐个取 `cn.boardMembers`（并发 4），选了指数的取 `cn.indices`，有封单规则才取 `cn.seals`（`tablesWanted`）。
市场包的 `createCnDetector`（`packages/market/src/cn-watch.ts`）认出新发生的个股异动，`createCnRulesEngine`（`packages/market/src/cn-watch-rules.ts`，纯函数，以后 Rust 化）按规则筛范围、阈值、板块有效性（有效成分 ≥ 5、覆盖 ≥ 80%）、上升沿与冷却（键：规则、对象、事件类型；跨交易日清），回触发的事与每条规则这一轮的结论（`CnRuleCheck`）。
几条规则命中同一件事合成一条收件箱条目（正文写依据与规则名，`facts` 照旧给看板「监控通知」格）；层级是「需要处理」的经监控服务的 `reports.push`（通知路由的点名发送：静默、渠道隔离、重试、投递记录）推到规则选的渠道，不选是所有开着的；另两档照旧当作注意力路由（决策记录 0057）的一条输入，渠道与原因写进「推送」一行。
规则存档 `cn-watch-store.ts`：数据目录的 `cn-watch-rules.json`（没有数据目录只在内存），第一次启动写进原来写死的五条；校验与界面同一份（`parseRuleDraft`）。
接口 `cn-watch-route.ts`：`/watch/cn/rules`（GET 规则与每条规则最近的结论、今日次数、可选渠道；POST 新建；PUT `/<id>` 改；DELETE `/<id>` 删，内置的 409），只给 ui 角色，按主体找各自的一份（`CnWatchHub`：主范围在 `production.ts` 登记，测试车道在 `dev/lanes.ts` 各起一份）。
测试车道另有 `POST /__test/lanes/<lane>/dataset-override`，把模拟数据集按参数换成给定的行（浏览器测试让板块成分、封板盘口随时间变）。
起步数字（规则 50 条、一条规则 500 只、板块 20 个、30 秒间隔、成分并发 4）待定，测量票 #2400、#2240。
状态：路由的服务端接线、活跃度追踪与决策日志在 #2226（未合）；请知悉与记录两档只接了纯核心的打分与打断预算，敞口按无关、活跃度按「看着」占位。

## 这一版没做

- 交易模块（网关、台账、SQLite）在 0029 PR2 进了服务，界面还不调它（PR3），OKX 场所是 #407；币安公开行情（现货 + U 本位永续）在 #325 接上，见上面「交易所连接器」；OKX 公开行情（现货 + 永续）在 #404 接上，见上面「OKX 数据源」；OKX 模拟盘账户（只读）与密钥加密存盘在 #405 接上，见「OKX 模拟盘账户」，实盘账户和账户记录落盘还没有。线上约定（通道、能力声明、续传）在 #324 PR1 定了并在进程内证明，PR2 搭了服务端的 WebSocket，PR3 做了前端的链路和经服务的数据源；PR4 把面板的浏览器测试切到经服务；PR5 删了前端的进程内模拟行情（`VITE_SIM_MARKET` 一并没了），开发与测试只用服务的模拟行情源。
- 代码签名与自动更新（0020「暂不定」）；Windows、macOS 的打包配置写好了，没有在这些平台上验证。
- 窗口的内容安全策略（CSP）：打包版现在没有设，要先量一遍界面用到的来源（Worker、three.js、字体）再收紧。
- 服务的日志落盘与诊断导出。
