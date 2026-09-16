# PRD — KATANAview 高级订单流渲染

> 复刻基准（v2，2026-09-05 定）：**TapeDelta Chart Terminal / Charting Library 的订单流功能面，完整复刻**
> （依据官方文档 tapedelta.com/docs + 官方截图 + 公开 demo；clean-room，不读闭源二进制）。
> 竞品参照：ATAS Platform Professional（只作功能对照，不作视觉基准）。
> 附加来源：Flowsurface（GPL-3.0，只取语义：Naked POC / ClusterScaling / ChaseTracker，默认关）。
> 状态：v2 PRD 定稿待主控确认 → 进入实现
> 最后更新：2026-09-05

---

## 一句话目标

在 KATANAview 实现与 ATAS Professional 对等的 Footprint 面板、Delta/CVD 指标、订单簿热图和 TapeDelta 信号检测，用 Flowsurface（GPL-3.0）和 TapeDelta 的算法作为参考蓝本。

---

## 文档索引

```
PRD-高级订单流渲染.md          ← 本文件（总入口）
prd/高级订单流渲染/
├── SUMMARY.md                 ← 一页摘要（问题/目标/成功指标）
├── USER-STORIES.md            ← 9个用户场景
├── COMPARISON/atas-features.md ← ATAS 功能逐项对照表
├── FEATURE-SPECS/
│   ├── footprint-panel.md      ← v2：一根 bar 的解剖 / 3 模式 × 2 Cell Shape × 6 色板 / LOD / 失衡三层 / POC marker / footer
│   ├── delta-histogram.md      ← v2：bar 底 footer V/D（默认）+ Delta strip 薄面板（可选）
│   ├── cvd-indicator.md       ← v2：CVD 独立指标（Line/Candles/Bars + delta 直方图 + 4 种背离 + Futures/Spot/Both）
│   ├── signal-markers.md       ← v2：六种信号按 TapeDelta 定义重写 + 标签画法
│   ├── orderbook-heatmap.md    ← v2：8 套调色板 / 格子标量 / Depth Profile / Walls / Magnifier
│   ├── large-trades.md         ← v2 新增：大单气泡 Flat/3D、对数半径、标签、过滤
│   ├── sub-pane-sync.md        ← 多面板同步机制（不变）
│   └── dom-chasetracker.md     ← DOM ChaseTracker（Flowsurface 来源；TapeDelta DOM widget 复刻另立 PRD）
└── RENDERING-SPEC.md          ← v2：主题默认值 / chip 几何 / LOD / 层序 / 布局
    （以上为用户视角 PRD）

openspec/changes/orderflow-advanced-rendering/
├── proposal.md                ← 技术背景 + 不做什么声明
├── design.md                 ← Rust 侧接口设计（RenderConfig/RenderPrimitive 扩展）
├── tasks.md                  ← T1-T11 任务分解 + 依赖关系 + 验收门
└── specs/orderflow-algorithms/spec.md ← 算法规格（场景/数据机构/验证条件）
    （以上为 OpenSpec 技术设计）
```

---

## v2 · 完整复刻 TapeDelta：范围与阶段（2026-09-05）

### 为什么改基准

v1 PRD 混写了 ATAS 词汇（Cluster/Table/整格底色）与 TapeDelta 文档引用，没定"一根 bar 长什么样"，两轮实现都做成了"撑满 bar 宽的花格布"，
与 TapeDelta 真机（chip 紧凑、黑底留白、白字、bar 底 V/D、括号失衡、小标签信号）差距很大。主控 2026-09-05 裁决：**完整复刻 TapeDelta 的功能**。
v2 逐项以 TapeDelta 文档为准；Flowsurface 只保留语义性附加功能，默认关。

### 复刻范围（TapeDelta 功能 → 本 PRD → 现状 → 阶段）

