# 隐式状态机清单与治理策略

> **状态：草稿，待评审。** 2026-11-09 对 `2e784972` 的只读审查。**全部来自读源码，没有运行或复现。** 作者自己抽查了三条（W1、C3、C6）与源码对得上，其余未逐条核对。
> 本文是清单加建议，不是决定。要定的事在「待决定」一节；定下来之后架构层面的部分写进[决策记录](adr/README.md)。

## 1. 这份清单是什么

「隐式状态机」指：状态散在几个布尔、可空字段、ref、定时器、Map 里，没有一个显式的当前状态；或者有状态联合，但转移散在多处、没有转移表、非法转移没人拦；或者生命周期靠 if/else 链和 `setTimeout` 拼出来，缺少超时、取消、重入保护、过期结果丢弃。

四个只读审查分别负责一块，各自压缩后的报告在文末四个部分（每条留位置、触发序列、缺的守卫或测试、代价、把握；状态集合和次要子问题已删，见第 7 节）。编号规则：**T** 交易与台账、**C** 连接与服务、**W** 工作区与交互、**R** 图表与回放，后接各部分内的序号。共 55 条记录；其中 R4 与 C6、W13 与 C9、W12 与 C13、W10 与 T12 是两路独立发现的同一件事，C2 与 T11 部分重叠，合并后约 50 处。独立重复发现的，可信度更高。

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

## 6. 与补全计划的关系

首次路径上的几条（C6、R4、R3、R6、W11、C8、C9、C10）会被外部用户第一次体验直接碰到，钱路径的 9 条挡在 J06 到 J08 前面。补全计划（`docs/product/completion-plan.md`，#1711）末尾「补充」一节据此提议了 T15 到 T18，待确认。

## 7. 还缺什么

**7.1 本次审查没有覆盖到的范围。** 以下没有产出条目，不能当成「没问题」：桌面外壳对服务的监管（`packages/desktop`：启动、就绪、崩溃、重启，以及主密钥交接）、QMT 的 Python 桥（`bridges/qmt`）、其余面板（journal、heatmap、tape、screener、rebalance 等）、图表包里绘图工具内部、偏好同步与多标签页换主（Web Locks）、网页会话与登录链接（机制已被用户搁置，现状未确认是否读过）。

**7.2 压缩时删掉的次要子问题。** 下面这些在审查原文里有、压缩版里没有，原始报告没有入库，只存在于这次审查会话里。其中带「*」的关系到钱或数据，要用时需要补审或让审查者重述。
- 交易 T：T2 的整批写入因一张终态单失败、同成交号不同事实静默计为重复*；T6 其余分支；T7 授权范围与惰性作废；T10 排队中报告期间掉线*、缓冲满静默丢最旧；T11 锁存储写失败被吞；T12 `stop()` 后回调、多标签页覆盖；T14 暂停态与单槽位提示；T15 `ts` 回拨与 `ENGINE_FEED_LOG` 缺帧。
- 连接 C：C3 公开流镜像；C4 `reportLater` 与 `FILL_PAGES` 丢成交*；C5 协议版本不符被说成 token 被拒；C7 订阅被拒无退出与 `queue` 无上限*；C8 `rate_limited` 终态与 slow_consumer 250ms 无退避；C9 过期响应覆盖新状态*；C10 `discover` 无超时；C11 `probeCustomSource` 卡在 testing；C12 前后端对实盘不能连的口径不一；C13 重启后 revision 问题。
- 工作区 W：W1 Esc 与失焦取消、`lastAct`*；W2 换品种或重连丢输入数量；W5 cancel 相位不还原标签、失败回滚*；W8 `resetArchive`、`receiveArchive`*；W10 Web Locks；W12 轮询无超时；W13 失败时留孤儿密钥。
- 图表 R：R1 乒乓重算；R3 次要分支；R5 其余模式状态；R6 同步服务失败后不重试、非 owner 的 `exitReplay` 清别人的回放*；R7 多个 Map 不清理；R8 `trim` 冲掉已 prepend 的旧天*、flow-client 崩溃无通知；R9 mount 工厂抛错静默；R10 窗口失焦不结束拖动。

**7.3 治理环节还缺的。**
- 钱路径的**不变量清单**（成交合计等于 `filledQty`；持仓只由成交推出；终态单名下的成交必须发生在终态之前），用属性测试守住，而不是逐条枚举用例。
- **故障注入夹具**：「只断一条」「补数据失败」「请求挂起」「两个事件交错」做成可复用场景。
- **状态机登记表**：每个有生命周期的东西登记机器名、状态、事件、转移表位置，发布闸可核对。
- **转移日志**：每次转移写一行结构化日志。
- 一条 `AGENTS.md` 规则：有 3 个以上状态加异步事件的生命周期，必须有转移表和交错测试（需要用户确认才能改规则文件）。


## 8. 局限

- 全部读码推导，事件序列未复现；每条的把握已折算。
- 审查者标注的未核对处：多标签页覆盖（未读 prefs 同步层）、盘口拖单与 Agent 提案涉及的服务端幂等、UI 是否禁用了反手按钮、`chart` 包内绘图工具状态、journal/heatmap/tape 等面板。
- 行号以 `2e784972` 工作树为准，会过期。

## 第 1 部分：交易、台账、告警（T，压缩版）


读法：按出错代价从高到低；行号以 2026-11-09 工作树为准。
显式部分做得不错（`batchAction`、`relaxPhase`、`applyAlertAction`）。隐式问题集中在「订单的真实状态」被交易所、台账 `Order.state`、`inflight`、`unverifiedIds`、`ops.unverified`、引擎 `pushed` 各存一份，同步靠事件顺序。

### T1 QMT「待核实」订单在会话刚连上时被过早判成「未送达」
状态：经桥的已修（2026-12-30，#3585）：不再拿断线前的委托表判，过了授权令牌的时效（`qmt/token.ts` 的 `LANDS_MS`）重新读全量，桥也说没有正在下的，才记「未送达」。经 qmtcli 的没改：它连的桥没有写明多久以后不收，仍是下一次读账户没有就记。下面是修之前的。

