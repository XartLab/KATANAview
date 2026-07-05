// ChartEngineAdapter 契约：业务面板（price-chart 等）只认这个接口，不直接 import 任何图表库。
// 换引擎 = 换一个实现该接口的 adapter class，面板代码零改动。
// 词汇见仓根 CONTEXT.md；本文件不引入 React，保持 vendor-agnostic（供 vitest node 环境测试）。

/** K 线数据点：与 lib/market-data.ts 的 Candle 字段一致（time 为 UTC 秒级时间戳）。 */
export type ChartCandle = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/** 主题取色结果：与 price-chart.tsx / footprint.tsx 现有 readTheme() 的字段保持一致。 */
export type ChartTheme = {
  up: string
  down: string
  text: string
  grid: string
}

/** 十字光标移动时回传的数据点（用于面板头部展示悬停中的 OHLC/时间，v1 只读不驱动其它状态）。 */
export type CrosshairPoint = {
  time: number
  open: number
  high: number
  low: number
  close: number
} | null

export type CrosshairHandler = (point: CrosshairPoint) => void

/** K 线蜡烛渲染样式（issue #8 K线试点）：'solid' = 实心蜡烛（迁移前既有外观，涨跌纯色填充），
 *  'hollow' = 空心蜡烛（只描边不填充，ATAS/主流终端常见的另一种阅读习惯）。 */
export type CandleStyle = 'solid' | 'hollow'

/** 单条指标线的渲染点：与 IndicatorLine.values 一一对应，time 对齐到同索引的 K 线时间戳。 */
export type IndicatorLinePoint = { time: number; value: number }

/** 指标叠加样式：颜色走调用方读 CSS 变量（--term-up/--term-down 或指标专属变量），本接口不内置调色板。 */
export type IndicatorSeriesStyle = {
  color: string
  lineWidth?: number
}

/**
 * ChartEngineAdapter：图表引擎适配器契约。
 * 生命周期：create → (setCandles / updateLastCandle / appendCandle / setVolume / resize /
 * upsertIndicatorSeries / removeIndicatorSeries)* → destroy。
 * 主题：不在接口里放 onThemeChange 方法——沿用仓内既有约定，caller 监听全局
 * 'terminal-theme-change' 事件，收到后调用 applyTheme() 重新取色即可（见 price-chart.tsx 现有模式）。
 */
export interface ChartEngineAdapter {
  /**
   * 挂载图表到容器 DOM 节点。同一个 adapter 实例只应 create 一次；重新挂载请 destroy 后新建实例。
   * 返回值可同步（如 fallback 渲染器）或 Promise（如 lightweight-charts 走客户端动态 import）——
   * caller 一律 `await` 后再调用其它方法，兼容两种实现。
   */
  create(container: HTMLElement, theme: ChartTheme): void | Promise<void>


  /** 容器尺寸变化时调用（多数引擎有 autoSize，此方法用于手动触发场景 / fallback 渲染器）。 */
  resize(width: number, height: number): void

  /** 卸载并释放底层资源（DOM 节点、监听器、canvas context）。卸载后该 adapter 实例不可再用。 */
  destroy(): void

  /** 全量替换 K 线数据（切标的 / 切周期时调用），并让引擎自适应可视区间。 */
  setCandles(candles: ChartCandle[]): void

  /** 更新最后一根 K 线（同一根 bar 内的实时价格推进，不追加新 bar）。 */
  updateLastCandle(candle: ChartCandle): void

  /** 追加一根新 K 线（跨 bar 边界时调用，如新的一分钟开始）。 */
  appendCandle(candle: ChartCandle): void

  /** 显示/更新成交量。传 null 隐藏成交量序列（若引擎支持）。 */
  setVolume(candles: ChartCandle[] | null): void

  /** 主题切换后重新取色应用（caller 监听 'terminal-theme-change' 后调用，见现有 price-chart.tsx 模式）。 */
  applyTheme(theme: ChartTheme): void

  /** 订阅十字光标移动（可选能力）。返回取消订阅函数；不支持时返回空操作函数。 */
  onCrosshairMove(handler: CrosshairHandler): () => void

  /**
   * 新增或更新一条指标叠加线（issue #19）。seriesId 由调用方分配且需全局唯一
   * （建议 `${indicatorInstanceId}:${lineId}`），重复调用同一 seriesId 视为"更新"而不是新增第二条线——
   * 同一序列内 NaN 点会被引擎跳过渲染（表示该位置窗口期未满，天然处理"前导空档"）。
   * pane 'price' = 叠加在主价格轴；'separate' = 独立子面板（RSI/MACD 等震荡指标）。
   * fallback 渲染器可将其实现为 no-op（极简兜底不追求覆盖指标叠加）。
   */
  upsertIndicatorSeries(
    seriesId: string,
    points: IndicatorLinePoint[],
    style: IndicatorSeriesStyle,
    pane: 'price' | 'separate',
  ): void

  /** 移除一条指标叠加线（删除指标实例或该实例某条子线时调用）。移除不存在的 seriesId 为安全 no-op。 */
  removeIndicatorSeries(seriesId: string): void

  /**
   * 切换蜡烛渲染样式（issue #8 K线试点：设置抽屉「样式」字段）。create() 完成前调用应安全 no-op
   * （series 尚未挂载）；主题色（涨=up/跌=down）不受本方法影响，只改变填充/描边策略。
   */
  applyCandleStyle(style: CandleStyle): void
}

/** adapter 注册表条目：'placeholder' 状态标注暂未实现的引擎槽位及原因，供 UI/文档展示。 */
export type ChartAdapterEntry =
  | { status: 'active'; create: () => ChartEngineAdapter }
  | { status: 'placeholder'; reason: string }
