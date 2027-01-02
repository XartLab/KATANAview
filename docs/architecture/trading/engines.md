# 外部引擎

「外部引擎」指不是 KATANA 自己的网关、但能跑策略和下单的东西。现在只有一个明确的：**NautilusTrader**（下称 Nautilus）。

## 结论（用户 2026-10-20，#411）

> **2026-10-30 修订（[ADR 0042](../adr/0042-bot-instances-budgets-and-control-ops.md)，用户定）：** 第 2 条「专用账户、自己当网关」改为 Nautilus 经 KATANA 执行网关下单（k-atana 写把网关当场所的 ExecutionClient），额度与交易锁在下单前拦；下面描述的专用账户与「只读 + 停止」是过渡期的现状。桥的写 op 扩成暂停、只停开仓、恢复、改参数、改额度，见 0042。

不把 Nautilus 当交易核心（用户：「Nautilus bug 也很多，很多东西用我们自己的也可以，支持 Nautilus 就行」）。

- 执行网关、交易锁、风控照原计划自己做（0020 不改），#406 / #407 恢复。
- Nautilus 是**可选接入的引擎**：
  1. 它的回测报告（成交 / 持仓 / 账户三张表）导进运行中心（#409）；
  2. 它跑实盘时**用专用账户、自己当那个账户的网关**（一个账户一个网关）；
  3. KATANA **经桥只读**它的订单、成交、持仓与运行状态，并能**发停止**。
- 状态：桥 v1 已做（2026-10-22，#409），v2 加实例与实例指令（2026-10-31，#1475）：k-atana 的引擎节点开桥，本机服务去连，运行中心显示、能停；见下面「桥 v1」「桥 v2」。

背景（#411 技术验证评论，读取日期 2026-10-20）：Nautilus 许可证 LGPL-3.0（PyPI 元数据）；Rust 内核加 Python；17 个官方适配器，其中有 OKX，**没有 A 股、QMT、通达信**。
那次验证没有交易所密钥，没有对 OKX 发过任何请求，实盘行为都是读源码与文档得出的。

## 专用账户

- Nautilus 跑实盘用的交易所账户，**不同时交给 KATANA 的 Gateway**，否则就是两个下单入口。KATANA 里它是一个只读的账户视图。
- 台账里它用什么来源值：待定（现在 `AccountSource` 没有「引擎」，见[账户模型](accounts.md)，待定清单 2）。
- KATANA 对它：**能读，能停，不能下单、不能改单、不能撤单**。
- 手工在 OKX 网页端下的单，Nautilus 会把它们当「外部订单」对账进来（#411 第 2 条，读自 Nautilus 的对账文档）；这是 Nautilus 一侧的行为，与 KATANA 的「外部下单」检测（#407）无关。

## 桥：只读 + 停止

| | 内容 | 状态 |
|---|---|---|
| 读 | 订单、成交、持仓、账户余额、运行状态 | v1 已做 |
| 停止 | 发给 Nautilus 节点的停止指令 | v1 已做 |
| 实例指令 | 暂停、只停开仓、恢复、停止、改参数（ADR 0042，推翻原「没有」；v2，#1475）；面板仍不替策略下单 | 线协议、服务转发、假引擎已做；运行中心的实例列表、控制与参数表单已做（#1478）；额度见下 |

#411 评论里读到的、对设计桥有用的事实（来源是官方文档与 develop 源码，未实测；读取日期 2026-10-20）：

- 一个进程只能跑一个 `LiveNode`（文档警告）；所以「Python 子进程 = 一个 LiveNode + 一个本地 WebSocket / 管道服务」，由 0020 的服务拉起并监管。
- 状态外推有三条路：Python Actor / Strategy 订阅事件自己推；`MessageBus` 外发到 Redis stream；把 `LiveNode.run_async()` 放进自己的 asyncio 应用。外发队列满了就丢、不反压交易循环，
  所以 Redis 外发只适合观察，可靠性要靠「重连后向节点要快照 + 增量」，与 0020 已定的 `since` 续传同构。
- 停节点：`LiveNodeHandle.stop()` 线程安全、优雅关停；关停时有「提交恢复」边界，未确认的提交会让关停返回错误并列出订单 ID。
- 延迟没测，官方没给数字：待核对。

### 桥 v1（2026-10-22，#409；协议版本已被 v2 取代，下面按当时的样子留着）

引擎一侧是 k-atana 的 `backend/app/execution/engine_node/`（它那边的 ADR：`docs/adr/2026-10-22-engine-node-and-bridge.md`），跑一个 Nautilus V2 节点，策略照开盘计划下单，止损挂在场所上、只往有利方向挪。

- **谁开桥：** 引擎进程自己开本机 WebSocket（只绑 `127.0.0.1`，默认 `ws://127.0.0.1:47710`）。本机服务**去连**，不拉起、不监管引擎：闭源引擎和开源面板不依赖对方的代码，引擎换机器跑也不用改服务。
  上面「由 0020 的服务拉起并监管」的设想没采用。
