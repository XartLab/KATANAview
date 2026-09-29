# FEATURE-SPEC：DOM Widget（v2 · 复刻 TapeDelta DOM widget + ATAS ChaseTracker）

> v2 定稿依据（2026-09-05，CERE-343）：TapeDelta 官方文档 Web App → Terminal → Widgets → **DOM**（六列 / 四标记 / 七项设置 / 一条交互）、
> Widgets → **Orderbook**（同簿另一视图："The Order Book widget is the chart-terminal-docked version"，DOM 是 "bookmap-style orderflow DOM
> (different view onto the same book)"）、Side panel → **Walls**（forming / held / absorbing / pulled / breached / iceberg 生命周期词汇与
> "~$500k-$1M for liquid pairs" 阈值建议）、Charting Library → **DOM Ladder**（`createDomLadderBridge` 选项：`tickSize` / `pricePrecision` /
> `visibleRows=40` / `textScale` / `fillIntensity` / `qtyDisplayUsd`；喂数：`pushBook` / `appendTrade` / `pushDomVol` / `setWalls`）。
> **复刻边界**：行为与视觉以公开文档文字为准（本轮四页均无可引用截图，视觉细节一律标 **我们的实现值**）；不读闭源 wasm/js、不新增 npm 依赖、
> Web only（`docs/compatibility/scope.md` 红线）。
> **ATAS 侧**（ChaseTracker / Best bid-ask 高亮 / DOM levels）来自 `dom-chasetracker.md`（Flowsurface 来源，v1）与 `COMPARISON/atas-features.md` §5，
> 作为附加功能并入 §4；与 TapeDelta 文档冲突处以 TapeDelta 为准，冲突清单见 §4.4。

| 项目 | 内容 |
|------|------|
| Feature | DOM widget — 六列阶梯（SELL / BID / PRICE / ASK / BUY / Δ）× 四种标记（Wall / Pulled wall / Absorption / Iceberg）× ATAS ChaseTracker |
| User Story | Story 6（DOM 追逐）+ 盘口阅读（USER-STORIES.md） |
| Priority | P1（PRD v2 复刻范围表："DOM widget … 另立 PRD（order-book 面板） · 有 Smart DOM · 后续"） |
| 复刻基准 | TapeDelta Web App Terminal · DOM widget；Charting Library · DOM Ladder |
| 宿主 | `components/terminal/panels/order-book.tsx`（`ORDER_BOOK_SPEC`，type `orderbook`，命令 `DEPTH` / `DOM` / `OB`） |
| 复刻依据 | <https://tapedelta.com/docs/web-app/terminal/widgets/dom> · <https://tapedelta.com/docs/charting-library/dom-ladder> · <https://tapedelta.com/docs/web-app/terminal/widgets/orderbook> · <https://tapedelta.com/docs/web-app/terminal/side-panel/walls> |

---

## 1. 一行的解剖（视觉规范核心）

```
   SELL        BID      │  PRICE  │     ASK        BUY        Δ
 ░░ 2.1     ▓▓▓▓ 118    │ 67 502  │  ─             ░ 0.4     −1.7      ← ask 侧行（PRICE 之上）：BID 列空，ASK 列有挂单
 ▓▓▓ 9.8    ▓▓ 64  ▮    │ 67 501  │  ─             ░ 1.2     −8.6      ← ▮ = Wall 图标（BID 侧，见 §2.1）
 ═══════════════════════╪═════════╪══════════════════════════════════  ← spread 行（来自 Orderbook widget 的 "Spread band"，见 §1.5）
 ▓▓▓▓ 40.2  ▓▓▓ 210 ³   │ 67 500  │  ─             ▓ 18.0    −22.2     ← LTP 行：整行常亮（不是闪一下）；³ = Iceberg 补单次数上标
 ░ 2.0      ▓ 95        │ 67 499  │  ─             ▓▓ 7.5    +5.5      ← bid 侧行
 ─           ─          │ 67 498  │  ▓▓ 130        ▓▓▓ 12.3  +12.3     ← 只有 ASK 挂单的行出现在 PRICE 之上；本行示意"曾经在上方"的历史打印（SELL/BUY 不随簿翻转）
```

### 1.1 六列定义（原文 → 复刻规则）

| 列 | TapeDelta 原文（verbatim） | 数据 | 颜色 / 热度 | 对齐 |
|----|---------------------------|------|-------------|------|
| **SELL** | "Aggressive sell volume that has traded at each price during the configured lookback window. The redder the cell, the heavier the print." | lookback 窗内该价位**主动卖**成交量 Σ（`isBuyerMaker=true` / `side='sell'`） | 底色 `--term-down`，alpha 按 §1.3 | 右 |
| **BID** | "Current resting bid size at the price." | 当前该价位**买挂单量**（L2 快照） | 底色 `--term-up` 深度条，alpha 按 §1.3；空档不画 | 右 |
| **PRICE** | "The price level. Tick-spaced; LTP row highlighted." | tick 网格价（`tickSize` 对齐，`pricePrecision` 位小数） | 中性色；LTP 行按 §1.4 常亮 | 中 |
| **ASK** | "Current resting ask size at the price." | 当前该价位**卖挂单量** | 底色 `--term-down` 深度条 | 左 |
| **BUY** | "Aggressive buy volume that has traded at each price during the lookback. The greener the cell, the heavier the print." | lookback 窗内该价位**主动买**成交量 Σ | 底色 `--term-up`，alpha 按 §1.3 | 左 |
| **Δ** | "BUY − SELL volume at that row, color-coded green for positive (buyer-dominated) and red for negative." | `buy − sell`（同一行、同一 lookback） | 文字色：正 `--term-up`、负 `--term-down`、0 灰（`.dim`）；带符号 | 右 |

