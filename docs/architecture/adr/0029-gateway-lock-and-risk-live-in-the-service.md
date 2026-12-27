# 0029 — 执行网关、交易锁、风控和场所都在本机服务里，前端只发下单意图

**状态：** 已采纳 · **来源：** #406（落实 0020 早就定的位置；用户 2026-10-20 在 #403 的决定评论里定了方向，下面「已定」一节逐条列出）。
标「主会话提议」的部分是我们的做法，没有逐条经用户确认，见末尾「需要用户拍板的问题」。PR1、PR2、PR3 已落地（见第 9 节的落地记录）。

## 背景

0006 立了规矩：下单只走唯一的 Execution Gateway 与全局交易锁。0016 把 Gateway 做在前端（`src/execution/`），0021 把风控限额放在它前面，
锁和限额存在浏览器的 `localStorage`（`katana.console.trade-lock`、`katana.console.risk.v1`）。0020 说过 Gateway 与全局交易锁「落在服务里」，
0021 也写了「本机服务接手 Gateway 时一起搬」。现在到了搬的时候，原因是：

- OpenAlice 等 Agent 要经本机服务的 MCP 工具下单（#403 的决定）。浏览器不开的时候，这些单也必须过锁和风控；Gateway 在页面里，这件事做不到。
- 交易所的 Key 只在服务里（0020）。要往 OKX 发单（#407），发单的代码本来就在服务进程里，Gateway 留在页面就得「页面判断、服务发单」，判断能被绕过。
- 风控存在 `localStorage`，清一下浏览器存储限额就没了（0021 自己写了「个人自律工具，不是安全边界」）。
- 项目规矩是不做预期要被替换的权宜方案。#403 的调研评论里「方案 B（网关留前端、模拟盘阶段先用）」自己就写着接实盘前必须改，所以直接走 A。

## 已定（用户 2026-10-20，#403 / #406）

1. 下单网关、全局交易锁、风控限额都放在本机服务里。前端和 Agent（经服务的 MCP 工具）只发「下单意图」。
2. 浏览器不开时，Agent 的单也必须过锁和风控。
3. 回放场所一起搬进服务。
4. 一个账户只归一个网关。
5. 交易锁按风险变化放行：减少敞口的动作，锁着也能做；增加敞口的（开仓、反手、撤止损）锁着就拒。
6. 订单发出后没回报，显示「待核实」，不自动重发。
7. 不保留兼容层，不写迁移。风控存储从 `localStorage` 换成服务里的存储，旧数据直接丢弃（见「废掉什么」）。

## 决定

### 1. 模块划分与依赖方向

服务进程（Node）里放网关，网关的核心逻辑写成不碰 Node 与 DOM 的纯代码，放进新包，这样单测不用起服务，也能用依赖规则保证「前端的依赖图里没有场所」。

| 位置 | 内容 | 谁能引入 |
|---|---|---|
| `packages/ledger`（`@katanaview/ledger`，新） | 台账的纯核心：记录格式、十进制（`num`）、动作校验（`applyLedgerAction`）、派生（持仓、配对、日志统计、`legs`、`journal-clock`）、`portfolio` 的叶行与金额。从 `src/ledger/` 与 `src/portfolio/` 把不碰 DOM、IndexedDB、React 的文件搬过去。`ledger-store.ts` 拆成「无 React 的核心」（进包）和「前端壳」（留在 `src/ledger/`：React store、BroadcastChannel、IndexedDB） | 前端、服务、`execution` 包 |
| `packages/execution`（`@katanaview/execution`，新） | 网关的核心，纯代码：`gateway`（下单、改单、撤单、平仓、全平、保护单、回放账户的开与续）、`classify`（按风险变化给动作分类，新）、`lock`（全局交易锁）、`pending`（待确认队列）、`risk/`（限额模型、使用度、放宽冷却、越限状态机，原 `src/risk/` 的引擎部分）、`venues/replay`（回放场所）、`matching`（回放撮合）、`Venue` 接口。所有外部东西经端口注入：`LedgerWriter`、`StateStore`、`Clock`、`Prices`、`Venue[]` | **只有服务**；前端不引入 |
| `packages/service/src/trading/`（新） | Node 一侧的装配：`store.ts`（SQLite，台账、锁、限额、在途订单、去重表）、`venues.ts`（造场所：回放场所的端口接服务里的回放登记与数据源；以后 OKX 场所也在这里造，#407）、`prices.ts`（给风控和场所的最新价、标记价）、`ops.ts`（线路 op 到网关的映射，角色检查，**服务里下单的唯一入口**）、`index.ts`（按范围建实例） | 服务内部；`ops.ts` 是 `server`/`connection` 的下游 |
| `packages/market/src/wire/trading.ts`（新） | 线路协议里交易这一族 op 与流的 zod schema、角色、结果形状。同 `wire/` 的规矩：不碰 Node 与 DOM | 前端、服务 |
| `src/execution/`（改） | 变成**客户端**：发意图（返回 Promise）、收 `trading.watch` 的状态放进 store、给面板读。没有场所、没有撮合、没有风控引擎 | 同现在的层级 |
| `src/risk/`（改） | 只剩显示用的类型与文案（`LIMIT_INFO`、限额名、动作名）和对话框的表单校验；引擎搬走 | 同现在 |
| `src/ledger/`（改） | 本机账户（手工、导入）的台账运行时不变；多一个只读的**镜像**（见第 2 节） | 同现在 |

依赖方向（箭头是「依赖」）：

