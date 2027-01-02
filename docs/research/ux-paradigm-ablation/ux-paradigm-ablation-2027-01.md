# 课题 G：跨产品前端设计消融与「层阶神经生态范式 (LNEP)」——从 ATAS 桌面遗产与 TradingView 渐进画布到新一代高密度交易交互理论（终审修订版）

- **研究编号**：`KATANAview-Topic-G-2027-01`（Rev 2 — 经独立对抗审稿并完成全部 M1–M6 / m1–m8 代码级修订）
- **源码基准快照**：`XartLab/KATANAview` (`research/ux-paradigm-ablation-0102` @ `37753e7544ccc0e3691d8c579684fa2e76d0c286`)
- **预注册协议校验 (SHA-256)**：`b6c42b7620b0cb41e63559a1fe14e73dad04c64fc1d174f00410c813a140eff2`（详见 `preregistration.md`，RQ1–RQ5、H1–H6 与通过/证伪阈值零修改）
- **认识论四级严格标注规范**：
  - `[真实源码静态实测]`：对 `src/panels/`、`src/shell/`、`src/workspace/` 的确定性平衡括号/JSX 代码静态解析；
  - `[真实对齐表实证]`：对 `docs/parity/atas-x.md`（1,023 行）与 `docs/parity/tradingview.md`（833 行）共 1,856 行条目的产品盲审规则消融；
  - `[真实市场微结构激励]`：对 Binance 公开 USD-M 永续 `aggTrades` 平静日（2025-12-01）与闪崩日（2024-08-05）共 4 份真实归档（BTCUSDT 302 万/609 万笔，DOGEUSDT 35 万/96 万笔）的无泄漏同日因果流式实测；
  - `[参数化神经认知敏感性仿真]`：基于经 DOI 核验文献参数化边界构建的 $N=2,000$ 次确定性蒙特卡洛机制敏感性与盈亏平衡仿真（**明确声明：属理论敏感性分析，绝非真人受试者实证试验**）。

---

## 摘要 (Abstract)

专业算法交易终端长期困于两极：以 **ATAS（1990s/2000s 桌面 MDI 范式）** 为代表的订单流软件具备极高微观结构深度，却伴随平铺属性网格、未节流逐笔闪烁、硬框线拥挤与无预算告警债；以 **TradingView（现代 Web 渐进画布范式）** 为代表的新一代平台视觉清晰度优异，却缺乏深度 L2/DOM 订单流与多腿执行遥测。本研究在冻结预注册协议（H1–H6）并经历一轮独立对抗审稿（关闭全部在线标签泄漏、产品不对称分类、物理常数误差与双标专家模型缺陷）后，构建并检验面向高密度交易工作台的 **层阶神经生态范式 (Layered Neuro-Ecological Paradigm, LNEP, 机制 M1–M6)**：

1. **`[真实源码静态实测]`（实验一，H1 SUPPORTED）**：平衡括号/JSX 静态审计 `src/panels/` 全部 **50 个子目录**（49 个业务目录 + `kit/`；内置包注册 **48** 个目录）与 `catalog.ts`（**168 个叶入口**，Hick-Hyman 熵 **7.401 bits**），实证确认：（a）剥离互补台账子视图（`orders`/`positions`/`accounts`/`journal`/`today`）与共享库 `ledger-tables/` 后，仍存在 **5 大严格功能重复族、16 个严格重复面板目录**；（b）**25/49（51.02%；全 50 目录口径 50.0%）** 面板缺乏可操作空/错态 CTA，全站 **500 项平衡解析 `FieldSpec` 仅 4.0%（20/500）提供行内 `hint`**；（c）9 个高频面板仅 **2/9** 使用 `kit` 节流、**0/9** 具备 `>=200 ms` 感知死区、仅 **1/49** 挂载 `FreshnessIndicator`；（d）活跃下单表面存在 **3 条路径、3 种不同确认签名**，且 **70 个音频** 零会话误报预算与 AVI 分级。
2. **`[真实对齐表实证]`（实验二，H2 SUPPORTED）**：采用严格**产品盲审** + 词边界正则 + 显式第 5 桶 `Q5_Unclassified_Ambiguous` 分类器解析全部 1,856 行。在预注册指定的 **ATAS X 高优订单流与工作区子集**（n=572，未完成 n=312）中，`Q1+Q3` 占比在主口径与保守口径下均为 **57.69%**（全量 ATAS 未完成行主口径 **72.73%**、保守口径 **49.59%**），证明绝大多数核心领域深度均可在剥离旧桌面壳后融入现代层阶架构。
3. **`[真实市场微结构激励]`（实验三 A，H3 诚实维持 FALSIFIED）**：在严格同日因果预热、零真值泄漏的 4 份真实币安逐笔流上，BTCUSDT 与 DOGEUSDT 闪崩峰值 4h 原始更新率分别高达 **114.92 Hz** 与 **14.56 Hz**（**100.0%** 分钟超过 Silva 等人 2023 的 **2.5 Hz** 时间拥挤下限）。区分物理常数后：`M1_200ms`（5.0 Hz 硬顶）在闪崩中仍有 **17.1%（BTC）** 与 **28.3%（DOGE）** 分钟超 2.5 Hz，而严格 **`M1_400ms`（2.5 Hz 严顶 + 2.0 bps 死区）** 将超标率压至 **0.0%** 并削减 **98.76%（BTC）/ 88.69%（DOGE）** 无效闪烁。在完全删除初版 Oracle 泄漏后，纯无标签因果 `M6` 听觉控制器在 BTC 闪崩 4h 实现 **0 次误报**（对比传统静态 **63 FA**、5 分钟冷却基线 **20 FA**）、**100.0% PPV** 与 **75.0%（6/8）事件级召回**，但分钟级召回仅 **7.14%**（因 98 分钟连续尾部冲击与 `<20` 听觉预算存在数学互斥），故 **H3 严格维持 `FALSIFIED`**，直接导出“听觉按事件起振发声 + 视觉 AVI 连续驻留”的通道解耦铁律。
4. **`[参数化神经认知敏感性仿真]`（实验三 B–D，H4/H5/H6 SUPPORTED）**：引入 14% 渐进披露可见性折损税并统一 500h 老手过度学习自动化折扣后，`P4_LNEP` 在理想（100%）与现实工程（70%）实现度下均满足 H4 双阈值（70% 实现度：CERI 较 P3 降 **57.42%**，信息吞吐指数 `EIT_idx` 较 P2 升 **+45.22%**），盈亏平衡点位于 **~55% 实现度**；全 6 场景正交 LOMO 消融按绝对风险增量排序为 **`M1 (+0.0647) > M6 (+0.0262) > M5 (+0.0211) > M4 (+0.0169) > M2 (+0.0133) > M3 (+0.0084)`**；在冷静 DOM 剥头皮边界测试中，500h ATAS 专家首日迁移至 `P4` 确实比熟练旧盘 **慢 25.96%**（`1.839 s` vs `1.460 s`，总延迟差 `+43.03%` 拆解为 `+21.05%` 熟悉度切换成本 + `+18.16%` 未习得 FastTap 排练差额），证实 **H6 成立** 并确立“ATAS 专家热键/密度迁移预设”的硬性产品需求。

---

## 0. 研究定位与跨课题非重叠声明

本课题（**Topic G**）与 KATANAview 已有研究 PR 严格正交：
- 相比 **课题 A (`#3927`)**、**课题 C (`#3929`)** 与 **课题 D (`#3944`)**，不修改任何交易、台账或回测引擎代码，仅复用课题 D 缓存的真实 Binance 公开逐笔归档作为外部客观微结构激励；
- 相比 **课题 E (`#3940`)**，显式纳入其关于对齐表审计滞后的警示，在实验二中单独剥离 `2026-11-28` 重判章节校验；
- 相比 **课题 F (`#3971`)**，直接继承其经验证的 **48.2° 色相分离 / Okabe-Ito CVD 安全色板**，将研究聚焦于信息架构、认知层级、视觉通路解耦、交易应激生理调控与无泄漏告警预算理论。

---

## 1. 研究问题、预注册假设与终审总判决表

全部研究问题（RQ1–RQ5）与假设（H1–H6）锁定于 `preregistration.md`（SHA-256: `b6c42b7620b0cb41e63559a1fe14e73dad04c64fc1d174f00410c813a140eff2`），严禁事后篡改阈值。