规则：
- **一行 = 一个 tick 档**（`tickSize`；Charting Library："Price increment between rows (e.g. `0.5` for BTCUSDT)"）。可见行数 = `rowCount`（§3），
  以 LTP 行为中心上下各 `rowCount/2` 档；行高 19px（现有 `.dom-row`，`app/terminal.css:3147`），文本 11px 等宽，`textScale` 0.7–1.5 乘在字号上。
- **SELL / BUY 只跟价位走，不跟簿翻转**：一个价位从 ask 侧变成 bid 侧，它的历史打印仍留在原行（桶按 price 键，与簿无关）。
- **BID / ASK 互斥**：同一价位在正常簿里只有一侧有挂单；另一侧格子留空（画 `─` 或空），不画 0。
- **数值格式**（Charting Library `qtyDisplayUsd`）：`false` = 基础币数量（2 位小数，≥ 1000 用 `1.2K`）；`true` = quote 名义（`qty × price`，`1.2K / 3.4M`，
  原文："the depth / aggregate / delta numerals show in **quote-notional** (qty × price) instead of base-coin qty"）。
- **Δ 列可关**（设置 `showDeltaColumn`）：关闭时列节点不渲染（沿用 order-book.tsx 列显隐的"未勾选的列不残留 DOM 节点"约定）。

### 1.2 列顺序与网格

`grid-template-columns` 固定六段：`SELL 1fr | BID 1fr | PRICE 72px | ASK 1fr | BUY 1fr | Δ 0.8fr`（**我们的实现值**；Charting Library 只给了
"horizontal depth bars revealing resting liquidity per price level"）。BID 深度条从 PRICE 向左长，ASK 深度条从 PRICE 向右长（面向中轴），
SELL / BUY 是整格底色而非条——两种视觉区分"挂单（条）"与"成交（格）"。

### 1.3 每格热度（Heatmap intensity）

文档只有定性描述（"The redder the cell, the heavier the print"；设置项 "Heatmap intensity — Color-saturation aggressiveness"；
Charting Library `fillIntensity`："0..1 scale on bid / ask / delta fill alphas"）。**我们的实现值**：

```
alpha(v) = clamp( 0.10 + 0.80 × (v / vmax)^0.7 × heatmapIntensity , 0.06 , 1.0 )     v > 0
alpha(0) = 0（不画）
```

- `vmax` = 可见行内同类格子非零值的 **95 分位**（与 `orderbook-heatmap.md` §1 "默认自适应（95 分位）"一致），钳到 ≥ 1；
  SELL 与 BUY 共用一个 `vmax`（买卖热度可直接对比），BID 与 ASK 共用另一个。
- `heatmapIntensity` ∈ [0.1, 1.0]，默认 0.6；乘在 alpha 上，钳到 [0.06, 1]。
- 指数 0.7 让小量也能看见（线性会让 90% 的格子接近透明）。
- 实现载体：每格写 CSS 变量 `--heat`（`style={{'--heat': alpha}}`），底色 `color-mix(in srgb, var(--term-up) calc(var(--heat) * 100%), transparent)`；
  WebGPU 背景路径（`lib/vgpu-dom-background-renderer.ts`）把同一 alpha 传进 `ratio`。

### 1.4 LTP 行高亮

原文："Last-trade-price row is highlighted at all times"。**我们的实现值**：
- 行级 class `.dom-row.is-ltp`：整行底色 `color-mix(in srgb, var(--md-sys-color-primary) 14%, transparent)`，PRICE 格左缘 2px `--md-sys-color-primary` 实线；
  **常亮**，只在 LTP 移动到别的行时转移，不做 0.5s 闪烁（现有 `.dom-row.is-last` 的 `dom-last-flash` 动画是"最新成交闪一下"，语义不同，改为 LTP 转移瞬间的附加动画）。
- LTP 行同时是 best bid 或 best ask 行时，LTP 高亮优先（best 高亮 10% 底色被覆盖，PRICE 格的 2px 侧线保留 best 那侧的颜色）。
- LTP 行上仍画最新成交方向点 `.dom-last-dot`（买绿 / 卖红，现有）。
- 交易所无成交（Binance 连接中 / A 股盘外）时不存在 LTP 行，任何行都不得伪装为 LTP（evidence-chain）。

### 1.5 Spread 行与 header

DOM widget 文档没有 spread 行；同簿的 Orderbook widget 有 "Spread band — Centre — last-trade price strip with arrow showing tick direction"。
**我们保留现有 `dom-spread-row`**（`order-book.tsx:862-868`），文案 `价差 <spread>` + 最新成交方向箭头 ▲/▼（**我们的实现值**）。
面板 header 保留 `价差` 徽章 + 数据源徽章（BINANCE USDS-M · LIVE / FIXTURE PLAYBACK）。

### 1.6 交互