位置：`qmt/manager.ts:214-229`、`qmt/venue.ts:149-190`、`venue-reports.ts:310`
问题：发单超时标待核实，服务重启，桥连上 `onUp` 后 `link='live'` 立即 `notify()`，此时 `session.orders()` 还是空数组，`verify()` 找不到 → 写 `rejected`（未送达）。随后快照到达，该委托在 QMT 里其实存在，但 `writeOrders` 因 `terminal(known.state)` 直接 `continue`，成交仍挂在这张「已拒」单名下。
没有的守卫/测试：`qmt-trading.test.ts` 全文无 unverified。
代价：钱 + 数据（`reservedSells` 只数 live 单，A 股 T+1 可卖数量被高估，用户可能重下）；把握：8

### T2 终态吸收 + 成交仍落账：本地先判终态，后到的交易所回报被丢
状态：前一半（没回话的单过早判「未送达」）已修（2026-12-30，#3585）：直连交易所统一由 `exchanges/unanswered.ts` 判，过了各家申报的收单时限仍查不到才算，下单检查台（`pnpm check:orders`）随机打乱着查。终态以后到的回报仍被丢，没有改。下面是修之前的。
位置：`venue-reports.ts:310`、`:346-390`、`:412-437`
问题：OKX 下单 REST 超时标待核实，重连后 verify 在请求落到 OKX 前返回「没有」→ 本地标 `rejected(未送达)`；稍后该单在 OKX 成交，订单推送被 `terminal` 吞掉而成交推送照写，已拒单名下有成交、`filledQty=0`、持仓却变了。括号单对侧 `filled` 时 `closeSiblings` 把兄弟单一律写 `canceled`，含已部分成交的，其后续 `partial/filled` 被吞。
没有的守卫/测试：venue-reports.test.ts:338 只验「终态的委托不再改」，没有「本地推断终态后交易所又报成交」用例。
代价：钱 + 数据（订单/成交/持仓不一致）；把握：7

### T3 非终态回报没有单调性：乱序 / 旧快照可把 filledQty、state 往回写
状态：已修（2026-12-20）。规格 `specs/order-reports` 复现了反例，`venue-reports.ts` 加了只许往前走的守卫，回归测试在 `venue-reports.test.ts`。下面是修之前的记录。
位置：`venue-reports.ts:310-325`、`qmt/manager.ts:196-212`、`qmt/venue.ts:124-137`
问题：`onUp` 与 `xt connected` 各自 `void reconcile()` 可并发；快照请求与回复之间到达的 `order` 推送（partial）已入台账，随后旧快照（working）把 state/filledQty 回退。桥先推 partial 再回下单 ack 时，ack 把 filledQty 写回 0、state 写回 working。
没有的守卫/测试：无乱序 / 并发快照用例。
代价：钱（`qty - filledQty` 剩余量偏大）+ 数据；把握：6（QMT ack 与推送谁先到取决于桥，**待核对**）

### T4 OKX 条件单（算法单）的对账有洞：快照不读算法单，结束推送在非 live 时被丢
位置：`account/manager.ts:548-560`、`:334-348`、`venue-reports.ts:547-568`
问题：用户挂止损，WebSocket 断了期间 OKX 侧触发失败 / 被人在 App 撤掉，重连后快照只读普通单、也不会再推，台账止损单一直是 `working`，界面「有止损保护」而交易所里没有。`reportLater` 里 `link !== 'live'` 就 return 丢弃结束推送。
没有的守卫/测试：okx-trading.test.ts:580 只测在线时收到撤销推送。
代价：钱（以为有保护其实没有）；把握：7

### T5 撤入场单用的是点击那一刻的旧 `order`：成交了一部分也会把出场单一起撤掉
位置：`okx/trade/venue.ts:588-611`、`:542-555`、`:567-580`
问题：入场限价单挂着，用户点撤单（此刻 working、0 成交），REST 在途时部分成交，撤单成功回调仍按闭包里的旧 `order` 判断，把随单止盈止损子单全部写成 `canceled`，已成交仓位在台账里没有保护单。
没有的守卫/测试：okx-trading.test.ts:345 没有撤单在途时发生部分成交。
代价：钱；把握：7

### T6 「待核实」没有生命周期：无超时、无重试定时器，被推送确认后不自动清
位置：`ops.ts:134-135`、`:375-400`、`okx/trade/venue.ts:314-358`
问题：verify 只在账户通道 `notify()` 时跑，发单超时但连接一直好则没有事件触发核实，订单一直「待核实」、无超时转人工；`if (verifying) return`（venue.ts:316）还把核实进行中到来的新通知丢掉。订单被 orders 推送确认后 `unverifiedIds` 仍留着，直到 verify 通过或重启才清。
没有的守卫/测试：没有超时、并发 verify、推送先确认后核实的用例；QMT 一条都没有。
代价：钱（QMT 待核实单无 exchangeOrderId 无法撤，venue.ts:246 `NO_EXCHANGE_ID`）+ 用户可见；把握：7

### T7 Agent 待确认订单：「已接受」里藏着子状态，异常路径会卡住或与库不一致
位置：`gateway.ts:2313-2357`、`ops.ts:503-556`
问题：`acceptPending` 先写 `accepted/正在下单` 再调 `place`，中间没有 try/catch；`place` 抛异常时内存条目永远是「正在下单」，而 `runWrite` 事务回滚后 DB 里的 `pending` 回到更早内容，重启后同一条又变回可接受的 pending。
没有的守卫/测试：没有 place 抛异常、事务回滚后的用例。
代价：钱（低，设计上防重复下单）/ 用户可见；把握：6