| TapeDelta 功能 | Spec | 现状（main + 未提交 worktree） | 阶段 |
|---------------|------|------------------------------|------|
| Footprint 三模式 Bid×Ask / Delta / Volume(Mono·Delta-tinted) | footprint-panel §2 | 有 4 模式但几何是整格；Volume 无 Mono | S1 |
| Cell Shape Basic / Advanced | §3 | 无 | S1 |
| LOD 三档（labels → blocks → candles） | §4 | 无（26px 硬塞数字） | S1 |
| 六色板 + Color Intensity + Font Size + Volume Unit USD/Coin | §5 | 主题色一套；无单位切换 | S1 |
| 影线 + Advanced 实体外框 + bar 间留白 | §1 | 实体框描格子外沿 | S1 |
| bar 底 footer V/D | §7 / delta-histogram §1 | 无 | S1 |
| 堆叠失衡：Diagonal/Horizontal、250–1000%、Min Rows、Max Age | §6 | 有（3:1 默认） | S2 |
| 失衡三层：Cell Highlights / Stack Bracket / Retest Ray(+Keep Filled, Origin Box) | §6 | 数字加粗 + 箭头（不符） | S2 |
| POC Marker Off/Glow/Ticks/Both | §7 | 琥珀底色（不符） | S2 |
| 单元 tooltip + bar tooltip（截图版式含 SIGNALS 区） | §10 | 有简版 | S2 |
| 六种信号按 TapeDelta 定义 + 标签画法 | signal-markers | 有 6 种但定义/画法不符 | S3 |
| Side profile（独立缩放，锚定当前 bar） | §8 | 无（有 VRPOC 侧栏，语义不同） | S3 |
| Delta strip（可选薄面板 + CVD 线） | delta-histogram §2 | 有 Delta 面板（默认开，需改默认关 + 变薄） | S3 |
| Footprint Settings 四 tab 全量设置项 | §11 | 设置抽屉只有 10 项 | S3 |
| 订单簿热图 8 套调色板 / 格子标量 / Depth Profile / Walls / Magnifier / 可见度滑杆 | orderbook-heatmap | 有热图（rg/by/br/mono）；无标量、无 profile、无 walls UI | S4 |
| Large Trades 气泡 Flat/3D、对数半径、标签、过滤 | large-trades | 有简版气泡 | S4 |
| CVD 独立指标：Line/Candles/Bars + delta 直方图 + 4 种背离 + Futures/Spot/Both | cvd-indicator | 有 CVD 面板（线 + reliable 段） | S4 |
| Volume 叠加（主图底 20%，Classic/Pressure，MA20，CLX） | RENDERING-SPEC §5 | 有 Volume 子面板（形态不符） | S4 |
| VRVP（买卖分色、三档饱和、POC 金带） | RENDERING-SPEC §5 | 有单色 VRPOC | S4 |
| Chart Settings 七 tab（蜡烛 16 预设 / 背景 14 预设 / 字号 / 十字光标 / 时区 / 价格轴 / 持仓） | RENDERING-SPEC §2 | 无 | S5 |
| Tick · Heatmap chart type | orderbook-heatmap | 无 | S5 |
| DOM widget（SELL/BID/PRICE/ASK/BUY/Δ + Wall/Pulled/Absorption/Iceberg） | 另立 PRD（order-book 面板） | 有 Smart DOM | 后续 |
| Naked POC / ClusterScaling / Tick 自动（Flowsurface 附加） | footprint-panel §9 | 有 | 保留，默认关 |

### 实施阶段（每阶段：单测 + tsc + browse 与官方截图并排对照 + Multica 评论）

- **S1 一根 bar 长对**：chip 几何 / Basic·Advanced / LOD / 六色板 / 影线 + 实体外框 / footer / Volume Mono。验收：与 `advanced-01.png`、`settings-01.png` 并排，bar 形态一致。
- **S2 失衡 + POC + tooltip**：三层失衡视觉 / 检测参数 / POC marker / 两级 tooltip。
- **S3 信号 + 附属面板 + 设置**：六信号重写 / Side profile / Delta strip 默认关 / 设置抽屉四 tab。
- **S4 热图 + 气泡 + CVD + Volume + VRVP**。
- **S5 Chart Settings + Tick·Heatmap**。

