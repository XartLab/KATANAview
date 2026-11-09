# 隐式状态机清单与治理策略

> **状态：草稿，待评审。** 2026-11-09 对 `2e784972` 的只读审查。**全部来自读源码，没有运行或复现。** 作者自己抽查了三条（W1、C3、C6）与源码对得上，其余未逐条核对。
> 本文是清单加建议，不是决定。要定的事在「待决定」一节；定下来之后架构层面的部分写进[决策记录](adr/README.md)。

## 1. 这份清单是什么

「隐式状态机」指：状态散在几个布尔、可空字段、ref、定时器、Map 里，没有一个显式的当前状态；或者有状态联合，但转移散在多处、没有转移表、非法转移没人拦；或者生命周期靠 if/else 链和 `setTimeout` 拼出来，缺少超时、取消、重入保护、过期结果丢弃。

四个只读审查分别负责一块，各自的完整报告在文末四个部分原样保留（每条含状态集合、事件、转移位置、具体问题序列、测试覆盖、代价、把握）。编号规则：**T** 交易与台账、**C** 连接与服务、**W** 工作区与交互、**R** 图表与回放，后接各部分内的序号。共 55 条记录；其中 R4 与 C6、W13 与 C9、W12 与 C13、W10 与 T12 是两路独立发现的同一件事，C2 与 T11 部分重叠，合并后约 50 处。独立重复发现的，可信度更高。

把握程度（1 到 10）是审查者对「读了代码、推导出的事件序列确实会发生」的把握，最高 8；没读到代码的不给高于 4。

仓库里**做得好**的显式状态机（照它们的写法扩展，不要另起炉灶）：订单簿对齐 `book-sync.ts`（纯函数）、台账批次转移表 `ledger/actions.ts`、风控放宽阶段（由时间算出）、`connection-state.ts`（纯推导）、`agent-permissions` 决策表、回放场所的括号/OCO 收拾。

## 2. 总表

### 先看这 9 条（关系到钱，把握 7 以上）

| ID | 问题 |
|---|---|
| W1 | 盘口梯上 `pointercancel` 与 `pointerup` 共用一个处理函数，取消手势会提交下单或改价；没有 Esc、失焦取消（已抽查 `PaintSurface.tsx:152-153`） |
| W2 | 盘口点价提交没有防重入，一键交易下双击会下两张单 |
| W4 | Agent 提案：人看到的是深拷贝，执行的是闭包里的原参数引用，批准后可被改 |
| T1 | QMT 全量快照到达前就核实，把活单标成「已拒」，之后成交挂在已拒单下；QMT 无待核实测试 |
| T2 | 本地推断的终态与交易所回报的终态写成同一个值，台账终态不可改，后到的真实成交仍落账 |
| T4 | OKX 条件单（止损）对账有洞：断线期间被撤的止损单永远显示 working |
| T5 | 撤入场单用点击时的旧快照，撤单在途时有部分成交，已成交部分失去保护 |
| C1 | 实例回撤风控暂停：引擎侧恢复后记录不清，回撤守卫永久失效且跨重启 |
| C3 | OKX 私有流两条 WebSocket 折成一个 `confirmed` 集合，只断一条就永远凑不齐频道，账户通道卡在 down（已抽查 `stream.ts`） |

### 全部记录

| ID | 一句话 | 代价 | 把握 |
|---|---|---|---|
| T1 | QMT 待核实单被过早判「未送达」 | 钱+数据 | 8 |
| T2 | 本地推断终态被吸收后成交仍落账 | 钱+数据 | 7 |
| T3 | 非终态回报无单调性，旧快照可回退 filledQty | 钱+数据 | 6 |
| T4 | OKX 条件单对账有洞 | 钱 | 7 |
| T5 | 撤入场单用点击时旧快照 | 钱 | 7 |
| T6 | 「待核实」无生命周期（无超时、无重试） | 钱+用户可见 | 7 |
| T7 | Agent 待确认订单：「已接受」里藏子状态，异常路径与库分叉 | 钱（低） | 6 |
| T8 | 平仓/反手/全平不幂等，连点会翻仓 | 钱 | 6 |
| T9 | 对账永不自动收敛；hedge 模式不写成交 | 钱+数据 | 7 |
| T10 | OKX 账户通道会话：九个变量拼出的状态机 | 数据 | 5 |
| T11 | 交易锁多份状态，非原子 | 用户可见 | 6 |
| T12 | 价格告警运行态：源切换丢 last/held，时钟死区 | 用户可见 | 6 |
| T13 | 浏览器台账落盘失败不重试，状态回到 ready | 数据 | 7 |
| T14 | 回放账户收尾忽略撤单失败 | 数据 | 5 |
| T15 | 引擎意图/反馈：实例状态取自最近一帧 | 钱（低） | 4 |
| C1 | 实例回撤风控暂停只在经本桥恢复时清除 | 钱 | 7 |
| C2 | 交易锁→引擎停止是边沿触发一次，没送到不补发 | 钱/用户可见 | 6 |
| C3 | OKX 私有流 link：两条 WS 折成一个集合 | 用户可见/台账 | 7 |
| C4 | OKX 账户会话：对账完成无条件置 live | 数据/用户可见 | 6 |
| C5 | QMT 会话：三份状态，对账失败只记日志 | 钱/数据 | 6 |
| C6 | 币安订单簿：快照失败后无重试（已抽查 `depth.ts:151-175`） | 用户可见 | 8 |
| C7 | 币安 K 线/逐笔：重连回补失败后缺口永久 | 数据 | 6 |
| C8 | 前端订阅 `subscribe()`：多种错误是终态 | 用户可见/数据 | 6 |
| C9 | 连接列表同步：fetch 无超时，一个挂住全队阻塞 | 用户可见/数据 | 6 |
| C10 | 「本机服务连没连上」有两套判断，一次失败就清空 | 用户可见 | 6 |
| C11 | 自定义数据源对账：空清单会删用户连接行并落盘 | 数据 | 5 |
| C12 | 连接开关与账户通道占用：三份 on 状态 | 用户可见 | 5 |
| C13 | Alice 会话轮询：重试间隔被钳、晚到响应污染 | 用户可见（轻） | 6 |
| C14 | 品种目录加载器：重入保护直接丢请求 | 用户可见 | 5 |
| W1 | 盘口梯手势机：pointercancel 当 up | 钱 | 7 |
| W2 | 盘口点价提交流程无防重入 | 钱 | 7 |
| W3 | 盘口拖单改价：撤旧下新，下失败则旧单没了 | 钱 | 6 |
| W4 | Agent 提案：批准的是快照，执行的是可变引用 | 数据/钱 | 7 |
| W5 | 图上委托线拖动：松手后被旧价弹回 | 钱（轻） | 6 |
| W6 | Agent 试穿：还原时用户编辑一并丢 | 数据 | 7 |
| W7 | 台账 `exported` 标志：Agent 导出一次就算有备份 | 数据 | 8 |
| W8 | `archiveStatus`：unsaved 不显示，invalid 只一个小红点 | 数据 | 8 |
| W9 | 交易账户选择：选中账户断开后静默退回第一个 | 钱 | 6 |
| W10 | 价格告警 `active` 同时表示布防与被盯 | 漏报警 | 6 |
| W11 | 回放全局单例随面板关闭不清理 | 用户可见 | 6 |
| W12 | Alice 会话：`latest` ref 不带会话 key | 用户可见 | 6 |
| W13 | 连接列表同步：在途时断线重连，要等下一次 focus | 用户可见 | 5 |
| W14 | 面板拖拽停靠：`suppressClick` 残留，无 Esc | 用户可见 | 5 |
| W15 | 关标签不先抢锁，落到「已在另一个窗口打开」 | 用户可见 | 7 |
| R1 | 指标 Entry 缓存键不含数据 | 数据 | 6 |
| R2 | 指标 Worker 超时误伤无辜脚本并永久化错误 | 用户可见 | 7 |
| R3 | `attachDatafeed` 多标志拼阶段，旧页接到新数据 | 数据+内存 | 7 |
| R4 | 币安盘口对齐外壳（与 C6 同源） | 数据 | 6 |
| R5 | 绘图层模式状态散在十几个 let | 用户可见 | 5 到 7 |
| R6 | 回放五处手工同步 | 数据+用户可见 | 5 |
| R7 | go-to 模块级 Map 协调 | 用户可见 | 5 |
| R8 | 逐笔建柱阶段：trim 冲掉已 prepend 的旧天 | 数据 | 6 |
| R9 | 画图调度器：一个 draw 抛错让同帧其余面板冻结 | 用户可见 | 7 |
| R10 | 渲染循环与手势 | 手感 | 5 |
| R11 | 仓库回填触发与 clear 的竞态 | 数据 | 4 到 5 |

## 3. 七种重复出现的毛病，和各自的统一解法

四路审查独立得出的共同模式，合并成七种。逐条修不划算，应抽共享小工具。

| 毛病 | 例子 | 统一解法 |
|---|---|---|
| 终态没有出口 | C6 快照失败后约 8 分钟才再试；C8 被限流后永久终态；R3 失败后实时柱无限堆积 | 每个错误态必须有退出路径（重试、人工、超时），写进转移表 |
| 过期结果覆盖新状态 | R3 重取×翻页；C9 refresh；W12 Alice | 统一的世代令牌（latest-wins）小工具，替代各处手写 |
| 异步命令没有在途状态 | W2 盘口；T8 平仓/反手；T7 待确认队列 | 统一的命令守卫：在途、超时、可取消、可幂等（`cid` 只防网络重发，不防连点） |
| 多个来源压成一个布尔或枚举 | C3 两条 WS；C5 QMT 三份；订单状态五份副本（台账、inflight、`unverifiedIds`、`ops.unverified`、引擎 `pushed`） | 先定权威来源；允许「部分」状态存在 |
| 边沿触发没有水平对账 | C2 交易锁只发一次停引擎；C12 on 只发一次 `connect()`；C1 | 小型对账循环：定期比较「期望」与「实际」再纠正 |
| 退避各写各的 | 500ms 到 10s 无抖动；1s 到 30s；固定 250ms；Alice 被钳成 350ms；币安盘口没有重试 | 一个退避模块，带抖动，数字写依据 |
| 取消语义缺失 | W1 pointercancel；W14；R5；R10 | 一个共享手势原语，把取消、Esc、失焦、卸载、拖动中断线列为必备转移 |

另有两条贯穿的观察：