### T8 平仓 / 反手 / 全平不幂等，且忽略撤单结果
位置：`gateway.ts:2023-2098`、`:2104-2152`、`:2085-2086`、`:2123-2124`
问题：（OKX 模拟盘，机制同实盘）多头 H，用户点「反手」：撤挂单 + 发 2H 市价卖（非 reduceOnly），成交还没回写台账时再点一次，`netQty` 仍是 +H，又发一张 2H 市价卖，实际净仓 −3H。`cancelOrder(order)` 返回值被丢弃，撤单被拒时仍发市价平仓。
没有的守卫/测试：没有「该品种有未结算的平仓 / 反手在途」状态；okx-trading.test.ts:173 只测单次平仓。
代价：钱；把握：6（UI 是否禁用按钮不在本范围，**待核对**）

### T9 对账只首次补齐、之后只标「不符」，永不自动收敛；hedge 模式完全不写成交
位置：`venue-reports.ts:448-496`、`:506-544`、`:570-596`
问题：之后漏掉超过 500 笔成交只留 `mismatch`，没有重新基线的转移。hedge 模式下 `writeFills` 与 `align` 都跳过（venue-reports.ts:520、581），台账无成交，持仓、盈亏、风控（日亏 / 连亏 / 敞口）全是空的，`mismatch` 恒为空，界面不会标「与交易所不符」。
没有的守卫/测试：venue-reports.test.ts:375 把 hedge 只写账户与委托当设计；没有漏成交超限用例。
代价：钱（hedge 账户风控与盈亏失效）+ 数据；把握：7

### T10 OKX 账户通道会话：九个变量拼出的状态机
位置：`okx/account/manager.ts:311-361`、`:602-727`、`:332-348`
问题：`reportLater` 在执行时才检查 `link !== 'live'`，排队期间链路掉线的快照 / 增量被静默丢弃；读全量失败重试期间所有推送进 `buffered`，满 2000 静默丢最旧的。
没有的守卫/测试：manager.test.ts 没有「失败 + 断流交错」「排队报告期间掉线」。
代价：数据；把握：5（多数交错需要具体时序，没复现）

### T11 全局交易锁 + 风控账户锁：同一概念的多份状态
位置：`gateway.ts:330-389`、`ops.ts:574-588`、`risk-guard.ts:157-250`
问题：`setLock` 先 `setLocked`，再单独写 `LOCK_META_KEY`，再对引擎 `tradeLocked()` fire-and-forget，非原子，失败只吞。锁存储读不出来按「锁着」处理，此时 `setLocked(false)` 的 `setItem` 抛错被吞，用户点解锁看起来无效但无报错。
没有的守卫/测试：没有 setItem 失败、引擎通知失败的用例。
代价：用户可见 / 低钱；把握：6

### T12 价格告警：监控侧运行状态（last、held、trail）在源切换 / 重连时被重置
位置：`packages/alerts/src/judge.ts:63-101`、`:73`、`packages/service/src/monitor/service.ts`（判定搬进服务后，#732；监控侧状态仍在源重连时重建，问题没变）
问题：数据源切换 / 重连时旧 Watch 被丢弃，新 Watch 的 `held` 空，已成立的状态类告警（repeat=every）下一笔被当作「由不成立变成立」再触发一次，事件类（上穿）失去 `last`，可能漏掉重连间隔中的穿越。
没有的守卫/测试：无源切换 / 重连 / 时钟偏差用例。
代价：用户可见（漏报 / 重复报）；把握：6

### T13 本地台账（浏览器 / IDB）：失败的改动不会重试，状态却回到 ready；reset 掩盖 unavailable
位置：`ledger/src/ledger-store.ts:268-282`、`:451-470`、`:233-244`
问题：`commit` 失败置 `unsaved`，后一次成功的 `port.commit` 把状态拉回 `ready`，失败那一批从未重试，内存与库分叉而用户看到「已保存」。open 失败后 `port` 是内存 port 永远非空，`reset` 走 `setStatus(port ? 'ready' : 'unavailable')` 变 `ready`，之后改动页面关了就没。
没有的守卫/测试：ledger-store.test.ts 未见「落盘失败后继续写」用例（**未逐条核对**）。
代价：数据；把握：7

### T14 回放账户生命周期：收尾时忽略撤单结果
位置：`gateway.ts:2831-2850`、`:2853-2864`
问题：`finish` 里 `for … cancelOrder(order, …)` 返回值不看就写 `endedAt`，撤单失败仍把账户标 ended，台账里留下 live 委托挂在已结束的账户下；delete 同。
没有的守卫/测试：撤单失败路径未见用例。
代价：数据 / 用户可见；把握：5

### T15 引擎（Nautilus）下单意图：实例状态取自「最近一帧」
位置：`engine-intake.ts:12-60`、`gateway.ts:1643-1745`、`engine-feed.ts:80-135`
问题：`call.state` 是服务缓存的最近一帧快照，引擎刚暂停但帧未到时网关按旧状态放行加仓；`pushed` / `seenFills` 只在内存，重启后全量重推。
没有的守卫/测试：没有「状态陈旧」「ts 回拨」用例。
代价：钱（低，额度在网关仍有一道）；把握：4

### 已读过、判断为「显式、守卫足够」的（不列为发现）
- 台账批次 `applied|pending|rejected|undone`（actions.ts:1226-1300）：非法转移都有 `fail`。
- 风控放宽 `cooling → confirmable → expired`：阶段由时间现算。
- 回放括号单 / OCO（replay-venue.ts:173-198）：`settleBrackets` 一处收尾。

### 跨条目共同模式
1. 「终态」混用「交易所说的」与「本地推断的」，终态吸收使推断无法被纠正（#1、#2、#14）。
2. 多份副本靠事件顺序同步，没有权威单点（#2、#6、#15）。
3. 异步确认没有超时与重入保护（#5、#6、#10）。
4. 读全量与推送增量的合并只有 OKX 做了，台账层两家都没有单调性守卫（#3）。
5. 对账只覆盖持仓与普通委托（#4、#9）。
6. 正常路径测试多、交错路径测试少。
7. 用户动作无幂等：cid 不防连点（#8）。

## 第 2 部分：连接、本机服务、行情线协议（C，压缩版）


范围：`src/connections/`、`packages/service/src/`、`packages/market/src/wire/`；全是读码推断、没跑过验证；按代价从高到低排（钱 > 数据 > 用户看到的 > 只是代码乱）。