### 进度

- **S1 一根 bar 长对 — 2026-09-05 完成（Web，未提交）**：`packages/ofc/src/engine.ts` 足迹块重写为 chip 列（影线贯穿 → chip → POC 金框 / 实体外框 → 数字 → footer）；
  Basic / Advanced 两种 Cell Shape；LOD 三档（64 / 24px，行高 < 字高 + 2 降级）；六色板 + Intensity + Font Size + Volume Unit（USD 名义 / Coin）+ Volume Mono / Delta-tinted；
  bar 底 `V:` / `D:`；快捷键 1/2/3；宿主设置抽屉新增 7 项 + 工具栏 Basic/Adv 切换；默认 bar 宽 84px；旧的整格底色 / 格线 / 失衡箭头 / HVN、UA 区域 / 信号浮层全部删除；
  子面板、信号、Naked POC、VRPOC 默认关。验收：`engine.footprint.test.ts` 17 条（几何 / alpha / LOD / 色板 / footer / 单位）；gstack browse 截图与 `advanced-01.png` 并排。
- **拆票（2026-09-05）**：范围表按"TapeDelta 功能 + ATAS 对应功能"拆成 CERE-327…347 共 21 张 Multica 票（k-atana 项目），依赖分 5 个 stage；每张票 = 引擎 + 宿主设置 + 单测 + golden 快照 + 真机截图的垂直切片。
- **已合 main（2026-09-05，commit `aa7a89e`）**：
  - CERE-327 预重构：`render/footprint-layout.ts` / `panes.ts` / `layers.ts`，`draw()` 只编排；golden 调用流水快照 = 零视觉变化证据
  - CERE-328 数据面：每档 `trades` / `dwellMs`，Binance `exchangeInfo` tickSize 经 `/api/exchange-info`，设置项 Tick（0 = 自动）
  - CERE-329 七种簇：Bid×Ask / Delta / Delta Centered / Volume / Table / Trades / Time，快捷键 1–7
  - CERE-334 热图：8 套调色板 LUT（GPU / 2D 同表）+ 自适应 95 分位 + 格子标量 + 顶栏 Heat 滑杆 + DOM Levels 大单标数
  - CERE-339 CVD：Line / Candles / Bars + delta 直方图 + 4 种背离 + 累计重置 / Delta%
  - CERE-346 Large Trades：Flat / 3D 气泡、对数半径、USD 标签、Min·Max 窗口、Whale、marker 形状
  - CERE-347 Volume 叠加（底部 20%，Classic / Pressure / Delta，MA，CLX）+ VRVP 重写（4 类型、VA、POC 金带、HVN / LVN）；v1 Volume 子面板删除
  - CERE-343 DOM widget 拆解：`FEATURE-SPECS/dom-widget.md` + 6 张子票草案（待开票）
- **第二波已合 main（2026-09-05，`12ad56b`）**：
  - CERE-333 Delta strip 72px 薄面板（bars / ATAS delta candles、累计线 + 累计重置）
  - CERE-330 General 组：ATAS Color mode ×5 / Custom 双色 / Max volume filter / 最小文本宽 / 数字格式 auto·raw·k；Cluster Scaling 进 alpha 分母
  - CERE-331 POC Marker Off / Glow / Ticks / Both（默认 Both）+ bar 级 VAH/VAL + Session POC·VA 跨图线 + developing POC；Naked POC 归 POC 组
  - CERE-344 堆叠失衡之一：检测参数（默认 250% / Max Age All）+ Cell Highlights tint（+0.15 / +0.35）+ Stack Bracket `]` `[`；Horizontal 检测买卖标签修正（待 principal 确认）
  - CERE-345 底部统计行（ATAS Cluster Statistic）：12 行可勾选、渐变着色、点标题折叠、可拖高；宿主默认开