```
前端 src/execution(客户端) ─→ @katanaview/market/wire ─→（线上）─→ service/trading/ops ─→ @katanaview/execution ─→ @katanaview/ledger
前端 src/ledger ─────────→ @katanaview/ledger                          service/trading/store ─→ @katanaview/ledger（记录格式）
                                                                       service/trading/venues ─→ execution 的 Venue 接口；回放端口 ← 服务的回放登记
前端 ✗ @katanaview/execution        service ✗ src/*        execution ✗ Node 内置、DOM、service、market
```

网关核心里面的次序（从下到上）：`ledger` 包 → `risk`（用台账与 portfolio 算使用度） → `venues`、`classify` → `gateway`（只有它能引入 `venues`、`risk/guard`）。
网关不知道线路、SQLite、WebSocket，它只认端口；服务的 `ops.ts` 不知道撮合与限额怎么算。

### 2. 台账：谁写、前端怎么读（主会话提议）

**问题：** 台账现在整本在浏览器的 IndexedDB 里（0014，用户 2026-10-11 定「前端自存」）。网关搬进服务以后，回放、模拟、实盘账户的委托与成交由服务写；
浏览器不开时 Agent 的单成交了，记录必须落在服务里，不能等页面。

**做法：按账户来源分归属，服务只独占经网关的账户。**

- **服务拥有：** 来源是 `replay`、`sim`、`live` 的账户，以及它们的品种规格、委托、成交、资金流水（含起始资金）、批次。只有服务里的网关写得了（同 0016 的适配器写入口，现在在服务的台账实例上；每个名字只能占一次）。
  存在服务的 SQLite 里。服务里的台账是**同一套**纯核心（`applyLedgerAction`、派生）加 SQLite 的 `LedgerPort`（`load` / `commit` / `since(rev)` 接口早已有，0014），不是另写一套。
- **前端拥有：** 来源是 `manual`、`import` 的账户，以及剧本、持仓复盘记录（#390）等用户自己敲的记录，仍在 IndexedDB，0014 不变。
- **镜像：** 前端经 `ledger.watch` 流收服务拥有的记录，放进内存里**只读**的镜像（不写 IndexedDB），用服务的 `rev` 续传（断线重连带 `since`，同 0014 多标签页读增量的做法）。
  `ledger.query` 与 `derive()` 对本地记录和镜像一视同仁，所以交易表、日志、仓位簿、复盘不用改读法。前端台账里指向镜像账户的任何写动作一律拒绝（「归服务所有」），镜像的写入口只有镜像客户端一个，占用方式同 `claimAdapter`。
- **用户写在镜像成交上的备注与剧本**（`trade.annotate` 的 `note`、`playbookId`）：这两个字段是用户的，不是网关的。动作经 `ledger.annotate` op 发给服务（只有界面角色能调），服务把它们当不透明字段存在成交上，网关永远不改。
  剧本本身（名称、图标）仍在前端；删剧本时前端对镜像成交逐条发清除。复盘记录按「一笔交易」的 id 指回成交，不是成交上的字段，存在前端不受影响。
- **Agent 的台账补录**（0014 的待确认批次）只对本机账户；对镜像账户一律拒绝，Agent 不补录服务的账户。
- **导出备份：** 前端的整库导出只含本机拥有的记录，导出文件里写明；服务拥有的记录的导出（备份文件、`ledger.export` op）这一票不做，另开票。SQLite 文件的位置写进用户文档。
- **前端 IndexedDB 里已有的回放账户记录**（来源 `replay`）：不迁、不删，变成只读的历史（报告、日志照常能看），不能再继续。理由是「不写迁移」与「删数据只有人能做」两条同时成立；这些回放交易原本也只能在同一场回放里继续。

不选「整本台账搬进服务」的原因：本机账户的 `ledger.action` 现在是同步返回结果的，前端有 99 个文件引用台账；整本搬走要把所有台账读写改成异步，还要推翻 0014 的「前端自存」，
而网关需要的只是它自己账户的记录。如果用户倾向整本搬，镜像这一层变成全量镜像，其余设计不变，见末尾第 1 个问题。

### 3. 线路协议新增的 op

沿用 #324 的形状：一条 WebSocket 上多路通道，`open{id, op, params}`；op 表加一族，schema 在 `wire/trading.ts`，参数严格校验（多一个字段就是 `invalid_request`）。
价格、数量、金额一律是十进制字符串（同 0014），时间是 UTC 毫秒。加 op 与错误码不算协议不兼容，`PROTOCOL_VERSION` 不加（`local-service.md`）。新增一个错误码 `forbidden`（角色不允许调这个 op）。

**角色（谁能调）：** 服务按**凭据**判角色，不看请求里自称的身份。

| 角色 | 凭据 | 能做 |
|---|---|---|
| `ui` | 外壳或开发服务器交给界面的运行 token（0020），即页面和桌面窗口拿到的那一个 | 下面表里标「界面」的全部 |
| `agent` | 服务另发的 Agent 凭据（给 MCP 端点用，**这一票不实现发凭据**，测试车道可以造 `agent` 角色的连接）；永远不是界面的 token | 只有 `pending.submit` 与只读 |

两条硬规则：①一个 op 只有一个角色集合，查表执行，不在处理函数里临场判断；②`agent` 角色没有任何会直接让场所发单的 op。
`window.katana` 的 Agent 在页面里，页面用界面连接替它转发：转发时只调 `pending.submit`（带 Agent 的授权键），所以页面即使说谎，最多做到的也只是「提一张待确认的单」。

**命令（请求型，一个回答 + `done`）。** 被拒是业务结果，作为 `data` 里的 `{ ok: false, code, message }` 返回（`code` 沿用 0016 的 `RejectCode`：`locked`、`actor`、`account`、`venue`、`ended`、`invalid`、`position`、`unknown`、`ledger`、`risk`，不加新码）；
只有协议层的问题（参数不对、没权限）才用 `error` 帧。每个写命令带 `cid`（客户端生成的意图 id，uuid）：服务按 `cid` 去重，重试（断线后重发）得到的是第一次的结果，不会下两张单。

