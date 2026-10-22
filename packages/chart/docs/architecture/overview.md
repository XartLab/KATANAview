# 架构总览

## 定位

- 无头图表引擎 + Canvas 渲染：数据、时间轴、价格轴、窗格、绘制、交互、指标、数据源接口。
- 不含面板界面：工具条、图例、设置对话框、品种搜索都在宿主应用（KatanaConsole）里，经公开接口驱动引擎。
- 功能对齐 TradingView（以开源的 lightweight-charts 为工程对标）与 Vela；操作手感与动效照 OpenMarket 实测参数。
- 只参考功能与架构，不抄代码：lightweight-charts（Apache-2.0）、Vela（Apache-2.0）、OpenMarket（闭源）的代码一律不进仓库；
  TradingView Charting Library 受许可限制，不提交它的 vendor bundle。

## 分层

照 lightweight-charts 的 model / renderers / gui / api 分层。依赖只往下走：

| 目录 | 职责 |
|---|---|
| `src/index.ts` | 公开出口，包外只从这里引入。 |
| `src/motion/` | 动效常数与基本件：指数逼近、甩动、补间、淡入淡出、动量箭头状态机。 |
| `src/model/` | 数据与计算：公开类型与默认选项（`types.ts`）、数据规整与平均 K（`bars.ts`）、加上的序列与它们对到主序列上（`series.ts`）、时间轴、时间刻度、价格轴、窗格布局、极值算法、数字格式，以及把它们组起来的 `chart-model.ts`（数据、指标、窗格、加上的序列、自动缩放、读数）。 |
| `src/studies/` | 指标注册表与计算。 |
| `src/drawings/` | 绘图工具的图形核心（搬自 lightweight-charts-drawing，MIT）：图形模型与 TradingView 出厂样式、命中测试、落点与拖动规则、画面（scene）与它的画布画法；跟界面无关，只依赖自己。 |
| `src/render/` | 画法：帧（`frame.ts`）、画布基本件、K 线几何（`candle-geometry.ts`）、蜡烛、其他图型与成交量、加上的序列（`added-series.ts`）、指标画法、价格标签、坐标轴、可画层调度、主层、上层。 |
| `src/primitives/` | 可画层接口（`primitive.ts`）、价格线、内置可画层（极值标注、价格轴最高 / 最低、买一卖一、动量箭头、脉冲，各一个文件），表格副图的拖行排序（`table-rows.ts`，引擎按表格副图挂），绘图层（`drawings.ts`，坐标桥在 `drawing-coords.ts`）。 |
| `src/view/` | DOM 与两层画布（`surface.ts`）、回到最新按钮、导航按钮与窗格按钮（`nav-buttons.ts`、`pane-buttons.ts`、`button-kit.ts`）、指针与滚轮（`interaction.ts`，换算在 `wheel.ts`）、逐帧绘制与动效（`chart-view.ts`）。 |
| `src/data/` | 数据源接口（照 TradingView Datafeed）与向左翻页；盘口维护（含接成图上的买一卖一）与逐笔建柱（纯计算，Worker 也能用）。 |
| `src/api/` | 公开接口类型（`chart-api.ts`）与 `createChart`（把公开接口接到模型与视图上）。 |
| `src/gpu/` | GPU 部分（three.js，第二个出口 `@katanaview/chart/gpu`）：唯一的渲染器（`stage.ts`，画完拷进面板的画布）与热力图层（`heatmap-layer.ts`）。它用的数据与配色在 `model/`（`heat-grid.ts`、`heat-color.ts`），主出口给。 |

每层能依赖什么、不能做什么，见 [边界与不变量](boundaries.md)。

## 一帧是怎么画出来的

1. 公开接口的调用改模型（`ChartModel`）或视图状态，然后请求一帧（`invalidate`）。只有十字线动时只重画上层。
2. 下一帧里视图先推进动画（甩动、缩放缓动、程序滚动、实时 K 线补间、补历史淡入、标签换色），再让模型按这一帧画的 K 线
   贴合各格价格轴（可画层的 `autoscale` 一起参与），按价格标签最宽的文字定价格轴宽度。
3. 视图把模型和动画状态装成一个 `Frame`，交给 `render/main-layer.ts` 画主层、`render/overlay-layer.ts` 画上层。
   render 只读 `Frame`，不碰 DOM、不改状态。
4. 还有东西在动（动画没走完、可画层说还在动）就排下一帧，停下就不再画。

## 坐标与单位

- **CSS 像素**：公开接口、选项、可画层的 `scope.x / y` 都用 CSS 像素。
- **设备像素**：画布底图与绘制用设备像素。画布大小按 `device-pixel-content-box` 取，等于 CSS 尺寸 × 缩放；
  浏览器报的值跟「CSS × 缩放」差出 2px 以上时不信它（模拟缩放时它会按 1 倍报）。175%、125% 这类非整数缩放下文字和细线才不糊。
- **逻辑序号**：第 i 根 K 线中心在序号 i，占 [i − 0.5, i + 0.5)；可带小数、可小于 0、可超出数据（未来区域，给绘图用）。
  序号就是主序列的序号：加上的序列对到主序列的 K 线上，不另排时间轴（照 TradingView，见 [决策记录 0014](adr/0014-main-series-owns-time-scale.md)）。
- **x** 相对绘图区左边（价格轴在左边时是那一列的右边；照 lightweight-charts，坐标相对窗格）；**y** 相对所在窗格顶边。
  主图窗格 id 是 `main`，副图 id 是指标实例 id。主层、上层都平移到绘图区左边画，左边那列价格轴画在平移后的负坐标里。
- **视图定位**照 TradingView：每根间距 `barSpacing` + 最新一根右侧空几根 `rightOffset`；往左补历史时视图不动，
  看历史时（最新一根不在视野内）来了新 K 线，视图也不动。

## 往哪里加东西

| 要加的 | 放在 |
|---|---|
| 新的数据处理、坐标轴算法、窗格逻辑 | `model/` |
| 新指标 | `studies/registry.ts`，见 [加一个指标](../contributing/adding-a-study.md) |
| 新图型 | `model/types.ts` 的 `SERIES_TYPES` + `render/series.ts`，见 [加一种图型](../contributing/adding-a-series-style.md) |
| 往图上画的任何东西 | 可画层，见 [可画层](../user/primitives.md) 与 [加一个内置可画层](../contributing/adding-a-built-in-primitive.md) |
| 鼠标、滚轮、键盘 | `view/interaction.ts`（换算放 `view/wheel.ts` 这类纯函数文件） |
| 动画 | 常数与基本件在 `motion/`，推进在 `view/chart-view.ts` |
| 公开接口 | `api/chart-api.ts` 的类型 + `api/create-chart.ts` 接线，再从 `index.ts` 导出 |
| GPU 画的东西（热力、以后的足迹、3D） | `gpu/` 里一层（实现 `StageLayer`），数据与配色的纯计算放 `model/`，见 [渲染](rendering.md#gpu-热力图层) |

不往 `chart-view.ts` 或 `chart-model.ts` 里堆别层的事。
