# 课题 E：个人算法交易平台差距、观感量化归因与落地计划（实证研究报告）

- **研究基线**：`XartLab/KATANAview` 主线提交 `origin/main@5767b37`
- **产品定位**：面向个人交易者的算法交易平台，样板为 **ATAS X**，核心价值是把找机会、写策略、回测、模拟、上实盘、盯着跑、出事处理与复盘全部连成一个整体
- **预注册冻结文件**：`docs/research/topic-e-preregistration.md`（首次冻结于提交 `24c92f6`；后续 `8b25f8c` 与 `ca6a827` 仅做 LaTeX 转义格式勘误，详见下方「预注册冻结与格式勘误日志」）
- **口径标签约定**：本文严格区分 **`[实测]`**（本机实机渲染、源码核实或程序确定性计算）、**`[受控干预：统一看涨令牌]`**（在真实页面上仅做单一变量令牌覆写以隔离 `C_clash` 因果效应）、**`[模拟]`**（蒙特卡洛权重扰动）、**`[预测]`**（工程改造后预期改善）与 **`[没跑]`**（受沙盒外网限制未能下载的竞品图片像素测量）

---

## 摘要与预注册假设判定总览

### 核心发现

1. **按条数算差距会严重误导研发排期 `[实测]`**：对 `docs/parity/{atas-x,tradingview,openmarket}.md` 全部 **2,415 条**记录做无遗漏 1:1 映射（0 条漏网、0 条重复计数），初排基线排除已实现/不做（968 条）、付费数据源 `#173`（204 条）、明确不做 `#171`（65 条）、待核对 `#170`（46 条）、课题 C 面板联动（21 条）及课题 D 回测成交物理/可信度（3 条）后，剩余 **1,108 条**有效差距归并为 **45 项**去重能力。在全部 `31` 个参与评分的功能分节（精准 1:1 覆盖 1,108 条初排有效缺口）中，分节原始缺失条数与平均流程瓶颈得分的 Spearman 相关系数为 $\rho = -0.1126$ ($p = 0.5465$)，与分节最高得分的相关系数为 $\rho = 0.2348$ ($p = 0.2035$)；按分节参与评分条数计亦仅为 $\rho_{\text{mean}} = -0.0519$ ($p = 0.7816$)、$\rho_{\text{max}} = 0.3030$ ($p = 0.0975$)，全部远低于 0.40 阈值（**H1.1 成立**）。真正卡死「个人用算法赚钱」的并非绘图工具条数，而是 **实盘/真实行情连接器（CAP-02, 95.00）、策略实盘运行与 Webhook 桥接（CAP-07, 91.00）、连接健康与断线告警（CAP-08, 85.67）、账户级风控硬拦截（CAP-01, 84.33）以及脚本/批量告警与占位符限流（CAP-06, 84.00 / CAP-05, 81.67）**。
2. **前 30 名对齐表过期率高达 40.0% `[实测]`**：逐条回查 `origin/main@5767b37` 源码，发现 **12/30（40.0%）** 项能力在对齐表中存在过时状态，实际更正 **29 条**功能行（未手改任何 `## 统计` 表，`pnpm parity:check` 退出码 0）：其中 **8 条**升为 `有`（7 条来自有效评分池使评分池由 1,108 减至 1,101，另 1 条 `TV:8.3` 来自课题 C 桶使课题 C 由 21 减至 20，总已实现/不做由 968 增至 976）、**17 条**由 `没有`/`等后端` 更正为 `部分`、**4 条**保持 `部分` 仅细化实现备注（**H1.3 成立**）。
3. **权重消融兼顾稳健性与核心区分力 `[实测]` `[模拟]`**：严格按 `docs/research/topic-e-preregistration.md:81` 逐字判据检验，去掉辅助项 `-G`（Jaccard `0.8750`, 1 换）或 `-C`（Jaccard `1.0000`, 0 换）时 Top-15 稳健性远超 0.65 下限；去掉核心项 `-F`（2 换，Jaccard `0.7647`，Top-30 $\rho = 0.8581$）与 `-W`（2 换，Jaccard `0.7647`）均触发 $\ge 2$ 项替换，满足「去掉核心项 $w_S, w_F, w_W$ 中至少一项导致 $\ge 2$ 项替换」的预注册非冗余性判据（**H1.2 成立**；同时诚实披露 `S` 与 `W` 存在经验共线性 Spearman $\rho = 0.7845, p < 10^{-9}$，致单独去 `-S` 仅 1 换）。
4. **观感差来自结构、留白与令牌冲突，而非通用像素复杂度 `[实测]`**：在 `1600×950` `zh-CN` 默认工作区实测复现全部关键缺陷：`N_ctrl = 118`、`N_fs = 6`、`R_chrome = 15.37%–15.74%`、空账户面板独占整屏 **`20.50%`**（内部空白率 93%，`R_dead = 20.50%`）、看涨/买入同屏绿蓝打架（`--pnl-up #22ab94` H=169.9° vs `--bid #2962ff` H=224.0°，`ΔH = 54.1°`；Paper 亮色扩大至 `95.1°`）、首次打开新手引导 `WorkspaceTour` 遮挡主图左上首注视区 **`29.64%`**、首屏缺失策略运行态与今日盈亏（`KPI_missing = 2/2`），且专业盘口布局 `S3_pro_dom_right` 存在 1 处真实非滚动容器裁切（`锁定行情梯滚动` 底部溢出 3px）。在关闭所有确认弹窗（`openDialogs = 0`）并消除主题伪重复的 **4 套独立干净正对照 vs 5 套去重缺陷布局** 消融中：**全部 9 项经典通用像素/平衡指标失效且整体方向反转**（9 项综合 Cohen's $d = -0.9622, p = 0.1905, \text{AUC} = 0.2000$），2 项 DOM 指标（`H_fs`, `A_grid`）亦呈反向；而严格通过准入门槛的 **7 项 Tier A 结构/令牌/主图显著性指标** 综合达到 **Cohen's $d = +3.6567, p = 0.0159, \text{AUC} = 1.0000$**（去掉单窗格缺失的 `R_ps` 后仍为 $d = +3.4715$；全量 14 组采样 $d = +3.7826, p = 0.0020$），对比全量 22 项直接合并的 $d = +0.4092$ ($p = 0.7302$)，并在全部 4 套独立干净布局上保持 **0/4 误报**（**H2.1、H2.2、H2.3 均成立**）。
5. **自动诊断接入与 WP-1 Phase 1 纯逻辑代码交付 `[实测]`**：将经消融确立的 **三层规则体系**（Tier A 6 项 DOM 门禁 + Tier B 2 项零误报局部不变量护栏 + Tier C 2 项默认关闭建议诊断）无缝接入 `panel-sweep`（`--checks visual-quality --workspace`），实机运行检出 4 条无冲突独立根因且 **0 条「认不出」**，40/40 项走查单测全绿；同时在独立分支 `feat/alert-placeholders-and-throttling` 完成 **WP-1 Phase 1（CAP-05：告警占位符渲染与逐根/每分钟限流）** 纯逻辑/数据实现并通过独立子代理全部 11 项审查修订（185/185 单测、20/20 类型检查、0 lint 告警）。

### 预注册假设检验结果总表

| 假设编号 | 预注册原文判据（`docs/research/topic-e-preregistration.md`） | 实测证据 `[实测]` | 判定 |
| :--- | :--- | :--- | :--- |
| **H1.1** | 分节原始缺口条数排序 vs 流程瓶颈得分排序的节级 Spearman $\rho < 0.40$ | $n = 31$ 个分节（1:1 匹配 1,108 行）：原始缺失数 vs 均分 $\rho = -0.1126$ ($p = 0.5465$)、vs 最高分 $\rho = 0.2348$ ($p = 0.2035$)；评分池条数 vs 均分 $\rho = -0.0519$、vs 最高分 $\rho = 0.3030$ | **成立** |
| **H1.2** | 逐字（L79–81）：去掉辅助项 $w_G$ 或 $w_C$ 时 Top-15 Jaccard $\ge 0.65$（保留 $\ge 12/15$）；去掉核心项 $w_S, w_F, w_W$ 中**至少一项**导致 Top-15 发生 $\ge 2$ 项替换或排名显著变动 | 辅助项 `-G` Jaccard `0.8750`（14/15，ID 顺延 13/15）、`-C` Jaccard `1.0000`（15/15）；核心项 `-F` 2 换（ID 顺延 3 换，J=0.7647/0.6667, $\rho_{30}=0.8581$）、`-W` 2 换（J=0.7647）；`-S` 1 换（因 $S$–$W$ 经验共线性 $\rho=0.7845$） | **成立**（附共线性披露） |
| **H1.3** | 前 30 名逐条回主线源码核实后，过期/误标比例 $\ge 15\%$（$\ge 5/30$） | 核实发现 **12/30（40.0%）** 能力状态过时，实改 **29 条**对齐表功能行（8→有、17→部分、4 备注细化），`pnpm parity:check` 全绿 | **成立** |
| **H2.1** | `1600×950` 默认工作区独立复现高控件密度、多字号、大空地、色相冲突、遮挡/裁切与缺核心 KPI | `N_ctrl=118`、`N_fs=6`、`R_chrome=15.37%–15.74%`、`R_dead=20.50%`、`C_clash=1`（54.1°/95.1°）、`O_TL=29.64%`、`KPI_missing=2/2`、`S3` 处 `N_clip=1`（复测 CV $\le 1.37\%$） | **成立** |
| **H2.2** | 域相关结构/语义指标具正区分力；通用像素拥挤度/熵/对称/背景比失效或方向反转 | 9 项通用像素/平衡指标全部失效（$\delta_u \in [-0.80, +0.10]$，9 项综合 $d=-0.9622, \text{AUC}=0.2000$）；同时披露 2 项 DOM 指标（`H_fs`, `A_grid`）亦反向；仅 6 项结构/令牌 DOM 指标与 `S_primary` 严格通过 | **成立**（附 DOM 反向披露） |
| **H2.3** | 消融准入子集分离度显著优于全集、不误杀高密度专业布局且可精确定位根因组件/令牌 | Tier A 7 项综合 $d=+3.6567, p=0.0159, \text{AUC}=1.0000$ vs 22 项全集 $d=+0.4092, p=0.7302$；4 套独立干净布局 **0/4 误报**；实机走查定位 4 条无冲突根因、0 条「认不出」 | **成立** |

### 预注册冻结与格式勘误日志

为保持科研透明度，现将 `docs/research/topic-e-preregistration.md` 自冻结以来的全部 git 变更完整披露如下：

| 提交 | 变更规模 | 变更性质 | 对假设、权重、公式或判据的影响 |
| :--- | :--- | :--- | :--- |
| `24c92f6` | `+130 / -0` 行 | 首次提交冻结全部预注册假设（H1.1–H1.3、H2.1–H2.3）、权重向量、缺失深度 $G$、22 项候选观感指标与准入判据 | **基线冻结** |
| `8b25f8c` | `+19 / -16` 行 | 修复文档内 LaTeX 数学公式在生成时的转义控制符与换行符错乱 | **零实质变更**（所有假设、权重、阈值与公式系数与 `24c92f6` 完全一致） |
| `ca6a827` | `+3 / -6` 行 | 修复剩余 4 处 LaTeX 公式转义控制符 | **零实质变更**（所有参数与判据零改动） |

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
> - **面板联动（课题 C）**：对齐表中明确归属跨面板代码/十字线/时间联动与分组广播的记录（初排 21 条；核实 `TV:8.3 Sync drawings in layout / globally` 已实现转 `有` 后为 20 条）不在本课题 Top-15 与工作包中重复排期，仅保留引用。
> - **回测成交物理与统计可信度（课题 D）**：队列位置、冲击成本、Deflated Sharpe Ratio 与 PBO 校验等 3 条记录归属课题 D，本课题仅在 WP-2 策略引擎接口层保留对接点，不重做回测统计建模。