| 假设 | 证据层级 | 预注册通过标准 | 修订后实测结果（严格按冻结口径） | 终审预注册判决 |
|---|---|---|---|---|
| **H1** | `[真实源码静态实测]` | 重叠族 `>=4` 且重复目录 `>=12`；缺引导 `>=30%`；分化下单路径 `>=3` | **5 严格重复族 / 16 重复目录**；**51.02% (25/49; 50.0% of 50)** 缺可操作引导；**3 条活跃路径 / 3 种确认签名** | **`SUPPORTED`** |
| **H2** | `[真实对齐表实证]` | ATAS X 高优订单流+工作区未完成行中 `Q1+Q3 >= 45%` | 产品盲审：高优未完成子集主/保守口径均为 **57.69%**；全量未完成主口径 **72.73%**、保守口径 **49.59%** | **`SUPPORTED`** |
| **H3** | `[真实市场微结构激励]` | 闪崩 `>2.5Hz >=70%`；传统 `<15m` 破 20FA；M1 降闪烁 `>=80%`；M6 `<20FA` 且召回 `>=90%` | 拥挤 **100.0%**（过）；M1 降 **98.49%–98.76%**（过）；M6 无标签听觉 **0 FA**（过）；但传统 1m 聚合破 20FA 为 **49 min**，且无标签听觉分钟级召回 **7.14%**（事件级 75.0%） | **`FALSIFIED`**（3/5 通过；揭示听觉预算与分钟召回数学互斥） |
| **H4** | `[参数化神经认知敏感性仿真]` | `P4` 较 `P1/P3` CERI 降 `>=30%` 且较 `P2` 吞吐升 `>=25%` | 100% 目标：CERI 降 **84.2% (P1) / 81.9% (P3)**，EIT_idx 升 **+104.5%**；70% 现实实现仍通过（**-57.4% / +45.2%**）；50% 跌破（盈亏平衡 **~55%**） | **`SUPPORTED`**（条件于 `>=55%` 工程实现度） |
| **H5** | `[参数化神经认知敏感性仿真]` | 6 项正交 LOMO 消融靶点恶化均 `>=10%` | 全 6 场景正交 LOMO：全部 6/6 机制绝对 $\Delta\text{CERI} \in [+0.0084, +0.0647]$，主靶点相对恶化 **+39.2% 至 +836.3%** | **`SUPPORTED (6/6)`** |
| **H6** | `[参数化神经认知敏感性仿真]` | 500h ATAS 老手冷静 DOM 剥头皮：`P4` 有 `>0%` 冷切换延迟，且无 M2 排练时对 `P1` 速度增益 `<15%` | 统一过学习自动化后：`P1 = 1.460 s`，`P4 Session 1 = 1.839 s`（比 P1 **慢 25.96%**），`P4-M2 = 1.759 s`（比 P1 **慢 20.45%**），首日总惩罚 **+43.03%** | **`SUPPORTED`** |

---

## 2. 理论建构：层阶神经生态范式 (Layered Neuro-Ecological Paradigm, LNEP)

为打破“ATAS 高密度高负担”与“TradingView 低负担低深度”的二元对立，本研究整合六个跨学科实证支柱，提出 **层阶神经生态范式 (LNEP)**：

1. **工作记忆干扰、组块压缩与中断换位（认知心理学）**：Cowan (2010) 确立人类中央工作记忆仅约 **3–5 个语义组块**；Oberauer & Kliegl (2006) 与 Oberauer 等人 (2016) 表明工作记忆受限于相似表征间的**特征干扰**；Nassar 等人 (2018)、Norris 等人 (2020) 与 Zhong、Katkov & Tsodyks (2024) 揭示序列组块是一种具突触增强与编码/解码代价的有损压缩；Zickerick 等人 (2020, bioRxiv) 与 Wilson 等人 (2018) 证明高负荷中断与视觉雷同的恢复界面会削弱空间上下文绑定并推高换位错选；Kok (2022) 揭示心智疲劳下纹状体-皮层连接退化与努力厌恶。**推论**：收敛重复面板为空间位置恒定的规范锚点（**`M4`**）。
2. **视觉神经科学、M/P 通路解耦与特征拥挤（视觉心理物理学）**：Atılgan、Yu & He (2020) 与 Kalpadakis-Smith 等人 (2021, bioRxiv) 表明精细形态识别依赖对 Bouma 临界间距高度敏感的 **P 通路**，瞬态变化激活周边 **M 通路**；Rosenholtz、Li & Nakano (2007) 以特征拥挤度（Feature Congestion）和子带熵量化界面视觉杂乱；Mairena 等人 (2021) 证实 `flicker × time` 无论幅度大小持续掠夺注意，Lloyd (2005) 揭示同色周边干扰诱发“空间瞬盲”；Silva 等人 (2023) 证实 **2.5 Hz（对应严格 400 ms 更新周期，或 50% 占空比下 200 ms 驻留）** 可缓解 $\ge 50\%$ 的时间拥挤；Kanai 等人 (2015) 与 Sprague 等人 (2018) 区分早期物理显著性与高阶行为相关性优先图，Bowman 等人 (2013) 警示绝不可隐藏基线风险态。**推论**：以 **400 ms 严顶（或 200 ms 驻留）+ 2.0 bps 死区 + 无内框线留白** 实施 M/P 通路解耦（**`M1`**）。
3. **生态界面设计 (EID)、决策梯与企业仪表盘分层（人因工程）**：Vicente & Rasmussen (1992) 的 SRK 铁律要求界面不强迫操作员越级动用知识型推理；van Paassen 等人 (2018) 与 Ham (2012) 强调表征须与可观测量测一致并兼顾视觉工效学；Silva (2019) 基于决策梯+GEMS 总结 16 类使用错误与最小信息原则；Putkonen 等人 (2025) 揭示 GUI 的“猜测-扫描-确认（Guess-Scan-Confirm）”搜索动态；Priya (2026) 验证三层认知负荷优化结构；Schrepp 等人 (2021) 证明视觉清晰度中介美学与可用性（Sobel $z=17.05, p<0.01$）。**推论**：建立 **L1 直接感知（$\le 4$ 块）→ L2 情境操作浮层 → L3 专家配置抽屉**（**`M2`**）与 **四层前向引导脚手架**（**`M5`**）。
4. **神经经济学与交易员应激生理学**：Xie、Page、Granger & Coates (2018, bioRxiv) 与 Kusev 等人 (2017) 实证波动率推高交易员皮质醇 **68%** 并损伤执行注意；Cueva 等人 (2015) 与 Herbert (2018) 区分急性与慢性皮质醇对风险偏好的不同驱动；Singh、Xu、Wang、Hong、Ghassemi & Lo (2022) 记录 **12/14（85.7%）** 职业交易员高自主神经激活由实时 PnL 波动触发；Fenton-O'Creevy 等人 (2012) 证实 HF HRV 与波动率负相关；Molina 等人 (2024) 阐明急性应激下 ANS 接管战逃反应；Delaney 等人 (2014) 验证应激诱发亏损冒险反射效应；Borsboom 等人 (2021) 证明短期价格显著性打断理性分析。**推论**：高波动/回撤态自动激活 **认知压扩与反反射护栏**（**`M3`**）。
5. **告警人因与防习惯化**：Manzey 等人 (2014) 表明低 PPV 叠加高负荷触发狼来了忽略而内联 **AVI** 可缓解；Zirk 等人 (2019) 验证 4 级似然告警优于二元告警；Song & Wolfe (2026) 确立单会话 **<20 次误报** 听觉防习惯化硬边界；Chakraborty 等人 (2024) 量化高时间压力导致准确率暴跌（`97.43% -> 72.50%`）。**推论**：构建 **无标签会话预算 + 4 级似然 + 内联 AVI** 告警体系（**`M6`**）。
6. **空间记忆与专家迁移成本**：Gutwin 等人 (2014) 的 FastTap 空间排练可提升选择速度达 33%，Perrault 等人 (2015) 证明物理/空间地标稳定性支撑高效命令记忆；Goguey 等人 (2019) 与 Windhager 等人 (2024) 警示新界面对老手必然存在短期切换成本。**推论**：在 **`M2`** 中固定空间地标，并显式提供“ATAS 专家热键/密度迁移预设”。

```mermaid
%% caption: Figure 0: Layered Neuro-Ecological Paradigm (LNEP) Architecture mapping six orthogonal mechanisms (M1-M6) across SRK layers and 4-layer forward guidance.
flowchart TD
    MKT[Real High-Frequency Market & Account Telemetry] --> M1[M1: M/P Pathway Decoupling<br/>400ms Strict / 200ms Dwell + 2.0bps Deadband]
    MKT --> M6[M6: Causal 4-Stage Alerting + AVI<br/>Unlabeled <=18 Auditory Chimes + Silent Visual Badge]
    MKT --> M3[M3: Stress-Adaptive Cognitive Companding<br/>PnL Attenuation + Anti-Reflection Friction]

    M1 --> L1[Layer 1: Skill / Direct Perception<br/>Canonical <=4 Semantic Chunks on 1 State Bus]
    M4[M4: Canonical Spatial-Anchor Unified Model<br/>Collapse 5 Strict Duplicate Families & 3 Order Paths] --> L1
    M6 --> L1
    M3 --> L2[Layer 2: Rule / Contextual Action<br/>Translucent Inline Popover + Unified Risk Gate]
    L1 --> L2
    L2 --> L3[Layer 3: Knowledge / Expert Config & Audit<br/>Collapsible Drawer + FastTap Landmarks & ATAS Preset M2]
    M5[M5: 4-Layer Forward Guidance Scaffolding<br/>State -> Why -> Single Next CTA] -.-> L1
    M5 -.-> L2
    M5 -.-> L3
```

