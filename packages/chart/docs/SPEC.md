# KATANAview 图表引擎规范

本文件是 `@katanaview/chart` 的设计与工程规范：定位、约定、渲染 / 动效 / 交互的硬规则、公开接口、扩展方式、测试与代码要求。
改引擎前先读；规则与代码不一致时，以测试为准、当场改文档。数字都取自代码，改了常数同步改这里。

## 1. 定位

- 无头图表引擎 + Canvas 渲染：数据、时间轴、价格轴、窗格、绘制、交互、指标、数据源接口。
- 不含面板 UI：工具条、图例、设置对话框、品种搜索都在宿主应用（KATANA Console）里，经公开接口驱动引擎。
- 功能对齐 TradingView（以开源的 lightweight-charts 为工程对标）与 Vela；操作手感与动效照 OpenMarket 实测参数。
- 只参考功能与架构，不抄代码。lightweight-charts（Apache-2.0，NOTICE 要求署名）、Vela（Apache-2.0，NOTICE 要求界面署名）、
  OpenMarket（闭源）的代码一律不进本仓库；TradingView Charting Library 受许可限制，不提交它的 vendor bundle。

## 2. 模块与分层

照 lightweight-charts 的 model / renderers / gui / api 分层。依赖只往下走，从下到上：

```
motion → model（studies 是它用的指标计算）→ render → primitives → view → api
                                                   data（数据源接口，只依赖 model 的类型）
```

| 目录 | 职责 | 不许做的事 |
|---|---|---|
| `src/index.ts` | 公开出口，包外只从这里引入 | — |
| `src/motion/` | 动效常数与基本件：指数逼近、甩动、补间、淡入淡出、动量箭头状态机 | 依赖图表里的其他部分 |
| `src/model/` | 数据与计算：公开类型与默认选项（`types.ts`）、数据规整与平均 K（`bars.ts`）、时间轴、时间刻度、价格轴、窗格布局、极值算法、数字格式，以及把它们组起来的 `chart-model.ts`（数据、指标、窗格、自动缩放、读数） | 碰画法、可画层、DOM、公开接口 |
| `src/studies/` | 指标注册表与计算 | 依赖 model 类型以外的东西 |
| `src/render/` | 画法：帧（`frame.ts`）、画布基本件、K 线几何（`candle-geometry.ts`，Canvas2D 与以后的 GL 共用）、蜡烛、其他图型与成交量、指标画法、价格标签、坐标轴、可画层调度、主层、上层 | 碰 DOM 与输入；引入具体的可画层（只认 `primitive.ts` 的接口类型） |
| `src/primitives/` | 可画层接口（`primitive.ts`）、价格线、内置可画层（极值标注、价格轴最高 / 最低、动量箭头、脉冲，各一个文件） | 碰 DOM、输入、公开接口 |
| `src/view/` | DOM 与两层画布（`surface.ts`）、回到最新按钮、指针与滚轮（`interaction.ts`，换算在 `wheel.ts`）、逐帧绘制与动效（`chart-view.ts`） | 依赖公开接口层 |
| `src/data/` | 数据源接口（照 TradingView Datafeed）与向左翻页 | 依赖 model 类型以外的东西 |
| `src/api/` | 公开接口类型（`chart-api.ts`）与 `createChart`（把公开接口接到模型与视图上） | — |

这些规则写在 Console 仓库的 `.dependency-cruiser.cjs` 里，`pnpm test` 先跑它，违反即门禁红（源头在 Console 时由那里把关，
图表包要单独维护时把规则一起搬过来）。往引擎里加东西先找它属于哪一层，不往 `chart-view.ts` 或 `chart-model.ts` 里堆别层的事。

## 3. 坐标与单位

- **CSS 像素**：公开接口、选项、可画层的 `scope.x / y` 都用 CSS 像素。
- **设备像素**：画布底图与绘制用设备像素。画布大小按 `device-pixel-content-box` 取，等于 CSS 尺寸 × 缩放；
  浏览器报的值跟「CSS × 缩放」差出 2px 以上时不信它（模拟缩放时它会按 1 倍报）。175%、125% 这类非整数缩放下文字和细线才不糊。
- **逻辑序号**：第 i 根 K 线中心在序号 i，占 [i − 0.5, i + 0.5)；可带小数、可小于 0、可超出数据（未来区域，给绘图用）。
- **x** 相对图表左边；**y** 相对所在窗格顶边（照 lightweight-charts）。主图窗格 id 是 `main`，副图 id 是指标实例 id。
- **视图定位**照 TradingView：每根间距 `barSpacing` + 最新一根右侧空几根 `rightOffset`；往左补历史时视图不动，
  看历史时（最新一根不在视野内）来了新 K 线，视图也不动。

