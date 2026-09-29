# FEATURE-SPEC：CVD 指标（v2 · 复刻 TapeDelta CVD）

> v2 依据：TapeDelta Web App → Indicators → CVD — Cumulative Volume Delta。v1 的"reliable/unreliable 段"来自
> Flowsurface `CumulativeDelta`，TapeDelta 没有该概念，改为可选附加（默认关）。

| 项目 | 内容 |
|------|------|
| Feature | CVD 独立指标（Indicators → CVD） |
| Priority | P1 |

---

## 1. 定义

`delta[i] = 主动买量 − 主动卖量`；`CVD[i] = Σ delta[0..i]`。"tells you who is paying — buyers lifting the offer or sellers hitting the bid — independently of the price action."

## 2. 面板

- 独立子面板，主图下方，默认高 150px，可拖。
- 内容：
  1. 累计曲线，可画成 **Line / Candles / Bars**（三种显示）；颜色随最近 delta 方向（买色 / 卖色）。
  2. **bar 级 delta 直方图**（叠在面板底部，正买色负卖色）。
  3. **背离线**（可选）：四种——Regular Bullish（价格更低低点、CVD 更高低点）/ Regular Bearish（价格更高高点、CVD 更低高点）/
     Hidden Bullish（价格更高低点、CVD 更低低点）/ Hidden Bearish（价格更低高点、CVD 更高高点）。线连接两个转折点，颜色 bull 买色 / bear 卖色，1px dashed。
- **Source**：Futures / Spot / **Both**（并排两条线 + 一致/分歧标记）。
- 右轴刻度：自动缩放；零线 1px `#262635`。
- 悬停 tooltip：`CVD: +550 · Delta: +300 · Bar #42 · 12:35`（Both 模式加 Futures/Spot 两行）。

## 3. 设置

| 键 | 取值 | 默认 |
|----|------|------|
| source | futures / spot / both | futures |
| style | line / candles / bars | line |
| showDeltaHistogram | bool | on |
| showDivergence | bool | off |
| divergenceKinds | regular / hidden | regular |
| paneHeight | px | 150 |
| reliableSegments（附加，Flowsurface） | bool | off |

## 4. 与 footprint 的关系

- Delta strip（`delta-histogram.md`）是 footprint 的薄面板；CVD 是独立指标。两者可同时开，不互斥。
- DIV footprint 信号（bar 级）与 CVD 背离线（摆动级）是两套逻辑。

## 5. 验收

- `computeCvd` 累计正确；四种背离检测各 1 条用例；Line/Candles/Bars 三种画法各出现对应绘制调用；Both 模式两条线。
