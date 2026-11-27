// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { symbolTimeZone } from '@katanaview/market/catalog'
import { parseFrame } from '@katanaview/market/frames'
import type { ChartApi } from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { filterParams, newsMarketOf } from '../kit/news-data'
import { useNewsProvider } from '../kit/use-news-provider'
import type { PanelContext } from '../kit/types'
import { token } from './css-token'
import {
  MAX_RANGE_DAYS,
  buildNewsMarks,
  dailyCloses,
  daysToBars,
  dateIn,
  impactOrder,
  markSpan,
  parseNewsDays,
  type MarkColors,
  type NewsDay,
} from './news-marks'
import { setNewsNote, setRailTarget } from './news-rail'

// K 线上的新闻标记（#2189 第 5 节）：取已载入 K 线首个到末个交易日（最多 800 个自然日）的 news.days，按图上的周期变成标记交给图表包的 setTimescaleMarks。
// K 线载入的范围变了才重取，另外跟着数据集的刷新间隔（60 s）重取。回放里不画：days 按交易日聚合，分不出那一刻拿不拿得到（asOf / availableAt）。

const SERIES_FALLBACK = ['#6ea8fe', '#7bd389', '#e0b050', '#c792ea', '#f28b82', '#4dd0e1', '#ff9e64', '#aab2c0']
const DAY_MS = 86_400_000
/** 取数失败后多久重试（毫秒）：同热门榜的 RETRY_MS（panels/watchlist/use-hot-data.ts）。 */
const RETRY_MS = 30_000

/** 取分类色：`--series-1` 到 `--series-8`，和「其他」的 `--series-other`（画布读不了 CSS 变量，这里取出值再传）。 */
function readColors(): MarkColors {
  return {
    series: (index) => token(`--series-${index + 1}`, SERIES_FALLBACK[index % SERIES_FALLBACK.length]),
    other: token('--series-other', '#7a8190'),
  }
}

type Span = { from: string; to: string; capped: boolean }
type Loaded = { key: string; days: NewsDay[]; order: ReadonlyMap<string, number> } | { key: string; error: string }

const reasonOf = (error: unknown): string => {
  const text = (error as { reason?: { text?: unknown } } | null)?.reason?.text
  if (typeof text === 'string' && text) return text
  return error instanceof Error && error.message ? error.message : t`取数失败，服务没有说原因`
}