## 4. 渲染规范

### 4.1 分层

- 两张画布：**主层**（网格、K 线、成交量、指标、现价线、坐标轴、价格标签、底 / 中层可画层）与**上层**（换图型时淡出的旧画面、
  顶层可画层、分隔线高亮、十字线）。
- 只有十字线动时只重画上层；数据、视图、选项变了重画主层。没有东西在动就不排帧。

### 4.2 K 线（照 OpenMarket 的 WebGL K 线着色器）

- 实体宽 = 间距 × 70% − 1px，取整到设备像素；奇偶跟影线一致（照 lightweight-charts），影线正好居中。
- 影线 1 个 CSS 像素取整（175% 下 2 个物理像素）。
- 横向对齐物理像素：中线落在像素中心（奇数影线）或像素缝上（偶数影线），左右边都在整像素上，锐利。
- 纵向不取整：实体上下边落在哪画在哪，靠抗锯齿柔化，价格跳动时平滑伸缩；实体至少 1 个 CSS 像素高。
- 实体宽过 6 个 CSS 像素才有圆角：半径为宽度的 10%，最多 6px，且不超过半高 / 半宽。
- 影线伸进实体 1 个 CSS 像素盖住接缝；空心实体只伸进边框那么深，用 evenodd 挖空，不铺底色。
- 同色的实体、影线各进一条路径一次填完。成交量、柱状图、高低柱、指标柱状与 K 线同宽同中线；成交量柱不倒角。
- 跟 OpenMarket 已知的差别：它宽实体的柔边约 1 个 CSS 像素，Canvas2D 原生抗锯齿约 1 个物理像素；K 线以后改走 GL 时补齐。

### 4.3 文字与标签

- 字体 Inter（`11px "Inter Variable", Inter, …`），网页字体载完重画一次并重算坐标轴宽度。
- 价格轴标签照 OpenMarket 的价格胶囊：左边 6px 小三角指向价格线、圆角 3px、左右留 5px、字 600 粗，字色按底色取对比色。
- 带名字的标签（「最高」「委托」等）名字写在价格前面、往左伸进图里。
- 价格轴上所有标签（指标最新值、可画层标签、现价）互相让位（照 lightweight-charts 的 fixLabelOverlap），现价画在最上面。
- 价格轴宽按最宽的胶囊文字算，最少 56px；时间轴高 28px。
- 性能数字、帧率、计时一律不画到图上（只给开发调试用）。

### 4.4 默认外观（照 OpenMarket）

柱宽 70%、右侧留白 5 根、上下边距 5%、不画网格、每根间距 8px（0.5–60）、成交量占 20% 高、
现价线 + 标签 + 倒计时、动量箭头与线类图脉冲开、极值标注 basic、价格轴最高 / 最低关。

## 5. 动效规范（照 OpenMarket 实测，常数在 `src/motion/motion.ts`）

- 不做「减少动态效果」，也不跟系统的 `prefers-reduced-motion`。
- 帧间隔超过 50ms 按 50ms 算，所有逼近按时间折算，帧率不同走得一样远。

| 动效 | 参数 |
|---|---|
| 拖动松手甩出 | 速度取松手前 100ms，停顿 50ms 后松手不甩；摩擦 12/s，速度 18–3000 px/s |
| 滚轮 / 捏合缩放 | 只定目标间距，在对数空间以 21.5/s 逼近；以最新 K 线为锚（不在视野时以右边缘为锚） |
| 自动缩放 | 目标变化以 20/s 逼近；差不到半个像素直接到位 |
| 刻度 | 新出现淡入、消失淡出，180ms |
| 1 秒周期实时 K 线 | 同一根更新时开高低收 200ms 线性滑过去；其他周期直接到位 |
| 往左补历史 | 新补的部分 160ms 淡入 |
| 换图型 / 坐标模式 | 旧画面 220ms 交叉淡出 |
| 现价标签换涨跌色 | 旧底色 200ms 淡出 |
| 回到最新、复位视图 | 350ms ease-out 补间 |
| 线类图脉冲 | 每 1.5s 一圈，0.9s 扩散 |
| 动量箭头 | 跳过可见范围 1% 亮起，800ms 内没新起势收起；1.4s 一轮依次闪 |

用户一动手，程序性的动画（甩动、补间）就停，最新的意图优先。

## 6. 交互规范

