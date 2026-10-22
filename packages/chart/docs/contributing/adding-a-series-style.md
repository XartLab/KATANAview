# 加一种图型

图型是主图上 K 线本身的画法（蜡烛、线、面积……）。现在有 17 种（足迹的画法在 `render/footprint.ts`，计算在 `model/footprint.ts`；`hidden` 在 `drawSeries` 里什么都不画）。

## 步骤

1. **先查**参考产品里这种图型的画法与取值（TradingView、OpenMarket），出处写进注释。
2. **登记类型**：`src/model/types.ts` 的 `SeriesType` 与 `SERIES_TYPES` 加上它。
3. **画法**：`src/render/series.ts` 的 `drawSeries` 加一个分支，画法函数放在同一个文件（蜡烛类放 `render/candles.ts`）。
   - 柱子类跟 K 线同宽同中线：用 `render/frame.ts` 的 `barWidth` / `barLeft`。
   - 线类画到可见范围两侧各多一根，边缘不断（`padded`）。
4. **按收盘价缩放的**（线、面积、基线、柱状这类只用收盘价的）：加进 `src/model/chart-model.ts` 的 `CLOSE_ONLY`，自动缩放只看收盘价。
5. **线类要脉冲的**：加进 `src/primitives/pulse.ts` 的 `PULSE_SERIES`。
6. **数据要换算的**（像平均 K）：换算放 `src/model/bars.ts`，在 `ChartModel` 的 `rebuildDisplay` 里接上。
7. **测试**：`src/render/render.test.ts` 用记录型画布断言画了什么；`e2e/visual.spec.ts` 加一个截图场景，用 Update screenshots 工作流
   在 Playwright 官方镜像里生成基线，逐张看过再提交。
8. **宿主**：KatanaConsole 的图型菜单在 `src/panels/chart/shared.ts` 的 `CHART_TYPES` 与 `CHART_TYPE_GROUPS`。
9. 更新 [选项](../user/options.md) 的图型清单，在 KatanaConsole 根目录用 `pnpm changelog:new` 记一条 CHANGELOG 片段（项目选 `chart`）。