---

## 3. 实验一：`[真实源码静态实测]` KATANAview 前端架构与引导缺陷审计 (H1)

使用修订后的平衡括号/JSX 静态审计脚本（`01_audit_frontend_ia.py`）扫描 `XartLab/KATANAview` (`origin/main@37753e7544cc`)：

- **面板规模与分类熵**：`src/panels/` 共 **50 个子目录**（49 个业务目录 + 1 个基础设施 `kit/`），内置插件包 `src/panels/packs/` 实际注册导入 **48** 个面板目录。`catalog.ts`（精确解析 `export const CATALOG`）共含 **168 个叶入口**（53 类面板 + 115 个分析快捷入口；11 组，仅 3 个单例），平面 Hick-Hyman 熵达 **7.401 bits**。
- **严格重复面板族（剥离互补台账与共享库）**：经审稿修订，我们将 `orders`/`positions`/`accounts`/`journal`/`today`（5 个互补但碎片化的执行台账子视图）与 `ledger-tables/`（共享交易组件库）明确剥离出“严格重复”统计，其余业务面板仍检出 **5 大严格功能重复族、共 16 个严格重复目录**：

| 严格重复认知族 (Strict Family) | 严格重复面板目录 (Competing Mental Models) | 相邻关联目录 (Adjacent) | 严格重复数 | 结构与认知缺陷说明 |
|---|---|---|---:|---|
| Orderbook / Depth / DOM | dom, order-book, depth-chart, book-delta | heatmap, liquidity-stats | 4 | Four separate panels expose overlapping L2 orderbook/DOM/depth views instead of one unified multi-view depth container. |
| Trade Tape / Bid-Ask Prints / Price Ladder | tape, bid-ask-tape, all-prices, ticker-tape | limit-up-orders | 4 | Four overlapping trade-print stream panels duplicate real-time tape reading with separate filters. |
| Backtest / Run Center / Analysis | backtest, run-center, analysis | replay-trading | 3 | Backtest execution, run history, and evaluation analysis are split across three separate panels. |
| Screener / Script Screener / Watch Rules | screener, script-screener, cn-watch-rules | market-stats, multi-minute | 3 | Three separate scanning/screening surfaces fragment symbol discovery. |
| Risk Board / Loss Limits | risk-board, loss-limits | alerts, data-status, inbox | 2 | Account risk overview and daily loss-limit guardrails sit in separate panels. |

- **四层引导缺口与平铺属性网格**：
  - 平衡 JSX 扫描显示 `PanelState` 被 **43/49** 个面板引入，但仅 **24/49** 传入了 `actions=`；综合 `ConnectSuggestion` 与纯 JSX 空态按钮，全站仅 **24/49** 具备可操作空/错态 CTA，其余 **25/49（51.02%；以全 50 目录为分母为 50.0%）** 缺乏下一步引导。
  - 全站仅 **1/49** 个面板显式挂载 `FreshnessIndicator`；直接操作 `link-bus` 仅 **4/49** 个面板。
  - 平衡大括号 `FieldSpec` 提取器（强制校验 `hint <= fields` 与 `tip <= fields` 不变量）全站共解析出 **500 项设置字段**，其中仅 **20（4.0%）** 含行内 `hint` 引导、**207（41.4%）** 含悬停 `tip`。

| 面板目录 (`src/panels/`) | 平衡解析 `FieldSpec` (个) | 含行内 `hint` (个) | 含悬停 `tip` (个) | 无行内引导比例 (%) |
|---|---:|---:|---:|---:|
| `chart/` | 194 | 14 | 118 | 92.8% |
| `order-book/` | 49 | 1 | 0 | 98.0% |
| `dom/` | 42 | 0 | 13 | 100.0% |
| `heatmap/` | 25 | 0 | 17 | 100.0% |
| `journal/` | 24 | 0 | 1 | 100.0% |
| `tape/` | 22 | 0 | 19 | 100.0% |
| `watchlist/` | 20 | 1 | 7 | 95.0% |
| `analysis/` | 12 | 0 | 2 | 100.0% |
| `replay-trading/` | 10 | 0 | 6 | 100.0% |
| `script-screener/` | 10 | 0 | 0 | 100.0% |

- **高频视觉防闪烁、分化下单与无预算告警**：
  - 剥离 60 Hz `requestAnimationFrame` 后，9 个高频流面板仅 **2/9**（`chart, tape`）调用 `kit` 节流原语（其余 7 个：`all-prices, bid-ask-tape, book-delta, depth-chart, dom, heatmap, order-book`），且 **0/9** 存在显式 `>=200 ms` 感知驻留/死区中间件。
  - 剔除纯展示组件后，活跃下单提交文件分布在 **3 条独立路径**（`chart_trade_bar`、`panel_trading_hook`、`order_ticket_panel`），对应 **3 种不同确认签名**。
  - 告警系统预置 **70 个 `.mp3` 音频**，无会话级误报预算（`False`）与 4 级似然/AVI（`False`）。
- **H1 判决**：**`SUPPORTED`**（全部 4 项子标准在更严格口径下依然稳健通过）。

![Figure 1: KATANAview balanced-brace FieldSpec density and micro-guidance coverage across top panels (Panel A, 500 total fields across 49 feature directories) alongside the product-blind 5-bucket parity disposition across all 1,856 ATAS X and TradingView rows (Panel B).](assets/fig1-frontend-ia-and-parity-ablation.png)

---

## 4. 实验二：`[真实对齐表实证]` 产品盲审跨产品五桶消融 (H2)

采用修订后的**严格产品盲审**分类器（`02_cross_product_parity_ablation.py`：全词边界 `\b` 正则、仅匹配功能名+描述、不拼接章节标题、增设显式 `Q5_Unclassified_Ambiguous` 桶、落实真正保守敏感性模式）处理全部 **1,856 行**（ATAS X 1,023 + TradingView 833）：

| 产品盲审处置桶 | ATAS X 全部 主口径 (n=1,023) | ATAS X 全部 保守口径 (n=1,023) | ATAS X 高优订单流+工作区未完成 (n=312) | TradingView 全部 主口径 (n=833) |
|---|---:|---:|---:|---:|
| Q1: 保留领域深度 + 现代重构 | 371 (36.3%) | 361 (35.3%) | 114 (36.5%) | 174 (20.9%) |
| Q2: 吸收现代渐进画布交互 | 99 (9.7%) | 68 (6.6%) | 23 (7.4%) | 164 (19.7%) |
| Q3: 折叠至专家 L3 抽屉 | 311 (30.4%) | 144 (14.1%) | 66 (21.2%) | 330 (39.6%) |
| Q4: 拒绝历史桌面债 / 超范围 | 93 (9.1%) | 115 (11.2%) | 25 (8.0%) | 22 (2.6%) |
| Q5: 规则未命中 / 待人工裁定 | 149 (14.6%) | 335 (32.7%) | 84 (26.9%) | 143 (17.2%) |

- **H2 多口径稳健性检验**：
  1. **预注册目标子集（ATAS X 高优订单流与工作区：第 1、2、5–11 节，n=572，未完成 n=312）**：主口径与保守口径下 `Q1 + Q3` 占比均为 **57.69%**（远高于 `>=45%` 阈值）。
  2. **ATAS X 全量未完成行（n=605）**：主口径 `Q1 + Q3` = **72.73%**，真正保守口径（长尾指标无显式关键词不再落入 Q3，而显式划入 Q5）降至 **49.59%**，依然高于 45% 门槛。
  3. **2026-11-28 代码重判子集（n=641）**：未完成行 `Q1 + Q3` = **56.59%**。
- **结构对比结论**：在完全盲于产品身份的统一语义规则下，ATAS X 在 `Q1 深度引擎` 上占比 **36.3%**（371/1,023，高于 TradingView 的 20.9%），TradingView 在 `Q2 现代交互` 上占比 **19.7%**（164/833，高于 ATAS X 的 9.7%），且两个产品分别有 14.6% 与 17.2% 诚实落入 `Q5 待人工裁定`。所有 100 行分层随机审计样本已导出至 `parity_audit_sample_100.csv`。**H2 严格判定：`SUPPORTED`**。