- **线协议：** 引擎每 0.5 秒推一帧完整快照（兼作心跳；状态小，不做增量），字段名照 Nautilus 执行回报；唯一能发的指令是停止 `{"type":"stop","reason":"核对持仓"}`，回执写明成没成。`reason` 是人填的停止原因（#708，可不填）：服务去掉首尾空白后才带，空的不带这个键，引擎（k-atana #220）记进它的干预日志，没带的记「panel stop (未填)」。形状与校验在 `packages/market/src/wire/engine.ts`。
- **服务：** `packages/service/src/engines/nautilus-bridge.ts` 连桥，对界面开 `engine.watch`（推现状）与 `engine.stop`（参数 `{reason?}`，转发停止、5 秒等回执），只给 ui 角色。地址由环境变量 `KATANA_ENGINE_URL` 给（`off` 关掉），只认本机地址。
  测试里不连真引擎：没给地址而环境里有 `VITEST`、`TEST_WORKER_INDEX` 或 `NODE_TEST_CONTEXT`（子进程继承）时按关掉处理，服务记一条日志、界面写明变量名；两份 vite 配置与 `playwright.config.ts` 还会盖掉外面继承的 `KATANA_ENGINE_URL`，要连引擎的用例自己给地址（假引擎或空闲端口）。
  断线退避重连期间保留末帧供诊断。握手成功后，即使地址相同，`snapshot` 与 `receivedAt` 也要等新连接的第一帧有效快照才有值（#3162）。帧格式错误时写明原因，保留本次连接的上一帧。
- **界面：** 运行中心面板（目录 › 量化 › 运行中心）显示引擎状态、执行端（回放 / 模拟撮合 / OKX 模拟盘，标清楚不混）、每个计划的入场与当前止损、持仓、挂单、成交、余额，能停；3 秒没收到帧标「没有回音」，下面是最后一帧。
- **策略库（2026-10-22，k-atana #197）：** 引擎每帧多带 `catalog`：策略库里全部策略的编号、名称、版本、状态（研究 / 模拟盘 / 实盘 / 退役）、市场、简介、出处、默认参数和代码目录；运行中的策略带 `catalog_id` / `catalog_version` 指回其中一条。运行中心顶上一张「策略库」表，点开一行看参数和出处；代码在 k-atana 仓库里看，面板不复制。旧引擎不带这两样时照收，表写明「引擎没有发来策略库」。约定见 k-atana `docs/adr/2026-10-22-strategy-library.md`。
- **停止原因与干预记录（2026-10-26，#708）：** 运行中心的停止确认框里可以写原因（不填也能停，停止永远发得出去），原因随停止指令到引擎。
  引擎把停止、解除停止、改配置这些人做的事记在它的干预日志里（k-atana #220，`interventions.jsonl`）；快照带了 `interventions`（每条 `recorded_at`、`action`、`source`、`reason`，时间是 ISO 8601 或 UTC 毫秒）
  运行中心就列成「干预记录」表（时间 / 动作 / 来源 / 原因，最近的在前）。现在的引擎快照里不带这个字段，表写「引擎未提供」；面板不按自己发过的停止在本地造记录，免得跟引擎的日志成了两本账。
- **停了以后：** 引擎只撤没成交的入场单，止损、止盈留在交易所，持仓不平；节点状态变 `stopped`，面板照最后一帧显示。

还没做：图上画止损线、Nautilus 回测报告导入。台账里的引擎账户见下面「桥 v2」的「引擎的成交进台账」。

### 桥 v2（2026-10-31，#1475，ADR 0042 第 2、3 条）

协议版本从 1 升到 2，**不留 v1 的兼容**：帧里 `v` 不是 2 的整帧不收，服务保留上一帧并在消息里写第一条原因。引擎一侧的实现开在 k-atana（另一张票）。v1 的其余部分照旧（引擎开桥、服务去连、每 0.5 秒一帧、整台 `stop` 语义不变）。

- **运行记录：** 桥只有最新一帧，本机服务把引擎连没连着、各实例状态和原因、仓位、决定、报错的变化追加到 `<数据目录>/engine-history/*.jsonl`，每 60 秒另记一次浮盈和引擎给的权益；界面经 `engine.history { from, to }` 取，一次最多 7 天；一页约 0.5 MB，装不下时先给最新的一段并在 `from` 写明从哪一刻起，界面接着问更早的。换了引擎或账户的不接在一起。什么算连着、什么是不知道、保留多久见[运行记录规则](../quant/contract/katana.service.history.vdmsl)；落盘异步做，写失败停 60 秒再试，不影响桥和下单。
- **快照多 `instances`（必带）：** 每个实例 `{ id, catalog_id, catalog_version, account, symbols, params, state }`。
  `state` 是 `running`、`paused`、`entries_stopped`、`risk_paused`、`stopped`、`error` 之一（下划线写法；ADR 里的连字符是文字写法）。额度不在帧里：由服务存、服务校验（第 2 张票）。
- **策略库条目多 `params_schema`（必带）：** JSON Schema 的一个子集，校验函数在 `packages/market/src/wire/engine-params.ts`（界面和服务共用，不加 ajv）。
  顶层必须 `type: object` 且带 `properties`（另可有 `title`、`description`）；每个属性 `type` 取 `number`、`integer`、`string`、`boolean`，可以写 `enum`、`minimum`、`maximum`（只给数）、`default`、`title`、`description`。
  别的写法（`required`、`pattern`、`$ref` ……）整份拒收，错误写明键；条目的 schema 不合，只丢这一条（挂策略的清单里留着它、写明原因、不能启动）。参数校验：不认识的键、错类型、越界、不在 `enum` 里都拒收；没写的键不动。
- **新指令（服务到引擎）：** `{"type":"instance.pause","id":"…","reason":"…"}`，`instance.stop_entries`、`instance.resume`、`instance.stop` 同形（`reason` 可不带，服务去掉首尾空白，空的不带键）；
  `{"type":"instance.set_params","id":"…","params":{…}}`。引擎的回执 `{"v":2,"type":"ack","cmd":"instance.pause","id":"…","ok":true|false,"message":"…"}`：
  `cmd` 是指令的 `type`、`id` 原样带回（服务按两者对回执，等 5 秒；整台 `stop` 的回执没有 `id`），失败写 `message`。
