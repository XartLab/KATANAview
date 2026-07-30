# Rendering Doctrine（渲染分层守则）

有轮子不自研。订单流类面板的渲染实现分三层，越往下自研成本越高、也越难维护——先问"这层
有没有现成的轮子"，没有才自研，自研必须满足本文档的统一接口。

## Level 1 — 有轮子不自研

K 线、常规技术指标、equity curve 一类的标准金融图表：**用 `lightweight-charts` 或已有的
adapter 层**（`lib/chart-adapters.ts` / `lib/chart-engine.ts` / `lib/lightweight-charts-adapter.ts`），
不写新的 canvas 绘制代码。

- 已落地案例：`components/terminal/price-chart.tsx`（经 `ChartEngineAdapter` 消费
  `lightweight-charts`，见 issue #11）
- 判断标准：如果这个图表类型在 TradingView/其他成熟图表库里是"内置系列类型"，就属于此层

## Level 2 — 叠加走 overlay canvas 或 SVG

需要在 Level 1 图表基础上叠加自定义可视化（如指标线、标注、连线），但底层图表引擎本身
不变：**用 overlay canvas（绝对定位在图表容器上层）或 SVG**，不重写整个图表引擎。

- 判断标准：能否复用 Level 1 引擎的坐标系（价格轴/时间轴映射），只是多画一层
- 若引擎本身提供"custom series"扩展点（如 `lightweight-orderflow-charts` 对
  `lightweight-charts` 的扩展，见 `components/terminal/panels/footprint.tsx` 的
  `addCustomSeries`），优先用扩展点而非叠加独立 canvas——扩展点天然共享坐标系/主题/
  resize 生命周期

## Level 3 — 真没轮子的才自研

Footprint 簇渲染、Heatmap 热力背景+气泡叠加、DOM 阶梯——这几类目前没有成熟的开源/商业轮子
能直接拿来用（`lightweight-orderflow-charts` 提供了 Footprint 的 custom series 骨架，但
Heatmap 和 DOM 阶梯仍需自研）。自研必须遵守以下约束：

### DOM ladder = 虚拟列表 + RAF batching

- 只渲染 viewport + buffer 范围内的行（`interactionTokens.visibility.maxVisibleDomRows`），
  不全量渲染所有价位档位
- 挂单量/价格变化的视觉更新（闪烁/滚动）通过 `requestAnimationFrame` 批量提交，不在
  每次数据回调里同步触发 DOM 重排

### Tick bubble = ring buffer + TTL

- 大单气泡用固定容量的 ring buffer 存储（见 `engine.ts` 的 `prints` 数组 +
  `PRINTS_CAP`/`interactionTokens.visibility.maxTickBubbles`），超容量逐出最旧的
- 每个气泡有存活时长（`interactionTokens.visibility.tickBubbleTtlMs`），超时清理——
  不允许无界累积（历史教训：commit `3809eda`，见 `UX_DECISION_LEDGER.md#D-003`）

### Tooltip = DOM portal，不在 canvas 里画

- Canvas 内绘制 tooltip 文字意味着每次 hover 移动都要重绘整个画布来清除旧 tooltip，
  性能与可访问性都差
- **本条当前有已知偏离**：`engine.ts` 的 `tooltip()` 函数目前在 canvas 内绘制十字光标
  tooltip（历史实现，早于本文档确立）。新渲染器/重构现有渲染器时必须改为 DOM portal
  （绝对定位的 `<div>`，挂载在面板容器内，不参与 canvas 重绘循环）。此项记录为技术债，
  非本 issue 范围内修复（issue #10 聚焦 token/schema/kd-feed 确定性/测试骨架，不做
  engine.ts 的 tooltip 重构），后续 issue 处理时在此更新状态。

### 渲染器统一接口

自研渲染器（Level 3）必须实现以下方法（TypeScript 接口，供后续渲染器对齐参照，非强制
`implements` 某个仓内定义的类型——`OrderflowChartEngine` 是当前唯一实例，接口以其现有
公开方法反推）：

```ts
interface RendererContract {
  /** 挂载到 canvas/容器，开始渲染循环 */
  attach(canvas: HTMLCanvasElement): void
  /** 卸载，清理事件监听 + 取消动画帧 + 清理 perfTelemetry 样本 */
  detach(): void
  /** 全量替换数据（如 setBars） */
  setData(...args: unknown[]): void
  /** 增量追加数据（如 pushBookSample/pushPrints） */
  appendData?(...args: unknown[]): void
  /** 主题切换 */
  setTheme(theme: Partial<Record<string, string>>): void
  /**
   * 统一调试接口（issue #10 P0.5 §7/§8）——返回真实数字，不做美化。
   * OrderflowDebugPanel 直接展示这里的返回值。
   */
  getDebugStats(): {
    objectCount: number
    lastDrawMs: number
    droppedFrames: number
    memoryHint: number | null
  }
}
```

- `getDebugStats()` 的返回类型即 `lib/perfTelemetry.ts` 的 `RendererDebugStats`
- 渲染器应在自己的绘制循环（RAF loop）里调用 `lib/perfTelemetry.ts` 的
  `reportRendererStats(rendererId, panelType, stats, fps)` 上报，`detach()` 时调用
  `clearRendererStats(rendererId)` 清理
- 当前落地示例：`packages/ofc/src/engine.ts`（独立包 `@katana/ofc`）
  （`OrderflowChartEngine.getDebugStats()` + `loop()` 内的上报调用）。引擎抽包后不再直接
  import `lib/perfTelemetry.ts`，改为构造时注入 `TelemetrySink`——由面板
  （`components/terminal/panels/orderflow-chart.tsx`）适配到本仓的
  `reportRendererStats` / `clearRendererStats`，上报语义不变。

### resize / clear / destroy

- **resize**：本仓现有实现模式是在 `draw()` 内部按 `canvas.clientWidth/clientHeight` 与
  `devicePixelRatio` 自适应重建 backing store（见 `engine.ts` 的 `draw()` 开头），不需要
  独立的 `resize()` 方法——但新渲染器若用 `ResizeObserver`（如
  `liquidity-heatmap.tsx` 的做法）也是合规实现，两种模式二选一，不强制统一
- **clear**：清空当前渲染状态但不销毁渲染器实例（如切换 symbol 时清空热力历史列）——
  当前 `engine.ts` 没有独立 `clear()` 方法，`setBars([])` 可间接达到类似效果；新渲染器
  若有明确的"清空但保留挂载"场景应实现显式 `clear()`
- **destroy**：等价于本文档的 `detach()` —— 必须移除全部事件监听、取消 RAF、清理
  perfTelemetry 样本，防止组件多次挂载/卸载后出现监听器泄漏

## 与其他文档的关系

- 具体面板的手感参数（阈值/时长/颜色强度）走 `lib/interactionTokens.ts`，本文档只管
  "画在哪一层、怎么画得不卡"，不重复定义 token 的默认值
- 已知的渲染性能回归清单见 `docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md` Gate D