### C1 riskPaused 只在「经本桥恢复 / 停止」时清除
（2026-12-26：本机回撤线已删，回撤线归引擎（k-atana#3831），这条随代码一起作废；下面的位置是当时的。）
位置：`packages/service/src/engines/instance-budgets.ts:228`、`:242`、`:247`，`packages/service/src/engines/nautilus-bridge.ts:331`
问题：碰线判定要求 `current.riskPaused === null`，清除只靠 `pauseFailed` 与 `released`（仅经本桥 resume / stop 且回执 ok）。序列：回撤 120 ≥ 线 100 → 记 riskPaused、pause 成功 → 操作员在引擎侧恢复 → 实例 running、亏损到 -500 → 不再暂停；riskPaused 落盘，跨重启。
没有的守卫/测试：`nautilus-bridge-budgets.test.ts:150-210` 没有「外部恢复」的用例。
代价：钱；把握：7

### C2 交易锁 → 引擎停止是「边沿触发一次」，没送到不补发
位置：`packages/service/src/trading/ops.ts:574-581`，`packages/service/src/engines/nautilus-bridge.ts:358-373`
问题：只在 `locked && !wasLocked` 时发一次 `tradeLocked()`，桥重连、服务重启都不重发。序列：引擎正在重启 → 用户点交易锁 → stop 未送达（`send` 直接失败）→ 桥 2 秒后连上 → 引擎照常运行。
没有的守卫/测试：`nautilus-bridge-lock.test.ts` 没有「锁着时桥重连」。
代价：钱（取决于引擎是否直连实盘）；把握：6（没确认哪些执行模式能绕过网关）

### C3 OKX 私有流：两条 WebSocket 折成一个布尔，单条重连后回不到 up
位置：`packages/service/src/exchanges/okx/account/stream.ts:79-119`，`.../okx/account/manager.ts:680-694`
问题：`client.on('reconnect', down)` 清空 `confirmed`，重连只让断掉的那条重新确认自己的频道。序列：business 连接单独被 OKX 断开 → `down()` 清空四个 → 只有 `orders-algo` 重新确认，`confirmed.size` 停在 1 → `link('up')` 永不触发，账户通道 `down`、不能下单，直到两条恰好同时再断或进程重启。
没有的守卫/测试：`stream.test.ts` 的 `fake.dropSockets()` 只覆盖「两条同时断」。
代价：用户看到的 / 台账，实盘开放后是钱；把握：7

### C4 OKX 账户会话：对账完成无条件置 live，不看流还在不在
位置：`manager.ts:649-678`（`:667`）、`:680-694`、`:955-959`
问题：序列：流 up → `reconcile` 开始（REST 在途）→ 流 down（`streamUp=false`）→ REST 读完，`alive()` 为真 → `setLink('live')`；`tradeSession()` 交出可下单的会话，而私有流是断的。
没有的守卫/测试：`manager.test.ts` 和 `adapter-reconnect.test.ts` 没有「对账期间流掉线」的交错。
代价：数据 / 用户看到的，实盘开放后是钱；把握：6

### C5 QMT 会话：三份状态，对账失败只记日志
位置：`packages/service/src/exchanges/qmt/manager.ts:196-285`、`:209-211`
问题：`reconcile` 失败（8 秒超时、桥回错）只 `log`，而 `session.link` 已是 `live`、台账已标「已连接」。序列：桥重连后 hello 收到 → 置 live → snapshot 请求超时 → 界面显示已连接，断线期间成交缺失，无重试。
没有的守卫/测试：`manager.ts` 没有 `.test.ts`，没找到测 reconcile 失败的用例。
代价：钱（QMT 可接实盘）/ 数据；把握：6

### C6 币安订单簿：快照取失败后没有重试，等缓冲涨到 5000 条才再试
位置：`packages/service/src/exchanges/binance/depth.ts:110-163`、`:174`
问题：`align` 在 `catch` 里发 `status(false, '订单簿快照没取到')` 就结束；重新对齐只有 `sync.buffered() > MAX_BUFFERED_EVENTS`（5000）。序列：一次 REST 失败（429、网络抖动）→ 差量全进缓冲 → `@depth@100ms` 约每秒 10 条，盘口空白约 8 分钟。
没有的守卫/测试：`depth.test.ts:159` 只断言报了原因，没断言之后会恢复。
代价：用户看到的；把握：8

### C7 币安 K 线 / 逐笔：重连回补失败后缺口永久
位置：`packages/service/src/exchanges/binance/bars.ts:138-191`，`.../binance/trades.ts:153-198`
问题：回补失败（3 次重试后）只调 `onStatus(true, '重连后补 K 线失败…中间可能缺几根')`，`live=true` 不变，不重试；逐笔缺口让 footprint 永久偏小。
没有的守卫/测试：`bars.test.ts`、`trades.test.ts`、`service.test.ts` 没有回补失败后是否再试的用例。
代价：数据（图上缺柱 / 缺笔，且不被标记）；把握：6

### C8 前端订阅 `subscribe()`：除 disconnected 与 slow_consumer 外错误即终态
位置：`packages/market/src/wire/remote.ts:89-147`（`:139`），`packages/market/src/wire/serve.ts:211-237`（`:229`）
问题：其他 `error.code` 只报 `onStatus(false, 原话)` 不再重试。序列：链路断后重连 → 前端带 since 重订逐笔 → 服务去 REST 补 → 币安限频抛错 → `ctx.fail` → error 帧 `source_error` → 逐笔订阅永久死亡。
没有的守卫/测试：`link.test.ts`、`congestion.test.ts`、`conformance.test.ts` 没覆盖「重订时服务端补数据失败」。
代价：用户看到的 / 数据；把握：6（其中 `serve.ts:715` 同步触发 `fail`/`end` 时上游订阅泄漏一条 3，理论路径）