---

## 5. 实验三：`[真实市场微结构激励]` + `[参数化神经认知敏感性仿真]` (H3–H6)

### 5.1 真实 Binance 四路微结构更新率与物理驻留上限 (`[真实市场微结构激励]`)
全部 4 份真实归档均严格使用当日 UTC 00:00–00:59（首 60 分钟）同日因果预热（零跨年未来泄漏），同步对比 **`M1_200ms`（最大 5.0 Hz）** 与 **`M1_400ms`（严格 2.5 Hz 更新上限）**：

| 真实行情流 (`[真实市场微结构激励]`) | 总成交笔数 | 峰值4h 原始 (Hz, >2.5Hz占比) | M1-200ms 5Hz顶 (Hz, >2.5Hz占比, 削减) | M1-400ms 2.5Hz严顶 (Hz, >2.5Hz占比, 削减) |
|---|---:|---:|---:|---:|
| BTCUSDT 平静日 (2025-12-01) | 3,019,996 | 61.06 Hz (100.0%) | 0.28 Hz (0.0%, -99.55%) | 0.27 Hz (**0.0%**, -99.57%) |
| BTCUSDT 闪崩日 (2024-08-05) | 6,088,369 | 114.92 Hz (100.0%) | 1.77 Hz (17.1%, -98.49%) | 1.35 Hz (**0.0%**, -98.76%) |
| DOGEUSDT 平静日 (2025-12-01) | 349,546 | 5.72 Hz (94.2%) | 0.46 Hz (0.4%, -92.62%) | 0.43 Hz (**0.0%**, -93.25%) |
| DOGEUSDT 闪崩日 (2024-08-05) | 961,397 | 14.56 Hz (100.0%) | 2.28 Hz (28.3%, -84.86%) | 1.62 Hz (**0.0%**, -88.69%) |

**关键物理发现**：`200 ms` 驻留仅对应 50% 占空比闪烁周期的 `2.5 Hz`，其单次状态刷新上限实为 `5.0 Hz`，因此在 2024-08-05 真实闪崩中仍有 **17.1%（BTC）** 与 **28.3%（DOGE）** 的峰值分钟突破 `2.5 Hz`；改用 **`400 ms` 严格驻留 + `2.0 bps` 死区** 后，全部 4 条真实流的 `>2.5 Hz` 超标分钟均精准归零（**0.0%**），同时削减 **88.69%–99.57%** 无效视觉闪烁。

### 5.2 零泄漏无标签因果告警对比与 H3 诚实证伪剖析
彻底清除初版 Oracle 标签泄漏与 0.90x 阈值镜像后，在独立客观尾部事件（`|1m ret| >= 50 bps` 或 `1m range >= 80 bps` 或 `后5m极值振幅 >= 150 bps`）上对比三类严格因果无标签控制器：

| 告警控制器（无标签、同日因果预热，BTCUSDT 2024-08-05 峰值4h；98尾部分钟 / 8次冲击事件） | 总触发 | 误报分钟 (FA) | 破20FA耗时 | 阳性预测值 PPV | 事件级召回率 | 分钟级召回率 |
|---|---:|---:|---:|---:|---:|---:|
| Naive Legacy（静态平静阈值，无冷却） | 144 | 63 | 49 min | 56.25% | 100.0% (8/8) | 82.65% |
| 5m Cooldown Baseline（静态阈值 + 5分钟冷却） | 42 | 20 | 234 min | 52.38% | 100.0% (8/8) | 22.45% |
| M6 Unlabeled Auditory（因果EWMA z-score + 无标签<=18响铃） | 7 | 0 | 未突破 | 100.00% | 75.0% (6/8) | 7.14% |
| M6 Visual+Auditory（含 Tier 2 静默视觉 AVI 徽章） | 16 | 1 | 未突破 | 93.75% | 75.0% (6/8) | 15.31% |

- **H3 严格判定：`FALSIFIED`（3/5 子标准通过）**，并揭示一条极具工程价值的**听觉告警不可能三角（Impossibility Trade-Off）**：
  - 在 BTCUSDT 2024-08-05 峰值 4 小时中，连续剧烈波动覆盖了 **98 个尾部冲击分钟**（聚为 8 次独立冲击波段）。
  - 静态传统告警产生 **63 次误报**（49 分钟破 20 FA）；简单 5 分钟冷却基线将误报降至 **20 次**（恰好踩上 Song & Wolfe 习惯化红线）；纯无标签因果 `M6` 听觉控制器严格守住 `<20` 上限并实现 **0 次误报、100.0% PPV、75.0%（6/8）冲击波段召回**（DOGEUSDT 同样实现 **0 次误报、100.0% PPV、50.0% 波段召回**）。
  - **但任何无标签 `<20` 次听觉预算系统在数学上都不可能对 98 个尾部分钟实现 `>=90%` 的分钟级召回**（最多仅能响铃 18 次，理论上界 `18/98 = 18.4%`）。因此，高密度交易终端必须放弃“每分钟逐条响铃”的旧范式，改为 **Tier 3/4 听觉仅按冲击波段起振发声（预算 `<=18` 次/4h）+ Tier 2 视觉 AVI 徽章持续展示完整尾部风险**。

![Figure 2: Real Binance update rates comparing raw aggTrades, M1 200ms (5 Hz ceiling), and M1 400ms (2.5 Hz strict Silva et al. ceiling) across all four calm and crash streams (Panel A), alongside leak-free unlabeled alerting performance on BTCUSDT 2024-08-05 crash comparing Naive Legacy, 5m Cooldown Baseline, and M6 Causal Unlabeled Auditory controller (Panel B).](assets/fig2-real-binance-stimulus-and-alerts.png)

### 5.3 参数化神经认知敏感性分析与工程落地盈亏平衡 (`[参数化神经认知敏感性仿真]`, H4)
本节明确作为**参数化机制敏感性模型**呈现（已引入 `P4` 的 14% 渐进披露可见性折损税、接入实测 `M1_400ms = 1.35 Hz` 与无标签 `M6 FA = 0`、统一 500h 老手过度学习自动化折扣、使用确定性 SHA-256 种子，$N=2,000$）：

| 交互范式 (`[参数化神经认知敏感性仿真, N=2,000]`) | 综合认知风险 CERI (0-1) | 信息吞吐指数 EIT_idx (units/s) | 平均延迟 (s) | 视觉误差 | 切错误差 | 告警漏报 | 引导滑错 | 应激滑错 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| P1: ATAS Legacy（含500h老手技能自动化） | 0.2128 [0.2064, 0.2196] | 2.490 [2.466, 2.514] | 3.752 | 0.3625 | 0.2206 | 0.1629 | 0.2116 | 0.0857 |
| P2: TradingView Modern（现代渐进画布） | 0.0492 [0.0466, 0.0520] | 3.131 [3.085, 3.180] | 1.700 | 0.0389 | 0.0324 | 0.0386 | 0.0586 | 0.0799 |
| P3: KATANAview As-Is（实验一源码基线） | 0.1856 [0.1795, 0.1922] | 2.443 [2.417, 2.468] | 3.301 | 0.3316 | 0.1705 | 0.1629 | 0.1596 | 0.0857 |
| P4: LNEP Full（100% 目标实现） | 0.0336 [0.0321, 0.0352] | 6.403 [6.222, 6.592] | 1.451 | 0.0373 | 0.0229 | 0.0174 | 0.0424 | 0.0477 |

**悲观工程实现度敏感性扫描（Break-Even Sensitivity）**：考虑到真实研发往往只能实现理想规范的部分效果，我们在 `100% / 70% / 50% / 35%` 四个工程落地实现度下检验优势边界：

| LNEP 工程落地实现度 (`realization_efficiency`) | P4 CERI | 较 P3 CERI 降幅 (%) | 较 P1 CERI 降幅 (%) | 较 P2 EIT_idx 增幅 (%) | 是否同时通过 H4 双阈值 |
|---|---:|---:|---:|---:|---|
| 100%（理想完全落地） | 0.0336 | -81.92% | -84.23% | +104.46% | 是 (PASS) |
| 70%（现实工程落地） | 0.0790 | -57.42% | -62.86% | +45.22% | 是 (PASS) |
| 50%（半程部分落地） | 0.1118 | -39.78% | -47.47% | +20.56% | 否 (FAIL) |
| 35%（悲观低实现度） | 0.1349 | -27.32% | -36.61% | +6.57% | 否 (FAIL) |