| op | 界面 | agent | 说明 |
|---|:-:|:-:|---|
| `order.check` | ✓ | ✓ | 预检，不写任何东西：校验、锁（按风险变化）、风控；回答会不会被拦及原因（取代前端同步的 `gateway.check`） |
| `order.place` | ✓ | | 下单。参数是 `OrderRequest`（0016），含括号单 |
| `order.amend` / `order.cancel` / `order.cancelAll` | ✓ | | 改单、撤单、撤一个账户（品种）的全部可撤单（`order.cancelAll` 可按方向 `side`、类型 `kind` 只撤一部分，#1732） |
| `position.close` / `position.reverse` / `position.flatten` | ✓ | | 平仓、反手、全平一批（账户，品种） |
| `protection.set` | ✓ | | 持仓上的止盈止损（0016 的保护单） |
| `account.replay.open` / `.resume` / `.finish` / `.delete` | ✓ | | 回放账户的开、续、结束、删记录（0017） |
| `pending.submit` | ✓（转发） | ✓ | 提一张待确认订单（带 `note`、Agent 授权键）。只入队，不碰场所；入队前先做 `order.check` 同样的检查 |
| `pending.accept` / `pending.reject` | ✓ | | 接受时锁、账户、场所、风控全部重新过一遍 |
| `lock.set` | ✓ | | 开关全局交易锁 |
| `risk.action` / `risk.reset` | ✓ | | 设、改、放宽、确认、删限额（0021 的 `RiskAction`，含 `confirmed`）；重置只在存储读不出来时有意义 |
| `risk.probe` | ✓ | | 「如果设了这条限额，现在的使用度」，给确认对话框提醒用，只读 |
| `ledger.annotate` | ✓ | | 给服务拥有的成交写备注与剧本（第 2 节） |

**流（订阅型，先推一次现状再推变化；断线重订带 `since`）。** 都是只读，界面可订；`agent` 角色可订的范围等 MCP 的 ADR 配合 Agent 授权（`tradeRead`）再定，这一票里 `agent` 角色只放 `order.check` 与 `pending.submit`，流一律不放。

| op | 内容 |
|---|---|
| `ledger.watch {since?}` | 服务拥有的记录（账户、品种规格、委托、成交、资金流水、批次）的变化，带服务的 `rev`；首次先推全量（分块），重连按 `since` 补。**订单与成交的推送就是这里的 `orders`、`trades` 记录** |
| `trading.watch` | 网关状态：`locked`（含谁、什么时候锁的）、待确认队列、刚结束的回放、各账户的「待核实」订单、场所连接状态、存储状态（`ok` / `unreadable`）；加一路**事件**：`fill`、`reject`、`risk.locked`、`replay.ended`、`pending.added`（给提示音、气泡通知用，带递增 `seq`，不放进状态里重复读） |
| `risk.watch` | 各账户的限额、当前值与使用度、越限锁、待生效的放宽、触发历史（原 `gateway.risk.view` / `data` 的内容，由服务算好推来；价格来源在服务里，回放账户用回放场所的价） |
| `account.quote.watch {account, instruments}` | 账户自己的行情（回放账户只给回放到的最新价，不是实时价，0016 / #336）。取代前端同步的 `ownQuote` / `quote` |

块大小、背压、限流沿用 `local-service.md`：这些流是小帧，不会触发合并；`ledger.watch` 的全量首推按 `CHUNK_BYTES` 分块。

### 4. 交易锁按风险变化放行（用户定方向，分类细则主会话提议）

全局交易锁（顶栏开关，`lock.set`）的语义从 0016 的「拦下一切用户发起的交易操作」改成「**只许减仓**」：按每个动作对敞口的影响放行或拒绝。
分类是一个纯函数 `classify`（在 `execution` 包），全局锁、越限锁的「只许减仓」档（0021）、待确认订单的入队检查共用它，不再各写一份（原来的 `increasesPosition` 并进来）。

| 动作 | 分类 | 锁着时 |
|---|---|---|
| 开仓、加仓、反手（成交后绝对持仓变大或换边） | 增加 | 拒 |
| 平仓、全平、减仓单（方向与持仓相反，且数量不超过「持仓 − 已挂的同向减仓单」） | 减少 | 放行 |
| 既减又反向的单（比持仓还多） | 增加（整张） | 拒，同 0021 |
| 撤入场单、撤止盈单、撤其他未成交的挂单 | 不增加 | 放行 |
| **撤止损**（保护单或出场腿里的 `stop`、`stop_limit`） | 增加（把保护拿掉） | 拒 |
| 撤止盈，但它和一张还挂着的止损在交易所是同一项（OKX 随单挂的那一对，撤一张就是撤整项） | 增加（会把止损一起撤掉） | 拒 |
| 改单 | 按改后的单重新分类，**改动让敞口变大才拒**：加量的入场单、把止损挪远；缩量、把止损挪近放行 | 视分类 |
| 设保护单 | 新设或收紧：减少；移除或放松：增加 | 视分类 |
| 提高杠杆、改保证金模式（0026，#387） | 增加 | 拒；降低杠杆放行 |
| 接受待确认订单 | 按订单本身分类 | 视分类 |
| 开关锁、改限额 | 不是交易动作，不受锁约束（锁不拦自己的开关；限额的放宽冷却照 0021） | 放行 |