- **拖图**：平移；竖向拖过 6px 转为手动价格轴并跟手移动。
- **滚轮与触控板**（照 OpenMarket，`src/view/wheel.ts`）：
  - 有横向增量且竖向不到 5px：触控板横滑（或 Shift + 滚轮），平移；
  - 带 `ctrlKey` 但没真按 Ctrl 键：触控板捏合，`25 × deltaY × 0.001`，不封顶；
  - 其余：鼠标滚轮或触控板竖滑，缩放，`deltaY × 2e-4`，Windows 上增量乘 3，单次封顶 10%；
  - 增量超过 500 压成 `200 + ln`；行模式按 16px 一行；亚像素尾巴攒够 1 再算，150ms 没新增量或换向就重攒。
- **手势中价格轴走包络**（拖动、甩、触控板横滑及其后 200ms、缩放动画、补间）：价格出界才往外扩并多留 8%，
  包络宽过目标 1.6 倍才收；手势结束后平滑回到贴合。
- **价格轴**：拖动拉伸、滚轮拉伸（转手动），双击回自动。**时间轴**：拖动缩放，双击复位视图。**分隔线**：拖动调窗格高度，双击复位。
- **时间刻度**照 TradingView / lightweight-charts：每根按跨过的时间边界分级（年 > 月 > 日 > 整点 > 分钟 > 秒），
  对整段数据从高级别到低级别、同级从左到右挑，两个刻度至少隔 90px；平移只取可见段，缩放到「至少隔几根」变了才重挑。
- **回到最新**照 TradingView：最新一根滚出视野时主图右下角淡入圆形按钮（离价格轴、时间轴各 12px），点了平滑滚回。
- **单击 / 双击**：拖过 3px 的松手不算单击；坐标轴上不发事件。

## 7. 公开接口

全部从 `src/index.ts` 导出。

### 7.1 创建与数据

- `createChart(container, options?)` → `ChartApi`
- `setData(bars)`：整份替换（换品种、换周期），视图复位，自动缩放直接到位。
- `prependData(bars)`：往左补历史，返回实际补了几根，视图不动。
- `update(bar)`：同一根更新或新开一根；比最后一根旧的忽略。
- `bars()`、`applyOptions(patch)`、`options()`、`remove()`、`screenshot()`、`element`
- `attachDatafeed(chart, feed, options)`：接上照 TradingView Datafeed 的数据源（`getBars` 向左翻页 + `subscribeBars` 实时），
  可见范围接近左边 40 根时自动补历史；状态经 `onStatus` 报出。具体交易所数据源不在本包。

### 7.2 视图

- `scrollBars(n)`、`zoom(factor)`、`scrollToRealtime()`、`resetView()`、`fitContent()`、`setAutoScale(on)`
- `visibleLogicalRange()` / `setVisibleLogicalRange({ from, to })`：左右边缘的逻辑序号。
- `visibleTimeRange()` / `setVisibleTimeRange({ from, to })`：第一根、最后一根可见 K 线的开盘时间。
- `subscribeVisibleRange(listener)`：可见的整根序号范围与总根数（数据源翻页用）。

### 7.3 坐标

- `priceToCoordinate(price, pane?)` / `coordinateToPrice(y, pane?)`
- `logicalToCoordinate(logical)` / `coordinateToLogical(x)`
- `timeToCoordinate(time)`（须是某根开盘时间，否则 null）/ `coordinateToTime(x)`

### 7.4 事件

- `subscribeCrosshair`：十字线所在那根、窗格、价格（光标离开时全为 null）。
- `subscribeClick` / `subscribeDblClick`：`x, y, logical, index, time, bar, pane, price, hovered`；`hovered` 是命中的可画层 id。
- `subscribePanes`：窗格位置（给宿主摆图例）。

### 7.5 指标

- `setStudies(specs)`：整份替换图上的指标，参数没变的不重算；叠加指标进主图，其余各占一格副图。
- `studyReadout(index)`：某一根上各指标的读数（图例用）。
- 注册表 `STUDIES`（19 个）：SMA、EMA、布林带、VWAP、一目均衡表、抛物线 SAR、RSI、MACD、随机指标、CCI、MFI、OBV、
  A/D、ADX、成交量、Delta、CVD、主买主卖量、多空力量平衡。需要主动买量的（Delta、CVD 等）在数据没有 `buyVolume` 时不画并报缺失。

### 7.6 可画层与价格线

- `attachPrimitive(primitive)` → 摘除函数。见第 8 节。
- `createPriceLine({ price, color, lineWidth?, lineStyle?, lineVisible?, axisLabelVisible?, title?, pane?, id? })`
  → `{ applyOptions, options, remove }`。线型 `solid | dashed | dotted`；给了 `id` 的线上下 4px 内能命中。

### 7.7 主要选项（`ChartOptions`）