- **平仓并停止（k-atana#4094、#4120）：** `{"type":"instance.close_stop","id","reason"?}`，回执 `{"type":"ack","cmd":"instance.close_stop","id","ok","message"?}`；`ok: true` 只是受理，`ok: false` 时 `message` 是中文原因、什么都没改。op 是 `engine.instance.closeStop`。
  没有专门的状态：平仓中是 `entries_stopped`、`note` 为「正在平仓, 平完并撤掉挂单后停止」，平完 `stopped`；60 秒没平完仍是 `entries_stopped`、`note` 写还剩哪些品种或挂单（不带数量），同一句进这个实例的策略 `errors`，引擎开 warning 级例外单。平仓途中对这个实例的别的指令一律 `ok: false`。节点在途中重启则停在 `entries_stopped`，要再点一次。界面原样显示 `note`，不从文字里推状态。
  实例行的 `own_positions: [{instrument_id, side, quantity}]` 是按下去会平掉的仓（不含手工仓），方向为 `LONG` 或 `SHORT`，界面按合约乘数折算当前数量；不带这个字段（旧引擎）或有一行读不懂，停止框里不给按钮并写明原因。
  `close_unfinished: true` 表示上次没平完，需要手动重试，即使已空仓也能撤余单并停止。平仓过程中标记为 false，恢复或停止后清除。
  `unconfirmed_positions`（同样的行）是有仓但归属没确认、不会自动平的：停止框单独列出、实例行提醒；它或 `unclaimed` 非空时引擎整条拒，界面不给按钮。黄金动量、尾盘扫描等不支持平仓的策略回执 `ok: false`，`message` 原样显示。
- **解锁（k-atana#3831）：** 快照 `engine.locks` 列出眼下的锁（`why`、`effect` 原样显示）。op `engine.lock.release {lock, id, token, reason?}` 发 `lock.release`（`halt`、`daily_loss` 不带 `id`），回执不带 `id`，服务一次只等一条；交易锁锁着时服务拒。不认识的锁照样列出、照样算锁着，缺字段的当成解不了。
- **账户回撤停止单（k-atana#4117）：** 快照 `engine.exceptions` 是挡着开仓的例外单，一张一行。运行中心在「要处理」里画这些行；`kind="account_drawdown_stop"` 的行带 `drawdown_pct`、`stop_pct`、`next_stop_pct`（百分数字符串，读不到是 null）；按钮叫「恢复」，确认框写 `releases`；解锁和恢复两种确认框用同一套判断变没变：号、`token`、能不能解、固定的话逐字相同；带现价数的话（回撤停止单的 `releases`、回撤线锁的 `effect`）去掉数字后相同就算没变，数字跟着最新快照显示；回撤停止单另对 `stop_pct`、`next_stop_pct`；`missing` 非空不给按钮、原样显示。op `engine.exception.resolve {id, token, reason?}` 发 `exception.resolve`，回执不带 `id`，服务一次只等一条，交易锁锁着时服务拒；回执的 `message` 原样显示。旧引擎没有这个字段。
- **要处理里的例外单：** `engine.exceptions` 每一行都列在运行页「要处理」里，不折叠。`action` 为 `confirm`、`venue` 且 `missing` 是 null 才给按钮，`auto`、`none` 只显示；标题写行里的 `strategy_id`、`account`，两个都是 null 才写 `market`。回撤停止单只在这里恢复，回撤闸下面只有一句指过来的话。
- **账户回撤闸（k-atana#4097）：** 快照 `engine.drawdown_gate` 带 `enabled`、`since` 的引擎才能从面板改线。op `engine.drawdownGate.set {enabled, warnPct?, stopPct?, confirmed, reason?}` 发 `account.set_drawdown_gate`；放宽没确认时引擎回拒带 `loosens`。交易锁锁着时服务不带 `confirmed` 发给引擎，引擎判为放宽（含关闸、一紧一松）的就以 `trading_locked` 拒掉；收紧和开启照常。回执不带 `id`，服务一次只等一条。面板回执 `ok` 后还要从快照读回才算保存。
- **引擎先出了新词：** 帧里的新取值只降级那一处，不丢整帧，而且只往保守降：不认识的实例状态写 `unknown`（原词在 `stateRaw`），不许开仓、不给恢复，回撤照样看；不认识的方向写 `unknown`，不当空仓；读不懂的回撤闸当成没有闸；读不懂的干预记录丢那一行。
- **线协议 op（只给 `ui`，参数 `.strict()`）：** `engine.instance.pause`、`engine.instance.stopEntries`、`engine.instance.resume`、`engine.instance.stop`（`{id, reason?}`），`engine.instance.setParams`（`{id, params}`）。
  `setParams` 转发前服务做两道检查，拿最后一帧：实例要在 `paused`；`params` 要符合该实例那份策略库条目（`catalog_id` + `catalog_version`）的 `params_schema`。
  不过就不转发、直接回 `{ ok: false, error: 'not_paused' | 'invalid_params', message }`（找不到实例或还没有帧也算 `not_paused`）。引擎的失败回执仍是 `{ ok: false, message }`。
- **还在说 v1 的引擎（滚动升级期）：** 帧不读（不做兼容），但桥照连、**停止照发、回执照收**（回执不查版本）：全局交易锁仍能停引擎，没回执时顶栏照写「引擎未确认停止」。
  视图带 `protocolMismatch: { engine, required }`，运行中心写「协议不匹配：引擎用的是桥协议 v1，需要升级到 v2（停止仍然有效）」，不显示成通用错误或空视图。收到合格的 v2 帧后清掉。
- **假引擎（`packages/service/src/dev/fake-engine.ts`）：** `protocol = 1` 时推 v1 帧（测未升级的引擎）。默认两个实例（`trend-btc` 运行、`trend-eth` 暂停），按下面的迁移表改状态并记干预日志，非法迁移回失败；`set_params` 只在 `paused` 下改并按 schema 校验。

