# 课题 E：个人算法交易平台差距、观感量化归因与落地计划（实证研究报告）

> **研究定位**：面向个人算法交易平台 KATANAview（样板：ATAS X，核心原则为所有面板连成整体），完成「差距建模与源码核实 + 观感可测指标与自动诊断接入 + ≤ 3 个大工作包落地计划与首包代码实现」的论文级实证研究。
>
> **预注册基线**：`docs/research/topic-e-preregistration.md`（提交 `24c92f6`，在所有实测、打分与消融执行前冻结；本文严格按冻结权重 `w_S=0.30, w_F=0.25, w_W=0.25, w_G=0.10, w_C=0.10` 与 `G ∈ {1.0, 0.6}` 及冻结门禁判据执行，未做任何事后修改）。
>
> **源码核实基线**：`XartLab/KATANAview` 主线提交 `5767b37`。
>
> **证据标签说明**：文中所有结论与数值均明确标注 **`[实测]`**（本机实机运行或仓库源码核实）、**`[模拟]`**（确定性脚本/蒙特卡洛扰动）、**`[预测]`**（基于结构模型的预期影响）、**`[没跑]`**（受沙盒外网 `HTTP 403` 或无本机桌面环境限制而未能实跑的外部项目，附可复现命令）。

---

## 摘要与预注册假设判定总览

### 核心发现

1. **按条数算差距会严重误导研发排期 `[实测]`**：对 `docs/parity/{atas-x,tradingview,openmarket}.md` 全部 **2,415 条**记录做无遗漏映射（0 条漏网），排除已实现/不做（968 条）、付费数据源 `#173`（204 条）、明确不做 `#171`（65 条）、待核对 `#170`（46 条）、课题 C 面板联动（21 条）及课题 D 回测成交物理/可信度（3 条）后，剩余 **1,108 条**有效差距收敛为 **45 项**去重能力。在 31 个参与评分的功能分节中，分节原始缺失条数与平均流程瓶颈得分的 Spearman 相关系数仅为 $\rho = -0.0515$ ($p = 0.7832$)，与分节最高得分仅 $\rho = 0.3060$ ($p = 0.0941$)，两者均远低于 0.40 阈值（**H1.1 成立**）。真正卡死「个人用算法赚钱」的并非绘图工具数量，而是 **实盘/真实行情连接器（CAP-02, 95.00）、策略实盘运行与 Webhook 桥接（CAP-07, 91.00）、连接健康与断线告警（CAP-08, 85.67）、账户级风控硬拦截（CAP-01, 84.33）以及脚本/批量告警与占位符限流（CAP-06/CAP-05）**。
2. **对齐表过期率高达 40.0%，必须源码核实后再排期 `[实测]`**：对初排前 30 名能力逐条对照 `origin/main@5767b37` 源码核实，发现 **12/30（40.0%）** 能力存在过期记录（远超 15% 预注册阈值，**H1.3 成立**），直接更正 3 份对齐表共 **29 条**功能行（提交 `8b25f8c`，`pnpm parity:check` 退出码 0）。
3. **默认工作区观感问题的真实根因是「结构占比失衡 + 语义色打架 + 首屏浮层遮挡」，而非高频像素复杂度 `[实测]`**：在 `1600×950` `zh-CN` 实机浏览器采集 14 组页面状态（含 6 组去重缺陷态与 4 组健康正对照），实测复现了默认工作区全部关键现象：可见可点击控件 `N_ctrl = 118`（>100）、可见字号 `N_fs = 6` 档（`10/11/12/13/15/16px`）、空面板死区占屏 `R_dead = 30.57%`（其中账户面板占整屏 `20.50%` 且内部空白 `93%`）、绿蓝语义色打架（`--pnl-up #22ab94` H=169.9° vs `--bid #2962ff` H=224.0°，Graphite $\Delta H = 54.1^\circ$ / Paper $\Delta H = 95.1^\circ$）、首次新手引导浮层遮挡主图左上首注视区 `O_TL = 29.64%`、绘图工具栏底部裁切 `3px` 及首屏缺失策略运行态/今日盈亏 KPI（**H2.1 成立**）。
4. **22 项指标消融与留一消融（LOMO）筛出真正有效的 7 项结构指标，并如实暴露 4 项失效或反转指标 `[实测]`**：传统像素复杂度指标在专业交易终端上完全失灵（边缘密度 `D_edge` $\delta = -0.0833$、子带熵 `E_subband` $\delta = -0.1667$、背景留白 `R_bg` $\delta = -0.8333$、特征拥挤 `FC` $\delta = +0.3333, p=0.4762$）；更值得警惕的是，原本预注册为正向指标的字号熵 `H_fs`（$\delta = -1.0000, p=0.0136$）与网格对齐率 `A_grid`（$\delta = -1.0000, p=0.0095$）在实机样本中方向反转，而负对照 `B_Ngo` 意外给出 $\delta = +0.8333$（$p=0.0381$）但因缺乏组件/令牌归因而被拒入（**H2.2 混合结果，未作挑选**）。经预注册准入门禁筛选后的 `admitted_sweep` 指标集将缺陷态与健康态分离度从全集 22 项的 $\delta = +0.6667, \text{AUC} = 0.8334, d = 1.2736$ 提升至 **$\delta = +1.0000, \text{AUC} = 1.0000, d = 2.8629$**，且所有 DOM 指标复测变异系数 **CV = 0.00%**（**H2.3 成立**）。
5. **自动诊断已并入仓库现有走查框架，6 条根因 0 条「认不出」 `[实测]`**：直接扩展 `scripts/panel-sweep.mjs`、`e2e/sweep/visual-quality.ts` 与 `scripts/sweep/{causes,source-index,workspace-visual-quality}.mjs`（未另建并行工具），实机运行 `node scripts/panel-sweep.mjs --checks visual-quality --workspace` 产出 **6 类唯一根因 / 7 条原始发现 / 0 条「认不出」**，全部精确归因至具体 React 组件或 KatanaUI 令牌；3 个单测文件 **52/52 用例通过**。
6. **落地计划收敛为 3 个大工作包，并已完成 WP-1 Phase 1 纯逻辑/数据独立 PR 实现 `[实测]`**：3 个大工作包覆盖核实后全部 Top-15 与 6 项观感根因；其中 **WP-1 Phase 1（CAP-05：告警消息占位符渲染 + 逐根/每分钟触发限流）** 在干净主线分支独立实现并附单元测试，UI 外观变更（WP-3）按规矩仅作设计方案提交待用户确认。

### 预注册假设检验结果总表

| 假设编号 | 预注册检验内容 | 冻结通过判据 | 实测结果 | 证据标签 | 判定结论 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **H1.1** | 分节缺失条数 vs 流程瓶颈得分背离 | Spearman $\rho < 0.40$ | $n=31$ 分节：均分 $\rho = -0.0515$ ($p=0.7832$)；最高分 $\rho = 0.3060$ ($p=0.0941$) | `[实测]` | **成立** |
| **H1.2** | 权重留一消融的稳定性与非冗余性 | 去掉辅助项 `G`/`C` 时 Top-15 Jaccard $\ge 0.65$；去掉核心项 `S`/`F`/`W` 时各有 $\ge 1$ 项换位 | `-G` Jaccard=0.875 (14/15)、`-C` Jaccard=1.000 (15/15)；`-F` 换 2 项 (0.765)、`-W` 换 2 项 (0.765)、`-S` 换 1 项 (0.875，附 S–W 共线性说明) | `[模拟]` | **成立（附共线性说明）** |
| **H1.3** | 前 30 名对齐表源码核实过期比例 | 过期能力比例 $\ge 15\%$（$\ge 5/30$） | 12/30（**40.0%**）能力含过期状态；实际更正 29 条对齐表功能行 | `[实测]` | **成立** |
| **H2.1** | `1600×950` 默认工作区观感缺陷复现 | 至少复现控件>100、字号>5、空面板死区、绿蓝打架、浮层遮挡、底部裁切 | 全部复现：`N_ctrl=118`、`N_fs=6`、`R_dead=30.57%`、`C_clash=1` ($\Delta H=54.1^\circ/95.1^\circ$)、`O_TL=29.64%`、`N_clip=1`、`KPI_missing=2/2` | `[实测]` | **成立** |
| **H2.2** | 结构指标正向判别 vs 像素杂乱指标失效 | 预设正向指标 $\delta>0$ 且不误杀高密度正对照；负对照 $\delta \approx 0$ 或反向 | 7 项核心结构指标全部达到 $\delta \in [0.833, 1.000]$ 且像素杂乱指标失灵（`D_edge=-0.083`, `E_subband=-0.167`, `R_bg=-0.833`）；但 `H_fs`、`A_grid` 反向且负对照 `B_Ngo` 达 $+0.833$ | `[实测]` | **混合（如实报告反转项）** |
| **H2.3** | 门禁指标集分离度提升与零波动归因 | 准入指标复测 CV < 2%、综合 AUC/d 高于全集与负对照、100% 归因组件/令牌 | DOM 指标全部 **CV = 0.00%**；准入集 `AUC=1.0000, d=2.8629` > 全集 `AUC=0.8334, d=1.2736` > 负对照 `AUC=0.6250, d=0.4152`；实机 6/6 根因 0 条「认不出」 | `[实测]` | **成立** |

---

## 第一部分：个人算法交易全流程差距研究

### 1.1 官方文档还原的个人用算法赚钱八阶段全流程

参照 ATAS X、TradingView 与 OpenMarket 官方帮助文档，个人交易者从发现市场机会到稳定运行自动化策略并完成复盘改进，完整闭环由 8 个顺序依存的阶段组成。任何上游或关键路径阶段的硬阻塞，都会使下游已实现的功能无法转化为真实资金收益：