### C9 连接列表同步（connection-sync）：串行队列 + 计数器，没有超时
位置：`src/workspace/monitors/connection-sync.ts:34-139`，`connection-registry.ts:47-75`
问题：`call()` 的 `fetch` 不带 signal。序列：一个请求挂住 → `queue` 后面全排着、`pending` 永远大于 0 → `refresh()` 直接返回，连接窗不再与服务对账。
没有的守卫/测试：`connection-sync.test.ts` 三条，没有挂起、交错 refresh。
代价：用户看到的 / 数据；把握：6

### C10 本机服务有两套连没连上的判断，一次健康检查失败就清空连接列表
位置：`src/connections/service/local-service.ts:183-219`，`src/workspace/monitors/connection-sync.ts:118-126`
问题：健康检查超时 2 秒、任何一次失败立刻 `disconnected`。序列：服务（单线程 Node）一次检查超时 → `onService` 清空连接列表并撤掉发送口 → 面板退回空态，而 WebSocket 链路仍是 `up` → 3 秒后列表又回来。
没有的守卫/测试：`local-service.test.ts` 没有「单次失败后下一次成功」的闪断。
代价：用户看到的；把握：6

### C11 自定义数据源对账：服务返回空清单就删用户的连接行
位置：`src/shell/connections/use-custom-sources.ts:49-57`，`packages/service/src/exchanges/custom/sources.ts:116-139`
问题：`custom.list()` 在 `load()` 完成前是空的，无「加载中」标志。序列：前端拿到空 / 不全的清单 → 对服务里没有的 `connectionAction({type:'remove'})` → `DELETE /connection-list/<id>` 写进 `connections.json` → 下次启动补回的新行是新随机 id。
没有的守卫/测试：`custom-sources.test.ts` 没有「服务清单暂时为空」。
代价：数据（连接设置丢失）；把握：5

### C12 连接开关与账户通道占用：`connect()` 结果被忽略，被拒的连接不释放通道
位置：`packages/service/src/connection-list.ts:144-149`、`:272-284`，`.../okx/account/manager.ts:799-838`
问题：`setOn` 先 `apply()` 再把列表置 `on:true`，不看 `channel.connect()` 返回 `null`，列表持久化「已连接」而账户通道没接；另：被 OKX 拒绝的连接仍是 `activeId`，后连的别的连接显示「账户通道被『X』占着」，只能手动断开 X。
没有的守卫/测试：没有「被拒的连接占着通道」「`connect()` 返回 null」的用例。
代价：用户看到的；把握：5

### C13 Alice 会话轮询：重试间隔被钳掉、晚到响应污染 revision 闸
位置：`src/panels/alice-session/use-alice-session.ts:48-52`、`:65-95`（`:93`）
问题：出错时 `wait = ALICE_RETRY_MS`（3 秒），但 `:93` 的 `Math.min(wait, BUSY_MS)` 在最后快照为忙时把它钳成 350ms：OpenAlice 回答中途崩掉，面板以 350ms 一次无退避地打连不上的地址；另：发完 prompt 立刻换会话，旧会话回答到达后新会话 revision 更小的快照被丢弃（`:49`）。
没有的守卫/测试：`use-alice-session` 没找到专门的测试。
代价：只是用户看到的（轻微）；把握：6

### C14 品种目录加载器：重入保护直接丢请求，没有超时
位置：`src/connections/sources/data-sources.ts:104-143`（`:108`），`remote.ts:43-82`
问题：`directory.status === 'loading' || directory.refreshing` 时新请求直接丢弃。序列：连接 A 连上，`loadDirectory([A])` 在途 → 用户连上 B，`loadDirectory([A,B])` 被丢弃 → 在途那次以旧 `ids=[A]` 发布 → B 的品种不进搜索；`request()` 无超时，REST 挂起则一直 `loading`。
没有的守卫/测试：`data-sources.test.ts` 没有「加载中集合变化」。
代价：用户看到的；把握：5

### 跨条目的共同模式
1. 多条连接 / 来源被压成一个布尔或枚举，没有「部分」状态（第 3、5、10、12 条）。
2. 重连后补数据只设计了成功路径，失败只记一句话（第 4、5、6、7、8 条）。
3. 退避 / 重试各写各的；限额类数字多处注释写「起步值」「待实测」。
4. 请求没有超时，「进行中」标志兼作重入保护（第 9、11、14 条）。
5. 世代令牌只在核心处用；`connection-sync.refresh`、`use-alice-session.run`、`loadDirectory` 没有。
6. 边沿触发的动作没有水平对账（第 1、2、12 条）。
7. 测试偏向「同时全断 / 全好」。

### 排除项
`service-link.ts`、`binance/book-sync.ts`、`connection-state.ts`、`agent-permissions.ts`/`agent-denials.ts`/`agent-trust.ts`、`warehouse/backfill.ts` 判为没问题或已有显式状态机；`outbound.ts` 的 `wasCongested` 读完发现不成立，已排除。

## 第 3 部分：工作区、外壳、交互面板（W，压缩版）


方法：读源码和测试，未在浏览器复现；「把握」是读代码得到的。按代价从高到低排序。

### W1 盘口梯手势机：按下 / 拖动 / 松开
位置：`src/panels/dom/dom-painter.ts:147-216`、`src/panels/kit/paint/PaintSurface.tsx:113-160`
问题：`PaintSurface.tsx:153` 把 `pointercancel` 接到 `onUp`，走 dom-painter.ts:203-215 的提交路径：触摸或笔拖动时浏览器接管成滚动发 cancel，结果提交一次 `move` 或 `place`。下单方向和类型在 `up` 那一刻由 `touch()` 取最优买卖价算（:161-164、:214），按下到松开之间盘口移动，限价买可能变成止损买。
没有的守卫/测试：pointercancel、Esc、blur、按下到松开之间盘口移动、双击。
代价：钱（挂单被改到错价、方向或类型变了），是交易所模拟盘账户和 QMT；把握：7