| 指令 | 能从哪些状态 | 之后 |
|---|---|---|
| `pause` | `running`、`entries_stopped` | `paused` |
| `stop_entries` | `running` | `entries_stopped` |
| `resume` | `paused`、`entries_stopped`、`risk_paused` | `running` |
| `stop` | `running`、`paused`、`entries_stopped`、`risk_paused`、`error`、`needs_setup` | `stopped` |
| `close_stop` | `running`、`paused`、`entries_stopped`、`error`、`needs_setup` | `entries_stopped`，平完才 `stopped` |
| `remove` | `stopped`、`error` | （从帧里消失） |

指令切不进 `risk_paused`。表是假引擎的实现，真引擎的细节以 k-atana 那边为准（待核对）。
回撤线到线时实例状态不变，引擎对它只许减仓（见下「回撤线」）。

- **今日成交与盈亏、品种规格（2026-12-17）：** 实例多 `fills_today`、`pnl_today`（UTC 日；今天的成交现金流加今天成交累出的净头寸按最新中间价估值、减手续费，计价币，隔夜仓不计；k-atana `snapshot._today`），快照多 `instruments`（`instrument_id`、`multiplier`、`price_increment`、`size_increment`）；旧引擎不带时是 null / 空。引擎的十进制用指数写（`4.572E+4`），线协议这一层换成普通写法（`plainDecimal`）。
- **引擎的成交进台账（2026-12-17）：** 服务的桥客户端在订单状态或成交变了的那一帧（另外至少每 30 秒一次，带余额）把快照换成场所回报（`engines/engine-ledger.ts`），经交易模块的回报入口写台账，占写入口 `adapter:engine`。
- **成交历史分页（2026-12-18，k-atana #3064）：** 快照的 `fills` 只带最近 500 笔加仍有持仓的品种自开仓以来的成交，截断时多 `fills_total`、`fills_truncated: true`；请求 `{"type":"fills","after","limit"}` 按 `(ts_event, trade_id)` 从旧到新分页取全部（回答 `{type:"fills", fills, after, next, total}`，`next` 为 null 到头）。服务的桥客户端在新台账接上、遇到截断的快照时先分页取全历史，按 `trade_id` 去重并入后再写台账，这样持仓与方向由完整成交算出，不靠对账补推断成交；没取全就不写，下一帧再试。旧引擎不带这两个字段，按没截断。
  账户按 `engine:<引擎账户>:<demo|live>` 认（okx-live、gateway 记 live，其余记模拟），委托 `by: strategy`、备注是实例号，数量乘 `multiplier` 换成基础币，品种换成我们的写法。
  网关不给引擎账户找场所：人不能在面板上对它下单、改单、平仓（它的单只由引擎下）。
