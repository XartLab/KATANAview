// SPDX-License-Identifier: AGPL-3.0-only
import { indexOfTime } from '../model/bars'
import { ChartModel } from '../model/chart-model'
import type { ChartOptions, DeepPartial } from '../model/types'
import { bidAskPrimitive } from '../primitives/bid-ask'
import { fillMarkersPrimitive } from '../primitives/fill-markers'
import { priceLine } from '../primitives/price-line'
import { seriesMarkersPrimitive } from '../primitives/series-markers'
import { timescaleMarksPrimitive } from '../primitives/timescale-marks'
import { createChartView } from '../view/chart-view'
import type { ChartApi, SeriesApi, SeriesDataApi } from './chart-api'

// createChart：把引擎挂到一个 DOM 容器上。数据与计算在 ChartModel（model/），画面、动效与输入在 ChartView（view/），
// 这里只把公开接口接到两者上。

export function createChart(container: HTMLElement, initial: DeepPartial<ChartOptions> = {}): ChartApi {
  const model = new ChartModel(initial)
  const view = createChartView(container, model)
  const { time } = model
  // 买一卖一也是可画层，创建时挂上；价格从 setBidAsk 来，画不画看选项。
  const quote = bidAskPrimitive()
  view.attachPrimitive(quote.primitive)
  // 序列标记（#1820）先挂、成交箭头后挂：同一层里后挂的先命中，重叠处成交箭头（用户自己的真单）压过序列标记。
  const seriesMarks = seriesMarkersPrimitive()
  view.attachPrimitive(seriesMarks.primitive)
  view.attachPrimitive(seriesMarks.tip)
  // 时间轴标记（#2189）：主图最下面一条带，不跟挂在 K 线上下的标记抢地方；先于成交箭头挂（命中时成交箭头先）。
  const timeMarks = timescaleMarksPrimitive()
  view.attachPrimitive(timeMarks.primitive)
  view.attachPrimitive(timeMarks.tip)
  // 成交箭头同理：创建时挂上，标记从 setFillMarkers 来。
  // 价格线的标签条是成交箭头文字要躲开的地方：箭头问当前挂着的线要这一帧的位置。
  const lines = new Set<ReturnType<typeof priceLine>>()
  const fills = fillMarkersPrimitive((scope) => [...lines].flatMap((line) => line.tagRect(scope) ?? []), seriesMarks)
  view.attachPrimitive(fills.primitive)
  view.attachPrimitive(fills.tip)
  const main: SeriesDataApi = {
    setData(bars) {
      model.setData(bars)
      view.dataReset()
    },
    prependData(bars) {
      const added = model.prependData(bars)
      if (added > 0) view.dataPrepended(added)
      return added
    },
    update(bar, how, back) {
      const previous = view.shownLast()
      const kind = model.update(bar, how, back)
      if (kind !== 'ignored') view.dataUpdated(kind === 'update' ? previous : undefined)
    },
    pop(count) {
      if (count <= 0) return
      if (count >= model.raw.length) return main.setData([])
      model.pop(count)
      view.dataUpdated(undefined)
    },
    bars: () => model.raw,
  }

  return {
    element: view.element,
    mainSeries: () => main,
    addSeries(type, options = {}) {
      const series = model.addSeries(type, options)
      let removed = false
      // 拿掉以后再调不做事：宿主可能还拿着句柄。
      const live = (change: () => void) => {
        if (!removed) {
          change()
          view.invalidate()
        }
      }
      view.invalidate()
      const api: SeriesApi = {
        setData: (bars) => live(() => series.setData(bars, model.raw)),
        prependData(bars) {
          let added = 0
          live(() => {
            added = series.prependData(bars, model.raw)
          })
          return added
        },
        update: (bar, kind, back) => live(() => series.update(bar, kind, model.raw, back)),
        pop: (count) => count > 0 && live(() => series.pop(count, model.raw)),
        bars: () => series.raw,
        applyOptions: (patch) => live(() => model.applySeriesOptions(series, patch)),
        options: () => series.options,
        barAt: (index) => series.aligned[index] ?? null,
        remove() {
          if (removed) return
          model.removeSeries(series)
          view.invalidate()
          removed = true
        },
      }
      return api
    },
    applyOptions(patch) {
      const { restyled } = model.applyOptions(patch)
      view.optionsChanged(restyled, Boolean(patch.colors), Boolean(patch.localization))
    },
    options: () => model.options,
    subscribeCrosshair: view.subscribeCrosshair,
    setCrosshair: view.setCrosshair,
    subscribeVisibleRange: view.subscribeVisibleRange,
    visiblePriceRange: view.visiblePriceRange,
    setVisiblePriceRange: view.setVisiblePriceRange,
    subscribeVisiblePriceRange: view.subscribeVisiblePriceRange,
    autoScale: view.autoScale,
    subscribeAutoScale: view.subscribeAutoScale,
    scrollBars(bars) {
      view.stopMotion()
      time.scrollBars(bars)
      view.invalidate()
    },
    zoom(factor) {
      view.zoomTo(view.zoomBase() * factor)
    },
    scrollToRealtime: view.scrollToLatest,
    scrollPage: view.scrollPage,
    resetView: view.resetView,
    resetTimeScale: view.resetTimeScale,
    fitContent() {
      view.stopMotion()
      view.cancelZoom()
      time.fitContent()
      view.invalidate()
    },
    setAutoScale(on) {
      if (on) model.resetPane(0)
      else model.price.setOptions({ autoScale: false })
      view.invalidate()
    },
    setStudies(specs) {
      model.setStudies(specs)
      view.studiesChanged()
    },
    refreshStudies() {
      model.refreshHostStudies()
      view.studiesChanged()
    },
    subscribeStudyInputs: view.subscribeStudyInputs,
    subscribeStudyClock: view.subscribeStudyClock,
    panes: view.paneInfo,
    subscribePanes: view.subscribePanes,
    paneLayout: view.paneLayout,
    setPaneLayout: view.setPaneLayout,
    movePane: view.movePane,
    subscribePaneChanges: view.subscribePaneChanges,
    studyReadout: (index) => model.studyReadout(index),
    studyData: () => model.studyData(),
    setNow: view.setNow,
    screenshot: view.screenshot,
    priceToCoordinate(value, id) {
      const pane = model.paneById(id)
      return pane && Number.isFinite(value) ? pane.price.yOf(value) : null
    },
    coordinateToPrice(y, id) {
      const pane = model.paneById(id)
      return pane ? pane.price.priceAt(y) : null
    },
    regionAt: view.regionAt,
    hitAt: view.hitAt,
    logicalToCoordinate: (logical) => time.xOf(logical),
    coordinateToLogical: (x) => time.indexAt(x),
    timeToCoordinate(target) {
      const index = indexOfTime(model.display, target)
      return index < 0 ? null : time.xOf(index)
    },
    coordinateToTime(x) {
      const index = Math.round(time.indexAt(x))
      return model.display[index]?.time ?? null
    },
    visibleLogicalRange: () => (model.display.length > 0 ? time.logicalRange() : null),
    setVisibleLogicalRange(range) {
      view.stopMotion()
      view.cancelZoom()
      time.setLogicalRange(range.from, range.to)
      view.invalidate()
    },
    holdVisibleRange: () => (model.display.length > 0 ? time.holdRange() : () => {}),
    visibleTimeRange() {
      const { from, to } = time.visibleRange()
      return to >= from ? { from: model.display[from].time, to: model.display[to].time } : null
    },
    setVisibleTimeRange(range) {
      const display = model.display
      const first = display.findIndex((bar) => bar.time >= range.from)
      let last = -1
      for (let index = display.length - 1; index >= 0; index--)
        if (display[index].time <= range.to) {
          last = index
          break
        }
      if (first < 0 || last < first) return
      view.stopMotion()
      view.cancelZoom()
      time.setLogicalRange(first - 0.5, last + 0.5)
      view.invalidate()
    },
    subscribeClick: view.subscribeClick,
    subscribeDblClick: view.subscribeDblClick,
    subscribeMiddleClick: view.subscribeMiddleClick,
    createPriceLine(input) {
      const line = priceLine(input)
      lines.add(line)
      const detach = view.attachPrimitive(line.primitive)
      return {
        applyOptions: line.applyOptions,
        options: line.options,
        subscribeDrag: line.subscribeDrag,
        glideTo: line.glideTo,
        remove: () => {
          lines.delete(line)
          detach()
        },
      }
    },
    attachPrimitive: view.attachPrimitive,
    setBidAsk: quote.setBidAsk,
    setFillMarkers: fills.set,
    fillMarkerIds: fills.ids,
    setSeriesMarkers: seriesMarks.set,
    setTimescaleMarks: timeMarks.set,
    hitInfo: view.hitInfo,
    setTradeLinks: fills.setLinks,
    bidAsk: quote.bidAsk,
    remove: view.remove,
  }
}
