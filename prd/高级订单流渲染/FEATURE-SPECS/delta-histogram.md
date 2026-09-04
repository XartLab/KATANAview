# FEATURE-SPEC：Delta strip（v2 · 按 TapeDelta 定位改写）

> v2 依据：TapeDelta Footprint display modes → "Per-bar delta strip"；Footprint Settings → Display → Show delta strip；
> CVD 指标页。v1 把它定成 P0 独立子面板，与 TapeDelta 不符：TapeDelta 的主展示是 **bar 底部 footer `V:` / `D:`**，
> delta strip 是**可选薄面板，默认关**。

| 项目 | 内容 |
|------|------|
| Feature | bar 底 footer（V/D）+ Delta strip 薄面板 |
| Priority | footer P0；strip P1 |

---

## 1. bar 底 footer（默认，属于 Footprint 本体）

- LOD 第一档（bar ≥ 64px）时在每根 bar 最低 chip 下方 6px 画两行：`V: 633`、`D: +223`。
- 字体 10px 等宽；`V:` 用 `#B8BEC8`；`D:` 正 = 买色、负 = 卖色。
- 单位跟随 Volume Unit（USD 缩写 / Coin 两位小数）。
- 见 `footprint-panel.md` §7。

## 2. Delta strip（Display → Show delta strip，默认关）

- 位置：主图下方**薄面板**，默认高 72px，可拖分隔手柄（40–200px），双击复位。
- 内容：每根 bar 一根柱，高 ∝ \|delta\| / 可见最大 \|delta\|，正向上买色、负向下卖色；零线 1px `#262635`。
- 可选 **CVD 线**（strip 内叠加运行累计 delta 折线，1.5px，颜色随最近 delta 方向）。
- 与主图共用 x 映射，滚动/缩放/十字光标同步；随时间框重聚合。
- 悬停：柱高亮 + tooltip `Bar n | Delta: +250 | Buy: 800 | Sell: 550`。
- 右轴：`+max / 0 / −max` 三个刻度。

## 3. CVD 指标（独立指标，见 cvd-indicator.md）

TapeDelta 的 CVD 是**独立指标**（Indicators → CVD），不是 footprint 的一部分：独立子面板，曲线可画成线/蜡烛/柱，
自带 bar 级 delta 直方图，四种背离线，Futures / Spot / Both 三源。Delta strip 不承担这些。

## 4. 验收

- footer 在 ≥ 64px 出现、< 64px 消失；strip 默认关、开启后高度可拖；柱色与符号一致；tooltip 文案精确匹配。