/** 画新闻标记并接点击（点标记开事件栏）。没画出来的原因经 setNewsNote 写到状态牌。 */
export function useNewsMarks(api: ChartApi | null, ctx: PanelContext, symbol: string, replay: boolean) {
  const chartId = ctx.instance.id
  const { settings } = ctx
  const market = newsMarketOf(symbol)
  const frame = settings.barType === 'time' ? parseFrame(String(settings.timeframe)) : null
  const on = settings.newsMarks !== false
  const provider = useNewsProvider('news.days')
  const impact = Array.isArray(settings.newsImpact) ? (settings.newsImpact as string[]) : []
  const direction = Array.isArray(settings.newsDirection) ? (settings.newsDirection as string[]) : []
  const filter = filterParams(impact, direction)
  const filterKey = JSON.stringify(filter)
  const active = on && !replay && market !== null && frame !== null && api !== null
  const [span, setSpan] = useState<Span | null>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  // K 线载入的范围：首根与末根所在的交易日（交易所时区；加密货币 UTC）。
  const zone = market === 'crypto' ? 'UTC' : (symbolTimeZone(symbol) ?? 'UTC')
  const readSpan = useEffectEvent((chart: ChartApi): Span | null => {
    const bars = chart.mainSeries().bars()
    if (bars.length === 0) return null
    const last = dateIn(bars[bars.length - 1].time, zone)
    const floor = new Date(Date.parse(`${last}T00:00:00Z`) - (MAX_RANGE_DAYS - 1) * DAY_MS).toISOString().slice(0, 10)
    const first = dateIn(bars[0].time, zone)
    return first < floor ? { from: floor, to: last, capped: true } : { from: first, to: last, capped: false }
  })
  useEffect(() => {
    if (!api || !active) return
    const update = () => {
      const next = readSpan(api)
      setSpan((old) => (old?.from === next?.from && old?.to === next?.to && old?.capped === next?.capped ? old : next))
    }
    update()
    return api.subscribeVisibleRange(update)
  }, [api, active, symbol, settings.timeframe])

  const source = provider?.source ?? null
  const key = `${source}|${symbol}|${market}|${span?.from}|${span?.to}|${filterKey}`
  const currentProvider = useEffectEvent(() => provider)
  useEffect(() => {
    if (!active || !source || !span || market === null) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      const current = currentProvider()
      if (!current) return
      const seconds = current.spec.refresh.kind === 'interval' ? current.spec.refresh.seconds : null
      const days = current.query(
        'news.days',
        { market, symbol, tradeDateFrom: span.from, tradeDateTo: span.to, ...filter },
        controller.signal,
      )
      const meta = current.query('news.meta', {}, controller.signal)
      Promise.all([days, meta])
        .then(([dayTable, metaTable]) => {
          if (controller.signal.aborted) return
          setLoaded({ key, days: parseNewsDays(dayTable.rows), order: impactOrder(metaTable.rows, market) })
          if (seconds !== null) timer = setTimeout(load, seconds * 1000)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setLoaded({ key, error: reasonOf(error) })
          timer = setTimeout(load, RETRY_MS)
        })
    }
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // filter、span、market 都在 key 里，key 变了才重取
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [active, source, key])

  // 画：K 线与新闻都没变、只是窗口动了时，复用「哪天落在哪根」的结果。
  const cache = useRef<{
    sig: string
    placed: Map<number, NewsDay[]>
    closes: { date: string; close: number }[]
  } | null>(null)
  const draw = useEffectEvent((chart: ChartApi) => {
    if (!frame || !loaded || loaded.key !== key || 'error' in loaded) return
    const bars = chart.mainSeries().bars()
    const range = chart.visibleLogicalRange()
    const sig = `${loaded.key}|${bars.length}|${bars[0]?.time}|${bars.at(-1)?.time}|${loaded.days.length}`
    if (cache.current?.sig !== sig)
      cache.current = {
        sig,
        placed: daysToBars(loaded.days, bars, frame, zone),
        closes: dailyCloses(bars, frame, zone),
      }
    chart.setTimescaleMarks(
      buildNewsMarks({
        days: loaded.days,
        bars,
        frame,
        zone,
        order: loaded.order,
        colors: readColors(),
        visible: range ? { from: Math.floor(range.from), to: Math.ceil(range.to) } : undefined,
        placed: cache.current.placed,
        closes: cache.current.closes,
      }),
    )
  })
  useEffect(() => {
    if (!api || !active) return
    draw(api)
    const off = api.subscribeVisibleRange(() => draw(api))
    return () => {
      off()
      api.setTimescaleMarks([])
    }
  }, [api, active, loaded, key])

  // 点标记：开事件栏（图不动：只开栏，不滚、不缩）。
  const open = useEffectEvent((hovered: string | null) => {
    const range = markSpan(hovered)
    if (range && market !== null) setRailTarget(chartId, { kind: 'day', symbol, market, ...range, range: null })
  })
  useEffect(() => {
    if (!api || !active) return
    return api.subscribeClick((event) => open(event.hovered))
  }, [api, active])

  // 没画出来的原因，写在状态牌里。
  const failed = loaded && loaded.key === key && 'error' in loaded ? loaded.error : null
  const note = !on
    ? null
    : replay
      ? t`回放中不显示新闻标记`
      : market === null
        ? t`这个市场还没有新闻标记`
        : frame === null
          ? t`这种柱型不显示新闻标记`
          : !provider
            ? t`没有新闻数据源，不显示新闻标记`
            : failed !== null
              ? t`新闻标记取数失败：${failed}`
              : span?.capped
                ? t`新闻标记只取了最近 800 天`
                : null
  useEffect(() => {
    setNewsNote(chartId, note)
    return () => setNewsNote(chartId, null)
  }, [chartId, note])
}