### 1.2 全量 2,415 行对齐表归类账本与预注册评分公式

对 `docs/parity/atas-x.md`、`docs/parity/tradingview.md`、`docs/parity/openmarket.md` 全部 **2,415 条**记录执行严格 1:1 映射（**0 条未映射、0 条跨桶重复计数**），同时完整核算源码核实前后的精确行数流转：

| 归类桶 | 初排基线行数（占比） | 源码核实后行数（占比） | 变化明细 | 处理方式 |
| :--- | ---: | ---: | :--- | :--- |
| 已实现（`有`）或明确不做/不适用（`不做` / 备注排除） | 968 (40.1%) | 976 (40.4%) | `+8`（7 条自评分池 + 1 条 `TV:8.3` 自课题 C） | 不计入差距 |
| 付费数据源与第三方商业接口（`#173`） | 204 (8.4%) | 204 (8.4%) | 0 | 按仓库路线单列排除 |
| 明确不做的功能项（`#171`） | 65 (2.7%) | 65 (2.7%) | 0 | 按仓库路线排除 |
| 官网公开文档不足、待进一步核对（`#170`） | 46 (1.9%) | 46 (1.9%) | 0 | 保留待核，不计入排序 |
| 跨面板联动（归**课题 C**） | 21 (0.9%) | 20 (0.8%) | `−1`（`TV:8.3` 源码核实已实现） | 引用不重做 |
| 回测成交物理与统计可信度（归**课题 D**） | 3 (0.1%) | 3 (0.1%) | 0 | 引用不重做 |
| **有效可行动差距（纳入本课题评分）** | **1,108** (45.9%) | **1,101** (45.6%) | **`−7`**（已实现条目移出评分池） | **归并为 45 项去重能力并评分** |
| **总计** | **2,415 (100.0%)** | **2,415 (100.0%)** | **守恒（0 条漏网/重计）** | 全覆盖 |

冻结于提交 `24c92f6` 的确定性流程瓶颈综合评分公式（满分 100）：

$$
\text{Score}_i = 100 \times \left(0.30 \cdot \frac{S_i}{5} + 0.25 \cdot \frac{F_i}{5} + 0.25 \cdot \frac{W_i}{5} + 0.10 \cdot G_i + 0.10 \cdot \frac{C_i}{3}\right)
$$

其中：$S_i \in \{1..5\}$ 为阻塞关键阶段严重度（5=直接阻断 S4–S7 资金闭环）；$F_i \in \{1..5\}$ 为个人算法交易者日常遭遇频率（5=每日每盘必遇）；$W_i \in \{1..5\}$ 为无该能力时的绕行步骤成本（5=无法在站内绕行，必须切外部工具或手写外部脚本）；$G_i \in \{1.0, 0.6\}$ 为缺失深度（`没有`/`等后端` 取 `1.0`，`部分` 取 `0.6`）；$C_i \in \{1, 2, 3\}$ 为 ATAS X、TradingView、OpenMarket 三大竞品中的覆盖数。初排与核实后全部 45 项均严格统一在冻结的 $G \in \{1.0, 0.6\}$ 口径下计算（0 项口径错配）。

### 1.3 前 30 名逐条源码核实与 29 条过期对齐表更正 `[实测]`

对初排前 30 名能力逐条回查 `origin/main@5767b37` 源码，发现 **12/30（40.0%）** 能力存在过期状态（对应能力：CAP-02, CAP-03, CAP-06, CAP-10, CAP-11, CAP-12, CAP-13, CAP-16, CAP-20, CAP-24, CAP-28, CAP-29），直接更正 3 份对齐表中 **29 条**功能行（未手动修改任何 `## 统计` 汇总表，并保持原描述列文字完整无截断——含恢复 `docs/parity/tradingview.md` 第 134 行原描述——经 `pnpm parity:check` 校验通过，退出码 0）：
- **8 条转为 `有`**：7 条原属有效评分池（已从核实后评分池 `1,108 → 1,101` 移出），另 1 条（`TV:8.3 Sync drawings in layout / globally`）原属课题 C 跨面板联动桶（`21 → 20`）；
- **17 条由 `没有`/`等后端` 转为 `部分`**（含遗留已废弃的 `等后端` 标记）；
- **4 条保持 `部分` 仅细化实现备注**（不改变状态列计数）。

<details>
<summary>展开查看全部 29 条源码核实更正记录</summary>

