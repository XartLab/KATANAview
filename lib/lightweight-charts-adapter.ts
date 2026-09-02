// LightweightChartsAdapter：ChartEngineAdapter 契约的主实现，包装 lightweight-charts v5。
// 图表配置/生命周期与迁移前 price-chart.tsx 的 createChart 调用保持一致（同外观、同主题取色字段）。
// 库通过动态 import 加载（沿用仓内既有的客户端动态加载模式），create() 是 async 的——
// 调用方必须等 create() resolve 后再调用其它方法（同迁移前 price-chart.tsx 的 ready 状态门控）。

import type {
  CandlestickData,
  HistogramData,
  IChartApi,
  ISeriesApi,
  LineData,
  MouseEventParams,
  Time,
  UTCTimestamp,
} from 'lightweight-charts'
import type {
  CandleStyle,
  ChartCandle,
  ChartEngineAdapter,
  ChartTheme,
  CrosshairHandler,
  CrosshairPoint,
  IndicatorLinePoint,
  IndicatorSeriesStyle,
} from './chart-engine'

type LWCModule = typeof import('lightweight-charts')

function toCandlestickPoint(c: ChartCandle): CandlestickData {
  return {
    time: c.time as UTCTimestamp,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }
}

function toVolumePoint(c: ChartCandle, upColor: string, downColor: string): HistogramData {
  return {
    time: c.time as UTCTimestamp,
    value: c.volume,
    color: c.close >= c.open ? upColor : downColor,
  }
}

/** 蜡烛 series 配色随 CandleStyle 分叉：'solid' 实心填充（迁移前既有外观，borderColor=fill 同色）；
 *  'hollow' 空心——body 用 bg 色填充（挖空视觉），只留描边传达涨跌，wick 颜色不受样式影响。 */
function candlestickSeriesOptions(theme: ChartTheme, style: CandleStyle) {
  if (style === 'hollow') {
    return {
      upColor: 'rgba(0, 0, 0, 0)',
      downColor: 'rgba(0, 0, 0, 0)',
      borderUpColor: theme.up,
      borderDownColor: theme.down,
      wickUpColor: theme.up,
      wickDownColor: theme.down,
      borderVisible: true,
    }
  }
  return {
    upColor: theme.up,
    downColor: theme.down,
    borderUpColor: theme.up,
    borderDownColor: theme.down,
    wickUpColor: theme.up,
    wickDownColor: theme.down,
  }
}

export class LightweightChartsAdapter implements ChartEngineAdapter {
  private lwc: LWCModule | null = null
  private chart: IChartApi | null = null
  private series: ISeriesApi<'Candlestick'> | null = null
  private volumeSeries: ISeriesApi<'Histogram'> | null = null
  private theme: ChartTheme | null = null
  private crosshairHandlers = new Set<CrosshairHandler>()
  private lastCandles: ChartCandle[] = []
  // create() 是 async（动态 import）；destroy() 若在 import resolve 前调用需要短路，避免挂载已销毁的容器
  private disposed = false
  // 指标叠加线：seriesId → 底层 LWC line series 句柄，供 upsertIndicatorSeries/removeIndicatorSeries 增删改
  private indicatorSeries = new Map<string, ISeriesApi<'Line'>>()
  // 蜡烛渲染样式（issue #8）：出厂默认 'solid'（迁移前既有外观），随 applyCandleStyle() 更新
  private candleStyle: CandleStyle = 'solid'

