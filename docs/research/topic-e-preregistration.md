# 课题 E 预注册方案：个人算法交易平台差距与观感实证研究

- **冻结日期**：2027-01-02（在执行任何差距打分、源码核查、工作区实测或竞品截图测量之前提交）
- **代码基线**：`XartLab/KATANAview` `origin/main@5767b37`
- **产品定位**：个人算法交易平台，样板是 **ATAS X**，核心是所有面板连成一个整体。
- **范围边界**：
  - **跨面板联动协议与机制**归**课题 C**（本研究仅引用不重做，且不纳入第一部分 Top-15 落地工单）。
  - **回测撮合与成交物理模型（滑点、队列、盘口撮合保真度）**归**课题 D**（本研究仅引用不重做，且不纳入第一部分 Top-15 落地工单；策略工作流整合、多策略对比、参数扫描/报告交互保留在本课题范围内）。
  - **付费外部数据源**（`#173`，用户已决定不付费订阅：期权链、MBO、商业新闻源、期货/美股付费行情等）与用户已定 `不做` 项（`#171`）单列于排除清单，不与可落地的产品本体差距混排，但在敏感性检验中报告其占比。
- **严谨性承诺**：本文件冻结全部假设、权重、指标定义与通过/拒绝判据；后续实测若推翻预注册假设，如实报告证伪结果，**严禁事后修改判据或挑选指标**。

---

## 一、第一部分（差距）预注册设计

### 1.1 八阶段个人算法交易全流程（官方文档还原口径）

不按对齐表条数统计差距，而是依据 ATAS X、TradingView、OpenMarket 官方文档还原个人用算法赚钱的闭环流程，共 8 个阶段：

