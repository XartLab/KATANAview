// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { candleShapes } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import { use, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { uiNow } from '../../time/ui-clock'
import type { DataSource } from '../../connections/sources/source-types'
import { MiniIntraday } from '../../ui/MiniIntraday'
import { UpDownContext } from './board-cell'
import {
  beijingDate,
  barsUpTo,
  CARD_DAILY_BARS,
  CARD_MINUTE_BARS,
  cardCandles,
  dayEnd,
  intradayShape,
} from '../rps-card'

// RPS 强度的悬停卡（#2674）：一行停住后出近 60 根日 K 与当日分时。K 线经这只票现在的数据源取（同图表），一张卡取一次、不订阅：
// 卡是瞄一眼用的，停留几秒，不做实时跳动。取不到（没有数据源、源里没有这只票、请求失败）写中性的一句，不画样本线（决策记录 0009）。
// 卡贴在格子外侧（右边，放不下放左边），两侧都放不下才放到行的下面：不压着表格。日 K 的蜡烛画法与配色同 KatanaUI 的 MiniKCardGrid（k-mink-candle，跟涨跌配色走）；
// 迷你分时用应用的 MiniIntraday。两件合成的「个股速览卡」应搬去 KatanaUI（PR 正文列着）。

const K_W = 280
const K_H = 72
const M_W = 280
const M_H = 56
/** 卡宽（像素）：同上面两张图的宽加内距，对得上 analysis.css 的 .kc-an-rps-card。 */
const CARD_WIDTH = 304
/** 卡大约多高：两张图、两行字与内距；只用来判下面放不放得下。 */
const CARD_HEIGHT = 230

type Loaded =
  | { state: 'loading' }
  | { state: 'none'; why: 'source' | 'error' }
  | { state: 'ready'; daily: readonly Bar[]; minutes: readonly Bar[] }

/** 活动日只合并在途请求，历史日才保留已完成的快照。 */
const dailyCache = new Map<string, Promise<readonly Bar[]>>()
const minuteCache = new Map<string, Promise<readonly Bar[]>>()
const CACHE_SIZE = 40

function cached(
  cache: Map<string, Promise<readonly Bar[]>>,
  source: DataSource,
  symbol: string,
  date: string | null,
  ask: { interval: string; limit: number },
): Promise<readonly Bar[]> {
  const today = beijingDate(uiNow())
  const history = date !== null && date < today
  const key = `${source.id} ${symbol} ${date ?? 'latest-' + today}`
  const hit = cache.get(key)
  if (hit) return hit
  // 同一请求可能还有别的卡在等，离开当前行时不撤。
  const signal = new AbortController().signal
  const promise = source.feed().getBars({ symbol, ...ask, signal, ...(date === null ? {} : { end: dayEnd(date) }) })
  const forget = () => {
    if (cache.get(key) === promise) cache.delete(key)
  }
  promise.then(history ? undefined : forget, forget)
  cache.set(key, promise)
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
  return promise
}

/**
 * 只取日 K。date 是表的终点日（cn.rps 的 endDate）：请求带 end = 那天北京时间的最后一刻，复盘往日时不取那天之后的行情
 * （#2678 评审，PIT）；date 为 null 是取最新。
 */
export const loadDailyBars = (source: DataSource, symbol: string, date: string | null) =>
  cached(dailyCache, source, symbol, date, { interval: 'D', limit: CARD_DAILY_BARS + 1 })

/** 卡里的日 K 与 1 分钟线。上游的分钟线只留最近几天，往日的取不到：分时空着，日 K 照给。日 K 没取到才算失败。 */
export async function loadCardBars(source: DataSource, symbol: string, date: string | null) {
  const [daily, minutes] = await Promise.all([
    loadDailyBars(source, symbol, date),
    cached(minuteCache, source, symbol, date, { interval: 'M1', limit: CARD_MINUTE_BARS }).catch((): Bar[] => []),
  ])
  return { daily, minutes }
}

function useCardBars(source: DataSource | null, symbol: string, date: string | null): Loaded {
  const [loaded, setLoaded] = useState<{ key: string; value: Loaded }>({ key: '', value: { state: 'loading' } })
  const key = `${source?.id ?? ''} ${symbol} ${date ?? ''}`
  useEffect(() => {
    if (!source) return
    let live = true
    loadCardBars(source, symbol, date).then(
      (bars) => live && setLoaded({ key, value: { state: 'ready', ...bars } }),
      () => live && setLoaded({ key, value: { state: 'none', why: 'error' } }),
    )
    return () => {
      live = false
    }
  }, [source, symbol, date, key])
  if (!source) return { state: 'none', why: 'source' }
  return loaded.key === key ? loaded.value : { state: 'loading' }
}