- **第三波已合 main（2026-09-05 晚，`1177c49`）**：
  - CERE-336 两级 tooltip（协调者直接做，`a04dced`）：TapeDelta bar 版式 + ATAS Trades / Time / VAH·VAL / Naked + Alt 切 cell 六行版
  - CERE-335 Retest Ray / Keep Filled Rays / Origin Box / Max Filled Rays（默认关，按 PRD §6 / §11）
  - CERE-332 Side profile：右缘独立缩放 profile 锚定 latest / active bar，五种 type，绘图区缩 6–20%
  - CERE-338 热图 Depth Profile / Wall Signals（wall / pulled / iceberg）/ Magnifier
  - 第一次派发 12:4x 被 API 限额打断，20:25 重派后全部完成
  - CERE-337 六信号按 TapeDelta v2 定义重写 + 标签画法 + ATAS Cluster Search 五槽规则
- **第四波已合 main（2026-09-05 深夜）**：
  - CERE-340 Footprint Settings 四 tab 对话框（General / Detection / Display / Signals；Reset / Save；§11 设置表由测试与 schema 同步，123 键）
  - CERE-342 Tick · Heatmap chart type（`chartType` candle / footprint / tickHeatmap；逐 snapshot 深度列、Smart DOM 行高 / tick 聚合；只走 2D 光栅）
  - CERE-341 Chart Settings 七 tab（Candles 16 预设 / Background 14 预设 / Text / Crosshair / Time Axis / Price Axis / Positions；localStorage `chart_appearance_settings`；ATAS 蜡烛按 delta 着色；引擎补网格 / 十字光标 / 现价线 / 字号 / 水印 / Session levels / 渐变背景 / 时区）
- **状态：PRD v2 复刻范围表 21 张票全部合 main（2026-09-05）**；剩 DOM widget 6 张子票草案待开票、CERE-344 Horizontal 语义 / CERE-337 六信号 v2 语义待 principal 确认、各票真机截图对照 TapeDelta 官方截图的验收由 principal 在测试前端完成。

### v1 → v2 删除/降级项

- 删除：整格底色表格、HVN 紫色区间、UA 全宽黄带、信号左上角浮层、失衡箭头/圆点、v1 §7 动画、Table 四列模式（TapeDelta 无；如需保留作附加）。
- 降级为附加（默认关）：Naked POC、ClusterScaling、Tick 自动合并、CVD reliable 段、Delta/CVD 子面板默认开。
- 更正：bid = 主动卖（红系）/ ask = 主动买（青/蓝/绿系）；失衡默认 250%；信号 ABS/UA/HVN/EXH 定义。

---

## Phase 1 交付范围（v1，保留作历史）

### P0 — 没有就别卖

| 功能 | Feature Spec | OpenSpec | 状态 |
|------|-------------|----------|------|
| 4种 Cluster 模式 | footprint-panel.md | T1 | 🔄 进行中（@katana/ofc 已完成，Rust GPUI 路径待做） |
| Delta Histogram 子面板 | delta-histogram.md | — | 📋 待开发 |
| Naked POC | footprint-panel.md | T2 | 📋 待开发 |
| Cluster Scaling | footprint-panel.md | T3 | 📋 待开发 |

### P1 — ATAS 差异化核心

| 功能 | Feature Spec | OpenSpec | 状态 |
|------|-------------|----------|------|
| CVD 指标 | cvd-indicator.md | T6 | 📋 待开发 |
| TapeDelta 6种信号 | signal-markers.md | T5 | 📋 待开发 |
| Orderbook Heatmap | orderbook-heatmap.md | T11 | 📋 待开发 |
| DOM ChaseTracker | dom-chasetracker.md | T8 | 📋 待开发 |

### P2 — 体验加分

