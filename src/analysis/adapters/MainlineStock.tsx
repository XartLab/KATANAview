// SPDX-License-Identifier: AGPL-3.0-only
import { candleShapes } from '@katana-ui/react/cn'
import type { Bar } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { DataSource } from '../../connections/sources/source-types'
import type { ReplayStock } from '../ladder-replay-model'
import { barsUpTo, cardCandles, sessionMinute } from '../rps-card'
import { barPoints } from '../stock-rail-model'
import { DAY } from './day-tape'
import { loadCardBars } from './RpsHoverCard'

// 「主线」里点开的一只票：左边日 K，中间的分时跟外面共用一条时间轴，只画到时间线那一刻。

export type StockSource = (symbol: string) => DataSource | null | undefined

type Loaded = { key: string; daily: readonly Bar[]; minutes: readonly Bar[] } | { key: string; failed: true }

const TALL = 118
const K_WIDE = 196

export function MainlineStock({
  stock,
  day,
  m,
  width,
  source,
}: {
  stock: ReplayStock
  day: string | null
  m: number
  width: number
  source: ReturnType<StockSource>
}) {
  const { t } = useLingui()
  const key = `${source?.id ?? ''} ${stock.code} ${day ?? ''}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    if (!source) return
    let live = true
    loadCardBars(source, stock.code, day).then(
      (bars) => live && setLoaded({ key, ...bars }),
      () => live && setLoaded({ key, failed: true }),
    )
    return () => {
      live = false
    }
  }, [source, stock.code, day, key])

  const bars = loaded?.key === key && !('failed' in loaded) ? loaded : null
  const candles = bars ? cardCandles(barsUpTo(bars.daily, day)) : []
  const daily = candleShapes(candles, K_WIDE, TALL)
  const points =
    bars && day
      ? barPoints(bars.minutes, bars.daily, day).flatMap(({ time, value }) => {
          const minute = sessionMinute(Date.parse(`${day}T${time.length === 5 ? `${time}:00` : time}+08:00`))
          return minute === null || value === null || minute > m ? [] : [{ minute, value }]
        })
      : []
  const high = Math.max(1, ...points.map((point) => point.value))
  const low = Math.min(0, ...points.map((point) => point.value))
  const y = (value: number) => 8 + ((high - value) / (high - low)) * (TALL - 16)
  const line = points.map(({ minute, value }) => `${((minute / DAY) * width).toFixed(1)} ${y(value).toFixed(1)}`)
  const last = points.at(-1)
  const why =
    !source || (loaded?.key === key && 'failed' in loaded) ? t`走势没取到` : bars ? t`这一天没有分时` : t`正在读取`

  return (
    <div className="kc-ml-open">
      <div className="kc-ml-daily">
        {daily && (
          <svg width={K_WIDE} height={TALL} role="img" aria-label={t`${stock.name} 近 ${candles.length} 根日 K`}>
            {daily.shapes.map((shape) => (
              <g key={shape.wickX} className="k-mink-candle" data-tone={shape.tone}>
                <line x1={shape.wickX} x2={shape.wickX} y1={shape.wickTop} y2={shape.wickBottom} />
                <rect x={shape.bodyX} y={shape.bodyTop} width={shape.bodyWidth} height={shape.bodyHeight} />
              </g>
            ))}
          </svg>
        )}
      </div>
      <div className="kc-ml-minute">
        {last ? (
          <>
            <svg width={width} height={TALL} role="img" aria-label={t`${stock.name} 的分时`}>
              <line x1={0} x2={width} y1={y(0)} y2={y(0)} />
              <path
                className="is-area"
                fill="url(#kc-ml-river)"
                d={`M${line[0]}L${line.join('L')}L${(last.minute / DAY) * width} ${y(0)}L0 ${y(0)}Z`}
              />
              <path className="is-line" d={`M${line.join('L')}`} />
            </svg>
            <span style={{ left: (last.minute / DAY) * width, top: y(last.value) }}>
              {`${last.value > 0 ? '+' : ''}${last.value.toFixed(2)}%`}
            </span>
          </>
        ) : (
          <p>{why}</p>
        )}
      </div>
      <p className="kc-ml-why">{stock.topics.join(t`、`) || stock.industry}</p>
    </div>
  )
}