- **「交易所说的」与「本地推断的」混用**。未送达、对侧收掉、回滚都写同一个终态，且终态吸收让推断无法被纠正（T1、T2、T14）。据 [NautilusTrader 文档](https://nautilustrader.io/docs/latest/concepts/orders/)，它把订单做成事件溯源，每个事件先对照当前状态验证再追加，重复成交按 trade id 拒绝。FIX 把「刚发生了什么」（ExecType）和「订单现在在哪」（OrdStatus）分开，还有「待撤」「待改」这类中间态（[规范](https://inforeachinc.com/fix-dictionary/FIX.5.0/fields/ExecType.html)）。
- **测试偏重单事件的顺路径**。几乎没有「只断一条」「补数据失败」「请求挂起」「两个事件交错」「取消、重入、卸载、断线中进行」。

## 4. 治理策略

分四层，从底往上。不是只提升体验：先保证状态对，再保证看得见、测得到，最后让 Agent 能用。

1. **正确性底座**。每个有生命周期的东西是一张「状态 × 事件 → 状态 + 副作用」的转移表，非法转移显式拒绝并记日志。订单拆成「交易所确认的」与「本地推断的」两类终态，后者可被前者纠正。把第 3 节的七个共享小工具做出来（世代令牌、命令守卫、退避、手势原语、对账循环，加转移表约定与终态出口检查）。
2. **故障注入与交错测试**。把上面缺的几类写成可复用夹具；仓库已有回放和本机服务测试车道，成本不高。若用 XState，其图遍历工具能生成路径用例（`getSimplePaths` 覆盖每条转移，见[文档](https://stately.ai/docs/xstate-graph)）。
3. **可观察**。每次转移写一行结构化日志（机器名、从哪到哪、事件、世代），对运维、Agent 排错、崩溃复盘都有用，走现有 `src/logging` 的写入接口。
4. **对 Agent 友好**。把机器定义当数据暴露给 `window.katana`，Agent 能问「现在能做什么」，而不是试错。这与产品底线一致：Agent 输出只能是带来源的建议，人工接受后才生效。

## 5. 待决定

- **状态机库还是自己的转移表约定。**
  - **A. XState v5**：MIT，无依赖，压缩后约 14 到 15KB（各来源数字不同，采用前用 bundlephobia 核实），要求 TypeScript 5+，据其文档用 `setup()` 做类型（[v5 发布说明](https://stately.ai/blog/2023-12-01-xstate-v5)）。优点是路径测试、可视化、定时器与取消现成；缺点是新依赖、团队要学、需写决策记录。
  - **B. 自己的 `defineMachine`**：延续已有做法，无新依赖，但路径测试、可视化、定时器与取消都得自己做。
  - 倾向 A，且只用在新写或重写的机器上，核心包（`execution`、`ledger`）保持无 Node 与 DOM 依赖（XState 本身不依赖二者，需实测确认通过 `scripts/execution-purity.test.ts`）。这是依赖与架构决定，不是本文替你选的。
- **先做什么。** A：先保钱，上面 9 条各写一个会失败的测试，再最小修复，不动架构。B：先定架构再迁移。倾向 A：它符合「先复现，复现不了的不修」，也不依赖上一条的结论。
- **顺序建议**：1）9 条钱相关的先复现、再修；2）共享小工具；3）迁移最有代表性的几个到显式机器（订单终态、OKX link、连接同步、盘口梯手势、盘口对齐重试）；4）在 `AGENTS.md` 加一条规则：有 3 个以上状态加异步事件的生命周期，必须有转移表和交错测试；并生成状态机清单文档。

## 6. 局限

- 全部读码推导，事件序列未复现；每条的把握已折算。
- 审查者标注的未核对处：多标签页覆盖（未读 prefs 同步层）、盘口拖单与 Agent 提案涉及的服务端幂等、UI 是否禁用了反手按钮、`chart` 包内绘图工具状态、journal/heatmap/tape 等面板。
- 行号以 `2e784972` 工作树为准，会过期。


## 第 1 部分：交易、台账、告警（T）


读法：按「出错的代价」从高到低排。每条都读过源码；把握程度 1–10。行号以 2026-11-09 工作树为准。
总的观察：这一块的**显式**部分做得不错（台账批次 `batchAction` 有守卫的转移表、风控放宽 `relaxPhase` 由时间算出阶段、`applyAlertAction` 是纯函数、台账订单终态吸收 `actions.ts:1121`）。隐式的问题集中在**「订单的真实状态」被四五个地方各存一份，彼此的同步靠事件顺序**：交易所（真相）、台账 `Order.state`、`inflight` 表、`unverifiedIds` 内存集合、`ops.unverified` 缓存数组、引擎推送的 `pushed` 表。

---

### T1 QMT「待核实」订单在会话刚连上时被过早判成「未送达」
- 位置：`packages/service/src/exchanges/qmt/manager.ts:214-229`（onUp：`void reconcile(session)` 之后紧接着同步 `notify()`）、`:298`（新会话 `orders: []`）；`qmt/venue.ts:149-190`（verify，由 `manager.watch(verify)` 触发）；`execution/src/venue-reports.ts:310`（本地终态后不再接受回报）。
- 状态集合：订单侧 `working | rejected(未送达)`；`inflight.status = sending | unverified`；`unverifiedIds`（内存）；会话侧 `link = connecting|live|down|rejected`、`session.orders`（上次全量的缓存）。
- 事件：服务重启 / 桥断线重连 → `onUp` → `notify` → `verify`；全量快照是异步的，稍后才到。
- 转移散在：manager.ts:218-228（link=live + notify）、venue.ts:155-169（找不到 → emit rejection+settled）、gateway.ts:1215-1250 persistNow（写 rejected、清在途）。
- 问题（具体序列）：① 发单后桥无回话（超时）→ 标待核实；② 服务重启（`ops.ts:220` 把 sending 全标 unverified，`unverifiedIds` 重建）；③ 桥连上 `onUp`：`link='live'` 后立即 `notify()`，此时 `session.orders()` 还是空数组（`start()` 初值）或上一次断线前的旧缓存；④ `verify()` 对每张待核实单 `find(remark)` 找不到 → 判「未送达」，写 `rejected`，清在途；⑤ 随后快照到达，该委托在 QMT 里其实存在：`writeOrders` 按 clientId 认出，但 `terminal(known.state)` 直接 `continue`；之后它的成交仍以 `orderId` 挂在这张「已拒」单名下（`writeFills`）。注释与文件头写的是「重连并读完当天全量后按委托备注核实」，代码没有等全量。
- 后果：台账里「已拒」的单在券商处实际活着。`reservedSells`（venue.ts:103）只数 live 单，A 股 T+1 可卖数量被高估；引擎推送 REJECTED 后又来 fill；用户以为没下单可能重下。
- 测试：`qmt-trading.test.ts` 没有任何待核实 / 未送达用例（全文无 unverified）；OKX 侧有（okx-trading.test.ts:282、296、598），OKX 的 verify 是按 clOrdId 直接问交易所，不依赖快照，所以没有这个问题。
- 代价：钱 + 数据。把握 8。

### T2 终态吸收 + 成交仍落账：本地先判终态，后到的交易所回报被丢，订单与成交互相矛盾
- 位置：`venue-reports.ts:310`（writeOrders `if (terminal(known.state)) continue`）、`:346-390`（writeFills 不看订单状态，按 exchangeOrderId/clientId 认领后照写）、`:412-437`（closeSiblings）、`gateway.ts:1239-1243`（persistNow 只改 live 单）、`:1427-1440`（submitAll 失败路径把整组标 rejected）、`okx/trade/venue.ts:340-349`（未送达）、`ledger/actions.ts:1121`（终态不能再改）。
- 状态集合：`working | partial | filled | canceled | rejected | expired`，且「本地因为推断而进终态」与「交易所报的终态」没有区分（都是同一个 `canceled`/`rejected`）。
- 事件：交易所推送 / 对账快照 / 本地推断（verify 判未送达、closeSiblings 收对侧、submitAll 失败回滚、风控撤单）。
- 具体序列：
  a. OKX 下单 REST 超时 → 待核实；重连后 verify 的 `GET /trade/order` 在请求真正落到 OKX 之前返回「没有」→ 本地标 `rejected(未送达)`；稍后那张单在 OKX 挂上并成交：订单推送被 `terminal` 吞掉，成交推送照写（`orderId` 由 clOrdId 认到这张已拒单）。结果：已拒的单名下有成交，`filledQty=0`，持仓却变了。
  b. 括号单：对侧 `filled` → `closeSiblings`（venue-reports.ts:420-433）把「还活着」的兄弟单一律写 `canceled`，包括已部分成交的；之后交易所推来该兄弟单的 `partial/filled` 被吞，`filledQty` 永远停在旧值。
  c. 同一事务里 `order.update` 批量写：任何一张已终态会让**整批**失败（actions.ts:1121 `fail`），`closeSiblings` 与 `writeAlgos` 的批量写靠先过滤规避，一旦过滤用的状态与写入时刻之间有变化就整批丢。
  d. 同成交号、事实不同（价/量不同）：`addTrades` 把它计为 `conflicts` 并回 `ok`（actions.ts:781-783），`writeFills` 把 `added==0` 当「重复」，**静默**不告警。
- 没有的转移：终态之间的修正（canceled→filled、rejected→working）没有「以交易所为准」的通道；对账只能比持仓（`align`），不比订单终态。
- 测试：venue-reports.test.ts:338 只验「终态的委托不再改」（把吸收当成正确行为）；没有「本地推断终态后交易所又报成交」「closeSiblings 收掉部分成交单」的用例。
- 代价：钱 + 数据（订单/成交/持仓不一致，风控与引擎额度按 `orderId` 归属算会偏）。把握 7。

### T3 非终态回报没有单调性：乱序 / 旧快照可把 filledQty、state 往回写
- 位置：`venue-reports.ts:310-325`（只比 `!==` 就打补丁：state、filledQty、avgPrice、price 都能回退）；`qmt/manager.ts:196-212`（reconcile 无代次、无序号）与 `:244-285`（事件直接 `sink.update`）；`qmt/venue.ts:124-137`（下单 ack 无条件写 `working / filledQty '0' / avgPrice null`）；协议事件有 `seq`（qmt/protocol.ts:96-114）但 manager 完全不用。对比 OKX：`okx/account/manager.ts:458-497` 在**内存状态**层按 `updatedAt` 丢旧推送，但落到台账那层 `writeOrders` 没有同样的守卫。
- 具体序列（QMT）：① `onUp` 与 `xt connected` 事件各自 `void reconcile()`，可并发，较早发出的快照后返回 → 覆盖 `session.positions`（canUse）、`session.orders`，并 `sink.snapshot` 把委托写回旧状态；② 快照请求与回复之间到达的 `order` 推送（partial）已写入台账，随后旧快照（working）把 state/filledQty 回退；③ 桥先推 partial 再回下单 ack 时，ack 的 emit 把 filledQty 写回 0、state 写回 working（persistNow 只看 `isLiveOrder`，不看单调）。
- 后果：filledQty 回退但成交已入账 → 订单显示与成交合计不符；`increases()`/保证金/风控按 `qty - filledQty` 算剩余量会偏大；引擎推送（engine-feed.ts:130 的 `pushed` 键含 state|filledQty）会把回退也推给引擎。
- 重复回报：成交靠 `exec:品种:成交号` 去重，幂等；委托更新幂等但不单调。
- 测试：无乱序 / 并发快照用例（qmt-trading.test.ts:244 只测断线补成交；venue-reports.test.ts:235 测同一批重放）。
- 代价：钱（剩余量算错）+ 数据。把握 6（QMT ack 与推送谁先到取决于桥，**待核对**）。

### T4 OKX 条件单（算法单）的对账有洞：快照不读算法单，结束推送在非 live 时被丢
- 位置：`okx/account/rest.ts`（无 algo 查询；全文无 algo）、`account/manager.ts:548-560`（loadSnapshot 只读 pending + recent 普通单）、`:710`（algo 推送先于缓冲判断，直接 `reportAlgos`）、`:334-348`（`reportLater` 里 `link !== 'live'` 就 return 丢弃）、`venue-reports.ts:547-568`（writeAlgos 只认 `stop/stop_limit`）。
- 状态集合：条件单在台账里只有 `working`（等触发）→ 由触发出来的普通单认领 / 撤销 / 被拒；其中「等触发」「已触发」「交易所侧已撤」只能靠推送或待核实时的 `GET order-algo` 知道。
- 序列：用户挂了止损 → WebSocket 断了期间 OKX 侧触发失败 / 被人在 App 撤掉 → 重连后快照里没有算法单、也不会再推 → 台账里的止损单一直是 `working`，界面上「有止损保护」而交易所里没有。括号单的止盈止损子单（type 为 limit/stop）如果在 OKX 被外部撤销，`writeAlgos` 连类型都不认（`known.type` 不是 stop 的直接 `continue`，止盈子单是 limit）。
- 测试：okx-trading.test.ts:580 测的是「在线时收到 orders-algo 撤销推送」；没有断线期间错过、没有 link 非 live 时到达的用例。
- 代价：钱（以为有保护其实没有）。把握 7。

### T5 撤入场单用的是点击那一刻的旧 `order`：成交了一部分也会把出场单一起撤掉
- 位置：`okx/trade/venue.ts:588-611`（`.then` 里用闭包里的 `order.state === 'working' && filledQty 为零` 判断，没有重读 `lookup.order`）；同类：`:542-555`、`:567-580` 的 emit 带着旧的 `filledQty`。
- 序列：入场单限价挂着 → 用户点撤单（此刻 working、0 成交）→ REST 在途时部分成交 → 撤单成功回调仍按旧判断，把随单止盈止损子单全部写成 `canceled`（'随入场单撤销'，endedAt=now）→ 已成交部分的仓位在台账里没有保护单，OKX 那边的 attachAlgo 是否还在也没人去撤 / 核对（只记了台账，`siblingsClosed` 只在 closeSiblings 路径触发）。
- 同类用户可见问题：`cancelAll` 对 pending 的撤单回「撤了 N 张」（gateway.ts:1991-2008），而交易所撤单失败只写日志（venue.ts:589-594），不改状态也不提示。
- 测试：okx-trading.test.ts:345 只测「还没成交就撤 / 成交后撤其中一张」，没有撤单在途时发生部分成交。
- 代价：钱。把握 7。

### T6 「待核实」没有生命周期：无超时、无重试定时器，状态散在四处，被推送确认后不自动清
- 位置：`ops.ts:134-135`（`unverifiedIds` + `unverified` 数组）、`:243-265`（inflight 钩子）、`:375-400`（refreshUnverified）、`store.ts:40-46`（inflight 行 sending|unverified）、`okx/trade/venue.ts:314-358`（`verifying` 守卫）、`:390`（verify 只挂在账户管理器的 `watch` 上）、`gateway.ts:1215-1250`。
- 状态：`inflight.sending → unverified → (settled 删除)`，加上台账订单状态、`unverifiedIds`、`state.unverified` 缓存，四份各自更新。
- 问题：
  a. verify 只在账户通道 `notify()` 时跑（连上 / 断开 / 读全量完成）。发单超时但连接一直是好的（只是那一次请求超时）→ 没有任何事件触发核实，订单一直「待核实」，也没有超时转人工。
  b. `if (verifying) return`（venue.ts:316）：核实进行中到来的新通知被直接丢弃，没有「再跑一次」标志，在途 `await` 期间新进来的待核实单要等下一次通知。
  c. 订单已经被 orders 推送确认为 working/filled，`unverifiedIds` 仍留着，直到 verify 通过或进程重启才清（`refreshUnverified` 只剔除已终态的）。界面「待核实」是假的；而接着继续回放时 `isUnverified` 为真的单被排除在接回之外（gateway.ts:2780）。
  d. 重复提交保护只有 cid（同一请求同一 cid），QMT 待核实单没有 exchangeOrderId 无法撤（venue.ts:246 `NO_EXCHANGE_ID`），用户只能等。
- 测试：OKX 有两条（282、296）覆盖「重连后核实」；没有超时、并发 verify、推送先确认后核实的用例；QMT 一条都没有。
- 代价：钱（卡住的单无法撤）+ 用户可见。把握 7。

### T7 Agent 待确认订单：「已接受」里藏着子状态，异常路径会卡住或与库不一致
- 位置：`gateway.ts:119-134`（`state` 4 值，另用 `outcome` 字符串区分 '正在下单' / '已下单'）、`:2313-2357`（acceptPending）、`:2209-2257`、`:2370-2381`（sweepPending）、`ops.ts:279-303`（队列落盘订阅）、`:503-556`（runWrite 事务）。
- 状态集合：`pending | accepted(正在下单) | accepted(已下单) | rejected | expired`，另有「锁着拒 → 回退成 pending」。
- 问题：
  a. `acceptPending` 先写 `accepted/正在下单` 再调 `place`，中间没有 try/catch；`place` 抛异常（台账落盘失败等）时 gateway 内存里的条目永远是「正在下单」，而 `runWrite` 的事务回滚后 DB 里的 `pending` 表回到更早的内容（`announceRollback` 只重载台账，不重载 gateway.store），内存与库分叉；重启后同一条又变回可接受的 pending。
  b. 授权范围：确认的是 `request` 原文。市价单没有价格，1 小时 TTL 内任何时刻接受都按当时市价成交（授权的是「不限价」）；Agent 备注 `note` 随单写进 comment，但确认界面是否展示价格漂移不在这一层。（设计取舍，非 bug。）
  c. 作废是惰性的：只有 `tick`（1 秒，服务驱动）和各入口前的 `sweepPending` 会改状态；`sweepPending` 与接受之间没有竞态（同步），但客户端看到的 `pending` 在两次 tick 之间可能已过期。
- 测试：lock-reduce-only.test.ts:242（过期）、gateway.test.ts:743-763（接受 / 拒绝 / 再接受）、margin-gateway.test.ts:548（锁着回退）。没有 place 抛异常、事务回滚后的用例。
- 代价：钱（低，设计上防重复下单）/ 用户可见。把握 6。

### T8 平仓 / 反手 / 全平不幂等，且忽略撤单结果，依赖台账持仓而该持仓在异步场所里是滞后的
- 位置：`gateway.ts:2023-2098`（close）、`:2104-2152`（closeLegs）、`:2159-2205`（flatten 只在**同一次调用内**去重）、`:2085-2086`、`:2123-2124`（`cancelOrder(order)` 的返回值被丢弃）。
- 序列（OKX 模拟盘，实盘暂未开放，但机制同）：多头 H → 用户点「反手」：撤挂单（异步）+ 发 2H 市价卖（非 reduceOnly）→ 成交还没回写台账时再点一次：`netQty` 仍是 +H，又发一张 2H 市价卖 → 实际净仓 −3H。普通平仓用 reduceOnly 有交易所兜底，反手没有。撤单失败（交易所拒）时仍继续发市价平仓，老挂单可能随后成交把仓位翻成反向。
- 没有的守卫：没有「该品种有未结算的平仓 / 反手在途」状态；cid 只保证同一请求重发不重复，防不了用户连点两次（两个 cid）。
- 测试：okx-trading.test.ts:173 测单次平仓；没有连点 / 撤单失败后平仓的用例。
- 代价：钱。把握 6（UI 是否禁用按钮不在本范围，**待核对**）。

### T9 对账如何收敛：只首次补齐 + 之后只标「不符」，永不自动收敛；对冲（hedge）模式完全不写成交
- 位置：`venue-reports.ts:448-496`（align）、`:506-544`（snapshot：`baselined: venue.baselined || !data.hedge`）、`:570-596`（increment 不比持仓）、`okx/account/manager.ts:284-285`（`FILL_PAGES=5 × 100`）、`:521-546`。
- 状态：账户 `venue = {link: connected|disconnected, baselined, hedge, mismatch[]}`；`baselined` 一旦为真终身为真。
- 问题：
  a. 首次快照补一笔 `reconcile:<at>` 的 opening 成交；之后若漏掉的成交超过 500 笔（REST 翻页上限，或服务停机很久）只会留下 `mismatch`，没有任何「重新基线」或人工确认的转移；`mismatch` 只在整体快照时重算，增量推送期间陈旧。
  b. hedge 模式：`writeFills` 与 `align` 都跳过（venue-reports.ts:520、581），台账无成交 → `derive` 的持仓、盈亏、风控（日亏 / 连亏 / 敞口，全靠台账成交）对双向持仓账户全部是空的；`baselined` 对 hedge 恒为 false，`mismatch` 恒为空，界面不会标「与交易所不符」。
  c. 台账里 live 但快照里没有的委托（超过 history 窗口、或算法单，见 4）没有「缺失」转移，永远 live。
- 测试：venue-reports.test.ts:296（不符只标不改）、:375（hedge 只写账户与委托）都在，但把 b 当成设计；没有大缺口 / 漏成交超限用例。
- 代价：钱（风控与盈亏对 hedge 账户失效）+ 数据。把握 7。

### T10 OKX 账户通道会话：link、streamUp、loading、again、failures、retry、buffered、generation、reportChain 九个变量拼出的状态机
- 位置：`okx/account/manager.ts:311-361`、`:602-727`（startSession）、`:332-348`（reportLater）。
- 状态集合（`link`）：not_configured / connecting / live / down / rejected / failed，另外 `streamUp`（布尔）、`loading`（布尔）、`again`（布尔）、`wanted[]`、`activeId`。
- 问题：
  a. `failed` 状态只在 `streamUp` 为真时设重试定时器（:646）；`streamUp` 假则靠下一次 `onLink('up')`；二者之间若 stream 状态回调丢失，没有兜底重试。
  b. `reportLater`（:334-348）在 **执行时**才检查 `link !== 'live'`，排队期间链路掉线的快照 / 增量被静默丢弃；账户被用户断开（`generation` 变）后排队的成交也丢，只能靠下次连接的 REST 补（≤500 笔）。
  c. 读全量失败的重试期间 `link='failed'`，所有推送（含成交）进 `buffered`，满 2000 静默丢最旧的。
  d. 同一时刻只接一个账户通道（`wanted` 排队），用户断开 / 换密钥走 `reselect→endSession→startSession`，`reportLink('disconnected')` 与排队中的报告顺序靠 `generation` 守卫。
- 测试：manager.test.ts（477 行）覆盖正常重连与对账；没有「失败 + 断流交错」「排队报告期间掉线」。
- 代价：数据。把握 5（多数交错需要具体时序，没复现）。

### T11 全局交易锁 + 风控账户锁：同一概念的多份状态，边界靠约定
- 位置：`gateway.ts:330-389`（`memoryLock`、存储键、`store.state.locked` 三份；`isLocked()` 每次现读并 `bump`）、`:2990-2999`（setLocked）、`ops.ts:574-588`（setLock：先 `setLocked`，再单独写 `LOCK_META_KEY`，再对引擎 `tradeLocked()` fire-and-forget）、`risk-guard.ts:157-250`（账户锁 `data.locks[account]`，按日界线 `window.key` 过期，没有手动解锁）。
- 问题：
  a. 锁状态与「谁在何时设的」是两个键、两次写，非原子（失败只吞）。
  b. 上锁时对外部引擎的暂停是一次性 fire-and-forget（`catch → log`），失败不重试；解锁不恢复。网关仍会拒增加敞口的引擎单，所以只是引擎实例状态与网关口径可能不一致。
  c. 全局锁（只许减仓）与账户风控锁（`reduceOnly` / `lock` 两档）是两套独立状态；`sync()` 在每次下单检查里**带副作用**（写存储、撤单），`check(..., write=false)` 的预检返回的 `lock` 与实际写入的不一定一致（预检候选锁）。
  d. 锁存储读不出来按「锁着」处理（fail-safe，OK）：此时 `setLocked(false)` 的 `setItem` 抛错被吞，`readLock()` 仍为真，用户点解锁看起来无效但无报错。
- 测试：lock-reduce-only.test.ts（295 行）覆盖放行 / 拒绝矩阵；risk-gateway.test.ts 覆盖越限下锁与换日；没有 setItem 失败、引擎通知失败的用例。
- 代价：用户可见 / 低钱。把握 6。

### T12 价格告警：监控侧的运行状态（last、held、trail）不属于告警本身，源切换 / 订阅回调有重置与时钟问题
- 位置：`packages/alerts/src/judge.ts:63-101`（Watch：last、trail、held）、`src/workspace/alert-monitor.ts:50-88`（watches Map：symbol → {source, stop, watch}；sync 在源变化时 `stop` 并新建 Watch）、`book.ts:325-343`（recordAlerts）。
- 状态：告警 `active|triggered|stopped|expired`（转移在 `applyAlertAction`/`recordAlerts` 两处，纯函数，清楚）；运行态在监控器里：`last`（事件类用）、`held[id@armedAt]`（状态类「每次」用）、窗口队列。
- 问题：
  a. 数据源切换 / 连接重连 → 旧 Watch 丢弃，新 Watch 的 `held` 空：已经成立的状态类告警（repeat=every）下一笔会被当作「由不成立变成立」再触发一次；事件类（上穿）失去 `last`，第一笔不算穿过，可能漏掉重连间隔中的穿越。
  b. `stop()` 之后已投递的回调没有 `stopped` 标志，仍会 `take` 到旧 Watch 上。
  c. 触发判断用逐笔里的**交易所时间**与本机 `armedAt` / `expiresAt` 比较（judge.ts:73、`tick.time < alert.armedAt`），本机钟比交易所快 N 秒 → 新建后 N 秒内的成交全被当成「生效前」忽略；`dueAlerts` 用本机钟，到期判断两个钟不一致。
  d. 多标签页：只有抢到 Web Locks 的标签页在判断；换主时新主的 Watch 从空开始（同 a）；`recordAlerts` 提交走 prefs 的 last-writer-wins，别的标签页同时编辑告警可能覆盖触发记录（**未验证**，没读 prefs 同步层）。
- 测试：alerts.test.ts、alert-monitor.test.ts 覆盖判定、生效前成交、到期、认不得的品种；没有源切换 / 重连 / 时钟偏差用例。
- 代价：用户可见（漏报 / 重复报）。把握 6。

### T13 本地台账（浏览器 / IDB）的落盘状态：失败的改动不会重试，状态却会回到 ready；reset 掩盖 unavailable
- 位置：`ledger/src/ledger-store.ts:268-282`（persist）、`:451-470`（reset：`setStatus(port ? 'ready' : 'unavailable')`，而 open 失败后 `port` 被设成内存 port，永远非空）、`:233-244`（open 失败 → `unavailable` + memory port）。
- 状态：`loading | ready | unsaved | unavailable | locked` + `exported` 标志。
- 问题：
  a. `commit` 失败只在 `ready` 时置 `unsaved`；队列里后一次成功的 `port.commit` 会把状态拉回 `ready`，但失败那一批从未重试，内存与库已经分叉，用户看到的是「已保存」。
  b. `unavailable` 之后用户 `reset`（需要导出过或 discard）→ 状态被设成 `ready`，实际仍只是内存 port，之后所有改动页面关了就没。
  c. 服务里走 `commitSync`（写不进就整个不生效），不受影响；这是浏览器侧手工 / 导入账户的问题。
- 测试：idb-store.test.ts、backup.test.ts 覆盖读写与备份；ledger-store.test.ts 未见「落盘失败后继续写」用例（**未逐条核对**）。
- 代价：数据。把握 7。

### T14 回放账户生命周期：active / paused / ended / deleted 由 `endedAt` + `external.ref` 与内存 token 比出来，收尾时忽略撤单结果
- 位置：`gateway.ts:2563-2586`（replayAccount / pausedReplayAccounts 都是现算）、`:2802-2825`（pauseSession 只在回放 session 变化回调里触发）、`:2831-2850`（finish：`for … cancelOrder(order, …)` 返回值不看就写 `endedAt`）、`:2853-2864`（delete 同）、`gateway.ts:2818` `seenSession` 内存变量。
- 问题：重启网关后 token 变了，所有未结束的回放账户一律变成 paused（合理，但无显式状态）；`finishReplayAccount` 撤单失败（场所不认、`reject('unknown')`）仍把账户标 ended，台账里会留下 live 委托挂在已结束的账户下；`ended` 提示只有单槽位，连续结束两个会覆盖第一个。
- 测试：gateway.test.ts（873 行）覆盖开 / 暂停 / 接着继续 / 结束；撤单失败路径未见。
- 代价：数据 / 用户可见。把握 5。

### T15 引擎（Nautilus）下单意图：实例状态取自「最近一帧」，反馈帧由内存 `pushed` 表驱动
- 位置：`engine-intake.ts:12-60`、`gateway.ts:1643-1745`、`engine-feed.ts:80-135`、`ops.ts:872-941`。
- 问题：`call.state` 是服务缓存的最近一帧快照，引擎刚暂停但帧未到时，网关按旧状态放行加仓；`engine-feed` 的 `pushed` / `seenFills` 只在内存，重启后全量重推（引擎按 trade_id 去重，文档已写）；`ts` 是墙钟，进程内单调但跨重启不保证；`ENGINE_FEED_LOG=2000` 超出后补发静默缺帧。幂等：同 `clientOrderId` 重试返回原单（placeEngine:1651-1656），被拒的重试会重新评估（合理）。
- 测试：engine-intake.test.ts、engine-feed.test.ts、engine-gateway.test.ts 覆盖状态矩阵与重试；没有「状态陈旧」「ts 回拨」用例。
- 代价：钱（低，额度在网关仍有一道）。把握 4（没追到服务里 instance 状态来源的更新频率）。

---

### 已读过、判断为「显式、守卫足够」的（不列为发现）
- 台账批次 `applied|pending|rejected|undone`（actions.ts:1226-1300）：一个函数里的转移表，非法转移都有 `fail`。
- 风控放宽 `cooling → confirmable → expired`（risk/actions.ts + relax.ts）：阶段由时间现算，不存。
- 回放场所的括号单 / OCO 收拾（replay-venue.ts:173-198）：同步、确定性，`settleBrackets` 一处收尾。

### 跨条目共同模式
1. **「终态」混用了「交易所说的」与「本地推断的」**：未送达、对侧收掉、提交失败回滚、撤单都写同一个终态值，且终态吸收（台账不许再改）使推断无法被交易所纠正（#1、#2、#14）。
2. **多份副本靠事件顺序同步**：订单有台账状态、inflight 行、`unverifiedIds`、`ops.unverified`、引擎 `pushed` 五处；没有「谁是权威」「怎样重新对齐」的单点（#2、#6、#15）。
3. **异步确认没有超时与重入保护**：撤单、改单、核实、算法单全是 `void promise.then(...)`，回调里用闭包旧值（#5）或根本不更新状态（改单成功不 emit，撤单失败只写日志），`verifying`/`loading` 布尔做互斥却丢事件（#6、#10）。
4. **「读全量」与「推送增量」的合并只有 OKX 做了（缓冲 + 更新时间），QMT 没有；落到台账那一层两家都没有单调性守卫**（#3）。
5. **对账只覆盖持仓与普通委托**：算法单、hedge 成交、缺失委托、超过翻页上限的成交没有收敛路径（#4、#9）。
6. **正常路径测试多、交错路径测试少**：OKX/QMT 的 trading 测试逐场景覆盖单个事件，几乎没有「两个事件交错」（回报先于 ack、撤单在途时成交、快照与推送并发、核实与迟到的请求）。
7. **用户动作无幂等**：cid 只防网络重发，不防用户连点；平仓 / 反手 / 撤全部都按「台账现在的持仓」算，而异步场所的台账是滞后的（#8）。

## 第 2 部分：连接、本机服务、行情线协议（C）


范围：`src/connections/`、`packages/service/src/`（连接、server、web 登录链接、child、network、secrets、warehouse、engines、exchanges 的连接与重连部分）、`packages/market/src/wire/`。
方法：每条都读了源码；没读到的不写。把握程度满分 10，没有任何一条是跑出来验证的（都是读码推断），所以最高只给到 7。
排序：按「出错的代价」从高到低（钱 > 数据 > 用户看到的 > 只是代码乱），同档内按把握程度。

先说读过、判断为「没问题」或已经有显式状态机的部分，免得重复查：
- `src/connections/service-link.ts`：有 generation 令牌、hello 超时、静默心跳、退避，旧连接的迟到事件会被丢掉，测试覆盖了大多数转移（`service-link.test.ts` 的 12 条）。
- `packages/service/src/exchanges/binance/book-sync.ts`：纯函数的盘口对齐状态机，转移集中在一处，`book-sync.test.ts` 逐条对着币安文档测。
- `src/connections/connection-state.ts`：三条通道的状态是「从输入推导」的纯函数，不是存下来的状态；问题不在它，在它的输入有几份互相不同步（见第 10、12 条）。
- `src/connections/agent-permissions.ts`、`agent-denials.ts`、`agent-trust.ts`：决策表，不是状态机。Agent 会话的「读过外部内容就变严」那个状态在 `agent/gate.ts`，不在我的范围。
- `warehouse/backfill.ts`：触发合并（pending 集合 + running 句柄）写得清楚，只有一个理论上的微任务缝隙（`running ??=` 与 `.finally` 之间同步调用 `trigger` 会丢一次），没算进清单。
- `outbound.ts` 的 `wasCongested` 只在 push 里置位，乍看会让「合并中的 K 线 / 行情」在堵塞解除后一直放不出来；读完发现总量只会经 push 涨过阈值，所以这条不成立，已排除。

---

### C1 实例回撤风控暂停记录（riskPaused）只在「经本桥恢复 / 停止」时清除

- 位置：`packages/service/src/engines/instance-budgets.ts:205-252`（`observe` / `pauseFailed` / `released`），`packages/service/src/engines/nautilus-bridge.ts:286-297`（碰线发 pause）、`:331`（唯一的 `released` 调用点）。
- 状态集合（每个实例）：额度（无 / 有）× 待确认的放宽（无 / 冷却中 / 可确认 / 已作废）× `riskPaused`（null / 记录）× 回撤追踪（高点）× 引擎侧 `instance.state`（running / entries_stopped / paused / stopped）。其中「`riskPaused` 非空且引擎实际在 running」没有名字，只是布尔组合。
- 事件：引擎每 0.5 秒一帧；pause 的回执 / 5 秒超时；界面的 resume / stop；setBudget；服务重启；引擎侧自己恢复。
- 转移分散：置位在 `instance-budgets.ts:231-234`；清除只有 `pauseFailed`（`:242`，暂停没成）和 `released`（`:247`，且只有 `nautilus-bridge.ts:331` 在「经本桥发的 resume / stop 且回执 ok」时调）。
- 具体问题：
  1. 碰线判定要求 `current.riskPaused === null`（`instance-budgets.ts:228`）。回撤碰线、引擎被暂停之后，如果操作员不经本桥恢复（引擎侧命令行 `engine --resume`、引擎节点重启后实例回到 running、别的桥客户端），`riskPaused` 一直留着，`observe` 对这个实例不再碰线，回撤高点（`tracks`）也不重置。触发序列：回撤 120 ≥ 线 100 → 记 riskPaused、pause 成功 → 操作员在引擎侧恢复 → 实例 running、亏损继续到 -500 → 不再暂停。界面同时显示「风控暂停」与「运行中」，互相矛盾。
  2. riskPaused 落盘（`save()`），服务重启后原样回来，所以这个盲区跨重启。
  3. `pauseFailed` 清记录后下一帧（0.5 秒后）就重发 pause，回执超时是 5 秒，所以引擎不回执时同一个 pause 会堆出约 10 条在途命令（回执按 `cmd|id` 键合并，一条回执全部解决，不会错，但没有退避）。
- 现有测试：`nautilus-bridge-budgets.test.ts:150-210` 覆盖「碰线只发一次」「暂停失败撤销记录再试」「经本桥 resume 后重新量」；没有「外部恢复」的用例。
- 代价：钱（这是额度之外唯一的事后风控；引擎可以是实盘执行）。
- 把握：7。

### C2 交易锁 → 引擎停止是「边沿触发一次」，没送到不补发

- 位置：`packages/service/src/trading/ops.ts:574-581`（只在 `locked && !wasLocked` 时 `void scope.engine?.tradeLocked().catch(log)`），`packages/service/src/engines/nautilus-bridge.ts:358-373`（`tradeLocked`）、`send()`（5 秒回执超时）。
- 状态：交易锁（开 / 关，持久化）× 引擎桥（connecting / connected）× 每个实例 state × `lockStop`（undefined / ok / 失败带原因）。
- 事件：用户点锁；桥断开 / 重连；5 秒回执超时；服务重启。
- 问题：桥没连上时 `send` 直接返回失败（`not connected…`），`lockStop` 记成失败，然后就没有人再试：桥重连、服务重启（锁是落盘的，`wasLocked` 为真）都不会重发 pause / stop。序列：引擎正在重启 → 用户点交易锁 → stop 未送达 → 桥 2 秒后连上 → 引擎照常运行。`ops.ts:572` 的注释写明外部引擎不经我们的网关；`#1490` 之后下单意图会过网关（`handleOrderFrame`），但引擎直连交易所执行的模式（界面 `execName` 里的 okx-live）网关拦不住。界面能看到「未确认」牌子（`lockStop`），所以不是完全无声。
- 现有测试：`nautilus-bridge-budgets.test.ts:213-260` 覆盖锁上发 pause + stop、失败记录；没有「锁着时桥重连」。
- 代价：钱（取决于引擎是否直连实盘），其次是用户看到的牌子。
- 把握：6（没确认哪些执行模式能绕过网关）。

### C3 OKX 私有流：两条 WebSocket 被折成一个布尔，单条连接重连后永远回不到 up

- 位置：`packages/service/src/exchanges/okx/account/stream.ts:79-119`（`confirmed` 集合、`down()`、`link('up')`），`.../okx/account/manager.ts:680-694`（`stream.onLink`）。公开流同类：`.../okx/stream.ts:108-111`。
- 事实依据：`orders-algo` 在 business 端点，okx-api 为它另开一条连接（stream.ts 头注释 `:12`）；okx-api `BaseWSClient.onWsClose`（`dist/cjs/util/BaseWSClient.js:745-751`）按 wsKey 发 `reconnect`，`onWsOpen`（`:575-592`）只重订这一个 wsKey 的主题。
- 状态：`linked`（up / down）+ `confirmed` 集合（0–4 个频道）+ 两条各自独立的底层连接状态。合法组合「一条连着、一条断着」没有表示。
- 事件：任一条连接 close / reconnect / 订阅回执。
- 问题：`client.on('reconnect', down)` 清空 `confirmed`（`:114-119`），而重连只会让断掉的那条连接重新确认它自己的频道。序列：business 连接单独被 OKX 断开 → `down()` 清空四个 → 只有 `orders-algo` 重新确认，`confirmed.size` 停在 1 → `link('up')` 永不触发；反过来 private 连接单独断，剩 3 个。`manager.ts:687-693` 把账户通道置 `down`，`reconcile()` 不再被触发（只在 `up` 时调），期间推送全进 `buffered`（上限 2000，丢最旧的，`:712-715`），能力声明里 trading 为「账户连接断开，不能下单」，直到两条连接恰好同时再断一次或进程重启。公开流是镜像问题：`link('up')` 在任意一条连接 `reconnected` 时触发，另一条还断着也报 up。
- 现有测试：`stream.test.ts` 的「断线后重连」用 `fake.dropSockets()`（`dev/fake-okx.ts:364` 对所有 socket 一起 terminate），所以只覆盖「两条同时断」，没有「只断一条」。
- 代价：用户看到的 / 台账（账户面板停更、不能下单），实盘开放后是钱。
- 把握：7。

### C4 OKX 账户会话：对账完成时无条件置 live，不看流现在是不是还在

- 位置：`manager.ts:649-678`（`reconcile`，`:667` `setLink('live')`）对 `:680-694`（`streamUp`）；状态变量 `loading / again / streamUp / failures / retry / buffered / generation / link` 共八个，分散在 `startSession` 闭包里。
- 事件：流 up / down；REST 读全量完成 / 失败；推送；被拒；断开连接。
- 问题：
  1. 序列：流 up → `reconcile` 开始（REST 在途）→ 流 down（`streamUp=false`，`link='down'`）→ REST 读完，`alive()` 为真 → `setLink('live')`、`emit snapshot`、`broadcastStatus`。此时 `tradeSession()`（`:955-959`）会交出可下单的会话，而私有流是断的，成交 / 委托推送收不到，直到流重连再对账一次。没有「live 要求 streamUp」的检查。
  2. `fail()`（`:635-647`）只在 `streamUp` 为真时设重试定时器；`streamUp` 为假时依赖下一次 `up`，而 `up` 受第 3 条阻塞。
  3. `reportLater`（`:334-347`）在 await 品种目录之后发现 `link !== 'live'` 就丢弃这次台账写入，没有记录；靠下一次整体快照补，而快照读成交只翻 `FILL_PAGES=5` 页 × 100 条（`:285-286`），断线期间成交超过 500 笔就补不全。
  4. 被拒（`reject`，`:617-633`）不递增 `generation`，`alive()` 仍为真；目前没造成问题，但「被拒」「断开」「换会话」三种终止用了不同的清理路径。
- 现有测试：`manager.test.ts`（477 行）和 `adapter-reconnect.test.ts`；没有「对账期间流掉线」的交错。
- 代价：数据 / 用户看到的；实盘开放后是钱（带着断流的账户状态下单）。目前只接模拟盘。
- 把握：6。

### C5 QMT 会话：链路、QMT 客户端、台账三份状态，对账失败只记日志

- 位置：`packages/service/src/exchanges/qmt/manager.ts:196-285`（`reconcile` / `onUp` / `onState` / `onEvent`），`.../qmt/client.ts:79-110`、`:124-134`（`handle` / `close`）。
- 状态：`QmtLink`（connecting / live / down / rejected）+ 桥客户端 `BridgeState`（connecting / up / down / rejected）+ hello.xt（connected / disconnected）+ 推送里的 `xt` 事件 + 台账 `sink.link` 的 connected / disconnected + `session.positions / orders / limits` 缓存。转移分散在 `onUp`、`onState`、`onEvent('xt')` 三处，各自手写一遍「置 live → 读全量」。
- 问题：
  1. `reconcile` 失败（8 秒超时、桥回错）只 `log`（`:209-211`），`session.link` 已经是 `live`、台账账户已标「已连接」（`:221`），但持仓 / 委托 / 当天成交没对上，也没有重试，也不告诉界面。序列：桥重连后 hello 收到 → 置 live → snapshot 请求超时 → 界面显示已连接，断线期间的成交缺失，直到下一次 xt 事件或重连。
  2. 协议版本不符被置 `rejected`（`client.ts:83-87`），而 manager 把 `rejected` 一律解释成 REJECTED「桥拒绝了这个 token」（`manager.ts:233-235`），用户会去改 token，原因其实是版本。
  3. `onState` 对 `connecting` 不处理；`down` 后重连的 `connecting` 不更新 `session.link`，所以重连中显示的还是 `down`（可以接受，但不是显式的）。
  4. `sessionOf`（`:426-443`）按 `client.hello()` 找会话，hello 在 close 时被清掉（`client.ts:131`），所以断线期间场所拿不到会话，这是对的；但 `limits` 的 `asking` 集合在 `fetchLimits` 抛错时靠 `finally` 清，没问题。
- 现有测试：`client.test.ts`、`token.test.ts`；`manager.ts` 本身没有 `.test.ts`（只在 `venue` 相关的测试里间接用到，没找到直接测 reconcile 失败的用例）。
- 代价：钱（QMT 可接实盘，`connection-list.ts:144-149` 注释写明模拟与实盘都接）/ 数据。
- 把握：6。

### C6 币安订单簿：快照取失败后没有重试，只能等缓冲涨到 5000 条才再试

- 位置：`packages/service/src/exchanges/binance/depth.ts:110-163`（`align`），`:165-185`（listener），`:174-175`（唯一的兜底）。
- 状态：`round`（令牌）、`live`、`sync.synced / buffer`、订阅者集合；没有「对齐失败」状态，失败后与「正在缓冲等快照」在内存里长得一样。
- 事件：流 up / down；差量事件；序号断；快照 REST 成功 / 失败；缓冲数量。
- 问题：`align` 在 `catch` 里发 `status(false, '订单簿快照没取到')` 就结束（`:151-162`），没有定时重试。之后 `sync` 处于未对齐，所有差量进缓冲。重新对齐的触发只有两个：序号断（需要先对齐过，不会发生）和 `sync.buffered() > MAX_BUFFERED_EVENTS`（5000，`:174`）。`@depth@100ms` 流约每秒 10 条，所以一次 REST 失败（429、网络抖动）后，盘口要空白约 8 分钟才会自己再取快照。`MAX_SNAPSHOT_ATTEMPTS=5` 与 `withRetry(attempts:3)` 只管同一次 `align` 内部。
- 现有测试：`depth.test.ts:159` 「快照取不下来：报原因，不推假的订单簿」只断言报了原因，没有断言之后会恢复。
- 代价：用户看到的（盘口梯、下单面板的深度读数空白 8 分钟）。
- 把握：8。

### C7 币安 K 线 / 逐笔：重连回补失败后缺口永久，只留一句文字状态

- 位置：`packages/service/src/exchanges/binance/bars.ts:138-191`（`backfill`，失败分支 `:175-186`），`.../binance/trades.ts:153-198`（同构）。
- 状态：`backfilling / again / queue / last(或 lastSeq)`，加流 hub 的 `live` / `inFlight` / `inUrl`。
- 事件：hub `open(reconnected)`；REST 回补成功 / 失败；回补期间到的实时消息。
- 问题：回补失败（3 次重试后）只调 `onStatus(true, '重连后补 K 线失败…中间可能缺几根')`，`live=true` 不变，不重试，也不挂在下一次重连之前。消费方只拿到一句文字，机器可读的状态里这条订阅是健康的；逐笔缺口会让 footprint / 成交量分布永久偏小。`queue`（回补期间的实时消息）没有上限。另外 hub 的 `handleAck` 在 SUBSCRIBE 被拒时（`stream-hub.ts:132-147`）对监听者发 `down`，但这个流留在 `listeners` 里，之后任何一次订阅集合变化触发 `sync()` 都会重新发 SUBSCRIBE（`:126`），没有拒绝计数；未收到回执的 `inFlight` 项也没有超时（`:92`），只在 close 时清，所以一次丢失的 SUBSCRIBE 会让那个流在 `pendingAdd` 里一直挂到下次重连。
- 现有测试：`bars.test.ts`、`trades.test.ts`、`service.test.ts` 覆盖重连回补成功；没有看到回补失败后是否再试的用例。
- 代价：数据（图上缺柱 / 缺笔，且不被标记）。
- 把握：6。

### C8 前端订阅 `subscribe()`：只有 disconnected 与 slow_consumer 会重订，其他错误即终态；slow_consumer 重订没有退避

- 位置：`packages/market/src/wire/remote.ts:89-147`（`subscribe`），服务端失败路径 `packages/market/src/wire/serve.ts:455-482`（`fail`）、`:211-237`、`:240-281`（`resumable` / `resumableBars` 的 `ctx.fail`）、`:442-452`（`end`）、`:715`（`channel.stop = handler(...)`）、`:496-497`（限流）。
- 状态：`stopped / channel / retry` 三个变量；订阅在 {运行中, 等链路 up, 等 250ms 重订, 终态错误, 已停止} 之间，其中「终态错误」和「已停止」在内存里都是 `channel === null`。
- 事件：链路 up / down、服务的 error 帧（各 code）、`done`、取消订阅。
- 问题：
  1. `error.code` 不是 `disconnected` 或 `slow_consumer` 的一律只报 `onStatus(false, 原话)` 然后不再重试（`remote.ts:139` 注释写明）。服务端「重订时补数据」那一步失败也走这条：`resumable` 的 `load(since)` 一抛错（REST 429、网络）就 `ctx.fail`（`serve.ts:229`）→ error 帧 `source_error` → 前端订阅永久死亡，没有任何数据源信息变化能把它唤醒。序列：链路断后重连 → 前端带 since 重订逐笔 → 服务去 REST 补 → 币安限频 → 逐笔订阅整条死掉。同理，重连风暴下的 `rate_limited`（`serve.ts:107`，每秒 200、总共 256 条；这两个数字注释写「压测前先这样」，没有依据）也是终态。
  2. `done` 帧只把 `channel` 置空（`remote.ts:101-103`），订阅没有被标成结束，也不重订。目前服务端流不发 `done`，但协议允许。
  3. slow_consumer 重订固定 250ms（`:134`），无上限无退避；对一个持续慢的消费者，每 250ms 重新拿一整本快照（深度 / 账户）。
  4. 服务端 `channel.stop = handler(ctx, params)`（`serve.ts:715`）在 handler 同步触发 `fail`/`end` 时（如订阅回调里同步收到数据又恰逢 `congested()` 为真）会先 `end` 掉 noop 的 stop，随后才把真正的退订函数赋给已关闭的通道，上游订阅泄漏。理论路径，没有找到现成的同步触发点，把握低。
- 现有测试：`link.test.ts`、`congestion.test.ts`、`conformance.test.ts` 覆盖了 slow_consumer 与 disconnected 的重订；没有覆盖「重订时服务端补数据失败」。
- 代价：用户看到的（面板停更，靠用户重开面板）/ 数据。
- 把握：6（第 1、3 条读码确认；第 4 条 3）。

### C9 连接列表同步（connection-sync）：乐观更新 + 串行队列 + 计数器，没有超时

- 位置：`src/workspace/connection-sync.ts:34-139`。
- 状态：`pending`（数）、`failed`（布尔）、`reasons`（数组）、`queue`（Promise 链）、`alive`、`wasConnected`、controller 里的 sender（有 / 无）、界面里的乐观列表。合法组合靠约定。
- 事件：用户的 add / update / setOn / remove；每个请求的成功 / 失败 / 抛异常；服务 connected / 断开；窗口 focus。
- 转移分散：`enqueue`（`:61-85`）、`finish`（`:46-59`）、`refresh`（`:105-115`）、`onService`（`:118-126`）、`onFocus`。
- 问题：
  1. 请求没有超时 / 取消。`call()`（`connection-registry.ts:47-75`）的 `fetch` 不带 signal；一个请求挂住，`queue` 后面所有任务排着，`pending` 永远大于 0，`refresh()`（`:107`）和 `finish` 都因 `pending > 0` 直接返回，连接窗再也不会与服务对账，也不会收到「连接没改成」的提示。
  2. 双重扣减：`then` 里先 `pending -= 1`（`:69`），之后 `await finish`（`:75`）里的 `controller.receiveConnections` 或监听者若抛错，会落进 `.catch`，再扣一次（`:79`，`Math.max(0,…)` 只防负数，不防早到 0），导致别的在途任务被当成已完成，`receiveConnections` 过早执行。
  3. 过期响应覆盖：`refresh()` 在 `await list()` 之后只检查 `pending > 0`（`:109`）。序列：focus 触发 refresh（GET 在途）→ 用户点连接（POST 排队、执行、完成，`pending` 回到 0）→ 先发出的 GET 的旧回答才到 → 旧列表覆盖新结果，直到下次 focus。没有序号 / 世代。
  4. 服务断开时 `setConnectionSender(null)` 并清空列表（`:121-123`），但在途任务完成后仍会 `controller.receiveConnections(result.connections)`（`:74`），列表又被填回；重连时若 `pending > 0`，`refresh` 直接返回（`:107`），`setConnectionSender(send)` 只在 `refresh` 成功分支里调（`:112`），于是发送口一直是 null，用户改不了连接。
- 现有测试：`connection-sync.test.ts` 三条：连上读列表、按序发送并用回答换整份、请求抛异常恢复。没有挂起、交错 refresh、断线中的在途任务。
- 代价：用户看到的 / 数据（连接开关与服务实际不一致；开关没有真生效却不报错）。
- 把握：6。

### C10 「本机服务连没连上」有两套判断，监视器无迟滞，一次健康检查失败就清空连接列表

- 位置：`src/connections/local-service.ts:183-219`（`tick`）、`:180-181`（`fail`）、`:189`（`discover` 无超时）；`src/workspace/connection-sync.ts:118-126`；`src/connections/service-feeds.ts:45-50`；`src/connections/connection-state.ts:204-214`。
- 状态：`LocalServiceState`（absent / checking / connected / disconnected(wasConnected, unregistered)）、`ServiceLinkState`（idle / waiting / connecting / up / retrying / incompatible / rejected）、连接对象 `on / manual`、`ServerConnection`（stored / active / connected / heldBy）、`failure`、`verifying`。`describeConnection` 把它们拼成三条通道状态，顺序靠 if 链。
- 问题：
  1. 健康检查超时 2 秒、任何一次失败立刻 `disconnected`（`:205-210`），并清掉 `endpoint`。服务是单线程 Node，仓库回补、同步文件写会让一次检查超时。此时 `onService`（connection-sync）把界面里的连接列表整个清空并撤掉发送口（`:121-123`），`openSourceIds([])` 为空，依赖「开着的数据源」的面板退回空态；而 WebSocket 链路（心跳 25 秒才判死）此时还是 `up`。3 秒后检查通过，列表又回来。没有「连续几次失败才算」的迟滞，也没有记录这个数的依据。
  2. `tick` 里 `endpoint ??= await discover()` 没有 signal / 超时（超时器只管 `checkHealth`，`:187`）；若同源 `/__katana/service` 或桌面桥的 Promise 挂起，`loop` 一直 await，不再安排下一次，状态停在上一个值，只有 `refresh()`（外壳通知）能逃出。
  3. `start()` 在 `!available()` 时直接赋 `state = {status:'absent'}` 不通知监听者（`:230-233`），`stop()` 同样直接改 `state`（`:248`）。
  4. 服务链路 `rejected` / `incompatible` 是终态（`service-link.ts:173-177`），只有换地址能出来，而 `setEndpoint` 对同地址同 token 直接忽略（`:303`）；目前 token 每次启动都变，所以靠重启恢复，但这个依赖没有写下来。
- 现有测试：`local-service.test.ts`（状态监视器 10 条左右）覆盖了断开 / 恢复 / 重新发现；没有「单次失败后下一次成功」的闪断，没有 `discover` 挂起。
- 代价：用户看到的（面板闪成空态）。
- 把握：6。

### C11 自定义数据源对账：服务返回空清单就删用户的连接行（并且删除会落盘到服务）

- 位置：`src/shell/use-custom-sources.ts:49-57`（对账 effect）、`:60-71`（试取 effect）；服务端 `packages/service/src/exchanges/custom/sources.ts:116-139`（`load`）、`packages/service/src/production.ts:~60`（`custom.load().catch(...)` 不等待）。
- 状态：`customSourceStore.summaries`（null / 列表）、`probes`（testing / ok / fail / 无）、连接行的 `on`。
- 问题：
  1. `custom.list()` 在 `load()` 完成前是空的，没有「加载中」的标志位；`load` 中间一个文件读失败会整个抛出（for 循环里 `readFile` 没有 try），已经 `put` 的留着、后面的永远没载入，也不 `notify()`。前端拿到清单后，对「服务里没有的」直接 `controller.connectionAction({type:'remove'})`（`:52-56`），这个动作经 connection-sync 变成 `DELETE /connection-list/<id>` 写进服务端 `connections.json`。配置文件其实还在磁盘上，下次启动又会被「补一行」，但新行是新随机 id，名字、autoConnect、manual 都丢了。
  2. `probeCustomSource`（`src/connections/custom-source-state.ts:102-125`）先写 `{kind:'testing'}` 再 await `client.preview`，没有超时；一次挂起会让这个源永远显示「正在验证」，而且后续的调用会因为 `running?.kind==='testing'` 直接返回（`:109`），不能重试。
- 现有测试：`custom-source-connection.test.ts`、`custom-sources.test.ts`；没有「服务清单暂时为空」。
- 代价：数据（用户的连接设置丢失，需重建）。
- 把握：5。

### C12 连接开关与账户通道占用：三份 on 状态，`connect()` 结果被忽略，被拒的连接不释放通道

- 位置：`packages/service/src/connection-list.ts:144-149`（`apply` 丢掉 `connect()` 返回值）、`:272-284`（`setOn`）、`:182-186`（启动时重算 on）；`.../okx/account/manager.ts:799-838`（`wanted` 数组 + `pickActive` + `reselect`）、`:1014-1028`（`connect` / `disconnect`）；`src/connections/connection.ts:29-34`（`on` / `manual` / `autoConnect`）、`src/connections/connection-actions.ts:162-173`。
- 状态：界面连接对象 `{on, manual, autoConnect}`（8 种布尔组合，其中 `on && manual` 是矛盾组合，靠 `setOn` 写成 `manual: !on` 才保证不出现）+ 服务端列表里的同一份 + OKX 管理器内存里的 `wanted`（有序）+ `activeId` + `AccountLink`。
- 问题：
  1. `setOn` 先 `apply()` 再把列表置 `on:true`，不看 `channel.connect()` 返回的是 `null`（密钥没存 / 读不出来 / 非模拟盘）还是行状态。列表因此持久化「已连接」，实际账户通道没接。界面靠 `describeConnection` 的 `server === null` / `unreadable` 分支把它说成「未配置」，是补救，不是一致。
  2. 通道一次只接 `wanted` 里最早且密钥可用的那个（`pickActive`，`:805-811`）。该连接若被 OKX 拒绝（`reject()` 置 `rejected` 并停流，`:617-633`），它仍在 `wanted` 里、仍是 `activeId`，后面连上的别的连接显示「账户通道被『X』占着」（`connection-state.ts:262-272`）而 X 其实已经死了，只能用户手动断开 X。
  3. 服务端与前端各写了一份「实盘还不能连」的判断，口径不同：前端 `isLiveClosed` = `env==='live' && needsSecrets`（含 QMT 实盘，`connection-state.ts:81`），服务端 `isLiveClosed` 只管 `okx`（`connection-list.ts:105`），QMT 实盘服务端是放行的（`:146`）。
  4. 启动顺序：`loadMain` 里 `apply(item,true)` 调 `channel.connect` 发生在 `createConnectionList`（`production.ts` 装配期），而 OKX 管理器 `start()` 的 `initialize()` 之后会 `reselect(undefined, true)` 把刚连上的会话结束再重开一次（`manager.ts:815-819`），多一次无谓的重连，没有造成错误。
- 现有测试：`connection-list.test.ts`、`connection-actions.test.ts`、`connection-state.test.ts`、`manager.test.ts`；没有「被拒的连接占着通道」「`connect()` 返回 null」的用例。
- 代价：用户看到的（开关显示已连接实际没接 / 通道被一个死连接占住）。
- 把握：5。

### C13 对话面板的 Alice 会话轮询：重试间隔被忙时间隔钳掉、晚到响应污染 revision 闸

- 位置：`src/panels/alice-session/use-alice-session.ts:48-52`（`accept`）、`:65-95`（`poll`）、`:102-109`（`run`）。（这个文件在 `src/panels` 下，但状态机是 `connections/alice.ts` 的 `AlicePhase` 驱动的，所以记在这里。）
- 状态：`latest`（ref：最近快照）、`state`（snapshot / missing / error）、`active`、`timer`、`phase`（OpenAlice 的 8 种）。
- 问题：
  1. 出错时设 `wait = ALICE_RETRY_MS`（3 秒），但落定时器那行是 `aliceBusy(latest.current?.phase) ? Math.min(wait, BUSY_MS) : wait`（`:93`）：只要最后一个快照是忙（working / retrying / compacting / awaiting-input），3 秒被钳成 350ms。OpenAlice 在回答中途崩掉，面板会以 350ms 一次无退避地打一个连不上的地址，直到用户换会话或关面板，且每次失败都 `setState`。
  2. `accept` 用 `latest.current.revision` 做闸；`run`（发问 / 停止 / 回答）返回的快照用的是调用时渲染的 `key`，不检查当前会话是否还是它。发完 prompt 立刻换会话，旧会话的回答到达后 `latest.current` 被写成旧会话的快照，新会话 revision 更小的快照就会被丢弃（`:49`）。
  3. OpenAlice 重启后若会话被别处自动拉起而没返回 409（`AliceGone`），新进程的 revision 从头数，`accept` 会把更小的 revision 一直丢弃，面板停在旧快照上。注释里的处理只覆盖 409 路径。
- 现有测试：`alice.test.ts` 测客户端；`use-alice-session` 没找到专门的测试。
- 代价：只是用户看到的（轻微）+ 空转请求。
- 把握：6（第 3 条 4）。

### C14 品种目录加载器：重入保护直接丢请求，没有超时

- 位置：`src/connections/data-sources.ts:104-143`（`loadDirectory`），模块级变量 `directory / parts / listeners`。
- 状态：`status`（idle / loading / ready / error）+ `refreshing` + `sources`（这份目录来自哪组数据源）+ `loadedAt`；「正在加载」靠 `status==='loading' || refreshing` 两个值，加 `same`（数据源集合是否变了）一起判断。
- 问题：
  1. `if (directory.status === 'loading' || directory.refreshing) return`（`:108`）把新请求直接丢弃而不是排队。序列：连接 A 刚连上，`loadDirectory([A])` 在途；用户马上连上 B，`loadDirectory([A,B])` 被丢弃；在途那次完成后用闭包里的旧 `ids=[A]` `compose` 发布，`sources=[A]`。`useDirectory` 的 effect 依赖是 `connected / connectionList / session / service`，没有任何一个会再变，所以 B 的品种不出现在搜索里，直到下一次依赖变化（B 的数据源信息到达通常会触发 `service` 变，因此多数时候能自愈，不保证）。
  2. `source.directory()` 经 `request()`（`remote.ts:43-82`）没有超时，只有链路死了或 signal 才会结束；上游交易所 REST 挂起时 `status` 停在 `loading`，之后所有 `loadDirectory` 都因第 108 行返回，品种搜索一直转圈。
- 现有测试：`data-sources.test.ts`（110 行）；没有「加载中集合变化」。
- 代价：用户看到的。
- 把握：5。

---

### 跨条目的共同模式

1. **多条连接 / 多个来源被压成一个布尔或一个枚举，没有「部分」状态。** OKX 私有流（两条 WS → 一个 `confirmed` 集合 + 一个 link，第 3 条）、OKX 公开流（任一条 reconnected 就报 up）、QMT（桥链路、xt、台账三份各自维护，第 5 条）、本机服务（HTTP 监视器与 WebSocket 链路两套判断，第 10 条）、连接开关（界面 / 服务端列表 / 管理器 `wanted` 三份，第 12 条）。几乎每一处的问题都是「A 好 B 坏」没有名字。
2. **重连后的补数据只在成功路径上有设计，失败路径是「记一句话 / 报一个状态就结束」。** 币安盘口快照（第 6 条）、K 线 / 逐笔回补（第 7 条）、前端订阅带 since 重订被服务端补数据失败（第 8 条）、QMT 对账（第 5 条）、OKX 对账期间掉线（第 4 条）。没有统一的「补不全」状态让消费方知道这一段是残缺的。
3. **退避 / 重试各写各的，没有统一的原则。** service-link（500ms 起翻倍到 10s，无抖动，`service-link.ts:77`）、reconnecting-socket（有抖动，参数由调用方给）、OKX 管理器 `retryMs`（1s×2^n 封顶 30s，无抖动，`manager.ts:307`）、okx-api 内置固定 `reconnectTimeout`、slow_consumer 固定 250ms（`remote.ts:38`）、Alice 轮询（3s 被 350ms 钳掉，第 13 条）、本机服务监视器固定 3s、币安盘口快照没有重试（第 6 条）。限额类数字（`opensPerSecond: 200`、`maxChannels: 256`、`MAX_STREAMS`、`HELLO_TIMEOUT_MS`、`TEST_TIMEOUT_MS` 等）多处注释写「起步值」「待实测」，AGENTS.md 要求有依据的数字。
4. **请求没有超时。** `request()`（`remote.ts:43-82`）、`connection-registry` / `connection-vault` / `custom-sources` 的 fetch、`discoverEndpoint`、`probeCustomSource` 都没有；一旦对端挂住，上层的 `pending` 计数器、`status:'loading'`、`probe:'testing'` 这类「进行中」标志就永远不落地，而且这些标志同时充当「不要重复发」的重入保护，所以后续请求也被挡死（第 9、11、14 条）。
5. **世代令牌只在最核心的地方用。** `service-link`、`local-service`、OKX 会话、币安 depth 的 `round` 用了，很好；`connection-sync.refresh`、`use-alice-session.run`、`probeCustomSource`、`loadDirectory` 没有，所以都出现「过期响应覆盖新状态」的形态。
6. **边沿触发的动作没有水平对账。** 交易锁→引擎停止（第 2 条）、回撤碰线→暂停（第 1 条）、连接 on→`channel.connect()`（第 12 条）都是「状态变化那一下发一次命令」，命令失败或对端状态被别处改掉之后，没有周期性地对照期望状态再对一次。
7. **测试偏向「同时全断 / 全好」。** `dropSockets()` 一次断所有 socket、假服务的回答都成功；缺少「只断一条」「重订时补数据失败」「请求挂起」「两个事件交错」这类交错用例。

## 第 3 部分：工作区、外壳、交互面板（W）


范围：src/workspace、src/shell、src/ui、src/hotkeys、src/agent、router.tsx、main.tsx、panels/kit，以及 dom、chart（图上交易）、alice-session、ledger-tables、order-ticket、watchlist、screener、rebalance 等面板。
方法：每条都读了源码和对应测试（*.test.ts、e2e/）。没有在浏览器里复现；「把握」是读代码得到的把握，不是运行得到的。
排序：按出错代价从高到低（钱 > 数据 > 用户看到的 > 代码乱）。

已读过、认为状态是显式且够好的（不列为发现）：`proposals.ts` 的 pending/accepted/rejected 转移、`window-locks.ts` 加 `claimWorkspace` 的 latestClaim、`WorkspaceCanvas` 的 SplitBranch 分隔条（处理了 cancel 和 lostpointercapture）、`PanelBoundary` 的 正常/冻结/崩溃、`ChartTradeBar` 的 busy 保护、`resolveSymbol` 的联合类型（由纯函数推出）。

---

### W1 盘口梯手势机：按下 / 拖动 / 松开（dom-painter.ts）+ PaintSurface 的指针转发
- 位置：`src/panels/dom/dom-painter.ts:147-216`（`drag`、`pending`、`hover`、`seq`），`src/panels/kit/PaintSurface.tsx:113-160`（pointerdown/up/cancel/leave/dblclick），`src/panels/dom/DomBody.tsx:118-125`（`lastAct` 去重）
- 状态集合：画家里的 `drag`（可空）、`pending`（可空）、`hover`（可空）三个变量，合起来有 idle、pendingClick（在空档按下）、dragging（在我的挂单列按下）。`view.trade.interactive` 和 `placeable` 两个布尔又在每次 view 更新时决定哪些状态能进。真正的状态只存在于这三个变量的组合里，没有显式类型。
- 事件：pointerdown / move / up / leave / cancel（经 PaintSurface 转发）、view 更新（挂单列表和档距变化）、dblclick、DOM 的 `trade.interactive` 变 false。
- 转移分散：PaintSurface.tsx:120（捕获指针）、138-142（`onUp`）、153（`pointercancel` 也接到 `onUp`）；dom-painter.ts:165-216（`pointer()` 全部转移）；use-dom-trading.ts:173-181（`act`）。
- 问题：
  1. `pointercancel` 被当成 `up`（PaintSurface.tsx:153 `addEventListener('pointercancel', onUp)`，`onUp` 发 `phase:'up'`）。取消没有取消语义，会走 dom-painter.ts:203-215 的提交路径。触摸或笔在盘口上拖动时，浏览器接管成滚动会发 cancel，结果提交一次 `move` 或 `place`。`.kc-dom-rows` 没设 `touch-action:none`（panel.css:2478 附近）。对比：同一个仓库里 `WorkspaceCanvas` 的分隔条和 `DataTable` 的 cancel 才是取消。
  2. 没有 Esc 取消、没有失焦（blur、Alt-Tab）取消。拖挂单到一半想放弃，只能松在原位（`to===from` 才不动），松在别处就改价。
  3. 下单的方向和类型（限价还是止损）在松开时才算：`touch()` 在 `up` 那一刻取最优买卖价（:161-164、:214）。价格取按下的那一档（`click.index`）。按下到松开之间盘口移动，限价买可能变成止损买，同价、同量，但订单性质变了。确认框里的 `head` 会写类型；一键交易（oneTap）开着就不弹框。
  4. 拖动的目标价用 `done.to`（最后一次 move 时算的档），不是松开时的位置；而盘口"跟随买一"时 `top` 会随行情移动，行与价的对应在手势中途会变（:203-210）。
  5. `lastAct` 去重用 `!==`（DomBody.tsx:121）。画家重建后 seq 从 1 重新数（PaintSurface 的 effect 依赖 `source/symbol/wheel/pointer`，重建会换新画家），而 `DomLadder` 只按 symbol 换 key。新 seq 恰好等于旧 `lastAct` 时，这一下被静默吞掉（方向是安全的，只是点了没反应）。
- 测试覆盖：dom-painter.test.ts:346-380（down/up 点击、拖到别的行、Ctrl 撤单）；e2e/dom-trading.spec.ts:140（点价、拖动改价、撤单、止损、撤全部、锁）。
- 没有测试：pointercancel、leave 后 up、Esc、blur、按下到松开之间盘口移动、挂单在拖动中途被成交或撤销、双击。
- 代价：钱（挂单被改到错价、方向或类型变了），是交易所模拟盘账户和 QMT。
- 把握：7（1 和 3 是读代码的直接结论；cancel 是否在浏览器里真的触发取决于设备，没有实机验证）

### W2 盘口点价下单的提交流程：check → 确认 / 直接发（无重入保护）
- 位置：`src/panels/dom/use-dom-trading.ts:82-121`（`send`、`submit`、`place`）、`:167-172`（`confirm`）、`DomTradeBar.tsx:126`（ConfirmOrder）、`PaintSurface.tsx:154`（dblclick）、`dom-painter.ts:240-243`（dblclick→recenter）
- 状态集合：`confirming`（可空）、`typed`（可空）、以及隐藏在 Promise 里的 `check` 飞行中；还有 `host.store.prefs.oneTap` 这个全局布尔决定走哪条路。「check 飞行中」「已弹确认框」「已发」都没有显式状态。
- 事件：画家回报的点击、一键交易开关、check 的回答、确认或取消、连接断开、锁变化。
- 问题：
  1. `submit` 是 async，`await host.execution.check(request)` 期间没有 in-flight 标记。oneTap=true 时每次点击都是一次独立的 `send`，每次 `place` 生成新 cid（client.ts:387 `command` → `newCid()`），所以 cid 重发保护只管断线重发，管不了界面连点。双击价格列：浏览器会发 click、click、dblclick。画家得到两次 `place`，加一次 `dblclick`→`recenter`，一键交易下就是两张单，盘口还跳了一下。对比：同仓库 `ChartTradeBar`（busy，ChartTradeBar.tsx:35-40）和 `OrderTicketBody`（busy，:220、:505）有保护，盘口没有。
  2. 确认流程里只有一个 `confirming` 槽，两个 check 先后返回会后到者覆盖先到者（这个方向是安全的）。
  3. 盘口"换品种、断线再连"会卸载 `DomLadder`（DomBody.tsx:79 `key={symbol}`，以及 `resolved.state` 不是 ready 时直接返回别的树），`typed` 的数量被丢，回到"上次下单量或最小量"，没有提示。用户输入 5 手、行情抖一下、再点，下的是另一个量。
- 测试覆盖：use-dom-trading.ts 没有单测；e2e/dom-trading.spec.ts 只有顺序点击。
- 代价：钱（一键交易下重复下单、数量悄悄变）。
- 把握：7

### W3 盘口拖单改价在不支持原地改单的场所上是"预检 → 撤旧 → 下新"三步，非原子
- 位置：`src/panels/dom/use-dom-trading.ts:123-160`（`move`）
- 状态集合：每张被拖的单各自经历 checking → cancelling → placing，状态只存在于 async 闭包里；失败信息只落在 `noteResult` 的 6 秒提示条上（trade-note.ts:13-22）。
- 事件：拖动松开；`canAmend(account)` 来自网关报的场所能力（client.ts:514-520，场所清单没到时默认 false，即走撤了重下）。
- 问题：
  1. 撤成功、下失败（断线、场所拒、风控拒）时，旧单已经没了，新单没下出去，只有一条 6 秒提示。
  2. 重下的请求只带了 account / instrument / side / type / qty / price / stopPrice（:140-150），不带原单的 `tif`（Order 里有 `tif`，ledger types.ts:191）和 `reduceOnly` 这类属性，也不带止盈止损子单。属性丢失。
  3. 一行有多张单时对每张各开一个闭包（:123-160），互相不等、可以交错；其中一张失败别的照走，部分成功没有汇总。
  4. 同一张单连续拖两次：第二次 `live.find` 还能找到旧单（台账镜像未更新），第二个闭包的撤单会失败，由 `noteResult` 报错，不会双下，但提示是一个误导性的失败。
- 测试覆盖：e2e/dom-trading.spec.ts:140 里的"拖动改价"走的是支持改单的模拟盘路径；QMT 场所的撤了重下路径在 e2e/qmt-trading-ui.spec.ts 有无覆盖——我只确认到 qmt-trading-ui 存在，没读它是否拖盘口，**未核对**。没有单测覆盖 `move` 的中途失败。
- 代价：钱（A 股 QMT 一类场所上订单消失且没有补发）。
- 把握：6

### W4 Agent 提案 → 人批准 → 执行：批准的是快照，执行的是可变引用
- 位置：`src/agent/gate.ts:176-212`（`ask` 分支，`detail: args` 与 `run: () => { const result = execute() ... }`）；`src/workspace/proposals.ts:91-124`（`submit` 对 `detail` 做了 `structuredClone`，`runners` 里存的是原闭包）；`src/shell/PendingQueueDialog.tsx:95-117`
- 状态集合：proposal 的 `state` 联合（pending/accepted/rejected）是显式的，写得不错。但"人看到的内容"（`summary`、`detail` 快照）和"将要执行的内容"（闭包捕获的 `args` 引用）是两份数据，靠约定一致。
- 事件：Agent 提交；Agent 之后继续改传进来的对象；人点接受；权限收回（`rejectRevoked`）。
- 问题：
  1. `args` 是 Agent 传进来的对象引用。提交时 `detail` 已深拷贝给人看，`run` 执行时用的却是原引用。Agent 在页面里（window.katana，bridge.ts 注释承认同页面脚本不防）可以在提交之后、批准之前改 `action` 的字段，人批准的是快照，执行的是改过的。这违反了 gate.ts 开头和 proposals.ts 自己写的"确认前让用户看到输入"。路径涉及 `panels.exec`、`watchlist`、`alert`、`ledger.action`（开账户、加品种、写备注，ops.ts:578-583）。订单、补录批次走各自的服务端队列，不受这一条影响。
  2. 接受时不重新校验目标是否还是当时的样子：`exec` 的 `widgetId` 对应的面板可能已被人改成别的内容，`summary` 里写的是当时的面板名。目标没了会失败并记为 rejected，目标还在但内容变了则照常执行。
  3. `submit` 里 `[...items, item].slice(-MAX_PROPOSALS*2)` 会按条数截掉最老的项，不区分 pending：pending ≤ 50，但已处理的项累积到 100 条以上时最老的 pending 可能被截掉，`runners` 里还留着闭包，界面里不可见，也不会被处理。条件苛刻。
  4. `PendingQueueDialog.tsx:112-117` 的接受钮在订单类的 async `acceptPending` 飞行中不置灰；重复点击由服务端按 id 判重，**未核对**服务端是否确实幂等。
- 测试覆盖：pending-queue.test.ts:74（接受后才执行）、:177-:220（收回权限）；gate.test.ts 里试穿和先问。没有任何测试在提交后修改 args 再批准。
- 代价：数据（面板配置、自选、告警、台账账户元数据被改），钱间接（`ledger.action` 开账户）。
- 把握：7（引用共享是读代码确认的；实际被利用需要 Agent 同页面脚本）

### W5 图上委托线拖动改价（TradeOverlay + trade-lines + chart 包的 price-line drag）
- 位置：`src/panels/chart/TradeOverlay.tsx:169-230`（`onDrag`），`src/panels/chart/trade-lines.ts`（`dragging` 标志，`syncTradeLines`），`packages/chart/src/primitives/price-line.ts:51`、`:297-332`（start/move/end/cancel 四相位）
- 状态集合：线自己的 `origin`（拖动起点）、`entry.dragging`、`entry.spec`、标签条 `body` 的两种显示（数量文字 / 假设盈亏文字）、最后是服务回答前的"乐观价"。
- 事件：drag start/move/end/cancel；台账镜像更新（带来 `lineSignature` 变化触发 `sync`）；改单命令的回答。
- 问题：
  1. `onDrag` 只处理 `move` 和 `end`（TradeOverlay.tsx:181-196）。`cancel` 相位（Esc 或指针取消）不会把标签条 `body` 换回来，会停在"放在这个价会赚赔多少"的文字上，直到下一次签名变化；价格本身由图表包放回了起点。
  2. 松手后 `entry.dragging=false`，线停在新价上等服务回答。这期间任何 `lineSignature` 变化（回放里浮动盈亏每 250 毫秒变一次，持仓线的 body 变）触发 `sync`，`now.price !== spec.price && !dragging` 为真，线被放回旧价。此时命令还在飞，用户看到线弹回旧价，可能再拖一次，发出第二个改单。
  3. 失败回滚用闭包里的 `spec.price`（:197-199），多次拖动并发时，较早失败的回滚会覆盖较晚拖到的价，直到下一次签名变化才修正。
- 测试覆盖：e2e/dom-trading.spec.ts:366（交易所账户挂单线拖动改价、点叉撤单）、trade-lines.test.ts、trade-overlay.test.ts（读线规划，不读拖动相位）。没有测试覆盖 cancel 相位、松手后到回答前的 sync。
- 代价：钱（轻度：重复改单、界面显示的价与实际不一致）；多数是用户看到的。
- 把握：6

### W6 Agent 试穿（trial）：`trial` + `trialBase` + `trialHistories` + `heldBroadcasts` 四处状态
- 位置：`src/workspace/store.ts:193-208`（类型）、`:356-377`（`trialBase`、`trialHistories`、`heldBroadcasts`、`archived`）、`:439-453`（`commit`）、`:463-538`（`endTrial`、`leaveTrial`、`tryOn`）、`:540-572`（`acceptTrial`、`revertTrial`）；`src/shell/TrialBar.tsx`
- 状态集合：`trial === null`（没在试穿）、有 trial（同时存在 `trialBase` 与 `trialHistories`、`heldBroadcasts`）。用 `store.state.trial` 加三个闭包变量表达同一件事，靠 `endTrial` 同步清零。`tryOn` 里 `run()` 若抛异常，trial 已建立、`trialBase` 已设、`changes=0`，没有 try/finally，TrialBar 就停在"试穿中，改了 0 处"（需要 run 真的抛，ops 里目前都返回 ActionResult，所以是潜在问题）。
- 事件：Agent 的 ask 档写入、人点接受或还原、切走工作区、权限收回（`rejectRevoked`→`revertTrial`）、另一个窗口写存档（`receiveArchive`）。
- 问题：
  1. **用户自己在试穿期间的编辑被一并丢弃**。试穿期间 `commit` 用 `archived()` 把存档里那个工作区换回 `trialBase`（:370-379、:439-453）。用户拖面板、换品种、加图层，界面立刻显示，但写不进存档（`archiveStatus` 仍记 `'saved'`）。点"还原"整个工作区换回 `base`（:553-572），用户的编辑也没了；页面关闭同样丢。没有任何东西阻止或标记"这是用户改的，不是 Agent 改的"。
  2. 试穿中用户切到别的工作区（`leaveTrial`，:487-497）会还原，这一点测试覆盖了（gate.test.ts:400），但用户在**同一工作区**里的编辑没有测试。
  3. 试穿期间别的窗口通过联动发来的改动：`broadcast()` 对本工作区的外发被扣留（`heldBroadcasts`），接受时才发。反过来收到的联动照常改本地，进了不入存档的状态，同样会随还原丢失。
  4. 同一时间只有一个 Agent、一个工作区的试穿；其余 Agent 退回排队，这是显式设计，没问题。
- 测试覆盖：gate.test.ts:387-460（还原、切走、叠加、权限收回）、:534（三格一起试穿）；e2e/agent-trial.spec.ts 三条。
- 没有测试：试穿中用户编辑同一工作区；`run` 抛异常；试穿中收到别窗口联动。
- 代价：数据（用户布局编辑丢失，且没有提示）。
- 把握：7

### W7 台账 `exported` 标志：把"拿到了 JSON"当成"用户已有备份"
- 位置：`packages/ledger/src/ledger-store.ts:123`（`touch` 清零）、`:438`（`exportAll` 里设 `exported: true`）、`:487`（`reset` 用它放行）；`src/panels/ledger-tables/ResetDialog.tsx:45`（`safe = !hasData || status.exported`）、`:80`（「先导出」才走 `exportFile` 真下载）；`src/agent/ops.ts:572`（Agent 可调的 `ledger.export` 读）
- 状态集合：`exported` 一个布尔，隐含 {有未备份的改动、刚导出过}。它的含义是"自上次任何写入以来调用过 exportAll"。
- 事件：任何台账写入（置 false）；`exportAll` 被调用（置 true）；点重置。
- 问题：
  1. `exportAll` 在构造 JSON 时就置 true（ledger-store.ts:438），不论调用方是不是真的把文件交给了用户。Agent 的 `ledger.export`（`tradeRead` 权限，ops.ts:572）调一次，`exported` 就变 true，之后重置对话框走 `safe` 分支，写的是"已经导出过。重置会把它们全部清掉，之后可以用整库导入放回来"，不再提示"还没导出过"。用户实际没有任何备份文件。
  2. 即使是用户自己点导出，`downloadText` 触发下载后不知道用户是否保存成功（下载被拦截、被取消、写盘失败都不会回到这里）。
  3. 反方向：镜像账户（服务端网关）的更新也走 `touch`，会把 `exported` 清掉，用户刚导出完立刻又被提示"没导出过"。
- 测试覆盖：ledger-store.test.ts:698-703（导出后 `exported=true`）。没有测试覆盖"Agent 导出不应算数"。
- 代价：数据（整个交易台账被重置而没有备份）。
- 把握：8

### W8 存档状态 `archiveStatus`（saved / unsaved / invalid）：两种坏状态几乎看不见
- 位置：`src/workspace/store.ts:343-352`（初始）、`:439-453`（`commit`）、`:1883-1897`（`saveArchive`、`resetArchive`）；`src/shell/MainMenu.tsx:66-73`；`src/shell/WorkspaceManagerDialog.tsx:112`、`:154`；`src/workspace/model.ts:1252-1265`（`loadWorkspaceState`）
- 状态集合：`saved`、`unsaved`（写存储失败）、`invalid`（读不出或版本不对）。
- 事件：启动读存档；每次 `commit`；`receiveArchive`（无条件把状态写成 saved，store.ts:1190）；手动保存、重置。
- 问题：
  1. `unsaved`（`localStorage` 写满或被禁）在界面上**没有任何指示**。我 grep 了 `unsaved`：除了 ledger 的状态外，archiveStatus 的这一值只被 `WorkspaceManagerDialog` 当"不是 invalid"处理。用户继续编辑，关页面全部丢，没有提示。
  2. `invalid` 时只有主菜单图标上的一个小红点（MainMenu.tsx:73）。该状态下这次会话的全部编辑都在内存里（`commit` 在 invalid 时直接 `setState` 不 persist，:443-446），关页面就没了。按项目规则"存档版本变了直接换，不写迁移"，每次升版本所有人都会走到这个状态。
  3. `resetArchive` 把内存里的状态覆盖写进去（:1891-1896），原来读不出的那份原文不留备份，没有让用户先导出旧原文的步骤。
  4. `receiveArchive` 无条件置 `saved`（:1187），即便本窗口之前是 `unsaved`。
- 测试覆盖：gate.test.ts:412（invalid 时接受试穿不覆盖原存档）、windows.test.ts。没有测试覆盖 unsaved 的界面呈现。
- 代价：数据（布局、面板配置）。
- 把握：8

### W9 交易账户选择：全局偏好 + 静默回退
- 位置：`src/panels/kit/trade-accounts.ts:13`（`pickTradeAccount`），`src/panels/dom/use-dom-trading.ts:62-65`，`src/panels/order-ticket/OrderTicketBody.tsx`（账户 Select）；偏好 `prefs.tradeAccount`
- 状态集合：偏好里的 `tradeAccount`（字符串，可能指向已断开的账户）与实际生效的 `choices[0]`；"选了的账户"和"生效的账户"是两个值，靠 `pickTradeAccount` 临时合成。
- 事件：账户通道连接或断开、用户在下单面板或盘口里切账户（一个全局偏好，所有面板共用）。
- 问题：
  1. 选中的账户断了或被归档，`pickTradeAccount` 悄悄退回第一个可用账户，盘口点价和下单面板随即换了下单账户，没有任何提示。账户 Select 只在 `choices.length > 1` 时才显示（DomTradeBar.tsx:61），一键交易下没有确认框。
  2. 下单面板与盘口共用同一个偏好，在一个面板里切账户会同时改另一个面板的下单目标。
- 测试覆盖：order-ticket.spec.ts、okx-trading-ui.spec.ts、exchange-accounts.spec.ts 里有账户选择的正常路径；没有"选中账户断开后回退"。
- 代价：钱（下到另一个账户里，两者可能分别是 OKX 模拟盘和 QMT）。
- 把握：6

### W10 价格告警：`active` 同时代表"已布防"和"正在被盯"
- 位置：`src/workspace/alert-monitor.ts:60-92`（`sync`）、`:94-103`；`src/main.tsx:105-125`（Web Locks 选一个标签页判断）；`src/panels/alerts/AlertsBody.tsx:328`
- 状态集合：告警的 `status`（active / 触发 / 停止）是存档里的显式值；"有没有 watch 订上"只存在于 `watches` 这个 Map 里，不在状态里，也没有出口。
- 事件：告警增删、连接变化、服务数据源清单到达、行情到达、1 秒定时。
- 问题：
  1. 数据源没连接，或 `liveSourceFor` 返回 null（:78-79），或 `subscribeTrades` 抛异常被 `catch {}` 吞掉（:94-97，注释说"watch 留着"），这个品种就不被盯，但告警在界面上仍是 `active`（带铃铛）。用户以为在盯，实际没有。没有任何"未盯上"的标记，只有一句"只在页面开着时判断"的说明。
  2. 多标签页由 Web Locks 选一个判断（main.tsx）。拿着锁的标签页如果在后台被节流或冻结，1 秒定时和行情回调会变慢或停，其他标签页因为锁被占着不接手。**未验证**浏览器对冻结页持锁的行为，这条是推断。
  3. 没有 Web Locks 的环境每个标签页各判各的，同一个触发可能被重复记（`recordAlerts` 以 id 去重的程度，**未核对**）。
- 测试覆盖：alert-monitor.test.ts（172 行）覆盖订阅同步和触发；e2e/alerts.spec.ts。没有"断开后告警仍显示生效"的断言。
- 代价：用户看到的（漏报警），间接是钱。
- 把握：6（1 是读码确认的；2 是推断）

### W11 回放：两个模块级全局（回放时钟 + 回放模式）绑定到一个面板 id，没有随面板销毁
- 位置：`src/panels/kit/replay-mode.ts:25-44`（`current` 全局）、`src/connections/replay.ts:51`、`:130`（`setReplay` 全局）、`src/panels/chart/replay-session.ts:101-122`（`exitReplay`、`jumpToRealtime`）、`src/panels/chart/ReplayBar.tsx:61-95`、`src/panels/chart/ReplayTool.tsx:24-26`、`src/panels/kit/start-replay.ts:18-20`
- 状态集合：{模式（owner，pick，scope，step，speed）} × {回放时钟（owner，playing，rev）} × {工作区里存的 replaySession} × {回放账户（execution）}。四处独立。模式和回放时钟之间的合法组合（比如"有回放没有模式"）靠 `exitReplay`、`jumpToRealtime`、`beginReplay`、`cancelPick` 这几个函数手动维持。
- 事件：回放钮、选起点、播放、退出、跳回实时；**没有**面板卸载、关闭、替换、切走工作区的事件。
- 问题：
  1. 控制条只渲染在 owner 图表里（ReplayBar.tsx:60-62）。owner 图表被关、被替换成别的面板、或所在工作区被切走，`currentMode()` 和 `currentReplay()` 仍留在模块变量里，我 grep 了 `exitReplay|jumpToRealtime|setReplay(`，只有 ReplayBar 的按钮、ReplayTool 切换和面板内部流程调用，没有任何卸载清理。
  2. 此后所有别的图表的回放钮灰着（"另一张图正在回放"，ReplayTool.tsx:24），`startReplayFromPanel` 见到 `running` 直接返回成功什么也不做（start-replay.ts:16）。要刷新页面才能恢复。
  3. scope 为"全部图表"时，盘口、成交带这类不带 panelId 的面板仍跟着回放走（`replayFollows(replay)` 无 panelId 时 scope==='all' 就跟，replay.ts:51），没有地方能停它。
  4. 绑着回放账户时，账户的挂单继续存在，回放时钟继续走。
- 测试覆盖：e2e/bar-replay.spec.ts（20 多条，覆盖进入、播放、退出继续、跳回实时、全部图表、模板）；replay-trading-session.test.ts。没有"owner 面板消失"这条。
- 代价：用户看到的（回放无法停止或开始，行情被锁在历史时刻）。
- 把握：6

### W12 Alice 会话：轮询状态 + 发送 + 响应请求卡
- 位置：`src/panels/alice-session/use-alice-session.ts:36-122`（`latest` ref、`accept`、`poll`、`run`）；`AliceSessionBody.tsx:62-70`（`start`）；`RequestCard.tsx:49-60`（`answered` 乐观标记）；`ChatThread.tsx:44-52`
- 状态集合：`state{key,snapshot,missing,error}`、`latest`（ref，不带 key）、`opening`、`answered/skipped/chosen`（RequestCard）、轮询定时器、"有无会话"。
- 问题：
  1. `latest` 这个 ref 不带会话 key，`accept(at, next)` 也没校验 `at` 是不是当前会话（:48-53）。`send/stop/respond` 里的 `run` 用调用那一刻闭包里的 `key`，完成时 `accept(key, ...)` 照样写 `latest.current = next`。在会话 A 发消息、响应回来之前切到会话 B（或"新对话"），A 的快照会写进 B 的 `latest`；B 的轮询随后用 A 的 `revision` 作为 since 去拉（:66），并拒收 revision 更小的 B 快照（:49）。B 的对话看起来卡住。
  2. 没有会话时发第一句话（`start`，AliceSessionBody.tsx:62-70）：`busy` 在无会话时恒为 false（`isRunning: busy`），两次回车发两次 `client.start`，开出两个会话，第二个覆盖面板的 `session` 设置，第一个成了孤儿，Agent 那边两个都在跑。
  3. 轮询是串行 `await client.read(...)` 再 `setTimeout`，`client.read/prompt/respond/abort` 都没有 AbortSignal 或超时（connections/alice.ts 里只有 probe、inbox、reportFiles 接了 signal）。一个挂住的请求会让轮询永远不再触发，界面不报错也不更新；`send` 的 Promise 也永远 pending。
  4. RequestCard 的 `answered` 是乐观标记，失败才撤回（:49-56）；响应其实到了服务但返回超时的话，撤回后用户看到旧问题再答一次。权限请求卡的"允许"是批准流程，**重复回答的服务端语义未核对**。
- 测试覆盖：chat-items.test.ts、chat-messages.test.ts、RequestCard.test.tsx 测纯逻辑和卡片；e2e/alice-session.spec.ts 有 13 条（含新对话重置、等快照、权限不抢焦点）。**`useAliceSession` 本身没有单测**，e2e 不覆盖切会话与飞行中的请求。
- 代价：用户看到的（对话卡住、重复会话）；若 Agent 对重复首句各自执行，会重复做事。
- 把握：6

### W13 连接列表同步（connection-sync.ts）：`pending` / `failed` / `reasons` / `queue` / `wasConnected` / `alive` 六个变量
- 位置：`src/workspace/connection-sync.ts:50-142`；`src/workspace/store.ts:1678`（`setConnectionSender`）、`changeConnections`（:520 附近）
- 状态集合：{服务断开 / 连上空闲 / 有 N 个请求在途 / 有失败待回滚} × {sender 有或无}，其中"sender 有无"由 `refresh` 设置、`onService` 清除，不是在状态转移表里。
- 事件：服务状态变化、窗口 focus、连接窗里的动作、请求回答。
- 问题：
  1. 重连时 `refresh()` 在 `pending > 0` 时直接 return（:107）；`controller.setConnectionSender(send)` 只在 `refresh` 里调。在断线时在途的请求会失败，`finish` 之后只做 `receiveConnections`，不重设 sender。界面显示服务已连上，而连接窗的动作回"没有连上本机服务"，直到下一次窗口 focus 才恢复（窗口一直在前台就不会有 focus 事件）。
  2. 服务断线时 `receiveConnections([])` 把界面列表清空（:122），而在途请求的失败通知文案是"已恢复成本机服务里的样子"（:60），此时实际是空列表，文案不符。
  3. 添加连接时先把密钥存进 vault，再 `connectionAction({type:'add'})`（ConnectionForm.tsx:140-155）。后者因为 sender 为 null 失败时，密钥已存、连接没加上，形成孤儿密钥，且表单上 `setSecrets(EMPTY)` 之后无法重试。
- 测试覆盖：connection-sync.test.ts 3 条（连上读列表、按序发送并以服务回答为准、抛异常回滚）。没有"在途时断线重连"。
- 代价：用户看到的。
- 把握：5（1 是读 `refresh` 的早退推出的，没有按序列复现）

### W14 面板拖拽停靠（WorkspaceCanvas）：`pointerDrag` ref + `dropTarget` state + `suppressClick` ref
- 位置：`src/workspace/WorkspaceCanvas.tsx:295-299`、`:413-482`
- 状态集合：pointerDrag（空 / 按下未动 / 已动）、dropTarget、suppressClick；三者分在 ref 和 state。
- 问题：
  1. `suppressClick.current = true` 在 `pointerup` 时只要拖动过就置位（:454），预期后面紧跟的 click 会清掉它（:477-479）。拖动后停靠把源格子合并掉时，源格子的 DOM 被卸载，捕获指针的元素没了，click 可能不会发到任何 `onClickCapture`，标志留着，吞掉下一次在任意格子里的点击。**未在浏览器里验证 click 是否真不发**，这条是按指针捕获语义推断。
  2. 没有 Esc 取消拖动，只能松在空白处（target 为 null）取消。
  3. 拖动期间 Agent 或别的窗口改了布局，`drag.source.index/paneId` 是旧值，`dockWidget` 内部是否校验，我没读到（**未核对**）。
  4. `useCloseConfirm` 的 `run` 闭包捕获了点击那一刻的 `index`（WorkspaceCanvas.tsx:348-354）。确认框打开期间若布局被 Agent 改动，确认后关掉的是同一个索引上的另一个面板。
- 测试覆盖：PaneFrame.test.tsx、split-tree.test.ts、e2e/layout-presets.spec.ts、close-confirm.spec.ts；未发现覆盖拖放停靠后的第一次点击的测试。
- 代价：用户看到的；4 是可能关错面板（面板配置丢失）。
- 把握：5

### W15 关工作区标签后的路由：不先抢锁就改路由（App.tsx closeTab 与 my-stuff 的做法不一致）
- 位置：`src/shell/App.tsx:149-157`（`closeTab`），对照 `src/shell/my-stuff.ts:130-165`（`removeWorkspaceFromMine`，注释写明"先 claim 再 go 再删"）；`src/workspace/store.ts:1294-1307`（`removeWorkspace`）；`src/router.tsx:63-66`
- 状态集合：存档里的 `activeWorkspaceId`、路由里的 `workspaceId`、本窗口持有的锁集合，三者要一致；`removeWorkspace` 改了第一个，`navigate` 才改第二个，第三个没拿。
- 问题：关当前标签时，`removeWorkspace` 先把 `activeWorkspaceId` 指向邻居（`closeWorkspace` 的规则），再 `navigate`，由路由 `beforeLoad` 去 `claimWorkspace`。邻居在另一个窗口开着时，当前窗口落到"这个工作区已在另一个窗口打开"页面，且存档里的"最近切到"已指向被占的那个。可以点按钮恢复，但页面没有顶栏。`my-stuff.ts` 已经为同一问题写了先 claim 的版本，`closeTab` 没用它。
- 测试覆盖：multi-window.spec.ts:206-281 覆盖了占用页和菜单标记；没有"关当前标签、邻居被别的窗口占着"。
- 代价：用户看到的。
- 把握：7

---

### 跨条目的共同模式

1. **取消语义缺失**：手势类的 up / cancel / leave / Esc / blur 常常被合并或遗漏。典型是 PaintSurface 把 `pointercancel` 接到 `onUp`，盘口没有 Esc，价线拖动 cancel 相位不还原标签，面板停靠没有 Esc。同一个仓库里 SplitBranch 和 DataTable 做对了，说明缺的是共享的"手势"抽象，不是知识。
2. **异步命令没有 in-flight 状态**：下单、改单、撤单、批准、连接动作发出后，界面状态只靠 Promise 闭包。有的地方手写了 `busy`（ChartTradeBar、OrderTicketBody），盘口、待确认队列、Alice 首句没有。cid 只保护"断线重发"，不保护"界面连点"。
3. **批准的和执行的不是同一份数据**：提案的 `detail` 是快照而闭包持引用；确认框、`typed` 数量、账户选择都存在"显示的"和"实际用的"分离的可能。
4. **一个布尔承担两种含义**：`exported`（拿到 JSON / 用户有备份）、告警 `active`（布防 / 正被盯）、`archiveStatus` 的 `saved`（`receiveArchive` 无条件置位）。
5. **全局单例绑面板 id，却没有生命周期**：回放模式 + 回放时钟（owner 面板销毁不清）。
6. **"坏状态"没有出口提示**：`unsaved`、`invalid`、告警未盯上、连接 sender 丢失，都没有主动的界面呈现。
7. **测试偏向顺路径**：e2e 很多，但都是"做一遍正确操作"；转移表里的 cancel、重入、卸载、断线时进行中这几列基本是空的。`useAliceSession`、`useDomTrading`、`connection-sync` 的重连、`WorkspaceCanvas` 的停靠拖动几乎没有直接的单测。
8. **闭包捕获索引或引用**：`closing.request` 的 `run`、提案的 `args`、`gate` 的 `externalRead`（只进不出，设计如此，不算问题）。

### 未读或只读了一部分的地方
- chart 的绘图工具状态（在 chart 包）、`ChartBody.tsx`（1655 行）大部分、journal / trip 复盘、heatmap、ticker-tape、tape 等：未读，不在此报告范围内给结论。
- 执行客户端（`src/execution/client.ts`）和服务端的幂等：只读了 `command` 和 cid 重发部分。
- `hotkeys/` 的录制逻辑依赖外部库 `HotkeyRecorder`，我只看了页面一侧，未发现问题，不单列。

## 第 4 部分：图表、回放、指标脚本、本地仓库、簿重建（R）


范围：packages/chart、src/time、回放（src/connections/replay.ts、src/panels/chart/replay-*、src/panels/kit/replay-mode.ts）、
src/analysis/script、packages/service/src/warehouse、packages/market 的重采样与订阅、订单簿重建（顺带读了
packages/service/src/exchanges/binance|okx 的 book 代码，因为簿重建的实体在那里，可能与别的代理重叠）。
全部读过源码；运行时没有跑，所有「事件序列」是读代码推出来的，不是复现出来的。把握程度已按此折算。

按代价从高到低。代价档：钱 > 数据（画出错的盘口/K 线/指标）> 用户看到的 > 只是代码乱。
本范围里没有直接下真单的路径（回放账户是模拟账户），所以没有「钱」一档。

---

### R1 指标脚本结果缓存按「脚本+参数」而不是按「脚本+参数+数据」(Entry 状态)

- 位置：src/analysis/script/study.ts:23-36（Entry）、:42（entries）、:469-481（entryFor）、:523-531（compute）、:432-451（start 的回调）、:487-505（draw）
- 状态集合：Entry 里 key / firstTime / columns / output / error / running / queued 七个字段，没有显式状态。实际合法状态：
  空闲无结果、运行中（running）、运行中且有排队（running+queued）、有结果、出错（error）。「有结果但数据已换」靠 draw() 里 `firstTime` 比较推断。
- 事件：图表每次 compute(bars)；Worker 交回结果；脚本/参数改动。
- 转移位置：compute 判 key/running/queued（:523-531）、start（:432）、结果回调（:436-451）、draw 的 firstTime 判断（:488）。
- 问题：
  a. Entry 的键是 `脚本文本 + 参数值`，不含品种/图。两张图用同一份脚本、同参数、不同品种（例如 BTC 与 ETH 的日线，初始各取 500 根，
     `bars[0].time` 常常相同）时共用一个 Entry。draw() 只比 `firstTime`，不比根数/品种，于是 A 图可能画出 B 图品种算出的列（按下标对齐，数值是错的）。
  b. 同时两张图各自 compute：A 的结果回来 → 通知 → B 重算发现 key 不同 → 启动 B；B 的结果回来 → 通知 → A 重算发现 key 不同 → 启动 A……
     只要两张图都挂着，实时每来一次 K 线更新（最后一根在跳，key 含最后一根价量）就会乒乓。Worker 持续被占，别的脚本排队。
  c. 出错后「不再重跑」(:526)，但结果回调里 `queued` 分支(:442-444) 只比 barsKey、不看 error，所以出错那一轮若有排队数据，会再启动一次同一份已知会出错的脚本（超时脚本就是再等 2 秒再杀 Worker）。
- 现有测试：study.test.ts（800 行）、study-rerun.test.ts 覆盖改颜色不重跑、对象、参数分份。没有「两张图不同数据共用一个脚本」的用例，没有 error+queued 的用例。
- 代价：数据（指标画在错的品种上，没有任何提示）。
- 把握：6。a、c 是读代码直接确认的；b 的乒乓依赖引擎收到通知后会重新 compute（subscribeScriptOutputs → api.refreshStudies，LiveChart.tsx:446-451，已读），没有跑过。

### R2 指标 Worker 的超时/终止会误伤排队中的无辜脚本，并把错误永久化

- 位置：src/analysis/script/client.ts:20-50；src/analysis/script/study.ts:526（`entry.error !== null` 永不重跑）、:445-447
- 状态集合：worker（null/活）、pending Map（每个请求 timer 为 null=排队中或未开始 / 非 null=已 started）、全局 next。「排队」与「在跑」只靠 timer 是否为 null 区分。
- 事件：started 消息 / result / error / 2 秒定时器 / worker.onerror。
- 转移位置：onmessage（client.ts:36-41）、kill（:25-30）、created.onerror（:42）。
- 问题：Worker 是单线程，多个脚本的 run 请求排在它的消息队列里。脚本 A 死循环 → 2 秒后 kill()，`for (const id of pending.keys()) settle(id, {ok:false, error})`
  把所有 pending（包括根本没开始跑、排在 A 后面的脚本 B、C）都按「timeout: ran over 2000 ms」失败。study.ts 把这个错误写进 B 的 Entry.error，之后 B 永远不再重跑
  （注释说「改了脚本或参数就是新的一份」）。结果：一个坏脚本让同时在图上的所有好脚本显示超时错误，需要用户改脚本/参数/刷新才能恢复。
  onerror（Worker 崩溃）同样一网打尽。
- 现有测试：engine.test.ts 测 Worker 内引擎；client.ts 没有测试文件；没有测杀 Worker 的传播。
- 代价：用户看到的（好指标消失并报错），不会画错数。
- 把握：7。

### R3 attachDatafeed：初次加载 / 实时合并 / 重取 / 翻页 / loadUntil 共用 pending、busy、status 标志

- 位置：packages/chart/src/data/datafeed.ts:212-436（pending :224；busy/hold :229-241；resetting :348；status :220；loadBack :378；pageLeft :278；follow :291）
- 状态集合：status.state（loading/ready/empty/error）× loadingHistory × exhausted × live；pending（[] 排队 / null 直通）；busy（Promise|null）；resetting 计数；detached；firstTime/reached/count。
  真正的「阶段」（加载中、就绪、重取中、补历史中、空、出错）是这些标志的组合推出来的。
- 事件：getBars 返回、实时 bar、onResetCacheNeeded、可见范围事件（翻页/跟随）、loadUntil 调用、detach。
- 转移位置：initialLoad .then/.catch（:323-342）、resetData（:349-375）、pageLeft（:278-288）、follow/followOlder（:291-310）、loadBack（:378-417）、loadUntil（:419-425）。
- 问题（逐条，都是读代码得出）：
  a. 重取与补历史互不知情。resetData 不看 busy，也不取消在途的 loadOlder / loadBack。事件序列：翻页请求 loadOlder 发出（`end = firstTime-1`，旧 firstTime=F0）→
     数据源报「补不全」→ resetData 取最新 max(initial,count) 根并 setData（断线期间多出了新柱，新的第一根 F1 > F0）→ 旧的翻页响应回来，prependData 把 `< F0`
     的旧页接到新数据左边。结果 [F0, F1) 之间缺一段，两段数据直接相邻，图上画成连续的蜡烛。prependBars 只按 `time < first` 过滤，没有连续性检查。loadBack 的 finally（:404-413）同理。
  b. 初次加载失败：state='error'，但 `pending` 仍是 `[]`（只有成功路径把它置 null，:328）。订阅没有取消，之后每根实时 bar 都 `pending.push`（:270），永不显示、永不释放：无上限增长的内存，
     且没有任何重试转移（error 是终态，只能 detach）。resetData 在非 ready 时直接 return（:353），也不会救。
  c. 初次加载为空：state='empty'、pending=null，之后实时柱走 `series.update` 直接进图，但 status 一直是 empty（只有 resetData 的路径不会把它改成 ready）。宿主若按 state 显示「无数据」空态，会盖住正在跳的行情。
  d. resetData 不重置 `exhausted`、`loadingHistory`、`message`：先前翻到头（exhausted=true）再重取后，往左再也不翻页；message 一旦写了错误文字，成功后也不清（:373 只在失败时写）。
  e. 多次 loadUntil 并发靠「同步直到 hold」的微任务顺序保证互斥（:420-424），能工作但脆弱；pageLeft 与 follow 用 `status.loadingHistory` 作互斥，loadBack 在 `report` 里同步置位，
     所以目前没有可复现的漏洞，只是缺少显式状态。
- 现有测试：datafeed.test.ts 覆盖初次/翻页/重复事件/加载期实时/empty+error/loadUntil 各分支/加上序列/detach/重取三例（补齐、排队、失败保留）。
  没有：重取×翻页、重取×loadUntil、error 后实时柱、empty 后实时柱与状态、重取后 exhausted。
- 代价：数据（历史里缺一段而无提示）+ 内存 + 用户看到的（卡在 error/empty）。
- 把握：a 6；b 8；c 7；d 7。整体 7。

### R4 币安订单簿对齐：失败后的重试靠「缓冲溢出」触发，且 U 本位空缓冲时会空转重取

- 位置：packages/service/src/exchanges/binance/depth.ts:106-190（align、listener）；book-sync.ts:84-217（状态机本体）
- 状态集合：book-sync 内部 `synced`+`first`+`buffer`（未同步缓冲 / 已同步等第一个事件 / 实时）；depth.ts 外层 `round`、`live`、subscribers、REST 在途。
  book-sync.ts 本身是纯函数式、返回 Step 的显式状态机，写得好；问题在外壳。
- 事件：流事件、REST 快照、up/down、重订阅者。
- 转移位置：align（depth.ts:106）、listener.message（:152）、up/down（:164-171）。
- 问题：
  a. align 失败（REST 抛错或重试 5 次都比缓冲旧）只写一次 status(false)，没有定时重试。唯一的重试路径是：流事件继续进缓冲，`sync.buffered() > 5000`（:158）→ 再 align。
     @depth@100ms 约每秒 10 个事件，等于隐藏的约 8 分钟「定时器」，按事件计数而不是按时间。静默行情品种更久。这段时间簿是空的/过期的，只有一条状态文字。
  b. U 本位快照在缓冲为空时被接受（book-sync.ts:139 的检查是 `earliest && ...`，缓冲空就直接 synced+first=true）。此后第一个事件按期货规则要求 `U ≤ 快照id ≤ u`（check，:111-113），
     而快照之后的新事件天然 `U > id`，判为 gap → resync → 再取快照（权重 20/次）。行情清淡的合约上，快照回来时缓冲里没有事件就会循环，直到碰巧缓冲里有跨过快照 id 的事件。
  c. gap/down 时订阅者只收到 status(false)，不收清空；旧簿一直显示到新的 snapshot:true 到。注释说「不会留下旧簿的残影」，只对「新整本到来之后」成立，空窗期是有残影的（带离线状态）。
  d. 后来的订阅者在会话未对齐也不 live 时什么都收不到（add，:193-199），没有状态回调。
  e. OKX 版（okx/depth.ts）：`awaiting` 布尔 + 定时器 + failures，丢包/校验和失败用指数退避重订，设计更完整；已知缺口：push.kind==='error'（被拒绝）后 awaiting 仍是 true，没有任何后续转移；
     link 'down' 时没有取消已排的重订定时器（timer 触发时对断着的连接 resubscribe，行为取决于 stream）。
- 现有测试：book-sync.test.ts 覆盖现货/期货的缓冲→快照→丢旧→接上/跨不过、gap、真实样本。depth.test.ts 覆盖对齐、gap 重取、快照比缓冲旧、重连、取不到快照、共享会话。
  没有：缓冲溢出（MAX_BUFFERED_EVENTS）、对齐失败后的恢复、期货空缓冲快照。
- 代价：数据（盘口过期或消失）；不会画出错的簿（序号校验是严格的）。
- 把握：a 7；b 6（依赖真实交易所的事件节奏，没有实测）；整体 6。

### R5 绘图层：工具 / 落点 / 测量 / 拖动 / 框选 / 表格编辑状态散在十几个 let

- 位置：packages/chart/src/primitives/drawings.ts:159-191（状态）、:297-372（placeNew/placementClick）、:530-580（dragFor）、:790-880（setTool/setDrawings/setHidden/click/cancel）
- 状态集合：spec、pending、sticky、measuring、measure(id)、handleDrag、marquee、selected、hovered、tableUi、hidden、locked、shift、ctrl。
  实际模式：空闲、悬停、落点中（spec+pending）、Shift 测量落点中（spec+measuring+pending）、测量已出（measure）、拖锚点/整体拖/复制拖、框选、表格单元格编辑。
- 事件：宿主 setTool / setDrawings / setHidden / setLocked、click、doubleClick、hitTest、拖动 move/end/cancel、Esc。
- 转移位置：上面各函数；setTool(:802)、setDrawings(:820)、setHidden(:849)、click(:862)、cancel(:910)。
- 问题：
  a. setTool 重置 measuring/spec/pending，但不清 `measure`（:802-811）。事件序列：Shift 单击测量并点第二下（measure 已出）→ 用户从工具栏选「趋势线」→ 点图。click() 先判
     `if (measure)`（:863）收掉测量并 return true，这一击被吞，没有落点。用户要点两下才开始画。
  b. setDrawings（同步绘图、存档回放）清 measuring/measure 却不清 spec/pending（:820-829）。Shift 测量落了第一点（spec=date-and-price-range，pending=[p0]，measuring=true）时来一次同步，
     measuring 变 false 但 spec/pending 还在：第二击会走正常 add，临时测量变成真正存档的「日期价格区间」图形。
  c. setHidden(true) 清 spec/pending（:849-858），不清 measuring/measure/sticky。
  d. 拖动句柄的善后全靠调用方：interaction.ts 的 pointerdown 直接 `drag = {...}` 覆盖旧 drag（:261-327），不调用旧 handle 的 end/cancel。
     图形已被 replace() 挪动（不触发 onChange），松手提交没发生 → 屏幕上移了位置而存档没变，且 handleDrag 卡在 true（磁吸判断被影响，:232）。触发需要拖动中再按另一个键/指针，不常见。
  e. Esc 取消拖动（interaction.ts:419-423）置 drag=null 但没释放指针捕获，也没清 `press`，随后的 click 事件（press.moved 仍可能为 false）会照常发给 host.click。
- 现有测试：drawings.test.ts 覆盖测量（开始、结束、Esc、Shift 点图形）、Shift/Ctrl 修饰、选择等。没有：测量后换工具、测量中 setDrawings、setHidden 与测量、拖动被覆盖。
  e2e：chart-drawings、multi-select、drawing-sync 等，未读。
- 代价：用户看到的（吞一击、多出不想要的图形）；d 可能造成存档与屏幕不一致。
- 把握：a 7；b 5；d 5；e 4。

### R6 回放：模式 / 时钟 / 工作区会话 / 回放账户 / 服务端时钟，五处手工同步

- 位置：src/panels/kit/replay-mode.ts（模式）、src/connections/replay.ts（时钟，主线程+2 个 Worker 各一份）、src/panels/chart/replay-session.ts（全部转移）、
  src/main.tsx:166-173（转发给 Worker）、src/connections/service-sources.ts:203-226（同步给服务）、host.execution 的回放账户、工作区 replaySession
- 状态集合：mode(null / pick=true 选起点 / 回放中) × replay(null / 暂停 / 播放 / 已追上，追上是推出来的，playing 仍为 true) × 会话存档(有/无) × 回放账户(无/运行/暂停/已结束) × 服务端 sent{session,rev}。
- 事件：进入、选起点、播放/暂停/单步/变速/改周期/换范围、退出、跳回实时、继续、开模板。
- 转移位置：replay-session.ts 的 enterReplay/exitReplay/jumpToRealtime/beginReplay/pickAgain/cancelPick/chooseScope/restoreReplay；
  kit/start-replay.ts；LiveChart.tsx:418-425（清「未来」的 layout effect）。
- 问题：
  a. 同步给服务的失败不重试：syncReplay 的 `.catch` 只把 sent 置 null（service-sources.ts:216-218），下一次要等回放再变一次或链路 up。
     服务那边的撮合、风控日界线按它的回放时钟走（注释写明）。一次瞬时失败就让浏览器和服务各走各的时钟，直到用户下次点播放/暂停。endReplay 失败也静默丢弃。
  b. jumpToRealtime：`void finishReplayAccount()` 异步不等，立刻 setReplay(null)/setMode(null)（replay-session.ts:116-122）。结束失败时账户留在「回放中」而时钟已没了，没有补偿；
     exitReplay 根本不碰账户，靠别处观察 replay 变 null 去暂停（我没找到观察者，待核对 src/execution 与 panels/replay-trading）。
  c. exitReplay 只在 `replay.owner === ctx.instance.id` 时存会话，但无条件 setReplay(null)/setMode(null)（:101-110）：非 owner 调用会清掉别人的回放且不存会话。UI 上被「另一张图正在回放」置灰挡住，
     但 enterReplay、快捷键(ChartBody.tsx:1198)、面板入口(start-replay.ts) 各自守各自的，没有统一的转移拦截。
  d. 防「看到未来」(#440) 靠 layout effect 清空主序列（LiveChart.tsx:418-425），而旧连接的实时订阅到下一个 passive effect 的 cleanup 才断开（:431-444）。两者之间若来一根实时 bar，
     会在回放图上出现一根「未来」柱，直到新连接的 setData。窗口很短，取决于 React 的 effect 刷新时机，我没有复现。
  e. 「已追上」是推导状态（caughtUp），playing 保持 true；速度档/步长/session 的合法组合靠约定。
  f. 状态分为主线程、画图 Worker、订单流 Worker 三份副本，rev 只在同一 session 内单调（replay.ts 注释），初始只给 flowWorker 发了 currentReplay（main.tsx:167），paintWorker 靠页面启动时无回放这一前提。
- 现有测试：replay.test.ts、replay-trading-session.test.ts、replay-coverage.test.ts、start-replay.test.ts、connections/replay.test.ts；e2e bar-replay.spec.ts、replay-trading.spec.ts。未读 e2e 细节。
  没有读到：服务同步失败、jumpToRealtime 失败、非 owner 退出。
- 代价：数据（回放账户的撮合时钟与图错位；模拟账户，不是真钱）+ 用户看到的。
- 把握：a 7；b 5；c 5；d 4；其余 5。

### R7 go-to（转到日期 / 区间 / 区间快捷键 / 焦点）：模块级 Map + 定时器拼出的协调器

- 位置：src/panels/chart/go-to.ts:35-184（notes、noteTimers、epochs、histories、waiting+5s 定时器、readySymbols、focusing+15s 定时器、leftEdges）
- 状态集合：每张图 id 对应 8 个独立的 Map 项，没有统一的「这张图正在做什么」。
- 事件：goToTime / showCustomRange / showPreset / showSymbolRange / 连接 ready / 连接断开 / 定时器到期。
- 转移位置：connectChart（:113-146）、take/wait（:75-91）、flushFocus（:166-179）、各入口的 begin(epoch)+stale 检查。
- 问题：
  a. `take(id, frame)` 在新连接**建立时**就把等待的区间取走并删除（:121），而不是等到它 ready。新连接若 error（数据源没有这个周期），区间静默丢掉，没有提示。
  b. 面板关闭或图销毁时 epochs、notes、readySymbols、leftEdges 等条目不清理（只有 histories、readySymbols 在 detach 时删），长期开关面板会累积；
     定时器 noteTimers/waiting/focusing 到期会回调已销毁的图 id（setViewNote 对不存在的图只改 Map，无害）。
  c. rangePreset/goToTime 在 `await loadBack` 之后靠 `stale(epoch)` 与 `liveCharts.get(id) !== chart` 丢弃过期结果，这一点做对了；loadBack 的 gone 检查依赖 histories Map 的对象身份。
- 现有测试：go-to-date.test.ts 测纯逻辑；go-to.ts 本身（Map 协调）我没找到单测，仅间接靠 e2e。
- 代价：用户看到的（视图没跳到要的位置，没有解释）。
- 把握：5。

### R8 非时间柱（逐笔建柱）：building → bars → older* → done/error 的阶段 + 队列

- 位置：src/panels/kit/trade-series.ts:62-255；src/panels/chart/trade-feed.ts:46-110；src/panels/kit/flow-client.ts:26-47
- 状态集合：`queue`（数组=今天还在建，实时先排队 / null=已建完直通）、`edge`（历史取到的最后一毫秒+该毫秒的 id）、signal、`today` 计数（trade-feed 里）、status。阶段由 queue 与 emit 的事件序列隐含。
- 事件：历史窗口返回、实时批、trim、关闭、Worker 消息。
- 转移位置：openTradeSeries 订阅回调（:107-128）、load（:131-200）、主异步流程（:201-249）；trade-feed 的 switch（:63-100）。
- 问题：
  a. 实时成交过量时 `today.trim(limit/2)` 后重发整份 `bars`（:116-118），trade-feed 对 'bars' 做 `series.setData`，会把已经 prepend 的「更早几天」整个冲掉，且 worker 不会再发 older。仅当一天超过 MAX_BARS_PER_DAY（20000）根时发生。
  b. 订阅回调里 `queue.push(...batch)` 对大批量有参数个数上限风险，加载期间无上限堆积（今天的柱建几秒到几十秒）。
  c. flow-client 对 Worker 崩溃没有回调：listeners 永远等，图停在 loading/building，无错误（logging 只记日志）。paint-client 同样。
  d. 去重的 `edge` 只防重叠；数据源历史比实时晚到（历史最后一毫秒早于排队里的真实成交）时，排队里时间 ≤ edge.time 的会被丢（:84），丢多少取决于数据源延迟，未验证。
  e. error 与 done 都是终态，无重试（今天的柱建不出来，要用户换设置/重开）。
- 现有测试：trade-series 的测试我没逐个读（panels/kit 下有 bar-flow.test.ts，未见 trade-series.test.ts，待核对）；packages/chart 的 trade-bars.test.ts 测纯建柱。
- 代价：数据（旧天消失）、用户看到的（永远在加载）。
- 把握：a 6；c 7（读 flow-client/paint-client 无错误通道）；其余 4。

### R9 画图 Worker 的调度器：一个 draw 抛错就让同帧其余脏面板失去重画

- 位置：src/panels/kit/paint-scheduler.ts:80-93（run）；src/panels/kit/paint-host.ts:112-118（draw 无 try/catch）；:73-110（mount 里 factory 抛错无回报）
- 状态集合：pending（是否已挂帧）、每个 job 的 dirty/visible。
- 事件：invalidate、帧回调。
- 问题：run() 先 `pending=false`，再遍历 jobs，`job.dirty=false` 后 `job.draw()`。draw 抛异常 → 异常冒出 rAF 回调，同一帧里后面还脏的 job 保持 dirty=true 但没有再挂帧
  （schedule 只在 invalidate/setVisible 时调用）。这些面板停在旧画面，直到它们各自下一次被标脏（静态面板可能永远不会，如盘口/磁带在没有新数据时）。
  mount 时 painter 工厂抛错同理：Worker 里 onmessage 抛，面板永远 loading，只有日志。
- 现有测试：paint-scheduler.test.ts、paint-host.test.ts、paint-client.test.ts（未读细节）。没有读到 draw 抛错的用例。
- 代价：用户看到的（面板冻结在旧盘口/旧磁带，没有「断开」标识）。
- 把握：7。

### R10 图表渲染循环与手势：多个可空动画字段 + dirty 标志 + 拖动联合

- 位置：packages/chart/src/view/chart-view.ts:153-195（状态）、:584-690（render）、:490-493（stopMotion）；packages/chart/src/view/interaction.ts:62-67（Drag 联合）、:101-126
- 状态集合：fling、zoomTarget、scroll、candle、reveal、labelColor、ghost、wheelPanAt、dirtyMain、frameRequest、lastFrameAt；interaction 的 drag 联合（显式）+ press、replaying、hovered、ctrlHeld（隐式）。
- 问题：
  a. stopMotion 只停 fling 与 scroll，不停 zoomTarget（chart-view.ts:490-493）。拖动平移时缩放动画仍在继续逼近目标；只有拖时间轴才 cancelZoom。体验问题，不丢数据。
  b. render 在宽高为 0 时直接 return 且 frameRequest 已清零（:586-587），若此时有 fling/scroll 在途，它们停在半途，靠下一次 invalidate（resize）恢复。
  c. interaction 的拖动联合类型是显式的（好），但转移（pointerdown 覆盖旧 drag、pointercancel、Esc、blur）没有表，见第 5 条 d、e。窗口失焦不结束拖动。
  d. 画面动效「全按真实时间」，没发现竞态；ChartModel 不知道动画（边界规则）。
- 现有测试：wheel.test.ts、cursors.test.ts、motion.test.ts；view/interaction、chart-view 没有单测，靠 e2e。
- 代价：用户看到的（手感），不影响数据。
- 把握：5。

### R11 本地仓库回填：触发合并的竞态与 clear() 并发

- 位置：packages/service/src/warehouse/backfill.ts:150-209（createBackfill）；warehouse.ts:536-541（clear）
- 状态集合：`running`（Promise|undefined）、`pending`（Set）、controller.signal。
- 问题：
  a. trigger() 在 `running` 存在时只往 pending 里加，不启动。runPending 的 while 退出后到 `.finally(() => running = undefined)` 之间有几个微任务的窗口；
     窗口里调用 trigger，pending 被加入但没人处理，直到下一次触发（下次启动/重连/A 股 15:05）。概率极低，但属于「while 条件与清标志不是同一个原子步骤」。
  b. clear()（设置里清空缓存）等待串行写入队列后 rm 数据目录，不通知在跑的回填；回填的 fetch 在途时返回，put 会把部分数据重新写进刚清空的目录并记覆盖。数据本身是对的，只是用户以为已清空。
  c. 其余设计是显式的：fetch 记录有 result 类型（rows / confirmed-no-data / source-returned-empty / failed）、缺口只看覆盖不看根数、进程锁用 wx+pid 检查，并在注释里写明已知缝隙（pid 重用）。
- 现有测试：backfill.test.ts、gaps.test.ts、warehouse.test.ts、service.test.ts（未读细节）。没读到触发竞态与 clear 并发。
- 代价：数据（回填延迟到下次事件）；清空语义。
- 把握：a 4、b 5。

---

### 看过但判断为「不是问题 / 已显式化」的

- packages/service/src/exchanges/binance/book-sync.ts：纯函数式状态机，Step 联合类型，步骤照交易所文档，测试覆盖主路径。问题只在外壳（第 4 条）。
- packages/chart/src/data/order-book.ts：客户端簿只做「整本即重置，无底的增量丢弃」，简单且正确（`time===null` 丢增量）。没有序号检查，是因为序号由数据源负责（接口约定）。
- packages/market/src/resample-feed.ts liveBars：queue/ready/failed/bucket 四个变量，但转移全在一个闭包里，失败后下一条更新重试，stop 取消在途请求。未发现竞态。
  一个小缺口：onResetCacheNeeded 透传给底层，但桶缓存 `bars` 没有清（下一条更新换桶才清）。
- packages/market/src/wire/remote.ts subscribe：channel/retry/stopped 三变量，回调都用 `channel === handle` 防过期，slow_consumer 与 disconnected 分路，守卫完整。
- src/time/：只是显示时区镜像与时钟缓存，没有状态机。
- packages/service/src/warehouse/lock.ts：用 wx 原子创建 + pid 检查，已知缝隙写在注释里。

### 跨条目的共同模式

1. 「终态」没有出口：datafeed 的 error/empty、指标 Entry 的 error、OKX 的被拒绝、币安对齐失败、go-to 的 take 丢失，都是「出错后不再有转移」，靠用户操作或下一次事件恢复。
2. 过期结果的丢弃只做了一半：go-to 用 epoch，币安 align 用 round，datafeed 重取用 resetting 计数，都对「同类请求」有效；但**不同类请求之间**（重取×翻页、重取×loadUntil、loadBack×setData）没有统一的代次号。
3. 「队列/缓冲=一个布尔的两个值」：datafeed.pending、trade-series.queue、liveBars.queue、book-sync.synced 都是用「数组/null」表示阶段，出错分支忘了把它翻转（datafeed 初次失败、empty）。
4. 一对多的广播式失败：Worker 被 kill 时所有 pending 一起失败（第 2 条），Worker 崩溃没有通知（第 8、9 条）。
5. 全局模块级单例当共享状态：study 的 entries、go-to 的 8 个 Map、replay 的 mode/clock 各一份，键不含足够的上下文（品种、连接代次），且没有清理。
6. 取消只覆盖了请求本身，没覆盖「已发出但未使用的结果」：datafeed 的 AbortController 在 detach 时才用，重取时不用。
