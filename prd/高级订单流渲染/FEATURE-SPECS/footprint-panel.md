# FEATURE-SPEC：Footprint Panel（v2 · 完整复刻 TapeDelta Footprint）

> v2 定稿依据（2026-09-05）：TapeDelta 官方文档 Web App → Footprint 七页（overview / display-modes / settings /
> stacked-imbalances / signals / reading / tips）、Chart types、Chart Settings、Charting Library → Footprint Chart /
> Theming，以及官方截图 `docs/web-app/terminal/footprint/advanced-01.png`、`settings-01.png`、`heatmap-combo-01.png`、
> 首页 `terminal/footprint.png`。本地 demo（`kline-orderbook-chart-demo`，mock 数据）只用来核对交互手感。
> **复刻边界**：行为与视觉以公开文档 + 公开截图 + 公开 demo 为准；不读闭源 wasm/js（`docs/compatibility/scope.md` 红线）。
> v1（2026-09-02）里来自 Flowsurface 的 Naked POC / ClusterScaling 保留为附加功能，见 §9。

| 项目 | 内容 |
|------|------|
| Feature | Footprint（订单流格子图）— 三种显示模式 × 两种 Cell Shape × 六套色板 |
| User Story | Story 1, 2, 3, 4, 8 |
| Priority | P0 |
| 复刻基准 | TapeDelta Chart Terminal · Footprint（Web App 1.6.x 文档） |

---

## 1. 一根 bar 的解剖（视觉规范核心）