| 操作 | 行为 | 出处 |
|------|------|------|
| 点击价格行 | "Clicking a price row seeds the Trade widget with a Limit at that price." → 本仓：`attemptIntent('limit', {price, side})` 走 Execution Gateway，默认锁定 100% REJECTED（现有 `order-book.tsx:980,1039`） | DOM widget |
| 双击 PRICE | 居中到 LTP 行（`ltpFollow` 关闭时的手动居中） | 现有 |
| 悬停行 | 行高亮（"The ladder paints its own row-highlight on hover"）+ tooltip：`价 · BID/ASK 挂单 · SELL/BUY (lookback) · Δ · 标记状态` | DOM Ladder |
| 滚轮 | 上下滚档；`ltpFollow` 打开时 3s 无操作后回中（**我们的实现值**） | — |

## 2. 四种标记的可判定定义

文档对四种标记只有一句话定性描述。下表每条：**原文** → **可判定定义（我们的实现值）** → **视觉** → **消失条件**。
全部判定是纯函数 `lib/dom-markers.ts`（输入：该价位的 **毫秒时间戳** 样本环 + 成交环 + 选项；输出：状态枚举），UI 只上色。

### 2.1 Wall（墙）

- 原文："Large resting order persisting at a level. Highlighted with a wall icon on the BID or ASK side; pulses subtly when the wall grows."
- Walls 面板状态原文：forming = "wall just appeared but hasn't crossed the size threshold for 'held'."；held = "wall above threshold and not shrinking faster than refill."
- **判定**（价位 L、侧 S，当前时刻 t）：
  1. `size(L,S,t) ≥ wallThreshold`（设置项 "Wall threshold — Minimum size for wall tagging"；单位随 `qtyDisplayUsd`，见 §3）；
  2. 且从首次满足 1 起**连续**满足 1 的时长 ≥ `wallPersistMs`（默认 2000ms，**我们的实现值**，对应 forming → held 的 "persisting"）；
  3. 满足 1 不满足 2 = `forming`（不画图标，只算状态）；满足 1 和 2 = `held` = **画 Wall**。
- **视觉**：BID/ASK 格外缘 2px 侧线（复用现有 `.is-large-order` 的 inset box-shadow，`terminal.css:5027-5033`）+ 格内 ▮ 图标（`md-icon` `view_column` 或字符 ▮，10px）；
  **脉冲**：`size(t) > peak(t⁻) × 1.10` 时加 class `.is-growing` 300ms（scale 1 → 1.04 → 1，**我们的实现值**："pulses subtly when the wall grows"）。
- **消失**：size 跌破 `wallThreshold × 0.7` → 转 §2.2 Pulled 判定或 breached；成交穿过（LTP 越过 L）→ `breached`，图标立即移除。

### 2.2 Pulled wall（撤墙）

- 原文："A wall that's been removed in the last few seconds (the trader pulled their order)."；Walls 面板：pulled = "owner cancelled before price reached it."；breached = "price traded through the wall; the wall is now history."
- **判定**：
  1. 该价位在过去 `pulledWindowMs`（默认 5000ms，**我们的实现值**，"last few seconds"）内曾为 `held`；
  2. 且当前 `size ≤ peak × pulledCollapseFrac`（默认 0.3，复用 `DOM_SIGNAL_DEFAULTS.spoofCollapseFrac`）；
  3. 且窗内 **LTP 未触及 L**（`|LTP − L| ≥ 1 tick` 全程成立）——触及即 `breached`（被吃掉），不是 pulled；
  4. 且窗内该价位成交量 `< peak × 0.2`（**我们的实现值**：被吃掉 80% 以上不算"撤"）。
- **视觉**：空心 ▯ 图标 + 原深度条的"残影"（alpha 0.35 线性衰减到 0，历时 `pulledWindowMs`）；`.is-pulled` class。
- **消失**：`pulledWindowMs` 到期，或该价位重新 `held`。

### 2.3 Absorption（吸收）

- 原文："Sustained aggressive print into a level without the resting depth being consumed. The level glows briefly."；Walls 面板：absorbing = "actively being eaten by aggressors; size shrinking but level not breaking."
- **判定**（价位 L、被打的一侧 S：sell 打 bid / buy 打 ask）：在最近 `absorptionWindowMs`（默认 3000ms，**我们的实现值**）内
  1. 打入 L 的主动成交 **笔数 ≥ absorptionMinPrints**（默认 5，复用现值）且 **量 ≥ absorbMult × 窗内单笔均量**（默认 4×，复用现值）；
  2. 且 `size(L,S, 窗末) ≥ absorbRetainFrac × size(L,S, 窗首)`（默认 0.7，**我们的实现值**："without the resting depth being consumed"——现有 `computeAbsorption` 没有这一条）；
  3. 且窗内 LTP 波动 ≤ `absorptionRangeTicks`（默认 3 tick，复用现值）。
- **视觉**："glows briefly"：该行 S 侧格子外发光 `box-shadow: 0 0 6px var(--term-*)` alpha 0.45 → 0，历时 800ms（**我们的实现值**），`.is-absorbing`；可重触发，冷却 800ms。
- **消失**：动画结束即消失（吸收是事件，不是状态）；Walls 面板里该墙状态保持 `absorbing` 直到 size 回升或被穿。

