# 把整个交易终端当作一个分布式系统：KATANAview 五条跨面板联动线的形式化验证、反例定位与最小统一联动内核设计

**研究快照（Baseline Snapshot）**：`XartLab/KATANAview` 主线提交 `origin/main` `@` `5767b37d2`（只读静态分析；不修改任何产品源码）  
**研究日期**：2027-01-01（在线标准与外部产品文档核查日期：`2027-01-01`）  
**证据类型标注约定**：全文严格区分四类证据，禁止混用：
- `[真实源码静态测量]`：直接从冻结快照 `5767b37d2` 源码文件、AST/正则扫描与行号审计获取的实测值；
- `[形式模型穷举检查]`：在严格同构的 TLA+ 规格（`models/AsIsTerminal.tla`、`models/UnifiedKernel.tla`）及其 1:1 显式状态广度优先搜索（BFS）检查器（`scripts/model_checker.py`）上获得的穷举状态探索与最短反例轨迹；
- `[随机故障注入模拟]`：在相同解耦状态机上通过固定随机种子运行的蒙特卡洛（$N = 10{,}000$ 条轨迹/配置）故障注入消融统计，含 95% Wilson/Newcombe 置信区间与双侧 Fisher 精确检验；
- `[架构预测模型]`：基于源码审计比例与内核代码量假设推算的胶水代码删减与重构收益区间，未做实际产品代码改写与真人用户实验。

---

## 摘要

个人算法交易终端常被当作单体前端应用开发，但在运行期同时耦合了主窗口、弹出子窗口、浏览器存储同步、本地执行网关 WebSocket/RPC、账本状态机与外部策略引擎实时推送，本质上是一个**存在异步延迟、乱序、重复、断线与局部状态漂移的分布式系统**。本文以 `XartLab/KATANAview`（`origin/main` `5767b37d2`）为研究对象，围绕其核心定位（以 ATAS X 为样板、所有面板连成一个整体的个人算法交易平台），对五条关键跨面板联动线——**L1 品种联动、L2 挂单与拖拽改价联动、L3 策略开仓联动、L4 历史成交回放联动、L5 账户全局隔离联动**——进行源码级因果拓扑抽取、形式化建模、解耦反例搜索、留一法消融与外部行业标准对照。

主要实证发现如下：
1. **现状碎片化量化 `[真实源码静态测量]`**：全仓扫描 `3,362` 个非测试 TypeScript 源文件（`488,538` SLOC，统一剔除块注释与行注释）并重点审计覆盖 L1–L5 的 **30 个核心联动文件**（`12,329` 总行 / `10,475` SLOC），发现系统并存 **6 套互不统一的联动机制**（M1 窗内 `link-bus` 与跨窗 `BroadcastChannel`、M2 `WorkspaceStore` 与 `localStorage`、M3 模块全局 `Map/WeakMap` 焦点通道、M4 各面板自写账户解析适配器、M5 分裂式订单拖拽投影层、M6 双源 WS/RPC 执行与引擎对账桥接）。其中 20 个纯前端联动胶水文件占 `2,279` SLOC。
2. **形式模型反例定位 `[形式模型穷举检查]`**：在共享完全相同环境与网络故障生成器（FIFO 队列乱序、网络消息重复投递、并发旧快照、延迟成交回退、引擎对账、断线漂移与非原子替单失败）的解耦显式状态模型中，现状基线 `B0_AsIs` 在深度 `1–3` 内违反全部 **7 条安全与一致性不变量（I1–I7）**（搜索达 500,000 状态上限、完整覆盖深度 11）。每一条反例均精确锚定至冻结源码文件与行号，并给出可在当前仓库直接复现的最小操作步骤，同时如实记录了仓库中已有的局部防护（如 `gateway.ts` 服务端 `amending` 锁、`orders.ts` 终态锁、`venue-reports.ts` 仅限 `engine` 提供商的 `realign` 与首次同步 `deferred` 防护、6 阶段 `OrderTraceDialog`）。
3. **最小统一联动内核（MUCK）与形式验证 `[形式模型穷举检查]`**：对照 FINOS FDC3 3.0（Context/Intent/DACP `traceId`）、ATAS X 与 TradingView 联动机制，提出由 6 条正交规则（**R1 单调品种 epoch、R2 下单上下文前置条件、R3 改单租约与显式失败告警、R4 单调成交与带水位线的对账自动净额化、R5 同步因果意图索引与原子回放、R6 原子账户屏障与重连快照同步**）组成的最小统一联动内核。值得注意的是，去循环化后的形式检查器真实捕获了初版 MUCK 草案中的 **3 处协议缺陷**（断线期跨账户 delta 渗漏、队列满时品种广播静默丢弃、交易所成交快于引擎同步导致理由未索引）；修复协议规则后，`B2_MUCK_Full` 在全部 **`197,724` 个可达状态**（完整深度 `20`，含乱序与重复投递）上穷举完成且违约率为 **0/7**。
4. **留一法消融实验 `[随机故障注入模拟]`**：在预注册高压力协议（$N = 10{,}000$ 轨迹/配置，$L = 40$ 步，$p_{\text{reorder}}=0.20, p_{\text{dup}}=0.20, p_{\text{delay}}=0.20, p_{\text{disconnect}}=0.15$）下，`B0_AsIs` 违约率为 **100.00%**（95% CI [99.96%, 100.00%]），`B2_MUCK_Full` 为 **0.00%**（95% CI [0.00%, 0.04%]）。逐一剔除 R1–R6 均导致显著违约跃升（去除 R1 致 I3 违约 7.68%，$p = 2.87e-238$；其余 R2–R6 剔除后违约率 71.82%–100.00%，均 $p < 10^{-300}$）。在事后增设的短时域非饱和敏感性实验（$L=10$，低故障率）中，各规则独立边际风险排序清晰显现（去除 R3 90.18% > 去除 R6 86.81% > 去除 R2 52.73% > 去除 R5 51.90% > 去除 R4 48.01% > 去除 R1 0.50%，全部 $p \le 1.67e-15$）。
5. **代码收敛量化与负面/条件性结果 `[架构预测模型]`**：预设假设 H5 的「净删减 $\ge 30\%$」结论**强烈依赖分母口径与新内核体积**：若以全部 30 个审计文件（`10,475` SLOC）为分母，在新增 420 SLOC 内核假设下净删减为 **16.19%**（`1696.1` SLOC），**未达 30% 阈值**；若聚焦 20 个纯前端胶水文件（`2,279` SLOC），420 SLOC 中心估计净删减 **35.05%**（$\pm 15$ pp 敏感性区间 `[20.05%, 50.05%]`），但在 3×3 联合敏感性矩阵（胶水占比 $\pm 15$ pp × 新内核 `420/600/800` SLOC）中仅 **4/9 单元超过 30%**。因此 H5 判定为**条件性成立**，并在第 2.4 节与第 7 节如实披露预注册偏离与敏感性边界。

---

## 1. 研究背景与系统定位

个人算法交易工作台的核心体验障碍，通常并不源自单一图表渲染或撮合接口性能，而是源于**多面板并行呈现同一资金与订单实体的分布式一致性失效**。参考行业样板 ATAS X 与 TradingView 的多窗联动定位，KATANAview 需要将图表（Chart + TradeOverlay）、深度盘口（DOM）、逐笔成交（Tape）、下单面板（Order Ticket）、账本表格（Positions / Orders / Trades）、策略运行中心（Run Center）以及交易复盘日志（Journal / Executions / Trips）组织为一个**行为连贯的单一状态机视图**。