- 分类拿不准、算不出（没有持仓数据、存储读不出来）一律按「增加」处理，也就是锁着时拒，不静默放行。
- 已经挂在场所里的委托不动（继续成交，同 0016）；锁不替用户撤单。
- **0021 的「与全局交易锁的区别」那一节被取代。** 原来两种锁的差别是「全局锁连平仓、撤单都拦」，现在两种锁都放行减仓；剩下的差别只有范围（全局 / 按账户）和解除方式（人开关 / 到日界线自动）。越限锁的三档动作（仅通知、只许减仓、锁定）不变。
- 默认不锁，Agent 不能开关锁（`lock.set` 只有界面角色）。锁的状态存服务，所有窗口、所有连接共用一份（0028 的多窗口不再靠 `storage` 事件同步锁）。

### 5. 前端还剩什么，依赖规则怎么改

**前端只剩两件事：显示，和发意图。**

- `controller.execution` 保持现在的入口名（`place`、`amend`、`cancel`、`close`、`reverse`、`flatten`、`acceptPending` ……），但返回 `Promise<GatewayResult>`；面板里依赖同步结果的调用点（图上交易、持仓平仓、回放交易、待确认队列）改成等结果、等待期间按钮置灰。
- 面板读到的持仓、委托、成交来自台账镜像（本机与镜像一起），锁、待确认、风控、账户行情来自 `trading.watch` / `risk.watch` / `account.quote.watch` 填的 store。同一个 store 版本号订阅机制，面板的读法不变。
- 服务没连上时，下单入口显示「未连接本机服务」空态（0005），**没有任何前端内的兜底网关**。
- **前端拿不到任何场所对象：** 场所、撮合、风控引擎、`StateStore` 都在 `@katanaview/execution` 与服务里，前端的依赖图里没有这个包；线路上只有数据（意图、记录、状态），没有可调用的对象。

**依赖规则怎么改（`.dependency-cruiser.cjs`）：**

| 规则 | 处理 |
|---|---|
| `app-execution-below-analysis`、`app-risk-below-execution` | 改写：`src/execution/` 只依赖 `ledger/`、`connections/`、`logging/`、市场包的 wire 出口与 `@katanaview/ledger`；`src/risk/` 只剩类型与文案，只依赖 `@katanaview/ledger` |
| `risk-store-only-via-gateway`、`risk-guard-only-via-gateway`、`execution-venues-only-via-gateway` | 从 `src/` 删掉，在 `packages/execution` 里重写同样的约束：`venues/`、`risk/guard` 只有 `gateway.ts` 引入；风控存储只经 `StateStore` 端口进 `risk/guard` |
| `frontend-not-execution`（新） | 前端（`src`、图表包、市场包）不引入 `packages/execution`（`frontend-not-service` 已经挡着服务与外壳，这条补上网关的包）。这就是「前端绕不过网关」的机器检查 |
| `execution-pure`（新） | `packages/execution`、`packages/ledger` 不引入 Node 内置模块、`service`、`desktop`、市场包的非 wire 目录；DOM / Node 全局由 `scripts/execution-purity.test.ts` 扫（同 `market-wire-purity`） |
| `service-trading-only-via-ops`（新） | `packages/service` 里只有 `trading/ops.ts` 引入 `@katanaview/execution` 的网关；HTTP 处理、测试车道、开发入口都摸不到它 |
| `service-write-clients-only-via-venues`（预留） | 交易所的写接口客户端（#407 的 OKX REST 下单）只有 `trading/venues.ts` 造出来的场所引入 |
| `app-ledger-below-analysis`、`app-portfolio-above-ledger` | 随纯核心搬走改写；`no-test-data-in-product` 里 `src/execution/test-port.ts` 的条目随测试端口搬走 |
| `package-uses-package-entry` | 加 `packages/execution` 的 `./venues` 子出口（只给服务的装配用）；`@katanaview/ledger` 一个出口 |

`single-entrance.test.ts`（前端那份）重写成服务与包里的结构测试：只有 `trading/ops.ts` 调网关；只有网关调场所的 `submit` / `amend` / `cancel`；风控存储只经 `risk/guard`；台账的适配器写入口在服务里只被网关占。

### 6. 待确认队列与 Agent 提交怎么接进来

- **队列在服务里。** `pending.submit` 入队（上限 50，沿用 0016），持久化（第 7 节），所以浏览器不开时 Agent 提的单也在，页面打开后顶栏的「待确认 N」（0018）就有。接受、拒绝只有界面角色能调；浏览器不开就没人接受，单不会成交。
- **入队前先过检查。** `pending.submit` 做的检查与 `order.check` 一样（账户、场所、校验、锁按风险变化、风控）：锁着时增加敞口的单直接拒绝入队，越限的单直接拒绝入队，Agent 当场拿到原因。减仓单锁着也能入队。接受时全部重来一遍，因为这期间锁和限额可能变了。
- **过期（主会话提议）：** 入队后 1 小时没人处理标 `expired`，不能再接受。持久化以后队列可能隔夜还在，价格早就变了。时长是起步值，见末尾问题。
- **`window.katana`（页面里的 Agent）：** 0018 的 `guard` 仍是页面这一侧的唯一关口，权限判定、范围、日志都不变。`execution.submit` 的 `run` 改成经界面连接调 `pending.submit`，`execution.status` / `orders` / `positions` / `pending` 读镜像与 store。
  Agent 一侧仍拿不到 `controller`，也没有 `pending.accept` 的入口。
- **将来的 MCP：** 服务开一个独立的 MCP 端点，用 `agent` 角色的凭据（不是界面的 token）。工具名和参数尽量对齐 okx/agent-trade-kit 的交易工具（#403 补充评论第 3 点），但交易类工具只映射到 `pending.submit`（进待确认），不映射到 `order.place`；行情研究用的只读工具（`market`、`indicator` 模块）不经网关。
  **MCP 上线前要补的：** Agent 的授权（0018 的 `orders`、`tradeRead` 两项）目前存在页面的个人偏好里，浏览器不开时服务没法判定，所以这两项的授权要移到服务里存、由服务判定，页面的设置页改成读写服务。这是 MCP 那张票的前置，另开 ADR，不在 #406 里做。
  在那之前，`agent` 角色在本票里只存在于测试（测试车道造出的 `agent` 连接），没有对外发凭据的入口。