- **漏过帧以后重新对齐：** 断线、引擎重启或有帧没读成以后，服务重新取一遍历史成交，5 秒后以引擎快照的仓位为准，台账还差的补一笔 `reconcile:` 成交（时刻记在发现的这一刻，备注写明推断）。只对引擎账户这样做，交易所账户对不上仍只标出来。
- **从面板挂策略（2026-12-18，k-atana `attach.py`）：** 「下单面板只是交易手段，核心是挂策略让机器人跑」——运行中心头上的「挂策略」从引擎的策略库挑一个，配品种、实例名、参数、可选的额度，挂上就跑。
  - 桥：`{"type":"catalog"}` 回 `{"v":2,"type":"catalog","strategies":[…],"venues":[…]}`：每个引擎策略 `attachable`（不能挂写 `reason`）、`params_schema`（默认参数加配置类字段的说明和 `Literal` 可选值）、`instrument_param`（单独一栏给的品种参数名，没有是 null）；节点的账户与品种主表里能交易的品种。
    `{"type":"instance.create","id":<实例名>,"catalog_id","instrument"?,"account"?,"params"?}` 回执 `cmd: instance.create`、`id` 是实例名，成功多 `instance`（节点里的编号，如 `Trend-td_btc`）；`{"type":"instance.remove","id"}` 只删已停止的、面板挂上的实例（配置文件里的写明去改 `engine.toml`）。
  - 引擎：Nautilus 的 `LiveNode.add_strategy` 在节点跑着时报错，但同版本带 `Controller`：挂上 = 引擎校验、建好策略、经 Controller 在运行中的节点上登记并启动、成功后才记进配置旁的 `<配置名>.instances.json`；删已停止的实例 = Controller 摘掉策略。节点不重建，别的实例的挂单、编号、模拟账户都不动（旧做法停节点重建，会撤掉真场所上的入场挂单）。挂上的实例重启照装；面板停了的记成停止，重启后列成「已停」，只能删。
  - op：`engine.catalog`（`{}`）、`engine.instance.create`（`{catalogId, name, instrument?, account?, params, maxNotional?, maxPositionNotional?, drawdownStop?, maxConsecutiveLosses?, lossPauseMinutes?, maxHoldMinutes?, takeProfitSteps?}`）、`engine.instance.remove`（`{id, reason?}`，走实例指令那一路），只给 `ui`。
    `create` 转发前服务按最近一次 catalog 查一遍（`checkCreate`：能挂、实例名、品种在节点的品种里、账户、参数合 schema），不过回 `{ ok: false, error: 'invalid', fields, message }`，按字段写在表单里；过了才发给引擎，等回执 15 秒（引擎在节点线程里建策略、读品种主表）。三项上限随指令带给引擎。
  - 界面：品种先取联动组里图表的品种（图表品种跟引擎给的品种写法一样就直接用，A 股如此；否则只在引擎给的 OKX 品种里对，不跨交易所猜），参数只发改过的；新实例的行进场时轻落一下。
  - A 股节点（`venues[0].market` 是 `ashare`）：引擎的 schema 和清单还是按加密品种写的、也不带一手（k-atana#4199），面板补三处。单位 `USDT` 显示成 `CNY`；`amount`、`capital`、`lower`、`upper` 不沿用引擎默认值；一手取市场包 `rulesFor().lot`。有实时现价时，每期金额代填成涨停价上的最少股数（向上取整到百元），总投入按 schema 里 `capital.default / amount.default` 的比例代填（引擎没给出就留空），定投在总投入下面写约买几期后停；没有现价不代填。人改过金额就不再代填，从回测启动的参数也不覆盖。填了 `amount` 但买不起一手时「启动」「先回测」都禁用；没有现价不拦。
  - 从回测启动（#3198）：版本以 catalog 回答为准，界面不写死。清单里没有、挂不了、参数不认，三种都不启动并写下一步；引擎多了参数、改了策略说明或参数的标题、单位、说明，引擎的规则跟回测不同，或这个版本没核对过，都列出差别，勾选后才发 `instance.create`；核对过、规则一样的版本不用勾。
    回测脚本是照引擎规则另写的，一致性靠 `src/panels/backtest/tsmom-engine.json` 守：引擎源码逐根算出的仓位，默认参数和几组调过的，各在 1 分钟、1 小时、日线上跑，单测拿它对界面的脚本。k-atana 改了 `crypto_tsmom` 就跑 `python scripts/tsmom_engine_golden.py --repo <k-atana 目录>`：说「规则没变」就只加 `--write` 更新版本号；说「规则变了」会列出从哪根开始不同，先改脚本再 `--write`；退出码 1 只表示规则变了，2 是没法比（空壳不够用、读不到仓库等），先看报错。

    `--write` 还把 k-atana `dev` 历史上每份代码（含各分支合并前的）都跑一遍，按仓位跟现在一不一样把版本号分成两堆（`versions`）。引擎的清单里能认出它跑哪套规则的只有这个代码指纹：启动窗口查到规则不同就说清差别、要人勾选；查不到的（比核对时更新，或没合进 `dev` 的分支）说认不出，也要勾选。所以引擎升级后要重跑 `--write`，不然每次启动都要勾。引擎在清单里直接报规则（比如固定行情上算出的目标仓位的哈希），就不用这张表了（#3220）。
    版本号不当规则变没变的依据：k-atana#3775 起它是代码指纹，算的是策略目录全部 `.py`、`strategy.toml`（不含 `[gate]`）和 12 个共用引擎模块，2026-12-24 到 12-25 两天在 dev 上出过 23 个不同的值，跑出来的仓位头尾一样。
    取舍：引擎出了新版本，规则没变也要勾选，直到重跑上面这条命令。要自动认出规则没变，得让 k-atana 另报一个只算信号和定仓的规则版本。
  - 限制：品种要有行情才能挂：sandbox 加没订阅过的品种会重起只读行情的 uta（撮合在本机，不碰挂单）；okx-demo / okx-live 的 uta 同时管下单连接，只许挂启动时订阅过的品种（引擎配置 `universe` 预先写上），否则回「写进 universe 再重启一次」。sandbox 的模拟账户把成交记在文件里，重启后经启动对账恢复仓位与余额，台账不再标「与交易所不符」（删 `<state>/engine/sandbox/sim-state.json` 重置）。参数的标签、单位、说明来自引擎配置类字段上的 `param(标题, 单位, 说明)`（schema 的 `title`、`unit`、`description`），没写标题的参数露出键名。

### 回撤线与实例上限（k-atana#3831，ADR 0042）

- **引擎存、引擎守，面板只填和显示：** 单笔名义、持仓名义、回撤线三项是实例上限。`instance.create` 带 `max_notional`、`max_position_notional`、`drawdown_stop`；`instance.limits` / `.confirm` / `.cancel` 改它们（放宽要 `confirmed` 加 `expected`，回撤线抬高和撤掉算放宽，冷却由引擎记）。本机服务不存回撤线、不算盈亏。
- **出场设置（k-atana#3881）同样由引擎存、守、判放宽：** 这几个字段的值都是字符串，随 `instance.create` 或 `instance.limits` 发。指令、快照和本机存档 `engine-budgets.json` 的长度上限是同一个 `ENGINE_TEXT_MAX`（20000 字符）。
  - `maxConsecutiveLosses` / `lossPauseMinutes`（`max_consecutive_losses` / `loss_pause_minutes`）：连亏几笔、暂停几分钟，正整数，两项一起设、一起撤。
  - `maxHoldMinutes`（`max_hold_minutes`）：最长持仓分钟数，正整数。
  - `takeProfitSteps`（`take_profit_steps`）：分批止盈，写成 `盈利比例:卖出比例,…`，大小和顺序由引擎判。
  - `volumeTop`（`volume_top`，k-atana#4164 / #4173）：按成交额挑品种，写成 `N:品种,品种,…`（品种不重复，N 从 1 到候选个数）。只有实例的品种在候选里按前天（UTC）成交额排进前 N 才开新仓；平仓、减仓、止损照常；取不到成交额不开仓。改已有值、撤掉都算放宽。界面默认关，只对 OKX 永续给，实例自己的品种总在候选里。
  - 候选列表来自 op `engine.volumes`（`{}`，只给 `ui`）：服务向桥发 `{"type": "market.volumes"}`，桥回 `{v: 2, type, ok, message?, instruments: [{instrument, quote_volume_24h}]}`（k-atana#4157，按最近 24 小时计价币成交额从大到小），回给界面是 `{ok: true, instruments: [{instrumentId, quoteVolume24h}]}`；不认识这条指令的旧引擎回 `error`，界面得 `{ok: false, kind: 'too_old'}`。
  - 改限额时传 `null` 是撤掉，不带是不改。快照实例的 `own_limits` 里没有某个键，就是引擎不认识它：旧引擎会把 `create` 里不认识的键丢掉，所以界面不给填。
