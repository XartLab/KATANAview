// SPDX-License-Identifier: AGPL-3.0-only
import { rescaledPrices } from '../appearance/adjust-mode'
import { openSourceIds } from '../../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { useLiveQuotes } from '../../../connections/sources/data-sources'
import { usePanelHost } from '../../kit/host'
import type { Datafeed } from '@katanaview/chart'
import { useEffect, useRef } from 'react'
import { isCompareMember } from '../../kit/compare-link'
import { intlLocale } from '../../../i18n/intl-locale'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import type { ChartFeatureEnv } from '../feature-env'
import { loadChartHistory } from '../timeframe/go-to'
import { intradayDaysOf, tradedOn, tradeDateOf, tradingDays, weekdayNames } from './intraday-days'
import { intradayDaysLayer } from './intraday-days-layer'
import { DEFAULT_MIN_SPACING, IntradayRunner } from './intraday-runner'
import { intradayViewOf, isIntradayMode, publishIntradayView } from './intraday-view'
import { setLegendRest } from '../hud/legend-rest'

// 分时的多日拼接与「看哪一天」（K16，#2671）挂到图上：分时模式下（基线图 + 昨收为基准，intraday-preset.ts）每张图一个
// IntradayRunner（intraday-runner.ts，挑日子、补历史、摆范围），这里只管挂上可画层、把设置里的天数（intradayDays）与交易日（tradeDate）
// 交给它、把引擎的事件转给它、退出分时或拆掉时让它作废。读数在 intraday-view.ts，纯逻辑在 intraday-days.ts。

/** 查停牌要往回看几根日线：分钟线最多补到十万根（≈416 个 A 股交易日，推导：100000 ÷ 240），500 根日线盖得住。 */
const DAILY_LOOKBACK = 500

export function useIntradayWindow({ api, ctx, symbol, replay }: ChartFeatureEnv) {
  const id = ctx.instance.id
  const on = isIntradayMode(ctx.settings) && !replay
  const wanted = intradayDaysOf(ctx.settings.intradayDays)
  const target = tradeDateOf(ctx.settings.tradeDate)
  const resolved = useResolvedSymbol(symbol, id)
  const connections = useSelector(usePanelHost().store, (state) => openSourceIds(state.prefs.connections))
  const live = useLiveQuotes(on ? [symbol] : [], connections).get(symbol)
  const quote = live ?? (resolved.state === 'ready' ? resolved.quote : null)
  const quoteTime = quote?.quoteTime
  const source = resolved.state === 'ready' ? resolved.source : null
  // 后复权的柱乘了因子，报价里的昨收没乘，两个不能放一起算涨跌。
  const prevClose = rescaledPrices(ctx.settings, source, ctx.instance.config.layers) ? undefined : quote?.prevClose
  const instrument = resolved.state === 'ready' ? resolved.instrument : null
  const exact = isCompareMember(ctx.instance) && target !== null
  const daily = useRef<{ feed: Datafeed; symbol: string } | null>(null)
  useEffect(() => {
    daily.current = resolved.state === 'ready' && symbol ? { feed: resolved.feed, symbol } : null
  })
  const runner = useRef<IntradayRunner | null>(null)

  // 一张图、进一次分时一个 runner：挂可画层、接引擎事件；退出分时、换了图时让它作废（还在补的历史回来也不碰图）。
  useEffect(() => {
    if (!api || !on) return
    const layer = intradayDaysLayer()
    const abort = new AbortController()
    const detachGrid = api.attachPrimitive(layer.grid)
    const detachLabels = api.attachPrimitive(layer.labels)
    const created = new IntradayRunner(api, {
      traded: async (date, timeZone) => {
        const source = daily.current
        if (!source) return null
        try {
          const bars = await source.feed.getBars({
            symbol: source.symbol,
            interval: 'D',
            adjust: 'none',
            limit: DAILY_LOOKBACK,
            signal: abort.signal,
          })
          const dates = tradingDays(bars, timeZone).map((day) => day.date)
          return tradedOn(dates, date)
        } catch {
          // 日线拉不到：说不清是停牌还是缺数，界面按说不清写。
          return null
        }
      },
      load: (time) => loadChartHistory(id, time),
      publish: (view) => publishIntradayView(id, view),
      current: () => intradayViewOf(id),
      legendRest: (index) => setLegendRest(api, index),
      layer: () => layer,
      frame: (callback) => void requestAnimationFrame(callback),
      weekdays: () => weekdayNames(intlLocale()),
    })
    runner.current = created
    const stopRange = api.subscribeVisibleRange((event) => created.rangeChanged(event.count))
    // 数据更新（现价那一分钟在变）不发范围事件；引擎在没有十字线时随数据更新发一次「十字线回到最新」（bar 为 null），借它重算日读数。
    const stopData = api.subscribeCrosshair((event) => {
      if (event.bar === null) created.refresh()
    })
    return () => {
      created.stop()
      abort.abort()
      stopRange()
      stopData()
      detachGrid()
      detachLabels()
      if (runner.current === created) runner.current = null
    }
  }, [api, id, on])

  useEffect(() => {
    if (on) runner.current?.setQuote(quoteTime, prevClose)
  }, [api, id, on, quoteTime, prevClose])

  // 进分时、换天数、换交易日、换品种：重新挑日子（要的话往前补历史）。数据还没到时等第一批柱（rangeChanged）。
  useEffect(() => {
    if (on) runner.current?.configure({ instrument, wanted, target, exact })
  }, [api, on, wanted, target, exact, symbol, instrument])

  // 退出分时：收起图头的读数、柱距下限与图例换回默认。
  useEffect(() => {
    if (on) return
    publishIntradayView(id, null)
    if (!api) return
    api.applyOptions({ timeScale: { minBarSpacing: DEFAULT_MIN_SPACING } })
    setLegendRest(api, null)
  }, [api, id, on])
  useEffect(() => () => publishIntradayView(id, null), [id])
}