### 2.4 Iceberg（冰山）

- 原文："Resting depth that refills as it's eaten. The refill count appears as a small superscript on the BID / ASK cell."；Walls 面板：iceberg = "wall keeps refilling after partial consumption; flagged separately."
- **判定**（价位 L、侧 S）：一次 **refill 事件** = 观察到 L 处成交 q（成交环）且 `size` 下降 ≥ 0.8q 后，在 `icebergWindowMs`（默认 2000ms，**我们的实现值**）内
  `size` 回升到 ≥ `icebergRefillFrac × 成交前 size`（默认 0.8，**我们的实现值**），期间 LTP 未越过 L。
  `refillCount(L,S)` = 最近 `icebergMemoryMs`（默认 60 000ms）内的 refill 事件数；`refillCount ≥ icebergMinRefills`（默认 2）→ **画 Iceberg**。
- **视觉**：BID/ASK 格右上角上标 `<sup>` 显示 `refillCount`（8px，≥ 10 显示 `9+`）；`.is-iceberg`；设置 `showIcebergRefills` 关闭时不渲染上标（状态仍算，供 tooltip / Walls 列表）。
- **消失**：`icebergMemoryMs` 内无新 refill 且 count 归零，或价位被穿（breached）。

### 2.5 单价位墙生命周期（Walls 面板原文 → 状态机）

原文顺序："forming → held → absorbing / pulled / breached"，iceberg "flagged separately"。

```
none ──size≥thr──► forming ──持续≥wallPersistMs──► held ──┬─ 被打且 depth 留存 ──► absorbing ──┐
  ▲                   │                                    ├─ size≤0.3×peak 且未触价 ──► pulled ─┤
  │                   └─ size<thr ──► none                 └─ LTP 越过 L ──► breached ──────────┤
  └────────────────────────── pulledWindowMs 到期 / 重新 held ◄───────────────────────────────────┘
  iceberg = 独立布尔旗（refillCount ≥ 2），可与 held / absorbing 并存
```

Walls 面板每行字段（原文）："Side — Bid (green) or Ask (red)." / "Price — Wall price level." / "Notional — Current size in the quote currency." /
"Peak — Largest size the wall reached." / "Age — Time since the wall first appeared." / State / "Action — Right-click for follow / alert / set order at price."
→ 本 spec 的 tooltip 与（可选）Walls 列表沿用这七个字段名。

### 2.6 与现有 `lib/dom-signals.ts` 的关系

| 现有信号 | 现有判定 | 本 spec 标记 | 差异 |
|----------|----------|-------------|------|
| `computeWalls` | size ≥ 全簿均值 × 4（瞬时） | Wall（held） | 缺 persist 时长、缺绝对阈值、无 peak / age |
| `computeSpoofing` | best ±1 tick 内尖峰 ≥ 3× 又 ≤ 0.3× | Pulled wall 的前身 | 只看 best 附近；不区分 pulled / breached；按样本数不按 ms |
| `computeAbsorption` | 最近 40 笔、价不动 3 tick、某档量 ≥ 4× 均笔 | Absorption | 缺 "resting depth 未被吃掉" 条件；按笔数不按 ms |
| （无） | — | Iceberg | 全新 |
| `computeObi / computeGaps / computeAggressiveTrades / computeDomVolumeAccumulator` | — | 不在 TapeDelta DOM 范围 | 保留为信号条（默认关） |

结论：**新建 `lib/dom-markers.ts`（毫秒窗 + 按价位状态机），不改 `dom-signals.ts` 的既有语义**；`DomHistory.pushLevel/pushPrint` 已带 `ts` 参数（`lib/dom-history.ts:83,93`），
但 `levelCapacity=24` 样本对 100ms 深度流只有 2.4s 记忆——需按 ms 窗口扩容或改为时间驱逐。

## 3. 设置项一览（宿主设置抽屉 General tab 必须一一对应）

TapeDelta 七项（原文说明；**文档未给任何默认值**，默认列全部为 **我们的实现值**）+ Charting Library 选项 + 标记阈值 + 保留的 ATAS 项。