- **启动时回撤线要明确选：** 填一个数，或者选「不设」（不带 `drawdownStop`）。快照不带 `engine.locks` 的旧引擎不认识回撤线：启动窗口写明这次没有回撤线；服务收到带回撤线的启动也直接拒（`limits_unsupported`），不发指令。
- **快照：** `instances[].own_limits` 是实例自己的上限，`limits_pending` 是等确认的放宽，`drawdown`（`stop`、`currency`、`peak_pnl`、`pnl`、`tripped`、`reason`）是回撤线现状；界面上的「当前回撤」是 `peak_pnl - pnl`。`strategies[].limits` 是生效值、`places_stop` 是挂不挂止损。`drawdown` 是 `null` 或没有 `stop` 写「没有回撤线」，不带 `drawdown` 这个键的旧引擎写「引擎版本旧，不支持回撤线」。
- **到线：** 引擎让本实例只许减仓、撤掉没成交的加仓单，实例状态不变；锁记在盘上，引擎重启照样拦，要在 `engine.locks` 里人工解（`lock.release`）。有仓位缺价、算不出盈亏时同样只许减仓（`tripped` 是 false，`reason` 写原因），价格回来自己解。
- **服务另叫一次暂停：** 引擎第一次报 `tripped` 时，服务对在跑的实例发一次 `instance.pause`（原因「回撤到线」），停成了就不再叫。引擎自己撤加仓单、挡加仓、重启后仍锁着（有引擎测试，k-atana#4075）；留这一次暂停，是因为解开引擎的锁会让实例立刻恢复加仓，暂停着就还要人按「恢复」（k-atana#4095）。
- **提醒：** 监控把 `tripped` 的实例记成风控暂停，发 `instance.riskPaused`；运行中心「要处理」写引擎给的原因。
- **启动时要求的限额：** 发启动指令之前，服务把要求的单笔、持仓、回撤线（没要求的记 null）写进数据目录的 `engine-budgets.json` 的 `starts`，写不进去就不启动（`limits_unsaved`）；认出实例以后移到 `demands`。每一帧快照拿它跟引擎实报的上限比：松了又在跑的叫暂停，恢复时写进 `limits_missing`。档案读不出来时在跑的都叫暂停、不让恢复（`limits_unreadable`）。记录按引擎加账户分开，删掉实例一起删。要了的出场设置（连亏暂停、最长持仓、分批止盈）同样记进去、同样比：笔数、分钟、止盈的松紧照引擎的放宽规则。要过回撤线而引擎眼下没有的，「限额」里勾「回撤线不设」并确认后删掉这条要求。
- **启动时的回测凭据：** 从回测启动的，`engine.instance.create` 带 `launch`（`packages/market/src/wire/engine-launch.ts`：参数、区间、数据来源、成本、结果、优化试过几组和样本切分），跟启动要求的限额存在同一行，
  随 `view.records[id].launch` 发回来；只给人看，不发给引擎。没有是 `null`，存档读不出来时不带这一项。删了重建、策略或品种对不上、在引擎跑着时从清单里消失过、看到过它停掉后同名又跑起来，都不再认旧凭据；
  界面拿快照里的 `params` 跟启动时比，不同写「参数改过，跟启动时不同」，引擎没报全写「启动后没核对参数」。工作台断线期间在别处删掉又建了同名、同策略、同品种、参数也一样的，认不出来。报告不存：图上还是那份回测（脚本、参数、成本、离场规则、数据来源、品种、周期、区间都一样）就回到图上重算，不是了就看凭据里的摘要。
- **`preview` 请求** 只问引擎启动前的预估与建议值。回执只用来说失败原因和引擎的话，现值看快照。没拿到预估就不能启动（只有引擎明说这个策略没有预估时可以）；挂上以后拿快照的 `own_limits` 跟要的核对，比要的松就暂停实例并回 `limits_not_applied`。
- **计划持仓改价（k-atana#4132）：** `instance.set_plan_levels {id, stop?, take_profit?, confirmed?}`，`take_profit: null` 撤掉止盈，不带键是不动；回执 `{ok, message?, loosens?, outcome?}`，`loosens` 是会放宽的字段（如 `["stop"]`），带了就要确认。快照 `strategies` 里这个实例的行带 `plan_levels {stop, take_profit}` 时面板才给「改」。放宽由引擎判，交易锁锁着时服务不带 `confirmed` 转发；面板不算价。`ok=false` 带 `outcome`：`refused`（只说明这次没改，找不到原单也会被拒，面板保留引擎原话）、`partial`（只改成一项）、`unsaved`（场上改了没记账，重启可能改回去）、`unconfirmed`（不知道）；没带或认不得按没确认改成。服务等回执 10 秒。等待回执或收到 `partial`、`unsaved` 时不能编辑或关闭，严重结果只能点「知道了」关闭，提示留在实例列表下方。

### 引擎的下单意图进网关（#1490，ADR 0042 第 1 条）

- **通道：** 引擎在同一条桥连接上发 `order.submit {instance_id, client_order_id, instrument, side, order_type, qty, price?, stop_price?, reduce_only}`、`order.amend`、`order.cancel`
  （帧的 `type` 就是帧名，所以委托类型的字段叫 `order_type`）；服务回 `order.ack {client_order_id, venue_order_id}` 或 `order.reject {client_order_id, reason, check}`。
  帧的形状在 `packages/market/src/wire/engine-orders.ts`（`.strict()`，多余字段整帧拒）。服务只信自己的快照：实例的账户、状态取最近一帧，不取帧里自报的。