### W2 盘口点价下单的提交流程：check → 确认 / 直接发（无重入保护）
位置：`src/panels/ledger-tables/use-panel-trading.ts:82-121`
问题：`submit` 是 async，`await host.execution.check(request)` 期间没有 in-flight 标记；oneTap=true 时每次点击都是独立 `send`，每次 `place` 生成新 cid（client.ts:387 `command` → `newCid()`），cid 只管断线重发。双击价格列发 click、click、dblclick：一键交易下就是两张单。
没有的守卫/测试：use-panel-trading.ts 没有单测；e2e 只有顺序点击。
代价：钱（一键交易下重复下单、数量悄悄变）；把握：7

### W3 盘口拖单改价是"预检 → 撤旧 → 下新"三步，非原子
位置：`src/panels/ledger-tables/use-panel-trading.ts:123-160`（`move`）
问题：撤成功、下失败（断线、场所拒、风控拒）时旧单已没、新单没下，只有一条 6 秒提示；重下请求（:140-150）不带原单的 `tif`、`reduceOnly` 和止盈止损子单。
没有的守卫/测试：没有单测覆盖 `move` 的中途失败。
代价：钱（A 股 QMT 一类场所上订单消失且没有补发）；把握：6

### W4 Agent 提案 → 人批准 → 执行：批准的是快照，执行的是可变引用
位置：`src/agent/gate.ts:176-212`、`src/workspace/proposals.ts:91-124`
问题：`submit` 对 `detail` 做了 `structuredClone` 给人看，`run` 执行用的却是 Agent 传进来的 `args` 原引用。Agent 在提交之后、批准之前改 `action` 的字段，人批准的是快照，执行的是改过的（含 `panels.exec`、`ledger.action`）。
没有的守卫/测试：没有任何测试在提交后修改 args 再批准。
代价：数据（面板配置、自选、告警、台账账户元数据被改），钱间接（`ledger.action` 开账户）；把握：7

### W5 图上委托线拖动改价
位置：`src/panels/chart/trade/order-layer/OrderLayer.tsx`（`onDrag`，2026-12-18 从 TradeOverlay.tsx 拆出）
问题：松手后 `entry.dragging=false`，回答前任何 `lineSignature` 变化（回放里浮动盈亏每 250 毫秒变一次）触发 `sync`，`now.price !== spec.price && !dragging` 为真，线弹回旧价，可能再拖一次发出第二个改单。
没有的守卫/测试：没有测试覆盖松手后到回答前的 sync。
代价：钱（轻度：重复改单、显示价与实际不一致）；把握：6

### W6 Agent 试穿（trial）：四处状态
位置：`src/workspace/store.ts:356-377`、`:439-453`
问题：试穿期间 `commit` 用 `archived()` 把存档里那个工作区换回 `trialBase`（:370-379、:439-453）。用户拖面板、换品种、加图层，界面立刻显示但写不进存档（`archiveStatus` 仍记 `'saved'`）；点"还原"后用户的编辑也没了，没有任何标记。
没有的守卫/测试：试穿中用户编辑同一工作区。
代价：数据（用户布局编辑丢失，且没有提示）；把握：7

### W7 台账 `exported` 标志：把"拿到了 JSON"当成"用户已有备份"
位置：`packages/ledger/src/ledger-store.ts:438`、`src/panels/ledger-tables/ResetDialog.tsx:45`
问题：`exportAll` 构造 JSON 时就置 `exported: true`（:438），不论是否交给用户。Agent 的 `ledger.export`（`tradeRead` 权限）调一次，`exported` 就变 true，之后重置对话框走 `safe` 分支，不再提示"还没导出过"，用户其实没有备份文件。
没有的守卫/测试：没有"Agent 导出不应算数"的测试。
代价：数据（整个交易台账被重置而没有备份）；把握：8

### W8 存档状态 `archiveStatus`（saved / unsaved / invalid）：两种坏状态几乎看不见
位置：`src/workspace/store.ts:439-453`、`src/shell/menus/MainMenu.tsx:66-73`
问题：`unsaved`（`localStorage` 写满或被禁）在界面上没有任何指示，继续编辑后关页面全部丢；`invalid` 时只有主菜单图标上的小红点，且 `commit` 在 invalid 时直接 `setState` 不 persist（:443-446），关页面就没了。
没有的守卫/测试：没有测试覆盖 unsaved 的界面呈现。
代价：数据（布局、面板配置）；把握：8

### W9 交易账户选择：全局偏好 + 静默回退
位置：`src/panels/kit/order/trade-accounts.ts:13`（`pickTradeAccount`）、`src/panels/ledger-tables/use-panel-trading.ts:62-65`
问题：偏好 `prefs.tradeAccount` 指向的账户断了或被归档，`pickTradeAccount` 悄悄退回第一个可用账户，盘口点价和下单面板随即换账户，没有提示；一键交易下没有确认框。
没有的守卫/测试：没有"选中账户断开后回退"。
代价：钱（下到另一个账户里，可能分别是 OKX 模拟盘和 QMT）；把握：6

### W10 价格告警：`active` 同时代表"已布防"和"正在被盯"
位置：`packages/service/src/monitor/service.ts`（原 `src/workspace/monitors/alert-monitor.ts`，#732 删除）
问题：数据源没连接、认不得品种或 `subscribeTrades` 抛异常，这个品种就不被盯，但告警仍是 `active`。#732 已处理：服务的告警镜像带 `unjudged`（生效但没有行情源可盯的告警 id），告警面板与运行中心在这些行上标「暂时没法判断」；建与恢复时认不得品种直接拒绝。
代价：用户看到的（漏报警），间接是钱；把握：6

### W11 回放：两个模块级全局绑定到一个面板 id，没有随面板销毁
位置：`src/panels/kit/replay/replay-mode.ts:25-44`、`src/panels/chart/replay/ReplayBar.tsx:61-95`
问题：控制条只渲染在 owner 图表里（ReplayBar.tsx:60-62）。owner 图表被关、被替换或所在工作区被切走，`currentMode()` 和 `currentReplay()` 仍留在模块变量里，没有任何卸载清理；此后别的图表回放钮灰着，`startReplayFromPanel` 见到 `running` 直接返回成功什么也不做，要刷新页面才恢复。
没有的守卫/测试：没有"owner 面板消失"这条。
代价：用户看到的（回放无法停止或开始）；把握：6