| 分组 | 键 | 取值 | 默认 | 出处 / 说明 |
|------|----|------|------|------------|
| TapeDelta | `lookbackWindow` | 30s / 1m / 3m / 5m（秒数 30–300） | 60 | "Lookback window — Aggregation period for BUY/SELL columns"；正文 "typically 30s–5min"、"typically 1 and 3 minutes" |
| TapeDelta | `rowCount` | 20–80（偶数） | 40 | "Row count — Price levels displayed total"；Charting Library `visibleRows` 默认 40，"30-60 covers most use cases" |
| TapeDelta | `ltpFollow` | bool | on | "LTP follow — Auto-centres on last-trade price movement" |
| TapeDelta | `wallThreshold` | 数值（单位随 `qtyDisplayUsd`：quote 名义 / 基础币） | 500 000（USDT 名义）；非 USD 计价品种回落相对模式 `wallMult=4`× 同侧非零均值 | "Wall threshold — Minimum size for wall tagging"；Walls 面板 "~$500k-$1M for liquid pairs" |
| TapeDelta | `heatmapIntensity` | 0.1–1.0（步 0.1） | 0.6 | "Heatmap intensity — Color-saturation aggressiveness"；Charting Library `fillIntensity` "0..1 scale" |
| TapeDelta | `showDeltaColumn` | bool | on | "Show delta column — Toggle per-row delta cell" |
| TapeDelta | `showIcebergRefills` | bool | on | "Show iceberg refills — Toggle iceberg superscript marker" |
| Charting Library | `tickSize` | 交易所 `PRICE_FILTER.tickSize` 的整数倍 | 交易所值（BTC 永续建议 0.5–5） | `tickSize: number` 默认 1 |
| Charting Library | `pricePrecision` | 0–6 | 由 tickSize 推导（现有 `decimals`） | `pricePrecision` 默认 2 |
| Charting Library | `textScale` | 0.7–1.5 | 1.0 | "Global font-size multiplier (0.7-1.5)" |
| Charting Library | `qtyDisplayUsd` | bool | false | "If true, the depth / aggregate / delta numerals show in quote-notional" |
| 标记阈值 | `wallPersistMs` | 500–10 000 | 2000 | §2.1 |
| 标记阈值 | `pulledWindowMs` / `pulledCollapseFrac` | 1000–15 000 / 0.1–0.5 | 5000 / 0.3 | §2.2 |
| 标记阈值 | `absorptionWindowMs` / `absorbRetainFrac` | 1000–10 000 / 0.5–0.9 | 3000 / 0.7 | §2.3；`absorptionMinPrints=5`、`absorbMult=4`、`absorptionRangeTicks=3` 复用 `DOM_SIGNAL_DEFAULTS` |
| 标记阈值 | `icebergWindowMs` / `icebergRefillFrac` / `icebergMinRefills` / `icebergMemoryMs` | — | 2000 / 0.8 / 2 / 60 000 | §2.4 |
| ATAS（§4.1） | `chase.minConsecutive` / `chase.maxIntervalMs` / `chase.showRange` / `chase.showPanel` | — | 4 / 5000 / on / off | `dom-chasetracker.md` §5（`fade_threshold` 删除，见 §4.4） |
| ATAS（保留） | `mode` / `autoCentre` / `pnlDisplay` / `notesEnabled` / `signalsEnabled` | 现有 | onlyDom / true / ticks / false / false | `order-book.tsx:123-149`；`ltpFollow=on` 时居中目标从 best 行改为 LTP 行（`autoCentre` 只在 `ltpFollow=off` 时生效） |
| Orderbook widget（可选） | `groupTick` | 1× / 5× / 10× tickSize | 1× | "Group stepper — 0.1 / 1 / 10 / 100"；Charting Library "Aggregated ASK sizes at 5-tick aggregation" |

设置改动即时生效，不重置标记状态机与 lookback 桶（与 `dom-chasetracker.md` §6 "实时生效，不重置状态机" 一致）。

## 4. ATAS 结合（附加功能，默认按表 §3 开关）

### 4.1 ChaseTracker：Idle / Chasing / Fading 状态机（来自 `dom-chasetracker.md`，本节为修订版）

输入：每一帧 L2 更新的 `{bestBid, bestAsk, ts}`；**一个 "tick" = 一帧 best 价变化事件**（不是价格 tick，也不是时间片）。追踪对象是 **被追的一侧**：
bid 连续上移 = 买方追价（direction Up，跟踪 bestBid）；ask 连续下移 = 卖方追价（direction Down，跟踪 bestAsk）。

```
Idle ──同向连续移动 ≥ chase.minConsecutive(4) ──► Chasing ──best 不再移动（1 帧 Unchanged）──► Fading
  ▲                                                  │  同向再动 → consecutive++ 留在 Chasing         │ 同向再动 → 回 Chasing（保留 start）
  │                                                  │  反向移动 → Fading                            │ 反向连续 ≥ 4 → 新 Chasing（反向）
  └──── Fading 超过 chase.maxIntervalMs(5000) 无同向移动 ◄───────────────────────────────────────────┘
```

- Idle 侧需要独立的 `pendingRun {direction, count, startPrice}` 计数器（原文只在 Chasing 里定义 `consecutive`，Idle → Chasing 的 "consecutive ≥ 4" 无处累计，本版补上）。
- alpha：Chasing = 1.0；Fading = `(1 − 1/(1 + consecutive)) / (1 + fadeSteps)`（原文公式保留；原文示例算错，见 §4.4）。
- 视觉（原文 §4）：追逐区间 = `startPrice..endPrice` 的行背景矩形，颜色 `--term-up`（Up）/ `--term-down`（Down）alpha 0.4 × alpha；起点行虚线、终点行实线、当前 best 行 ▲/▼ 箭头；
  颜色**不用**原文硬编码 `#26a69a`（涨跌色铁律：只用 `--term-up/--term-down`）。
- Chase Panel（原文 §4.4）默认关；tooltip `Chase UP | 67480→67500 | 4 ticks | 2.3s` 保留。
- 纯函数 `lib/dom-chase.ts`：`stepChase(state, input, opts) → state`，无 React / 颜色。

### 4.2 Best bid / ask 高亮

ATAS 对照表 §5 "Best Bid/Ask 高亮 ✅"。现有实现（`terminal.css:3233-3249`）：best 行 10% 同侧底色 + PRICE 格 2px 侧线——**保留**。
优先级：LTP 行（§1.4）> best 行 > 普通行；Wall / Iceberg 标记是格级，与行级高亮叠加不冲突。

