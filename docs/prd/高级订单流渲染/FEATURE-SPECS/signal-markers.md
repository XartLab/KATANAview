# FEATURE-SPEC：Footprint 信号标记（v2 · 按 TapeDelta 文档重写）

> v2 依据：TapeDelta Web App → Footprint → Footprint signal markers；Footprint Settings → Display → Signal markers；
> 截图 `advanced-01.png` / `settings-01.png`（标签、点、三角的实际画法）。
> v1 的检测公式（avg(20)×2 / ATR×0.3 / wick÷body / 多 bar POC 聚集）是别处来的，与 TapeDelta 定义不符，本版全部替换。

| 项目 | 内容 |
|------|------|
| Feature | 六种信号：ABS / IMB / DIV / EXH / UA / HVN |
| Priority | P1 |
| 原文定位 | "detection helpers, not buy / sell recommendations" |

---

## 1. 六种信号定义（原文 + 我们的可判定实现）

| 信号 | 原文定义 | 可判定实现（默认阈值） | 方向 |
|------|---------|----------------------|------|
| **ABS** Absorption | One side aggresses heavily near an extreme of the bar, but price does not follow through in that direction by the close. | 取 bar 高/低端各 `extremeRows`（默认 3）行：若该端主动买量 ≥ 本 bar 主动买总量 × `absShare`（默认 0.4）且收阴 → 看跌 ABS（bid 端）；对称 → 看涨 ABS | bull / bear |
| **IMB** Imbalance stack | Multiple consecutive price levels show one-sided dominance (ratio of bid-initiated vs ask-initiated exceeds threshold for several rows in a row). | 复用 §Stacked Imbalances 检测（Diagonal，250%，≥3 行） | bull / bear |
| **DIV** Delta divergence | Price makes a new short-term extreme (higher high or lower low over a small lookback window) while bar delta disagrees. | `divLookback`（默认 20）根内严格新高且本 bar delta < 0 → 看跌；严格新低且 delta > 0 → 看涨 | bull / bear |
| **EXH** Exhaustion | A very-high-volume bar with a large wick relative to range, and a directional close consistent with counter-pressure. | 总量 ≥ 近 `exhVolWindow`（20）根均量 × `exhVolRatio`（1.8）且 (上影线 ÷ range ≥ `exhWickRatio` 0.4 且收阴) 或 (下影线 ÷ range ≥ 0.4 且收阳) | bull / bear |
| **UA** Unfinished auction | At the extreme tick of the bar (top tick or bottom tick), only one side traded — e.g. bids without asks at the high tick. | 最高档 ask>0 且 bid==0 或 bid>0 且 ask==0 → UA@high；最低档同理 → UA@low（最后一根进行中 bar 不判） | 无方向（标高/低） |
| **HVN** High volume node | The bar's POC volume is large vs the recent average POC size — a prominent high-volume price within the recent session window. | POC 量 ≥ 近 `hvnWindow`（20）根 POC 量均值 × `hvnRatio`（2.0） | 无方向 |

## 2. 视觉（按截图）

- 标签：9–10px 等宽大写文字 `ABS` / `IMB` / `DIV` / `EXH` / `UA` / `HVN`，贴在触发位置旁，不画大面积区域。
- 位置与符号：
  - **IMB**：区间旁一个 4px 圆点 + `IMB` 文字（买在右缘、卖在左缘）；同时由 Stacked Imbalances 画 tint + 括号。
  - **DIV**：bar 底部 footer 上方一个实心三角 `▲`（看涨，金色 `#E4B33D`）/ `▼`（看跌），文字 `DIV` 在三角下。
  - **EXH**：bar 顶（看跌）或底（看涨）一个 6px 圆环（紫 `#B388FF`）+ `EXH` 文字。
  - **ABS**：极值端 chip 外 1px 描边（卖端红 / 买端青）+ `ABS` 文字。
  - **UA**：极值档右侧短横 + `UA` 文字。
  - **HVN**：POC 行右侧 `HVN` 文字（无色块）。
- 信号强度：不做 alpha 映射（TapeDelta 文档没有），全部 100% 不透明。
- 每种信号独立开关（Display → Signal markers）；关闭只是不渲染，检测照常（tooltip 里仍列出）。
- bar tooltip 的 `SIGNALS` 区列出本 bar 全部信号：`▲ IMB Imbalance Stack  80340.00` 形式（方向符号 + 代号 + 全名 + 价位）。

## 3. 推荐组合（文档）

- 入门：ABS + IMB；进阶：+ DIV + HVN；全开：六种。
- 信号不是入场；结构、止损、目标另算；用 Replay 复盘。

## 4. 不做

- 独立的"信号面板/右侧列表"（TapeDelta 的 Live Signals 是另一个指标，与 footprint 标签无关）；v1 的主图左上角浮层删除。
- HVN 多 bar 紫色区间、UA 全宽黄带、ABS/EXH alpha 强度——均非 TapeDelta 画法，删除。

## 5. 验收

- `signals.test.ts`：六种检测各 ≥ 2 条用例（触发 / 不触发），UA 排除进行中 bar，DIV 严格新高。
- 渲染用例：每种标签文字出现、位置在对应 bar、开关关闭后不画但 tooltip 仍列。