`seriesType`（13 种图型）、`colors`、`precision`、`priceScale`（模式、反转、自动、上下边距）、`timeScale`（间距、留白、上下限）、
`crosshair.mode`（normal / magnet / hidden）、`grid`、`volume`、`lastPrice`（线、标签、倒计时、脉冲、动量箭头）、
`maxima`（off / basic / advanced）、`highLow`（off / label / line / both）、`intervalMs`、`timeZone`、`font`。

## 8. 扩展规范：一切往图上加的东西都走可画层

- 往图上加东西只有一个入口：`ChartPrimitive`（`src/primitives/primitive.ts`）。内置的极值、最高最低、动量箭头、脉冲也走它；
  绘图工具、委托 / 持仓线、告警线、订单流叠加以后都照此接，**不在引擎或 render 里硬写**。
- 能做的事：`draw`（窗格内画）、`axisLabels`（价格轴标签，参与让位）、`autoscale`（参与自动缩放）、`hitTest`（命中：鼠标样式与事件里的 hovered）、
  `animating`（还在动，引擎续帧）、`attached / detached`（拿到 `requestUpdate`）。
- 叠放层：`bottom`（K 线下面）、`normal`（K 线、指标、现价线之上，默认）、`top`（上层画布，跟十字线一起重画，给跟鼠标或一直在动的东西）。
- 画的时候画布已平移到所在窗格并裁剪；`scope.x / y` 给 CSS 像素，乘 `dpr` 画；要跟 K 线对齐的点、线用 `scope.column(index)`。
- 可画层自己管状态，自己读 `scope.options` 决定画不画；不要在 draw 里改引擎状态。

## 9. 测试规范

- **先补测试再改行为。** 交付前 `pnpm test`、`pnpm typecheck`、`pnpm e2e` 都要过。
- **单元测试**（Vitest，Node）：纯计算（几何、刻度、价格轴、滚轮换算、极值、指标）直接测；画法用「记录型画布」（只记调用不画像素）测画了什么。
- **浏览器测试**（Playwright，`e2e/`）：
  - `sizing`：1 / 1.25 / 1.5 / 1.75 / 2 倍下画布底图等于设备像素；
  - `visual`：截图对比，1 / 1.75 / 2 倍；基线在 Linux 上生成与比对，存在 `e2e/__screenshots__/`；
    有意改外观时 `pnpm e2e:update` 重生成，并逐张看过再提交；
  - `interaction`：滚轮 / 捏合 / 真 Ctrl、横滑、拖动包络、回到最新、看历史时来新 K 线；
  - `api`：坐标与范围接口、事件、可画层、价格线。
- 行为测试要能分辨对错：新加的测试临时把对应功能关掉，确认它会失败（拖动包络测试就是这样校准阈值的）。
- 测试数据只用录下的真实行情（`e2e/fixtures/`，标明来源与录制时间），只在测试里用；产品里不画任何样本数据。

## 10. 代码规范

- TypeScript strict；无分号、单引号；不跑全量格式化。
- 文件与目录名一律短横线小写（`price-scale.ts`），一个文件一个职责；单测跟源文件放在一起（`price-scale.test.ts`）。命名由 ls-lint 检查。
- 注释写「为什么」与出处（例：「照 OpenMarket 的 …，2026-10-06 读自其源码」），常数集中、带单位。
- 不保留兼容层与旧路径：接口改了直接改调用方。
- 用成熟的轮子降低复杂度（指标计算用 MIT 的 `@ixjb94/indicators`）；新依赖先确认现有依赖做不到。
- 提交信息：`feat: / fix: / docs: / test: / chore:` 前缀 + 中文主题，正文写改了什么、为什么。

## 11. 许可

AGPL-3.0-only，按第 7(b) 条附加署名要求（见 `NOTICE`）：分发或经网络提供时保留版权与署名声明，并在「关于 / 法律声明」写明
「基于 KATANAview（OpenAlice 衍生项目）」；不要求图上水印。第三方组件列在 `NOTICE`。

## 12. 路线

1. 多序列与多价格轴（对比品种、左右轴）。模型 / 视图 / 画法的分层已拆好（见第 2 节），序列从 `model/chart-model.ts` 长出来。
2. 性能基准与包体积预算（数字只给开发用）；按基准做分窗格分级重画、密集 K 线简化（照 Vela 的 LOD：窄到一定程度只画影线，
   再窄按像素列合并）、文字宽度缓存。
3. 序列级小项：空档与逐根颜色、交互开关与格式化、OHLC 磁吸。
4. 绘图工具（走可画层）。
5. GPU：订单流（热力图、足迹、TPO）先用 Three.js 做尖刺定架子；K 线稳定后迁 GL，复用 `src/render/candle-geometry.ts` 的几何。
6. 回放、多图联动、存取状态。