- **H4 敏感性结论**：在理想（100%）与现实工程（70%）实现度下，`P4_LNEP` 均同时满足 H4 的双目标阈值（CERI 降 `>=30%` 且 `EIT_idx` 升 `>=25%`）；当实现度跌至 50% 时，`EIT_idx` 增益降至 `+20.56%` 触发失败，定位出 **~55% 的工程落地盈亏平衡线**。此外，500 组 Dirichlet 随机汇总权重仅验证 CERI 排序不依赖人工汇总权重（较 P3 降幅区间 `[59.9%, 88.4%]`，不作为反循环证据）。

### 5.4 六大机制严格正交 LOMO 消融（全 6 场景、绝对风险增量排序，H5）
消除 `M3`/`M4` 共享旋钮串扰后，在全部 6 个场景汇总口径下按**绝对 $\Delta\text{CERI}$** 排序如下（不再以近零分母的四位数相对百分比作为主依据）：

| 正交消融机制 (`P4 - Mi`, 全 6 场景汇总) | 绝对全局风险增量 $\Delta\text{CERI}$ (95% CI) | 相对 CERI 恶化 (%) | 主靶点绝对增量 | 主靶点相对变化 (%) | H5 判定 |
|---|---:|---:|---:|---:|---|
| **M1** (`visual_err`) | **+0.0647 (95% CI [0.0604, 0.0696])** | +193.05% | +0.2943 | +789.3% | `SUPPORTED (>=10%)` |
| **M6** (`alarm_err`) | **+0.0262 (95% CI [0.0237, 0.0285])** | +78.05% | +0.1454 | +836.3% | `SUPPORTED (>=10%)` |
| **M5** (`guidance_err`) | **+0.0211 (95% CI [0.0196, 0.0226])** | +62.88% | +0.1172 | +276.2% | `SUPPORTED (>=10%)` |
| **M4** (`swap_err`) | **+0.0169 (95% CI [0.0157, 0.0181])** | +50.35% | +0.0768 | +338.9% | `SUPPORTED (>=10%)` |
| **M2** (`latency_s`) | **+0.0133 (95% CI [0.0119, 0.0145])** | +39.59% | +0.5680 | +39.2% | `SUPPORTED (>=10%)` |
| **M3** (`stress_exec_err`) | **+0.0084 (95% CI [0.0069, 0.0099])** | +24.97% | +0.0379 | +79.3% | `SUPPORTED (>=10%)` |

![Figure 3: Stylized neuro-cognitive Pareto frontier including the pessimistic engineering realization sweep (100%, 70%, 50%, 35%) between P3 and P4 (Panel A, N=2,000 MC draws) and strictly orthogonal Leave-One-Mechanism-Out (LOMO) absolute Delta-CERI degradation across all 6 trading scenarios (Panel B).](assets/fig3-paradigm-pareto-and-lomo-ablation.png)

### 5.5 六场景风险矩阵与一致的 500h 老手冷切换边界 (`H6 SUPPORTED`)

| 交易场景 (`[参数化神经认知敏感性仿真]`) | P1 CERI | P2 CERI | P3 CERI | P4 CERI | P4 较 P3 绝对降幅 | P4 EIT_idx | P2 EIT_idx |
|---|---:|---:|---:|---:|---:|---:|---:|
| S1: 平静首启与数据源引导 | 0.1617 | 0.0288 | 0.1343 | **0.0248** | -0.1096 | **5.48** | 2.68 |
| S2: 平静高频 DOM 剥头皮 | 0.1309 | 0.0217 | 0.1132 | **0.0198** | -0.0934 | **6.80** | 3.47 |
| S3: 多面板回测/台账交叉复盘 | 0.1759 | 0.0319 | 0.1507 | **0.0255** | -0.1252 | **6.35** | 3.12 |
| S4: 2024-08-05 闪崩视觉与告警风暴 | 0.2551 | 0.0635 | 0.2286 | **0.0387** | -0.1899 | **7.15** | 3.48 |
| S5: 急性回撤风控平仓 vs 逆势加仓 | 0.2864 | 0.0830 | 0.2555 | **0.0494** | -0.2061 | **6.86** | 3.29 |
| S6: 断流/陈旧行情检测与安全恢复 | 0.2668 | 0.0662 | 0.2316 | **0.0433** | -0.1883 | **5.76** | 2.75 |

- **H6 边界验证（S2 冷静 DOM 剥头皮，500h ATAS 专家）**：
  - 在统一应用过度学习自动化折扣后，500h ATAS 专家操作熟悉旧盘 `P1` 的稳态延迟为 **1.460 s (95% CI [1.450, 1.470] s)**；
  - 首日冷切换至 `P4_LNEP` 的延迟升至 **1.839 s (95% CI [1.711, 1.971] s)**，较旧盘 **`P1` 实际变慢 25.96%**；
  - 若关闭 `M2` 空间排练，即使在稳态下 `P4 - M2`（**1.759 s**）仍较旧盘 **`P1` 慢 20.45%**；
  - 唯有完成 `M2` FastTap 空间地标排练后，`P4_LNEP` 稳态延迟才降至 **1.288 s**（较 `P1` 快 **+11.75%**）；
  - 首日相对稳态的 **+43.03%** 总延迟惩罚可精确拆解为：**+21.05% Windhager 熟悉度冷切换成本** 与 **+18.16% 未习得空间排练差额**。**H6 判决：`SUPPORTED`**。

![Figure 4: Scenario-by-paradigm stylized CERI matrix across all six trading scenarios (Panel A) and consistent overlearned ATAS expert (500h+) switching-cost latency trajectory in calm DOM scalping S2 confirming Day-1 regression (-26.0% vs P1) and M2 spatial-rehearsal recovery (Panel B).](assets/fig4-scenario-heatmap-and-expert-boundary.png)

---

## 6. 局限性、认识论边界与真人实验验证方案

1. **参数化仿真不可替代真人实证（核心红线）**：实验三 B–D 的 CERI、`EIT_idx` 与延迟均属 `[参数化神经认知敏感性仿真]`，且包含跨领域文献迁移假设（如 Chakraborty 2024 空间导航与 Gutwin 2014 平板 FastTap 已做保守下界折减，但仍缺桌面金融交易直接实测）。推广前必须执行 **$N=36$（18 新手 + 18 名 $\ge 2$ 年订单流交易员）被试内平衡交叉真人实验**，在 KATANAview 2024-08-05 闪崩回放中采集眼动注视熵、皮肤电/HF HRV、NASA-TLX 与真实误下单率。
2. **静态审计与规则分类边界**：实验一平衡括号扫描虽已修复 `=>` 截断、注释误扫与 `tip > fields` 失真，仍无法捕捉运行时动态注入的节流或深层高阶组件 CTA；实验二产品盲审规则在 1,856 行中保留了 14.6%–17.2% 的 `Q5_Unclassified_Ambiguous`，且如 `Icebergs Tracker` 等中文描述含桌面窗体关键词的条目需人工复核（详见已导出的 100 行审计样本 `parity_audit_sample_100.csv`）；此外对齐表部分章节存在审计滞后，工单排期前需对照最新 `main` 复核。
3. **跨市场微结构边界**：实验三 A 仅检验了 Binance 加密永续（BTCUSDT、DOGEUSDT）；A 股 3 秒快照与期货/期权盘口到达分布不同，LNEP 死区中间件应按资产类别提供自适应默认档位。

---

## 7. 独立对抗审稿意见与逐条答复 (Adversarial Peer Review & Rebuttal)

### 7.1 独立对抗审稿人初审裁决摘要（`Adversarial UX Research Reviewer`）

初稿完成后，本研究派发完全独立的只读对抗审稿子代理逐行审查 `preregistration.md`、`ux-paradigm-ablation-2027-01.md`、全部实验脚本（`01–03*.py`）及 JSON/CSV 原始结果。初审裁决为 **`Major Revision Required`（大修）**，共指出 **6 项致命/重大缺陷（M1–M6）** 与 **8 项次要意见（m1–m8）**。所有缺陷均在终稿中通过代码级重写与重跑逐一闭环修复，不保留任何未决致命问题。

### 7.2 重大缺陷（M1–M6）逐条审稿意见与代码级答复

