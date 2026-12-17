// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { symbolTimeZone } from '@katanaview/market/catalog'
import { parseFrame } from '@katanaview/market/frames'
import { timescaleGroupIds, type ChartApi, type TimescaleGroupStyle } from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { filterParams, newsMarketOf } from '../kit/news-data'
import { useNewsProvider } from '../kit/use-news-provider'
import type { PanelContext } from '../kit/types'
import { useThemeRevision } from '../../styles/appearance'
import { token, tokenPx } from './css-token'
import {
  buildNewsMarks,
  impactOrder,
  loadedSpan,
  markCache,
  markSpan,
  newsEntries,
  newsGroupTip,
  parseNewsDays,
  type NewsEntry,
  type MarkCache,
  type MarkColors,
  type NewsDay,
  type Span,
} from './news-marks'
import { setNewsNote, setRailTarget } from './news-rail'

// K 线上的新闻标记（#2189 第 5 节）：取已载入 K 线首个到末个交易日（最多 800 个自然日）的 news.days，按图上的周期变成标记交给图表包的 setTimescaleMarks。
// K 线载入的范围变了才重取，另外跟着数据集的刷新间隔（60 s）重取。回放里不画：days 按交易日聚合，分不出那一刻拿不拿得到（asOf / availableAt）。

const SERIES_FALLBACK = ['#6ea8fe', '#7bd389', '#e0b050', '#c792ea', '#f28b82', '#4dd0e1', '#ff9e64', '#aab2c0']
/** 取数失败后多久重试（毫秒）：同热门榜的 RETRY_MS（panels/watchlist/use-hot-data.ts）。 */
const RETRY_MS = 30_000

/**
 * 取分类色：`--series-1` 到 `--series-8`，和「其他」的 `--series-other`；悬停牌里的涨跌数字取 `--pnl-up` / `--pnl-down`（跟「涨跌颜色」设置走），
 * 平用 `--ink-300`（同品种详情的平盘，symbol-details.css 的 .kc-sd-change.is-flat）。画布读不了 CSS 变量，这里取出值再传。
 */
function readColors(): MarkColors {
  return {
    series: (index) => token(`--series-${index + 1}`, SERIES_FALLBACK[index % SERIES_FALLBACK.length]),
    other: token('--series-other', '#7a8190'),
    moves: {
      up: token('--pnl-up', '#5bd36b'),
      down: token('--pnl-down', '#ff5a5a'),
      flat: token('--ink-300', '#a0a0a0'),
    },
  }
}

/**
 * 簇气泡的样子（尺寸、字号、颜色都取 @katana-ui/tokens）：高 --space-4（16px，同单个标记的最大直径 MARK_MAX），
 * 字号 --text-tag-size（9px，同单个标记里的数字），左右留白与簇间空隙 --space-hair（2px）；
 * 填 --ink-200（中性字色：一簇里几天类型不一，不用分类色，跟单个标记分得开），字用图的背景色（同单个标记），背后那一张描 --series-other。
 * 尺寸要量（token 是 round(calc()) 表达式），只在挂上与换主题时量一次。
 */
function readGroupStyle(background: string): Omit<TimescaleGroupStyle, 'tooltip'> {
  return {
    color: token('--ink-200', '#c3ccda'),
    textColor: background,
    edge: token('--series-other', '#7a8190'),
    size: tokenPx('--space-4', 16),
    font: tokenPx('--text-tag-size', 9),
    pad: tokenPx('--space-hair', 2),
    air: tokenPx('--space-hair', 2),
  }
}

/** 点开一簇的弹层：在图上哪里（相对图的 CSS 像素，取点下去的位置），列哪几项。 */
export type GroupPick = { x: number; y: number; entries: NewsEntry[] }

type Loaded = { key: string; days: NewsDay[]; order: ReadonlyMap<string, number> } | { key: string; error: string }

const reasonOf = (error: unknown): string => {
  const text = (error as { reason?: { text?: unknown } } | null)?.reason?.text
  if (typeof text === 'string' && text) return text
  return error instanceof Error && error.message ? error.message : t`取数失败，服务没有说原因`
}