```
            │                         ← 影线：1px，蜡烛方向色，贯穿 high..low，画在 chip 之下
      ┌─────┼─────┐
      │ 9.88│35.55│                   ← 一行 = 一个价位档（tick）。Basic：左半 bid（主动卖）右半 ask（主动买）
      │10.24│37.00│                   ← chip 紧凑、居中于 bar，宽度 ≤ chipMaxWidth，不撑满 bar 宽
      │13.20│37.21│ ]                 ← 堆叠失衡：该侧 chip 加浓 + 蜡烛边缘 `]`（买）/ `[`（卖）括号
      │ 3.49│10.46│
      └─────┴─────┘
        V: 139                        ← bar 底部两行 footer（宽 bar 才画）：V = 总量，D = delta（按符号着色）
        D: +54.96
```

- **黑底留白是主角**：bar 与 bar 之间必须留空（bar 宽的 ≥ 25%），chip 不画格线，没有全宽表格。
- **影线**贯穿整根 bar（high→low），实体不画填充；Advanced 形态下实体范围画 1px 外框。
- **一行 = 一个 tick 档**（`footprintTickSize`）。行高 = tick 在价格轴上的像素高度；行高 < 字高 + 2px 时进入 LOD 降级（§4）。
- 文本：等宽字体，白色（`#F2F2F2`）压在有色 chip 上；默认 11px（Font Size XS 9 / S 10 / Default 11 / L 12.5 / XL 14）。
- 数值单位：Volume Unit = USD（名义价值，默认）或 Coin（交易所原始量）。USD 用 `1.2K / 3.4M` 缩写，Coin 保留 2 位小数。

## 2. 三种显示模式（chart type 级切换）

工具栏 chart-type 菜单：`Candlestick / Footprint — Bid×Ask / Footprint — Delta / Footprint — Volume / Tick · Heatmap`。
切换模式保留指标、绘图、viewport、设置。

| 模式 | 每行画什么 | 颜色编码 | 数字 |
|------|-----------|----------|------|
| **Bid×Ask** | 中轴 spine（1px 竖线）；主动卖向左延伸、主动买向右延伸；条长 ∝ 各自量 | 卖 = 卖色、买 = 买色，饱和度 ∝ 量 | 两个数（bid \| ask），有位置才画 |
| **Delta** | 一行一条方向条，宽 ∝ \|ask − bid\|，从中轴向符号方向延伸 | 正 = 买色、负 = 卖色 | 带符号一个数，居中 |
| **Volume** | 一行一条，宽 ∝ 总量 | Mono：中性色，透明度 ∝ 量（默认）；Delta-tinted：色相随净 delta 偏向买/卖色 | 总量一个数 |

Volume — Mono 的意义：一眼分辨当前模式（双侧条 = Bid×Ask，单向条 = Delta，中性条 = Volume）。POC = 最宽的那条。

## 3. 两种 Cell Shape（Footprint Settings → General）

| Shape | 定义（原文） | 几何规则 |
|-------|-------------|----------|
| **Basic** | Equal-width cluster cells, intensity by volume. Imbalance cells get a bordered chip. Standard cluster heatmap look. | 每行 chip 等宽（= min(bar 宽 − 间距, `chipMaxWidth` 96px)），Bid×Ask 时左右各半；底色 alpha = 0.18 + 0.72 × 量归一；失衡格加 1px 边框（同侧色，100%） |
| **Advanced** | Variable-width PROFILE bars — width carries volume. Stepped colours (base / hi / POC). Original MrD look. | 每行 chip 宽 ∝ 量（最小 14px，最大 `chipMaxWidth`）；颜色三档：base（普通行）/ hi（≥ 70% 分位）/ POC（最高量行，独立高亮色 + 1px 描边）；实体范围画 1px 外框 |

默认 **Advanced**（首页与文档截图均为 Advanced）。

## 4. LOD 三档（缩放行为，文档："narrow bars simplify to blocks or candles"）

| bar 宽 | 画什么 |
|--------|--------|
| ≥ 64px | 完整：chip + 数字 + footer（V/D）+ 信号标签 + 括号 |
| 24–64px | 块：chip 不带数字（Basic 等宽 / Advanced 变宽），footer 省略，信号只画点/三角不画文字 |
| < 24px | 蜡烛：只画蜡烛（影线 + 实体外框），不画 chip |

行高 < 字高 + 2px（≈ 13px）时也降到"块"档，即便 bar 够宽。**不做自动档位合并替代 LOD**（自动合并保留为设置项"Tick 自动"，默认关，见 §9）。
文档建议：1m / 3m / 5m 最佳；≥ 15m chip 太宽读起来像噪音。

## 5. 色板与强度（Footprint Settings → General）

六套 Footprint Colors（独立于全局蜡烛色）：

| 名称 | 卖（bid 列 / 负 delta） | 买（ask 列 / 正 delta） | 备注 |
|------|------------------------|------------------------|------|
| Default | `#F23645` 红 | `#0FBF9F` 青 | 默认 |
| Classic | `#EF5350` 红 | `#26A69A` 绿 | Material 经典 |
| Sapphire | `#E23A78` 洋红 | `#3B7DD8` 石板蓝 | "high-contrast non-red/green pair" |
| Mono | `#8A8F98` | `#C9CED6` | 中性双灰 |
| Reversed | 买卖色互换 | | |
| Inherit | 跟随 Chart Settings 蜡烛色 | | |

- **Color Intensity** 50 / 75 / 100 / 125 / 150%：乘在 chip 底色 alpha 上（钳到 0.12..1）。
- POC 高亮色（Advanced 第三档 / Basic POC 行）：`#E4B33D` 金，1px 描边 + 底色 alpha 0.55。
- 文字恒 `#F2F2F2`；footer `V:` 用 `#B8BEC8`，`D:` 按符号取买/卖色。
- 主题默认（Chart Settings，Dark）：背景 `#111111`、网格 `#262635`、十字光标 `#9598A1` dashed 1px、蜡烛 `#089981 / #F23645`、字号 general 11 / legend 11 / axis 10。

## 6. 堆叠失衡（Footprint Settings → Detection / Display）

检测：
- **Mode**：Diagonal（默认，P 档买 vs P−1 档卖）/ Horizontal（同档）。
- **Ratio**：Default 250% / Standard 300% / Strict 500% / Extreme 1000%，滑杆 250–1000%。
- **Min Rows in Stack**：2/3/4/5/6，默认 3。
- **Max Age**：All / 50 / 100 / 200 bars。

三层视觉（Display）：
1. **Cell Highlights**（默认开）：失衡格该侧加浓（单行失衡浅、堆叠更浓）；Bid×Ask 作用在条上，Delta/Volume 作用在底色。
2. **Stack Bracket**（默认开）：起源蜡烛边缘三段短线括号，买 `]` 在右缘、卖 `[` 在左缘，锚定起源 bar 不前伸。
3. **Retest Ray**（默认关）：从区间价位向右延伸的水平线，价格回测即终止；Keep Filled Rays（终止后淡显保留）、Origin Box（起源 bar 后面加阴影矩形）。

## 7. POC 与 footer

- **POC Marker**：Off / Glow / Ticks / Both（默认 Both）。Glow = POC chip 外发光（同色 alpha 0.35，4px）；Ticks = POC 行左右各一段 6px 短横线。
- **Footer**：宽 bar（LOD 第一档）在 bar 底部画 `V: <总量>`、`D: <delta>` 两行，10px 等宽；D 按符号取买/卖色。

## 8. 附属面板（都是"额外叠加"，不是替代）

- **Side profile**（Display → Show profile，默认关）：停靠在图右缘的竖向 profile，独立缩放，锚定当前/最新 bar，悬停出档位 tooltip；数据与 footprint 同源。
- **Delta strip**（Display → Show delta strip，默认关）：图下方薄面板，bar 级 delta 直方图 + 可选 CVD 线；随时间框重聚合。详见 `delta-histogram.md`。
- **Signal markers**：六种标签叠在任意模式上，详见 `signal-markers.md`。

## 9. 附加功能（Flowsurface 来源，不属于 TapeDelta 复刻，默认关）

- Naked POC 状态机（`NPoc::Naked / Filled{at}`）：开启时 POC chip 用橙色 `#FF9800` 底 + 粗边，Filled 降不透明度；tooltip `POC: 价 | Naked/Filled | Total`。
- ClusterScaling（VisibleRange / Datapoint / Hybrid）：决定 chip 底色的量归一分母；TapeDelta 只有"本 bar 归一"，默认取 Datapoint。
- Tick 自动合并：`footprintTickSize = auto` 时按"行高 ≥ 13px"推导合并倍数。

## 10. 交互与 tooltip

| 操作 | 行为 |
|------|------|
| chart-type 菜单 / 快捷键 1-4 | Candle / Bid×Ask / Delta / Volume |
| 滚轮 | 时间轴缩放（光标锚定）；Ctrl + 滚轮 / 价格轴拖拽 | 价格轴缩放 |
| 双击 | 复位 |
| Hover chip | 单元 tooltip：`Price level · Bid volume / Ask volume · Delta · Imbalance ratio · Aggressor side` |
| Hover bar（截图版式） | `Bar #n · HH:MM` / `LEVEL @ 价  x% of bar` / `Bid  Ask  Δ (+%)` / `Volume` / `Delta (+%)` + Buy/Sell 比例条 / `POC 价 量` / `Max Δ 值 @ 价` / `Levels n` / `SIGNALS` 列表 |
| 设置对话框（面板齿轮，CERE-340） | 四 tab：General（Cluster 模式 / Cell Shape / 色板 / 强度 / 字号 / 量单位 / 数字格式 / Tick）· Detection（堆叠失衡检测）· Display（失衡视觉层 / POC / Side profile / Delta strip / 统计行 / 信号总开关 / CVD / Volume / VRVP / 热图 / 大单）· Signals（六种标签开关 + Cluster Search 规则增删行）；改动即时生效，Save 只是关窗，Reset = 全部回出厂默认，Esc / 背景点击 / × 也关窗 |

## 11. 设置项一览（宿主设置对话框必须一一对应）

宿主 schema = `lib/orderflow-chart-settings.ts` 的 `ORDERFLOW_CHART_FIELD_SPECS`（单一真源，键序 = 单测断言的扁平列表）；tab / 组 / 文案由同文件的 `settingsTabOf` / `settingsGroupOf` / `settingsFieldLabel` 纯函数推导，对话框 = `components/terminal/panels/orderflow-settings-dialog.tsx`（CERE-340）。下表按对话框顺序（tab → 组 → 字段）列出**今天存在的每一个键**，由 `lib/orderflow-chart-settings.test.ts` 逐行核对——改 schema 必须同步改表（测试失败时把期望表从 `os.tmpdir()/ofc-footprint-panel-settings-table.md` 粘回两个 HTML 注释标记之间）。

v1 表里的短名 → 宿主键：stackedImbalances → `showImbalance`、maxAge → `imbalanceMaxAge`、cellHighlights → `imbalanceCellHighlights`、stackBracket → `imbalanceStackBracket`、retestRay / keepFilledRays / originBox → `imbalanceRetestRay` / `imbalanceKeepFilledRays` / `imbalanceOriginBox`、showDeltaStrip → `showDeltaPane`、signals.{abs,imb,div,exh,ua,hvn} → `signalAbs` … `signalHvn`（总开关 `showSignals` 留在 Display = TapeDelta "Display → Signal markers"，六个细项与 Cluster Search 在 Signals tab）、nakedPoc → `showNakedPoc`、tickAuto → `footprintTickSize = 0`。tab 归属规则：§11 v1 点名的键按 v1；其余按标签前缀——General → General，Signals → Signals，Imbalance 检测项 → Detection、视觉项 → Display，其它前缀（Large Trades / Heatmap / Delta / CVD / Volume / VRVP / POC / Statistic / Side profile）→ Display。取值列：select 列全部选项值；`''` = 跟随色板同侧色；bool 默认写 on / off；Cluster Search 五槽 × 10 键压成 10 行（`{n}` = 1–5）。

<!-- settings-table:begin -->
| Tab | 组 | 键 | 取值 | 默认 | 说明（对话框文案） |
|-----|----|----|------|------|--------------------|
| General | Footprint | `clusterKind` | bidAsk / delta / deltaCentered / volume / table / trades / time | bidAsk | Cluster 模式 |
| General | Footprint | `cellShape` | basic / advanced | advanced | Cell Shape |
| General | Footprint | `clusterScaling` | visibleRange / datapoint / hybrid | datapoint | Cluster Scaling（ATAS：chip 底色强度的归一分母） |
| General | Footprint | `maxVolumeFilter` | number | 0 | Max volume filter（档位原始量 < N 不画；0 = 关） |
| General | Footprint | `footprintTickSize` | number | 0 | Tick（价格步长；0 = 自动 = 交易所 tick × 行高合并；BTC 建议 5–25） |
| General | Colors | `footprintColors` | default / classic / sapphire / mono / reversed / inherit | default | Footprint Colors |
| General | Colors | `colorIntensity` | 50 / 75 / 100 / 125 / 150 | 100 | Color Intensity |
| General | Colors | `colorMode` | default / volume / delta / trades / time / custom | default | Color mode（ATAS） |
| General | Colors | `customColorUp` | #0FBF9F / #26A69A / #089981 / #3B7DD8 / #F23645 / #EF5350 / #E23A78 / #FF9800 / #E4B33D / #C9CED6 / #8A8F98 | #0FBF9F | Custom 买色（Color mode = Custom） |
| General | Colors | `customColorDown` | #0FBF9F / #26A69A / #089981 / #3B7DD8 / #F23645 / #EF5350 / #E23A78 / #FF9800 / #E4B33D / #C9CED6 / #8A8F98 | #F23645 | Custom 卖色（Color mode = Custom） |
| General | Text | `fontSize` | xs / s / default / l / xl | default | Font Size |
| General | Text | `minTextWidth` | number | 0 | 最小文本宽（px；chip 可用宽 < N 不画数字；0 = 放得下才画） |
| General | Text | `numberFormat` | auto / raw / k | auto | 数字格式 |
| General | Volume Unit | `volumeUnit` | usd / coin | usd | Volume Unit |
| General | Volume Unit | `volumeColoring` | mono / deltaTinted | mono | Volume Coloring（Volume / Trades / Time 模式） |
| General | Tooltip | `tooltipMode` | bar / cell | bar | 模式（bar = TapeDelta 截图版式；cell = 六行单元版；按住 Alt 临时切 cell） |
| Detection | Imbalance | `showImbalance` | bool | on | Stacked Imbalances（总开关） |
| Detection | Imbalance | `imbalanceMode` | diagonal / horizontal | diagonal | Mode |
| Detection | Imbalance | `imbalanceRatio` | number | 250 | Ratio %（250–1000；Default 250 / Standard 300 / Strict 500 / Extreme 1000） |
| Detection | Imbalance | `minRowsInStack` | 2 / 3 / 4 / 5 / 6 | 3 | Min Rows in Stack |
| Detection | Imbalance | `imbalanceMaxAge` | all / 50 / 100 / 200 | all | Max Age（bars） |
| Detection | Imbalance | `imbalanceMinVolume` | number | 0 | 最小量（ATAS Volume filter；双边之和 < N 不判，0 = 关） |
| Detection | Imbalance | `imbalanceMinDifference` | number | 0 | 最小差（ATAS Minimum difference；绝对差 < N 不判，0 = 关） |
| Detection | Imbalance | `imbalanceOnlyStacked` | bool | off | 只看堆叠（ATAS；隐藏单行失衡） |
| Display | Imbalance | `imbalanceCellHighlights` | bool | on | Cell Highlights（失衡格加浓 + 数字变色） |
| Display | Imbalance | `imbalanceStackBracket` | bool | on | Stack Bracket（起源 bar 边缘 ] / [ 括号） |
| Display | Imbalance | `imbalanceBuyColor` | '' / #0FBF9F / #26A69A / #3B7DD8 / #E4B33D / #FF9800 / #F23645 / #E23A78 / #C9CED6 / #FFFFFF | '' | 买失衡色 |
| Display | Imbalance | `imbalanceSellColor` | '' / #0FBF9F / #26A69A / #3B7DD8 / #E4B33D / #FF9800 / #F23645 / #E23A78 / #C9CED6 / #FFFFFF | '' | 卖失衡色 |
| Display | Imbalance | `imbalanceRetestRay` | bool | off | Retest Ray（区间上下沿向右延伸，价格回测即终止；ATAS Imbalance lines） |
| Display | Imbalance | `imbalanceKeepFilledRays` | bool | off | Keep Filled Rays（已触及线淡显保留） |
| Display | Imbalance | `imbalanceOriginBox` | bool | off | Origin Box（起源 bar 后加阴影框） |
| Display | Imbalance | `imbalanceMaxFilledRays` | number | 20 | 已触及线保留上限（0–500，最近触及者优先） |
| Display | Imbalance | `imbalanceRayLineWidth` | 1 / 2 / 3 | 1 | 射线线宽（px） |
| Display | Imbalance | `imbalanceRayLineStyle` | solid / dashed | solid | 射线线型 |
| Display | POC | `pocMarker` | off / glow / ticks / both | both | Marker |
| Display | POC | `showValueArea` | bool | off | Value Area（bar 级 VAH/VAL 左缘标记；百分比共用 VRVP · 价值区 %） |
| Display | POC | `sessionValueArea` | bool | off | Session VA（POC / VAH / VAL 跨图虚线） |
| Display | POC | `sessionValueAreaRange` | session / visible | session | Session VA 范围 |
| Display | POC | `developingPoc` | bool | off | Developing POC（session 内逐 bar 累计 POC 折线） |
| Display | POC | `showNakedPoc` | bool | off | Naked POC 高亮（未被后续 bar 覆盖 = Naked 橙 2px 边 / Filled 1px） |
| Display | Side profile | `showProfile` | bool | off | Show profile（右缘独立缩放 profile，锚定当前 bar；绘图区按宽度 % 缩窄，不叠在 chip 上） |
| Display | Side profile | `profileBar` | latest / active | latest | 锚定 bar |
| Display | Side profile | `profileType` | volume / delta / bidAsk / trades / time | volume | Profile type（ATAS） |
| Display | Side profile | `profileWidthPct` | number | 12 | 宽度 %（6–20，占绘图区宽） |
| Display | Delta | `showDeltaPane` | bool | off | Show delta strip（主图下方 72px 薄面板，可拖；画法 / 累计线见 Delta · 组） |
| Display | Delta | `deltaStripStyle` | bars / candles | bars | Style |
| Display | Delta | `showCumulativeLine` | bool | off | 累计线（运行累计 delta，1.5px） |
| Display | Delta | `cumulativeReset` | never / session / daily | never | 累计重置（ATAS） |
| Display | Statistic | `showStatsPane` | bool | on | 底部统计行（ATAS Cluster Statistic；点标题折叠、拖手柄调高） |
| Display | Statistic | `statsRowVolume` | bool | on | 行 · Volume |
| Display | Statistic | `statsRowDelta` | bool | on | 行 · Delta |
| Display | Statistic | `statsRowDeltaPct` | bool | on | 行 · Delta % |
| Display | Statistic | `statsRowSessionDelta` | bool | off | 行 · Session Δ |
| Display | Statistic | `statsRowMaxDelta` | bool | off | 行 · Max Δ |
| Display | Statistic | `statsRowMinDelta` | bool | off | 行 · Min Δ |
| Display | Statistic | `statsRowBid` | bool | off | 行 · Bid |
| Display | Statistic | `statsRowAsk` | bool | off | 行 · Ask |
| Display | Statistic | `statsRowTrades` | bool | off | 行 · Trades（需数据源提供，历史为 —） |
| Display | Statistic | `statsRowTime` | bool | off | 行 · Time（需数据源提供，历史为 —） |
| Display | Statistic | `statsRowMaxVolumePrice` | bool | off | 行 · Max Vol @ |
| Display | Statistic | `statsRowVwap` | bool | off | 行 · VWAP |
| Display | Signals | `showSignals` | bool | off | 信号标记总开关（TapeDelta 六种标签 ABS / IMB / DIV / EXH / UA / HVN；细项见 Signals · 组） |
| Display | CVD | `showCvdPane` | bool | off | CVD 子面板（S4 接入前为旧版面板） |
| Display | CVD | `cvdStyle` | line / candles / bars | line | Style |
| Display | CVD | `cvdSource` | futures / spot / both | futures | Source（宿主暂无 spot 流：spot / both 降级为 futures） |
| Display | CVD | `cvdReset` | never / session / daily | never | 累计重置（ATAS） |
| Display | CVD | `cvdShowDeltaHistogram` | bool | on | 底部 delta 直方图 |
| Display | CVD | `cvdShowDivergence` | bool | off | 背离线 |
| Display | CVD | `cvdDivergenceKinds` | regular / hidden / both | regular | 背离类型 |
| Display | CVD | `cvdReliableSegments` | bool | off | reliable 段虚线（Flowsurface 附加） |
| Display | Volume | `showVolumeOverlay` | bool | off | 叠加（主图底部 20%） |
| Display | Volume | `volumeColorMode` | classic / pressure / delta | classic | 着色 |
| Display | Volume | `volumeMaPeriod` | number | 20 | MA 周期（2–200） |
| Display | Volume | `showVolumeMa` | bool | on | MA 线 |
| Display | Volume | `showClimax` | bool | on | CLX 高潮标记（量 > MA×2.5 且影线 ≥ 40%） |
| Display | Volume | `volumeMinFilter` | number | 0 | 最小量过滤（0 = 不过滤） |
| Display | VRVP | `showVolumeProfile` | bool | off | 量分布侧栏 |
| Display | VRVP | `vrvpType` | volume / delta / bidAsk / trades | volume | Profile type |
| Display | VRVP | `valueAreaPct` | number | 70 | 价值区 %（1–100） |
| Display | VRVP | `vrvpRange` | visible / session / fixed | visible | 范围 |
| Display | VRVP | `showVrvpPocLine` | bool | on | POC 跨图虚线 |
| Display | VRVP | `volumeProfileWidth` | number | 80 | 最大宽度（px） |
| Display | Heatmap | `showHeatmap` | bool | on | Orderbook Heatmap（背景） |
| Display | Heatmap | `heatmapVisibility` | number | 78 | Heatmap 可见度 %（0 = 关；顶栏滑杆同值） |
| Display | Heatmap | `heatmapColorScheme` | viridis / thermal / ocean / plasma / inferno / cyanFire / greenGlow / magma / rg / by / br / mono | viridis | Heatmap Color Scheme |
| Display | Heatmap | `heatmapLabels` | bool | on | Heatmap 格子标量（格宽 ≥ 28px 且行高 ≥ 12px） |
| Display | Heatmap | `bigOrderLabelMinNotional` | number | 0 | 大单标数阈值（名义价值，0 = 关；ATAS DOM Levels） |
| Display | Heatmap | `showDepthProfile` | bool | off | Depth Profile（右缘累计 bid 现价下 / ask 现价上） |
| Display | Heatmap | `depthProfileSource` | heatmap / live / both | heatmap | Profile Source |
| Display | Heatmap | `depthProfileBrightness` | dim / soft / normal / bright / vivid | normal | Profile Brightness |
| Display | Heatmap | `depthProfileLength` | number | 100 | Profile Length %（30–200；100 = 绘图区宽 9%） |
| Display | Heatmap | `showWallSignals` | bool | off | Wall Signals（连续 ≥ 3 列 = 墙 `W 12.4M`；消失未触及 = pulled ×；吃掉后 ≤ 2 列回填 = iceberg ↻） |
| Display | Heatmap | `wallMinNotional` | number | 0 | 墙阈值（名义价值，0 = 自动 p90） |
| Display | Heatmap | `showHeatmapMagnifier` | bool | on | Magnifier（悬停热图格 Price \| Time \| Depth） |
| Display | Large Trades | `largeTradeMinNotional` | number | 300 | 入池阈值（手数） |
| Display | Large Trades | `maxBubblesPerBar` | number | 3 | 每根 bar 最多气泡数 |
| Display | Large Trades | `largeTradeStyle` | flat / 3d | flat | 风格 |
| Display | Large Trades | `largeTradeShape` | circle / square / triangle | circle | Marker 形状 |
| Display | Large Trades | `largeTradeBubbleScale` | number | 100 | Bubble scale（%，50–200） |
| Display | Large Trades | `largeTradeNotionalMin` | number | 0 | Min notional（USD，0 = 自动 80 分位） |
| Display | Large Trades | `largeTradeNotionalMax` | number | 0 | Max notional（USD，0 = 自动最大值） |
| Display | Large Trades | `largeTradeShowLabels` | bool | on | 气泡内 USD 标签 |
| Display | Large Trades | `largeTradeWhaleThreshold` | number | 0 | Whale 阈值（USD，0 = 自动前 5%） |
| Display | Tick Heatmap | `chartType` | candle / footprint / tickHeatmap | footprint | 主图类型（顶栏 chart-type 菜单同值） |
| Display | Tick Heatmap | `tickColumnWidth` | number | 4 | 列宽 px（每 snapshot 一列，2–12） |
| Display | Tick Heatmap | `tickRowHeight` | number | 0 | 行高 px（0 = 自动铺满深度范围；2–40） |
| Display | Tick Heatmap | `tickPriceGrouping` | number | 0 | tick 聚合倍数（0 = 自动按行高推导；≥ 1 每行合并 N tick） |
| Signals | Signals | `signalAbs` | bool | on | ABS 吸收（极值端 chip 描边 + 标签） |
| Signals | Signals | `signalImb` | bool | on | IMB 失衡堆叠（圆点 + 标签，买右卖左） |
| Signals | Signals | `signalDiv` | bool | on | DIV 背离（bar 底金色 ▲ / ▼ + 标签） |
| Signals | Signals | `signalExh` | bool | on | EXH 衰竭（bar 顶 / 底紫色圆环 + 标签） |
| Signals | Signals | `signalUa` | bool | on | UA 未完成拍卖（极值档右侧短横 + 标签） |
| Signals | Signals | `signalHvn` | bool | on | HVN 高量节点（POC 行右侧标签） |
| Signals | Cluster Search | `clusterSearch{n}Enabled` | bool | off | 启用（n = 1–5） |
| Signals | Cluster Search | `clusterSearch{n}VolumeGte` | number | 0 | Volume ≥（档位原始量；0 = 不限）（n = 1–5） |
| Signals | Cluster Search | `clusterSearch{n}DeltaGte` | number | 0 | Delta ≥（> 0 生效；0 = 不限）（n = 1–5） |
| Signals | Cluster Search | `clusterSearch{n}DeltaLte` | number | 0 | Delta ≤（< 0 生效；0 = 不限）（n = 1–5） |
| Signals | Cluster Search | `clusterSearch{n}TradesGte` | number | 0 | Trades ≥（需数据源提供；0 = 不限）（n = 1–5） |
| Signals | Cluster Search | `clusterSearch{n}TimeGte` | number | 0 | Time ≥（秒，需数据源提供；0 = 不限）（n = 1–5） |
| Signals | Cluster Search | `clusterSearch{n}BidAskRatioGte` | number | 0 | Bid:Ask ≥（主动卖占优；0 = 不限）（n = 1–5） |
| Signals | Cluster Search | `clusterSearch{n}AskBidRatioGte` | number | 0 | Ask:Bid ≥（主动买占优；0 = 不限）（n = 1–5） |
| Signals | Cluster Search | `clusterSearch{n}Color` | #0FBF9F / #26A69A / #089981 / #3B7DD8 / #F23645 / #EF5350 / #E23A78 / #FF9800 / #E4B33D / #C9CED6 / #8A8F98 | #E4B33D / #3B7DD8 / #FF9800 / #E23A78 / #C9CED6（槽 1–5） | 高亮色（n = 1–5） |
| Signals | Cluster Search | `clusterSearch{n}Style` | fill / border / text | fill | 样式（n = 1–5） |
<!-- settings-table:end -->

## 12. 数据要求

| 数据 | 来源 | 备注 |
|------|------|------|
| 逐笔成交 `{ts, price, qty, isBuyerMaker}` | Binance aggTrade | `isBuyerMaker=true` → 主动卖 → bid 列（CEX 约定，`docs/compatibility/status.md` 已核验） |
| tick size | 交易所 `PRICE_FILTER.tickSize` | BTC 永续建议 5–25，ETH 0.5–2.5，SOL 0.05–0.25 |
| USD 名义 | qty × price | Volume Unit = USD 时 |

## 13. 验收（机器可判定 + 人工）

- 单测：三模式 × 两 shape 的 chip 几何（宽度公式、居中、间距）；LOD 三档切换阈值；六色板 token；失衡 tint 两档强度 + 括号位置；POC marker 四态；footer 出现条件；tooltip 文案。
- 视觉（gstack browse，1280×900，AAPL fixture + BTC 实时）：与 `advanced-01.png` / `settings-01.png` 并排对照——bar 间留白、chip 不撑满、白字、footer、括号、POC 金色。
- 性能：500 根可见 bar × 30 行 60fps（Canvas2D 回退 ≥ 30fps）。

## 14. TapeDelta 功能对照

| TapeDelta 功能 | 本 spec |
|---------------|--------|
| Bid×Ask / Delta / Volume（Mono·Delta-tinted） | §2 |
| Cell Shape Basic / Advanced | §3 |
| LOD（labels → blocks → candles） | §4 |
| 六色板 + Intensity + Font Size + Volume Unit | §5 |
| Stacked Imbalances：Mode / Ratio / Min Rows / Max Age；Highlights / Bracket / Retest Ray | §6 |
| POC Marker Off/Glow/Ticks/Both；footer V/D | §7 |
| Side profile / Delta strip / Signal markers | §8 |
| 单元 & bar tooltip | §10 |
| Naked POC（Flowsurface） | §9（附加） |
