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
| 设置对话框 | General（Colors / Intensity / Cell Shape / Font Size / Volume Unit / Volume Coloring）· Detection · Display · Signals；改动即时生效，Save 只是关窗 |

## 11. 设置项一览（宿主设置抽屉必须一一对应）

| 分组 | 键 | 取值 | 默认 |
|------|----|------|------|
| General | footprintColors | default / classic / sapphire / mono / reversed / inherit | default |
| General | colorIntensity | 50 / 75 / 100 / 125 / 150 | 100 |
| General | cellShape | basic / advanced | advanced |
| General | fontSize | xs / s / default / l / xl | default |
| General | volumeUnit | usd / coin | usd |
| General | volumeColoring | mono / deltaTinted | mono |
| Detection | stackedImbalances | bool | on |
| Detection | imbalanceMode | diagonal / horizontal | diagonal |
| Detection | imbalanceRatio | 250–1000 (%) | 250 |
| Detection | minRowsInStack | 2–6 | 3 |
| Detection | maxAge | all / 50 / 100 / 200 | all |
| Display | cellHighlights | bool | on |
| Display | stackBracket | bool | on |
| Display | retestRay / keepFilledRays / originBox | bool | off / off / off |
| Display | showProfile | bool | off |
| Display | showDeltaStrip | bool | off |
| Display | signals.{abs,imb,div,exh,ua,hvn} | bool | 全 on |
| Display | pocMarker | off / glow / ticks / both | both |
| 附加 | nakedPoc / clusterScaling / tickAuto | — | off / datapoint / off |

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