### 4.3 DOM levels

两层含义，都做：
1. **每侧档位数** = `rowCount / 2`（现有常量 `LEVELS = 14`，`order-book.tsx:76`，改为随设置变化；Binance L2 订阅 `useBinanceL2(symbol, 20)` 是 partial `@depth20@100ms`，`rowCount/2 > 20` 时切到 `lib/use-binance-l2.ts:69,422` 已支持的全量增量流，否则远端行只有 SELL/BUY 没有 BID/ASK——UI 必须留空不补零）。
2. **ATAS "DOM Levels" 指标语义**（把最大的静止挂单画到主图上）：本 spec 定义为 **Wall 导出**——DOM 面板把 `held/iceberg` 状态的墙 `{price, side, size, peak, age}` 发布到
   共享 store，订单流图 / 热图按 `orderbook-heatmap.md` §1 "Wall Signals" 画水平标注（对应 Charting Library `dom.setWalls(bidWallPrices, askWallPrices)` 的反向：我们从 DOM 算出墙，再喂给图）。**我们的实现值**，可选子票。

### 4.4 与 `dom-chasetracker.md` / TapeDelta 文档的冲突清单

| # | 冲突 | 处理 |
|---|------|------|
| 1 | `dom-chasetracker.md` §3.3 文字："Fading 状态下再动 → 重置为 Idle，开始新的追逐"；§2.3 状态图：Fading —反向移动→ Chasing | 取状态图 + 修订：同向再动回 Chasing（保留 start），反向需重新累计 ≥ 4 |
| 2 | §3.3 "state == Idle 且 consecutive ≥ 4"，但 `consecutive` 只在 Chasing 变体里定义 | 增加 Idle 侧 `pendingRun` 计数器 |
| 3 | §5 `chase.fade_threshold = 3`（"Fading 开始前的最大 unchanged tick 数"）与 §3.3 "第 1 个 Unchanged 就转 Fading" 矛盾 | 删除 `fade_threshold`，第 1 帧 Unchanged 即 Fading（与 alpha 公式的 `fade_steps` 起点一致） |
| 4 | §3.4 示例 "alpha = (1 − 1/5) / 6 = 0.16 / 6 ≈ 0.027"：`1 − 1/5 = 0.8`，正确值 0.8 / 6 ≈ 0.133 | 公式保留、示例改正 |
| 5 | §4.3 颜色硬编码 `#26a69a` | 改用 `--term-up/--term-down` |
| 6 | §8 "ATAS 对照" 把状态机 / 区间 / alpha 标为 ✅ 已实现 | 仓内无任何 chase 代码（`order-book.tsx` / `lib/` grep `chase` 为 0），状态改为 📋 待开发 |
| 7 | §3.1 只用 `best_bid` 判方向 | 改为按被追一侧：Up 看 bestBid，Down 看 bestAsk |
| 8 | ATAS `autoCentre`（锚定 best/mid）vs TapeDelta `LTP follow`（锚定最新成交价） | 两个键并存；`ltpFollow` 优先 |
| 9 | TapeDelta DOM 文档无 spread 行、无 best 高亮；仓内 / ATAS 都有 | 保留（来自 Orderbook widget 与 ATAS），不算偏离 |

## 5. 现状（`order-book.tsx` 1583 行 + `lib/` 助手，2026-09-05 `main` d01cfd7）

### 5.1 已有、可复用