- **一个账户只归一个网关：** 服务的数据目录里放一个独占的锁文件，同一份数据只允许一个服务进程启用交易模块；第二个服务进程（例如开发时多开）启动时交易模块不启用并在状态里写原因（`trading.watch` 的存储状态），不抢写。
  账户的 `external` 记着它绑哪个提供方与引用（0016），场所与账户来源对不上就拒。外部下单（别的程序用同一个 Key）的检测归 #407。

### 7. 存储与崩溃恢复

**存储用 SQLite，进服务的数据目录，用 Node 内置的 `node:sqlite`（主会话提议）。** 要存的东西有关系（委托指着成交、批次指着记录）、要事务（一次下单要写台账记录、在途标记和风控状态，要么全有要么全无）、
要增量读（`rev`），自己写追加日志加快照要再造这些，没必要。候选：

| 候选 | 评价 |
|---|---|
| `node:sqlite`（内置） | 无原生依赖，不用为 Electron 重编。本机实测 Node 22.22.0 里能载入（`DatabaseSync`），打印「实验性」警告；**Electron 44.5.1 内置的 Node 版本里有没有、是否稳定：待核对**，PR2 开头先在桌面外壳里冒烟 |
| `better-sqlite3` | 成熟，同步 API；是原生模块，要按 Electron 的 ABI 编译、打包时处理二进制（本仓库未验证）。`node:sqlite` 在 Electron 里不可用时退到它 |
| 自写 JSONL 日志 + 快照 | 无依赖，但事务、索引、崩溃一致性要自己做，不选 |

表（名字是起步值，PR2 定稿）：`ledger_*`（七类记录，带 `rev` 与墓碑，同 0014 的形状）、`kv`（全局交易锁、风控存储格式版本）、`risk_*`（限额、待生效的放宽、各账户的越限锁、触发历史）、
`pending`（待确认订单）、`inflight`（在途订单）、`intents`（`cid` 去重表，留 24 小时）。WAL 模式，写事务用 `BEGIN IMMEDIATE`，提交前同步落盘。

**先落盘，再发出。** 一个写命令的处理次序固定：
1. 查 `cid` 去重；校验；按风险变化查锁；风控检查（都读已落盘的状态）。
2. 一个事务里写：台账记录（委托）、`inflight` 一行（发出前状态）、必要的风控状态。提交。
3. 调场所的 `submit`。回放场所是进程内同步的，当场得到成交；外部场所（OKX）是网络请求。
4. 场所的结果再用一个事务写回（成交、委托状态、删除 `inflight`）。

**重启以后各项的状态：**

| 项 | 重启后 |
|---|---|
| 全局交易锁 | 原样（存在 `kv`）。新装默认不锁。 |
| 限额、待生效的放宽、越限锁、触发历史 | 原样。放宽的冷却按系统时钟走，服务关着的时间也算；越限锁到日界线自动解除，启动时先按日界线清一遍再评估 |
| 在途订单：事务 2 已提交，但没有收到场所的确认（崩溃、断线、超时） | 标 `unverified`（界面显示「待核实」），**不自动重发**。回放场所是同步的，没有这一态；外部场所由它按 `clientOrderId` 查询对账（#407），核实结果由人看过再处理，对账确认的状态才改回真实状态 |
| 回放场所里的挂单 | 场所的内存没了，但委托记录还在台账里。启动时不改它们的状态；回放账户落成「暂停、可继续」，用户续上时 `account.replay.resume` 把挂单接回场所（0017 / 0016 现成的 `restore`）。回放的时钟仍在前端，界面重连后用 `replay.set` 同步 |
| 待确认队列 | 保留；过期的标 `expired` |
| `cid` 去重表 | 保留 24 小时 |
| 存储读不出来、格式对不上 | **不当作「没有限额」放行。** 交易模块进入 `unreadable`：锁视为锁上，增加敞口的拒，减仓放行，写限额被拒，`trading.watch` 里写明；要由人明确重置（同 0021 的 `unreadable` 规矩，现在在服务里） |
| 另一个服务进程占着数据目录 | 交易模块不启用，不写 |
| 浏览器存储被清 | 锁、限额、服务拥有的台账都还在；本机账户（手工、导入）的台账受 0014 的浏览器清除风险，与本条无关 |

**时钟：** 越限评估（原来 Gateway 里每秒一次）、放宽冷却、待确认过期、日界线都用服务的 `ServiceClock`（`packages/market/src/wire/` 已有），测试里注入手动时钟。

**测试车道：** 开发 / 测试入口里每条车道一个交易模块实例，库是内存库（`:memory:`），用例互不影响；正式入口只有 `main` 一个范围，库是文件。

**不是安全边界，但比以前强：** 同一系统用户下能读写数据目录的程序仍能改库、改系统时钟。强了的是：清浏览器存储、页面里的脚本、另一个标签页、Agent 都绕不过去。

### 8. 废掉什么

**文件（PR3 删除或重写）：**