### W12 Alice 会话：轮询状态 + 发送 + 响应请求卡
位置：`src/panels/alice-session/use-alice-session.ts:36-122`
问题：`latest` ref 不带会话 key，`accept(at, next)` 没校验 `at`（:48-53）：在会话 A 发消息、响应回来之前切到会话 B，A 的快照写进 B 的 `latest`，B 的轮询用 A 的 `revision` 作 since（:66）并拒收更小的 B 快照（:49），B 看起来卡住。无会话时两次回车发两次 `client.start`，开出两个会话。
没有的守卫/测试：`useAliceSession` 没有单测，e2e 不覆盖切会话与飞行中的请求。
代价：用户看到的（对话卡住、重复会话）；把握：6

### W13 连接列表同步（connection-sync.ts）：六个变量
位置：`src/workspace/monitors/connection-sync.ts:50-142`
问题：重连时 `refresh()` 在 `pending > 0` 时直接 return（:107），`controller.setConnectionSender(send)` 只在 `refresh` 里调；断线时在途请求失败，`finish` 之后不重设 sender。界面显示已连上，连接窗动作回"没有连上本机服务"，直到下一次窗口 focus。
没有的守卫/测试：没有"在途时断线重连"。
代价：用户看到的；把握：5（读 `refresh` 的早退推出的，没有按序列复现）

### W14 面板拖拽停靠（WorkspaceCanvas）
位置：`src/workspace/pane/WorkspaceCanvas.tsx:413-482`
问题：`suppressClick.current = true` 在 `pointerup` 时拖动过就置位（:454），预期紧跟的 click 清掉它（:477-479）；停靠把源格子合并掉时 DOM 被卸载，click 可能不发，标志留着吞掉下一次点击（**未在浏览器里验证**，推断）。`useCloseConfirm` 的 `run` 闭包捕获点击时的 `index`（:348-354），确认框期间布局被改，则关掉同一索引上的另一个面板。
没有的守卫/测试：未发现覆盖停靠后第一次点击的测试。
代价：用户看到的，可能关错面板（面板配置丢失）；把握：5

### W15 关工作区标签后的路由：不先抢锁就改路由
位置：`src/shell/App.tsx:149-157`、`src/shell/workspace/my-stuff.ts:130-165`
问题：关当前标签时 `removeWorkspace` 先把 `activeWorkspaceId` 指向邻居，再 `navigate`，由路由 `beforeLoad` 去 `claimWorkspace`。邻居在另一个窗口开着时，当前窗口落到"这个工作区已在另一个窗口打开"页面；`my-stuff.ts` 已有先 claim 的版本。
没有的守卫/测试：没有"关当前标签、邻居被别的窗口占着"。
代价：用户看到的；把握：7

### 跨条目的共同模式
1. 取消语义缺失；异步命令没有 in-flight 状态（cid 只保护断线重发，不保护界面连点）。
2. 批准的和执行的不是同一份数据；一个布尔承担两种含义（`exported`、告警 `active`）。
3. 全局单例绑面板 id 却没有生命周期；"坏状态"没有出口提示；测试偏向顺路径。

### 未读或只读了一部分的地方
- chart 绘图工具状态、`ChartBody.tsx`（1655 行）大部分等：未读。
- 服务端幂等：只读了 `command` 和 cid 重发部分。

## 第 4 部分：图表、回放、指标脚本、本地仓库、簿重建（R，压缩版）


读源码推出，没有运行复现，把握已折算；回放账户是模拟账户，没有「钱」一档。按代价排序。

### R1 指标脚本结果缓存按「脚本+参数」而不是「+数据」
位置：src/analysis/script/study.ts:23-36、:469-481、:442-444
问题：Entry 键是「脚本文本 + 参数值」不含品种：两张图同脚本同参数不同品种（BTC 与 ETH 日线 `bars[0].time` 常相同）共用一个 Entry，draw() 只比 `firstTime`，A 图可能画出 B 图品种的列；出错后 `queued` 分支只比 barsKey 不看 error，会再跑一次已知出错的脚本。
没有的守卫/测试：没有这两种情形的用例。
代价：数据（指标画在错的品种上，无提示）；把握：6

### R2 指标 Worker 超时/终止误伤排队中的无辜脚本，错误永久化
位置：src/analysis/script/client.ts:20-50；src/analysis/script/study.ts:526
问题：Worker 单线程，脚本 A 死循环 → 2 秒后 kill()，把所有 pending（含排在 A 后面没开始跑的 B、C）都按「timeout: ran over 2000 ms」失败；B 的 Entry.error 写入后 `entry.error !== null` 永不重跑。
没有的守卫/测试：client.ts 没有测试文件。
代价：用户看到的（好指标消失并报错），不会画错数；把握：7

### R3 attachDatafeed：初次加载/实时/重取/翻页/loadUntil 共用标志
位置：packages/chart/src/data/datafeed.ts:212-436
问题：a. resetData 不取消在途的 loadOlder/loadBack：翻页请求发出（旧 firstTime=F0）→ resetData 取最新根数 setData（新第一根 F1 > F0）→ 旧翻页响应回来，prependData 把 `< F0` 的旧页接到左边，[F0, F1) 缺一段却画成连续蜡烛。b. 初次加载失败时 `pending` 仍是 `[]`（:328），之后每根实时 bar 都 `pending.push`（:270）无上限增长。c. 初次为空时 status 一直是 empty。d. resetData 不重置 `exhausted`。
没有的守卫/测试：没有重取×翻页、重取×loadUntil、error/empty 后实时柱、重取后 exhausted 的测试。
代价：数据（历史缺一段无提示）+ 内存 + 用户看到的；把握：a 6；b 8；c 7；d 7；整体 7