| 编号 | 对抗审稿核心批评 | 代码级修订与重跑验证结果 |
|---|---|---|
| **M1 [FATAL]** | 初版 `03_neuro_ux_ablation_sim.py` 的 `M6` 告警器存在三大致命漏洞：（1）在线预算循环中写入 `if not true_tail[i]: session_fa_used += 1`，直接偷看离线真值标签（Oracle Leakage）；（2）绝对阈值 `45/72/7.2x` 与真值定义 `50/80/8.0x` 呈 90% 镜像耦合；（3）用 `2025-12-01`（16 个月之后）中位数归一化 `2024-08-05` 闪崩流，且 `min_range_bps[:30]` 存在前视回退。 | **彻底重写 `analyze_aggtrades_zip()`**：（1）完全删除 `true_tail` 预算读取，改为**严格无标签听觉上限**（`unlabeled_chimes_emitted < 18` + 4 分钟冷却），且增加“5 分钟冷却基线”做公平工程对照；（2）删除全部镜像绝对阈值，改用**纯无监督因果滚动 EWMA z-score** 复合惊喜度；（3）强制每一交易日仅使用当日首 60 分钟（UTC 00:00–00:59）同日因果预热，彻底清除跨年未来泄漏。重跑后 BTCUSDT 闪崩 4h 实测 `M6` 听觉误报 **0 次**（PPV 100.0%，事件级召回 75.0%，分钟级召回 7.14%），**H3 诚实维持 `FALSIFIED`**，并由此揭示“持续 98 分钟闪崩中，无标签 `<20` 听觉预算与 `>=90%` 分钟级召回存在数学互斥，必须按事件起振发声 + 视觉 AVI 常驻解耦”。 |
| **M2 [MAJOR]** | 实验三 B/C 存在结构性循环论证：`P4` 全维度手填最优且无代价获得 `11.4 bits` 分子与 `8.0` 控件分母（导致 `+150% EIT` 同义反复）；Dirichlet 权重检验不能检验输入假设循环；近零分母造出 `+1038%`/`+1560%` 夸张 LOMO 百分比；`confirm_divergence` 同时被 `M3` 和 `M4` 切换破坏正交性；LOMO 仅挑峰值单场景评主靶点。 | **全面降级定位并重构模拟器**：（1）将实验三 B/C 明确降级定性为 **`[参数化神经认知敏感性仿真]`**（而非“实证效应量”）；（2）为 `P4` 引入 **14% 渐进披露可见性折损税**（`disclosure_visibility_tax`），将 `EIT` 明确改标为无量纲领域信息吞吐指数 `EIT_idx`（删除误导性 `bits/s` 物理单位）；（3）新增 **工程落地实现度悲观扫描（100% / 70% / 50% / 35%）**，定位优势盈亏平衡点在 **~55% 实现度**；（4）剥离 `M3`（仅控制 `anti_reflection_guard`）与 `M4`（控制 `dup_interference_idx + confirm_divergence`）的共享旋钮实现严格正交；（5）LOMO 全部改在**全部 6 个场景**上评估，并以**绝对风险差 $\Delta\text{CERI}$** 作为主排序指标，彻底消除近零分母放大失真。 |
| **M3 [MAJOR]** | 初版 `02_cross_product_parity_ablation.py` 存在产品不对称默认回退（ATAS 默认回退 Q1/Q3、TV 默认回退 Q2）、短词 `sma`/`ema`/`rsi`/`bar`/`line`/`dom`/`sms` 缺少 `\b` 词边界、拼接 `row['section']` 导致 Q2 短路、`Icebergs Tracker` 被误杀进 Q4、`RSS Reader`/`Traders Talk` 滑入 Q3，以及 `conservative` 模式代码空转（92.73% vs 92.73%）。 | **彻底重写为产品盲审（Product-Blind）分类器**：（1）所有正则补全严格 `\b` 词边界，停止拼接章节标题，仅匹配功能名与中文描述；（2）删除全部基于 `product` 的不对称默认分支，引入显式第 5 桶 **`Q5_Unclassified_Ambiguous`**；（3）真正落实 `conservative` 模式（无显式关键词命中即落入 `Q5`，`等后端` 划入 `Q4`），使 ATAS 未完成行 `Q1+Q3` 占比在主口径（72.73%）与保守口径（49.59%）间产生真实分化；（4）新增预注册指定的 **ATAS X 高优订单流与工作区子集**（第 1、2、5–11 节，n=572，未完成 n=312，主/保守口径均达 **57.69% >= 45%**）；（5）修复 `Options Strategy Analyzer`/`RSS Reader`/`Traders Talk`/`Indicators window (standalone)` 误分，并导出 100 行分层随机抽样表 `parity_audit_sample_100.csv` 供透明核验（注：`Icebergs Tracker` 行中文描述显式含独立桌面窗口/外置特征词，故在产品盲审规则下仍触发 Q4，我们在局限性中诚实保留这一规则边界而非特判硬改）。 |
| **M4 [MAJOR]** | 将 `200 ms` 驻留误当成 `2.5 Hz` 上限（实际 $1/0.200\text{s} = 5.0\text{ Hz}$，严格 $2.5\text{ Hz}$ 上限需 $400\text{ ms}$）；表 5.1 隐瞒了 `M1_200ms` 仍有 `17.1%`（BTC）和 `28.3%`（DOGE）分钟超 `2.5 Hz`；实验三 B 用 `0.15` 魔法常数而未接入三 A 实测频率。 | **修正物理定义并全量披露**：在 `03_neuro_ux_ablation_sim.py` 中同时实测 **`M1_200ms`（5.0 Hz 硬顶 / 2.5 Hz 50% 占空比周期）** 与 **`M1_400ms`（2.5 Hz 严格更新上限）**，在表 5.1 完整列出全部 4 条真实流（含 `DOGEUSDT_calm_2025_12_01`）及 `>2.5 Hz` 超标分钟占比（`M1_400ms` 严格达成 **0.0%**），并将实测 `mean_m1_400ms_hz = 1.35 Hz` 直接接入实验三 B（删除 `0.15` 魔法常数）。 |
| **M5 [MAJOR]** | 实验一 `registry_imported_panel_dirs = 3` 失效；`[^>]{0,400}` 遇到 JSX `=>` 提前截断且 `has_local_empty_cta` 误扫注释/`console.error`；`trades-liquidations` 出现 7 字段 8 tip（114%）；`requestAnimationFrame`（60 Hz）被错算为视觉节流；`ledger-tables` 与互补台账目录被打包进“严格重复”。 | **全面升级为平衡括号扫描器**：（1）改为扫描 `src/panels/packs/` 真实插件注册目录（实测 **48 个面板目录**）；（2）实现平衡 `{}`/`<>` JSX 标签扫描器精确解析 `<PanelState actions={...}>` 并先剥离注释与 `console.*`，实测缺乏可操作引导为 **25/49（51.02%，全 50 目录口径为 50.0%）**；（3）实现平衡大括号 `FieldSpec` 对象提取器，强制在对象内部统计 `hint`/`tip` 并断言 `hint <= fields` 与 `tip <= fields`（实测 **500 字段 / 20 hint (4.0%) / 207 tip (41.4%)**）；（4）剔除 `requestAnimationFrame`，区分 `kit` 节流（**2/9**）与 `>=200ms` 感知死区（**0/9**）；（5）明确区分 **5 大严格重复族（16 个严格重复目录）** 与 **5 个互补碎片化台账子视图 + `ledger-tables/` 共享库**，并将下单路径审计严格限定在活跃提交文件（**3 条活跃路径、3 种不同确认签名**）。 |
| **M6 [MAJOR]** | 第 5.3 节与第 8 节路线图把仿真数字包装成“实证依据”；对 500h 老手在 H4 与 H6 采用双重标准；将 Zickerick (2020) 的 EEG theta Cohen's $d_z = 0.98$ 直接乘进概率与秒数；跨模态迁移（地理导航、平板触摸）缺乏折减说明。 | **统一模型与认识论口径**：（1）第 5.3 节与第 8 节路线图严格拆分为`[真实源码/行情实测依据]`与`[参数化仿真敏感性预测]`两类口径，删除所有仿真“实证依据”表述；（2）在 **H4 与 H6 中统一启用** 500h ATAS 专家在冷静高重复技能任务中的过度学习自动化折扣，同步重跑后 `P1_overlearned = 1.460 s`，`P4 Session 1 = 1.839 s`（比 P1 **慢 25.96%**），`P4 - M2 = 1.759 s`（比 P1 **慢 20.45%**），**H6 转为自然成立（`SUPPORTED`）**，不再存在双重标准；（3）移除 EEG $d_z$ 误用，改用基于 Wilson (2018) 行为干扰文献的换位错选斜率 `U(0.14, 0.28)`，并对 Chakraborty (2024) 与 Gutwin (2014) 参数显式实施跨领域保守折减与局限披露。 |

### 7.3 次要意见（m1–m8）闭环清单