| 文件 | 处理 |
|---|---|
| `src/execution/gateway.ts`、`matching.ts`、`replay-venue.ts`、`risk-guard.ts`、`replay-port.ts`、`types.ts` 里的场所类型 | 搬进 `packages/execution`（纯搬家，PR1）；前端那份在 PR3 删除 |
| `src/execution/test-port.ts`、`risk-gateway.test.ts`、`gateway.test.ts`、`matching.test.ts`、`replay-port.test.ts` | 随被测的代码搬走；`test-port.ts` 在新位置仍只给测试用 |
| `src/execution/single-entrance.test.ts` | 重写成服务与包里的结构测试（第 5 节） |
| `src/risk/evaluate.ts`、`metrics.ts`、`actions.ts`、`relax.ts`、`store.ts` | 搬进 `packages/execution/risk/`；`src/risk/` 只留类型与文案 |
| 前端对 `TRADE_LOCK_KEY` 和 `RISK_KEY` 的读写、`main.tsx` 里的 `storage` 事件监听 | 删除 |
| `.dependency-cruiser.cjs` 里三条 `src/` 的守卫（`risk-store-only-via-gateway`、`risk-guard-only-via-gateway`、`execution-venues-only-via-gateway`） | 删除，在包里重写（第 5 节） |
| 台账的 `claimAdapter('replay')` 在前端 | 前端不再有网关，也就没有这个占用；前端台账只有镜像客户端占适配器写入口 |

**旧数据直接丢弃，不写迁移：**
- `localStorage` 里的 `katana.console.risk.v1`（限额、待生效的放宽、越限状态、触发历史）和 `katana.console.trade-lock`：新版不读，也不写清理代码，留着无害。**升级后所有限额都是空的**，界面如实显示「没有限额」；CHANGELOG 用 **Breaking** 标出，并写怎么重设。
- 前端 IndexedDB 里已有的回放账户记录：保留为只读历史（第 2 节）。

**取代旧决策记录的哪些条目**（实现合并时，在这些记录的开头各加一行「第 X 节被 0029 取代」；整条仍然有效的不改状态）：

| 记录 | 被取代的条目 | 仍然有效的 |
|---|---|---|
| 0006 | 无（原则不变：唯一的 Gateway 与全局交易锁，现在落在服务里） | 全部 |
| 0014 | 「模拟、回放、实盘的账户只由适配器写」改成「由服务里的网关写，前端只读镜像」；「台账放在 IndexedDB」只对本机账户 | 本机账户的存储、格式版本、导出、配对、剧本 |
| 0016 | 「分层」一节（Gateway 在前端的 `src/execution/`）；「全局交易锁」一节（存 `localStorage`、拦下一切操作）；「场所只有 Gateway 能引入」的规则位置；「Agent 只能提交待确认」的实现路径 | 台账手工录入与导入不算下单；账户绑场所；回放撮合第一版的全部规则；全平的语义 |
| 0017 | 回放账户的开、续、结束走服务；账户元数据（`ReplayMeta`）由服务写 | 回放交易的账户模型、报告、统计 |
| 0018 | `execution.submit` 的执行路径；`orders`、`tradeRead` 的授权存放位置（MCP 上线前移到服务，另开 ADR） | 六项资源 × 档位、`guard`、范围、身份、设置界面 |
| 0020 | 「暂不定」里「下单的接口」；「本机服务管四件事」的第 4 条由此落实 | 其余 |
| 0021 | 「分层」里 `risk` 在 `src/`；「存哪」（`localStorage`，「本机服务接手时一起搬」落实）；「与全局交易锁的区别」；「后果与取舍」里「清存储能绕过」 | 限额种类、口径、动作表、放宽冷却的规则与 24 小时 / 7 天 |
| 0026（#387，审核中） | 网关的位置；锁着时设杠杆与保证金模式的归类（按第 4 节：提高杠杆拒，降低放行） | 保证金与强平价的计算、账户上的 `margin` 字段 |
| 0028 | 交易锁跨窗口同步靠 `storage` 事件这一点 | 其余 |

### 9. 分几个 PR 落地

每个 PR 先开 issue、写 `Refs #406`（只有最后一个写 `Closes #406`），CI 全绿才合，用 squash。各 PR 同一次改动里同步文档（`local-service.md`、`boundaries.md`、`overview.md`、用户文档、CHANGELOG），不留到最后。

**前置：** #389（0026，永续保证金与杠杆在网关里）和 #390（台账格式升到 3）正在审，都改网关与台账。PR1 在它们合入之后开始，或者先在它们的分支上 rebase；不在 PR1 里同时搬家与合并别人的改动。

**PR1 · 抽包（纯搬家，不改行为）。** 建 `@katanaview/ledger`、`@katanaview/execution`，按第 1 节把纯代码搬过去，改 import（机械活），前端暂时仍然在浏览器里运行网关（只是代码住在包里）。这是能单独过门禁、单独评审的重构步骤，不是权宜：终态里这些代码就在这两个包里。
- 验收：`pnpm test`、`pnpm typecheck`、`pnpm build` 全过；`pnpm test:e2e` 的截图基线一张不变；`execution-purity` 测试存在，并在包里临时加一行 `import 'node:fs'` 会失败；搬走的单测一个不少地在新位置跑。
- 做完的判据：`git mv` 为主，除了 import 路径与 `ledger-store` 的拆分，diff 里没有逻辑改动。
- **落地记录（#416）：** 与上面的写法有四处不同，都是按现有代码定的。①`ledger-store.ts` 本身已经不碰 React、DOM、IndexedDB（存储与多标签页通知早就是 `createLedger` 的注入口），所以整个文件进包，不用拆；浏览器一侧是 `idb-store.ts` 与 `browser.ts`，留在 `src/ledger/`。
  ②台账和网关原来直接引 `logging/log`，包里不能依赖应用，改成 `createLedger` / `createGateway` 的可选参数 `log`（形状 `Logger`，不传不记），前端的接线处传应用的日志。③`@tanstack/react-store` 的 `createStore` 换成 `@tanstack/store`（同版本，已在锁文件里），包里不拉进 React。
  ④`csv.ts`（懒加载 papaparse）和 `replay-port.ts`（接数据源与回放时钟）留在 `src/`：前者只服务本机账户的导入导出，后者依赖 `connections/`，进包就破坏了纯度；`replay-port.ts` 是网关要的 `ReplayPort` 的前端实现，以后服务里有它自己的。