- **网关里的调用方是 `engine`：** `place / amend / cancel` 多一个调用方，必须带 `instance`；台账的委托记着 `by: strategy`、`clientId`，意图记着实例号（`strategyId`），委托备注写「引擎 <实例号>」，订单表里看得见。
  账户先按编号精确匹配，失效编号不回退到名称。按名称匹配时排除已归档账户和非当前回放账户。
  多个有效账户同名时，开仓拒绝。撤单、改单按实例号和委托号找原账户，只减仓下单按该实例的委托历史找账户。仍无法唯一确定就拒绝。
  同一账户和实例下，同一个 `client_order_id` 重发回同一张单，不重复下单。改单、撤单只许动这个实例自己的单。
  `order.amend` 可带 `request_id`（1–64 个字符），同一委托每次新动作换号，重试沿用原号。服务在去重记录保留期内返回原回执，同号改参数会被拒绝。
  不带动作号的旧帧按委托版本和参数去重，其他改单后迟到的重试与主动改回原值无法区分。
- **检查顺序（`packages/execution/src/gateway.ts` 的 `placeEngine`）：** 交易锁 → 0021 账户限额 → 实例额度 → 保证金。实例额度（`engine-intake.ts`，纯函数）：
  只管**会增加仓位**的单（减仓的单永远放行，除非账户被锁或限额拦）；先看实例状态（不是 `running` 的只许减仓：`paused / risk_paused / entries_stopped / stopped / error`），再看 `reduce_only` 声明，
  然后下单后的最坏仓位（净仓位加在途单）超过 `maxPosition` 就拒，最后单笔名义（数量 × 价格 × 合约乘数，市价单用最新价，拿不到价就拒）超过 `maxOrderNotional` 就拒。服务现在不再给网关带 `maxPosition`、`maxOrderNotional`（上限归引擎），这两道检查没有输入。
  拒绝的理由写明是哪一道检查，`check` 取 `lock / account_limit / max_position / max_order_notional / instance_state / reduce_only / instance / venue / margin / invalid / unknown`；
  被拒的单在台账里记一条 `rejected` 的意图（`rulesHit` 写检查名，跟 0021 的拒绝一样可追），运行中心列出最近 50 条被拒的引擎单。
- **只减仓的单怎么算可平量：** 同一实例挂着的只减仓单，不挡它自己的市价平仓；止盈（限价）和止损（触发价）互相不占，能各挂满，同一类的相加不能超过仓位。一张成交、仓位归零后，另一张由场所撤掉。
  场所执行不了只减仓、或交易所现货，照旧相加；账户里还有别人的仓位、或双向持仓时，止盈止损也照旧相加。还在路上的市价单总是占量。
  账户里有别人的仓位时，实例的仓位平了或少了，网关撤掉或缩小它剩下的出场单（`sweepEngineExits`）。没撤成、没缩成的延后重试。
  平仓和新开仓同时在路上、平仓先成交时，旧止损会被撤掉，新仓位要策略自己重新挂止损。交易所的成交明细没到齐之前先不收。
  规则在 `gateway.ts` 的 `sharesExitRoom`。
- **场所：** 只有账户自己已有的场所（回放、模拟的接口）。OKX 实盘账户的实例一律拒，理由「这个账户的场所还没接（#407）」；OKX 的场所等 #407，这一步不建。
- **下单路径：** 服务在 `engine.watch` 的 `accountGuards` 里给每个账户一个 `before`（账户的下单经网关）或 `after`（专用账户）。
- **只挂在主范围：** 测试车道共用一个引擎桥，但不接单；只有主范围的交易模块接上引擎的下单口。
- **之后的状态推回引擎（#1493）：** 快照是引擎发给服务的，服务没别的路推消息，所以走同一条连接，服务发两种帧：
  `order.update {client_order_id, venue_order_id, status, filled_qty, avg_px, ts}`（`status` 取 Nautilus 的订单状态名：`ACCEPTED / PARTIALLY_FILLED / FILLED / CANCELED / REJECTED / EXPIRED`）和
  `order.fill {client_order_id, venue_order_id, trade_id, last_qty, last_px, fee, fee_currency, liquidity, ts}`（`fee` 是这笔成交各项费用的合计，扣费为正、返佣为负）。
  形状在 `engine-orders.ts`（`.strict()`）。**只推引擎自己下的单**（意图 by 为 strategy）：人下的单、导入的单都不推。台账里一变（下单、成交、撤单、被拒），同一次读台账就推：成交帧在前、状态帧在后。
  `ts` 是服务发出这一帧的墙钟毫秒，严格递增（同一毫秒的下一帧加一）。
- **补发：** 服务把最近 2000 帧留在内存里（`engine-feed.ts`）。引擎重连后发 `order.resume {since}`（`since` 是它收到的最后一个 `ts`，没收到过发 0），服务把 `ts` 大于 `since` 的帧按原次序补发，
  同一笔成交不会推两次。服务重启后内存清空：第一次读台账会把现有引擎单各推一次当前状态和全部成交，引擎要按 `trade_id` 去重。断线期间服务照常读台账、留日志，不丢。
- **待核对 / 未做：** 引擎侧的 ExecutionClient 在 k-atana 做；`liquidity` 与手续费币种的对应、`avg_px` 为空时 Nautilus 怎么处理，要等它接上再核对。

### 全局交易锁管不到 Nautilus 的单