/** 画新闻标记并接点击（点标记开事件栏）。没画出来的原因经 setNewsNote 写到状态牌。 */
export function useNewsMarks(
  api: ChartApi | null,
  ctx: PanelContext,
  symbol: string,
  replay: boolean,
): { pick: GroupPick | null; closePick: () => void; choose: (entry: NewsEntry) => void } {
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
  const readSpan = useEffectEvent((chart: ChartApi): Span | null =>
    frame === null ? null : loadedSpan(chart.mainSeries().bars(), frame, zone),
  )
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

  // 画：K 线与新闻都没变、只是窗口动了时，复用「哪天落在哪根」与逐日收盘（变没变按引用判断，见 markCache）。
  const cache = useRef<MarkCache | null>(null)
  // 这一份标记的每一项（按 id）：并簇后的悬停牌与点开的弹层从这里取。
  const byId = useRef(new Map<string, NewsEntry>())
  // 主题或「涨跌颜色」换了：重读颜色重画（画布读不到 CSS 变量的变化）。
  const themeRevision = useThemeRevision()
  const groupLook = useRef<{
    revision: number
    background: string
    style: Omit<TimescaleGroupStyle, 'tooltip'>
  } | null>(null)
  const draw = useEffectEvent((chart: ChartApi) => {
    if (!frame || !loaded || loaded.key !== key || 'error' in loaded) return
    const bars = chart.mainSeries().bars()
    const range = chart.visibleLogicalRange()
    cache.current = markCache(cache.current, loaded.days, bars, frame, zone)
    const colors = readColors()
    const input = {
      days: loaded.days,
      bars,
      frame,
      zone,
      order: loaded.order,
      colors,
      visible: range ? { from: Math.floor(range.from), to: Math.ceil(range.to) } : undefined,
      placed: cache.current.placed,
      closes: cache.current.closes,
    }
    const entries = newsEntries(input)
    byId.current = new Map(entries.map((entry) => [entry.id, entry]))
    const background = chart.options().colors.background
    if (groupLook.current?.revision !== themeRevision || groupLook.current.background !== background)
      groupLook.current = { revision: themeRevision, background, style: readGroupStyle(background) }
    const members = (ids: readonly { id: string }[]) =>
      ids.map((mark) => byId.current.get(mark.id)).filter((entry) => entry !== undefined)
    chart.setTimescaleMarks(buildNewsMarks(input, entries), {
      ...groupLook.current.style,
      tooltip: (marks) => newsGroupTip(members(marks), colors.moves),
    })
  })
  useEffect(() => {
    if (!api || !active) return
    draw(api)
    const off = api.subscribeVisibleRange(() => draw(api))
    return () => {
      off()
      api.setTimescaleMarks([])
    }
  }, [api, active, loaded, key, themeRevision])

  // 点标记：开事件栏（图不动：只开栏，不滚、不缩）。点一簇：在点下去的地方开弹层，逐项列出，选一项等于点那一项的标记。
  const [pick, setPick] = useState<GroupPick | null>(null)
  const openDay = (range: { from: string; to: string }) => {
    if (market !== null) setRailTarget(chartId, { kind: 'day', symbol, market, ...range, range: null })
  }
  const open = useEffectEvent((event: { hovered: string | null; x: number; y: number }) => {
    const ids = timescaleGroupIds(event.hovered)
    if (ids) {
      const entries = ids.map((id) => byId.current.get(id)).filter((entry) => entry !== undefined)
      if (entries.length > 0) setPick({ x: event.x, y: event.y, entries })
      return
    }
    const range = markSpan(event.hovered)
    if (range) openDay(range)
  })
  useEffect(() => {
    if (!api || !active) return
    return api.subscribeClick((event) => open(event))
  }, [api, active])
  // 标记摘掉了（关了、换品种、回放）弹层也收起。
  useEffect(() => {
    if (!active) setPick(null)
  }, [active, symbol])

  // 没画出来的原因，写在状态牌里。
  const failed = loaded && loaded.key === key && 'error' in loaded ? loaded.error : null
  const note = !on
    ? null
    : replay
      ? t`回放中不显示新闻标记`
      : market === null
        ? // 这个市场没有新闻数据源（OKX、模拟行情等）：每张图都常驻一条提示只是吵，原因写一次在设置「事件」页的「新闻标记」说明里。
          null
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

  return {
    pick: active ? pick : null,
    closePick: () => setPick(null),
    choose: (entry) => {
      setPick(null)
      openDay(entry)
    },
  }
}