**PR2 · 服务里的交易模块，线路 op 与存储（界面还没用）。** `service/trading/`（SQLite、装配、`ops.ts`）、`wire/trading.ts`、角色（`ui` / `agent`）、`cid` 去重、`ledger.watch` / `trading.watch` / `risk.watch` / `account.quote.watch`、第 4 节的 `classify`、第 7 节的恢复规则；服务的开发 / 测试入口按车道建内存库实例；`service-trading-only-via-ops` 等规则生效。开头先在桌面外壳里冒烟 `node:sqlite`。
- 验收（都是 `packages/service` 里用真 WebSocket 的协议测试，不需要浏览器）：
  - **锁上以后直接往服务发 `order.place` 也被拒：** 界面角色的连接先发 `lock.set {locked: true}`，再发会开仓的 `order.place`，回 `{ ok: false, code: 'locked' }`；台账行数不变，假场所（间谍）收到 0 次 `submit`。去掉锁的检查，这条会失败。
  - 锁着时 `position.close`、减仓的 `order.place`、撤止盈放行；`position.reverse`、撤止损被拒（第 4 节整张表各一行一条断言）。
  - `agent` 角色发 `order.place`、`pending.accept`、`lock.set`、`risk.action` 都回 `forbidden`；发 `pending.submit` 成功，锁着时增加敞口的被拒绝入队。
  - 同一个 `cid` 发两次，只有一张单。
  - **崩溃恢复：** 起服务进程、设锁、设限额、下一张单后强杀；同一个库文件再起一个：锁还在，限额还在，在途订单标 `unverified`，场所间谍收到 0 次重发；放宽的冷却时间没有被重置。
  - 库文件损坏或格式不对：交易模块 `unreadable`，增加敞口的单被拒，减仓放行，没有静默放行。
  - 第二个进程占同一个数据目录：交易模块不启用。
- 做完后，产品里界面还没人调这些 op，网关只在测试里跑；前端的网关此时仍是实际在用的那个。
- **落地记录（#419）：** 与上面的写法有几处不同，都是按现有代码和不变量定的。①同一数据目录只许一个进程，用 SQLite 的独占锁（`locking_mode=EXCLUSIVE` + WAL）而不是锁文件：进程被强杀系统自己放锁，没有陈旧锁文件要清；第二个进程开库回 `database is locked`，状态 `disabled`。②「库文件损坏：减仓放行」只在库能开、但锁或风控的内容是乱的时成立（网关 fail-closed，增加敞口的拒、减仓放行）；整个库打不开、不是数据库、schema 或台账格式对不上、被别的进程占着时，所有写命令（包括减仓）回 `ledger`——持仓读不出来，没法判断一个单是不是减仓，不静默放行。③`unverified` 放在 `inflight` 表和 `trading.watch` 的状态里，不是台账订单的一个状态（台账格式不动）；续上回放时网关不把它们接回场所。④风控状态存成 `kv` 里的一个 JSON 块，不拆 `risk_*` 表（格式版本在块里）；没有单独的 `prices.ts`，价格总线在 `venues.ts` 里。⑤`classify` 复用风控的 `increasesPosition`，不再写一份；多了 `margin.set` 一个 op 和它的 `RiskResult`；`pending.accept` 先把待确认标 accepted 再下单。⑥网关的 `lockMode` 默认 `all`（前端的网关行为不变），服务装 `reduce-only`；这个过渡开关已在 PR3 删掉（网关只有只许减仓一种锁）。⑦正式入口没给 `dataDir` 就没有交易模块，且在 #407 之前不允许任何回放场所；开发入口只有设了 `KATANA_DATA_DIR` 才有交易模块。⑧场所间谍和 `restore` 的记录让「待核实的单不被接回场所」可测：网关续上回放时的 `restore` 改为经装饰后的场所。

**PR3 · 前端切到服务（切换，同一个 PR 里删前端网关）。** 第 2、5、6 节：前端客户端、台账镜像、`controller.execution` 改异步、顶栏的锁和待确认队列、风险看板与亏损限额面板读 `risk.watch`、回放交易的开续结束、`window.katana.execution` 的转发；删第 8 节列的文件与守卫；`frontend-not-execution` 生效；文档与 CHANGELOG（**Breaking**：旧限额不保留）。
- 验收：
  - 现有的 e2e 全过：`execution`、`replay-trading`、`position-close`、`chart-trading`、`loss-limits`、`risk-board`、`pending-queue`，以及交易表、日志相关用例；回放下单、交易锁、风控越限、待确认接受与拒绝的行为不变，截图基线不变。
  - **清存储后限额还在：** 新 e2e：界面设一条限额并锁上交易锁；`localStorage.clear()` 加删 IndexedDB 后刷新，风险看板里限额还在，顶栏仍显示已锁定。
  - **前端绕不过去：** 新 e2e：锁上后，页面里用发现到的地址和 token 自己开一条 WebSocket，直接发 `order.place`，回 `locked`，委托表不多一行，回放里没有成交。
  - **浏览器不开：** 新 e2e（或服务侧加页面侧的组合测试）：页面关掉，测试里用 `agent` 角色的连接 `pending.submit` 一张减仓单成功、一张开仓单在锁着时被拒；重新打开页面，「待确认 1」在；接受以后成交出现在回放账户里。
  - 结构检查：`pnpm lint:structure` 里 `frontend-not-execution` 生效；在 `src/` 里临时加一行 `import '@katanaview/execution'` 会红。
  - 以上每条新测试都临时把对应功能关掉确认会失败（AGENTS.md 的正面证明）。