Nautilus 的单不过 KATANA 的 Gateway，所以顶栏的全局交易锁和 0021 的限额**拦不住**它。Nautilus 自己有 RiskEngine：单笔名义上限、提交与改单速率、减仓单校验、
`ACTIVE / REDUCING / HALTED` 三态（`HALTED` 拒新单与改单，撤单与查询照常）；**没有**日亏、日盈上限、连亏、最大笔数、总名义敞口、Top-1 集中度和放宽冷却（#411 第 7 条）。
「从外部一键停」：Rust 里有 `set_trading_state`，但 rc7 的 Python 类型存根里没有暴露：待核对 develop。

**已定（用户 2026-10-20）：用户按下全局交易锁时，同时经桥对 Nautilus 专用账户发停止。** 已做（v1）：锁上时本机服务配了引擎就发 `stop`，原因写「交易锁」（#708），引擎停的是节点（策略 `on_stop` 撤入场单）；
桥收不到确认（桥不在、5 秒没回执、引擎说失败）时，顶栏锁的牌子上写「引擎未确认停止」，运行中心写明原因。解锁不会让引擎重新跑起来。

**回执不等于停下（#1991）：** 回执 ok 只说明引擎收到了。`lockStop.stoppedAt` 是之后的快照里 `engine.state` 为 `stopped`、没有实例还在 `running` / `entries_stopped` 的时刻，`running` 列出还在跑的实例；急停结果只认 `stoppedAt`。
`lockStop.estopId` 是发起它的那次急停的编号。整台 `stop` 的回执没有编号，两条同时在路上分不清，所以服务等前一条有了结果才发下一条。

**v2（#1479，ADR 0042 第 4 条）：发停止的只有服务。** 锁在服务里（0029），所以锁从没锁到锁上那一下，服务对每个还在交易（`running`、`entries_stopped`）的实例发 `instance.pause`（原因「交易锁」），再发整台 `stop`（同一原因），
每次锁恰好一次 `stop`；前端不再自己发（以前是顶栏按钮在锁成功后发，两处各一份会让引擎收到两次）。服务把整台 `stop` 的回执放进 `engine.watch` 的 `lockStop`，顶栏牌子读它：没确认就写「引擎未确认停止」。解锁不恢复任何实例。

## 回测报告导入运行中心（#409）

| | |
|---|---|
| 来源一 | Nautilus 回测的三张报表：`generate_order_fills_report()`（成交，31 列）、`generate_positions_report()`（持仓，32 列）、`generate_account_report(venue)`（账户，每次余额变化一行）（#411 第 4 条，rc7 实测） |
| 来源二 | vectorbt 的 `records_readable` 列（Trade Id、Column、Size、Entry/Exit Timestamp、Avg Entry/Exit Price、Entry/Exit Fees、PnL、Return、Direction、Status）加一份运行参数（#409，列名待核对 vectorbt 订单记录） |
| 去哪 | 运行中心工作区模板（0001 的五个模板之一）：运行列表、绩效汇总、成交列表、品种图上的进出场标记 |
| 约束 | 回测、模拟、实盘不混算；来源永远标清楚；KATANA 只读导出的明细，不跑回测、不打包 vectorbt（Apache 2.0 + Commons Clause，我们不分发它）；不依赖 vectorbt PRO |
| 待定 | vectorbt 导入是否保留（#411 说 Nautilus 三张表信息更全，且实盘同一批事件能转成同样格式，回测与实盘并排对比口径一致）（待定清单 7） |

回测的「运行」不是账户（见[账户模型](accounts.md)）：它进运行中心，不进台账的账户表。实盘的单经 KATANA Gateway 时每笔带「哪次运行下的」（#409）。

## 怎么启动

启动命令、运行中心头上几种说法的意思、怎么建策略实例，写在用户文档[外部引擎：怎么启动](../../user/engine.md)，运行中心头上的链接指向那里。

## 作为可选引擎，要知道的限制

这些在 #411 里是「当核心」的卡点，现在只是接入时的已知限制（读取日期 2026-10-20，来源 #411 评论，未重新核对）：

- Nautilus v2 还是 RC（2.0.0rc7，2026-10-15），官方安装文档原话「不建议用于控制真钱的实盘」；稳定版 1.231.0 的 OKX 适配器写死净额模式、不处理 `posSide`。
- OKX **双向持仓**只在 develop 里，没有已发布的 wheel 带它（支持它的 issue #5278 在 2026-10-17 才关闭）。
- v2 要求 Python >= 3.13；macOS Intel 没有 wheel；wheel 72 MB，装好含依赖约 198 MB，做报表加 pandas 约 339 MB（Linux x86_64 实测）。打包进 Electron 的 Python 运行时体积没测：待核对。
- LGPL-3.0 的分发义务（动态使用、允许替换库、附许可）：没有做法律判断，需要用户过目。
- 杠杆控制没有暴露在执行客户端上（`Leverage control: -`）。

## 另一类「引擎」：Python 子进程适配器

别和 Nautilus 搞混：A 股券商的 Python 适配器（QMT、XTP 等，见[接入通道](channels.md)）是 KATANA 的 Gateway **下面的场所**，单仍然先过 Gateway 的锁和风控；
Nautilus 是 Gateway **旁边**的另一条路，单不过 Gateway。前者受 KATANA 管，后者不受。

## OpenAlice

OpenAlice 不当行情和下单后端，只做可选的 Agent 服务，沿用现在的 Web 对话接口（0020）。它的 Agent 经本机服务的 MCP 端点（计划）下单，也只能提交待确认订单，见[执行网关](gateway.md)。

**自动运行（网格、定投、信号策略）由 Nautilus 执行**（用户 2026-10-20）。KATANA 不做自己的运行器；运行在 Nautilus 的专用账户上，KATANA 经桥在运行中心（#409）显示每次运行的状态、挂单、成交与盈亏。

下一篇：[ATAS 对照](atas.md)。