| 功能 | 备注 | OpenSpec | 状态 |
|------|------|----------|------|
| Large Trades 气泡 | — | — | 📋 待定 |
| Synthetic Footprint | 高斯合成 | — | 📋 待定 |
| 自定义指标 API | TapeDelta AlphaTrend 示例 | T10 | 📋 待定 |

### 非交付范围（Phase 2+）

VPIN/TPO/VRVP/SMC、Iceberg Detection、Multi-window、Sound Effects、多交易所数据接入。

---

## T1-T11 任务板

| 任务 | 内容 | 状态 | 备注 |
|------|------|------|------|
| **T1** | ClusterKind 4种聚类模式 | 🔄 @katana/ofc完成，Rust GPUI路径待做 | Web端已实现4模式；Rust侧需添加ClusterCell变体 |
| **T2** | NPoc 状态机 + Naked POC | 📋 待开发 | 算法逻辑参考 `/tmp/flowsurface/data/src/aggr/time.rs` |
| **T3** | ClusterScaling 3种强度缩放 | 📋 待开发 | visibleRange/datapoint/hybrid |
| **T4** | FootprintSummary 扩展 | 📋 待开发 | +delta_pct 字段 |
| **T5** | TapeDelta 6种信号检测 | 📋 待开发 | ABS/IMB/DIV/EXH/UA/HVN |
| **T6** | CumulativeDelta 指标 | 📋 待开发 | |
| **T7** | TickAggr tick数量聚合 | 📋 待开发 | |
| **T8** | DOM ChaseTracker | 📋 待开发 | |
| **T10** | Custom Indicator API | 📋 待开发 | TapeDelta alphaTrend.js 参考 |
| **T11** | Orderbook Heatmap | 📋 待开发 | |
| **T9** | 向后兼容验证 | 📋 待开发 | 依赖 T1-T8,T10,T11 |

---

## 当前实现状态（2026-09-05）

### 2026-09-05 Web 端 Footprint 面板对齐 footprint-panel.md / RENDERING-SPEC.md

`packages/ofc/src/engine.ts` 足迹格绘制块按 PRD 重写，宿主 `orderflow-chart.tsx` 接入设置与工具栏：

- §2.1 四种模式各自几何：bidAsk 左右半格分别按 bid/ask 强度上色、数字左/右对齐；volume 水平线段（4..80px，宽 ∝ 档量/本 bar 最大档量，POC 行左缘竖线）；delta 零线居中、正右负左；table 四列等宽右对齐、POC 行粗体
- §2.2 三种 ClusterScaling 的 alpha（0.1..0.8）；hybrid 权重修正为 visible×w + datapoint×(1−w)
- §2.3 Naked POC：对全部已加载 bars 判定（不只可见窗口），naked 橙底 0.5 + 2px 粗边，filled 降到 0.2；POC 行悬停 tooltip `POC: 价 | Naked/Filled | Total: 量` + `Filled at: HH:MM`；GPU 实例路径下同样可见（旧实现只在 Canvas2D 回退画）
- §3 色板/字体/间距：#26a69a / #ef5350 / POC #ffc107 0.3 / Naked #ff9800 0.5；9px 等宽（"JetBrains Mono", ui-monospace）、POC 10px bold；4px 横向内边距；1px #333 格间线、2px #ffc107 POC 行线；bar 默认宽 60px
- §4 交互：工具栏 Cluster Mode 四键（双边/总量/净差/表格）+ 快捷键 1-4（指针悬停画布时）；设置抽屉新增 Cluster 模式 / 强度缩放 / Naked POC / tick 聚合倍数
- 附带修复：画布背景为 transparent 主题时未 clearRect，上一数据源的帧残留
- **PRD 勘误待确认**：footprint-panel.md §2.1/§3.1 写 "bid 绿 / ask 红" 且 Table 示例 delta = bid − ask；数据模型（`bidVolume` = 主动卖、`delta = ask − bid`）与 ATAS 惯例相反。实现按语义走：主动卖（bid 列，左）红、主动买（ask 列，右）绿。
- 未做：§7 动画（模式切换 150ms / Naked POC 出现 200ms）；Rust GPUI 路径仍待做