| # | 文档 | 分节 | 行号 | 能力条目 | 状态变更 | 归类类别 |
| :-: | :--- | :--- | :-: | :--- | :--- | :--- |
| 1 | ATAS | 1. Modules / widgets（模块与小 | 17 | News (Market News tab) | 没有 → 部分 | 缺失/等后端→部分 |
| 2 | ATAS | 1. Modules / widgets（模块与小 | 48 | Floating widget type | 没有 → 有 | 评分池转已实现 |
| 3 | ATAS | 7. Trading（交易） | 6 | OCO | 部分 → 部分 | 部分→部分（备注细化） |
| 4 | ATAS | 7. Trading（交易） | 7 | TIF: Day | 没有 → 有 | 评分池转已实现 |
| 5 | ATAS | 7. Trading（交易） | 14 | Order Flags: Close On Trigger | 没有 → 有 | 评分池转已实现 |
| 6 | ATAS | 11. Workspace / layouts / | 34 | Common Settings: Database backups | 没有 → 部分 | 缺失/等后端→部分 |
| 7 | ATAS | 11. Workspace / layouts / | 52 | Custom indicators for X (Avalonia e | 部分 → 部分 | 部分→部分（备注细化） |
| 8 | ATAS | 11. Workspace / layouts / | 62 | Tear-off / pop-out window to anothe | 部分 → 有 | 评分池转已实现 |
| 9 | TV | 2. Built-in indicators（内置 | 363 | Alerts on indicators | 没有 → 部分 | 缺失/等后端→部分 |
| 10 | TV | 3. Drawing tools（画图工具） | 134 | Add alert on drawing | 没有 → 部分 | 缺失/等后端→部分 |
| 11 | TV | 4. Chart settings dialog（ | 39 | Trading → Buy/sell buttons | 等后端 → 部分 | 缺失/等后端→部分 |
| 12 | TV | 4. Chart settings dialog（ | 41 | Trading → Play sound for executions | 等后端 → 有 | 评分池转已实现 |
| 13 | TV | 4. Chart settings dialog（ | 46 | Trading → Brackets profit & loss | 等后端 → 部分 | 缺失/等后端→部分 |
| 14 | TV | 6. Header / toolbars & ch | 44 | Trade button | 等后端 → 部分 | 缺失/等后端→部分 |
| 15 | TV | 6. Header / toolbars & ch | 66 | Context menu: drawing / indicator | 没有 → 部分 | 缺失/等后端→部分 |
| 16 | TV | 6. Header / toolbars & ch | 72 | Paper Trading | 等后端 → 有 | 评分池转已实现 |
| 17 | TV | 6. Header / toolbars & ch | 81 | Strategy alerts | 没有 → 部分 | 缺失/等后端→部分 |
| 18 | TV | 7. Other chart experience | 18 | Pine Editor | 没有 → 部分 | 缺失/等后端→部分 |
| 19 | TV | 7. Other chart experience | 20 | Multi-timeframe analysis | 没有 → 部分 | 缺失/等后端→部分 |
| 20 | TV | 7. Other chart experience | 21 | Dark / light theme | 没有 → 部分 | 缺失/等后端→部分 |
| 21 | TV | 8. Platform outside the c | 3 | Sync drawings in layout / globally | 没有 → 有 | 课题 C 转已实现 |
| 22 | TV | 8. Platform outside the c | 7 | Drawing templates | 没有 → 部分 | 缺失/等后端→部分 |
| 23 | TV | 8. Platform outside the c | 5 | Mini chart / Symbol overview | 部分 → 部分 | 部分→部分（备注细化） |
| 24 | OM | 1. Panels（面板、终端与小组件） | P13 | Strategy Tester | 没有 → 有 | 评分池转已实现 |
| 25 | OM | 1. Panels（面板、终端与小组件） | P40 | News drawer | 等后端 → 部分 | 缺失/等后端→部分 |
| 26 | OM | 2. Charting（图表） | C60 | Dark / Light | 没有 → 部分 | 缺失/等后端→部分 |
| 27 | OM | 9. Scripting：wrun（编辑器、语言、 | S38 | Multi-timeframe | 没有 → 部分 | 缺失/等后端→部分 |
| 28 | OM | 9. Scripting：wrun（编辑器、语言、 | S39 | Multi-symbol / multi-venue | 没有 → 部分 | 缺失/等后端→部分 |
| 29 | OM | 9. Scripting：wrun（编辑器、语言、 | S149 | On the chart | 部分 → 部分 | 部分→部分（备注细化） |

</details>

### 1.4 源码核实后的流程瓶颈榜单（Top-15 与 16–30） `[实测]`

#### 核实后 Top-15（全部进入第三部分三大工作包）

| 排名 | 编号 | 能力名称 | 阻塞阶段 | S/F/W/G/C | 初排得分 | 核实得分 | MC 前 15 入选率 (P5–P95) | 关联行数 | 源码核实 |
| :-: | :--- | :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| 1 | CAP-02 | 真实交易所与券商实盘/真实行情模拟连接器（含多所加密与传统券商） | S4,S5 | 5/4/5/1.0/3 | 95.00 | **95.00** | 100.0% (1–1) | 20 | 已核改 |
| 2 | CAP-07 | 图表策略实盘运行管理、状态监控与外部 Webhook/API 自动化桥接 | S5,S6 | 5/4/5/0.6/3 | 91.00 | **91.00** | 100.0% (2–2) | 8 | 核实一致 |
| 3 | CAP-08 | 连接状态常驻状态栏、实时延迟监控与断线/延迟分级告警 | S6,S7 | 4/5/4/1.0/2 | 85.67 | **85.67** | 100.0% (3–6) | 7 | 核实一致 |
| 4 | CAP-01 | 账户级风控硬拦截、策略引擎联动与状态全览 | S5,S6,S7 | 5/4/5/0.6/1 | 84.33 | **84.33** | 100.0% (3–9) | 11 | 核实一致 |
| 5 | CAP-06 | 脚本声明告警 alert()、策略执行回报告警与多条件/自选批量告警 | S1,S5,S6 | 4/4/4/1.0/3 | 84.00 | **84.00** | 100.0% (3–8) | 28 | 已核改 |
| 6 | CAP-09 | 交易活动批量撤单/平仓、紧急全平热键与退出持仓防呆提醒 | S6,S7 | 5/4/4/1.0/1 | 83.33 | **83.33** | 100.0% (4–9) | 6 | 核实一致 |
| 7 | CAP-04 | 脚本策略可编程订单流/盘口/衍生品数据与内置 TA/OrderFlow SDK | S2,S3 | 4/4/5/1.0/1 | 82.33 | **82.33** | 100.0% (4–9) | 23 | 核实一致 |
| 8 | CAP-05 | 告警消息占位符渲染、独立告警周期与逐根/每分钟触发限流 | S5,S6 | 4/5/4/0.6/2 | 81.67 | **81.67** | 100.0% (5–8) | 8 | 核实一致 |
| 9 | CAP-13 | 高频执行与盘口极速下单（Smart DOM 完整点击交易、一键买一卖一、交易热键与图上交易设置） | S5,S6 | 4/5/3/0.6/3 | 80.00 | **80.00** | 100.0% (5–10) | 42 | 已核改 |
| 10 | CAP-03 | 脚本策略引擎核心语言能力：历史回溯、多周期/多品种与防重绘快照 | S2,S3 | 4/4/4/0.6/2 | 91.67 | **76.67** | 100.0% (9–12) | 10 | 已核改 |
| 11 | CAP-16 | 机会筛选器深化与图网格扫描（筛选器小图网格、多维市场/指标筛选、自选板块/分组芯片与热门榜） | S1 | 3/5/3/0.6/3 | 74.00 | **74.00** | 97.6% (10–15) | 28 | 已核改 |
| 12 | CAP-23 | 合约搜索与全市场工具增强（按 ID/未列出合约加载、主图显示全名、多周期指标计算与套指标） | S1,S2 | 3/4/3/1.0/3 | 73.00 | **73.00** | 99.3% (10–14) | 24 | 核实一致 |
| 13 | CAP-12 | 深度长历史回测、多策略归一对比与相关性评估（Strategy Tester 完整化） | S3,S8 | 4/3/4/0.6/2 | 71.67 | **71.67** | 78.4% (11–18) | 7 | 已核改 |
| 14 | CAP-10 | 保护性出场策略完整闭环（OCO 联动、多级模板恢复、报错一键重挂与盘口 SL/TP） | S5,S7 | 3/5/3/0.6/2 | 81.67 | **70.67** | 69.0% (12–20) | 18 | 已核改 |
| 15 | CAP-17 | 自定义交易时段（RTH/ETH、盘前盘后价线、自定义时段与会话分隔） | S1,S2,S3 | 3/3/4/1.0/2 | 69.67 | **69.67** | 56.5% (13–18) | 10 | 核实一致 |

#### 核实后第 16–30 名（备选与后续迭代池）

| 排名 | 编号 | 能力名称 | 阻塞阶段 | S/F/W/G/C | 初排得分 | 核实得分 | MC 前 15 入选率 (P5–P95) | 关联行数 | 源码核实 |
| :-: | :--- | :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| 16 | CAP-19 | 订单流高频小组件与足迹深度配置（Market/DOM Pressure、Delta 背离、足迹过滤/配色/比例/快选条） | S1,S6 | 3/4/3/0.6/3 | 69.00 | **69.00** | 47.0% (14–20) | 31 | 核实一致 |
| 17 | CAP-11 | 脚本编辑器调试与迭代闭环（分阶段报错、状态栏计数、str_debug、控制台探针与补全） | S2,S3 | 3/4/3/0.6/3 | 84.00 | **69.00** | 20.4% (15–21) | 17 | 已核改 |
| 18 | CAP-18 | 脚本参数化设置窗与图上可视化输出能力（分页/联动/预设/多副图/HUD 交互/主题令牌） | S2,S6 | 3/3/3/1.0/3 | 68.00 | **68.00** | 13.1% (14–22) | 55 | 核实一致 |
| 19 | CAP-26 | 多账户跟单与复制交易（Following Manager：按仓位/按委托同步、倍数、反向跟单） | S5 | 3/2/5/1.0/1 | 66.33 | **66.33** | 15.6% (12–26) | 8 | 核实一致 |
| 20 | CAP-27 | 跨交易所聚合盘口/聚合足迹/聚合混合 TPO 与单笔规模分桶流 | S1,S6 | 3/3/4/1.0/1 | 66.33 | **66.33** | 1.0% (16–24) | 6 | 核实一致 |
| 21 | CAP-14 | 市场回放精控与交叉品种回放（步进柱/时段、可拖进度条、浮动条、循环播放与回放中画图） | S4,S8 | 3/3/4/0.6/2 | 65.67 | **65.67** | 0.0% (19–24) | 13 | 核实一致 |
| 22 | CAP-15 | 复盘与交易日志深度归因（按账户拆分、成交量时空分布、完整委托 OCO/ID 列与独立导出/归档） | S8 | 3/4/3/0.6/2 | 65.67 | **65.67** | 0.0% (18–26) | 18 | 核实一致 |
| 23 | CAP-22 | 热力图模块专业化（>15 分钟跨会话长历史录制、热力图独立指标/VWAP、加密叠加与 DOM 内嵌热力） | S1,S6 | 3/3/3/1.0/2 | 64.67 | **64.67** | 0.0% (20–26) | 18 | 核实一致 |
| 24 | CAP-20 | 工作区容灾保护与多屏生产力（自动快照恢复、数据库定时备份、离线编辑、单格弹出多屏与多套布局/标签组） | S6,S7 | 3/3/3/0.6/3 | 69.00 | **64.00** | 0.0% (20–25) | 29 | 已核改 |
| 25 | CAP-24 | 实时新闻流、宏观事件图上标记与经济日历联动 | S1,S6,S8 | 3/3/3/0.6/3 | 68.00 | **64.00** | 0.0% (21–26) | 15 | 已核改 |
| 26 | CAP-35 | 期权报价板、期权策略 P&L 分析与期货远期曲线 | S1,S2 | 3/1/5/1.0/1 | 61.33 | **61.33** | 2.1% (17–33) | 3 | 核实一致 |
| 27 | CAP-21 | TPO 市场轮廓结构标记与注释（Poor High/Low、Single Prints、Tails、前日轮廓线与附带量剖面） | S1 | 2/3/4/0.6/2 | 59.67 | **59.67** | 0.0% (26–29) | 9 | 核实一致 |
| 28 | CAP-29 | 绘图通用管理与画线告警（画线上设警报、接近水平线 N tick 告警、坐标轴速画线与对象管理细节） | S1,S6 | 2/4/2/0.6/3 | 64.00 | **58.00** | 0.0% (25–31) | 28 | 已核改 |
| 29 | CAP-33 | 指标库检索、预览与内置/自定义脚本复用分发（预览图、说明文档、脚本导入导出与库复用） | S1,S2 | 2/3/2/1.0/3 | 57.00 | **57.00** | 0.0% (26–32) | 16 | 核实一致 |
| 30 | CAP-36 | 衍生品链上与交易所高级指标（Hyperliquid 强平/地址叠加、交易所储备与借贷利率） | S1 | 2/2/4/1.0/1 | 55.33 | **55.33** | 0.0% (28–36) | 8 | 核实一致 |

### 1.5 H1.1 检验、留一消融与权重敏感性分析 `[实测]` `[模拟]`

1. **H1.1 检验（条数排序 vs 流程瓶颈排序）`[实测]`**：在全部 `n = 31` 个含有效缺口的对齐表分节（严格 1:1 映射初排有效评分池 `1,108` 条记录，0 条跨分节重复计数）上，分节原始缺口条数与分节平均瓶颈得分的 Spearman 相关系数为 $\rho = -0.1126$ ($p = 0.5465$)，与分节最高得分的相关系数为 $\rho = 0.2348$ ($p = 0.2035$)；按分节参与评分行数计，与均分 $\rho = -0.0519$ ($p = 0.7816$)、与最高分 $\rho = 0.3030$ ($p = 0.0975$)。绘图工具与长尾图表装饰条目虽条数最多，但在实盘赚钱闭环中并不阻塞主干；相反，连接健康状态栏（CAP-08）与策略实盘运行管理（CAP-07）条目数极少却稳居 Top-3。**H1.1 获强实证支持**。

2. **留一消融（Leave-One-Out, LOO）`[实测]`**：依次将单个维度权重清零并将剩余 4 项按原比例归一化至和为 1。预注册判据（`docs/research/topic-e-preregistration.md:79–81`）要求：① 去掉辅助项 $w_G$ 或 $w_C$ 时 Top-15 Jaccard $\ge 0.65$（保留 $\ge 12/15$）；② 去掉核心项 $w_S, w_F, w_W$ 中**至少一项**会导致 Top-15 发生 $\ge 2$ 项替换或排名显著变动。

| 消融情景 | Top-15 保留数 | 替换数 | Jaccard | Top-30 Spearman $\rho$ | Top-30 Kendall $\tau$ | 移入 / 移出条目（基线顺延） | 边界并列说明 |
| :--- | :-: | :-: | :-: | :-: | :-: | :--- | :--- |
| 去掉 $w_S$（阻塞严重度，核心） | 14/15 | 1 | 0.8750 | 0.9591 | 0.8759 | +CAP-19 / −CAP-12 | 并列第 15/16：`CAP-19` = `CAP-11` (72.86)；基线/ID 顺延均 1 换 |
| 去掉 $w_F$（遭遇频率，核心） | 13/15 | 2 | 0.7647 | 0.8581 | 0.7195 | +CAP-26, CAP-35 / −CAP-16, CAP-10 | 并列第 15/16：`CAP-23` = `CAP-18` (70.67)；基线顺延 2 换（J=0.765），ID 顺延 3 换（J=0.667） |
| 去掉 $w_W$（绕行成本，核心） | 13/15 | 2 | 0.7647 | 0.9261 | 0.7885 | +CAP-19, CAP-11 / −CAP-12, CAP-17 | 无并列边界（`CAP-11`=72.00 > `CAP-18`=70.67）；基线/ID 顺延均 2 换 |
| 去掉 $w_G$（缺失深度，辅助） | 14/15 | 1 | 0.8750 | 0.9737 | 0.8897 | +CAP-19 / −CAP-17 | 并列第 15/16：`CAP-19` = `CAP-11` (70.00)；基线顺延 1 换（J=0.875），ID 顺延 2 换（J=0.765） |
| 去掉 $w_C$（竞品覆盖，辅助） | 15/15 | 0 | 1.0000 | 0.9809 | 0.9080 | +无 / −无 | 并列第 15/16：`CAP-17` = `CAP-26` (70.00)；基线/ID 顺延均 0 换（J=1.000） |

- **经验共线性诚实披露**：在 45 项能力上，$S$（阻塞关键阶段严重度）与 $W$（绕行步骤成本）的样本 Spearman 相关系数达 $\rho = 0.7845$ ($p < 10^{-9}$)——凡直接阻断实盘/风控闭环的能力几乎都难以在站内绕行。因此单独移除 $w_S$ 时，留下的 $w_W$ 吸收了主要排序信号（仅 1 换）；而移除 $w_F$（2 换 / ID 顺延 3 换，$\rho_{30}=0.8581$）与移除 $w_W$（2 换）均稳定触发 $\ge 2$ 项替换，同时支持 H1.2 的稳健性与核心非冗余性。

3. **5 组预注册极端权重情景敏感性 `[实测]`**：

| 极端权重情景 | Top-15 保留数 | 替换数 | Jaccard | Top-30 Spearman $\rho$ | Top-30 Kendall $\tau$ | 移入 / 移出条目 |
| :--- | :-: | :-: | :-: | :-: | :-: | :--- |
| Workflow-Dominant (S=0.50) | 14/15 | 1 | 0.8750 | 0.9751 | 0.8759 | +CAP-18 / −CAP-10 |
| Frequency-Dominant (F=0.50) | 13/15 | 2 | 0.7647 | 0.8803 | 0.7011 | +CAP-19, CAP-11 / −CAP-12, CAP-17 |
| Workaround-Dominant (W=0.50) | 12/15 | 3 | 0.6667 | 0.8309 | 0.6598 | +CAP-26, CAP-35, CAP-27 / −CAP-16, CAP-23, CAP-10 |
| Equal-Weight (0.20 each) | 13/15 | 2 | 0.7647 | 0.9137 | 0.7655 | +CAP-18, CAP-19 / −CAP-12, CAP-10 |
| ATAS-Depth-Priority (S=0.35,G=0.20,C=0.05) | 13/15 | 2 | 0.7647 | 0.9413 | 0.8161 | +CAP-26, CAP-27 / −CAP-16, CAP-10 |

4. **1,000 次蒙特卡洛权重扰动（`seed = 20270102`，基线权重 $\pm 50\%$ 均匀扰动后归一化）`[模拟]`**：
   - **绝对核心梯队（前 10 名）**：`CAP-02, CAP-07, CAP-08, CAP-01, CAP-06, CAP-09, CAP-04, CAP-05, CAP-13, CAP-03` 在全部 1,000 次扰动中的 Top-15 入选率均为 **100.0%**，其中 `CAP-02`（P5–P95 排名 1–1）与 `CAP-07`（2–2）位置几乎纹丝不动；
   - **稳健中坚梯队（第 11–15 名）**：`CAP-23`（99.3%）、`CAP-16`（97.6%）、`CAP-12`（78.4%）、`CAP-10`（69.0%）与 `CAP-17`（56.5%）稳居前 15，仅边界处与第 16 名 `CAP-19`（47.0%）存在轻微交换。

---

## 第二部分：观感为什么差——可测视觉维度、消融验证与自动诊断接入

### 2.1 七个可测视觉维度的操作化定义与文献依据

把主观的「界面看起来乱、空、土、不统一」拆解为 **7 个可重复测量、可归因到代码或设计令牌的视觉维度**，在执行任何测量前冻结于 `docs/research/topic-e-preregistration.md`，覆盖 12 项 DOM/令牌结构指标与 10 项像素/视觉平衡指标（共 22 项，其中预注册将 9 项经典通用像素/平衡指标列为低区分力或误伤专业界面的负对照候选）：

| 维度 | 操作化指标（符号） | 核心计算定义 | 学术文献依据（已核 DOI） | 对应默认工作区实测现象 |
| :--- | :--- | :--- | :--- | :--- |
| **D1 视觉层级** | `N_fs`、`H_fs`、`KPI_missing`、`G_lum` | 独立可见字号档数、字号面积香农熵、核心交易 KPI（策略运行态/今日盈亏）缺失数、面板间局部亮度对比度 Gini | [Bach et al. (2022)](https://doi.org/10.1109/tvcg.2022.3209448)、[Lin et al. (2025)](https://doi.org/10.48550/arxiv.2504.12865)、[Vardar & Gümüş (2026)](https://doi.org/10.3390/electronics15153458) | 默认工作区实测 6 档字号，首屏缺策略运行态与今日盈亏（`2/2`） |
| **D2 显著性** | `S_primary`、`H_sal`、`O_TL` | 主图区频谱残差显著性占比、全局显著性归一化熵、浮层遮挡主图左上首注视区面积比 | [Eisma (2021)](https://doi.org/10.4233/uuid:389a033a-88cc-433f-bbcb-1cd172c1ac0b)、[Mairena et al. (2021)](https://doi.org/10.1177/14738716211045354)、[Putkonen et al. (2025)](https://doi.org/10.1016/j.ijhcs.2025.103483) | 首次打开时新手引导浮层 `WorkspaceTour` 遮挡主图左上角 **29.64%** |
| **D3 密度** | `N_ctrl`、`R_chrome`；负对照 `D_edge`、`E_subband`、`FC` | 首屏可见可点击控件数、顶栏/工具栏壳体面积占比；以及 Sobel 边缘密度、2 级 Haar 子带熵、特征拥挤度 | [Rosenholtz et al. (2007)](https://doi.org/10.1167/7.2.17)、[Kanaan & Moacdieh (2021)](https://doi.org/10.1080/00140139.2021.1927200)、[Ellemose & Elmqvist (2025)](https://doi.org/10.1109/tvcg.2025.3634789)、[Zhang & Son (2025)](https://doi.org/10.3390/electronics14050942) | 默认首屏 118 个可点击控件（超出高密度上限 105），壳体占比 `15.37%–15.74%` |
| **D4 对齐** | `A_grid`；负对照 `B_Ngo`、`Sym_Ngo` | 相邻控件边界对齐比率；Ngo 视觉平衡度与水平轴对称度 | [Zain et al. (2011)](https://doi.org/10.48550/arxiv.1101.1606)、[Zen & Vanderdonckt (2016)](https://doi.org/10.14236/ewic/hci2016.25)、[Burny & Vanderdonckt (2021)](https://doi.org/10.5220/0010571605050512)、[Bakar et al. (2021)](https://doi.org/10.30630/joiv.5.2.410) | 检验传统对称/平衡与网格率公式是否适配非对称专业多窗格交易终端 |
| **D5 颜色语义一致** | `C_clash`、`K_hue` | 同屏看涨/买入语义令牌色相角差 $\Delta H > 40^\circ$ 的二元冲突标记、高饱和主色相桶数 | [Zhang et al. (2025)](https://doi.org/10.3390/s25247589)、[Tseng et al. (2026)](https://doi.org/10.1145/3772318.3791244) | K 线/涨跌用绿红（`--pnl-up #22ab94` H=169.9°），盘口/买单用蓝红（`--bid #2962ff` H=224.0°），同屏绿蓝打架 $\Delta H = 54.1^\circ$（Paper 亮色扩大至 $95.1^\circ$） |
| **D6 留白利用** | `R_dead`；负对照 `R_bg` | 占整屏 $\ge 12\%$ 且内部正文覆盖 $<35\%$（空白 $>65\%$，且不含真实 `<canvas>` 绘图区）的死区面板总面积占比；全局主背景像素占比 | [Miniukovich & De Angeli (2014)](https://doi.org/10.1145/2639189.2641219)、[Bach et al. (2022)](https://doi.org/10.1109/tvcg.2022.3209448) | 空账户面板独占整屏 **20.50%**（内部空白 **93%**）；`S3` 与 `S4` 下死区进一步扩大至 **38.81%** 与 **52.91%** |
| **D7 主次比例与裁切** | `A_primary`、`R_ps`、`N_clip` | 主图视口占比、多窗格下主面板与最大次面板面积比（单窗格记为 `N/A`，不塞入人工哨兵值）、非有意滚动轴上的越界硬裁切计数 | [Bach et al. (2022)](https://doi.org/10.1109/tvcg.2022.3209448)、[Putkonen et al. (2025)](https://doi.org/10.1016/j.ijhcs.2025.103483) | 默认主图仅占 47.99%；`S3_pro_dom_right` 主图缩至 35.45% 且 DOM 列头按钮底部硬裁切 3px（`N_clip=1`）；3×2 碎裂布局下主图缩至 6.92% |

### 2.2 KATANAview `1600×950` 实机测量结果 `[实测]`

在 headless Chromium（`1600×950`, `deviceScaleFactor=1`, `locale=zh-CN`, 实时行情 `SIM1USDT.P`）下采集了 **15 组实机截图与 DOM 遥测**：
- **缺陷样本组（10 次采样，去重为 $n_{\text{def}} = 5$ 套唯一布局）**：`S0_default_fresh`（连续复测 3 次，检验 CV%）、`S1_default_post_tour`（连续复测 3 次）与 `S2_paper_light`（亮色同构对照）、`S3_pro_dom_right`（带右侧深度+空账户）、`S4_strategy_run`（策略面板空态占比过半）、`S6_stress_3x2_fragmented`（3×2 碎裂压力布局）；
- **健康正对照组（$n_{\text{pos}} = 4$ 套独立布局结构，消除主题伪重复，全部确认 `openDialogs = []` 零残留弹窗）**：
  1. `P1_single_chart_clean`（Graphite，1 窗格纯主图，`[实测]`，单窗格 `R_ps = N/A`）；
  2. `P2_dense_orderflow_clean`（Graphite，2 窗格高密度主图 + 市场深度，`[受控干预：统一看涨令牌]`——在原生 `P2_dense_orderflow_untouched` 上仅做单一 CSS 令牌覆写 `--bid / --fill-buy = var(--pnl-up)` 以隔离绿蓝冲突变量，不隐藏任何组件或弹窗）；
  3. `P3_chart_tape_2pane_clean`（Paper，2 窗格主图 + 逐笔成交流，`[实测]`，零 CSS 干预）；
  4. `P4_pro_depth_tape_3pane_clean`（Paper，3 窗格主图 + 右侧市场深度 + 逐笔成交流，`[实测]`，零 CSS 干预）；
- **配对未干预对照（1 组）**：`P2_dense_orderflow_untouched`（`[实测]`，与 `P2_dense_orderflow_clean` 布局 100% 相同但保留仓库当前 `--bid #2962ff`，仅用于配对归因展示，不重复计入正对照集合）。

> **实测条件透明披露**：在纯浏览器预览模式下（未连接本机桌面服务，UI 提示「没有连上本机服务」），通过弹窗新建模拟账户的按钮处于禁用态，因此默认工作区中「账户」面板以真实的空持仓状态呈现；这准确复现了新用户或未连本机服务时打开 KATANAview 的首屏体验。

| 采样状态 | 分组 | 来源标签 | 主题 | 窗格数 | 弹窗数 | `N_ctrl` | `N_fs` | `R_chrome` | `R_dead` | `A_primary` | `R_ps` | `C_clash` ($\Delta H$) | `O_TL` | `N_clip` | `S_primary` | 走查命中 |
| :--- | :--- | :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| S0_default_fresh_rep1 | defective_default | `[实测]` | graphite | 4 | 1 | 118 | 6 | 15.37% | 20.50% | 47.99% | 2.57 | 1 (54.1°) | 29.64% | 0 | 48.64% | 4 |
| S0_default_fresh_rep2 | defective_default | `[实测]` | graphite | 4 | 1 | 118 | 6 | 15.74% | 20.50% | 47.99% | 2.57 | 1 (54.1°) | 29.64% | 0 | 48.70% | 4 |
| S0_default_fresh_rep3 | defective_default | `[实测]` | graphite | 4 | 1 | 118 | 6 | 15.74% | 20.50% | 47.99% | 2.57 | 1 (54.1°) | 29.64% | 0 | 48.82% | 4 |
| S1_default_post_tour_rep1 | defective_default | `[实测]` | graphite | 4 | 0 | 116 | 6 | 15.37% | 20.50% | 47.99% | 2.57 | 1 (54.1°) | 0.00% | 0 | 46.02% | 3 |
| S1_default_post_tour_rep2 | defective_default | `[实测]` | graphite | 4 | 0 | 116 | 6 | 15.37% | 20.50% | 47.99% | 2.57 | 1 (54.1°) | 0.00% | 0 | 45.80% | 3 |
| S1_default_post_tour_rep3 | defective_default | `[实测]` | graphite | 4 | 0 | 116 | 6 | 15.37% | 20.50% | 47.99% | 2.57 | 1 (54.1°) | 0.00% | 0 | 45.62% | 3 |
| S2_paper_light | defective_default | `[实测]` | paper | 4 | 0 | 116 | 6 | 15.37% | 20.50% | 47.99% | 2.57 | 1 (95.1°) | 0.00% | 0 | 42.14% | 3 |
| S3_pro_dom_right | defective_mixed | `[实测]` | graphite | 5 | 0 | 114 | 5 | 16.58% | 38.81% | 35.45% | 1.54 | 1 (54.1°) | 0.00% | 1 | 35.54% | 6 |
| S4_strategy_run | defective_mixed | `[实测]` | graphite | 3 | 0 | 102 | 5 | 13.59% | 52.91% | 34.65% | 1.17 | 0 (54.1°) | 0.00% | 0 | 47.77% | 3 |
| S6_stress_3x2_fragmented | defective_stress | `[实测]` | graphite | 9 | 0 | 237 | 6 | 19.01% | 20.53% | 6.92% | 0.43 | 1 (54.1°) | 0.00% | 0 | 9.60% | 4 |
| P1_single_chart_clean | healthy_positive | `[实测]` | graphite | 1 | 0 | 84 | 5 | 11.86% | 0.00% | 85.45% | N/A (单窗格) | 0 (54.1°) | 0.00% | 0 | 78.60% | 0 |
| P2_dense_orderflow_untouched | paired_untouched_control | `[实测]` | graphite | 2 | 0 | 100 | 6 | 12.21% | 0.00% | 67.74% | 4.00 | 1 (54.1°) | 0.00% | 0 | 58.19% | 1 |
| P2_dense_orderflow_clean | healthy_positive | `[受控干预：统一看涨令牌]` | graphite | 2 | 0 | 100 | 6 | 12.21% | 0.00% | 67.74% | 4.00 | 0 (0.0°) | 0.00% | 0 | 57.39% | 0 |
| P4_pro_depth_tape_3pane_clean | healthy_positive | `[实测]` | paper | 3 | 0 | 92 | 5 | 8.00% | 0.00% | 67.82% | 7.28 | 0 (95.1°) | 0.00% | 0 | 59.52% | 0 |
| P3_chart_tape_2pane_clean | healthy_positive | `[实测]` | paper | 2 | 0 | 84 | 5 | 7.37% | 0.00% | 67.82% | 4.00 | 0 (95.1°) | 0.00% | 0 | 61.49% | 0 |

**关键实证观察**：
1. **缺陷具完全确定性**：`S0_default_fresh` 与 `S1_default_post_tour` 各自连续 3 次复测的 DOM 结构指标 CV 均为 `0.00%`（仅 `R_chrome` 因实时行情渲染微动 CV = `1.37%`），全部核心指标复测波动远低于 2% 阈值。
2. **配对单变量因果验证（`P2_dense_orderflow_untouched` vs `P2_dense_orderflow_clean`）**：在两套完全相同的高密度 2 窗格订单流布局（`N_ctrl=100`, `R_chrome=12.21%`, `R_dead=0.00%`, `A_primary=67.74%`, `R_ps=4.00`, `O_TL=0`, `N_clip=0`）上，仅把 `--bid` 对齐至 `--pnl-up`（`ΔH: 54.1° → 0.0°`），自动走查命中数立刻由 **1（`visual-quality:color-clash`）降为 0**，而其余所有结构指标保持完全不变。
3. **跨结构、双主题高密度零误报**：不仅单图 `P1`（0 命中）通过，3 窗格高密度订单流布局 `P4_pro_depth_tape_3pane_clean`（Paper 亮色，零任何 CSS 干预，`A_primary=67.82%`, `R_ps=7.28`, `R_dead=0%`, `N_ctrl=92`）同样达到 **0 命中**，且在 Tier A 7 项综合分上比单图 `P1` 表现更优（`P4 = -0.9771` vs `P1 = -0.9564`）。

### 2.3 竞品官方公开截图同口径对照状态 `[没跑]`

预注册方案已锁定 **ATAS X、TradingView、OpenMarket** 三大参考产品的官方公开界面截图 URL（仅提取数值指标并记录官方 URL，**严禁将任何第三方图片入库 git**）：

| 参考产品 | 已核实的官方截图 URL（来自官方页面/帮助中心） | 沙盒拉取状态 |
| :--- | :--- | :--- |
| **ATAS / ATAS X** | `https://atas.net/wp-content/uploads/2025/12/atas-%E2%80%94-professional-trading-software.png`<br>`https://atas.net/wp-content/uploads/2026/05/atas-x-prev.webp`<br>`https://atas.net/wp-content/uploads/2024/11/order-flow-in-trading.jpg`<br>`https://atas.net/wp-content/uploads/2026/04/heatmap-in-trading.webp` | **`[没跑]`**（沙盒外网代理返回 `HTTP 403`） |
| **TradingView** | `https://s.tradingview.com/static/images/illustrations/main-page.jpg`<br>`https://static.tradingview.com/static/bundles/platform-poster.d63ec2fa74de4d7335f7.webp`<br>`https://static.tradingview.com/static/bundles/supercharts-all-about.a3e0049af212d517376e.webp` | **`[没跑]`**（沙盒外网代理返回 `HTTP 403`） |
| **OpenMarket** | `https://openmarket.xyz/openmarket-metatag.png?v=2`<br>`https://openmarket.xyz/terminal/market-stats.webp` | **`[没跑]`**（沙盒外网代理返回 `HTTP 403`） |

**诚实说明与本机一键复跑方案**：由于沙盒外网代理拦截上述官方图片宿主（全部返回 `HTTP 403`）且未挂载本地桌面端，竞品截图像素级对照值严格标注为 **`[没跑]`**，绝不做任何估算或回填。已在仓库提供独立 CLI 测量脚本 `scripts/research/measure-visual-quality.py`（依赖标准科学 Python 包 `numpy`、`Pillow`、`scipy`，支持 `--dir` 目录扫描或 `--manifest` JSON 清单——每条记录格式 `{"name": "atas-x", "path": "./atas-x.png", "chart_bbox": [0.05, 0.08, 0.72, 0.85]}`——完整计算含 `S_primary` 在内的全部 10 项像素级指标）。在具备外网下载权限的本机将官方图临时下载至本地临时目录后运行以下命令即可输出同口径 JSON 数值表（仅存数值，不提交第三方图片）：

```bash
python3 scripts/research/measure-visual-quality.py \
  --manifest ./competitor-manifest.json \
  --out ./competitor-visual-metrics.json
```

### 2.4 22 项指标判别力消融、三层准入体系与留一消融（LOMO） `[实测]`

在去重后的 **$n_{\text{def}} = 5$ 套缺陷布局**（`S0_rep1`, `S1_rep1`, `S3_pro_dom_right`, `S4_strategy_run`, `S6_stress_3x2_fragmented`）与 **$n_{\text{pos}} = 4$ 套独立干净正对照**（`P1_single_chart_clean`, `P2_dense_orderflow_clean`, `P3_chart_tape_2pane_clean`, `P4_pro_depth_tape_3pane_clean`）上，计算全部 22 项指标的 Cliff's $\delta$（正值表示缺陷组更差）、双侧 Mann-Whitney U $p$ 值、复测最大 CV%、是否误伤高密度订单流布局以及 22 轮 LOMO 的 $\Delta d$（从全集移除该指标后综合 Cohen's $d$ 的变化；负值表示正向贡献，正值表示该指标是反向噪声）。其中单窗格布局 `P1` 的 `R_ps` 设为缺失 `null`（不填哨兵值），仅在多窗格样本（$n=5$ vs $3$）上评估并额外验证去 `R_ps` 敏感性。

根据预注册严格准入标准（双侧 $p_u < 0.05$、Cliff's $\delta_u \ge 0.33$、复测 CV $< 2\%$、且不误伤高密度专业正对照），22 项指标清晰分化为 **三层准入体系 + 11 项淘汰指标**，与 `e2e/sweep/visual-quality.ts` 落地规则 **100% 一一对齐**：

- **Tier A — 严格统计准入门禁（7 项，全部达到 $\delta_u \ge 0.80, p_u < 0.05$）**：`N_ctrl`、`R_chrome`、`C_clash`、`R_dead`、`A_primary`、`R_ps`（以上 6 项 DOM/令牌指标默认开启于 `visual-quality.ts` 的 `controls`、`chrome`、`color-clash`、`dead-space`、`layout` 规则）以及 `S_primary`（像素级主图显著性占比，实现于 `scripts/research/measure-visual-quality.py`）。
- **Tier B — 零误报局部不变量护栏（2 项，默认开启）**：`O_TL`（`visual-quality:occlusion`，首屏引导遮挡主图左上角）与 `N_clip`（`visual-quality:clipping`，非滚动容器硬裁切）。两项均为局部结构不变量（在 4 套干净布局上均为 **0/4 误报**），因在 5 套去重缺陷布局中各自仅在特定态（`S0` 与 `S3`）触发 1 次（合并检验功效低，$\delta_u = +0.20, p_u = 0.5023$），特以 Tier B 局部不变量护栏明确区分于 Tier A 分布门禁。
- **Tier C — 默认关闭建议型诊断（2 项，仅 `--include-advisory` 开启）**：`N_fs`（`typography-advisory`，高密度订单流 `P2` 天然存在 6 档字号，未过显著性门限 $p_u = 0.3961$）与 `KPI_missing`（`kpi-advisory`，在 WP-3 顶栏 KPI 落地前所有布局恒定为 `2/2`）。
- **淘汰指标（11 项，不接入任何门禁）**：2 项呈方向反转的 DOM 指标（`H_fs` $\delta_u = -0.50$、`A_grid` $\delta_u = -0.80$）以及 **全部 9 项经典通用像素/平衡指标**（`G_lum`, `H_sal`, `D_edge`, `E_subband`, `FC`, `B_Ngo`, `Sym_Ngo`, `K_hue`, `R_bg`）。

| 指标 | 来源 | 中文定义 | 缺陷中位数 ($n=5$) | 健康中位数 ($n=4$) | Cliff's $\delta$ (去重) | MWU $p$ (去重) | 复测最大 CV% | 误杀 P2? | 22 项 LOMO $\Delta d$ | 最终归类 |
| :--- | :-: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| `N_ctrl` | DOM | 可见可点击控件数 | 116.0 | 88.0 | +1.00 | 0.0195 | 0.00% | 否 | -0.0968 | Tier A（严格准入门禁） |
| `R_chrome` | DOM | 非内容框架/工具栏占比 | 0.1537 | 0.0993 | +1.00 | 0.0195 | 1.37% | 否 | -0.1831 | Tier A（严格准入门禁） |
| `C_clash` | DOM | 看涨绿蓝语义冲突 (0/1) | 1.0000 | 0.0000 | +0.80 | 0.0339 | 0.00% | 否 | -0.1667 | Tier A（严格准入门禁） |
| `R_dead` | DOM | 空地/空面板面积占比 | 0.2053 | 0.0000 | +1.00 | 0.0146 | 0.00% | 否 | -0.1960 | Tier A（严格准入门禁） |
| `A_primary` | DOM | 主画布占视口面积比 | 0.3545 | 0.6782 | +1.00 | 0.0189 | 0.00% | 否 | -0.1776 | Tier A（严格准入门禁） |
| `R_ps` | DOM | 主图/最大次窗格面积比（多窗格） | 1.5400 | 4.0000 | +1.00 | 0.0347 | 0.00% | 否 | -0.1689 | Tier A（严格准入门禁） |
| `S_primary` | Pixel | 主画布显著性占比 | 0.4602 | 0.6050 | +1.00 | 0.0159 | 0.44% | 否 | -0.1481 | Tier A（严格准入，像素脚本） |
| `O_TL` | DOM | 主图左上首注视区遮挡比 | 0.0000 | 0.0000 | +0.20 | 0.5023 | 0.00% | 否 | -0.0664 | Tier B（零误报局部不变量护栏） |
| `N_clip` | DOM | 越界裁切控件/表单数 | 0.0000 | 0.0000 | +0.20 | 0.5023 | 0.00% | 否 | -0.0680 | Tier B（零误报局部不变量护栏） |
| `N_fs` | DOM | 可见字号档位数 | 6.0000 | 5.0000 | +0.35 | 0.3961 | 0.00% | 否 | -0.0695 | Tier C（默认关闭，--include-advisory） |
| `KPI_missing` | DOM | 首屏缺失核心 KPI 数 (0-2) | 2.0000 | 2.0000 | +0.00 | 恒定 (N/A) | 0.00% | 否 | +0.0000 | Tier C（默认关闭，--include-advisory） |
| `H_fs` | DOM | 字号面积香农熵 (bits) | 1.4530 | 1.7790 | -0.50 | 0.2857 | 0.28% | 是 | +0.1005 | 淘汰（方向反转/无区分力） |
| `A_grid` | DOM | 网格对齐率 | 0.6754 | 0.6230 | -0.80 | 0.0635 | 0.00% | 是 | +0.0930 | 淘汰（方向反转/无区分力） |
| `G_lum` | Pixel | 局部亮度对比度 Gini | 0.5047 | 0.4304 | -0.80 | 0.0635 | 0.10% | 是 | +0.1806 | 淘汰（方向反转/无区分力） |
| `H_sal` | Pixel | 谱残差显著性归一化熵 | 0.9163 | 0.9390 | -0.70 | 0.1111 | 0.06% | 是 | +0.1894 | 淘汰（方向反转/无区分力） |
| `D_edge` | Pixel | 边缘密度 (Sobel > 0.12) | 0.2009 | 0.2288 | -0.70 | 0.1111 | 0.23% | 是 | +0.1851 | 淘汰（方向反转/无区分力） |
| `E_subband` | Pixel | 2 级 Haar 子带熵 (bits) | 1.0077 | 1.1745 | -0.70 | 0.1111 | 0.23% | 是 | +0.1897 | 淘汰（方向反转/无区分力） |
| `FC` | Pixel | 特征拥挤度 (CIELAB+梯度) | 0.1068 | 0.1266 | -0.70 | 0.1111 | 0.10% | 是 | +0.1850 | 淘汰（方向反转/无区分力） |
| `B_Ngo` | Pixel | Ngo 视觉平衡度 | 0.6466 | 0.6662 | +0.00 | 1.0000 | 0.35% | 是 | +0.0113 | 淘汰（方向反转/无区分力） |
| `Sym_Ngo` | Pixel | Ngo 水平对称度 | 0.7912 | 0.7313 | -0.50 | 0.2857 | 0.13% | 是 | +0.1531 | 淘汰（方向反转/无区分力） |
| `K_hue` | Pixel | 高饱和主色相桶数 | 2.0000 | 2.5000 | -0.10 | 0.8875 | 0.00% | 是 | +0.0650 | 淘汰（方向反转/无区分力） |
| `R_bg` | Pixel | 主背景占比 | 0.7506 | 0.7893 | +0.10 | 0.9048 | 0.12% | 是 | +0.0358 | 淘汰（方向反转/无区分力） |

#### 综合子集分离度对比（统一无偏 `ddof=1` 合并标准差）

| 指标子集 | 样本口径 | 指标数 | 缺陷组均值 | 健康组均值 | Cohen's $d$ (`ddof=1`) | 双侧 MWU $p$ | ROC AUC | 结论 |
| :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :--- |
| **Tier A 严格准入 7 项** | 去重唯一布局 ($n_{\text{def}}=5$ vs $n_{\text{pos}}=4$) | 7 | +0.6366 | -0.8299 | **+3.6567** | **0.0159** | **1.0000** | 完全分离，0 误报 |
| **Tier A 去掉 `R_ps`（敏感性检查）** | 去重唯一布局 ($n_{\text{def}}=5$ vs $n_{\text{pos}}=4$) | 6 | +0.6434 | -0.8043 | **+3.4715** | **0.0159** | **1.0000** | 不依赖单窗格 `R_ps` 缺失处理仍完全分离 |
| **Tier A 严格准入 7 项（全量采样）** | 含复测与亮色全量 ($n=10$ vs $4$) | 7 | +0.4448 | -1.1593 | **+3.7826** | **0.0020** | **1.0000** | 全采样下保持完满分离 |
| **全量 22 项指标直接合并** | 去重唯一布局 ($n_{\text{def}}=5$ vs $n_{\text{pos}}=4$) | 22 | +0.0717 | -0.0948 | +0.4092 | 0.7302 | 0.6000 | 被 11 项反向/噪声指标淹没，统计不显著 |
| **9 项通用像素/平衡指标** | 去重唯一布局 ($n_{\text{def}}=5$ vs $n_{\text{pos}}=4$) | 9 | -0.3267 | +0.4083 | -0.9622 | 0.1905 | 0.2000 | **方向完全反转**（误伤高密度正对照） |

#### Tier A 7 项子集内部 7 轮留一消融（LOMO）

| 移出指标（从 Tier A 7 项中移除） | 剩余 6 项 Cohen's $d$ | $\Delta d$ | MWU $p$ | ROC AUC |
| :--- | :-: | :-: | :-: | :-: |
| `-N_ctrl` | +4.5900 | +0.9333 | 0.0159 | 1.0000 |
| `-R_chrome` | +3.5490 | -0.1077 | 0.0159 | 1.0000 |
| `-C_clash` | +3.2646 | -0.3921 | 0.0159 | 1.0000 |
| `-R_dead` | +2.8846 | -0.7721 | 0.0159 | 1.0000 |
| `-A_primary` | +3.7492 | +0.0925 | 0.0159 | 1.0000 |
| `-R_ps` | +3.4715 | -0.1852 | 0.0159 | 1.0000 |
| `-S_primary` | +4.1028 | +0.4461 | 0.0159 | 1.0000 |

**消融核心结论**：
1. **22 轮全集 LOMO 与 Tier A 准入集合完全重合**：按 22 轮 LOMO 负向 $\Delta d$（移除后分离度受损最大）排序，前 7 位正向贡献者恰好就是全部 7 项 Tier A 指标（`R_dead` $\Delta d = -0.1960$、`R_chrome` $-0.1831$、`A_primary` $-0.1776$、`R_ps` $-0.1689$、`C_clash` $-0.1667$、`S_primary` $-0.1481$、`N_ctrl` $-0.0968$）；而全部 11 项淘汰指标在移除后均**提高**分离度（$\Delta d \in [+0.0113, +0.1897]$）。
2. **为何通用像素/平衡指标会系统性反转（`d = -0.9622`）**：高密度订单流工作台（`P2`, `P3`, `P4`）的 K 线、深度热梯与逐笔成交流天然产生更多真实数据边缘与高频纹理（推高 `D_edge`, `E_subband`, `FC`, `H_sal`），且「主图偏左 + 深度/逐笔偏右」的专业非对称工作流天然拉低 `Sym_Ngo` 与 `B_Ngo`；反而是占满整屏大块死白/死黑空面板的缺陷布局在通用像素指标上显得「更干净、更对称」。直接照搬通用网页美学指标来门禁专业交易终端会惩罚好布局、放行坏布局。

### 2.5 接入仓库现有自动走查框架与实机验证 `[实测]`

遵循「不另起炉灶、直接挂入现有 `panel-sweep` 根因归属体系」的工程原则，本 PR 扩展了 `e2e/sweep/visual-quality.ts`、`e2e/sweep/panels.ts`、`e2e/sweep/owner.ts`、`scripts/sweep/source-index.mjs`、`scripts/sweep/causes.mjs`、`scripts/sweep/workspace-visual-quality.mjs` 与 `scripts/panel-sweep.mjs`，并新增单测 `scripts/panel-sweep-visual-quality.test.ts`（含直接断言真实采集的 `P2_dense_orderflow_clean` DOM 快照达到 0 命中）：

- **7 条默认门禁规则（Tier A 6 项 DOM + Tier B 2 项不变量）**：`visual-quality:color-clash`、`visual-quality:dead-space`、`visual-quality:controls`、`visual-quality:chrome`、`visual-quality:layout`、`visual-quality:clipping`、`visual-quality:occlusion`；
- **2 条默认关闭建议规则（`--include-advisory` 显式开启）**：`visual-quality:typography-advisory`、`visual-quality:kpi-advisory`；
- **CSS 设计令牌归属增强**：`source-index.mjs` 优先扫描 KatanaUI `packages/tokens/src/*.css` 再回落至 KATANAview `src/**/*.css`（跳过注释块），按实际冲突令牌名（而非写死 `--bid`）自动归因到 `KatanaUI` 或 `KATANAview` 具体文件；`causes.mjs` 保留完整 `visual-quality:*` 子规则键，防止多条规则碰撞合并。

在真实运行的本地前端上执行 `node scripts/panel-sweep.mjs --checks visual-quality --workspace` 实测结果（**4 条独立无冲突根因、0 条「认不出」**，`vp test run scripts/panel-sweep-visual-quality.test.ts scripts/panel-sweep-gate.test.ts` **2/2 文件、40/40 用例全绿**）：

| 归因键 (`key`) | 规则 (`rule`) | 归属仓库 | 源码/令牌文件 | 实测诊断 (`what`) |
| :--- | :--- | :-: | :--- | :--- |
| `visual-quality:color-clash|.--bid` | `visual-quality:color-clash` | KatanaUI | `packages/tokens/src/tokens.css` | 同屏看涨/买入存在绿蓝双色打架（--pnl-up #22ab94 H=169.9° vs --bid #2962ff H=224°，ΔH=54.1°） |
| `visual-quality:controls|WorkspaceCanvas.` | `visual-quality:controls` | KATANAview | `src/shell/App.tsx` | 首屏可见可点击控件 118 个，超出 105 个密度阈值 |
| `visual-quality:dead-space|DockLayout.kc-dockhost` | `visual-quality:dead-space` | KATANAview | `src/panels/kit/DockLayout.tsx` | 空面板占用整屏 20.5%，内部空白率 93% |
| `visual-quality:occlusion|WorkspaceTour.kc-tour-pop` | `visual-quality:occlusion` | KATANAview | `src/shell/workspace/WorkspaceTour.tsx` | 浮层遮挡主图左上首注视区 29.6% |

---

## 第三部分：落地计划（≤ 3 个大工作包）与 WP-1 落地说明

将核实后的 Top-15 能力与第二部分实测观感根因收敛为 **3 个高内聚大工作包**（遵循职责与协作边界：纯逻辑/数据面先落地，涉及全局视觉外观与交互样式的工作包作为设计提案等待用户定夺）：

| 工作包 | 主题与属性 | 覆盖能力与根因 | 实施状态 | 交付物 |
| :--- | :--- | :--- | :--- | :--- |
| **WP-1** | 告警自动化、策略实盘桥接与运行风控数据面（**纯逻辑/数据**） | `CAP-05`, `CAP-06`, `CAP-07`, `CAP-08`, `CAP-01`, `CAP-09`（加 `CAP-02` 抽象连接器适配接口） | **Phase 1（CAP-05）本轮直接落地独立 PR**；其余阶段按依赖顺序排期 | 独立分支 `feat/alert-placeholders-and-throttling`（12 文件，185/185 单测通过） |
| **WP-2** | 脚本策略语言内核、订单流 SDK 与多策略/自定义时段回测引擎（**纯逻辑/数据**） | `CAP-04`, `CAP-03`, `CAP-12`, `CAP-17`（预留课题 D 成交模型接口） | 设计方案（可无缝衔接 WP-1 后直接开发） | 详细架构与文件改造清单 |
| **WP-3** | 默认工作区观感收口与极速执行/DOM/筛选器控制台（**UI 外观 + 交互**） | 第二部分 4 条默认实测根因 + `S3` DOM 裁切 + 建议项 + `CAP-13`, `CAP-16`, `CAP-23`, `CAP-10` | **设计方案（等待用户确认 UI 视觉决策后实施）** | 精确令牌/组件修改方案与自动门禁验收线 |

---

### 工作包 WP-1：告警自动化、策略实盘桥接与账户风控数据面（纯逻辑/数据）

- **用户最终能做到的完整能力**：
  1. 在价格/指标/画线/策略告警中使用标准化模板占位符（如 `{{symbol}}`、`{{close}}`、`{{volume}}`、`{{interval}}`、`{{time}}`、`{{bound}}`）输出 JSON 安全 Webhook 载荷与站内通知，并通过「仅一次 / 每根 K 线一次 / 每分钟一次」三档限流防止震荡行情刷屏与重复下单。
  2. 脚本与策略内部可直接调用 `alert()` 与策略成交回报告警，并通过统一状态机管理图表策略运行态、断线/延迟分级健康事件与账户级硬风控拦截（日亏/回撤超限自动拒单并支持一键紧急全平）。
- **参考产品具体步骤**：
  - 参照 TradingView [Webhook Alerts](https://www.tradingview.com/support/solutions/43000529348-how-to-configure-webhook-alerts/) 与 [Alert Frequencies](https://www.tradingview.com/support/solutions/43000474415-differences-between-alert-frequencies/)：告警创建时声明模板与触发频率（Once / Once Per Bar / Once Per Bar Close / Once Per Minute）→ 引擎在触发瞬间冻结当下 K 线 OHLCV 与触发价 → 渲染占位符并分发至 Webhook + 站内通知。
  - 参照 ATAS [Chart Strategies](https://help.atas.net/en/articles/17216753-chart-strategies) 与 [Risk Management](https://help.atas.net/en/articles/18346921-risk-management-in-atas)：账户风控规则在撮合/委托前置层拦截新开仓请求，但**永不阻断减仓/平仓/紧急全平指令**。
- **分阶段与涉及文件清单**：
  - **Phase 1（本轮已实现并通过独立审查修订，独立 PR 分支 `feat/alert-placeholders-and-throttling`）**：
    - `packages/alerts/src/template.ts`（新建）与 `packages/alerts/src/index.ts`：纯函数零 DOM 占位符解析器 `renderAlertMessage`、`extractAlertPlaceholders`、`hasAlertPlaceholders`、`ALERT_PLACEHOLDERS`，支持 `symbol` / `ticker` / `exchange` / `interval` / `price` / `last` / `value` / `bound` / `open` / `high` / `low` / `close` / `volume` / `time` / `timenow` / `condition` / `alert.name` / `alert.id` / `plot_0` 等标准占位符；`Object.hasOwn` 防原型污染，严格校验已知占位符（未知 `{{TODO}}` 原样保留且不压制默认摘要）、JSON 键值上下文安全转义与缺失数值字段 `null` 兜底、结构化 JSON 探测避免 `{{a}}..{{b}}` 误判、`formatIso` 有效日期守卫、`splitSymbol` 与 `PLOT_KEY_RE` 边界防护。
    - `packages/alerts/src/watch.ts`：引入 `WATCH_MINUTE_COOLDOWN_MS = 60_000`，在 `judgeClosed` 中采用与回放/历史一致的 K 线收盘时间域（`end(firedBar)`）且不因冷却窗口永久吞掉状态/穿越条件；在 `judgeLive` 中同样保持同域时间戳并保留冷却期内的穿越状态，不回退误用 bar-open 时间；`filled()` 完整尊重 `repeat === 'minute'`。
    - `packages/service/src/monitor/watch-alerts.ts`、`packages/service/src/monitor/service.ts`：传入同域评估时间戳与触发 K 线 OHLCV 快照，将 `alert.note` 透传至通知载荷。
    - `packages/service/src/alerts/webhook.ts`（受保护路径，已通过安全与功能独立审查）：在 `AlertNotice` 扩展可选字段 `note` 与渲染时间快照，自定义模板时不再强行拼接 `lotText()`，跨重试冻结 `renderAt` 保证 `{{timenow}}` 幂等，JSON 预设模板完整安全渲染且不放宽任何既有 SSRF / 超时 / 签名校验安全默认项。
    - `src/shell/alerts/alert-notify.ts`：同步在站内 Toast 与桌面通知中渲染 `alert.note` 占位符，正确处理空白 trim、`watch.missed`、统一 `uiNow()` 时钟以及 JSON 模板友好摘要。
    - 配套单测与集成测试：`packages/alerts/src/template.test.ts`、`packages/alerts/src/watch.test.ts`、`packages/service/src/alerts/webhook.test.ts`、`packages/service/src/monitor/service.test.ts`、`src/shell/alerts/alert-notify.test.ts`（连同既有相关测试共 **7/7 文件、185/185 用例通过**，`pnpm typecheck:fast` **20/20 通过**，`vp lint` **0 告警 0 错误**）。
  - **Phase 2（后续迭代：CAP-06/07/08/01/09/02）**：
    - `packages/script/`（脚本 `alert()` 运行时事件发射）、`packages/service/src/engines/`（策略运行生命周期、断线/延迟健康事件流）、`packages/service/src/trading/` 与 `packages/execution/`（账户级硬风控前置拦截 + 紧急全平热键路由 + 多所连接器适配契约）。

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
  1. 彻底消除默认工作区全部 4 条实测门禁根因、`S3` DOM 裁切以及 2 项建议项：主图成为首屏唯一视觉中心（`A_primary >= 65%`, `R_ps >= 4.0`）、空账户面板不再吞噬 20.5% 屏幕、全屏统一一套看涨/买入颜色语义（消除绿蓝打架）、新手引导不再遮挡主图左上角、首屏可见策略运行态与今日盈亏摘要、首屏控件降噪至 `<= 100` 且可见字号收敛至 `<= 5` 档、DOM 列头零硬裁切。
  2. 在主图与 Smart DOM 上完成一键买一/卖一、单点挂单、热键下单与 OCO 止损止盈联动（`CAP-13`, `CAP-10`），并在筛选器内通过小图网格扫描与全市场合约直载快速发现机会（`CAP-16`, `CAP-23`）。
- **逐项根因改造提案（精确对应第二部分自动走查实测输出）**：
  1. **绿蓝语义色统一**（`KatanaUI packages/tokens/src/tokens.css`）：将 `--bid` / `--fill-buy` 从 `#2962ff`（H=224.0°）对齐至与 `--pnl-up`（`#22ab94`, H=169.9°）同色相家族（$\Delta H \le 15^\circ$），并同步核验明暗双主题对比度，消除 `visual-quality:color-clash`。
  2. **空账户面板首屏折叠与 KPI 顶栏化**（`src/panels/kit/DockLayout.tsx` + `src/shell/App.tsx`）：在无持仓且未连实盘时，将空账户面板收敛为底部紧贴单行摘要条或折叠页签（释放约 18–20% 视口给主图，将 `R_dead` 从 `20.50%` 压降至 `0%`），同时在工作区顶栏常驻「策略运行态 + 今日盈亏 + 连接延迟」状态条（清零 `kpi-advisory` 并承接 `CAP-08`）。
  3. **非遮挡式首次引导**（`src/shell/workspace/WorkspaceTour.tsx`）：将覆盖主图左上角的 `kc-tour-pop`（当前遮挡 `O_TL = 29.64%`）改为锚定于底部状态栏或顶栏引导芯片的非遮挡卡片，确保 `O_TL < 5%`。
  4. **首屏控件降噪与字号收敛**（`src/shell/App.tsx` + `KatanaUI packages/tokens/src/tokens.css`）：将低频工具折叠进二级菜单，把首屏直接暴露可点击控件数从 `118` 压至 `<= 95`（消除 `visual-quality:controls`），并同步收敛 6 档字号至 `<= 5` 档（清零 `typography-advisory`）。
  5. **DOM 列头底部硬裁切修复**（`src/panels/dom/`）：修正 `S3_pro_dom_right` 中 `kc-dom-col` 价格列头 `锁定行情梯滚动` 按钮底部 3px 越界裁切，确保多面板组合下 `N_clip = 0`。
  6. **执行与筛选深化**：扩展 `src/panels/dom/`（Smart DOM 点击交易与热键）、`src/panels/screener/`（小图网格视图与策略列筛选）、`src/panels/search/`（全市场未列出合约直载）。
- **自动化验收门禁**：
  - 执行 `node scripts/panel-sweep.mjs --checks visual-quality --workspace` 在 `1600×950` 明暗双主题下均达到 **0 项默认 `visual-quality:*` 违规**，且保持单图与高密度订单流正对照零误报。
  - 下单、平仓、撤单、止损、急停的既有中文文案与交互步骤保持不变，不新加多余弹窗确认。

---

## 第四部分：局限性、独立审查意见与修订记录

### 4.1 诚实局限性与风险边界

1. **竞品官方截图实测缺失 `[没跑]`**：受沙盒代理外网策略限制（全部 5 个官方图片宿主返回 `HTTP 403`）且未挂载本地桌面端，ATAS X、TradingView 与 OpenMarket 的像素级对照值尚未在沙盒内跑出；本文未做任何估算，已提供独立 CLI 脚本 `scripts/research/measure-visual-quality.py`（依赖 `numpy`, `Pillow`, `scipy`）与核实的官方 URL 清单供本机复现。
2. **观感消融样本量与单变量干预披露**：实机采集覆盖 15 组状态（去重后 $n_{\text{def}} = 5$ 套缺陷布局 vs $n_{\text{pos}} = 4$ 套独立干净正对照，另含配对未干预对照 `P2_dense_orderflow_untouched`），在双侧 Mann-Whitney U 检验中单指标最小可达 $p = 0.0159$，足以识别强结构效应（$|\delta| \ge 0.80$）与方向反转，但对低发生率局部缺陷（`O_TL`, `N_clip`）分布检验功效有限，故明确区分 Tier A 分布门禁与 Tier B 局部不变量护栏；同时明确标注 `P2_dense_orderflow_clean` 使用了单一变量令牌覆写（`[受控干预：统一看涨令牌]`）并配对报告未干预的 `P2_dense_orderflow_untouched`。
3. **权重维度经验共线性**：Part 1 中 `S`（阻塞阶段严重度）与 `W`（绕行成本）在 45 项能力上的 Spearman 相关系数达 $\rho = 0.7845$ ($p < 10^{-9}$)，致单独去掉 `S` 时 Top-15 仅变动 1 项；已在 1.5 节完整披露边界并列敏感性、5 组极端权重与 1,000 次蒙特卡洛扰动结果。
4. **纯浏览器预览模式限制**：无本地桌面服务时无法经 UI 弹窗新建本地模拟账户，因此默认首屏以空持仓账户态实测；连接真实桌面服务并持仓后的工作区占比需在桌面端集成测试中补充一组持仓态基线。

### 4.2 独立子代理审查意见与修订记录

本研究的两个交付分支（研究分支 `research/topic-e-gap-and-aesthetics` 与逻辑落地分支 `feat/alert-placeholders-and-throttling`）均在提交前经独立对抗审查子代理逐行代码审查、数据复算与受保护路径（`docs/contracts/protected-paths.txt`）安全审计，共提出 **22 条审查意见（分支 1 共 11 条 `B1-1..B1-11`，分支 2 共 11 条 `B2-1..B2-11`）**，已全部逐项回应与闭环验证：

#### 分支 1（研究、对齐表与视觉质量走查：`research/topic-e-gap-and-aesthetics`）审查与修订清单

| 编号 | 严重度 | 独立审查原始意见 | 修订与验证结果 |
| :--- | :-: | :--- | :--- |
| **B1-1** | Blocker | 正对照 `P2`/`P4` 采图残留未关闭的 `CloseConfirmDialog` 弹窗，且存在未披露的 CSS 覆写 | 已修复采图脚本彻底关闭全部确认弹窗（4 套正对照全部 `openDialogs = []`）；彻底移除一切隐藏弹窗的 CSS hack；仅保留 `P2_dense_orderflow_clean` 单变量令牌干预并显式标注 `[受控干预：统一看涨令牌]`，同时配对报告零干预的 `P2_dense_orderflow_untouched` 与零干预的 `P1`/`P3`/`P4` |
| **B1-2** | Blocker | 消融准入集合与 `visual-quality.ts` 落地门禁规则不一致（接入了 3 项未过门禁指标，却漏接已通过的 `R_chrome`） | 重构为清晰三层体系（Tier A 7 项严格准入、Tier B 2 项零误报局部不变量护栏、Tier C 2 项默认关闭 `--include-advisory`）；在 `visual-quality.ts` 新增 `visual-quality:chrome` 默认规则并将 `N_fs` / `KPI_missing` 移入 opt-in advisory，实现消融与代码 100% 对齐 |
| **B1-3** | Blocker | 真实 `P2` 快照触发 3 条 `hierarchy` 告警，但单测仅使用手造理想 mock | 以真实采集的 `P2_dense_orderflow_clean` DOM 快照固化进 `scripts/panel-sweep-visual-quality.test.ts` 并断言 0 命中；全套 40/40 走查单测通过 |
| **B1-4** | Blocker | `scripts/research/measure-visual-quality.py` 缺少 `--manifest` 与 `S_primary`，且报告初稿误称脚本零第三方依赖 | 补全 `--manifest`（支持每图 `chart_bbox`）与 `S_primary` 频谱残差主图占比计算，在脚本 `--help` 与报告 2.3/4.1 节如实写明依赖 `numpy`、`Pillow`、`scipy` |
| **B1-5** | Major | 正对照存在同构双主题伪重复（`P1==P3`, `P2==P4`） | 重新设计 4 套互不相同的独立正对照布局（1 窗格单图 `P1`、2 窗格主图+深度 `P2`、2 窗格主图+逐笔 `P3`、3 窗格主图+深度+逐笔 `P4`），消除伪重复并重跑全部统计与 LOMO |
| **B1-6** | Major | 单窗格 `P1` 硬编码哨兵值 `R_ps = 99` 扭曲方差与 Cohen's $d$ | 彻底移除 `99` 哨兵值，单窗格 `R_ps` 记为 `null`/`N/A`，仅在多窗格样本评估并同步报告去 `R_ps` 后的敏感性综合 $d = 3.4715$ |
| **B1-7** | Major | 预注册冻结后两次格式勘误提交（`8b25f8c`、`ca6a827`）未披露，且 H1.2 判据转述不精确 | 在摘要新增「预注册冻结与格式勘误日志」完整披露两次提交行数与零实质变更；H1.2 改为逐字引用 `topic-e-preregistration.md:79–81` 并补充 $S$–$W$ 经验共线性（$\rho = 0.7845$） |
| **B1-8** | Major | Part 1 存在 `1,108` vs `1,123` 分节双计、核实转 `有` 行未移出评分池、4 条备注细化未单列、20 条 `pre_score` 口径滞后 | 重构严格 1:1 映射账本（`1,108 → 1,101`、`968 → 976`、课题 C `21 → 20`），单列 8→有 / 17→部分 / 4 备注细化，全量 45 项 `pre_score` 与 `score` 严格统一至冻结 $G=0.6$（0 处错配）并补全 5 组极端情景与 Top-30 $\tau$ |
| **B1-9** | Major | `docs/parity/tradingview.md` 第 134 行第 3 列原始描述被截断 | 已从 `origin/main@5767b37` 逐字恢复原描述列，保留状态更新并通过 `pnpm parity:check` |
| **B1-10** | Major | 受保护走查文件存在 11 项功能缺陷（`causes.mjs` 键碰撞、`<svg>` 误判为画布、`R_ps` 未校验主图、`resolveToken` 继承 body、`%` alpha 解析、硬编码 `--bid`、忽略滚动容器裁切、CSS 扫描顺序与注释跳过、Chromium 异常时未 `browser.close()`、`--workspace` 忽略 CLI 参数与 `--experimental-strip-types`） | 全部 11 项均已在 `e2e/sweep/visual-quality.ts`、`scripts/sweep/{causes,source-index,workspace-visual-quality}.mjs` 与 `scripts/panel-sweep.mjs` 修复；实机走查产出 4 条无冲突独立根因、0 条「认不出」，40/40 单测全绿 |
| **B1-11** | Minor | 提交尾注包含会话 UUID，以及参考文献 #11 DOI 需复核 | 提交/PR 尾注按仓库与用户明确约定保留 `作者:` 与 `会话:`，报告正文与源码文件内零会话 UUID；已复核文献 #11（Ellemose & Elmqvist, 2025, *IEEE TVCG*, `10.1109/tvcg.2025.3634789`）DOI 准确无误 |

#### 分支 2（WP-1 Phase 1 纯逻辑实现：`feat/alert-placeholders-and-throttling`）审查与修订清单

| 编号 | 严重度 | 独立审查原始意见 | 修订与验证结果（提交 `2ec0068`） |
| :--- | :-: | :--- | :--- |
| **B2-1** | Blocker | 每分钟冷却在 `judgeClosed` / `judgeLive` 中永久吞掉状态/穿越条件，冷却期过后无法再次触发 | 修复冷却逻辑仅抑制通知发送、不覆盖穿越前置基准状态，并新增回归测试验证冷却后持续或再穿越行为 |
| **B2-2** | Blocker | `judgeClosed` 混用本机墙钟与 K 线收盘时间域，破坏 1 分钟周期与历史回放告警 | 统一 `judgeClosed` 使用 K 线收盘时间域 `end(firedBar)`，与周期/回放严格同域 |
| **B2-3** | Major | Webhook JSON 渲染存在字符串转义缺失、空数值字段未输出 `null`、`json` 预设泄漏原始 `note` 及时间域不一致，且 `{{a}}..{{b}}` 被误判为 JSON | 为 JSON 模板提供按键值引号上下文的安全转义与缺失数值 `null` 兜底，引入结构化 JSON 探测防止拼接文本误判，并修复 `json` 预设渲染与时间域 |
| **B2-4** | Major | `hasAlertPlaceholders` 对任意未知 `{{TODO}}` 也返回 true，压制默认告警摘要 | 改为仅当模板含已注册标准占位符时返回 true，未知占位符既原样保留又不破坏默认文案 |
| **B2-5** | Major | `lotText()` 被强行前置拼接到用户自定义/JSON 模板前，破坏合法 JSON 载荷 | 存在自定义消息模板时跳过 `lotText()` 前置拼接 |
| **B2-6** | Major | `judgeLive` 缺失评估时间戳时误回退到 bar-open 时间 | 统一要求同域 `nowMs` 评估时间戳，移除 bar-open 错域回退 |
| **B2-7** | Major | `filled()` 未尊重 `repeat === 'minute'` 覆盖冷却状态 | 修正 `filled()` 完整处理 `'minute'` 重复模式 |
| **B2-8** | Major | `alert-notify.ts` 存在原始 JSON 文本直接弹 Toast、忽略 `watch.missed`、未 `.trim()` 与时钟不一致 | 同步修复 `alert-notify.ts` 空白裁剪、`watch.missed` 透传、统一 `uiNow()` 时钟及 JSON 载荷摘要提取 |
| **B2-9** | Minor | `template.ts` 中 `formatIso` 无效日期、`formatNumber`、`plot_00` 正则与 `splitSymbol` 边界未防护 | 补齐 `Number.isFinite` / 无效 Date 守卫、`PLOT_KEY_RE` 严格正则与 `splitSymbol` 空/多分隔符防护 |
| **B2-10** | Minor | `sendWebhook` 重试时重算 `{{timenow}}` 破坏重试幂等性 | 在首次发送前冻结 `renderAt` 时间戳并在重试间复用 |
| **B2-11** | Minor | 提交尾注包含会话 UUID | 按仓库与用户明确约定仅在提交/PR 尾注保留 `作者:` 与 `会话:`，源码与测试中零会话 UUID |

#### 受保护路径（`docs/contracts/protected-paths.txt`）独立审查结论

| 受保护路径 | 分支 | 初审结论 | 修订后复核结论 |
| :--- | :--- | :-: | :-: |
| `e2e/sweep/owner.ts` | Branch 1 | **PASS** | **PASS**（最小导出 `OwnerInfo` 类型，无行为回归） |
| `e2e/sweep/panels.ts` | Branch 1 | **PASS** | **PASS**（仅通过 opt-in extra check 扩展，默认面板走查零改动） |
| `e2e/sweep/visual-quality.ts` | Branch 1 | FAIL（B1-2/B1-10） | **PASS**（全部规则与消融对齐，11 项功能缺陷闭环，40/40 单测通过） |
| `scripts/sweep/causes.mjs` | Branch 1 | FAIL（B1-10 键碰撞） | **PASS**（保留子规则键名，实机 4 条独立根因零碰撞） |
| `scripts/sweep/source-index.mjs` | Branch 1 | FAIL（B1-10 扫描顺序/注释） | **PASS**（KatanaUI tokens 优先 + 跳过 CSS 注释块，0 条「认不出」） |
| `scripts/sweep/workspace-visual-quality.mjs` | Branch 1 | FAIL（B1-10 泄漏/参数） | **PASS**（`try/finally` 释放浏览器、透传 CLI 参数、`--include-advisory` 门控） |
| `scripts/panel-sweep.mjs` | Branch 1 | FAIL（B1-10 `--workspace` 透传） | **PASS**（正确转发工作区 CLI 参数，移除不必要实验标志） |
| `packages/service/src/alerts/webhook.ts` | Branch 2 | 安全 PASS / 功能 FAIL（B2-3/5/10） | **PASS**（安全默认项 SSRF/超时/签名零放宽，功能修订全部闭环，185/185 单测通过） |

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