| 能力 | 位置 | 备注 |
|------|------|------|
| 三条数据路径：Binance L2（`useBinanceL2(symbol, 20)`）/ A 股五档 `liveBook` / fixture `kd-feed 'dom'` lane | `order-book.tsx:215-222, 313-344, 376-379, 631-639` | 真实数据不回退 fixture（evidence-chain）；Binance 走 `@depth20@100ms`（`lib/use-binance-l2.ts:533`） |
| 价位行构建（fixture：`base ± tick·i` 索引定价；实盘：显式真实价） | `order-book.tsx:585-627`；`lib/dom-live-book.ts:80-125` | 每侧 `LEVELS = 14`（`:76`）常量 |
| 深度条宽 ∝ `size / max(同侧)` | `order-book.tsx:858, 942-947`；CSS `terminal.css:3173-3190` | alpha 固定 35%，**无每格热度** |
| WebGPU 背景条（就绪时 CSS 条隐藏） | `order-book.tsx:656-734`；`lib/vgpu-dom-background-renderer.ts` | 入参 `ratio/best`，可加 `heat` |
| best 行高亮 `.is-best` | `terminal.css:3233-3249` | §4.2 保留 |
| 最新成交：`.is-last` 0.5s 闪烁 + 方向点 | `order-book.tsx:941, 1015-1020`；CSS `:3218-3258` | fixture 下 `lastTrade` 由 `Math.random()` 生成（`:332-336`）；**Binance 路径没有成交流，`lastTrade` 恒 null** → 现无真实 LTP 行 |
| 大单高亮 `isLargeOrder(size, 300)` | `order-book.tsx:84-86, 954-955`；`lib/dom-ladder.ts:19`；CSS `:5023-5033` | 静态阈值、无持续时长 → 不是 §2.1 的 Wall |
| 有界历史环 `DomHistory`（24 样本 / 300 笔，带 `ts`） | `lib/dom-history.ts:30-35, 83, 93` | 样本数驱逐，非毫秒窗 |
| 信号纯函数 OBI / Spoof / Absorption / Walls / Gaps / Aggression / Δ | `lib/dom-signals.ts:34-51, 101-274` | 输出为面板底部**信号条**（`order-book.tsx:1115-1176`），非逐行标记；`signalsEnabled` 默认 false（`:148`） |
| 成交喂入历史：fixture `tape` lane | `order-book.tsx:392-403` | **Binance / A 股路径 prints 留空**（`:387` 注释）→ absorption / Δ 恒中性 |
| 现成的 Binance 逐笔适配器 `createBinanceTradeAdapter` / `useOrderflowTrades` | `lib/orderflow-live.ts:662, 821` | 订单流图在用，DOM 面板未接——SELL/BUY 列的数据源就在这里 |
| 列显隐 / 排序 schema（20 个列 id，7 个信号列） | `lib/dom-columns.ts:8-29, 261-299` | 无 `sell/buy/delta` 列 id |
| 设置：General 5 项 + Columns + Templates（禁用） | `order-book.tsx:123-149, 1439-1488` | 七项 TapeDelta 键全无 |
| 居中：`performCentering` 找 `.dom-row.is-best` | `order-book.tsx:529-548` | 锚点是 best 不是 LTP |
| 点击价位 → `attemptIntent('limit')` 走 Execution Gateway | `order-book.tsx:980-985, 1039-1044` | 对应 "seeds the Trade widget with a Limit" |
| tape 纯函数（聚合 / 大单分级 / 速度） | `lib/smart-tape.ts:95-113, 122-130, 210-225` | 服务 Tape 面板；lookback 桶需新模块 |
| 测试 | `order-book.test.tsx`（1 例：Binance L2 边界）、`lib/dom-signals.test.ts`（20 例）、`dom-ladder.test.ts`、`dom-columns.test.ts`、`dom-live-book.test.ts` | vitest 根配置含 `**/*.test.tsx` |

### 5.2 缺口（对照 §1–§4）

1. **无 SELL / BUY / Δ 列**：fixture 阶梯是 ATAS 风格 11 列（挂单 / 今日量 / 变化 / 价格 / … `order-book.tsx:909-928`），实盘阶梯只有 `挂单(手) + 价格` 两列（`:835-839`；CSS `:4784-4787`）。
2. **无 lookback 桶**：没有 "按价位 × 主动方向 × 毫秒窗" 的成交聚合；`computeDomVolumeAccumulator` 只算一个总 Δ。
3. **无每格热度**：条宽有、alpha 无；无 95 分位归一、无 intensity 设置。
4. **无 LTP 常亮行**；Binance 路径连 LTP 都没有（缺成交流接入）。
5. **四种标记都不满足 §2 判定**：Wall 缺 persist、Pulled 缺 pulled/breached 区分与残影、Absorption 缺 depth 留存条件、Iceberg 全无；且现有信号不是逐行标记。
6. **ChaseTracker 全无**（§4.4 #6）。
7. `rowCount` 不可调（`LEVELS` 常量）；`useBinanceL2` 档数 20 硬编码。
8. 无 `qtyDisplayUsd` / `textScale`；数值格式是 `toLocaleString` + `fmtK`。

## 6. 验收（机器可判定 + 人工）

通用（每张子票都要）：`cd packages/ofc && npx tsc --noEmit -p . && npx vitest run` 全绿（不动 ofc 时仍要跑，证明没有连带破坏）；根仓 `npx tsc --noEmit`、`npx eslint <改动文件>`、`npx vitest run` 全绿；
`git diff --name-only` 不含 `crates/`、`package.json`、`kline-orderbook-chart-dist/`；`grep -c "wss://" components/terminal/panels/order-book.tsx` 为 0（面板只消费 `lib/` 适配器，不自开 socket）。

### 6.1 单测（vitest，文件名即契约）

| 文件 | 断言 |
|------|------|
| `lib/dom-flow-buckets.test.ts` | 喂 N 笔 `{ts, price, size, side}` → 每价位 `{buy, sell, delta}`；`ts` 超过 `lookbackMs` 的笔被驱逐（时间驱逐，非样本数）；`delta = buy − sell`；同价不同 tick 对齐后合并；空桶返回全 0；内存有界（喂 10 万笔后桶数 ≤ 价位数） |
| `lib/dom-heat.test.ts` | `alpha(0)=0`；`alpha(vmax)=clamp(0.9×intensity)`；95 分位 `vmax` 对含 1 个离群值的序列不被离群值主导；`intensity=0.1` 时最大 alpha ≤ 0.18 |
| `lib/dom-markers.test.ts` | Wall：size ≥ thr 但 1500ms → `forming`；2000ms → `held`；增长 10% → `growing=true`。Pulled：held 后 size 降到 0.2×peak 且 LTP 未触 → `pulled`；LTP 触及 → `breached`。Absorption：5 笔 ≥ 4× 均量、depth 留存 ≥ 0.7 → 触发；depth 留存 0.5 → 不触发。Iceberg：两次 "吃 → 2s 内回补 ≥ 0.8" → `refillCount=2`、`iceberg=true`；60s 后归零 |
| `lib/dom-chase.test.ts` | 4 帧同向 → Chasing；第 5 帧 Unchanged → Fading alpha = 0.8/2；同向再动 → Chasing 且 `startPrice` 不变；反向 4 帧 → 反向 Chasing；5000ms 无同向 → Idle；示例 consecutive=4 / fadeSteps=5 → alpha ≈ 0.133 |
| `components/terminal/panels/order-book.test.tsx` | Binance L2 + 逐笔 mock 下：`.dom-head` 子节点文本序列 = `['SELL','BID','PRICE','ASK','BUY','Δ']`；`.dom-row.is-ltp` 恰 1 行且价格 = 最后一笔成交价；`showDeltaColumn=false` 时 `.dom-col-delta` 数为 0；`showIcebergRefills=false` 时 `sup.dom-iceberg` 数为 0；连接中（status EMPTY）时 `.dom-row.is-ltp` 数为 0 |