### 2026-09-05（第二轮）视觉整改 + P0/P1 子面板与信号落地（Web 端）

第一轮对齐后真机效果仍差：数字与同色系底色叠一起读不清、K 线实体框压在数字上、失衡圆点/大单气泡/VRPOC 侧栏互相盖、
BTC 档位太密格子只有几像素。本轮按 RENDERING-SPEC / delta-histogram / cvd-indicator / signal-markers / sub-pane-sync 整改：

- 主图可读性：底色 alpha ≥ 0.45 的格子数字改近白（`EngineTheme.fpText`）；K 线实体框描在整根 bar 格子外沿、影线半透明；
  失衡改为"该侧数字加粗 + 叠加失衡 IMB 箭头"（不再画圆点）；VRPOC 侧栏画在格子底下、宽 80、低透明度；大单气泡淡化；
  `footprintPriceGrouping=0` 自动按"格高 ≥ 12px"合并档位（PRD §2.4 Tick Size 自动档）；价格范围留出聚合桶顶边，最上一行不再被切
- 子面板（RENDERING-SPEC §5，P0 Delta Histogram + P1 CVD + Volume）：同一画布内主图下方依次 Delta（120px）/ CVD（150px）/ Volume（80px，默认关），
  4px 分隔手柄可拖、双击复位，合计封顶 45% 画布高；与主图共用 xAt，滚动/缩放/十字光标天然同步（sub-pane-sync.md）；
  Delta：上下柱 + 零线虚线 + 悬停高亮 + tooltip `Bar n | Delta | Buy | Sell` + 右轴 ±max；
  CVD：可靠段实线 / 不可靠段虚线 alpha 0.4（`cvd.ts` 复刻 PRD §2.3 示例）、颜色随 delta 方向、零线 dash(8,4)、DIV 三角 + 价格到 CVD 点的虚线、tooltip 五行
- 信号（signal-markers.md，`signals.ts` 纯函数 + 12 条单测）：ABS 红框+▼、IMB 堆叠箭头（3 档 0.6 → 5+ 档 1.0）、DIV 三角（严格新高/新低）、
  EXH 蓝框+三角（实体量 0 / 影线量 < 20% 不判）、UA 黄色未完成拍卖带（进行中 bar 不判）、HVN 紫色 POC 聚集区（画在格子底下）；
  主图左上角信号面板列最近 4 条（不含 IMB），点击行 → 十字光标钉到该 bar
- 热图：新增 `heatmapColorScheme: 'br'`（bid 蓝 / ask 红，orderbook-heatmap.md §3.1），宿主默认使用
- 宿主：设置抽屉新增 Delta/CVD/Volume 子面板与信号开关；面板默认高度 16 → 22 行；`draw()` 先 clearRect（transparent 主题残帧）
- 验收：`packages/ofc` vitest 全绿（含 `engine.footprint.test.ts` 子面板/手柄/信号面板用例、`signals.test.ts`）；gstack browse 真机四模式 + CVD 悬停截图核对
- 仍未做：DOM ChaseTracker（属 DOM 面板，非本图）；§7 动画；Rust GPUI 路径；信号面板"右侧边栏"形态（现为主图左上角浮层）

### 2026-09-02

### @katana/ofc（Web端，TypeScript）

**已完成 ✅**

`packages/ofc/src/types.ts`：
- `ClusterKind = 'bidAsk' | 'volume' | 'delta' | 'table'`
- `ClusterScaling = 'visibleRange' | 'datapoint' | { hybrid: number }`
- `NPocStatus = 'none' | 'naked' | 'filled'`
- `ClusterCell` 类型（含 cellContent 四模式payload）

`packages/ofc/src/options.ts`：
- `OfcOptions` 新增 `clusterKind / clusterScaling / showNakedPoc` 字段
- `OFC_DEFAULT_OPTIONS` 默认值
- 修复 `ImbalanceMethod` 导入错误