  async create(container: HTMLElement, theme: ChartTheme): Promise<void> {
    this.theme = theme
    const LWC = await import('lightweight-charts')
    if (this.disposed) return
    this.lwc = LWC

    const chart = LWC.createChart(container, {
      layout: {
        background: { type: LWC.ColorType.Solid, color: 'transparent' },
        textColor: theme.text,
        fontFamily: 'var(--font-roboto-mono), monospace',
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: theme.grid },
        horzLines: { color: theme.grid },
      },
      rightPriceScale: { borderColor: theme.grid },
      timeScale: {
        borderColor: theme.grid,
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: { mode: LWC.CrosshairMode.Normal },
      autoSize: true,
    })

    const series = chart.addSeries(LWC.CandlestickSeries, candlestickSeriesOptions(theme, this.candleStyle))

    chart.subscribeCrosshairMove((param) => {
      if (this.crosshairHandlers.size === 0) return
      const point = this.readCrosshairPoint(param)
      for (const handler of this.crosshairHandlers) handler(point)
    })

    this.chart = chart
    this.series = series
  }

  /**
   * 逃生舱：暴露底层 candlestick series 供 vendor 专属能力使用（如 VRVP primitive attachPrimitive）。
   * 刻意不进 ChartEngineAdapter 接口——VRVP 是 lightweight-charts 专属的 ISeriesPrimitive 机制，不是
   * 通用图表概念，接口污染会让换引擎变难。调用方需 `instanceof LightweightChartsAdapter` 特性检测后使用，
   * fallback/其它引擎下这个能力天然不存在。create() 完成前返回 null。
   */
  getSeriesForVendorExtensions(): ISeriesApi<'Candlestick'> | null {
    return this.series
  }

  /**
   * Phase 4.1 逃生舱：订阅图表点击并映射到数据坐标 { time, price }。
   * 刻意不进 ChartEngineAdapter 接口——绘图工具是 lightweight-charts 专属能力，
   * 需要 `instanceof LightweightChartsAdapter` 特性检测后使用（fallback 引擎无此能力）。
   * time/price 为 null 表示点击未落在数据/可映射区域（如空白区），调用方应忽略。
   */
  subscribeChartClick(handler: (point: { time: number | null; price: number | null }) => void): () => void {
    if (!this.chart || !this.series) return () => {}
    const onMouseEvent = (param: MouseEventParams<Time>) => {
      const time = param.time !== undefined && param.time !== null ? (param.time as number) : null
      let price: number | null = null
      if (param.point && this.series) {
        const p = this.series.coordinateToPrice(param.point.y)
        price = p !== undefined && p !== null ? (p as number) : null
      }
      handler({ time, price })
    }
    this.chart.subscribeClick(onMouseEvent)
    return () => this.chart?.unsubscribeClick(onMouseEvent)
  }

  resize(width: number, height: number): void {
    // autoSize:true 已让引擎跟随容器 ResizeObserver 自适应；显式 resize 仅用于非 autoSize 场景兜底
    this.chart?.resize(width, height)
  }

  destroy(): void {
    this.disposed = true
    this.chart?.remove()
    this.chart = null
    this.series = null
    this.volumeSeries = null
    this.lwc = null
    this.crosshairHandlers.clear()
    this.lastCandles = []
    this.indicatorSeries.clear()
  }

  setCandles(candles: ChartCandle[]): void {
    if (!this.series) return
    this.lastCandles = candles
    this.series.setData(candles.map(toCandlestickPoint))
    this.chart?.timeScale().fitContent()
  }

  updateLastCandle(candle: ChartCandle): void {
    if (!this.series) return
    this.series.update(toCandlestickPoint(candle))
    if (this.lastCandles.length > 0) {
      this.lastCandles[this.lastCandles.length - 1] = candle
    }
  }

  appendCandle(candle: ChartCandle): void {
    if (!this.series) return
    this.series.update(toCandlestickPoint(candle))
    this.lastCandles = [...this.lastCandles, candle]
  }