从分布式系统理论视角看 [Lamport, 1978](https://doi.org/10.1145/359545.359563)，KATANAview 的浏览器主窗口、弹出子窗口（popout）、本地执行服务进程（`packages/service`）、交易账本（`packages/ledger`）与外部策略引擎（如 Nautilus 桥接）构成典型的**多节点异步消息系统**：
- 不同面板订阅不同的事件总线（内存回调、`BroadcastChannel`、`localStorage` `storage` 事件、WebSocket 推送、模块全局 `Map/WeakMap`）；
- 消息在跨窗与网络传输中无全局逻辑时钟或单调纪元（epoch），因此无法区分先发后至的旧状态覆盖；
- 交易命令（下单、改价、平仓）与状态查询（余额、持仓、委托列表）分别走独立路径，缺乏读写因果栅栏（causal barrier）与乐观更新租约（lease）。

本文按照「预注册假设 → 真实源码因果拓扑提取 → 严格同构形式化建模与解耦反例搜索 → 外部标准对照 → 最小统一内核与消融证明 → 碎片化量化与工程改造路线图」的实证研究范式展开，所有结论均回溯至冻结提交 `5767b37d2` 与可复现脚本输出。

---

## 2. 研究问题、预注册假设、基线与判定标准

所有核心研究问题（RQ1–RQ5）、可证伪假设（H1–H5）、不变量（I1–I7）与主要模拟参数均在运行任何脚本前锁定于 [`preregistration.md`](preregistration.md)。本节汇总预注册协议，并在第 2.4 节透明披露分析执行与独立审稿修订期间产生的全部偏离与事后操作化。

### 2.1 研究问题（RQ1–RQ5）
- **RQ1（现状一致性缺陷）**：在冻结快照 `5767b37d2` 中，L1–L5 五条联动线各自依赖哪些状态源与传输通道？在并发操作、跨窗异步、乱序、重复、延迟与断线重连条件下，是否违反七条核心安全/一致性不变量（I1–I7）？
- **RQ2（源码级反例与复现）**：形式检查器发现的每一类违约反例，是否都能精确映射到仓库真实文件、行号与可复现操作步骤，同时区分哪些路径已有局部防护？
- **RQ3（标准对照与最小统一内核）**：对照 FINOS FDC3 3.0、ATAS X 与 TradingView 的公开联动规范，需要哪些最小正交规则集合才能在统一故障模型下穷举满足 I1–I7？
- **RQ4（规则必要性消融）**：逐一移除最小内核的每一条规则（R1–R6），会重新释放哪些不变量违约？其在高压力长时域与非饱和短时域下的定量效应量（含 95% 置信区间与 Fisher 精确检验）是多少？
- **RQ5（碎片化与代码收敛量化）**：当前代码库存在多少处各写各的联动逻辑？在透明的敏感性假设与不同分母口径下，统一内核能净删减多少胶水代码？

### 2.2 七条形式不变量（I1–I7）
- **I1（账户全局隔离 / No Stale-Account Exposure）**：任何时刻，工作台激活账户 `activeAcct`、视图账户 `viewAcct`、账本表格作用域 `tableAcct` 与下单面板绑定账户 `ticketAcct` 必须一致，且表格中不得混入非激活账户数据（`~tableMixed`）。
- **I2（禁止旧上下文下单 / No Stale-Context Order）**：任何在断线态、品种未收敛（`ticketSym ≠ groupSym` 或 `ticketSymEp ≠ symEpoch`）或账户未收敛（`ticketAcct ≠ activeAcct` 或 `ticketAcctEp ≠ acctEpoch`）下发出的下单请求，必须被网关前置条件拒绝，不得进入执行通道（`~staleOrderAccepted`）。
- **I3（故障后最终一致与无状态回退 / Fault-Tolerant Convergence）**：在乱序、重复、延迟与断线重连下，不得发生订单成交量非单调回退（`~ord1Regressed`）、不得应用重连/切换前的旧纪元账户增量（`~staleDeltaApplied`）、重连并完成对账后不得残留远端漂移（`(~connected ∨ reconciling) ∨ ~remoteDrift`），且全部 `SYM` 广播排空后所有面板品种必须收敛至最新 `groupSym`。
- **I4（成交精确一次记账 / Exact-Once Accounting）**：任何真实成交在重复推送及引擎对账（`realign`）并发交错下，台账净持仓不得超过真实成交数量（`LedgerPos ≤ TrueExecQty`），禁止双重记账。
- **I5（挂单与拖拽改价一致 / Order & Drag-Modify Consistency）**：挂单处于拖拽改价待确认期（`dragPending`）时，图表渲染价格不得被并发旧快照弹回原价（`chartOrd1Price = leaseTarget`）；非原子撤旧下新失败时不得产生无显式告警的静默孤儿单（`ord1Status ≠ "orphan_unalerted"`）。
- **I6（策略开仓跨面板一致 / Strategy Execution Coherence）**：策略开仓事件经引擎同步排空后，台账持仓必须等于策略引擎持仓（`LedgerPos = enginePos`），且必须携带可追溯因果关联（`ledgerCausalLinked`）。
- **I7（历史成交因果回放一致 / Historical Fill Replay Alignment）**：点击历史成交执行回放跳转时，必须同时原子对齐该成交时刻的行情时间窗口（`replayTimeOk`）与对应的策略/订单因果理由（`replayRationaleOk`）。

### 2.3 预注册假设、基线与实证判定结果总览

对比基线定义：`B0`（As-Is 现状，无 R1–R6）、`B1`（FDC3-Lite：仅事件广播上下文与意图分发，无交易租约/单调台账/重连屏障）、`B2`（完整 MUCK，启用 R1–R6）。

| 假设编号 | 预注册核心陈述 | 预注册判定标准 | 实证结果 `[证据标签]` | 最终判定 |
| :--- | :--- | :--- | :--- | :--- |
| **H1** | 现状 B0 存在跨越账户、品种、订单与策略的实质性违约 | 形式检查在 `B0` 找到 $\ge 5/7$ 不变量反例且每条映射至真实 `file:line` | `[形式模型穷举检查]` `B0_AsIs` 在深度 `1–3` 违反 **7/7**（I1–I7）；`[真实源码静态测量]` 全部精确锚定至冻结源码并附仓库复现步骤 | **支持（Supported）** |
| **H2** | 仅采用无版本上下文广播（B1）无法阻止跨面板交易安全违约 | 结构分析/模型表明仅品种广播仍遗留账户隔离、下单校验、改单租约、台账去重与重连漂移违约 | `[形式模型穷举检查]` 消融 `MUCK \ R2..R6` 均释放 I1/I2/I3/I4/I5/I6/I7；`[架构对照]` FDC3 3.0 协议层未定义执行网关前置校验与台账对账语义（注：`B1` 未单独跑完整蒙特卡洛，见第 2.4 节偏离说明） | **结构支持（Structural Support，见偏离披露）** |
| **H3** | MUCK（R1–R6）在相同故障域下穷举满足全部 7 条不变量 | `B2_MUCK_Full` 穷举状态空间无反例，且蒙特卡洛 $N=10{,}000$ 违约率 `0.00%` | `[形式模型穷举检查]` `B2_MUCK_Full` 穷举 **`197,724` 状态**（完整深度 `20`），**0/7 违约**；`[随机故障注入模拟]` `L=40` 与 `L=10` 均 **0.00%** [0.00%, 0.04%] | **支持（Supported）** |
| **H4** | R1–R6 中每一条均严格必要、不可省略 | 留一法剔除任意 $R_k$ 均在 BFS 中触发违约，且蒙特卡洛违约率相对 `B2` 显著上升（Fisher $p < 0.001$ 且 95% CI 下界 $> 0.05\%$） | `[形式模型穷举检查]` 剔除 R1–R6 分别释放 `I3 / I2 / I5 / I3,I4,I6 / I6,I7 / I1,I3`；`[随机故障注入模拟]` `L=40` 违约率 **7.68%–100.00%**，95% CI 下界 $\ge 7.17\%$，全部 $p \le 2.87e-238$ | **支持（Supported）** |
| **H5** | 当前存在显著碎片化（$\ge 15$ 文件、$\ge 3$ 机制），且 MUCK 净删减 $\ge 30\%$ 联动胶水代码 | 静态盘点满足碎片化下限，且模型化净删减比例 $\ge 30\%$ | `[真实源码静态测量]` 检出 **30 文件 / 6 套机制**（满足碎片化下限）；`[架构预测模型]` 全部 30 文件口径净删减 **16.19%**（未达 30%），20 前端胶水文件口径在 420 SLOC 下为 **35.05%**，3×3 联合敏感性仅 **4/9 单元 $\ge 30\%$** | **部分/条件性支持（Conditional，全口径未达 30%）** |

### 2.4 相对预注册方案的偏离与事后操作化披露（Deviations from Preregistration）

遵循严格科研透明原则，以下五项在执行或独立审稿修订过程中产生的操作化与偏离全部如实单列，不得事后改写 `preregistration.md`：
1. **H5 分母口径与新内核代码量假设**：`preregistration.md` 规定了「净删减 $\ge 30\%$ 联动胶水代码」，但未预先锁定「30 个全部审计文件（含 `store.ts`、`venue-reports.ts` 等核心存储/对账引擎）」还是「20 个纯前端联动胶水文件」作为分母，也未预先锁定新 MUCK 内核实现体积（`420` SLOC 为架构预测估计值）。本文同时报告两种分母，并补充 3×3 联合敏感性矩阵（胶水比例 $\pm 15$ pp 严格截断于 `[0.0, 1.0]` × 新内核 `420 / 600 / 800` SLOC），将 H5 如实判为条件性成立。
2. **B1（FDC3-Lite）未单独执行蒙特卡洛模拟**：`preregistration.md` 将 `B1` 列为对照基线之一，但本文仅在第 5 节对 FINOS FDC3 3.0 协议规范进行了系统性结构对照，未为 `B1` 构建独立的第八/第九套状态机仿真配置（不过 `MUCK \ {R2,R3,R4,R5,R6}` 即等价于仅保留 R1 品种广播的上下文总线行为）。该项在局限性中明示为「未执行」。
3. **增设事后探索性非饱和敏感性套件（$L=10$）**：在预注册的高压力参数（$L=40, p_{\text{reorder}}=p_{\text{dup}}=p_{\text{delay}}=0.20, p_{\text{disconnect}}=0.15$）下，1 步即可触发的持久型缺陷（如去除 R3、R6 或 R5）违约率饱和于 99.9%–100.0%。为在不触顶的区间分辨各规则相对风险排序，本文在保留锁定 $L=40$ 主结果的基础上，额外增设并明确标注了非预注册的探索性短时域套件（$N=10{,}000, L=10, p_{\text{fault}}=0.10, p_{\text{disconnect}}=0.05$）。
4. **有界 BFS 状态上限触发说明**：显式状态检查器设定 `BFS_STATE_CAP = 500,000`。其中 `B2_MUCK_Full`（`197,724` 状态）及 `Ablation_No_R1/R2/R3/R5/R6` 五个消融配置均**100% 穷举完毕**；`B0_AsIs`（完整深度 `11`）与 `Ablation_No_R4`（完整深度 `16`）因缺乏 `R4` 单调成交量保护导致 `FILL_STALE` 反复重置 `ord1_filled` 形成状态重入循环而触及 500,000 状态上限，二者在触限前已于深度 `1–3` 捕获全部目标反例。
5. **模型检查引擎**：因当前测试环境未安装 Java/TLC 运行时，TLA+ 文件（`models/AsIsTerminal.tla` 与 `models/UnifiedKernel.tla`）未通过 TLC 二进制运行，而是由严格 1:1 同构的 Python 显式 BFS 检查器（`scripts/model_checker.py`）完成状态探索；已在第 8 节明确标注「TLC 未在本机运行」。

---

## 3. 方法：源码因果拓扑提取与当前架构剖析 `[真实源码静态测量]`

我们对 `XartLab/KATANAview`（`origin/main` `5767b37d2`）的 `src/` 与 `packages/{execution,ledger,service,replay-engine,chart,market}/src` 共 `3,362` 个非测试 TypeScript 文件执行静态依赖与状态流追踪，重点逐行审计跨越 L1–L5 的 30 个协调模块，抽取出真实的状态源、传输渠道与面板投影路径（图 1）。

![Figure 1: KATANAview 现状（As-Is@5767b37d2）五条联动线的因果拓扑与 6 套碎片化协调通道](assets/causal-topology.png)

### 3.1 五条联动线的真实数据流与已知局部防护

1. **L1（选品种同步）**：主窗口由 `src/workspace/store.ts` 与 `src/workspace/model.ts` 维护分组 `group` 并向窗内 `link-bus.ts`（`Map<widgetId, Set>`）派发 `dispatch({ type: 'symbol', ... })`，再经 `link-bridge.ts` 转发至跨窗口 `BroadcastChannel`。**缺陷**：消息既无单调递增 `epoch`/`seq`，也无接收确认（ACK）；跨窗异步乱序到达时，旧品种广播可覆写较新品种状态；下单面板在品种切换传播窗口内可继续以旧 `instrument` 提交订单。**已有局部防护**：`src/panels/order-ticket/OrderTicketBody.tsx:58–70` 中回放模式 `ReplayTicket` 使用了 `key={ticketKey(account.id, instrument)}`（`L63`）在账号或品种变化时强制重置本地表单，但未与外部联动组 epoch 做提交前一致性校验。
2. **L2（挂单与拖拽改价一致）**：挂单同时呈现于图表 `TradeOverlay.tsx` + `order-layer/pill-state.ts` + `use-order-drag.ts`、盘口 `use-panel-trading.ts` 及委托列表 `OrdersBody.tsx`。**已有局部防护**：服务端 `packages/execution/src/gateway.ts:1016–1048` 已实现 `amending` 并发锁与 `reconcileAmendments()`；客户端 `src/execution/client.ts:527–535` 在下单前提供 `guarded(...)` 保护，且 `replace()`（`L754–761`）在撤单前先执行 `await check(request)` 预检。**核心缺陷**：(a) `link-bridge.ts:28–36` 仅桥接部分消息类型，跨弹窗时显式丢弃 `orderDraft`、`orderEdit` 与 `reportTime`；(b) 图表拖拽改价后，当执行网关返回 `ok: true, pending: true` 时，`pill-state.ts:67–70` 立即释放本地 `hold` 锁，若交易所并发推回改价前的旧快照，价格线会瞬间弹回旧价（snap-back）；(c) `client.ts:754–761` 的 `replace()` 仍是客户端两步式 `cancel()` 后 `place()`，一旦撤单成功而新单被拒或网络中断，形成无显式告警的撤单孤儿态。
3. **L3（策略开仓跨面板一致）**：外部策略引擎（如 Nautilus）一方面通过 `sharedEngine` 0.5 秒帧直推至 `RunCenter`（`src/panels/run-center/strategy/use-instance-view.ts`）并经由 `WeakMap` 通道 `instance-focus.ts` 和 `instance-trades.ts` 渲染至图表；另一方面由 `packages/service/src/engines/engine-ledger.ts` 翻译为 `VenueSnapshot` 写入权威台账 `packages/ledger`。**已有局部防护**：`packages/ledger/src/actions/orders.ts:130–146` 已实现终态锁（拒绝回退已终结订单）及 OKX `lateFill` 时的 `filledQty >= order.filledQty` 检查；`packages/execution/src/venue-reports.ts:1286–1294` 已有首次同步 `deferred` 防重机制，`L747` 为策略成交写入 `by: 'strategy'` 标签；`use-instance-view.ts:74–99` 已提供 `priorTrades` 到达价回填与图表 `symbol + showRange` 跳转。**核心缺陷**：(a) `orders.ts:154–171` 对**非终态**订单更新缺少 `filledQty` 单调递增校验，迟到旧帧可令成交量倒退；(b) `venue-reports.ts:1032–1059` 针对 `identity.provider === 'engine'`（**严格限定于策略引擎提供商**；普通交易所路径使用 `'check'` 而非 `'realign'`）在真实成交尚未入账前会写入合成成交键 `execId: "reconcile:" + at`（`L1051`），当真实 `execId` 随后抵达时，`trades.ts:209–212` 基于精确键匹配无法识别二者为同一笔成交，触发净持仓双重记账；且当 `execId` 缺失时，`trades.ts:210` 回退至批内相对序号去重，跨批次重排即可失效；(c) `engine-ledger.ts:202–206` 写入台账时 `clientId: null` 且不创建关联 `Intent`，`reportKey`（`L116–133`）也未覆盖持仓与余额变化，导致 `provenance.ts:27–31` 无法解析来源策略而返回 `strategy: 'unknown'`。
4. **L4（历史成交回放）**：`packages/ledger/src/order-trace.ts:76–91` 与 `src/panels/ledger-tables/OrderTraceDialog.tsx:148–202` 已构建**6 阶段**订单链路视图（`intent` 意图 → `gate` 网关 → `venue` 场所 → `fill` 成交 → `ledger` 台账 → `chart` 图上）。**核心缺陷**：(a) `TradesBody.tsx:94–96` 与 `ExecutionsPage.tsx:73–80` 点击成交行时仅切换品种或弹窗，不发送带时间戳的图表定位意图；(b) `TripsPage.tsx:139–142, 189–197` 通过 `trip-focus.ts:16–29` 执行非原子的两步式 `dispatch(symbol)` + `dispatch(showRange)`，跨组件/跨窗易错配；(c) 因策略引擎路径未将结构化 `Intent` / `signalId` / `strategyVersionId` 写入台账因果索引，回放成交时「意图」阶段缺乏策略触发理由，无法完成「回到那一刻行情 + 策略理由」的闭环。
5. **L5（账户全局隔离）**：**核心缺陷**：(a) `src/workspace/store.ts:408–410, 572–584, 1708–1714, 2765–2770` 将账户状态拆分为 `prefs.tradeAccount` 与 `prefs.viewAccount`，切换账户视图时仅更新 `viewAccount` 而不联动 `tradeAccount`；(b) `src/panels/kit/order/trade-accounts.ts:14–15, 31–52` 存在两套截然相反的断线策略：`pickClickAccount`（仅 DOM 使用）采用 fail-closed `clickHold` 锁定原账户，而 `pickTradeAccount`（OrderTicket、Accounts 等多面板使用）在原账户失联时**静默回退至 `choices[0]`**（另一账户）；(c) 账本视图作用域不一致：`PositionsBody.tsx:161–176` 已通过 `useBookOverview`（`L162`）与 `scoped`（`L173`）实现按账户范围过滤，但 `OrdersBody.tsx:42, 50–64` 与 `TradesBody.tsx:44, 47–60` 在非 `todayView` 分支下顶部显示绑定 `tradeAccount` 的 `AccountStrip`（`AccountStrip.tsx:40`），表体却呈现多账户合并行（而 `todayView` 下直接隐藏 `AccountStrip`）；`TradeOverlay.tsx:94, 98–99, 178–180` 中 `positionAccount` 默认为 `'auto'`、`tradesAccount` 默认为 `ALL_ACCOUNTS`、`orderAccount` 回退至 `simulation`，并在 `L178–180` 执行跨账户 `idleOrders` / `queryAll` 读取。

---

## 4. 形式化建模与去循环化反例搜索 `[形式模型穷举检查]`

### 4.1 非循环建模原则与 TLA+ / Python 1:1 严格同构

为杜绝「规则开关直接禁用环境故障」导致的循环证明（circular reasoning），本文构建的 TLA+ 规格（`models/AsIsTerminal.tla` 与 `models/UnifiedKernel.tla`，均采用与 `MODULE` 同名的 PascalCase 命名并符合仓库 `.ls-lint.yml` 规范）及其 1:1 同构显式状态 BFS 检查器（`scripts/model_checker.py`）严格遵守**环境-协议解耦原则**：
- **30 个状态变量与 14 类迁移完全同构**：涵盖账户与连接态（`activeAcct`, `acctEpoch`, `viewAcct`, `tableAcct`, `tableMixed`, `ticketAcct`, `ticketAcctEp`, `connected`, `dcUsed`, `reconciling`, `remoteDrift`, `staleDeltaApplied`）、品种上下文（`groupSym`, `symEpoch`, `domSym`, `domSymEp`, `ticketSym`, `ticketSymEp`）、下单前置结果（`staleOrderAccepted`）、两张并发订单（手工挂单 Order 1 的价格/已成交量/回退标记/孤儿状态/拖拽租约，以及策略单 Order 2 的引擎持仓/已见成交键集合 `seenExecs`/水位对账调整量 `reconcileAdj`/因果关联/理由索引）、历史回放结果与**真实 FIFO 网络队列 `netQueue`**（保留到达顺序，不做字典序排序）。
- **所有 8 套配置共享完全相同的故障生成器**：在 `B0_AsIs`、`B2_MUCK_Full` 与 6 套消融配置中，环境均以完全相同的使能条件注入品种切换（两次切换 `S1 -> S2 -> S1` 形成真实乱序窗口，**零人工构造幽灵包**）、FIFO 任意索引乱序投递与网络重复投递（`keepDup=TRUE`）、并发旧订单快照（`ORD_STALE`）、迟到旧成交更新（`FILL_STALE`）、非原子替单失败、策略引擎异步同步（`ENG_SYNC` + `REAL_FILL`）、引擎 `realign`、账户切换旧增量（`ACCT_DELTA`）以及断线→远端漂移→重连。协议规则 R1–R6 **仅决定终端与网关如何处理、过滤、加租约、去重或屏障同步这些事件**。

### 4.2 形式验证捕获的初版 MUCK 协议缺陷（真实发现）

去循环化改造带来了最具说服力的形式化方法收益：在将 8 套配置切换至统一故障生成器后，BFS 检查器在初版 `B2_MUCK_Full` 草案中真实捕获了 **3 处非平凡协议缺陷**：
1. **缺陷 D1（违约 I1，深度 2）**：`EnvDisconnect_FailClosed -> Deliver_ACCT_DELTA_Applied(A2, ep=0)`。当断线期间队列中存在带当前 epoch 的异账户增量包 `ACCT_DELTA(A2, ep=0)` 时，初版 R6 仅拦截 `reconciling ∨ ep < acct_epoch`，未拦截「断线态（`~connected`）」及「账户标识不匹配（`pkt.acct ≠ activeAcct`）」，导致 `A2` 增量渗入 `A1` 视图。**协议修正**：R6 必须要求 `connected ∧ ~reconciling ∧ ep = acctEpoch ∧ pkt.acct = activeAcct` 四条件同时成立方可应用账户增量。
2. **缺陷 D2（违约 I3，深度 3）**：`DragModifySubmit -> StrategySignalOpen -> SwitchGroupSymbol(S2, ep=1)`。当拖拽与策略开仓占满有界队列后，初版 `SwitchGroupSymbol` 未检查队列背压而静默丢弃了 `SYM(S2, ep=1)` 广播，导致队列排空时 `groupSym = S2 ≠ domSym = S1`。**协议修正**：关键上下文广播不得静默丢包，须受控背压/可靠入队（或以最新 epoch 覆写旧 `SYM` 槽位）。
3. **缺陷 D3（违约 I7，深度 3）**：`StrategySignalOpen(E1, causal=True) -> Deliver_REAL_FILL(E1) -> ClickHistoricalFill(rationale=False)`。当交易所真实成交推送（`REAL_FILL`）在网络乱序中**早于**策略引擎同步（`ENG_SYNC`）抵达台账时，若策略意图理由（`rationale_indexed`）依赖异步 `ENG_SYNC` 才写入，则用户立即点击新到成交将丢失策略理由！**协议修正**：R5 要求策略提交订单时**同步持久化 `Intent` 至因果索引**（以 `clientOrderId/intentId` 绑定），使早到的 `REAL_FILL` 亦能即时关联策略理由。

### 4.3 全部 8 套配置的显式状态 BFS 穷举检查结果

模型有界域：`Accounts = {A1, A2}`, `Symbols = {S1, S2}`, `MaxOrders = 2`, `MaxSymEpoch = 2`, `MaxAcctEpoch = 1`, `MaxDisconnectCycles = 1`, `MaxQueue = 3`, `IncludeDuplicateDelivery = True`, `BFS_STATE_CAP = 500,000`。

| 配置 ID | 规则说明 | 探索状态数 | 探索迁移数 | 穷举完毕 | 违约不变量 | 最短反例深度 |
| :--- | :--- | ---: | ---: | :--- | :--- | :--- |
| `B0_AsIs` | 基线现状（无 R1–R6） | 500,000 | 4,143,220 | 否（达 500,000 上限，完整覆盖深度 11） | I1, I2, I3, I4, I5, I6, I7 | I1:d=1, I2:d=2, I3:d=2, I4:d=3, I5:d=1, I6:d=2, I7:d=3 |
| `B2_MUCK_Full` | 完整 MUCK（启用 R1–R6） | 197,724 | 1,602,950 | 是（穷举完毕） | 无（0/7） | — |
| `Ablation_No_R1` | 消融 MUCK \ R1（去单调品种 epoch） | 237,088 | 1,924,720 | 是（穷举完毕） | I3 | I3:d=4 |
| `Ablation_No_R2` | 消融 MUCK \ R2（去下单前置条件） | 392,846 | 3,076,307 | 是（穷举完毕） | I2 | I2:d=2 |
| `Ablation_No_R3` | 消融 MUCK \ R3（去改单租约与显式告警） | 192,600 | 1,566,370 | 是（穷举完毕） | I5 | I5:d=1 |
| `Ablation_No_R4` | 消融 MUCK \ R4（去单调成交与水位对账） | 500,000 | 4,148,417 | 否（达 500,000 上限，完整覆盖深度 16） | I3, I4, I6 | I3:d=2, I4:d=3, I6:d=3 |
| `Ablation_No_R5` | 消融 MUCK \ R5（去因果索引与原子回放） | 197,724 | 1,602,950 | 是（穷举完毕） | I6, I7 | I6:d=2, I7:d=3 |
| `Ablation_No_R6` | 消融 MUCK \ R6（去账户屏障与重连快照） | 300,766 | 2,471,589 | 是（穷举完毕） | I1, I3 | I1:d=1, I3:d=3 |

**核心结论**：修复 D1–D3 协议细节后，`B2_MUCK_Full` 在全部 **`197,724` 个可达状态**（完整覆盖至最大深度 `20`，含乱序与重复投递）上**100% 穷举通过全部 7 条不变量（0 违约）**；而 `B0_AsIs` 在深度 `1–3` 即触发全部 7 条不变量违约，且六项单规则消融精确对应各自保护的不变量集合，无任何冗余规则。

### 4.4 七条基线反例的源码精确锚定与仓库最小复现步骤

下表将 `B0_AsIs` 的每条形式反例精确回溯至冻结快照 `5767b37d2` 的源码行号，注明仓库已有防护边界，并给出可在仓库本地直接复现的最小步骤：

| 不变量 | 形式最短反例轨迹 `[形式模型穷举检查]` | 冻结源码精确锚点与已有防护边界 `[真实源码静态测量]` | 仓库最小复现步骤 |
| :--- | :--- | :--- | :--- |
| **I1（账户隔离）** | 深度 1：`SwitchViewAccountOnly(A2)`；另在断线路径：`EnvDisconnect_SilentFailover(A2)` | `src/workspace/store.ts:408–410, 572–584, 1708–1714, 2765–2770`（`viewAccount` 与 `tradeAccount` 分离）；`src/panels/kit/order/trade-accounts.ts:14–15, 31–52`（`pickTradeAccount` 静默回退 `choices[0]` vs `pickClickAccount` 的 `clickHold`）；`OrdersBody.tsx:42, 50–64` & `TradesBody.tsx:44, 47–60`（非 `todayView` 顶部单账户 `AccountStrip` 配多账户表体；注：`PositionsBody.tsx:161–176` 已按 `scope` 过滤）；`TradeOverlay.tsx:94, 98–99, 178–180`（`tradesAccount` 默认 `ALL_ACCOUNTS`，`orderAccount` 回退 `simulation`） | 1. 打开工作台加载账户 A1 与 A2，打开 OrderTicket、Orders 与 Trades（非「今日」视图）。<br>2. 在账户侧栏切换浏览账户至 A2，观察 `prefs.viewAccount` 变更而 OrderTicket 仍保持 `tradeAccount=A1`，且 Orders/Trades 表体混显双账户记录。<br>3. 断开 A1 连接，观察 `pickTradeAccount` 静默把 OrderTicket 切换至 `choices[0]`（A2），而 DOM 保持 `clickHold`。 |
| **I2（旧上下文下单）** | 深度 2：`SwitchGroupSymbol(S2,ep=1) -> SubmitOrder_AcceptedStale(sym=S1!=grp:S2)` | `src/panels/kit/link-bus.ts:25–155` 与 `src/panels/kit/link-bridge.ts:15–107`（无单调 epoch 与 ACK）；`src/panels/order-ticket/OrderTicketBody.tsx:45, 74`（注：`L58–70` 回放模式 `ReplayTicket` 有 `key` 重置但无外部组 epoch 校验）；`src/execution/client.ts:527–535`（`guarded(...)` 不校验前端联动组 `symEpoch` / `acctEpoch`） | 1. 主窗口与弹出窗口（popout）同属联动组 G1，均处于 S1。<br>2. 在主窗口将 G1 快速切至 S2，并在 `BroadcastChannel` 送达前（或断线重连瞬态）于子窗口 OrderTicket 点击下单。<br>3. 请求以旧 `S1` 发出并被客户端网关接受，不因联动组 epoch 过期而拒绝。 |
| **I3（乱序与断线收敛）** | 深度 2（成交回退）：`Order1PartialFill(1) -> Deliver_FILL_STALE_Regress(0)`；深度 3（重连漂移）：`EnvDisconnect -> EnvRemoteDrift -> EnvReconnect_NoSnapshotBarrier`；深度 4（品种乱序，`No_R1`）：`Switch(S2,1) -> Switch(S1,2) -> Deliver(S1,2) -> Deliver(S2,1)` | `packages/ledger/src/actions/orders.ts:154–171`（非终态更新缺失 `filledQty` 单调检查；注：`L130–146` 已有终态锁与 OKX `lateFill` 检查）；`src/panels/kit/link-bus.ts` & `link-bridge.ts`（无单调 epoch 过滤）；`src/execution/client.ts`（重连恢复缺少「先快照屏障、再放行增量」状态机） | 1. 对非终态部分成交订单先后喂入 `filledQty=1` 与迟到的 `filledQty=0`（状态仍为 `partially_filled`/`open`），`orders.ts:154–171` 允许成交量回退。<br>2. 断线期间在外部修改挂单/持仓后重连，无强制对账屏障，旧增量与局部漂移并存。 |
| **I4（精确一次记账）** | 深度 3：`StrategySignalOpen(E1) -> EngineRealign_SyntheticExecId(reconcile:1) -> Deliver_ENG_SYNC(E1)` | `packages/execution/src/venue-reports.ts:1032–1059`（**仅限 `identity.provider === 'engine'`** 的 `realign` 分支在 `L1051` 生成合成 `execId: "reconcile:" + at`；普通交易所用 `'check'`；注：`L1286–1294` 已有首次同步 `deferred` 防护）；`packages/ledger/src/actions/trades.ts:209–212`（精确 `execId` 去重不识别合成键与真实 `execId` 对应关系，且 `execId` 缺失时用批内相对序号兜底） | 1. 启动外部策略引擎（`provider === 'engine'`）并触发一笔开仓成交 `E1`。<br>2. 在真实成交推送到达前触发一次引擎对账 `realign`，台账写入 `reconcile:<at>` 使持仓变为 1。<br>3. 随后真实 `E1` 到达，`trades.ts:209–212` 未匹配 `reconcile:<at>` 再次记账，净持仓变为 2（双算）。 |
| **I5（挂单与拖拽改价）** | 深度 1：`NonAtomicReplaceFail_SilentOrphan`；另深度 2（拖拽弹回）：`DragModifySubmit_NoLease(101) -> Deliver_ORD_STALE_SnapBack(100)` | `src/panels/chart/trade/order-layer/pill-state.ts:67–70, 90–114` & `use-order-drag.ts:103–147`（网关返回 `ok: true, pending: true` 后即撤除 `hold`，并发旧快照将价格线拉回原价；注：`packages/execution/src/gateway.ts:1016–1048` 已有服务端 `amending` 锁）；`src/execution/client.ts:754–761`（`replace()` 在 `await check(request)` 之后顺序调用 `cancel()` 与 `place()`，非原子且无显式孤儿告警状态）；`link-bridge.ts:28–36`（跨窗丢弃 `orderEdit`/`orderDraft`） | 1. 在图表上拖拽挂单从 100 至 101，若服务端返回 `pending: true` 后收到旧快照 100，`pill-state.ts:67–70` 导致价线弹回 100。<br>2. 在不支持原生改价的场所触发 `replace()`，模拟 `cancel()` 成功而随后 `place()` 失败，原单消失且无强制人工接管告警。 |
| **I6（策略开仓一致）** | 深度 2：`StrategySignalOpen(E1,causal=False) -> Deliver_ENG_SYNC(E1,causal=False)` | `packages/service/src/engines/engine-ledger.ts:116–133, 202–206`（写入台账时 `clientId: null`、无 `Intent`，`reportKey` 遗漏持仓与余额字段）；`src/panels/chart/trade/instance-trades.ts`（图表侧从 `EngineSnapshot` 独立投影订单/成交，与台账构成双源）；`packages/ledger/src/provenance.ts:27–31`（策略来源退化为 `strategy: 'unknown'`；注：`venue-reports.ts:747` 虽标记 `by: 'strategy'`，但无具体策略实例/信号 ID） | 1. 在策略运行中心启动策略并开仓。<br>2. 观察 `RunCenter` / `InstanceFocus` 图表叠加层与台账 `Orders/Trades`：策略实例快照已更新，台账记录的 `clientId` 为 `null` 且 `provenance` 返回 `strategy: 'unknown'`，双源口径脱节。 |
| **I7（历史成交因果回放）** | 深度 3：`StrategySignalOpen(E1,causal=False) -> Deliver_ENG_SYNC(E1,causal=False) -> ClickHistoricalFill_SymbolOnlyNoRationale` | `src/panels/trades/TradesBody.tsx:94–96` & `ExecutionsPage.tsx:73–80`（点击历史成交不发送带时间戳的图表定位意图）；`src/panels/journal/TripsPage.tsx:139–142, 189–197` & `trip-focus.ts:16–29`（非原子两步 `symbol` + `showRange` 派发）；`packages/ledger/src/order-trace.ts:76–91` & `OrderTraceDialog.tsx:148–202`（虽具 **6 阶段** `intent/gate/venue/fill/ledger/chart` 视图，但策略引擎成交缺失 `Intent` 与 `signalId` 理由载荷） | 1. 在 `TradesBody` 或 `ExecutionsPage` 点击任意历史成交行，图表未跳至该成交时刻。<br>2. 在 `OrderTraceDialog` 打开策略引擎生成的成交追踪，6 阶段视图中的「意图（intent）」阶段缺失策略版本、触发信号与参数快照。 |

---

## 5. 外部行业标准与竞品对照分析

为确保最小统一联动内核（MUCK）既吸收金融桌面互操作标准优势，又补齐实盘算法交易终端缺失的强一致执行语义，我们对 FINOS FDC3 3.0 官方规范、ATAS X 官方文档与 TradingView 官方文档进行了核查（所有在线文档核查日期：`2027-01-01`；对闭源软件未公开的内部线程/状态机实现一律标注「闭源无公开规范，查不到」）。

| 维度 | FINOS FDC3 3.0 公开规范 | ATAS X 公开文档（KATANAview 样板） | TradingView 公开文档 | KATANAview 现状（`5767b37d2`） | MUCK 最小统一内核 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **品种/上下文通道（L1）** | 命名 User/App Channels，支持 `getCurrentContextWithMetadata` 与 `clearContext`（[FDC3 Channel Spec](https://fdc3.finos.org/docs/api/ref/Channel)）；DACP 强制 `ContextMetadata` 与 `traceId` / `antiReplay`（[FDC3 DACP](https://fdc3.finos.org/docs/next/api/specs/desktopAgentCommunicationProtocol)） | 颜色分组联动主图/盘口/逐笔；支持 Cross Trading 跨品种关联（标注 `Cross:` 徽章，[ATAS Cross Trading](https://help.atas.net/en/articles/17216807-cross-trading)）；*内部消息队列与版本机制：闭源无公开规范，查不到* | 布局内按图标组同步 Symbol / Crosshair / Interval / Time / Date range（[TV Layout Sync](https://www.tradingview.com/support/solutions/43000629992-how-to-sync-the-charts-of-my-layout/)）；桌面端支持跨标签颜色联动（[TV Desktop Notes](https://www.tradingview.com/support/solutions/43000673888-tradingview-desktop-releases-and-release-notes/)）；*内部同步锁：闭源无公开规范，查不到* | `link-bus` + `BroadcastChannel` 无 `epoch`/ACK；跨窗丢弃 `orderDraft/orderEdit/reportTime` | **R1**：单调 `(groupId, symEpoch)` 全面板 LWW 过滤 + 跨窗可靠同步 |
| **执行前置安全（L1+L5）** | 仅定义 `raiseIntent` / `fdc3.nothing` 路由契约（[FDC3 Intents Spec](https://fdc3.finos.org/docs/intents/spec)），**不定义交易网关防陈旧下单校验** | Smart DOM 明确提示已打开模块**不会自动同步交易参数**，须人工核对（[ATAS Smart DOM](https://help.atas.net/en/articles/17216902-smart-dom-trading-panel)） | 桌面端发布日志多次记录经纪商账户持久化与多标签同步修复（[TV Desktop Notes](https://www.tradingview.com/support/solutions/43000673888-tradingview-desktop-releases-and-release-notes/)） | `client.ts` 无 `symEpoch`/`acctEpoch` 校验；`pickTradeAccount` 断线静默切 `choices[0]` | **R2 + R6**：网关强制前置校验 `(connected, symEpoch, acctEpoch)` + 全局 fail-closed `clickHold` |
| **挂单与拖拽改价（L2）** | 无订单状态机或乐观改价租约规范 | 图表与 Smart DOM 联动改单；*乐观锁/撤旧下新原子机制：闭源无公开规范，查不到* | 图表拖拽改单与经纪商面板联动；*内部改单租约：闭源无公开规范，查不到* | 服务端 `gateway.ts` 有 `amending` 锁，但前端 `pill-state.ts` 在 `pending` 态撤锁导致弹回；`replace()` 非原子 | **R3**：端到端单调改单租约（Lease）屏蔽旧快照 + 非原子替单失败显式告警状态 |
| **台账一致性与策略联动（L3）** | 跨代理桥接 BCP/BMP 仅负责消息路由（[FDC3 Bridging Spec](https://fdc3.finos.org/docs/agent-bridging/spec)），不含账本 CRDT/去重语义 | *策略引擎与主账本对账协议：闭源无公开规范，查不到* | 策略回测/图表一体化，实盘委托依赖经纪商回报；*账本对账细节：闭源无公开规范，查不到* | 引擎 `realign` 生成合成 `reconcile:<at>` 致双算；非终态成交量缺单调保护；`engine-ledger.ts` 缺 `Intent` | **R4 + R5**：非终态单调成交守卫 + 带水位线的对账自动净额化 + 同步因果 `Intent` 索引 |
| **历史回放联动（L4）** | 可用 `Context` + `Intent` + `traceId` 表达一次性定位请求，但需应用自定义原子载荷 | Chart 支持 Real-Time Mode 与 Historical Mode 切换（[ATAS Chart Window](https://help.atas.net/en/articles/17216718-chart-window)），Tape 支持历史模式同步打开（[ATAS Historical Tape](https://help.atas.net/en/articles/17216844-how-to-open-tape-in-historical-mode)） | Bar Replay 支持多图/多周期历史同步与一键回到实时（[TV Bar Replay](https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/)） | `TradesBody`/`ExecutionsPage` 不跳时间；`trip-focus.ts` 两步非原子派发；策略成交缺 `Intent` 理由 | **R5**：原子 `ReplayIntent(execId, symbol, ts, intentId)` 同步定位行情窗口与 6 阶段因果理由 |

**对照启示**：借鉴 FINOS FDC3 3.0 的「强类型 Context + 显式 Intent + DACP `traceId`」可以优雅解决前端 M1/M3 通道碎片化，但**单纯引入 FDC3-Lite（基线 B1）无法解决金融交易终端独有的 I1–I6 安全不变量**——必须叠加执行网关前置校验（R2）、改单租约（R3）、台账单调幂等与水位对账（R4）、因果意图索引（R5）及原子账户重连屏障（R6）。这与工业界在存储与分布式系统中使用轻量形式化方法与谱系故障注入的经验高度一致（[Alvaro et al., 2015](https://doi.org/10.1145/2723372.2723711); [Bornholt et al., 2021](https://doi.org/10.1145/3477132.3483540); [Bögli et al., 2024](https://doi.org/10.1007/978-3-031-76554-4_2); [Woodcock & Larsen, 2026](https://doi.org/10.1145/3815784)）。

---

## 6. 最小统一联动内核（MUCK）与留一法消融实验

### 6.1 MUCK 的六条最小正交规则

MUCK（Minimal Unified Coordination Kernel）由 **6 条不可约简的正交规则**构成，每条规则直接对应一组明确的不变量：
- **R1（单调纪元品种广播 / Monotonic Symbol Epoch）**：为每个联动组维护单调递增 `symEpoch`，所有面板（主窗与 popout）仅接受 `pkt.ep >= localSymEp` 的品种更新，丢弃迟到旧帧（保障 **I3 品种收敛**）。
- **R2（网关执行前置校验 / Command Context Precondition）**：下单与改单请求必须携带 `(sym, symEpoch, acct, acctEpoch)`；网关在执行前校验 `connected ∧ sym=groupSym ∧ symEpoch=curSymEpoch ∧ acct=activeAcct ∧ acctEpoch=curAcctEpoch`，任一不符即 fail-closed 拒绝（保障 **I2**）。
- **R3（改单租约与非原子失败显式告警 / Order Modify Lease & Explicit Alert）**：拖拽/提交改价时获取与目标价绑定的前端-网关联合租约（`leaseActive, leaseTarget`），直至收到确认帧 `ORD_CONF` 或终态错误前，屏蔽所有旧快照（`ORD_STALE`）对图表与盘口渲染的覆写；非原子 `cancel-then-place` 失败必须进入显式人工告警状态 `orphan_alerted`，禁止静默失败（保障 **I5**）。
- **R4（单调成交守卫与带水位线的对账自动净额化 / Monotonic Fill & Watermarked Reconcile）**：台账对非终态订单同样强制 `filledQty` 单调不减（拒绝 `FILL_STALE` 回退）；引擎 `realign` 写入带水位线的临时调整量 `reconcileAdj` 而非伪造 `execId: "reconcile:<at>"`，一旦真实 `execId` 到达即自动净额冲销 `reconcileAdj -> 0`；基于稳定 `execId` 集合实现类 CRDT 幂等并集（[Shapiro et al., 2011](https://doi.org/10.1007/978-3-642-24550-3_29); [Blau, 2020](https://doi.org/10.48550/arxiv.2006.09823); [Almeida, 2024](https://doi.org/10.1145/3695249)），消除重复推送与引擎对账双算（保障 **I3、I4、I6**）。
- **R5（同步因果意图索引与原子回放 / Synchronous Causal Index & Atomic Replay Intent）**：策略引擎发出开仓信号时**同步持久化**结构化 `Intent(intentId, strategyId, version, signalReason, ts)` 至因果索引并与 `clientOrderId` 绑定，确保即使真实成交快于引擎快照到达仍具备完整因果链；点击历史成交触发单条原子 `ReplayIntent(execId, symbol, ts, intentId)`，同步对齐图表时间窗与 6 阶段理由面板（保障 **I6、I7**）。
- **R6（原子账户屏障、Fail-Closed 断线锁定与重连快照同步 / Atomic Account & Reconnect Barrier）**：合并 `tradeAccount` 与 `viewAccount` 为单一带单调 `acctEpoch` 的 `activeAcct`，切换时以原子屏障同步所有面板（图表、盘口、下单、委托/成交/持仓表）；断线时全局采用 fail-closed 锁定原账户（废除 `pickTradeAccount` 静默回退 `choices[0]`）；仅在 `connected ∧ ~reconciling ∧ ep=acctEpoch ∧ pkt.acct=activeAcct` 时应用增量；重连后先进入 `reconciling` 状态拉取权威快照并清空旧增量，收敛后再恢复实时流（保障 **I1、I3**）。

### 6.2 留一法随机故障注入消融结果 `[随机故障注入模拟]`

在严格同构的解耦状态机上（`scripts/run_ablations.py`），我们运行了两套独立的蒙特卡洛实验（每配置 $N = 10{,}000$ 条随机轨迹，采用确定性种子规则 `seed = base_seed + config_index (0..7)`，对所有 8 套配置采用**完全一致的真实 FIFO 乱序 `p_reorder` 与统一网络重复投递 `p_dup`**；全部百分比由原始整数计数计算并四舍五入保留两位小数，95% Wilson 置信区间上界 `0.0384%` 依惯例进位记为 `0.04%`）：

1. **主实验（预注册高压力协议：`L=40`, `base_seed=20270102`, `p_reorder=0.20`, `p_dup=0.20`, `p_delay=0.20`, `p_disconnect=0.15`）**：

| 配置 ID | 说明 | 任意违约率 [95% Wilson CI] | 相对 B2 差值 $\Delta$ [95% Newcombe CI] | 双侧 Fisher 精确检验 $p$ | 触发违约的不变量及各自违约率 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `B0_AsIs` | 基线现状 (B0) | 100.00% [99.96%, 100.00%] | +100.00 pp [99.95, 100.00] | < 1e-300 | I1:100.00%, I2:100.00%, I3:72.96%, I4:57.44%, I5:100.00%, I6:100.00%, I7:100.00% |
| `Ablation_No_R3` | MUCK \ R3（去改单租约/告警） | 100.00% [99.96%, 100.00%] | +100.00 pp [99.95, 100.00] | < 1e-300 | I5:100.00% |
| `Ablation_No_R6` | MUCK \ R6（去账户/重连屏障） | 100.00% [99.96%, 100.00%] | +100.00 pp [99.95, 100.00] | < 1e-300 | I1:100.00%, I3:50.42% |
| `Ablation_No_R5` | MUCK \ R5（去因果索引/回放） | 99.94% [99.87%, 99.97%] | +99.94 pp [99.86, 99.97] | < 1e-300 | I6:99.91%, I7:99.91% |
| `Ablation_No_R2` | MUCK \ R2（去下单前置条件） | 89.90% [89.29%, 90.48%] | +89.90 pp [89.29, 90.48] | < 1e-300 | I2:89.90% |
| `Ablation_No_R4` | MUCK \ R4（去单调/水位对账） | 71.82% [70.93%, 72.69%] | +71.82 pp [70.93, 72.69] | < 1e-300 | I3:41.15%, I4:52.40%, I6:52.38% |
| `Ablation_No_R1` | MUCK \ R1（去品种单调 epoch） | 7.68% [7.17%, 8.22%] | +7.68 pp [7.17, 8.22] | 2.87e-238 | I3:7.68% |
| `B2_MUCK_Full` | 完整 MUCK (B2) | 0.00% [0.00%, 0.04%] | +0.00 pp [-0.04, 0.04] | 1.0000 | 无 |

2. **事后探索性非饱和敏感性实验（非预注册：`L=10`, `base_seed=20270202`, `p_reorder=0.10`, `p_dup=0.10`, `p_delay=0.10`, `p_disconnect=0.05`）**：

| 配置 ID | 说明 | 任意违约率 [95% Wilson CI] | 相对 B2 差值 $\Delta$ [95% Newcombe CI] | 双侧 Fisher 精确检验 $p$ | 触发违约的不变量及各自违约率 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `B0_AsIs` | 基线现状 (B0) | 100.00% [99.96%, 100.00%] | +100.00 pp [99.95, 100.00] | < 1e-300 | I1:89.68%, I2:56.50%, I3:38.78%, I4:21.24%, I5:90.42%, I6:51.75%, I7:31.02% |
| `Ablation_No_R3` | MUCK \ R3（去改单租约/告警） | 90.18% [89.58%, 90.75%] | +90.18 pp [89.58, 90.75] | < 1e-300 | I5:90.18% |
| `Ablation_No_R6` | MUCK \ R6（去账户/重连屏障） | 86.81% [86.13%, 87.46%] | +86.81 pp [86.13, 87.46] | < 1e-300 | I1:86.81%, I3:4.62% |
| `Ablation_No_R5` | MUCK \ R5（去因果索引/回放） | 51.90% [50.92%, 52.88%] | +51.90 pp [50.92, 52.88] | < 1e-300 | I6:50.81%, I7:29.06% |
| `Ablation_No_R2` | MUCK \ R2（去下单前置条件） | 52.73% [51.75%, 53.71%] | +52.73 pp [51.75, 53.71] | < 1e-300 | I2:52.73% |
| `Ablation_No_R4` | MUCK \ R4（去单调/水位对账） | 48.01% [47.03%, 48.99%] | +48.01 pp [47.03, 48.99] | < 1e-300 | I3:33.57%, I4:19.07%, I6:17.80% |
| `Ablation_No_R1` | MUCK \ R1（去品种单调 epoch） | 0.50% [0.38%, 0.66%] | +0.50 pp [0.37, 0.66] | 1.67e-15 | I3:0.50% |
| `B2_MUCK_Full` | 完整 MUCK (B2) | 0.00% [0.00%, 0.04%] | +0.00 pp [-0.04, 0.04] | 1.0000 | 无 |

![Figure 2: 解耦模型下的留一法单规则消融违约率（预注册 L=40 高压套件与探索性 L=10 非饱和套件对比，N=10,000，95% Wilson CI）](assets/ablation-violation-rates.png)

### 6.3 消融结论、饱和现象解释与负面发现
- **六条规则严格正交且全部必要**：无论在预注册 $L=40$ 主实验还是非饱和 $L=10$ 敏感性实验中，`B2_MUCK_Full` 均为 **0.00%** [0.00%, 0.04%]，而移除任意一条规则均造成高度显著的违约跃升（全部 $p \le 1.67e-15 \ll 0.001$）。
- **如实解释 $L=40$ 饱和现象**：在 $L=40$ 步长与高频操作下，仅需 1–2 步即可触发的确定性结构漏洞（去除 R3 的非原子孤儿/拖拽弹回、去除 R6 的 `viewAccount` 分裂、去除 R5 的无理由策略成交）在 40 步内几乎必然发生，因此违约率触顶（99.94%–100.00%）。非饱和 $L=10$ 敏感性实验清晰拉开了相对风险梯队：**R3（90.18%）> R6（86.81%）> R2（52.73%）> R5（51.90%）> R4（48.01%）> R1（0.50%）**。
- **R1 的低频高隐蔽性特征**：去除 R1 后仅在「连续两次品种切换且真实 FIFO 队列恰好先投递 `ep=2` 再投递 `ep=1`」的复合事件下触发 I3（$L=40$ 为 **7.68%**，$L=10$ 为 **0.50%**）。虽然触发频率远低于 R3/R6，但一旦在跨窗高频切品种时发生就会导致静默品种错配，且仍具极强统计显著性（$p = 2.87e-238$）。
- **非单调状态循环的负面观测**：在 BFS 探索中，去除 R4 使 `FILL_STALE` 可反复将非终态 `ord1_filled` 从 1 回退至 0，从而反复重新激活部分成交分支，导致 `Ablation_No_R4` 状态空间膨胀并触及 500,000 状态上限（完整覆盖深度 16）。这本身揭示了缺少单调守卫时事件处理器可能陷入无效状态震荡的工程隐患。

---

## 7. 碎片化盘点与统一后代码收敛量化

### 7.1 全仓联动原语扫描与 30 文件静态审计 `[真实源码静态测量]`

采用统一剔除 `/* ... */` 块注释与 `//` 行注释的 SLOC 统计器（`scripts/extract_coordination_census.py`）扫描 `src/` 及 6 个核心包共 `3,362` 个非测试 TypeScript 文件（`488,538` SLOC），检出以下联动原语分布：

| 源码联动原语模式 | 全仓命中次数 | 涉及文件数 | 工程角色与风险特征 |
| :--- | ---: | ---: | :--- |
| `useSelector(...)` 订阅点 | 362 | 203 | 跨面板读取全局/执行状态 |
| `useLedgerRead(...)` 读取点 | 81 | 49 | 直接读取台账（常绕过统一账户过滤） |
| `dispatch({ type: 'symbol', ... })` | 28 | 24 | L1 品种联动派发（无单调 epoch） |
| `host.link` / `linkBus` publish/subscribe | 26 | 8 | M1 窗内总线收发 |
| `execution.{place,amend,replace,cancel,close}(...)` | 26 | 13 | L2 交易命令入口（分散校验） |
| `prefs.tradeAccount` 引用 | 14 | 10 | L5 交易账户偏好 |
| `prefs.viewAccount` 引用 | 13 | 1 | L5 视图账户偏好（仅 1 文件维护，导致分裂） |
| `useInstanceFocus` / `usePublishInstanceFocus` | 10 | 5 | M3 策略运行中心 → 图表 WeakMap 焦点 |
| `useTradeFocus` / `usePublishTradeFocus` | 9 | 5 | M3 回测成交 → 图表模块全局焦点 |
| `dispatch({ type: 'showRange', ... })` | 8 | 6 | L4 图表时间窗口跳转（与 symbol 非原子两步） |
| `pickTradeAccount(...)` 调用 | 7 | 7 | M4 断线时静默回退 `choices[0]` |
| `pickClickAccount(...)` 调用 | 3 | 2 | M4 仅 DOM 使用的 fail-closed `clickHold` |
| `addEventListener('storage', ...)` | 4 | 4 | M2 跨标签页 `localStorage` 同步 |
| `new BroadcastChannel(...)` | 3 | 3 | M1 跨弹窗消息通道 |

针对覆盖 L1–L5 的 **30 个重点审计文件**（共 `12,329` 总行 / `10,475` SLOC），按其所属的 **6 套独立联动机制**汇总如下（完整 30 文件逐条清单见附录 A）：

| 联动机制类别 | 审计文件数 | 总行数 | 统一 SLOC | 模型化可删减 SLOC `[架构预测模型]` | 是否纳入 20 文件前端胶水口径 |
| :--- | ---: | ---: | ---: | ---: | :--- |
| M1：窗内 Link Bus 与跨窗 BroadcastChannel | 5 | 645 | 491 | 372.4 | 是（前端胶水子集） |
| M2：Workspace Store 与 localStorage 同步 | 3 | 5,510 | 4,658 | 586.5 | 否（核心存储/执行/台账） |
| M3：模块级全局 Map / WeakMap 焦点通道 | 5 | 264 | 208 | 174.5 | 是（前端胶水子集） |
| M4：各面板自写账户解析与交易范围适配器 | 6 | 722 | 624 | 323.3 | 是（前端胶水子集） |
| M5：分裂式订单拖拽与图表叠加投影层 | 4 | 1,057 | 956 | 348.6 | 是（前端胶水子集） |
| M6：双源 WS/RPC 执行、引擎桥接与台账对账 | 7 | 4,131 | 3,538 | 310.7 | 否（核心存储/执行/台账） |
| **合计（全部 30 审计文件）** | **30** | **12,329** | **10,475** | **2116.1** | 含 20 个前端胶水（`2,279` SLOC，毛删减 `1218.8` SLOC） |

### 7.2 统一后代码净删减估算与 3×3 联合敏感性矩阵 `[架构预测模型]`

> **口径透明声明**：以下删减率为 `[架构预测模型]` 估算值，尚未在产品代码中实际重构验证。我们同时报告**事后聚焦的 20 个前端胶水文件分母（`2,279` SLOC）**与**全部 30 个审计文件分母（`10,475` SLOC）**，并将每个文件的可删减比例假设做 $\pm 15$ 百分点扰动（严格截断于 `[0.0, 1.0]`），与新 MUCK 内核实现体积 `(420, 600, 800)` SLOC 做 3×3 交叉敏感性分析：

| 分母口径 | 新 MUCK 内核体积假设 | 保守情景（胶水占比 −15 pp） | 中心情景（基准胶水占比） | 乐观情景（胶水占比 +15 pp） |
| :--- | :--- | :--- | :--- | :--- |
| 20 前端胶水文件 (2,279 SLOC) | 420 SLOC | 20.05% (456.9 SLOC) | 35.05% (798.8 SLOC) | 50.05% (1140.7 SLOC) |
| 20 前端胶水文件 (2,279 SLOC) | 600 SLOC | 12.15% (276.9 SLOC) | 27.15% (618.8 SLOC) | 42.15% (960.7 SLOC) |
| 20 前端胶水文件 (2,279 SLOC) | 800 SLOC | 3.38% (76.9 SLOC) | 18.38% (418.8 SLOC) | 33.38% (760.7 SLOC) |
| 全部 30 审计文件 (10,475 SLOC) | 420 SLOC | 5.59% (586.0 SLOC) | 16.19% (1696.1 SLOC) | 31.19% (3267.3 SLOC) |
| 全部 30 审计文件 (10,475 SLOC) | 600 SLOC | 3.88% (406.0 SLOC) | 14.47% (1516.1 SLOC) | 29.47% (3087.3 SLOC) |
| 全部 30 审计文件 (10,475 SLOC) | 800 SLOC | 1.97% (206.0 SLOC) | 12.56% (1316.1 SLOC) | 27.56% (2887.3 SLOC) |

![Figure 3: 前端联动胶水代码按机制分布（实测）与不同分母口径及新内核体积下的净删减率联合敏感性（模型预测）](assets/fragmentation-consolidation.png)

**诚实的科学判定**：
- **全部 30 审计文件口径**（包含 `store.ts`、`venue-reports.ts`、`orders.ts`、`trades.ts`、`client.ts` 等核心业务/存储引擎）：中心情景净删减仅 **16.19%**（420 SLOC 内核）至 **12.56%**（800 SLOC 内核），**低于 H5 预设的 30% 门槛**（3×3 矩阵仅 1/9 单元超过 30%）。原因在于 M2 与 M6 核心引擎承担大量领域持久化与网关协议职责，MUCK 的作用是在其中加固不变量而非大规模删代码。
- **20 个纯前端胶水文件口径**（M1 + M3 + M4 + M5）：在 420 SLOC 内核假设下，毛删减 `1218.8` SLOC（`53.48%`），扣除 420 SLOC 新内核后净删减 **`798.8` SLOC（`35.05%`）**；但若新内核膨胀至 600–800 SLOC，中心净删减降至 **27.15%–18.38%**，3×3 矩阵共 **4/9 单元达到 $\ge 30\%$**。因此，统一联动内核的首要工程价值是**将 6 套各自为政的通道收敛为单一可验证不变量内核、将跨面板一致性违约率从 100% 降至 0%**，而净代码行缩减属于中度附带收益，必须严格控制新内核边界（建议 $\le 500$ SLOC）才能在前端胶水层实现 $\ge 30\%$ 净收敛。

---

## 8. 研究局限性与未执行事项清单

1. **Java/TLC 运行时未执行**：本文提供了语法完整的 PascalCase TLA+ 规格文件（`models/AsIsTerminal.tla`、`models/UnifiedKernel.tla` 及其 `.cfg`），但因当前测试环境未安装 Java 与 TLC 工具，**未实际执行 TLC 命令行验证**；形式验证由 1:1 严格同构的 Python 显式状态 BFS 检查器完成。读者可在具备 Java 环境的本机直接运行 `tlc models/AsIsTerminal.tla` 与 `tlc models/UnifiedKernel.tla` 交叉复核。
2. **有界模型抽象边界**：形式检查器将模型域限制为 2 个账户、2 个品种、2 张并发订单、队列深度 3 与单次断线周期，且未显式建模多币种保证金联算、跨日结算或浏览器标签页内存回收（tab discard）场景；`B0_AsIs` 与 `Ablation_No_R4` 触及 500,000 状态上限（分别完整覆盖至深度 11 与深度 16）。
3. **蒙特卡洛故障概率非线上实测分布**：模拟中的故障参数（`0.20 / 0.15` 与 `0.10 / 0.05`）属于压力测试与非饱和敏感性设定，并非从 KATANAview 真实用户生产遥测日志拟合得到的经验发生率，**严禁将模拟违约百分比解读为真实交易员日常操作失误率**。
4. **基线 B1 未单独执行仿真**：仅在结构与标准层面对照 FINOS FDC3 3.0，未作为独立脚本配置运行 $N=10{,}000$ 轨迹统计。
5. **未改动产品代码与未做真人走查**：遵循研究规范，本 PR 零修改 `src/` 与 `packages/`；第 7.2 节与第 9 节中的代码删减量和内核体积均为 `[架构预测模型]` 估算，需在后续工程 PR 落地后通过实测 diff 与端到端 Playwright/Vitest 验收闭环确认。

---

## 9. 产品要怎么改（按预期收益排序的工程改造路线图）

本节严格遵循证据分层原则：每项改造的**风险定位**来自 `[真实源码静态测量]`，**消除的违约类型**来自 `[形式模型穷举检查]`，**模拟风险降幅**来自 `[随机故障注入模拟]`（同时注明 $L=40$ 预注册值与 $L=10$ 非饱和值），**代码删减量**来自 `[架构预测模型]` 且采用**互不重叠的文件分区（P0–P5 覆盖全部 30 个审计文件，每个文件仅计入一个阶段，零重复计入；例如 `instance-trades.ts` 严格归入 P4）**。

| 优先级 | 改造阶段（对应规则与不变量） | 改动界面与核心源码模块 `[真实源码静态测量]` | 形式/模拟预期收益 `[形式模型穷举检查]` / `[随机故障注入模拟]` | 模型化胶水删减（非重叠分区）`[架构预测模型]` | 自动化验收标准 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **P0（最高优先）** | **统一单一账户屏障与全局 Fail-Closed 锁定**（R6 → I1, I3） | **界面**：账户切换栏、OrderTicket、Orders/Trades/Positions 表格、Chart TradeOverlay。<br>**源码**（7 文件，3,410 SLOC）：`store.ts`、`account-pane.ts`、`trade-accounts.ts`、`use-trading.ts`、`use-trade-scope.ts`、`use-account-data.ts`、`AccountStrip.tsx` | `[形式模型穷举检查]` 消除 I1（账户分裂/断线错切）与重连漂移 I3；`[随机故障注入模拟]` 补齐 R6 将违约率从 **100.00%**（$L=40$）/ **86.81%**（$L=10$）降至 **0.00%** | 全部审计口径约 **603.9 SLOC**（其中前端胶水 **178.2 SLOC**） | 1. 单元测试：断线时 OrderTicket/DOM/Accounts 全部保持原账户锁定且禁单，绝不静默切至 `choices[0]`。<br>2. 集成测试：切账户至 A2 后，Orders/Trades/Positions/TradeOverlay 零残留 A1 行；重连期间旧 `ACCT_DELTA` 全部被拦截直至快照屏障完成。 |
| **P1** | **引入单调品种纪元总线与网关下单前置校验**（R1 + R2 → I2, I3） | **界面**：主窗口与弹窗间 Chart / DOM / Tape / OrderTicket 联动组。<br>**源码**（5 文件，2,029 SLOC）：`link-bus.ts`、`link-bridge.ts`、`link-main.ts`、`use-group-sync.ts`、`model.ts` | `[形式模型穷举检查]` 消除旧品种/旧账户下单（I2）与跨窗乱序品种覆盖（I3）；`[随机故障注入模拟]` 补齐 R2+R1 分别消除 **89.90% / 7.68%**（$L=40$）及 **52.73% / 0.50%**（$L=10$）违约 | 全部审计口径约 **480.7 SLOC**（其中前端胶水 **319.9 SLOC**） | 1. 单元测试：乱序投递 `(S1, ep=2)` 后再投递 `(S2, ep=1)`，面板停留在 `S1`。<br>2. 网关测试：携带过期 `symEpoch`/`acctEpoch` 或断线态调用 `place()`，网关同步返回 `STALE_CONTEXT` 拒绝，绝不转发交易所。 |
| **P2** | **建立端到端改单租约与非原子替单显式告警**（R3 → I5） | **界面**：Chart 挂单拖拽线、DOM 改单标记、OrderTicket 草稿联动、委托列表。<br>**源码**（6 文件，1,975 SLOC）：`pill-state.ts`、`use-order-drag.ts`、`TradeOverlay.tsx`、`use-chart-draft.ts`、`use-panel-trading.ts`、`client.ts` | `[形式模型穷举检查]` 消除拖拽改价 `pending` 弹回与非原子 `replace()` 静默孤儿单（I5）；`[随机故障注入模拟]` 补齐 R3 将违约率从 **100.00%**（$L=40$）/ **90.18%**（$L=10$）降至 **0.00%** | 全部审计口径约 **601.0 SLOC**（其中前端胶水 **453.9 SLOC**） | 1. 拖拽测试：网关返回 `pending: true` 后注入旧价 `ORD_STALE`，价格线锁定新价不回弹，直到 `ORD_CONF` 到达。<br>2. 故障注入：`replace()` 模拟 `cancel()` 成功 + `place()` 失败，UI 必须弹出不可忽略的「原单已撤、新单未下」告警条；跨弹窗保留 `orderEdit/orderDraft` 同步。 |
| **P3** | **台账非终态单调守卫与引擎水位对账自动净额化**（R4 → I3, I4, I6） | **界面**：持仓汇总、实时盈亏、委托成交进度条（后端权威账本层）。<br>**源码**（3 文件，2,140 SLOC）：`venue-reports.ts`、`orders.ts`、`trades.ts` | `[形式模型穷举检查]` 消除非终态 `filledQty` 回退（I3）与引擎 `realign` 合成 `reconcile:<at>` 双重记账（I4, I6）；`[随机故障注入模拟]` 补齐 R4 将违约率从 **71.82%**（$L=40$）/ **48.01%**（$L=10$）降至 **0.00%** | 全部审计口径约 **68.8 SLOC**（核心台账加固，前端胶水删减 **0.0 SLOC**） | 1. 单元测试：`orders.ts` 对非终态帧拒绝 `incoming.filledQty < current.filledQty`。<br>2. 引擎对账测试：模拟 `provider === 'engine'` 先 `realign` 后到达真实 `execId`，净持仓始终等于 `1`（零双算），且重复推送相同 `execId` 幂等。 |
| **P4** | **策略引擎同步因果意图索引与单一台账投影**（R5 前半 → I6, I7） | **界面**：策略运行中心（Run Center）、Chart 策略成交线、6 阶段 `OrderTraceDialog`。<br>**源码**（5 文件，781 SLOC）：`engine-ledger.ts`、`use-instance-view.ts`、`instance-focus.ts`、`instance-trades.ts`、`order-trace.ts` | `[形式模型穷举检查]` 消除策略开仓双源脱节与 `provenance` 返回 `strategy: 'unknown'`（I6），并填补 6 阶段追踪的策略 `Intent` 理由（I7）；`[随机故障注入模拟]` 与 P5 共同消除 R5 违约 **99.94%**（$L=40$）/ **51.90%**（$L=10$） | 全部审计口径约 **245.1 SLOC**（其中前端胶水 **150.2 SLOC**，含统一消除 `instance-trades.ts` 双源） | 1. 集成测试：策略开仓时同步写入带 `strategyId/version/signalReason` 的 `Intent`，即使 `REAL_FILL` 早于 `ENG_SYNC` 到达，`provenance` 与 `OrderTraceDialog` 第 1 阶段（「意图」）均能即时显示完整策略理由。<br>2. 图表统一从台账投影策略单，废除 `InstanceFocus` 独立快照画线。 |
| **P5** | **原子历史成交回放意图与收拢模块全局焦点通道**（R5 后半 → I7） | **界面**：Trades 表、Executions 页、Journal Trips 页、Chart 时间跳转与理由侧栏。<br>**源码**（4 文件，140 SLOC）：`trade-focus.ts`、`look-request.ts`、`focused-trip.ts`、`trip-focus.ts` | `[形式模型穷举检查]` 消除两步非原子跳转与点击成交不跳时间（I7）；收拢 4 个分散的模块全局 `Map` 通道为单一 `ReplayIntent` | 全部审计口径约 **116.7 SLOC**（全部为前端胶水 **116.7 SLOC**） | 1. E2E 测试：在 `TradesBody`、`ExecutionsPage` 与 `TripsPage` 点击任意历史成交，单次原子意图同时切换目标品种、将图表视口定位至成交时刻前后窗口，并高亮对应 6 阶段因果与策略理由。 |

*注：上表 P0–P5 覆盖全部 30 个审计文件且严格互不重叠，各阶段模型化毛删减之和为 `603.9 + 480.7 + 601.0 + 68.8 + 245.1 + 116.7 = 2,116.2 SLOC`（与未四舍五入全表合计 `2116.1 SLOC` 仅差 `0.1` 四舍五入尾差），前端胶水子集毛删减之和为 `178.2 + 319.9 + 453.9 + 0.0 + 150.2 + 116.7 = 1,218.9 SLOC`（与未四舍五入合计 `1218.8 SLOC` 仅差 `0.1` 尾差）。*

---

## 10. 参考文献与标准索引

### 学术文献（均经 DOI 核验）
1. Lamport, L. (1978). Time, clocks, and the ordering of events in a distributed system. *Communications of the ACM*, 21(7), 558–565. <https://doi.org/10.1145/359545.359563>
2. Shapiro, M., Preguiça, N. M., Baquero, C., & Zawirski, M. (2011). Conflict-Free Replicated Data Types. *Stabilization, Safety, and Security of Distributed Systems (SSS 2011)*, LNCS 6976, 386–400. <https://doi.org/10.1007/978-3-642-24550-3_29>
3. Alvaro, P., Rosen, J., & Hellerstein, J. M. (2015). Lineage-driven Fault Injection. *Proceedings of the 2015 ACM SIGMOD International Conference on Management of Data*, 331–346. <https://doi.org/10.1145/2723372.2723711>
4. Kuppe, M. A., Lamport, L., & Ricketts, D. (2019). The TLA+ Toolbox. *Electronic Proceedings in Theoretical Computer Science (EPTCS)*, 310, 50–62. <https://doi.org/10.4204/eptcs.310.6>
5. Blau, T. (2020). Verifying Strong Eventual Consistency in $\delta$-CRDTs. *arXiv:2006.09823*. <https://doi.org/10.48550/arxiv.2006.09823>
6. Bornholt, J., Joshi, R., Astrauskas, V., Cully, B., Kragl, B., Markle, S., Sauri, K., Schleit, D., Slatton, G., Tasiran, S., Van Geffen, J., & Warfield, A. (2021). Using Lightweight Formal Methods to Validate a Key-Value Storage Node in Amazon S3. *Proceedings of the ACM SIGOPS 28th Symposium on Operating Systems Principles (SOSP '21)*, 836–850. <https://doi.org/10.1145/3477132.3483540>
7. Almeida, P. S. (2024). Approaches to Conflict-free Replicated Data Types. *ACM Computing Surveys*, 57(2), 1–36. <https://doi.org/10.1145/3695249>
8. Bögli, R., Lerena, L., Tsigkanos, C., & Kehrer, T. (2024). A Systematic Literature Review on a Decade of Industrial TLA+ Practice. *Lecture Notes in Computer Science*, 24–34. <https://doi.org/10.1007/978-3-031-76554-4_2>
9. Woodcock, J., & Larsen, P. G. (2026). Formal Methods in Industry: A Critical Evaluation of Their Use at Amazon Web Services. *Formal Aspects of Computing*, 38(4), 1–73. <https://doi.org/10.1145/3815784>

### 行业标准与外部产品官方文档（核查访问日期：`2027-01-01`）
10. FINOS FDC3 3.0 Standard Overview (accessed 2027-01-01): <https://fdc3.finos.org/docs/fdc3-standard>
11. FINOS FDC3 3.0 Intents Specification (accessed 2027-01-01): <https://fdc3.finos.org/docs/intents/spec>
12. FINOS FDC3 3.0 Channel Interface Reference (accessed 2027-01-01): <https://fdc3.finos.org/docs/api/ref/Channel>
13. FINOS FDC3 Desktop Agent Communication Protocol (DACP, `ContextMetadata`, `traceId`, `antiReplay`; accessed 2027-01-01): <https://fdc3.finos.org/docs/next/api/specs/desktopAgentCommunicationProtocol>
14. FINOS FDC3 3.0 Agent Bridging Specification (BCP/BMP; accessed 2027-01-01): <https://fdc3.finos.org/docs/agent-bridging/spec>
15. FINOS FDC3 API Specification Overview (accessed 2027-01-01): <https://fdc3.finos.org/docs/next/api/spec>
16. ATAS Help Center — Chart Window (Real-Time Mode vs Historical Mode; accessed 2027-01-01): <https://help.atas.net/en/articles/17216718-chart-window>
17. ATAS Help Center — How to Open Tape in Historical Mode (accessed 2027-01-01): <https://help.atas.net/en/articles/17216844-how-to-open-tape-in-historical-mode>
18. ATAS Help Center — Cross Trading (accessed 2027-01-01): <https://help.atas.net/en/articles/17216807-cross-trading>
19. ATAS Help Center — Smart DOM Trading Panel (accessed 2027-01-01): <https://help.atas.net/en/articles/17216902-smart-dom-trading-panel>
20. TradingView Support — How to Sync the Charts of My Layout (accessed 2027-01-01): <https://www.tradingview.com/support/solutions/43000629992-how-to-sync-the-charts-of-my-layout/>
21. TradingView Support — Bar Replay: How and Why to Test a Strategy in the Past (accessed 2027-01-01): <https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/>
22. TradingView Support — TradingView Desktop Releases and Release Notes (accessed 2027-01-01): <https://www.tradingview.com/support/solutions/43000673888-tradingview-desktop-releases-and-release-notes/>

---

## 附录 A：30 个审计联动文件完整清单（含非重叠改造阶段分区）

| 文件路径 `[真实源码静态测量]` | 机制分类 | 覆盖联动线 | 路线图阶段 | 统一 SLOC | 模型胶水占比 `[架构预测模型]` | 模型可删减 SLOC |
| :--- | :--- | :--- | :--- | ---: | ---: | ---: |
| `src/panels/kit/link-bus.ts` | `M1_link_bus_broadcast` | L1,L2,L4 | P1 | 108 | 85% | 91.8 |
| `src/panels/kit/link-bridge.ts` | `M1_link_bus_broadcast` | L1,L4 | P1 | 137 | 80% | 109.6 |
| `src/panels/kit/link-main.ts` | `M1_link_bus_broadcast` | L1,L2,L4 | P1 | 27 | 80% | 21.6 |
| `src/panels/chart/use-group-sync.ts` | `M1_link_bus_broadcast` | L1,L4 | P1 | 149 | 65% | 96.9 |
| `src/panels/order-ticket/use-chart-draft.ts` | `M1_link_bus_broadcast` | L2 | P2 | 70 | 75% | 52.5 |
| `src/workspace/model.ts` | `M2_workspace_store_storage` | L1,L5 | P1 | 1608 | 10% | 160.8 |
| `src/workspace/store.ts` | `M2_workspace_store_storage` | L1,L2,L4,L5 | P0 | 2947 | 12% | 353.6 |
| `src/workspace/account-pane.ts` | `M2_workspace_store_storage` | L5 | P0 | 103 | 70% | 72.1 |
| `src/panels/kit/order/trade-focus.ts` | `M3_module_global_focus` | L3,L4 | P5 | 74 | 85% | 62.9 |
| `src/panels/kit/order/instance-focus.ts` | `M3_module_global_focus` | L3,L4 | P4 | 68 | 85% | 57.8 |
| `src/panels/chart/timeframe/look-request.ts` | `M3_module_global_focus` | L4 | P5 | 15 | 80% | 12.0 |
| `src/panels/chart/trade/focused-trip.ts` | `M3_module_global_focus` | L4 | P5 | 31 | 80% | 24.8 |
| `src/panels/journal/trip-focus.ts` | `M3_module_global_focus` | L4 | P5 | 20 | 85% | 17.0 |
| `src/panels/kit/order/trade-accounts.ts` | `M4_per_panel_account_adapter` | L5 | P0 | 36 | 65% | 23.4 |
| `src/panels/kit/order/use-trading.ts` | `M4_per_panel_account_adapter` | L1,L2,L5 | P0 | 53 | 50% | 26.5 |
| `src/panels/chart/trade/use-trade-scope.ts` | `M4_per_panel_account_adapter` | L1,L2,L5 | P0 | 97 | 60% | 58.2 |
| `src/panels/ledger-tables/use-panel-trading.ts` | `M4_per_panel_account_adapter` | L2,L5 | P2 | 264 | 55% | 145.2 |
| `src/panels/accounts/use-account-data.ts` | `M4_per_panel_account_adapter` | L5 | P0 | 51 | 65% | 33.1 |
| `src/panels/ledger-tables/AccountStrip.tsx` | `M4_per_panel_account_adapter` | L5 | P0 | 123 | 30% | 36.9 |
| `src/panels/chart/trade/order-layer/pill-state.ts` | `M5_split_order_projection` | L2 | P2 | 95 | 55% | 52.3 |
| `src/panels/chart/trade/order-layer/use-order-drag.ts` | `M5_split_order_projection` | L2 | P2 | 295 | 25% | 73.8 |
| `src/panels/chart/trade/TradeOverlay.tsx` | `M5_split_order_projection` | L2,L3,L5 | P2 | 434 | 30% | 130.2 |
| `src/panels/chart/trade/instance-trades.ts` | `M5_split_order_projection` | L3 | P4 | 132 | 70% | 92.4 |
| `src/execution/client.ts` | `M6_ws_rpc_ledger_reconcile` | L2,L3,L5 | P2 | 817 | 18% | 147.1 |
| `packages/service/src/engines/engine-ledger.ts` | `M6_ws_rpc_ledger_reconcile` | L3,L4 | P4 | 184 | 20% | 36.8 |
| `src/panels/run-center/strategy/use-instance-view.ts` | `M6_ws_rpc_ledger_reconcile` | L3,L4 | P4 | 129 | 45% | 58.1 |
| `packages/execution/src/venue-reports.ts` | `M6_ws_rpc_ledger_reconcile` | L3,L5 | P3 | 1376 | 5% | 68.8 |
| `packages/ledger/src/actions/orders.ts` | `M6_ws_rpc_ledger_reconcile` | L2,L3 | P3 | 312 | 0% | 0.0 |
| `packages/ledger/src/actions/trades.ts` | `M6_ws_rpc_ledger_reconcile` | L3,L4 | P3 | 452 | 0% | 0.0 |
| `packages/ledger/src/order-trace.ts` | `M6_ws_rpc_ledger_reconcile` | L3,L4 | P4 | 268 | 0% | 0.0 |

---

## 附录 B：可复现运行步骤

在仓库根目录下依次执行以下命令即可完整重现全部静态统计、形式化 BFS 状态探索、双套件蒙特卡洛消融与三组图表（只读源码，不改动任何产品代码）：

```bash
python3 docs/research/terminal-coordination/scripts/extract_coordination_census.py
python3 docs/research/terminal-coordination/scripts/model_checker.py
python3 docs/research/terminal-coordination/scripts/run_ablations.py
python3 docs/research/terminal-coordination/scripts/generate_figures.py
```

若本机安装了 Java 与 TLA+ Tools（`tla2tools.jar`），亦可使用以下命令直接对严格同构的 TLA+ 规格执行 TLC 模型检查：

```bash
java -cp tla2tools.jar tlc2.TLC -config docs/research/terminal-coordination/models/AsIsTerminal.cfg docs/research/terminal-coordination/models/AsIsTerminal.tla
java -cp tla2tools.jar tlc2.TLC -config docs/research/terminal-coordination/models/UnifiedKernel.cfg docs/research/terminal-coordination/models/UnifiedKernel.tla
```

---

## 附录 C：独立对抗性审稿意见与作者逐条答复

初稿完成后，我们邀请独立只读对抗性审稿人对论文、TLA+ 规格、Python 脚本、数据 JSON 与 22 处源码锚点进行了全量交叉核验。审稿给出 **Major Revision（大修，含 5 项主要意见 M1–M5 与 7 项次要意见 m1–m7）**。本文已逐条完成根本性返修并重跑全部实验，详细意见与答复如下：

### 主要审稿意见（Major Issues）与答复

1. **M1（TLA+ 规格命名不合 TLC 规则、存在永真式/空操作且与 Python 模型不同构）**
   - *审稿意见*：初版文件名 `as-is-terminal.tla` / `unified-kernel.tla` 与模块名 `AsIsTerminal` / `UnifiedKernel` 不一致（TLC 将报错拒载）；存在 `domSym' = domSym` / `tableAcct' = tableAcct` 永真式与双重 `UNCHANGED` 空操作；且 `.tla` 仅建模 1 张订单并缺少队列乱序与 `reconciling` 状态，与 Python 检查器不同构。
   - *作者答复*：完全接受。已核查仓库 `.ls-lint.yml` 确认对 `.tla`/`.cfg` 无命名限制，将模型重命名为标准 PascalCase `models/AsIsTerminal.{tla,cfg}` 与 `models/UnifiedKernel.{tla,cfg}`；全面重写使其与 `scripts/model_checker.py` 在全部 30 个状态变量、14 类动作（含双订单、FIFO `netQueue` 乱序/重复投递与 `reconciling` 屏障）及 7 条不变量上达成严格 1:1 同构，清除所有永真式、重复 `UNCHANGED` 与未使用的 `Prices` 常量。
2. **M2（初版模型存在规则-故障循环耦合、人工幽灵包、字典序队列及蒙特卡洛重复投递调度缺陷）**
   - *审稿意见*：初版 `model_checker.py` 在禁用规则分支直接开关故障事件并注入人工 `ep=0` 幽灵包，存在循环论证风险；`net_queue` 排序破坏了 FIFO 语义，且 `run_ablations.py` 通过动作名匹配触发 `P_DUP`，并存在 $L=40$ 违约率触顶饱和现象。
   - *作者答复*：完全接受并进行了彻底架构重写。新版 `scripts/model_checker.py` 将所有环境与网络故障事件在 8 套配置中设为完全一致的使能条件，移除幽灵包（`Ablation_No_R1` 现由真实两次品种切换的 FIFO 乱序触发），并改用保留到达顺序的真实 FIFO `net_queue`；令人惊喜的是，去循环化后的模型检查器在初版 MUCK 草案中真实揪出了 **3 处协议漏洞（D1–D3，见第 4.2 节）**，修复后 `B2_MUCK_Full` 在 `197,724` 个可达状态上实现 100% 穷举通过。新版 `scripts/run_ablations.py` 实现真实 FIFO 头部/乱序选择（`p_reorder`）与全配置统一重复投递（`keep_dup=True`），并增设明确标注的非饱和 $L=10$ 探索性敏感性套件。
3. **M3（H5 分母口径、新内核体积假设与预注册偏离未充分披露）**
   - *审稿意见*：预注册未指定 20 文件前端胶水口径与 420 SLOC 新内核体积；全 30 文件口径净删减不足 30%；敏感性上限截断 `0.95` 与正文中 `±15 pp` 声明不符；B1 未运行独立模拟需明确披露。
   - *作者答复*：完全接受。已新增第 2.4 节「相对预注册方案的偏离与事后操作化披露」；修正敏感性截断为严格 `[0.0, 1.0]`；在 `extract_coordination_census.py` 与第 7.2 节同时给出 20 文件与全 30 文件两种分母的 3×3 联合敏感性矩阵（`±15 pp × {420, 600, 800} SLOC`）；将 H5 客观降级为「部分/条件性支持」，并明示 B1 未执行独立仿真。
4. **M4（10 处源码细节核查纠偏：需准确致谢已有局部防护与精确行号/阶段数）**
   - *审稿意见*：逐行核验发现多处源码描述需更精确，包括 `PositionsBody.tsx:161–176` 已有 `scope` 过滤、`OrdersBody`/`TradesBody` 的 `todayView` 分支、`TradeOverlay.tsx` 默认值（`positionAccount='auto'`、`tradesAccount=ALL_ACCOUNTS`、`orderAccount` 回退 `simulation`）、`OrderTicketBody.tsx:63` 的 `ReplayTicket` key、`client.ts` 的 `guarded(...)` 与预检 `check()`、`orders.ts:130–146` 终态锁、`venue-reports.ts:1032–1059` 仅对 `provider === 'engine'` 执行 `realign` 且 `L1286–1294` 有 `deferred` 防护、`gateway.ts:1016–1048` 服务端 `amending` 锁、`OrderTraceDialog` 实为 **6 阶段**（非 4 阶段），以及 `use-instance-view.ts` 与 `venue-reports.ts:747` 已有 `priorTrades` / `by: 'strategy'`（不应称「0% 可追踪」）。
   - *作者答复*：全部核实并逐一修正于第 3.1 节、表 4.4、图 1 及第 9 节，在精准指出未闭环缺陷的同时，如实呈现仓库既有防护边界。
5. **M5（证据标签混用与第 9 节路线图 `instance-trades.ts` 重复计入 SLOC）**
   - *审稿意见*：初版第 9 节曾将蒙特卡洛违约率放在 `[形式模型穷举检查]` 下，且 `instance-trades.ts` 同时计入两个阶段导致总删减行虚高。
   - *作者答复*：完全接受。全文及第 9 节已严格隔离四类证据标签；在 `extract_coordination_census.py` 中强制每个审计文件映射到唯一路线图阶段（`P0–P5` 互不重叠，`instance-trades.ts` 仅归入 `P4`），并由脚本程序化校验各阶段之和与全表合计一致。

### 次要审稿意见（Minor Issues, m1–m7）与答复

- **m1（模式语法）**：表 7.1 与正文已将误写的 `key:` 更正为真实源码中的 `dispatch({ type: 'symbol' })` 与 `dispatch({ type: 'showRange' })`。
- **m2（对外表述去内部化）**：全文、README 与 TLA+ 注释均已清除所有内部运行环境词汇，统一采用「独立对抗性审稿」与「当前测试环境」。
- **m3（SLOC 计数口径统一与 git 健壮性）**：`extract_coordination_census.py` 已统一使用块注释+行注释剥离函数 `count_code_lines_unified()`，并添加 `git rev-parse` 回退与 `--commit` 参数支持。
- **m4（四舍五入约定）**：在第 6.2 节与第 9 节注脚显式说明两位小数舍入、Wilson 上界 `0.0384% -> 0.04%` 及分阶段之和 `0.1` SLOC 尾差来源。
- **m5（未使用的 `Prices` 常量）**：已从全部 `.tla` 与 `.cfg` 中移除。
- **m6（随机种子规则）**：已在 `run_ablations.py` 输出 JSON 与第 6.2 节明示 `seed = base_seed + config_index (0..7)`。
- **m7（在线文档访问日期）**：第 10 节所有行业标准与外部产品链接均已补齐访问日期 `2027-01-01`。