- **m1（RNG 可复现性）**：已将 Python 随机 `hash()` 替换为确定性 `hashlib.sha256` 派生种子，跨进程重复运行位级一致。
- **m2（参考文献核验与清理）**：已逐篇核验所有参考文献——（1）删除未被正文引用且非核心或 DOI 存疑条目（移除了 `Aziz 2025`、`Rozario 2025` 非标准 DOI 及 `Parr & Friston 2017` 期刊混写项，改用经精确核验的 `Perrault et al. 2015`、`Kanai et al. 2015`、`Bowman et al. 2013`）；（2）确保正文中明确引用保留的每一篇文献（含 `Herbert 2018`、`Rosenholtz et al. 2007`、`Sprague et al. 2018`、`Zhong et al. 2024`、`Priya 2026`），零孤儿参考文献；（3）明确将 `Kalpadakis-Smith et al. (2021)`、`Xie et al. (2018)`、`Zickerick et al. (2020)` 标注为 `bioRxiv preprint`。
- **m3 / m4（JSON 键名与注释一致）**：权重敏感性改用显式字典 `{min, median, max}`；更新全部函数 docstring 与实现逐字一致。
- **m5 / m7（偏移量与分母口径）**：`parse_catalog` 改用精确锚点 `export const CATALOG:`；同时报告 `n=49`（业务面板）与 `n=50`（含 `kit/` 全子目录）两个分母口径。
- **m6 / m8（切换成本拆解与全表齐备）**：将 H6 的 `+43.03%` 首日相对延迟显式拆解为 **熟悉度冷切换成本（`+21.05%`）** 与 **未习得 FastTap 空间排练差额（`+18.16%`）**；表 5.1 补全 `DOGEUSDT_calm_2025_12_01` 与全部超标率列。

---

## 8. 产品改造路线图（按实证缺陷与敏感性预期 ROI 排序，严分证据层级）

本路线图**不修改任何产品源码**，严格区分 **`[真实源码/行情实测依据]`** 与 **`[参数化仿真敏感性预测]`**，按优先级排序衔接既有工单（`#2439` / `#2446` / `#2447` / `#3945`–`#3951`）：

| 优先级 | 对应机制 | 改造目标界面与目录 | 真实源码/行情实测依据 `[实测]` | 敏感性模型预期方向 `[仿真预测，待真人核验]` | 工程验收标准 (DoD) |
|---|---|---|---|---|---|
| **P0-1** | **`M1` M/P 通路解耦与 400ms 严顶死区** | `src/panels/dom/`、`heatmap/`、`bid-ask-tape/`、`all-prices/`、`book-delta/`、`depth-chart/`、`tape/` | 实测 **0/9** 高频面板具 `>=200ms` 死区（7/9 无 `kit` 节流）；真实 2024-08-05 BTC/DOGE 闪崩 **100.0%** 分钟超 2.5 Hz，**`M1_400ms + 2.0bps`** 将超标率压至 **0.0%**、削减 **88.7%–98.8%** 无效闪烁 | LOMO 排序第 1（撤除致全局 $\Delta\text{CERI}=+0.0647$），预计最显著缓解高频看盘视觉拥挤 | 1. 9/9 高频面板统一接入可配置驻留/死区中间件（默认 400ms/2bps，L3 保留原始 60fps 开关）；2. 压测确认关键数字刷新严格 $\le 2.5\text{ Hz}$；3. 移除 1px 内框线并沿用课题 F 48.2° CVD 安全色板 |
| **P0-2** | **`M6` 无标签听觉预算 + 视觉 AVI 解耦告警** | `src/panels/alerts/`、`src/shell/alerts/`、`src/panels/kit/alert-sound.ts` | 实测预置 **70 个音频**却零会话预算与 AVI；真实 BTC 闪崩 4h 静态触发 **63 FA**、5m 冷却仍 **20 FA**，而无标签因果 `M6` 听觉实现 **0 FA / 100% PPV / 75% 波段召回** | LOMO 排序第 2（$\Delta\text{CERI}=+0.0262$），预计大幅降低闪崩期“狼来了”关音漏报 | 1. 严格实施通道解耦：Tier 3/4 听觉仅按波段起振发声且单 4h 会话硬顶 `<=18` 次，超额自动降级静默视觉 AVI 徽章；2. 告警卡强制展示因果惊喜度与历史 PPV；3. 用 2024-08-05 真实回放作 CI 回归测试 |
| **P0-3** | **`M5` 四层前向引导与数据新鲜度守卫** | `src/panels/kit/PanelState.tsx`、`FreshnessIndicator`、`src/shell/onboarding/`、全部 25 个缺 CTA 面板 | 实测 **25/49（51.0%）** 面板缺可操作空/错态 CTA，仅 **1/49** 挂载 `FreshnessIndicator`，500 项 `FieldSpec` 仅 **4.0%（20/500）** 有行内 `hint` | LOMO 排序第 3（$\Delta\text{CERI}=+0.0211$），预计显著减少首启迷失与断流盲单 | 1. 新增静态单测强制每个注册面板空/错态携带 `(State -> Why -> Single Next CTA)`；2. 断流超 3s 自动顶栏渲染 `FreshnessIndicator` 并锁止市价单；3. 高频设置项行内 `hint` 覆盖率升至 `>=80%` |
| **P1-4** | **`M4` 规范空间锚点与统一下单门控** | `src/panels/catalog.ts`、5 大严格重复族（16 目录）、5 个碎片化台账面板、3 条活跃下单路径 | 实测 `catalog.ts` 达 **168 叶入口（7.40 bits）**，存在 **5 严格重复族（16 目录）** + 5 个独立台账面板与 **3 种不同确认签名** | LOMO 排序第 4（$\Delta\text{CERI}=+0.0169$），预计压低跨面板中断换位错选 | 1. 目录收敛为规范多视角容器（深度/逐笔/回测运行/执行台账），旧面板转为容器内 L2 视角标签；2. 全容器接入统一 `link-bus`；3. 3 条活跃下单路径收敛至单一 `confirm-rule.ts` + `OrderConfirmDialog` |
| **P1-5** | **`M2` SRK 三层披露 + ATAS 老手迁移预设** | `src/panels/chart/`、`order-book/`、`dom/`、`kit/SettingsDock.tsx`、`src/workspace/templates/` | 实测单面板平铺设置项高达 42–125 项（全站 500 项），ATAS 高优未完成行 **57.7%** 属 Q1/Q3 应以三层重构替代旧桌面壳 | LOMO 排序第 5（$\Delta\text{CERI}=+0.0133$）；H6 预警 500h 老手首日慢 **26.0%**，必须配空间排练与专家预设 | 1. 任意面板 L1 默认仅呈 $\le 4$ 核心语义块与 $\le 6$ 控件，其余折叠至 L2 浮层与 L3 抽屉；2. 固定 FastTap 空间地标跨会话不变；3. 内置 `LNEP 默认` 与 `ATAS 老手热键/高密度迁移` 双工作区预设 |
| **P2-6** | **`M3` 应激压扩与反反射确认护栏** | `src/shell/AccountSummary.tsx`、`src/panels/kit/confirm-rule.ts`、`src/shell/GlobalEstop.tsx` | 实测当前零波动率/回撤自适应界面压扩机制，且止损外移/亏损加仓与一键减仓共用静态确认门槛 | LOMO 排序第 6（$\Delta\text{CERI}=+0.0084$，但在 S5 急性回撤场景靶向降滑错），需重点在真人回放试验中验证 | 1. 波动率 `>=3x` 或账户急剧回撤时提供一键/自动“冷静风控态”（柔化浮动 PnL 视觉闪烁、置顶 1-click 减仓/平仓）；2. `confirm-rule.ts` 对增险单叠加最大潜在亏损预览摩擦而对减险单零阻滞 |

---

## 9. 参考文献（全部经正文引用并核验真实 DOI / 官方链接）