- **落地记录（PR3，#1126）：** 前端切到服务，前端网关与相关守卫已删，`frontend-not-execution` 为 error，过渡的 `lockMode` 已删。与上面的写法不同、或上面没写到的地方：
  ①多了几个线路 op 与字段：风控读数 `RiskView.evaluation.today`（前端不再自己算当天口径）、`pending.reject` 带原因、读保证金的 op；`positions` 不再带保证金，前端另读。
  ②风控「当天」的日界线是服务所在机器的本地时区（原来是浏览器的）。
  ③手工、导入账户没有限额：限额只在服务里、服务只拥有经网关的账户，所以这两类账户的限额界面显示说明，不再能设。
  ④界面不再自己判断锁：锁着时的拦截完全由服务回 `locked`（原话「交易已锁定，只许减仓：这个动作会增加敞口」），减仓类动作在界面上不置灰。
  ⑤限额的名字与校验话在 `src/execution/risk.ts`，和执行包里的那份有 `scripts/risk-copy-parity.test.ts` 守着一致，因为前端不能引执行包。
  ⑥回放：页面每次回放都把时钟同步给服务（`replay.set` / `replay.end`，与下单走同一条先进先出的线），不再只在有数据源背书时同步；回放的第 N 场编号用 `Date.now()` 做种子。回放账户的保真度提示由前端的 `replayFidelity` 给。
  ⑦台账镜像在服务换了一代（epoch）时整体重置再续传。
  ⑧测试的做法：单测用 `@katanaview/execution/testing` 的内存交易主机（`test-host.ts`）加 `src/execution/test-env.ts`；浏览器测试经真服务的测试车道（每条一个 `:memory:` 的 SQLite），车道多一个 `risk-storage` 测试接口用来弄乱风控存储。
  ⑨这些文件有 CJK 字面量的整文件豁免（`katana-i18n/no-cjk-literal`），原因写在文件头。
  ⑩正式入口没有 `dataDir` 时没有交易模块、在 #407 之前也没有回放场所，所以打包出来的产品暂时没有回放交易；开发入口要设 `KATANA_DATA_DIR`。
  ⑪Windows、macOS 上 SQLite 独占锁的行为**未验证**，需要在用户的机器上跑 `trading-storage.test.ts`。

**之后（不在 #406 的关闭条件里，各开票）：** ①#407 的 OKX 场所接进 `trading/venues.ts`（依赖 PR2 的「先落盘再发出」与 `unverified`）；②`ledger.export` / 服务数据的备份；③MCP 端点与 Agent 凭据，以及 `orders`、`tradeRead` 授权移到服务（另开 ADR）。

## 后果与取舍

- **下单要经过一次线路。** 本机回环，延迟是个位数毫秒，比页面里的撮合慢，但图上交易的点击到成交本来就有渲染一帧的量级；拿到的是锁、限额、Agent 的单都在同一道门。
- **`controller.execution` 变异步**，是破坏性改动（不留兼容层）：e2e、单测、文档里的调用点全部改。面板的等待态要做（按钮置灰、不能重复点），`cid` 保证重试不重复下单。
- **服务没起来就不能下单。** 这是对的：不画假数据（0005），也不在页面里留一个会和服务分叉的网关。
- **多了两个包和一份 SQLite。** 换来的是：前端依赖图里物理上没有场所，网关核心能不起服务单测，崩溃恢复有事务可依。
- **台账从一本变成两本加一面镜像**（本机拥有的 + 服务拥有的，前端合起来读）。代价是备注与剧本要经服务、备份要分两处；好处是改动面小，本机账户的同步 API 一个都不动。
- **旧限额丢弃**，用户升级后要重设；回放里旧的暂停会话不能再继续。两处都是「不写迁移」的直接后果，CHANGELOG 要写明。
- **这仍然不是对抗本机恶意程序的安全边界**（它能读数据目录与 token）；防的是前端的错、绕过、清存储、另一个标签页和 Agent。

## 需要用户拍板的问题

用户 2026-10-20 三条都照提议定了，见 [decisions.md](../../decisions.md#2026-10-20--0029-的三个待定问题406用户确认)。

1. **台账归属。** 我提议：服务只拥有经网关的账户（`replay`、`sim`、`live`）的记录，本机账户（手工、导入）、剧本、复盘仍在前端 IndexedDB，前端经只读镜像合起来读（第 2 节）。
   另一条路是整本台账搬进服务，更一致、备份只有一处，但要推翻 0014「前端自存」，并把引用台账的 99 个前端文件里的读写改成异步。你要哪一个？
2. **待确认订单过期时间。** 队列现在持久化、浏览器关着也在，我定了 1 小时没处理就作废（Agent 的单价格会变）。要不要改成别的时长，或者不过期、只在接受时提示「提交于 N 小时前」？
3. **旧回放账户。** 浏览器里已经有的回放账户记录我提议保留为只读历史、不迁进服务（所以那些暂停中的回放不能再继续）。可以吗，还是你希望这批记录也迁进服务？

## 不变量

**下单、改单、撤单只有服务里的 Execution Gateway 做；全局交易锁、风控限额、场所、服务拥有账户的台账写入都在服务里，前端的依赖图里没有它们。
锁着时增加敞口的动作被拒，减少敞口的放行，不管请求来自界面、页面里的 Agent 还是 MCP；`agent` 角色没有任何直接让场所发单的 op。
订单先落盘再发出；发出后没有回报的标「待核实」，不自动重发；存储读不出来不静默放行；清浏览器存储不影响锁和限额。**