### 6.2 真机（gstack browse，1280×900）

`node node_modules/next/dist/bin/next dev -p 3000` → 命令行输入 `BTC-USDT` 回车、再输 `DOM` 回车。断言（`browse eval`）：
- `document.querySelectorAll('.dom-head .dom-col').length === 6` 且顺序如上；
- 30s 后 `document.querySelectorAll('.dom-row.is-ltp').length === 1`；
- `[...document.querySelectorAll('.dom-cell-sell,.dom-cell-buy')].some(c => getComputedStyle(c).getPropertyValue('--heat') > 0)`；
- 截图贴 Multica 评论。TapeDelta DOM 文档页本轮未取得可引用截图，人工对照只能对文字定义（六列顺序、红 / 绿方向、LTP 常亮、上标位置）。

### 6.3 性能

Binance `@depth20@100ms` + 逐笔流（峰值 200 笔/s）：桶更新 O(1)/笔；每帧（10Hz）标记重算 ≤ 4ms（`performance.now()` 打点，写进测试 fixture 回放 30min soak，内存无增长——沿用 `smart-tape` 的 ring-buffer 封顶范式）。

## 7. 子票草案（垂直切片，4–6 张；同内容另存 `dom-widget-subtickets.md` 供贴 Multica）

| # | 标题 | Blocked by |
|---|------|-----------|
| D1 | `feat(order-book): 六列骨架 SELL/BID/PRICE/ASK/BUY/Δ + lookback 桶 + LTP 常亮行` | 无 |
| D2 | `feat(order-book): 每格热度 alpha（95 分位归一）+ heatmapIntensity/rowCount/qtyDisplayUsd/textScale 设置` | D1 |
| D3 | `feat(order-book): Wall / Pulled wall 毫秒级状态机 + wallThreshold + 脉冲与残影` | D1 |
| D4 | `feat(order-book): Absorption 发光 + Iceberg 补单上标 + showIcebergRefills` | D1, D3 |
| D5 | `feat(order-book): ATAS ChaseTracker 状态机 + 追逐区间 + ltpFollow 居中` | D1 |
| D6（可选） | `feat(order-book): 墙单导出到主图（ATAS DOM levels）+ Walls 生命周期 tooltip` | D3 |

每票的 要做什么 / 判据 checklist / Blocked-by 见 `dom-widget-subtickets.md`。

## 8. 数据要求

| 数据 | 来源 | 备注 |
|------|------|------|
| L2 深度 `[price, size][]` bid / ask | Binance `@depth{N}@100ms`（`lib/use-binance-l2.ts`）；A 股五档（`lib/live-source.ts`）；fixture `kd-feed 'dom'` | N ≥ `rowCount/2`，否则远端行 BID/ASK 留空 |
| 逐笔成交 `{ts, price, qty, isBuyerMaker}` | Binance 逐笔（`lib/orderflow-live.ts createBinanceTradeAdapter`）；A 股 `/api/atrade`（`lib/tape-live.ts`）；fixture `kd-feed 'tape'` | `isBuyerMaker=true` → 主动卖 → SELL（Charting Library："`isBuy = !isBuyerMaker` for most exchanges"） |
| tick size / precision | 交易所 `PRICE_FILTER.tickSize`；现有 `inferTick` 兜底 | Charting Library 示例 BTCUSDT `tickSize 0.5`、`pricePrecision 2` |
| 名义换算 | `qty × price` | `qtyDisplayUsd=true` 时 |

## 9. TapeDelta 功能对照

| TapeDelta 功能 | 本 spec |
|---------------|--------|
| 六列 SELL / BID / PRICE / ASK / BUY / Δ | §1.1 |
| "The redder / greener the cell, the heavier the print" | §1.3 |
| "LTP row highlighted at all times" | §1.4 |
| Wall（icon + pulse）/ Pulled wall / Absorption（glow）/ Iceberg（superscript） | §2.1–2.4 |
| Walls 面板 forming / held / absorbing / pulled / breached / iceberg | §2.5 |
| 七项设置 | §3 |
| Charting Library `tickSize / pricePrecision / visibleRows / textScale / fillIntensity / qtyDisplayUsd` | §3 |
| "Clicking a price row seeds the Trade widget with a Limit" | §1.6 |
| Orderbook widget Spread band / Group stepper | §1.5 / §3（可选） |
| ATAS ChaseTracker / Best bid-ask / DOM levels（附加） | §4 |