1. Atılgan, N., Yu, S. M., & He, S. (2020). Visual crowding in the parvocellular and magnocellular visual pathways. *Journal of Vision*, 20(8), 6. https://doi.org/10.1167/jov.20.8.6
2. Borsboom, C., et al. (2021). Short-term price salience and retail investor trading decisions. *Journal of Banking & Finance*, 133, 106351. https://doi.org/10.1016/j.jbankfin.2021.106351
3. Bowman, H., Filetti, M., Wyble, B., & Olivers, C. (2013). Attention is more than prediction precision. *Behavioral and Brain Sciences*, 36(3), 206–208. https://doi.org/10.1017/s0140525x12002324
4. Chakraborty, S., Kiefer, P., & Raubal, M. (2024). The influence of time pressure and cognitive load on spatial decision-making accuracy. *International Journal of Geographical Information Science*. https://doi.org/10.1080/13658816.2024.2348747
5. Cowan, N. (2010). The magical mystery four: How is working memory capacity limited, and why? *Current Directions in Psychological Science*, 19(1), 51–57. https://doi.org/10.1177/0963721409359277
6. Cueva, C., Roberts, R. E., Spencer, T., Rani, N., Tempest, M., Tobler, P. N., Herbert, J., & Rustichini, A. (2015). Cortisol and testosterone increase financial risk taking and may destabilize markets. *Scientific Reports*, 5, 11206. https://doi.org/10.1038/srep11206
7. Delaney, L., Fink, G., & Harmon, C. P. (2014). Effects of stress on economic decision-making: Evidence from laboratory experiments. *SSRN Electronic Journal*. https://doi.org/10.2139/ssrn.2420705
8. Fenton-O'Creevy, M., Lins, J. T., Vohra, S., Richards, D. W., Davies, G., & Schaaff, K. (2012). Emotion regulation and trader expertise: Heart rate variability on the trading floor. *Journal of Neuroscience, Psychology, and Economics*, 5(4), 227–237. https://doi.org/10.1037/a0030364
9. Goguey, A., et al. (2019). Improving novice-to-expert transitions in graphical user interfaces. *Proceedings of IHM 2019*. https://doi.org/10.1145/3366550.3372247
10. Gutwin, C., Cockburn, A., Scarr, J., Malacria, S., & Olson, S. C. (2014). Faster command selection on tablets with FastTap. *Proceedings of CHI '14*, 2617–2626. https://doi.org/10.1145/2556288.2557136
11. Ham, D.-H. (2012). Ecological interface design: Theoretical foundations and display ergonomics. *Journal of the Korea Safety Management and Science*, 14(4), 239–248. https://doi.org/10.12812/ksms.2012.14.4.239
12. Herbert, J. (2018). Testosterone, cortisol and financial risk-taking. *Frontiers in Behavioral Neuroscience*, 12, 101. https://doi.org/10.3389/fnbeh.2018.00101
13. Kalpadakis-Smith, A. V., Tailor, V. K., Dahlmann-Noor, A. H., & Greenwood, J. A. (2021). Crowding changes appearance systematically in peripheral, amblyopic, and developing vision. *bioRxiv preprint*. https://doi.org/10.1101/2021.11.30.470647
14. Kanai, R., Komura, Y., Shipp, S., & Friston, K. (2015). Cerebral hierarchies: Predictive processing, precision and the pulvinar. *Philosophical Transactions of the Royal Society B*, 370(1668), 20140169. https://doi.org/10.1098/rstb.2014.0169
15. Kok, A. (2022). Cognitive control, motivation and fatigue: A cognitive neuroscience perspective. *Brain and Cognition*, 160, 105880. https://doi.org/10.1016/j.bandc.2022.105880
16. Kusev, P., Purser, H., Heilman, R., Cooke, A. J., Van Schaik, P., Baranova, V., Martin, R., & Ayton, P. (2017). Understanding risky behavior: The influence of cognitive, emotional and hormonal factors on decision-making under risk. *Frontiers in Psychology*, 8, 102. https://doi.org/10.3389/fpsyg.2017.00102
17. Lloyd, R. (2005). Attention on maps and spatial blink. *Cartographic Perspectives*, (52), 28–57. https://doi.org/10.14714/cp52.377
18. Mairena, A., Gutwin, C., & Cockburn, A. (2021). Which emphasis technique to use? Perception of emphasis techniques with varying distractors, backgrounds, and visualization types. *Information Visualization*, 21(2), 95–129. https://doi.org/10.1177/14738716211045354
19. Manzey, D., Gérard, N., & Wiczorek, R. (2014). Decision-making and response strategies in interaction with alarms: The impact of alarm reliability, availability of alarm validity information and workload. *Ergonomics*, 57(12), 1833–1855. https://doi.org/10.14279/depositonce-8628
20. Molina, G., et al. (2024). Acute stress and autonomic nervous system dominance in financial decision-making. *Innovar*, 34(94). https://doi.org/10.15446/innovar.v34n94.116813
21. Nassar, M. R., Helmers, J. C., & Frank, M. J. (2018). Chunking as a rational strategy for lossy data compression in visual working memory. *Psychological Review*, 125(4), 486–511. https://doi.org/10.1037/rev0000101
22. Norris, D., Kalm, K., & Hall, J. (2020). Chunking and redintegration in verbal short-term memory. *Journal of Experimental Psychology: Learning, Memory, and Cognition*, 46(5), 872–893. https://doi.org/10.1037/xlm0000762
23. Oberauer, K., & Kliegl, R. (2006). A formal model of capacity limits in working memory. *Journal of Memory and Language*, 55(4), 601–626. https://doi.org/10.1016/j.jml.2006.08.009
24. Oberauer, K., Farrell, S., Jarrold, C., & Lewandowsky, S. (2016). What limits working memory capacity? *Psychological Bulletin*, 142(7), 758–799. https://doi.org/10.1037/bul0000046
25. Perrault, S. T., Lecolinet, E., Bourse, Y. P., Zhao, S., & Guiard, Y. (2015). Physical loci: Leveraging spatial, object and semantic memory for command selection. *Proceedings of CHI '15*, 299–308. https://doi.org/10.1145/2702123.2702126
26. Priya, S. (2026). Cognitive load optimization in enterprise analytics dashboards. *IJCESEN*. https://doi.org/10.22399/ijcesen.5261
27. Putkonen, A., et al. (2025). Visual search in graphical user interfaces: Guess-Scan-Confirm dynamics. *International Journal of Human-Computer Studies*, 198, 103483. https://doi.org/10.1016/j.ijhcs.2025.103483
28. Rosenholtz, R., Li, Y., & Nakano, L. (2007). Measuring visual clutter. *Journal of Vision*, 7(2), 17. https://doi.org/10.1167/7.2.17
29. Schrepp, M., Otten, R., Blum, K., & Thomaschewski, J. (2021). What causes the dependency between perceived aesthetics and perceived usability? *International Journal of Interactive Multimedia and Artificial Intelligence*, 6(6), 78–85. https://doi.org/10.9781/ijimai.2020.12.005
30. Silva, A. (2019). *Decision-ladder and GEMS analysis of human-interface use errors*. University of Minho Repository. https://repositorium.uminho.pt/handle/1822/66809
31. Silva, A. E., et al. (2023). Temporal crowding and forward masking dynamics in rapid visual streams. *Journal of Vision*, 23(10), 18. https://doi.org/10.1167/jov.23.10.18
32. Singh, R., Xu, M., Wang, Y., Hong, P., Ghassemi, M., & Lo, A. W. (2022). Psychophysiological responses of professional traders to real-time PnL fluctuations. *PLoS ONE*, 17(6), e0269752. https://doi.org/10.1371/journal.pone.0269752
33. Song, J., & Wolfe, J. M. (2026). False-alarm thresholds and auditory warning habituation. *Cognitive Research: Principles and Implications*. https://doi.org/10.1186/s41235-026-00718-w
34. Sprague, T. C., Itthipuripat, S., Vo, V. A., & Serences, J. T. (2018). Dissociable signatures of visual salience and behavioral relevance across attentional priority maps in human cortex. *Journal of Neurophysiology*, 119(6), 2153–2165. https://doi.org/10.1152/jn.00059.2018
35. van Paassen, M. M., Borst, C., Ellerbroek, J., Mulder, M., & Flach, J. M. (2018). Ecological interface design: Representation and observability constraints. *IEEE Transactions on Human-Machine Systems*, 48(5), 431–444. https://doi.org/10.1109/thms.2018.2860601
36. Vicente, K. J., & Rasmussen, J. (1992). Ecological interface design: Theoretical foundations. *IEEE Transactions on Systems, Man, and Cybernetics*, 22(4), 589–606. https://doi.org/10.1109/21.156574
37. Wilson, M. D., Farrell, S., Visser, T. A. W., & Loft, S. (2018). Remembering to execute deferred tasks in simulated air traffic control: The impact of interruptions and display similarity. *Journal of Experimental Psychology: Applied*, 24(3), 360–379. https://doi.org/10.1037/xap0000171
38. Windhager, F., et al. (2024). Complexity versus freedom in interactive visual interfaces. *IEEE BELIV / arXiv*. https://doi.org/10.48550/arxiv.2409.07465
39. Xie, Y., Page, L., Granger, D. A., & Coates, J. M. (2018). Cortisol shifts financial risk preferences on the trading floor. *bioRxiv preprint*. https://doi.org/10.1101/473157
40. Zhong, W., Katkov, M., & Tsodyks, M. (2024). Synaptic augmentation theory of sequential working memory chunking. *eLife*, 13, RP109538. https://doi.org/10.7554/elife.109538
41. Zickerick, B., Thönes, S., Wascher, E., & Schneider, D. (2020). Interrupting working memory: Effects on frontal theta and spatial context binding. *bioRxiv preprint*. https://doi.org/10.1101/2020.08.20.259473
42. Zirk, A., Wiczorek, R., & Manzey, D. (2019). Do we really need more than two levels of alarm? Comparing binary and likelihood alarm systems. *Human Factors*. https://doi.org/10.14279/depositonce-8627.2