export type CardAnchor = {
  left: number
  top: number
  bottom: number
  /** 整格的位置：有就先把卡贴在格子外侧，不压表格内容。 */
  tile?: { left: number; right: number }
}

/**
 * 卡的位置（#2678 评审：不盖住下面几行）：先贴在格子右侧，右边放不下贴左侧，纵向对着这一行、夹在窗口里；两侧都放不下（格子几乎占满窗口宽）
 * 才回到行的下面（下面放不下放上面），都不挡住这一行。
 */
export function cardPlace(anchor: CardAnchor, viewport: { width: number; height: number }) {
  const top = Math.max(8, Math.min(anchor.top - 8, viewport.height - CARD_HEIGHT - 8))
  if (anchor.tile) {
    if (anchor.tile.right + 8 + CARD_WIDTH <= viewport.width - 8) return { left: anchor.tile.right + 8, top }
    if (anchor.tile.left - 8 - CARD_WIDTH >= 8) return { left: anchor.tile.left - 8 - CARD_WIDTH, top }
  }
  const below = anchor.bottom + 4
  const under =
    below + CARD_HEIGHT > viewport.height && anchor.top - 4 - CARD_HEIGHT >= 0 ? anchor.top - 4 - CARD_HEIGHT : below
  return { left: Math.max(8, Math.min(anchor.left, viewport.width - CARD_WIDTH - 8)), top: under }
}

export function RpsHoverCard({
  source,
  symbol,
  name,
  date,
  anchor,
}: {
  source: DataSource | null
  symbol: string
  name: string
  /** 表的终点日（复盘往日时是选的那天）：卡里只画那天及以前的日 K、那天的分时。 */
  date: string | null
  anchor: CardAnchor
}) {
  const { t } = useLingui()
  const updown = use(UpDownContext)
  const bars = useCardBars(source, symbol, date)
  const place = cardPlace(anchor, { width: window.innerWidth, height: window.innerHeight })
  const candles = bars.state === 'ready' ? cardCandles(barsUpTo(bars.daily, date)) : []
  const geometry = candleShapes(candles, K_W, K_H)
  const intraday =
    bars.state === 'ready'
      ? intradayShape(barsUpTo(bars.minutes, date), barsUpTo(bars.daily, date), M_W, M_H, date)
      : null
  const status =
    bars.state === 'loading'
      ? t`正在取 K 线…`
      : bars.state === 'none'
        ? bars.why === 'source'
          ? t`没有连接提供这只票的 K 线`
          : t`这只票的 K 线没取到`
        : null
  const change = intraday?.change ?? null
  return createPortal(
    <div className="kc-an-rps-card" role="tooltip" data-updown={updown} style={{ left: place.left, top: place.top }}>
      <div className="kc-an-rps-card-head">
        <b className="kc-an-rps-card-name">{name}</b>
        <span className="kc-an-rps-card-code">{symbol}</span>
        {intraday?.last != null && (
          <span className={`kc-an-rps-card-last is-${intraday.tone}`}>
            {intraday.last.toFixed(2)}
            {change !== null && ` ${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change).toFixed(2)}%`}
          </span>
        )}
      </div>
      {status !== null ? (
        <p className="kc-an-rps-card-empty">{status}</p>
      ) : (
        <>
          <span className="kc-an-rps-card-label">{t`日 K（近 ${candles.length} 根）`}</span>
          {geometry === null ? (
            <p className="kc-an-rps-card-empty">{t`没有日 K`}</p>
          ) : (
            <svg
              className="kc-an-rps-card-k"
              viewBox={`0 0 ${K_W} ${K_H}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={t`${name} 近 ${candles.length} 根日 K`}
            >
              {geometry.shapes.map((shape, index) => (
                <g key={index} className="k-mink-candle" data-tone={shape.tone}>
                  <line x1={shape.wickX} x2={shape.wickX} y1={shape.wickTop} y2={shape.wickBottom} />
                  <rect x={shape.bodyX} y={shape.bodyTop} width={shape.bodyWidth} height={shape.bodyHeight} />
                </g>
              ))}
            </svg>
          )}
          <span className="kc-an-rps-card-label">{intraday?.date ? t`分时 ${intraday.date}` : t`分时`}</span>
          {intraday && intraday.line !== '' ? (
            <div className="kc-an-rps-card-m">
              <MiniIntraday
                line={intraday.line}
                baseline={intraday.baseline}
                tone={intraday.tone}
                width={M_W}
                height={M_H}
                label={t`${name} 分时`}
              />
            </div>
          ) : (
            <p className="kc-an-rps-card-empty">{date ? t`${date} 的分时取不到` : t`没有分时`}</p>
          )}
        </>
      )}
    </div>,
    document.body,
  )
}
