// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { Bar } from '@katanaview/chart'
import { useEffect, useMemo, useState } from 'react'
import type { DataSource } from '../../connections/sources/source-types'
import { formatValue } from '../format'
import type { LadderCell } from '../ladder-replay-model'
import { lightBars } from '../light-bars'
import { clockOfMinute } from './day-tape'
import { loadDailyBars } from './RpsHoverCard'
import '../../styles/ladder-hero.css'

// 「连板回放」的主角：选中的那只票，和它最近 60 天怎么走到今天的——一天一根光柱，连着的涨停亮。
// 点下面哪一行，它就换成哪只。

type Loaded = { key: string; daily: readonly Bar[] | null }

const PITCH = 8
const WIDE = 5
const TALL = 100

export function LadderHero({
  cell,
  day,
  m,
  end,
  source,
}: {
  cell: LadderCell
  day: string | null
  m: number
  end: number
  source: DataSource | null
}) {
  const { t } = useLingui()
  const { stock, state, since, opens } = cell
  const key = `${source?.id ?? ''} ${stock.code} ${day ?? ''}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    if (!source) return
    let live = true
    loadDailyBars(source, stock.code, day).then(
      (daily) => live && setLoaded({ key, daily }),
      () => live && setLoaded({ key, daily: null }),
    )
    return () => {
      live = false
    }
  }, [source, stock.code, day, key])
  const daily = loaded?.key === key ? loaded.daily : undefined
  const bars = useMemo(
    () => (daily && day ? lightBars(daily, day, stock.sealed ? stock.tier : 0) : []),
    [daily, day, stock],
  )
  const clock = since === null ? '' : clockOfMinute(since)
  const auction = since === 0 && stock.auction
  const say = {
    sealed:
      opens > 0 ? t`${clock} 封住，前面开过 ${opens} 次` : auction ? t`竞价就封住，没开过` : t`${clock} 封住，没再开过`,
    open: t`封过，现在开着`,
    vague: t`炸过板，当时是否封住不明`,
    down: t`跌停`,
    wait: t`还没封住`,
  }[state]
  const money =
    m === end && state === 'sealed' && stock.sealAmount !== null ? formatValue(stock.sealAmount, 'cnAmount').text : null
  return (
    <section className="kc-lh" data-testid="ladder-hero">
      <header>
        <strong>{stock.name}</strong>
        <em data-state={state}>{stock.tier > 1 ? t`${stock.tier} 板` : t`首板`}</em>
        <p>
          {say} {money && <span>{t`封单 ${money}`}</span>}
        </p>
      </header>
      <div className="kc-lh-days">
        {bars.length > 0 ? (
          // 换了票就从左到右重新扫一遍；拖时刻不重扫。
          <div className="kc-lh-scan" key={stock.code}>
            <svg
              viewBox={`0 0 ${bars.length * PITCH} ${TALL}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={t`${stock.name} 近 ${bars.length} 天`}
            >
              {bars.map((bar, index) => (
                <g key={bar.time}>
                  <rect
                    className="is-fall"
                    x={index * PITCH}
                    y={(1 - bar.low) * TALL}
                    width={WIDE}
                    height={bar.low * TALL}
                    data-board={bar.board || undefined}
                  />
                  <rect
                    x={index * PITCH}
                    y={(1 - bar.high) * TALL}
                    width={WIDE}
                    height={(bar.high - bar.low) * TALL}
                    data-board={bar.board || undefined}
                    fillOpacity={bar.board ? 1 : bar.light}
                  />
                </g>
              ))}
            </svg>
            <i />
          </div>
        ) : source && daily === undefined ? (
          <Skeleton shape="bars" label={t`正在读取 ${stock.name} 的走势`} />
        ) : (
          <span>{t`走势没取到`}</span>
        )}
      </div>
    </section>
  )
}