`packages/ofc/src/engine.ts`：
- `setOptions()` 支持三种新选项
- `draw()` 完整重写，支持：
  - 4种 clusterKind 模式（bidAsk 双列/volume 单总量/delta 单差值/table 四列）
  - 3种 ClusterScaling 强度缩放（visibleRange 全局/datapoint 每bar/hybrid 混合）
  - Naked POC 状态机（逐bar扫描后续bars的[low,high]覆盖判断）
  - GPU 实例渲染路径（向后兼容 InstancedFootprintCell 8-float格式）
  - Canvas2D 回退（bidAsk/table 模式文本渲染，naked POC 高亮背景）

**待完成 🔄**
- GPUI 桌面端适配器（`crates/katana-render/src/lib.rs`）添加 `ClusterCell` / `NakedPocRow` / `SignalMarker` 变体
- `render_orderflow()` 按 `cluster_kind` 分支渲染

### 编译验证

```bash
cd packages/ofc && npx tsc --noEmit  # ✅ 零错误通过
```

---

## 算法参考来源

```
/tmp/flowsurface/（GPL-3.0，GitHub ~1.4K stars）
├── data/src/chart/kline.rs           ← ClusterKind/NPoc/FootprintSummary
├── data/src/aggr/time.rs             ← update_poc_status（Naked POC算法）
├── data/src/aggr/ticks.rs            ← TickAggr
├── data/src/panel/ladder.rs          ← ChaseTracker
└── src/chart/indicator/kline/cumulative_delta.rs ← CumulativeDelta

/tmp/tapedelta-kline/（商业库，已购）
├── demo/src/indicators/alphaTrend.js ← AlphaTrend trailing stop + ratchet
├── docs/guides/footprint-chart.md    ← 3种模式/信号/子面板
├── docs/guides/orderbook-heatmap.md  ← price×time矩阵/流式更新
└── docs/guides/custom-indicators.md  ← compute + render 插件接口
```

---

## 关键架构决策（OpenSpec design.md）

1. **GPU 可用时走 WebGPU 实例渲染**（`@katana/ofc` 的 `FootprintInstancedRenderer`，65,536 cells，8 floats/cell），Canvas2D 兜底
2. **Rust GPUI 路径**：`katana-render/src/lib.rs` 添加 `ClusterCell` + `NakedPocRow` + `SignalMarker` 变体；`render_orderflow()` 按 `cluster_kind` 分支
3. **不混用 GPUI 与 WebGL**：两条渲染管线各自独立
4. **GPUI 已知限制**（issue）：`GpuiPanel::view()` 的 `filter_map` 只处理 `FootprintCell`，`HeatCell` 完全丢弃；需单独修复

---

## 验收门

```bash
cargo build -p katana-render -p katana-data   # 必须通过
cargo test -p katana-render                   # 必须通过
cargo test -p katana-data                     # 必须通过
```

视觉审查（需要人工确认）：
- FootprintPanel 在 4 种 cluster mode 下渲染正确
- Naked POC 在后续 bar 未覆盖时高亮显示
- TapeDelta 6 种信号在 fixture 数据下触发
- AlphaTrend trailing line 在 up/down trend 时正确变色并 ratchet
- Orderbook Heatmap 在 price×time 矩阵下正确渲染热力图

---

## 如何继续（新 Session）

1. 读本文件（`PRD-高级订单流渲染.md`）建立上下文
2. 看 `openspec/changes/orderflow-advanced-rendering/tasks.md` 确认 T1-T11 任务状态
3. 看 `openspec/changes/orderflow-advanced-rendering/design.md` 了解 Rust 侧接口设计
4. T1 Web端已完成，从 Rust GPUI 路径继续：
   - `crates/katana-render/src/lib.rs` 添加 `ClusterCell` / `NakedPocRow` 变体
   - 或跳到 T2（T4/T3 可以并行）