  setVolume(candles: ChartCandle[] | null): void {
    if (!this.chart || !this.lwc) return
    if (candles === null) {
      if (this.volumeSeries) {
        this.chart.removeSeries(this.volumeSeries)
        this.volumeSeries = null
      }
      return
    }
    const upColor = this.theme?.up ?? '#26a69a'
    const downColor = this.theme?.down ?? '#ef5350'
    if (!this.volumeSeries) {
      this.volumeSeries = this.chart.addSeries(this.lwc.HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: 'volume',
      })
      this.volumeSeries.priceScale().applyOptions({
        scaleMargins: { top: 0.8, bottom: 0 },
      })
    }
    this.volumeSeries.setData(candles.map((c) => toVolumePoint(c, upColor, downColor)))
  }

  /**
   * 指标叠加线：'price' 挂在主价格轴（与蜡烛图共享），'separate' 挂一条独立的右侧价格轴
   * （priceScaleId = `indicator-pane:${seriesId}`，每条 separate 线独立轴——v1 不做多指标共享一个
   * 震荡面板的堆叠布局，简单换来正确：RSI 0-100 和 MACD 的量纲不同，共享一条轴会互相挤压）。
   * 重复调用同一 seriesId 直接 setData 覆盖，不重建 series（保持视图缩放状态不跳动）。
   */
  upsertIndicatorSeries(
    seriesId: string,
    points: IndicatorLinePoint[],
    style: IndicatorSeriesStyle,
    pane: 'price' | 'separate',
  ): void {
    if (!this.chart || !this.lwc) return
    const data: LineData[] = points
      .filter((p) => Number.isFinite(p.value))
      .map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))

    let series = this.indicatorSeries.get(seriesId)
    if (!series) {
      series = this.chart.addSeries(this.lwc.LineSeries, {
        color: style.color,
        lineWidth: (style.lineWidth ?? 1.5) as 1 | 2 | 3 | 4,
        priceScaleId: pane === 'price' ? 'right' : `indicator-pane:${seriesId}`,
        lastValueVisible: false,
        priceLineVisible: false,
      })
      if (pane === 'separate') {
        series.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } })
      }
      this.indicatorSeries.set(seriesId, series)
    } else {
      series.applyOptions({ color: style.color, lineWidth: (style.lineWidth ?? 1.5) as 1 | 2 | 3 | 4 })
    }
    series.setData(data)
  }

  removeIndicatorSeries(seriesId: string): void {
    const series = this.indicatorSeries.get(seriesId)
    if (!series || !this.chart) return
    this.chart.removeSeries(series)
    this.indicatorSeries.delete(seriesId)
  }

  applyTheme(theme: ChartTheme): void {
    this.theme = theme
    if (!this.chart || !this.series) return
    this.chart.applyOptions({
      layout: { textColor: theme.text },
      grid: {
        vertLines: { color: theme.grid },
        horzLines: { color: theme.grid },
      },
      rightPriceScale: { borderColor: theme.grid },
      timeScale: { borderColor: theme.grid },
    })
    this.series.applyOptions(candlestickSeriesOptions(theme, this.candleStyle))
  }

  /** issue #8：切换蜡烛渲染样式——实心（迁移前既有外观）/ 空心（只描边不填充）。
   *  series 尚未挂载（create() 未完成）时安全 no-op，稍后 create() 会用最新 this.candleStyle 初始化。 */
  applyCandleStyle(style: CandleStyle): void {
    this.candleStyle = style
    if (!this.series || !this.theme) return
    this.series.applyOptions(candlestickSeriesOptions(this.theme, style))
  }

  onCrosshairMove(handler: CrosshairHandler): () => void {
    this.crosshairHandlers.add(handler)
    return () => this.crosshairHandlers.delete(handler)
  }

  private readCrosshairPoint(
    param: Parameters<Parameters<IChartApi['subscribeCrosshairMove']>[0]>[0],
  ): CrosshairPoint {
    if (!this.series || param.time === undefined) return null
    const data = param.seriesData.get(this.series) as CandlestickData | undefined
    if (!data) return null
    return {
      time: param.time as number,
      open: data.open,
      high: data.high,
      low: data.low,
      close: data.close,
    }
  }
}