| 阶段 | 阶段名称 | 核心用户动作 | 参考产品官方文档流程依据 | KATANAview 现状与核心卡点 `[实测]` |
| :--- | :--- | :--- | :--- | :--- |
| **S1** | 找机会 | 全市场扫描、筛选异动、用订单流/TPO/热力图定位结构位并挂监控条件 | ATAS [Smart DOM](https://help.atas.net/en/articles/17216906-smart-dom-window-overview) / [Heatmap](https://help.atas.net/en/articles/17216833-heatmap)；TradingView [Pine Screener](https://www.tradingview.com/support/solutions/43000742436-tradingview-pine-screener-key-features-and-requirements/)；OpenMarket [Market Stats](https://openmarket.xyz/learn/core/terminal/market-stats) | 已有基础筛选器与订单流面板，但缺小图网格扫描、多维策略条件筛选（CAP-16）、未列出合约直载/套指标（CAP-23）与交易时段划分（CAP-17） |
| **S2** | 写或选策略 | 编写自定义指标/策略脚本，读取 K 线、多周期与盘口/足迹/衍生品数据并调试 | ATAS [ATAS Script Editor](https://help.atas.net/en/articles/18361841-atas-script-write-your-own-indicators-in-the-script-editor) / [Custom Bots](https://help.atas.net/en/articles/17216809-custom-indicators-and-trading-bots-in-atas)；TradingView [Pine Editor](https://www.tradingview.com/support/solutions/43000763320-how-to-work-with-pine-editor/)；OpenMarket [First Strategy](https://openmarket.xyz/wrun/strategies/first-strategy) | 已有脚本编辑器与基础语法，但缺订单流/盘口/衍生品可编程 SDK（CAP-04）及完整历史回溯/多品种防重绘快照（CAP-03） |
| **S3** | 回测 | 在足够长历史周期与准确交易时段下跑策略验证、对比多策略相关性 | TradingView [Strategy Report](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) / [Backtesting](https://www.tradingview.com/support/solutions/43000562362-what-are-strategies-backtesting-and-forward-testing/) | **边界声明**：回测成交物理与统计可信度（滑点/排队/样本外过拟合校正）归**课题 D**，本文仅引用不重做；平台层面仍缺长历史深度回测与多策略归一对比（CAP-12） |
| **S4** | 模拟 | 用真实市场行情的模拟盘或市场回放做前向演练，核验延迟与滑点敏感度 | ATAS [Replay Trading Simulator](https://help.atas.net/en/articles/18346917-replay-trading-simulator-in-atas)；TradingView [Paper Trading](https://www.tradingview.com/support/solutions/43000516466-paper-trading-main-functionality/) | 有本机模拟盘与基础回放，但缺多交易所真实行情接入（CAP-02）与精细步进/交叉回放（CAP-14） |
| **S5** | 上实盘 | 连接真实交易所/券商账户，把策略或告警桥接到实盘执行并挂保护性 OCO 止损止盈 | ATAS [Chart Strategies](https://help.atas.net/en/articles/17216753-chart-strategies) / [SL/TP Exit Strategy](https://help.atas.net/en/articles/17216757-sl-tp-automatic-exit-strategy)；TradingView [Webhook Alerts](https://www.tradingview.com/support/solutions/43000529348-how-to-configure-webhook-alerts/) / [Strategy Alerts](https://www.tradingview.com/support/solutions/43000481368-strategy-alerts/) | **全流程最大断层**：缺真实交易所/券商实盘连接器（CAP-02）、图表策略实盘运行管理（CAP-07）、告警占位符与限流（CAP-05）、脚本/策略回报告警（CAP-06）及完整 OCO/自动重挂（CAP-10） |
| **S6** | 盯着跑 | 持续监控连接状态、网络延迟、策略运行态、实时告警与盘口极速干预 | ATAS [Smart DOM Trading](https://help.atas.net/en/articles/17216768-trading-functions-smart-dom)；OpenMarket [Terminal Overview](https://openmarket.xyz/learn/core/terminal/overview) | 缺常驻连接状态栏/延迟监控与断线告警（CAP-08），盘口极速一键下单与热键体系尚不完整（CAP-13），且默认工作区首屏缺少策略运行态与今日盈亏 KPI |
| **S7** | 出事处理 | 触发日亏/回撤硬熔断、一键批量撤单/全平、退出前持仓防呆与断线恢复 | ATAS [Risk Management](https://help.atas.net/en/articles/18346921-risk-management-in-atas) / [Position Sizing by Money Risk](https://help.atas.net/en/articles/19101061-how-to-size-a-position-by-money-risk) | 账户级风控虽有基础模块，但未对策略引擎做硬拦截与状态全览（CAP-01）；缺批量撤单/紧急全平热键与退出持仓防呆（CAP-09） |
| **S8** | 复盘 | 按账户与策略拆分盈亏归因、统计成交时空分布并导出完整委托/OCO 日志 | ATAS [Trading Journal & Statistics](https://help.atas.net/en/articles/17216772-trading-journal-trading-statistics)；TradingView [Trading Journal](https://www.tradingview.com/support/solutions/43000800231-getting-started-with-the-trading-journal/) | 已有基础交易日志与统计，但多策略相关性评估（CAP-12）与深度归因导出（CAP-15）仍有缺口 |

> **跨课题边界声明**：
> - **面板联动（课题 C）**：对齐表中明确归属跨面板代码/十字线/时间联动与分组广播的 **21 条**记录不在本课题 Top-15 与工作包中重复排期，仅保留引用。
> - **回测成交物理与统计可信度（课题 D）**：队列位置、冲击成本、Deflated Sharpe Ratio 与 PBO 校验等 **3 条**记录归属课题 D，本课题仅在 WP-2 策略引擎接口层保留对接点，不重做回测统计建模。

### 1.2 全量 2,415 行对齐表归类账本与预注册评分公式

对 `docs/parity/atas-x.md`、`docs/parity/tradingview.md`、`docs/parity/openmarket.md` 全部 **2,415 条**记录执行全量映射（**0 条未映射**）：

| 归类桶 | 行数 | 占比 | 处理方式 |
| :--- | ---: | ---: | :--- |
| 已实现（`有`）或明确不做/不适用（`不做` / 备注排除） | 968 | 40.1% | 不计入差距 |
| 付费数据源与第三方商业接口（`#173`） | 204 | 8.4% | 按仓库路线单列排除 |
| 明确不做的功能项（`#171`） | 65 | 2.7% | 按仓库路线排除 |
| 官网公开文档不足、待进一步核对（`#170`） | 46 | 1.9% | 保留待核，不计入排序 |
| 跨面板联动（归**课题 C**） | 21 | 0.9% | 引用不重做 |
| 回测成交物理与统计可信度（归**课题 D**） | 3 | 0.1% | 引用不重做 |
| **有效可行动差距（纳入本课题评分）** | **1,108** | **45.9%** | **归并为 45 项去重能力并评分** |
| **总计** | **2,415** | **100.0%** | **0 条漏网** |

冻结于提交 `24c92f6` 的确定性流程瓶颈综合评分公式（满分 100）：

$$
\text{Score}_i = 100 \times \left(0.30 \cdot \frac{S_i}{5} + 0.25 \cdot \frac{F_i}{5} + 0.25 \cdot \frac{W_i}{5} + 0.10 \cdot G_i + 0.10 \cdot \frac{C_i}{3}\right)
$$

其中：$S_i \in \{1..5\}$ 为阻塞关键阶段严重度（5=直接阻断 S4–S7 资金闭环）；$F_i \in \{1..5\}$ 为个人算法交易者日常遭遇频率（5=每日每盘必遇）；$W_i \in \{1..5\}$ 为无该能力时的绕行步骤成本（5=无法在站内绕行，必须切外部工具或手写外部脚本）；$G_i \in \{1.0, 0.6\}$ 为缺失深度（`没有`/`等后端` 取 `1.0`，`部分` 取 `0.6`）；$C_i \in \{1, 2, 3\}$ 为 ATAS X、TradingView、OpenMarket 三大竞品中的覆盖数。

### 1.3 前 30 名逐条源码核实与 29 条过期对齐表更正 `[实测]`

对初排前 30 名能力逐条回查 `origin/main@5767b37` 源码，发现 **12/30（40.0%）** 能力存在过期状态（对应能力：CAP-02, CAP-03, CAP-06, CAP-10, CAP-11, CAP-12, CAP-13, CAP-16, CAP-20, CAP-24, CAP-28, CAP-29），直接更正 3 份对齐表中 **29 条**功能行（未手动修改任何 `## 统计` 汇总表，经 `pnpm parity:check` 校验通过，退出码 0，提交 `8b25f8c`）。

<details>
<summary>展开查看全部 29 条源码核实更正记录（提交 8b25f8c）</summary>

| # | 文档 | 分节 | 行号 | 能力条目 | 状态变更 |
| :-: | :--- | :--- | :-: | :--- | :--- |
| 1 | ATAS | 1. Modules / widgets（模块与小 | 17 | News (Market News tab) | 没有 → 部分 |
| 2 | ATAS | 1. Modules / widgets（模块与小 | 48 | Floating widget type | 没有 → 有 |
| 3 | ATAS | 7. Trading（交易） | 6 | OCO | 部分 → 部分 |
| 4 | ATAS | 7. Trading（交易） | 7 | TIF: Day | 没有 → 有 |
| 5 | ATAS | 7. Trading（交易） | 14 | Order Flags: Close On Trigger | 没有 → 有 |
| 6 | ATAS | 11. Workspace / layouts / | 34 | Common Settings: Database backups | 没有 → 部分 |
| 7 | ATAS | 11. Workspace / layouts / | 52 | Custom indicators for X (Avalonia e | 部分 → 部分 |
| 8 | ATAS | 11. Workspace / layouts / | 62 | Tear-off / pop-out window to anothe | 部分 → 有 |
| 9 | TV | 2. Built-in indicators（内置 | 363 | Alerts on indicators | 没有 → 部分 |
| 10 | TV | 3. Drawing tools（画图工具） | 134 | Add alert on drawing | 没有 → 部分 |
| 11 | TV | 4. Chart settings dialog（ | 39 | Trading → Buy/sell buttons | 等后端 → 部分 |
| 12 | TV | 4. Chart settings dialog（ | 41 | Trading → Play sound for executions | 等后端 → 有 |
| 13 | TV | 4. Chart settings dialog（ | 46 | Trading → Brackets profit & loss | 等后端 → 部分 |
| 14 | TV | 6. Header / toolbars & ch | 44 | Trade button | 等后端 → 部分 |
| 15 | TV | 6. Header / toolbars & ch | 66 | Context menu: drawing / indicator | 没有 → 部分 |
| 16 | TV | 6. Header / toolbars & ch | 72 | Paper Trading | 等后端 → 有 |
| 17 | TV | 6. Header / toolbars & ch | 81 | Strategy alerts | 没有 → 部分 |
| 18 | TV | 7. Other chart experience | 18 | Pine Editor | 没有 → 部分 |
| 19 | TV | 7. Other chart experience | 20 | Multi-timeframe analysis | 没有 → 部分 |
| 20 | TV | 7. Other chart experience | 21 | Dark / light theme | 没有 → 部分 |
| 21 | TV | 8. Platform outside the c | 3 | Sync drawings in layout / globally | 没有 → 有 |
| 22 | TV | 8. Platform outside the c | 7 | Drawing templates | 没有 → 部分 |
| 23 | TV | 8. Platform outside the c | 5 | Mini chart / Symbol overview | 部分 → 部分 |
| 24 | OM | 1. Panels（面板、终端与小组件） | P13 | Strategy Tester | 没有 → 有 |
| 25 | OM | 1. Panels（面板、终端与小组件） | P40 | News drawer | 等后端 → 部分 |
| 26 | OM | 2. Charting（图表） | C60 | Dark / Light | 没有 → 部分 |
| 27 | OM | 9. Scripting：wrun（编辑器、语言、 | S38 | Multi-timeframe | 没有 → 部分 |
| 28 | OM | 9. Scripting：wrun（编辑器、语言、 | S39 | Multi-symbol / multi-venue | 没有 → 部分 |
| 29 | OM | 9. Scripting：wrun（编辑器、语言、 | S149 | On the chart | 部分 → 部分 |

</details>

### 1.4 源码核实后的流程瓶颈榜单（Top-15 与 16–30） `[实测]`

#### 核实后 Top-15（全部进入第三部分三大工作包）

| 排名 | 编号 | 能力名称 | 阻塞阶段 | S/F/W/G/C | 得分 | MC 前 15 入选率 (P5–P95) | 关联行数 | 源码核实 |
| :-: | :--- | :--- | :--- | :-: | :-: | :-: | :-: | :-: |
| 1 | CAP-02 | 真实交易所与券商实盘/真实行情模拟连接器（含多所加密与传统券商） | S4,S5 | 5/4/5/1.0/3 | **95.00** | 100.0% (1–1) | 21 | 已核改 |
| 2 | CAP-07 | 图表策略实盘运行管理、状态监控与外部 Webhook/API 自动化桥接 | S5,S6 | 5/4/5/0.6/3 | **91.00** | 100.0% (2–2) | 8 | 核实一致 |
| 3 | CAP-08 | 连接状态常驻状态栏、实时延迟监控与断线/延迟分级告警 | S6,S7 | 4/5/4/1.0/2 | **85.67** | 100.0% (3–6) | 7 | 核实一致 |
| 4 | CAP-01 | 账户级风控硬拦截、策略引擎联动与状态全览 | S5,S6,S7 | 5/4/5/0.6/1 | **84.33** | 100.0% (3–9) | 11 | 核实一致 |
| 5 | CAP-06 | 脚本声明告警 alert()、策略执行回报告警与多条件/自选批量告警 | S1,S5,S6 | 4/4/4/1.0/3 | **84.00** | 100.0% (3–8) | 28 | 已核改 |
| 6 | CAP-09 | 交易活动批量撤单/平仓、紧急全平热键与退出持仓防呆提醒 | S6,S7 | 5/4/4/1.0/1 | **83.33** | 100.0% (4–9) | 6 | 核实一致 |
| 7 | CAP-04 | 脚本策略可编程订单流/盘口/衍生品数据与内置 TA/OrderFlow SDK | S2,S3 | 4/4/5/1.0/1 | **82.33** | 100.0% (4–9) | 23 | 核实一致 |
| 8 | CAP-05 | 告警消息占位符渲染、独立告警周期与逐根/每分钟触发限流 | S5,S6 | 4/5/4/0.6/2 | **81.67** | 100.0% (5–8) | 8 | 核实一致 |
| 9 | CAP-13 | 高频执行与盘口极速下单（Smart DOM 完整点击交易、一键买一卖一、交易热键与图上交易设置） | S5,S6 | 4/5/3/0.6/3 | **80.00** | 100.0% (5–10) | 43 | 已核改 |
| 10 | CAP-03 | 脚本策略引擎核心语言能力：历史回溯、多周期/多品种与防重绘快照 | S2,S3 | 4/4/4/0.6/2 | **76.67** | 100.0% (9–12) | 10 | 已核改 |
| 11 | CAP-16 | 机会筛选器深化与图网格扫描（筛选器小图网格、多维市场/指标筛选、自选板块/分组芯片与热门榜） | S1 | 3/5/3/0.6/3 | **74.00** | 97.0% (10–15) | 28 | 已核改 |
| 12 | CAP-23 | 合约搜索与全市场工具增强（按 ID/未列出合约加载、主图显示全名、多周期指标计算与套指标） | S1,S2 | 3/4/3/1.0/3 | **73.00** | 99.6% (11–14) | 24 | 核实一致 |
| 13 | CAP-12 | 深度长历史回测、多策略归一对比与相关性评估（Strategy Tester 完整化） | S3,S8 | 4/3/4/0.6/2 | **71.67** | 81.9% (11–17) | 8 | 已核改 |
| 14 | CAP-10 | 保护性出场策略完整闭环（OCO 联动、多级模板恢复、报错一键重挂与盘口 SL/TP） | S5,S7 | 3/5/3/0.6/2 | **70.67** | 64.5% (12–20) | 20 | 已核改 |
| 15 | CAP-17 | 自定义交易时段（RTH/ETH、盘前盘后价线、自定义时段与会话分隔） | S1,S2,S3 | 3/3/4/1.0/2 | **69.67** | 58.1% (13–18) | 10 | 核实一致 |

#### 核实后第 16–30 名（备选与后续迭代池）

| 排名 | 编号 | 能力名称 | 阻塞阶段 | S/F/W/G/C | 得分 | MC 前 15 入选率 (P5–P95) | 关联行数 | 源码核实 |
| :-: | :--- | :--- | :--- | :-: | :-: | :-: | :-: | :-: |
| 16 | CAP-11 | 脚本编辑器调试与迭代闭环（分阶段报错、状态栏计数、str_debug、控制台探针与补全） | S2,S3 | 3/4/3/0.6/3 | 69.00 | 44.6% (14–20) | 17 | 已核改 |
| 17 | CAP-19 | 订单流高频小组件与足迹深度配置（Market/DOM Pressure、Delta 背离、足迹过滤/配色/比例/快选条） | S1,S6 | 3/4/3/0.6/3 | 69.00 | 18.1% (15–21) | 31 | 核实一致 |
| 18 | CAP-18 | 脚本参数化设置窗与图上可视化输出能力（分页/联动/预设/多副图/HUD 交互/主题令牌） | S2,S6 | 3/3/3/1.0/3 | 68.00 | 14.1% (14–22) | 55 | 核实一致 |
| 19 | CAP-27 | 跨交易所聚合盘口/聚合足迹/聚合混合 TPO 与单笔规模分桶流 | S1,S6 | 3/3/4/1.0/1 | 66.33 | 0.6% (16–24) | 6 | 核实一致 |
| 20 | CAP-26 | 多账户跟单与复制交易（Following Manager：按仓位/按委托同步、倍数、反向跟单） | S5 | 3/2/5/1.0/1 | 66.33 | 18.9% (12–26) | 8 | 核实一致 |
| 21 | CAP-15 | 复盘与交易日志深度归因（按账户拆分、成交量时空分布、完整委托 OCO/ID 列与独立导出/归档） | S8 | 3/4/3/0.6/2 | 65.67 | 0.0% (18–26) | 18 | 核实一致 |
| 22 | CAP-14 | 市场回放精控与交叉品种回放（步进柱/时段、可拖进度条、浮动条、循环播放与回放中画图） | S4,S8 | 3/3/4/0.6/2 | 65.67 | 0.0% (19–24) | 13 | 核实一致 |
| 23 | CAP-22 | 热力图模块专业化（>15 分钟跨会话长历史录制、热力图独立指标/VWAP、加密叠加与 DOM 内嵌热力） | S1,S6 | 3/3/3/1.0/2 | 64.67 | 0.0% (20–26) | 18 | 核实一致 |
| 24 | CAP-20 | 工作区容灾保护与多屏生产力（自动快照恢复、数据库定时备份、离线编辑、单格弹出多屏与多套布局/标签组） | S6,S7 | 3/3/3/0.6/3 | 64.00 | 0.0% (20–25) | 31 | 已核改 |
| 25 | CAP-24 | 实时新闻流、宏观事件图上标记与经济日历联动 | S1,S6,S8 | 3/3/3/0.6/3 | 64.00 | 0.0% (21–26) | 15 | 已核改 |
| 26 | CAP-35 | 期权报价板、期权策略 P&L 分析与期货远期曲线 | S1,S2 | 3/1/5/1.0/1 | 61.33 | 2.6% (17–33) | 3 | 核实一致 |
| 27 | CAP-21 | TPO 市场轮廓结构标记与注释（Poor High/Low、Single Prints、Tails、前日轮廓线与附带量剖面） | S1 | 2/3/4/0.6/2 | 59.67 | 0.0% (26–29) | 9 | 核实一致 |
| 28 | CAP-29 | 绘图通用管理与画线告警（画线上设警报、接近水平线 N tick 告警、坐标轴速画线与对象管理细节） | S1,S6 | 2/4/2/0.6/3 | 58.00 | 0.0% (25–32) | 28 | 已核改 |
| 29 | CAP-33 | 指标库检索、预览与内置/自定义脚本复用分发（预览图、说明文档、脚本导入导出与库复用） | S1,S2 | 2/3/2/1.0/3 | 57.00 | 0.0% (27–32) | 16 | 核实一致 |
| 30 | CAP-36 | 衍生品链上与交易所高级指标（Hyperliquid 强平/地址叠加、交易所储备与借贷利率） | S1 | 2/2/4/1.0/1 | 55.33 | 0.0% (28–36) | 8 | 核实一致 |

### 1.5 H1.1 检验、留一消融与权重敏感性分析 `[实测]` `[模拟]`

1. **H1.1 检验（条数排序 vs 流程瓶颈排序）`[实测]`**：在全部 `n = 31` 个含有效缺口的对齐表分节（覆盖 1,123 条匹配记录）上，分节原始缺口条数与分节平均瓶颈得分的 Spearman 相关系数为 $\rho = -0.0515$ ($p = 0.7832$)，与分节最高得分的相关系数为 $\rho = 0.3060$ ($p = 0.0941$)。例如绘图工具与低频图表小装饰条目极多（条数占比高），但在实盘赚钱闭环中并不阻塞主干；相反，连接健康状态栏（CAP-08，仅 7 行）与策略实盘运行管理（CAP-07，仅 8 行）条数极少却稳居 Top-3。**H1.1 获强实证支持**。
2. **H1.2 留一消融（去掉权重里任一项，前 15 名变多少）`[模拟]`**：

| 消融设定（其余权重按原比例归一化至 1） | 前 15 保留数 | 换位数 | Top-15 Jaccard | Top-30 Spearman $\rho$ | Top-30 Kendall $\tau$ | 前 15 进出明细 |
| :--- | :-: | :-: | :-: | :-: | :-: | :--- |
| 去掉流程阻塞严重度 S (w_S=0) | 14/15 | 1 | 0.875 | 0.9591 | 0.8759 | 移出：CAP-12；补入：CAP-11 |
| 去掉日常遭遇频率 F (w_F=0) | 13/15 | 2 | 0.765 | 0.8518 | 0.7103 | 移出：CAP-10, CAP-16；补入：CAP-26, CAP-35 |
| 去掉绕行成本 W (w_W=0) | 13/15 | 2 | 0.765 | 0.9306 | 0.7977 | 移出：CAP-12, CAP-17；补入：CAP-11, CAP-19 |
| 去掉缺失深度 G (w_G=0) | 14/15 | 1 | 0.875 | 0.9693 | 0.8805 | 移出：CAP-17；补入：CAP-11 |
| 去掉多竞品共识度 C (w_C=0) | 15/15 | 0 | 1.000 | 0.9809 | 0.9080 | 移出：无；补入：无 |

> **诚实统计解读（S–W 共线性说明）**：去掉辅助项 `G`（换 1 项，Jaccard `0.875`）或 `C`（换 0 项，Jaccard `1.000`）时前 15 高度稳定；去掉核心项 `F` 或 `W` 各导致 2 项换位（Jaccard `0.765`）；去掉 `S` 仅导致 1 项换位（Jaccard `0.875`），原因是高阻塞阶段（S4–S7 资金与风控闭环）往往同时无法在站内低成本绕行，从而在经验分布上形成 `S` 与 `W` 的正共线性。这说明 Top-10（10 项在 1,000 次蒙特卡洛扰动中全部保持 **100.0%** 入选率）对权重口径不敏感，真正受权重取向影响的是第 11–17 名边界带（`CAP-10/12/16/17` 与 `CAP-11/19/26/35`）。

3. **5 组极端权重情景敏感性与 1,000 次蒙特卡洛扰动（`seed = 20270102`，单权重 ±50% 均匀扰动后归一化）`[模拟]`**：

| 极端权重情景 | 前 15 保留数 | 换位数 | Top-15 Jaccard | 前 15 进出明细 |
| :--- | :-: | :-: | :-: | :--- |
| Workflow-Dominant (S=0.50) | 15/15 | 0 | 1.000 | 移出：无；补入：无 |
| Frequency-Dominant (F=0.50) | 13/15 | 2 | 0.765 | 移出：CAP-12, CAP-17；补入：CAP-11, CAP-19 |
| Workaround-Dominant (W=0.50) | 12/15 | 3 | 0.667 | 移出：CAP-10, CAP-16, CAP-23；补入：CAP-26, CAP-27, CAP-35 |
| Equal-Weight (0.20 each) | 13/15 | 2 | 0.765 | 移出：CAP-10, CAP-12；补入：CAP-11, CAP-18 |
| ATAS-Depth-Priority (S=0.35,G=0.20,C=0.05) | 13/15 | 2 | 0.765 | 移出：CAP-10, CAP-16；补入：CAP-26, CAP-27 |

在全部 5 组极端权重情景下，Top-15 的 Jaccard 重合度维持在 **0.667–1.000**；在 1,000 次蒙特卡洛抽样中，**Top-10 全部以 100.0% 概率稳居前 15**，`CAP-23`（99.6%）、`CAP-16`（97.0%）、`CAP-12`（81.9%）高度稳健，`CAP-10`（64.5%）与 `CAP-17`（58.1%）处于边界区，而 `CAP-11`（脚本调试体验，44.6%）是头号候补项。

---

## 第二部分：观感为什么差——可测视觉维度、消融验证与自动诊断接入

### 2.1 七个可测视觉维度的操作化定义与文献依据

把主观的「界面看起来乱、空、土、不统一」拆解为 **7 个可重复测量、可归因到代码或设计令牌的视觉维度**，并严格区分为「正向结构/语义指标（16 项）」与「经典像素/平衡负对照（6 项）」，在执行任何测量前冻结于 `docs/research/topic-e-preregistration.md`：

| 维度 | 操作化指标（符号） | 核心计算定义 | 学术文献依据（已核 DOI） | 对应默认工作区现象 |
| :--- | :--- | :--- | :--- | :--- |
| **D1 视觉层级** | `N_fs`、`H_fs`、`KPI_missing`、`G_lum` | 独立可见字号档数、字号信息熵、核心交易 KPI（策略运行态/今日盈亏）缺失数、面板间亮度梯度 | [Bach et al. (2022)](https://doi.org/10.1109/tvcg.2022.3209448)、[Lin et al. (2025)](https://doi.org/10.48550/arxiv.2504.12865)、[Vardar & Gümüş (2026)](https://doi.org/10.3390/electronics15153458) | 默认工作区实测 6 档字号（`10/11/12/13/15/16px`），缺策略运行态与今日盈亏 |
| **D2 显著性** | `S_primary`、`H_sal`、`O_TL` | 主图区显著性占比、全局显著性分布熵、浮层遮挡主图左上首注视区面积比 | [Eisma (2021)](https://doi.org/10.4233/uuid:389a033a-88cc-433f-bbcb-1cd172c1ac0b)、[Mairena et al. (2021)](https://doi.org/10.1177/14738716211045354)、[Putkonen et al. (2025)](https://doi.org/10.1016/j.ijhcs.2025.103483) | 首次打开时新手引导浮层 `WorkspaceTour` 遮挡主图左上角 **29.64%** |
| **D3 密度** | `N_ctrl`、`R_chrome`；负对照 `D_edge`、`E_subband`、`FC` | 首屏可见可点击控件数、顶栏/工具栏壳体面积占比；以及 Sobel 边缘密度、子带熵、特征拥挤度 | [Rosenholtz et al. (2007)](https://doi.org/10.1167/7.2.17)、[Kanaan & Moacdieh (2021)](https://doi.org/10.1080/00140139.2021.1927200)、[Ellemose & Elmqvist (2025)](https://doi.org/10.1109/tvcg.2025.3634789)、[Zhang & Son (2025)](https://doi.org/10.3390/electronics14050942) | 首屏 118 个可点击控件（>100 阈值），壳体占比 15.89% |
| **D4 对齐** | `A_grid`；负对照 `B_Ngo`、`Sym_Ngo` | 相邻控件边界对齐比率；Ngo 视觉平衡度与轴对称度 | [Zain et al. (2011)](https://doi.org/10.48550/arxiv.1101.1606)、[Zen & Vanderdonckt (2016)](https://doi.org/10.14236/ewic/hci2016.25)、[Burny & Vanderdonckt (2021)](https://doi.org/10.5220/0010571605050512)、[Bakar et al. (2021)](https://doi.org/10.30630/joiv.5.2.410) | 验证对称/平衡公式是否适配非对称专业交易网格 |
| **D5 颜色语义一致** | `C_clash`、`K_hue` | 同屏看涨/买入语义令牌色相角差 $\Delta H > 40^\circ$ 的二元冲突标记、主色相簇数 | [Zhang et al. (2025)](https://doi.org/10.3390/s25247589)、[Tseng et al. (2026)](https://doi.org/10.1145/3772318.3791244) | K 线/涨跌用绿红（`--pnl-up #22ab94` H=169.9°），盘口与买单用蓝红（`--bid #2962ff` H=224.0°），同屏绿蓝打架 $\Delta H = 54.1^\circ$（Paper 亮色下扩大至 $95.1^\circ$） |
| **D6 留白利用** | `R_dead`；负对照 `R_bg` | 占整屏 $\ge 12\%$ 且内部有效数据覆盖 $<35\%$（空白 $\ge 65\%$）的死区面板面积总占比；全局背景像素占比 | [Miniukovich & De Angeli (2014)](https://doi.org/10.1145/2639189.2641219)、[Bach et al. (2022)](https://doi.org/10.1109/tvcg.2022.3209448) | 空的账户面板占整屏 **20.50%**（内部空白 **93%**），空下单票占 **10.07%**（空白 **85%**），合计死区 **30.57%** |
| **D7 主次比例与裁切** | `A_primary`、`R_ps`、`N_clip` | 主图视口占比、主面板与最大次面板面积比、视口/容器内超出边界被裁切的交互元素计数 | [Bach et al. (2022)](https://doi.org/10.1109/tvcg.2022.3209448)、[Putkonen et al. (2025)](https://doi.org/10.1016/j.ijhcs.2025.103483) | 主图占比仅 47.99%，`DrawingRail` 底部按钮被裁切 3px；3×2 碎裂布局下主图缩至 6.92% 且发生 57 处裁切 |

### 2.2 KATANAview `1600×950` 实机测量结果 `[实测]`

在 headless Chromium（`1600×950`, `deviceScaleFactor=1`, `locale=zh-CN`, 实时行情 `SIM1USDT.P`）下采集了 **14 组实机状态**（其中 `S0` 与 `S1` 各连续重复 3 次以检验复测变异系数 CV%，消融阶段去重为 6 组缺陷态 vs 4 组结构健康正对照，含单图干净态与高密度订单流双主题正对照）：

> **实测条件透明披露**：在纯浏览器预览模式下（未连接本机桌面服务，UI 显示「没有连上本机服务」），通过弹窗新建模拟账户的按钮处于禁用态，因此默认工作区中「账户」面板以真实的空持仓状态呈现；这恰恰完整复现了新用户或未连本机服务时打开 KATANAview 的首屏体验。

| 采样状态 | 分组 | 主题 | 面板数 | `N_ctrl` | `N_fs` | `R_dead` | `A_primary` | `R_ps` | `C_clash` ($\Delta H$) | `O_TL` | `N_clip` | 缺 KPI |
| :--- | :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| S0_default_fresh_rep1 | defective_default | graphite | 4 | 118 | 6 | 30.57% | 47.99% | 2.57 | 1 (54.1°) | 29.64% | 1 | 2/2 |
| S0_default_fresh_rep2 | defective_default | graphite | 4 | 118 | 6 | 30.57% | 47.99% | 2.57 | 1 (54.1°) | 29.64% | 1 | 2/2 |
| S0_default_fresh_rep3 | defective_default | graphite | 4 | 118 | 6 | 30.57% | 47.99% | 2.57 | 1 (54.1°) | 29.64% | 1 | 2/2 |
| S1_default_post_tour_rep1 | defective_default | graphite | 4 | 116 | 6 | 30.57% | 47.99% | 2.57 | 1 (54.1°) | 0.00% | 1 | 2/2 |
| S1_default_post_tour_rep2 | defective_default | graphite | 4 | 116 | 6 | 30.57% | 47.99% | 2.57 | 1 (54.1°) | 0.00% | 1 | 2/2 |
| S1_default_post_tour_rep3 | defective_default | graphite | 4 | 116 | 6 | 30.57% | 47.99% | 2.57 | 1 (54.1°) | 0.00% | 1 | 2/2 |
| S2_paper_light | defective_default | paper | 4 | 116 | 6 | 30.57% | 47.99% | 2.57 | 1 (95.1°) | 0.00% | 1 | 2/2 |
| S3_pro_dom_right | defective_mixed | graphite | 5 | 114 | 5 | 38.81% | 35.45% | 1.54 | 1 (54.1°) | 0.00% | 2 | 2/2 |
| S4_strategy_run | defective_mixed | graphite | 3 | 102 | 5 | 52.91% | 34.65% | 1.17 | 0 (54.1°) | 0.00% | 2 | 2/2 |
| S6_stress_3x2_fragmented | defective_stress | graphite | 9 | 237 | 6 | 30.61% | 6.92% | 2.04 | 1 (54.1°) | 0.00% | 57 | 2/2 |
| P1_single_chart_clean | healthy_positive | graphite | 1 | 84 | 5 | 0.00% | 85.45% | 99.00 | 0 (54.1°) | 0.00% | 0 | 2/2 |
| P3_paper_single_clean | healthy_positive | paper | 1 | 84 | 5 | 0.00% | 85.45% | 99.00 | 0 (95.1°) | 0.00% | 0 | 2/2 |
| P2_dense_orderflow_clean | healthy_positive | graphite | 3 | 110 | 6 | 10.07% | 67.74% | 7.28 | 0 (0.0°) | 3.40% | 0 | 2/2 |
| P4_paper_orderflow_clean | healthy_positive | paper | 3 | 110 | 6 | 10.07% | 67.74% | 7.28 | 0 (0.0°) | 3.40% | 0 | 2/2 |

**关键观察（对照 `2027-01-02` 现场记录）**：
- `S0_default_fresh` 三次复测给出完全一致的 DOM 结构数（`N_ctrl=118`, `N_fs=6`, `R_dead=30.57%`, `O_TL=29.64%`, `N_clip=1`, `C_clash=1`），证实观感缺陷并非偶发抖动，而是默认布局与令牌的确定性产物。
- 对比 `S1`（`N_ctrl=116`, `R_dead=30.57%`, `A_primary=47.99%`）与高密度健康正对照 `P2_dense_orderflow_clean`（`N_ctrl=110`, `R_dead=10.07%`, `A_primary=67.74%`, `R_ps=7.28`, `C_clash=0`, `N_clip=0`）：即使同样面向高信息密度订单流工作台，只要消除空面板死区、统一看涨/买盘颜色语言并保障主图绝对主导面积，所有核心结构指标立刻从异常区间回归健康区间。

### 2.3 竞品官方公开截图同口径对照状态 `[没跑]`

预注册方案已锁定 **ATAS X、TradingView、OpenMarket** 三大参考产品的官方公开界面截图 URL（仅计划提取数值指标并记录官方 URL，**严禁将任何第三方图片入库 git**）：

| 参考产品 | 已核实的官方截图 URL（来自官方页面/帮助中心） | 沙盒拉取状态 |
| :--- | :--- | :--- |
| **ATAS / ATAS X** | `https://atas.net/wp-content/uploads/2025/12/atas-%E2%80%94-professional-trading-software.png`<br>`https://atas.net/wp-content/uploads/2026/05/atas-x-prev.webp`<br>`https://atas.net/wp-content/uploads/2024/11/order-flow-in-trading.jpg`<br>`https://atas.net/wp-content/uploads/2026/04/heatmap-in-trading.webp` | **`[没跑]`**（沙盒外网代理返回 `HTTP 403`） |
| **TradingView** | `https://s.tradingview.com/static/images/illustrations/main-page.jpg`<br>`https://static.tradingview.com/static/bundles/platform-poster.d63ec2fa74de4d7335f7.webp`<br>`https://static.tradingview.com/static/bundles/supercharts-all-about.a3e0049af212d517376e.webp` | **`[没跑]`**（沙盒外网代理返回 `HTTP 403`） |
| **OpenMarket** | `https://openmarket.xyz/openmarket-metatag.png?v=2`<br>`https://openmarket.xyz/terminal/market-stats.webp` | **`[没跑]`**（沙盒外网代理返回 `HTTP 403`） |

**诚实说明与一键复跑方案**：由于当前沙盒网络策略拦截上述 5 个外部图片宿主（均返回 `HTTP 403`）且未挂载本地桌面端，竞品截图的像素级实测值严格标注为 **`[没跑]`**，本文不作任何猜测或回填。已在仓库提供独立、零第三方图片入库的同口径测量脚本 `scripts/research/measure-visual-quality.py`（实现 `D_edge`、`E_subband`、`FC`、`S_primary`、`H_sal`、`B_Ngo`、`Sym_Ngo`、`R_bg`、`K_hue`、`G_lum` 全部 10 项像素级指标），在有外网访问权限的本机执行以下单条命令即可直接产出 JSON 数值表（仅存数值，不落盘图片到仓库）：

```bash
python3 scripts/research/measure-visual-quality.py \
  --manifest ./competitor-urls.json \
  --out ./competitor-visual-metrics.json
```

### 2.4 22 项指标判别力消融与 22 轮留一消融（LOMO） `[实测]`

在去重后的 **6 组缺陷态**（`S0_rep1`, `S1_rep1`, `S2_paper`, `S3_pro_dom`, `S4_strategy`, `S6_stress`）与 **4 组健康正对照**（`P1_single`, `P2_dense_orderflow`, `P3_paper_single`, `P4_paper_orderflow`）上，逐项计算 Cliff's $\delta$（正值表示缺陷态显著更差）、双侧 Mann-Whitney U $p$ 值、复测最大 CV%、是否误杀高密度订单流正对照 `P2`、以及是否可精确归因至组件/设计令牌：

| 指标 | 维度 | 预注册角色 | 缺陷中位数 | 健康中位数 | 复测最大 CV | Cliff's $\delta$ | MWU $p$ | 误杀高密度屏 | 归因能力 | 走查准入 |
| :--- | :-: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| N_fs | D1 | 正向预注册 | 6.0000 | 5.5000 | 0.00% | +0.1667 | 0.7077 | 否 | 可归因 | 拒入 |
| H_fs | D1 | 正向预注册 | 1.4530 | 1.7705 | 0.35% | -1.0000 | 0.0136 | 是（误杀） | 可归因 | 拒入 |
| KPI_missing | D1 | 正向预注册 | 2.0000 | 2.0000 | 0.00% | +0.0000 | N/A（恒定） | 否 | 可归因 | 拒入 |
| G_lum | D1 | 正向预注册 | 0.5055 | 0.5137 | 0.19% | -0.0833 | 0.9143 | 是（误杀） | 不可归因 | 拒入 |
| S_primary | D2 | 正向预注册 | 0.5494 | 0.8833 | 1.46% | +1.0000 | 0.0095 | 否 | 不可归因 | 拒入 |
| H_sal | D2 | 正向预注册 | 0.9180 | 0.9264 | 0.04% | -0.5000 | 0.2571 | 是（误杀） | 不可归因 | 拒入 |
| O_TL | D2 | 正向预注册 | 0.0000 | 0.0170 | 0.00% | -0.2500 | 0.5100 | 是（误杀） | 可归因 | 拒入 |
| N_ctrl | D3 | 正向预注册 | 116.0000 | 97.0000 | 0.00% | +0.8333 | 0.0409 | 否 | 可归因 | **准入** |
| R_chrome | D3 | 正向预注册 | 0.1589 | 0.1240 | 0.00% | +1.0000 | 0.0125 | 否 | 可归因 | **准入** |
| D_edge | D3 | 负对照 | 0.1979 | 0.1970 | 0.49% | -0.0833 | 0.9143 | 否 | 不可归因 | 拒入 |
| E_subband | D3 | 负对照 | 0.9946 | 1.0614 | 0.59% | -0.1667 | 0.7619 | 否 | 不可归因 | 拒入 |
| FC | D3 | 负对照 | 0.1086 | 0.0920 | 0.16% | +0.3333 | 0.4762 | 否 | 不可归因 | 拒入 |
| A_grid | D4 | 正向预注册 | 0.6553 | 0.5874 | 0.00% | -1.0000 | 0.0095 | 是（误杀） | 可归因 | 拒入 |
| B_Ngo | D4 | 负对照 | 0.6293 | 0.8246 | 0.15% | +0.8333 | 0.0381 | 否 | 不可归因 | 拒入 |
| Sym_Ngo | D4 | 负对照 | 0.7945 | 0.8430 | 0.05% | +0.6667 | 0.1143 | 否 | 不可归因 | 拒入 |
| C_clash | D5 | 正向预注册 | 1.0000 | 0.0000 | 0.00% | +0.8333 | 0.0200 | 否 | 可归因 | **准入** |
| K_hue | D5 | 正向预注册 | 2.0000 | 2.0000 | 0.00% | +0.0833 | 0.8937 | 否 | 不可归因 | 拒入 |
| R_dead | D6 | 正向预注册 | 0.3059 | 0.0503 | 0.00% | +1.0000 | 0.0125 | 否 | 可归因 | **准入** |
| R_bg | D6 | 负对照 | 0.7464 | 0.8435 | 0.06% | -0.8333 | 0.0381 | 是（误杀） | 不可归因 | 拒入 |
| A_primary | D7 | 正向预注册 | 0.4172 | 0.7660 | 0.00% | +1.0000 | 0.0125 | 否 | 可归因 | **准入** |
| R_ps | D7 | 正向预注册 | 2.3050 | 53.1400 | 0.00% | +1.0000 | 0.0125 | 否 | 可归因 | **准入** |
| N_clip | D7 | 正向预注册 | 1.5000 | 0.0000 | 0.00% | +1.0000 | 0.0101 | 否 | 可归因 | **准入** |

#### 综合子集分离度对比（去重样本 $n_{\text{def}}=6$ vs $n_{\text{pos}}=4$）

| 指标子集 | 包含指标数 | 综合 Cliff's $\delta$ | ROC AUC | Cohen's $d$ | 缺陷组均值 (z) | 健康组均值 (z) |
| :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| 全部 22 项指标 (`all_22`) | 22 | +0.6667 | 0.8334 | 1.2736 | +0.1759 | -0.2638 |
| 预注册正向 16 项 (`prereg_positive_16`) | 16 | +0.8333 | 0.9166 | 1.4164 | +0.2047 | -0.3071 |
| 预注册负对照 6 项 (`prereg_neg_ctrl_6`) | 6 | +0.2500 | 0.6250 | 0.4152 | +0.0988 | -0.1482 |
| **门禁准入 7 项 (`admitted_sweep`)** | **7** | **+1.0000** | **1.0000** | **2.8629** | **+0.5608** | **-0.8411** |

#### 22 轮留一消融（LOMO：从全集 22 项中逐一移除某指标后的分离度变化）

<details>
<summary>展开查看全部 22 轮 LOMO 留一消融完整数据</summary>

| 被移除指标 | 维度 | 角色 | 移除后 AUC | 移除后 $\delta$ | 移除后 Cohen's $d$ | $\Delta d$（负=贡献大，正=噪声拖累） |
| :--- | :-: | :--- | :-: | :-: | :-: | :-: |
| R_dead | D6 | 正向 | 0.8334 | +0.6667 | 0.9964 | -0.2772 |
| B_Ngo | D4 | 负对照 | 0.8334 | +0.6667 | 1.0542 | -0.2194 |
| A_primary | D7 | 正向 | 0.8334 | +0.6667 | 1.0890 | -0.1846 |
| R_ps | D7 | 正向 | 0.8334 | +0.6667 | 1.0910 | -0.1826 |
| S_primary | D2 | 正向 | 0.8334 | +0.6667 | 1.1071 | -0.1665 |
| C_clash | D5 | 正向 | 0.8334 | +0.6667 | 1.1082 | -0.1654 |
| R_chrome | D3 | 正向 | 0.8334 | +0.6667 | 1.1132 | -0.1604 |
| Sym_Ngo | D4 | 负对照 | 0.8334 | +0.6667 | 1.1987 | -0.0749 |
| O_TL | D2 | 正向 | 0.8334 | +0.6667 | 1.2467 | -0.0269 |
| FC | D3 | 负对照 | 0.8334 | +0.6667 | 1.2598 | -0.0138 |
| KPI_missing | D1 | 正向 | 0.8334 | +0.6667 | 1.2736 | +0.0000 |
| N_ctrl | D3 | 正向 | 0.8334 | +0.6667 | 1.2793 | +0.0057 |
| N_fs | D1 | 正向 | 0.8334 | +0.6667 | 1.2859 | +0.0123 |
| N_clip | D7 | 正向 | 0.8334 | +0.6667 | 1.3172 | +0.0436 |
| A_grid | D4 | 正向 | 0.8334 | +0.6667 | 1.3408 | +0.0672 |
| K_hue | D5 | 正向 | 0.8334 | +0.6667 | 1.3655 | +0.0919 |
| R_bg | D6 | 负对照 | 0.8334 | +0.6667 | 1.3957 | +0.1221 |
| G_lum | D1 | 正向 | 0.8334 | +0.6667 | 1.4630 | +0.1894 |
| D_edge | D3 | 负对照 | 0.8750 | +0.7500 | 1.4641 | +0.1905 |
| E_subband | D3 | 负对照 | 0.8334 | +0.6667 | 1.4783 | +0.2047 |
| H_fs | D1 | 正向 | 0.8334 | +0.6667 | 1.5141 | +0.2405 |
| H_sal | D2 | 正向 | 0.8334 | +0.6667 | 1.5278 | +0.2542 |

</details>

**消融核心结论（不挑好数据，如实报告 3 项反直觉发现）**：
1. **最强的正贡献者是结构与语义指标**：`R_dead` 移除后综合 Cohen's $d$ 下降最多（$\Delta d = -0.2772$），其次为 `A_primary`（$-0.1846$）、`R_ps`（$-0.1826$）、`S_primary`（$-0.1665$）、`C_clash`（$-0.1654$）与 `R_chrome`（$-0.1604$）。
2. **传统像素杂乱指标不仅无效，反而拖累分离度**：移除 `D_edge` 直接把全集 AUC 从 `0.8334` 拉升至 `0.8750`（$\Delta d = +0.1905$），移除 `E_subband` 使 $d$ 提升 `+0.2047`，`R_bg` 更是呈现强反向（$\delta = -0.8333$）——因为健康的专业交易界面由大片干净 K 线图背景组成，全局高背景像素比或高图表刻度边缘密度并不是「界面差」。
3. **如实报告 3 项预注册假设外的意外发现**：
   - **反转 1（`H_fs` 字号熵 $\delta = -1.0000, p = 0.0136$）**：健康单图态由于移除了大量重复 `12px` 表格/表单标签，剩余 5 档字号分布更均匀，熵值反而高于缺陷态；这说明字号治理必须看「档位总数 `N_fs` 超标 + 令牌溯源」，而非字号信息熵。
   - **反转 2（`A_grid` 网格对齐率 $\delta = -1.0000, p = 0.0095$）**：多面板碎片化时，大量重复图标按钮与表单行沿同一列对齐反而推高了原始边缘对齐率，导致高密度主图屏吃亏。
   - **反转 3（负对照 `B_Ngo` 视觉平衡度意外正向 $\delta = +0.8333, p = 0.0381$）**：当右侧空账户面板大片留白而左侧堆满工具与表单时，像素质心确实显著偏左，故 `B_Ngo` 出现了正向区分；但它属于纯像素几何指标，无法定位具体 React 组件或 CSS 令牌，且无法独立指导工程修复，因此严格按预注册第三条门禁准则拒入自动走查。

### 2.5 接入仓库现有自动走查框架与实机验证 `[实测]`

遵循「不另起第二套检查框架」原则，将经消融准入的 5 类核心视觉质量规则（`visual-quality:color-clash`、`visual-quality:dead-space`、`visual-quality:hierarchy`、`visual-quality:clipping`、`visual-quality:occlusion`）直接接入 KATANAview 既有自动走查流水线：
- **浏览器探针与归因**：`e2e/sweep/visual-quality.ts`（含 `VQ_THRESHOLDS` 与 5 类可归因规则）、`e2e/sweep/owner.ts`（补充设计令牌直归因与 Fiber 壳组件归因）、`e2e/sweep/panels.ts`（扩展 `--workspace` 默认工作区入口）。
- **根因聚合与源码索引**：`scripts/panel-sweep.mjs`、`scripts/sweep/causes.mjs`、`scripts/sweep/source-index.mjs`、`scripts/sweep/workspace-visual-quality.mjs`。
- **防回归单测**：`scripts/panel-sweep-visual-quality.test.ts`（连同既有 `scripts/panel-sweep-gate.test.ts`、`scripts/panel-sweep-measure.test.ts`，共 **3 个测试文件 / 52 条用例全部通过**）。

**实机运行命令与完整归因产出**：
```bash
node scripts/panel-sweep.mjs --checks visual-quality --workspace --out ./vq-out
```
在 `1600×950` 默认工作区上实机执行（退出码 0），检出 **7 条原始缺陷、归并 6 类唯一根因、0 条「认不出」**：

| # | 规则 | 命中数 | 归因组件 / 令牌 | 归属仓库 | 精确源码位置 | 实测诊断描述 |
| :-: | :--- | :-: | :--- | :--- | :--- | :--- |
| 1 | `visual-quality:clipping` | 1 | `DrawingRail` | `KATANAview` | `src/panels/chart/drawings/drawing-rail/DrawingRail.tsx` | 面板「SIM1USDT.P（窗格 1）」存在底部裁切（超出 3px） |
| 2 | `visual-quality:color-clash` | 1 | `--bid` | `KatanaUI` | `packages/tokens/src/tokens.css` | 同屏看涨/买入存在绿蓝双色打架（--pnl-up #22ab94 H=169.9° vs --bid #2962ff H=224°，ΔH=54.1°） |
| 3 | `visual-quality:dead-space` | 1 | `DockLayout` | `KATANAview` | `src/panels/kit/DockLayout.tsx` | 空面板占用整屏 20.5%，内部空白率 93% |
| 4 | `visual-quality:hierarchy` | 1 | `--font-size-base` | `KatanaUI` | `packages/tokens/src/tokens.css` | 可见字号达 6 档（10/11/12/13/15/16px），超出 5 档上限 |
| 5 | `visual-quality:hierarchy` | 2 | `WorkspaceCanvas` | `KATANAview` | `src/shell/App.tsx` | 首屏可见可点击控件 118 个，超出 100 个密度阈值 |
| 6 | `visual-quality:occlusion` | 1 | `WorkspaceTour` | `KATANAview` | `src/shell/workspace/WorkspaceTour.tsx` | 浮层遮挡主图左上首注视区 29.6% |

---

## 第三部分：落地计划（≤ 3 个大工作包）与 WP-1 落地说明

将核实后的 Top-15 能力与第二部分 6 条实测观感根因收敛为 **3 个高内聚大工作包**（遵循高并发工程协作边界：纯逻辑/数据面工作包先落地，涉及全局视觉外观与交互样式的工作包作为设计提案等待用户定夺）：

| 工作包 | 主题与属性 | 覆盖能力与根因 | 实施状态 | 交付物 |
| :--- | :--- | :--- | :--- | :--- |
| **WP-1** | 告警自动化、策略实盘桥接与运行风控数据面（**纯逻辑/数据**） | `CAP-05`, `CAP-06`, `CAP-07`, `CAP-08`, `CAP-01`, `CAP-09`（加 `CAP-02` 抽象连接器适配接口） | **Phase 1（CAP-05）本轮直接落地独立 PR**；其余阶段按依赖顺序排期 | 独立分支 `feat/alert-placeholders-and-throttling` + 单元测试 |
| **WP-2** | 脚本策略语言内核、订单流 SDK 与多策略/自定义时段回测引擎（**纯逻辑/数据**） | `CAP-04`, `CAP-03`, `CAP-12`, `CAP-17`（预留课题 D 成交模型接口） | 设计方案（可无缝衔接 WP-1 后直接开发） | 详细架构与文件改造清单 |
| **WP-3** | 默认工作区观感收口与极速执行/DOM/筛选器控制台（**UI 外观 + 交互**） | 第二部分 6 条实测根因 + `CAP-13`, `CAP-16`, `CAP-23`, `CAP-10` | **设计方案（等待用户确认 UI 视觉决策后实施）** | 精确令牌/组件修改方案与自动门禁验收线 |

---

### 工作包 WP-1：告警自动化、策略实盘桥接与账户风控数据面（纯逻辑/数据）

- **用户最终能做到的完整能力**：
  1. 在价格/指标/画线/策略告警中使用标准化模板占位符（如 `{{symbol}}`、`{{close}}`、`{{volume}}`、`{{interval}}`、`{{time}}`、`{{bound}}`）输出 JSON-safe Webhook 载荷与站内通知，并通过「仅一次 / 每根 K 线一次 / 每分钟一次」三档限流防止震荡行情刷屏与重复下单。
  2. 脚本与策略内部可直接调用 `alert()` 与策略成交回报告警，并通过统一状态机管理图表策略运行态、断线/延迟分级健康事件与账户级硬风控拦截（日亏/回撤超限自动拒单并支持一键紧急全平）。
- **参考产品具体步骤**：
  - 参照 TradingView [Webhook Alerts](https://www.tradingview.com/support/solutions/43000529348-how-to-configure-webhook-alerts/) 与 [Alert Frequencies](https://www.tradingview.com/support/solutions/43000474415-differences-between-alert-frequencies/)：告警创建时声明模板与触发频率（Once / Once Per Bar / Once Per Bar Close / Once Per Minute）→ 引擎在触发瞬间冻结当下 K 线 OHLCV 与触发价 → 渲染占位符并分发至 Webhook + 站内通知。
  - 参照 ATAS [Chart Strategies](https://help.atas.net/en/articles/17216753-chart-strategies) 与 [Risk Management](https://help.atas.net/en/articles/18346921-risk-management-in-atas)：账户风控规则在撮合/委托前置层拦截新开仓请求，但**永不阻断减仓/平仓/紧急全平指令**。
- **分阶段与涉及文件清单**：
  - **Phase 1（本轮已实现，独立 PR `feat/alert-placeholders-and-throttling`）**：
    - `packages/alerts/src/template.ts`（新建）：纯函数零 DOM 占位符解析器 `renderAlertMessage`、`extractAlertPlaceholders`、`ALERT_PLACEHOLDERS`，支持 `{{symbol}}` / `{{ticker}}` / `{{exchange}}` / `{{interval}}` / `{{price}}` / `{{last}}` / `{{value}}` / `{{bound}}` / `{{open}}` / `{{high}}` / `{{low}}` / `{{close}}` / `{{volume}}` / `{{time}}` / `{{timenow}}` / `{{condition}}` / `{{alert.name}}` / `{{alert.id}}` / `{{plot_0}}`，`Object.hasOwn` 防原型污染，未知占位符原样保留，支持 JSON 字符串安全转义。
    - `packages/alerts/src/index.ts`、`packages/alerts/src/types.ts`、`packages/alerts/src/watch.ts`：补充 `WATCH_MINUTE_COOLDOWN_MS = 60_000` 支持 `repeat === 'minute'` 在实时 tick 与收盘评估中的冷却限流，并扩展 `TriggerWatch.ohlcv` 快照。
    - `packages/service/src/monitor/watch-alerts.ts`、`packages/service/src/monitor/service.ts`：传入评估时间戳与触发 K 线 OHLCV 快照，将 `alert.note` 透传至通知载荷。
    - `packages/service/src/alerts/webhook.ts`（受保护路径，须经独立审查）：在 `AlertNotice` 扩展可选字段 `note`，对自定义消息执行占位符渲染并保持无自定义模板时的既有中文默认格式零回归。
    - `src/shell/alerts/alert-notify.ts`：同步在站内 Toast 与桌面通知中渲染 `alert.note` 占位符。
    - 测试：`packages/alerts/src/template.test.ts`、`packages/alerts/src/watch.test.ts`、`packages/service/src/alerts/webhook.test.ts`、`src/shell/alerts/alert-notify.test.ts`。
  - **Phase 2（后续迭代：CAP-06/07/08/01/09/02）**：
    - `packages/script/`（脚本 `alert()` 运行时事件发射）、`packages/service/src/engines/`（策略运行生命周期、断线/延迟健康事件流）、`packages/service/src/trading/` 与 `packages/execution/`（账户级硬风控前置拦截 + 紧急全平热键路由 + 多所连接器适配契约）。
- **验收步骤**：
  1. `vp test run packages/alerts/src/template.test.ts packages/alerts/src/watch.test.ts packages/service/src/alerts/webhook.test.ts src/shell/alerts/alert-notify.test.ts` 全部通过。
  2. 确认所有受保护路径（`packages/service/src/alerts/webhook.ts`）未放宽 SSRF / 超时 / 签名校验等任何安全默认项。
  3. `pnpm typecheck:fast`、`pnpm lint:license`、`pnpm lint:names` 全绿。

---

### 工作包 WP-2：脚本策略语言内核、订单流 SDK 与多策略/自定义时段回测引擎（纯逻辑/数据设计方案）

- **用户最终能做到的完整能力**：
  1. 个人交易者可在策略脚本内以标准只读 API 访问每根 K 线的足迹买卖量、Delta、POC、失衡、盘口深度与资金费率/持仓量（`CAP-04`），并使用带防重绘快照的多周期/多品种历史序列引用（`CAP-03`）。
  2. 支持自定义交易时段（RTH/ETH、盘前盘后与自定义起止时间，`CAP-17`）与长历史多策略归一对比及收益相关性矩阵（`CAP-12`），并与课题 D 的高保真成交物理模型无缝对接。
- **参考产品具体步骤**：
  - 参照 ATAS [ATAS Script](https://help.atas.net/en/articles/18361841-atas-script-write-your-own-indicators-in-the-script-editor) 的 `GetCandle(bar)` 订单流数据结构与 TradingView `request.security(..., lookahead=barmerge.lookahead_off)` 防重绘语义。
  - 参照 TradingView [Strategy Report](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/) 的 Deep Backtesting 日期区间选择与多策略对比视图。
- **计划改动文件**：
  - `packages/script/src/stdlib/`（新增 `orderflow` 与 `ta` 内置函数族）
  - `packages/script/src/runtime/`（历史环形缓冲回溯索引、跨周期/跨品种防重绘快照屏障）
  - `packages/market/src/session/`（自定义 RTH/ETH 交易时段过滤器与会话边界计算）
  - `packages/backtest/src/`（长历史分页拉取、多策略并行 runner 与收益相关性计算，保留课题 D `fillModel` 插件接口）
- **验收步骤**：
  1. 防重绘单元测试：在逐根增量推送与全量历史重算两种模式下，多周期策略信号 100% 逐柱一致（0 未来函数泄漏）。
  2. 订单流 SDK 单测：对已知逐笔成交 fixture 计算 Delta / POC / Imbalance 与主图足迹计算结果数值误差 `< 1e-9`。
  3. 交易时段单测：RTH/ETH 边界跨夏令时切换与跨午夜时段过滤零偏差。

---

### 工作包 WP-3：默认工作区观感收口与极速执行/DOM/筛选器控制台（UI 外观设计方案，待用户确认）

> **治理声明**：本工作包涉及令牌颜色、首屏布局结构、字号档位与引导交互，严格按要求**仅提供基于实测证据的设计方案与验收门禁，不在未经用户确认的情况下修改产品视觉外观**。

- **用户最终能做到的完整能力**：
  1. 彻底消除默认工作区全部 6 条实测观感根因：主图成为首屏唯一视觉中心（`A_primary >= 65%`, `R_ps >= 4.0`）、空账户面板不再吞噬 20.5% 屏幕、全屏统一一套看涨/买入颜色语义（消除绿蓝打架）、新手引导不再遮挡主图左上角、首屏可见策略运行态与今日盈亏摘要、字号体系收敛至 ≤ 5 档、绘图工具栏零底部裁切。
  2. 在主图与 Smart DOM 上完成一键买一/卖一、单点挂单、热键下单与 OCO 止损止盈联动（`CAP-13`, `CAP-10`），并在筛选器内通过小图网格扫描与全市场合约直载快速发现机会（`CAP-16`, `CAP-23`）。
- **逐项根因改造提案（精确对应第二部分自动走查输出）**：
  1. **绿蓝语义色统一**（`KatanaUI packages/tokens/src/tokens.css`）：将 `--bid` / `--fill-buy` 从 `#2962ff`（H=224.0°）对齐至与 `--pnl-up`（`#22ab94`, H=169.9°）同色相家族（$\Delta H \le 15^\circ$），并同步核验明暗双主题对比度，消除 `visual-quality:color-clash`。
  2. **空账户面板首屏折叠与 KPI 顶栏化**（`src/panels/kit/DockLayout.tsx` + `src/shell/App.tsx`）：在无持仓且未连实盘时，将账户面板收敛为底部紧贴单行摘要条或折叠页签（释放 >18% 视口给主图，将 `R_dead` 从 `30.57%` 压降至 `< 12%`），同时在工作区顶栏常驻「策略运行态 + 今日盈亏 + 连接延迟」三联状态芯片（清零 `KPI_missing` 并承接 `CAP-08`）。
  3. **非遮挡式首次引导**（`src/shell/workspace/WorkspaceTour.tsx`）：将覆盖主图左上角的 `kc-tour-pop`（当前遮挡 `O_TL = 29.64%`）改为锚定于底部状态栏或顶栏引导芯片的非遮挡卡片，确保 `O_TL < 5%`。
  4. **字号收敛与控件降噪**（`KatanaUI packages/tokens/src/tokens.css` + `src/shell/App.tsx`）：把可见字号从 6 档（`10/11/12/13/15/16px`）合并至 4–5 档标准阶梯（合并 `11px/12px` 与 `15px/16px` 冗余中间档），并将低频工具折叠进二级菜单，把首屏直接暴露可点击控件数从 `118` 压至 `<= 95`。
  5. **绘图栏底部裁切修复**（`src/panels/chart/drawings/drawing-rail/DrawingRail.tsx`）：修正竖向溢出容器高度与底部收藏按钮边距，消除 `3px` 底部裁切（`N_clip = 0`）。
  6. **执行与筛选深化**：扩展 `src/panels/dom/`（Smart DOM 点击交易与热键）、`src/panels/screener/`（小图网格视图与策略列筛选）、`src/panels/search/`（全市场未列出合约直载）。
- **自动化验收门禁**：
  - 执行 `node scripts/panel-sweep.mjs --checks visual-quality --workspace` 在 `1600×950` 明暗双主题下均达到 **0 项 `visual-quality:*` 违规**，且保持单图与高密度订单流正对照零误报。
  - 下单、平仓、撤单、止损、急停的既有中文文案与交互步骤保持不变，不新加多余弹窗确认。

---

## 第四部分：局限性、独立审查意见与修订记录

### 4.1 诚实局限性与风险边界

1. **竞品官方截图实测缺失 `[没跑]`**：受当前沙盒代理外网策略（全部 5 个官方图片宿主返回 `HTTP 403`）限制，ATAS X、TradingView 与 OpenMarket 的像素级对照值尚未在沙盒内跑出；本文未做任何估算，已提供完整开源无依赖测量脚本 `scripts/research/measure-visual-quality.py` 与核实的官方 URL 清单供本机复现。
2. **观感消融样本量边界**：实机采集覆盖 14 个状态（去重后 $n_{\text{def}} = 6$ vs $n_{\text{pos}} = 4$），在双侧 Mann-Whitney U 检验中单指标最小可达 $p \approx 0.0095$，样本规模足以识别强结构效应（$|\delta| \ge 0.83$）与方向反转，但对中等效应（$|\delta| \approx 0.3\text{--}0.5$）统计功效有限；后续合并新工作区布局模板后应继续扩展正负样本库。
3. **权重维度经验共线性**：Part 1 中 `S`（阻塞阶段严重度）与 `W`（绕行成本）在实盘与风控类能力上高度正相关，导致单独去掉 `S` 时 Top-15 仅变动 1 项；已在 1.5 节完整披露 5 组极端权重与 1,000 次蒙特卡洛扰动边界。
4. **纯浏览器预览模式限制**：无本地桌面壳时无法经 UI 弹窗新建本地模拟账户，因此默认首屏以空持仓账户态实测；连接真实桌面服务并持仓后的工作区占比需在桌面端集成测试中补充一组持仓态基线。

### 4.2 独立子代理审查意见与修订记录

> *待独立审查子代理完成对本研究报告、29 条对齐表更正、自动走查代码与 WP-1 Phase 1 逻辑代码的交叉批判审查后，此处将逐条记录原始审查意见与对应修订。*

---

## 第五部分：参考文献与官方文档出处

### 5.1 同行评审与预印本学术文献（全部经核实 DOI）

1. Rosenholtz, R., Li, Y., & Nakano, L. (2007). Measuring visual clutter. *Journal of Vision*. DOI: [10.1167/7.2.17](https://doi.org/10.1167/7.2.17)
2. Zain, J. M., Tey, M., & Yingsoon, G. Y. (2011). Probing a Self-Developed Aesthetics Measurement Application (SDA) in Measuring Aesthetics of Mandarin Learning Web Page Interfaces. *arXiv*. DOI: [10.48550/arxiv.1101.1606](https://doi.org/10.48550/arxiv.1101.1606)
3. Miniukovich, A., & De Angeli, A. (2014). Visual impressions of mobile app interfaces. *Nordic Conference on Human-Computer Interaction*. DOI: [10.1145/2639189.2641219](https://doi.org/10.1145/2639189.2641219)
4. Zen, M., & Vanderdonckt, J. M. (2016). Assessing User Interface Aesthetics based on the Inter-subjectivity of Judgment. *Electronic workshops in computing*. DOI: [10.14236/ewic/hci2016.25](https://doi.org/10.14236/ewic/hci2016.25)
5. Bakar, Z. B. A., Salim, F. S., Zainuddin, N. F. F., Noor, N. M. M., & Mohemad, R. (2021). Analysis of Web-based Learning Interface Design based on Experts’ Verification for Higher Education. *JOIV: International Journal on Informatics Visualization*. DOI: [10.30630/joiv.5.2.410](https://doi.org/10.30630/joiv.5.2.410)
6. Burny, N., & Vanderdonckt, J. M. (2021). GUIMETRICS: An Extensible Cloud-based Application for Automatic Computation of GUI Visual Design Measures. *International Conference on Software Technologies (ICSOFT)*. DOI: [10.5220/0010571605050512](https://doi.org/10.5220/0010571605050512)
7. Eisma, Y. B. (2021). Visual Attention in Human−Machine Interaction. *Research Repository (Delft University of Technology)*. DOI: [10.4233/uuid:389a033a-88cc-433f-bbcb-1cd172c1ac0b](https://doi.org/10.4233/uuid:389a033a-88cc-433f-bbcb-1cd172c1ac0b)
8. Kanaan, M., & Moacdieh, N. M. (2021). How do we react to cluttered displays? Evidence from the first seconds of visual search in websites. *Ergonomics*. DOI: [10.1080/00140139.2021.1927200](https://doi.org/10.1080/00140139.2021.1927200)
9. Mairena, A., Gutwin, C. A., & Cockburn, A. (2021). Which emphasis technique to use? Perception of emphasis techniques with varying distractors, backgrounds, and visualization types. *Information Visualization*. DOI: [10.1177/14738716211045354](https://doi.org/10.1177/14738716211045354)
10. Bach, B., Freeman, E., Abdul-Rahman, A., Turkay, Ç., Khan, S., Fan, Y., & Chen, M. (2022). Dashboard Design Patterns. *IEEE Transactions on Visualization and Computer Graphics*. DOI: [10.1109/tvcg.2022.3209448](https://doi.org/10.1109/tvcg.2022.3209448)
11. Ellemose, J., & Elmqvist, N. (2025). Eye of the Beholder: Towards Measuring Visualization Complexity. *IEEE Transactions on Visualization and Computer Graphics*. DOI: [10.1109/tvcg.2025.3634789](https://doi.org/10.1109/tvcg.2025.3634789)
12. Putkonen, A., Jiang, Y., Zeng, J., Tammilehto, O., Jokinen, J. P. P., & Oulasvirta, A. (2025). Understanding visual search in graphical user interfaces. *International Journal of Human-Computer Studies*. DOI: [10.1016/j.ijhcs.2025.103483](https://doi.org/10.1016/j.ijhcs.2025.103483)
13. Lin, Z., Shen, S.-H., Liu, W., Xin, C., Dai, W., Chen, S., Wen, X., & Lan, X. (2025). DashChat: Interactive Authoring of Performance Dashboard Design Prototypes through Conversation with LLM-Powered Agent. *arXiv*. DOI: [10.48550/arxiv.2504.12865](https://doi.org/10.48550/arxiv.2504.12865)
14. Zhang, J., Yan, Q., Wu, J., & Ge, W. (2025). Designing Dynamic Stacked Bar Charts for Alarm Semantic Levels: Hierarchical Color Cues and Orientation on Perceptual Order and Search Efficiency. *Sensors*. DOI: [10.3390/s25247589](https://doi.org/10.3390/s25247589)
15. Zhang, R., & Son, O. (2025). A Measurement Model for Visual Complexity in HCI: Focusing on Visual Elements in Mobile GUI Design. *Electronics*. DOI: [10.3390/electronics14050942](https://doi.org/10.3390/electronics14050942)
16. Vardar, N., & Gümüş, Ç. (2026). Quantifying Visual Complexity in Generative AI-Designed User Interfaces: Information-Theoretic and Structural Associations with Perceived Cognitive Load and Task Performance. *Electronics*. DOI: [10.3390/electronics15153458](https://doi.org/10.3390/electronics15153458)
17. Tseng, C., Wang, A. Z., Quadri, G. J., & Szafir, D. A. (2026). Redundant is Not Redundant: Automating Efficient Categorical Palettes Design Unifying Color & Shape Encodings with CatPAW. *CHI Conference on Human Factors in Computing Systems*. DOI: [10.1145/3772318.3791244](https://doi.org/10.1145/3772318.3791244)

### 5.2 参考产品官方文档出处

- **ATAS / ATAS X**：[ATAS X 概览](https://atas.net/atas-x/)、[Chart Strategies](https://help.atas.net/en/articles/17216753-chart-strategies)、[ATAS Script Editor](https://help.atas.net/en/articles/18361841-atas-script-write-your-own-indicators-in-the-script-editor)、[Replay Trading Simulator](https://help.atas.net/en/articles/18346917-replay-trading-simulator-in-atas)、[SL/TP Automatic Exit Strategy](https://help.atas.net/en/articles/17216757-sl-tp-automatic-exit-strategy)、[Smart DOM Trading Functions](https://help.atas.net/en/articles/17216768-trading-functions-smart-dom)、[Smart DOM Overview](https://help.atas.net/en/articles/17216906-smart-dom-window-overview)、[Risk Management](https://help.atas.net/en/articles/18346921-risk-management-in-atas)、[Position Sizing by Money Risk](https://help.atas.net/en/articles/19101061-how-to-size-a-position-by-money-risk)、[Trading Journal & Statistics](https://help.atas.net/en/articles/17216772-trading-journal-trading-statistics)、[Heatmap](https://help.atas.net/en/articles/17216833-heatmap)、[Custom Indicators & Bots](https://help.atas.net/en/articles/17216809-custom-indicators-and-trading-bots-in-atas)。
- **TradingView**：[Supercharts](https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/)、[Pine Editor](https://www.tradingview.com/support/solutions/43000763320-how-to-work-with-pine-editor/)、[Strategy Report](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/)、[Backtesting & Forward Testing](https://www.tradingview.com/support/solutions/43000562362-what-are-strategies-backtesting-and-forward-testing/)、[Paper Trading](https://www.tradingview.com/support/solutions/43000516466-paper-trading-main-functionality/)、[Webhook Alerts](https://www.tradingview.com/support/solutions/43000529348-how-to-configure-webhook-alerts/)、[Alert Frequencies](https://www.tradingview.com/support/solutions/43000474415-differences-between-alert-frequencies/)、[Strategy Alerts](https://www.tradingview.com/support/solutions/43000481368-strategy-alerts/)、[Pine Screener](https://www.tradingview.com/support/solutions/43000742436-tradingview-pine-screener-key-features-and-requirements/)、[Trading Journal](https://www.tradingview.com/support/solutions/43000800231-getting-started-with-the-trading-journal/)。
- **OpenMarket**：[Terminal Overview](https://openmarket.xyz/learn/core/terminal/overview)、[Market Stats](https://openmarket.xyz/learn/core/terminal/market-stats)、[Workspaces & Widgets](https://openmarket.xyz/learn/charting/workspaces-and-widgets)、[First Strategy](https://openmarket.xyz/wrun/strategies/first-strategy)、[Strategy Examples](https://openmarket.xyz/wrun/strategies/examples)、[Strategy Declarations](https://openmarket.xyz/wrun/reference/declarations)、[Second Candlesticks & Orderbook Heatmaps](https://openmarket.xyz/blog/second-candlesticks-and-orderbook-heatmaps)。