### R4 币安订单簿对齐：重试靠「缓冲溢出」触发，U 本位空缓冲空转重取
位置：packages/service/src/exchanges/binance/depth.ts:106-190；book-sync.ts:84-217（:139）
问题：a. align 失败只写一次 status(false)，没有定时重试，唯一重试是 `sync.buffered() > 5000`（:158），@depth@100ms 约每秒 10 个事件，约 8 分钟，期间簿空/过期。b. U 本位快照在缓冲为空时被接受（:139），第一个新事件 `U > id` 被判 gap → resync → 再取快照（权重 20/次），清淡合约上会循环。
没有的守卫/测试：没有缓冲溢出（MAX_BUFFERED_EVENTS）、对齐失败后恢复、期货空缓冲快照的测试。
代价：数据（盘口过期或消失；不会画出错的簿）；把握：a 7；b 6（依赖真实交易所事件节奏，没有实测）；整体 6

### R5 绘图层：工具/落点/测量/拖动状态散在十几个 let
位置：packages/chart/src/primitives/drawings.ts:802-811、:820-829、:863
问题：a. setTool 不清 `measure`：Shift 单击测量并点第二下 → 选「趋势线」→ 点图，click() 先判 `if (measure)` 收掉测量并 return true，这一击被吞，要点两下才画。b. setDrawings 清 measuring/measure 却不清 spec/pending：Shift 测量落第一点后来一次同步，第二击走正常 add，临时测量变成存档的「日期价格区间」。
没有的守卫/测试：没有测量后换工具、测量中 setDrawings 的测试。
代价：用户看到的（吞一击、多出不想要的图形）；把握：a 7；b 5

### R6 回放：模式/时钟/会话/回放账户/服务端时钟五处手工同步
位置：src/connections/sources/service-sources.ts:203-226（:216-218）；src/panels/chart/replay/replay-session.ts:101-122
问题：a. syncReplay 的 `.catch` 只把 sent 置 null，一次瞬时失败后浏览器与服务各走各的时钟，直到用户下次点播放/暂停。b. jumpToRealtime 里 `void finishReplayAccount()` 不等就 setReplay(null)/setMode(null)，结束失败时账户留在「回放中」而时钟已没了；exitReplay 不碰账户，我没找到观察者，待核对 src/execution 与 panels/replay-trading。
没有的守卫/测试：没读到服务同步失败、jumpToRealtime 失败的测试。
代价：数据（回放账户撮合时钟与图错位；模拟账户，不是真钱）+ 用户看到的；把握：a 7；b 5

### R7 go-to：模块级 Map + 定时器拼出的协调器
位置：src/panels/chart/timeframe/go-to.ts:35-184（take :121）
问题：`take(id, frame)` 在新连接建立时就取走并删除等待的区间（:121），不等 ready；新连接若 error（数据源没有这个周期），区间静默丢掉。
没有的守卫/测试：go-to.ts 本身没找到单测，仅间接靠 e2e。
代价：用户看到的（视图没跳到要的位置，没有解释）；把握：5

### R8 非时间柱（逐笔建柱）：阶段 + 队列
位置：src/panels/kit/order/trade-series.ts:62-255；src/panels/kit/paint/flow-client.ts:26-47
问题：a. 实时成交过量时 `today.trim(limit/2)` 后重发整份 `bars`（:116-118），trade-feed 做 `series.setData`，冲掉已 prepend 的「更早几天」（仅一天超过 MAX_BARS_PER_DAY（20000）根时）。c. flow-client 对 Worker 崩溃没有回调，图停在 loading/building 无错误。
没有的守卫/测试：未见 trade-series.test.ts（待核对）。
代价：数据（旧天消失）、用户看到的（永远在加载）；把握：a 6；c 7

### R9 画图 Worker 调度器：一个 draw 抛错，同帧其余脏面板不重画
位置：src/panels/kit/paint/paint-scheduler.ts:80-93；src/panels/kit/paint/paint-host.ts:112-118
问题：run() 先 `pending=false`，`job.dirty=false` 后 `job.draw()`；draw 抛异常，同帧后面还脏的 job 保持 dirty=true 但没再挂帧，盘口/磁带无新数据时可能永远不重画。
没有的守卫/测试：没读到 draw 抛错的用例。
代价：用户看到的（面板冻结在旧盘口/旧磁带，没有「断开」标识）；把握：7

### R10 图表渲染循环与手势：可空动画字段 + dirty 标志
位置：packages/chart/src/view/chart-view.ts:490-493、:586-587
问题：stopMotion 只停 fling 与 scroll 不停 zoomTarget；render 在宽高为 0 时直接 return 且 frameRequest 已清零，在途的 fling/scroll 停在半途，靠下一次 invalidate（resize）恢复。
没有的守卫/测试：view/interaction、chart-view 没有单测，靠 e2e。
代价：用户看到的（手感），不影响数据；把握：5

### R11 本地仓库回填：触发合并竞态与 clear() 并发
位置：packages/service/src/warehouse/backfill.ts:150-209；warehouse.ts:536-541
问题：a. runPending 的 while 退出后到 `.finally(() => running = undefined)` 之间有几个微任务的窗口，此时 trigger() 加进 pending 的无人处理，直到下一次触发，概率极低。b. clear() 不通知在跑的回填，其 fetch 在途返回后 put 会把部分数据写回刚清空的目录。
没有的守卫/测试：没读到触发竞态与 clear 并发的测试。
代价：数据（回填延迟到下次事件）；清空语义；把握：a 4、b 5

---

### 看过但判断为「不是问题 / 已显式化」的

- binance/book-sync.ts 是纯函数式显式状态机，问题只在外壳（第 4 条）；order-book.ts 整本即重置，序号由数据源负责。
- resample-feed.ts liveBars、wire/remote.ts subscribe 守卫完整，未发现竞态；src/time/ 无状态机。

### 跨条目的共同模式

1. 「终态」没有出口：datafeed 的 error/empty、指标 Entry 的 error、OKX 被拒绝、币安对齐失败、go-to 的 take 丢失。
2. 过期结果丢弃只做一半：重取×翻页、重取×loadUntil、loadBack×setData 之间没有统一代次号。
3. 数组/null 当阶段，出错分支忘了翻转（datafeed.pending、trade-series.queue、liveBars.queue、book-sync.synced）。