| 阶段 | 名称 | 核心用户目标 | 主要官方参照出处 |
|---|---|---|---|
| **S1** | 找机会 | 从多市场/多品种筛选流动性、异动、订单流失衡或技术条件标的 | [ATAS Watchlist / Smart Tape](https://help.atas.net/en/articles/17216809-custom-indicators-and-trading-bots-in-atas)、[TradingView Pine Screener](https://www.tradingview.com/support/solutions/43000742436-tradingview-pine-screener-key-features-and-requirements/)、[OpenMarket Terminal](https://openmarket.xyz/learn/core/terminal/overview) |
| **S2** | 写或选策略 | 选用内置/社区策略或用脚本 IDE 编写、编译并配置参数与风控规则 | [ATAS Script Editor](https://help.atas.net/en/articles/18361841-atas-script-write-your-own-indicators-in-the-script-editor)、[ATAS Chart Strategies](https://help.atas.net/en/articles/17216753-chart-strategies)、[TradingView Pine Editor](https://www.tradingview.com/support/solutions/43000763320-how-to-work-with-pine-editor/)、[OpenMarket wrun](https://openmarket.xyz/wrun/strategies/first-strategy) |
| **S3** | 回测 | 在历史数据上评估策略收益/回撤/胜率、对比多策略与优化参数（成交撮合引擎归课题 D） | [TradingView Strategy Report](https://www.tradingview.com/support/solutions/43000764138-tradingview-strategy-report-how-to-start/)、[TradingView Backtesting & Forward Testing](https://www.tradingview.com/support/solutions/43000562362-what-are-strategies-backtesting-and-forward-testing/)、[OpenMarket wrun Examples](https://openmarket.xyz/wrun/strategies/examples) |
| **S4** | 模拟 | 在实时行情模拟盘或历史回放模拟器上做前向验证与下单演练 | [ATAS Replay Trading Simulator](https://help.atas.net/en/articles/18346917-replay-trading-simulator-in-atas)、[TradingView Paper Trading](https://www.tradingview.com/support/solutions/43000516466-paper-trading-main-functionality/) |
| **S5** | 上实盘 | 连接真实账户、按风险定仓、配置自动止盈止损/分档出场并通过图上/DOM/Webhook 或机器人发单 | [ATAS SL/TP Automatic Exit Strategy](https://help.atas.net/en/articles/17216757-sl-tp-automatic-exit-strategy)、[ATAS Money Risk Sizing](https://help.atas.net/en/articles/19101061-how-to-size-a-position-by-money-risk)、[ATAS Smart DOM Trading](https://help.atas.net/en/articles/17216768-trading-functions-smart-dom)、[TradingView Webhook Alerts](https://www.tradingview.com/support/solutions/43000529348-how-to-configure-webhook-alerts/) |
| **S6** | 盯着跑 | 实时查看策略运行态、当日盈亏、持仓/挂单、关键指标告警与盘口流动性变化 | [ATAS Heatmap](https://help.atas.net/en/articles/17216833-heatmap)、[TradingView Strategy Alerts](https://www.tradingview.com/support/solutions/43000481368-strategy-alerts/)、[OpenMarket Market Stats](https://openmarket.xyz/learn/core/terminal/market-stats) |
| **S7** | 出事处理 | 触达日亏/连亏/笔数上限自动拦截、一键平仓/撤单、断线与异常停滞处理 | [ATAS Risk Management](https://help.atas.net/en/articles/18346921-risk-management-in-atas)、[ATAS Smart DOM Flatten/Lock](https://help.atas.net/en/articles/17216906-smart-dom-window-overview) |
| **S8** | 复盘 | 按账户/品种/Playbook 归因成交、核对成本滑点、关联交易笔记与截图并迭代策略 | [ATAS Trading Journal](https://help.atas.net/en/articles/17216772-trading-journal-trading-statistics)、[TradingView Trading Journal](https://www.tradingview.com/support/solutions/43000800231-getting-started-with-the-trading-journal/) |

### 1.2 差距条目合并与确定性打分公式

数据来源：`docs/parity/atas-x.md`、`docs/parity/tradingview.md`、`docs/parity/openmarket.md` 全部非「有」、非「不做」条目。将三张表中指向同一产品能力（跨产品重复条目）的缺口归并为规范能力条目（保留全部原表行号溯源），剔除：
1. 归属课题 C（联动）的条目；
2. 归属课题 D（回测成交撮合物理）的条目；
3. 依赖已决定不接入的付费外部数据源（`#173`）或纯参照方计费/生态专属条目（`#171`）。

对每条可落地能力缺口 $i$，按预注册量表赋予 5 个指标：
1. **卡点严重度 $S_i \in \{1,2,3,4,5\}$**：
   - `5`：硬阻断赚钱闭环或实盘风控底线（S5/S7 核心阻断，或导致 S2→S5 断链）
   - `4`：主流程高阻断（S2/S3/S4/S6 关键能力缺失，显著阻碍自动化验证或盯盘）
   - `3`：中度效率瓶颈（S1/S8 或 S5/S6 次级工作流受限）
   - `2`：特定风格/细分场景缺口（如单类高级图型、单类特定指标模式）
   - `1`：锦上添花或低频便利性缺口
2. **遭遇频率 $F_i \in \{1,2,3,4,5\}$**：
   - `5`：每交易时段持续遇到（每次开盘/每秒/每笔）
   - `4`：每日必遇（每天开盘、巡检、收尾）
   - `3`：每周多次（每策略迭代或每周数次交易）
   - `2`：每周一次或每套新策略一次
   - `1`：偶发或小众场景
3. **绕过额外步数成本 $W_i \in \{0,1,2,3,4,5\}$**：
   - `5`：工作台内无法绕过，必须切到外部工具/手工表格或直接受阻（$\ge 10$ 步外部替代或不可绕过）
   - `4`：重度绕过（$7\text{–}9$ 步额外操作或跨 $\ge 3$ 个面板/对话框手工拼凑）
   - `3`：高成本绕过（$4\text{–}6$ 步额外操作）
   - `2`：中度绕过（$2\text{–}3$ 步额外操作）
   - `1`：轻度绕过（$1$ 步额外操作）
   - `0`：无需绕过
4. **缺失完整度 $G_i \in \{0.6, 1.0\}$**：原表为 `没有`（或无本地实现的残留 `等后端`）取 `1.0`；原表为 `部分` 取 `0.6`。
5. **三产品共识度 $C_i \in \{1,2,3\}$**：在 `{ATAS X, TradingView, OpenMarket}` 中支持该能力的产品数，归一化为 $C_i / 3$。

**基线综合得分（0–100 分）**：
$$P_i = 100 \times \left( 0.30\frac{S_i}{5} + 0.25\frac{F_i}{5} + 0.25\frac{W_i}{5} + 0.10\,G_i + 0.10\frac{C_i}{3} \right)$$

权重理由：
- $w_S=0.30$：优先卡住赚钱与风控闭环的节点；
- $w_F=0.25$ 与 $w_W=0.25$：等权刻画「多常遇到」与「绕过去多花多少步」；
- $w_G=0.10$：区分「完全没有」与「已有入口但缺子功能」，但防止高价值「部分」缺口被低价值「完全没有」淹没；
- $w_C=0.10$：奖励三款头部产品共同收敛的通用能力，但不抹杀 ATAS X 独有的订单流/风控优势。

### 1.3 敏感性分析、留一消融与源码核实预注册假设

- **留一消融（Leave-One-Out, LOO）**：依次去掉 $w_S, w_F, w_W, w_G, w_C$ 中任意一项并将剩余 4 项按原比例重新归一化至和为 1，计算消融后 Top-15 与基线 Top-15 的：
  - 保留数（$|T_{\text{base}} \cap T_{-k}| / 15$）、Jaccard 相似度、移入/移出条目明细、以及前 30 名秩相关（Spearman $\rho$、Kendall $\tau$）。
- **权重敏感性分析**：固定随机种子 `seed=20270102`，在基线权重 $\pm 50\%$ 区间内进行 1,000 次均匀扰动（再归一化至和为 1）以及 5 组极端情景权重（流程主导、高频主导、绕过成本主导、等权、ATAS 优先），统计每条能力进入 Top-15 的频率（Top-15 入选率）。
- **前 30 名源码逐条核实**：按初排得分取前 30 名对应的对齐表行，逐条回 `origin/main@5767b37` 源码与测试核实真实状态；状态过期的直接修正 `docs/parity/{atas-x,tradingview,openmarket}.md`（仅改功能行，不手改统计表，确保 `pnpm parity:check` 通过），再基于核实后的真实状态重算最终 Top-15。

**第一部分预注册假设与判定标准**：
- **H1.1（条数排序与流程卡点排序背离）**：按各节原始缺口条数排序与按流程卡点得分排序的节级 Spearman $\rho < 0.40$（即简单按缺口条数排会严重偏斜向指标长尾，而真实 Top-15 集中在 S2/S5/S6/S7/S8 闭环卡点）。
- **H1.2（权重消融稳健性与非冗余性）**：
  - 稳健性：去掉辅助项 $w_G$ 或 $w_C$ 时，Top-15 Jaccard $\ge 0.65$（保留 $\ge 12/15$ 项）；
  - 非冗余性：去掉核心项 $w_S$、$w_F$ 或 $w_W$ 中至少一项会导致 Top-15 发生 $\ge 2$ 项替换或排名显著变动（证明核心三项并非同义重复）。
- **H1.3（对齐表过期率）**：前 30 名回源码逐条核实后，至少有 $\ge 15\%$（$\ge 5/30$）条目存在状态过期、误标（含残留 `等后端` 或已合入实现但表未更新）而需更正。

---

## 二、第二部分（观感）预注册设计

### 2.1 七个可测视觉维度的操作化定义与文献依据

本课题将主观「观感差」操作化为 7 个维度，区分**跨产品图像级指标**（用于同口径对比 KATANAview 默认工作区与 ATAS X / TradingView / OpenMarket 官方公开截图）和 **DOM/令牌级指标**（用于 KATANAview 实测与自动巡检脚本）：

| 维度 | 核心测量指标 | 计算定义与方向（优→劣） | 文献依据 |
|---|---|---|---|
| **D1 视觉层级** | DOM：可见字号档位数 $N_{\text{fs}}$、字号面积熵 $H_{\text{fs}}$、首屏关键 KPI 可见性（策略运行态 + 今日盈亏）；图像：局部亮度对比度基尼系数 $G_{\text{lum}}$、主次面积层级比 | 字号档位过多（$>5$ 档且无明确主导大数）或首屏缺失核心 KPI 视为层级失效；有清晰主导大数与清晰区隔为优 | Bach et al. (2022) [DOI: 10.1109/tvcg.2022.3209448](https://doi.org/10.1109/tvcg.2022.3209448)；Lin et al. (2025) [DOI: 10.48550/arxiv.2504.12865](https://doi.org/10.48550/arxiv.2504.12865) |
| **D2 显著性** | 图像：频谱残差显著图（Spectral Residual）Top-10% 显著能量落入主图/主数据区的比例 $S_{\text{primary}}$、显著图空间熵 $H_{\text{sal}}$；DOM+图像：主图左上象限遮挡面积比 $O_{\text{TL}}$ | 显著能量集中于主图（$S_{\text{primary}}$ 高）且左上首注视区无新手引导/浮层遮挡（$O_{\text{TL}}=0$）为优 | Putkonen et al. (2025) [DOI: 10.1016/j.ijhcs.2025.103483](https://doi.org/10.1016/j.ijhcs.2025.103483)；Eisma (2021) [DOI: 10.4233/uuid:389a033a-88cc-433f-bbcb-1cd172c1ac0b](https://doi.org/10.4233/uuid:389a033a-88cc-433f-bbcb-1cd172c1ac0b) |
| **D3 密度** | DOM：首屏可见可点击控件数 $N_{\text{ctrl}}$、每百万像素控件数；图像：工具栏/外壳边框面积占比 $R_{\text{chrome}}$、边缘密度 $D_{\text{edge}}$、子带熵 $E_{\text{subband}}$、特征拥挤度代理 $FC$ | $N_{\text{ctrl}}$ 越低、$R_{\text{chrome}}$ 越低为优；**同时将 $D_{\text{edge}}$、$E_{\text{subband}}$、$FC$ 纳入检验**，评估其是否误伤高密度订单流画布 | Rosenholtz et al. (2007) [DOI: 10.1167/7.2.17](https://doi.org/10.1167/7.2.17)；Ellemose & Elmqvist (2025) [DOI: 10.1109/tvcg.2025.3634789](https://doi.org/10.1109/tvcg.2025.3634789)；Vardar & Gümüş (2026) [DOI: 10.3390/electronics15153458](https://doi.org/10.3390/electronics15153458) |
| **D4 对齐** | DOM：面板与控件边缘网格对齐率 $A_{\text{grid}}$（$\le 2\text{ px}$ 容差）；图像：Ngo 布局平衡度 $B_{\text{Ngo}}$ 与左右对称度 $Sym_{\text{Ngo}}$（作负对照检验） | 边缘网格对齐率越高为优；预设 $B_{\text{Ngo}}$ 与 $Sym_{\text{Ngo}}$ 为低区分力/负对照候选指标 | Zen & Vanderdonckt (2016) [DOI: 10.14236/ewic/hci2016.25](https://doi.org/10.14236/ewic/hci2016.25)；Abu Bakar et al. (2021) [DOI: 10.30630/joiv.5.2.410](https://doi.org/10.30630/joiv.5.2.410) |
| **D5 颜色语义一致** | DOM+图像：同屏「看涨/买入」语义色相冲突标志 $C_{\text{clash}}$（绿 `H∈[100°,175°]` 与蓝 `H∈[195°,255°]` 在同一视口同时承担看涨/买入编码且均达到显著面积/控件占比）、CIELAB 高饱和色相簇数 $K_{\text{hue}}$（$C^*>20$） | $C_{\text{clash}}=0$（同屏单一方向语义色系）且 $K_{\text{hue}}$ 紧凑为优；同屏出现绿/红与蓝/红两套方向色系为劣 | Bach et al. (2022) [DOI: 10.1109/tvcg.2022.3209448](https://doi.org/10.1109/tvcg.2022.3209448)；Mairena et al. (2021) [DOI: 10.1177/14738716211045354](https://doi.org/10.1177/14738716211045354)；Zhang et al. (2025) [DOI: 10.3390/s25247589](https://doi.org/10.3390/s25247589) |
| **D6 留白利用** | DOM+图像：**无效空面板占比 $R_{\text{dead}}$**（单个面板/格内 $>65\%$ 为连续纯底色空地且承载内容密度极低，占整屏面积的比例）；负对照：**整屏背景像素比 $R_{\text{bg}}$** | $R_{\text{dead}}$ 越低为优（空状态应折叠或承载行动/汇总信息，而非占 1/4 屏只写一行字）；预设 $R_{\text{bg}}$ 不能区分好坏 | Kanaan & Moacdieh (2021) [DOI: 10.1080/00140139.2021.1927200](https://doi.org/10.1080/00140139.2021.1927200)；Zen & Vanderdonckt (2016) [DOI: 10.14236/ewic/hci2016.25](https://doi.org/10.14236/ewic/hci2016.25) |
| **D7 主次比例与裁切** | 图像+DOM：**主画布有效面积比 $A_{\text{primary}}$**、主面板/最大次面板面积比 $R_{\text{p/s}}$、**首屏裁切与溢出缺陷数 $N_{\text{clip}}$**（底部/右侧表单、按钮被面板边界硬裁切） | $A_{\text{primary}} \ge 0.45$、$R_{\text{p/s}} \ge 2.0$、$N_{\text{clip}}=0$ 为优 | Bach et al. (2022) [DOI: 10.1109/tvcg.2022.3209448](https://doi.org/10.1109/tvcg.2022.3209448)；Lin et al. (2025) [DOI: 10.48550/arxiv.2504.12865](https://doi.org/10.48550/arxiv.2504.12865) |

### 2.2 竞品官方公开截图采样规则（仅存数据与出处，不入库图片）

所有竞品截图仅从官方公开域名临时下载至系统临时目录，在本地跑完全部图像指标后立即删除原图，仓库内**仅提交数值测量结果与官方来源 URL**：
- **ATAS / ATAS X**（`atas.net` 官方产品页与官方博客工作区截图，计划采集 $\ge 3$ 张官方工作区图）
- **TradingView**（`s.tradingview.com` / `static.tradingview.com` / TradingView Support 官方 Supercharts 与 Strategy Report 截图，计划采集 $\ge 3$ 张官方界面图）
- **OpenMarket**（`openmarket.xyz` 官方主站与 Terminal 用户手册公开截图，计划采集全部可公开获取的官方界面图；若官网公开全屏工作区图不足 3 张，如实标明实际样本量 $n$ 与下载结果，绝不编造或使用非官方二手图）
- **KATANAview**（在 `1600×950` 默认工作区下用无头 Chromium 实时渲染截取：默认首次打开态、关掉引导后态、以及加载多面板/交易状态对照，均标为**实测**）。

### 2.3 第二部分预注册假设、消融与准入门禁判据

- **H2.1（基线缺陷复现）**：在 `origin/main@5767b37` 默认工作区（`1600×950`）实测下，将独立观测到以下结构性缺陷中的绝大多数（若某项近期主线已修，按实测如实报告）：可点控件 $>100$ 个、可见字号 $\ge 6$ 种、空账户/持仓区无效空地占比 $\ge 15\%$、同屏绿/红与蓝/红方向语义色相冲突（$\Delta H > 40^\circ$）、主图左上遮挡或面板内容裁切、首屏缺失「策略运行态 + 今日盈亏」。
- **H2.2（指标区分力预测——正指标 vs 负对照指标）**：
  - **预测具备真实区分力的指标**：无效空面板占比 $R_{\text{dead}}$、方向颜色语义冲突 $C_{\text{clash}}$、主画布有效面积比 $A_{\text{primary}}$ / 外壳占比 $R_{\text{chrome}}$、主图显著能量占比 $S_{\text{primary}}$、左上遮挡与裁切缺陷数（$O_{\text{TL}}, N_{\text{clip}}$）。判定标准：KATANAview 默认态劣于三款参照产品中位数，且组间分离度（Cliff's $\delta$ 或标准化距离 $|z|$）明确指向同一退化方向。
  - **预测不具备区分力（或反向误伤）的指标**：整屏原始背景像素比 $R_{\text{bg}}$、像素级特征拥挤度 $FC$、子带熵 $E_{\text{subband}}$、原始边缘密度 $D_{\text{edge}}$、以及 Ngo 对称度 $Sym_{\text{Ngo}}$ / 平衡度 $B_{\text{Ngo}}$。判定标准：在参照产品（尤其是 ATAS X 高密度订单流工作区）与 KATANAview 之间呈现弱分离（$|\delta| < 0.33$）或方向反转（高密度专业终端反而得分更差）。
- **H2.3（逐指标消融与进入自动检查脚本的三条硬准入条件）**：
  对全部图像与 DOM 指标执行**逐指标单变量判别检验**和**留一指标消融（Leave-One-Metric-Out, LOMO）**，不隐瞒任何负结果。一项指标获准并入 KATANAview 现有巡检脚本（`scripts/panel-sweep.mjs` / `e2e/sweep/` 与 `scripts/check-design-lint.mjs`）必须同时满足：
  1. **可复现**：同页面连续测量变异系数 $\text{CV} < 2\%$（离散规则 100% 一致）；
  2. **真区分、不误伤**：在实测与竞品对照中具备有效区分力，且不对正常高密度订单流画布误报；
  3. **可归因**：每条报警都能自动定位到具体的根因组件（React 组件链 + 源码文件）或设计令牌（CSS 变量名与定义位置）。

---

## 三、第三部分（落地计划）预注册原则

1. 将经源码核实后的最终 **Top-15 差距** 按共享数据流与模块边界合并为 **$\le 3$ 个大工作包**，每个工作包写清：用户端到端能办成什么、照哪个参照产品的哪几步、精确到文件的修改清单、以及可自动复现的验收步骤。
2. **实施边界**：
   - 纯逻辑与数据工作包（不涉及界面视觉长相设计，不破坏安全默认与受保护路径契约）：可在本课题内直接另开独立分支实现，带单元测试并单独提 PR；
   - 涉及界面视觉排版与外观方案的工作包：只输出结构化设计方案与验收判据，不擅自替用户拍板视觉长相。
3. **审稿与交付门禁**：全部完成后派独立子代理逐条审稿（核对统计、消融、源码引用、脚本实跑输出与 PR 合规项），依据审稿意见修订并附完整审稿记录；研究论文、检查脚本与更新后的对齐表合并为一个研究 PR，每个实现的逻辑/数据包单开一个 PR。
