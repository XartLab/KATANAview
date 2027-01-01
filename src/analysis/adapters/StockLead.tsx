// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import type { Bar } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { DataSource } from '../../connections/sources/source-types'
import { lightBars } from '../light-bars'
import { loadDailyBars } from './RpsHoverCard'
import { StockMark } from './ThemeIcon'
import '../../styles/ladder-hero.css'

// 看板一格的主角：选中的那只票，和它最近 60 天怎么走到今天的——一天一根光柱，连着的涨停亮。
// 点名单里哪一行，它就换成哪只。「连板回放」「龙虎榜」共用。

type Loaded = { key: string; daily: readonly Bar[] | null }

const PITCH = 8
const WIDE = 5
const TALL = 100

export function StockLead({
  code,
  name,
  badge,
  tone,
  say,
  boards,
  day,
  source,
}: {
  code: string
  name: string
  /** 名字旁边的一个数或几板。 */
  badge: ReactNode
  tone?: 'up' | 'down'
  /** 一句话。 */
  say: ReactNode
  /** 到 day 为止连着几个涨停：这几天亮。 */
  boards: number
  day: string | null
  source: DataSource | null
}) {
  const { t } = useLingui()
  const key = `${source?.id ?? ''} ${code} ${day ?? ''}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    if (!source) return
    let live = true
    loadDailyBars(source, code, day).then(
      (daily) => live && setLoaded({ key, daily }),
      () => live && setLoaded({ key, daily: null }),
    )
    return () => {
      live = false
    }
  }, [source, code, day, key])
  const daily = loaded?.key === key ? loaded.daily : undefined
  const bars = useMemo(() => (daily && day ? lightBars(daily, day, boards) : []), [daily, day, boards])
  return (
    <section className="kc-lh" data-testid="stock-lead">
      <header>
        <strong className="kc-marked">
          <StockMark symbol={code} size={24} />
          {name}
        </strong>
        <em data-tone={tone}>{badge}</em>
        <p>{say}</p>
      </header>
      <div className="kc-lh-days">
        {bars.length > 0 ? (
          // 换了票就从左到右重新扫一遍；拖时刻不重扫。
          <div className="kc-lh-scan" key={code}>
            <svg
              viewBox={`0 0 ${bars.length * PITCH} ${TALL}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={t`${name} 近 ${bars.length} 天`}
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
          <Skeleton shape="bars" label={t`正在读取 ${name} 的走势`} />
        ) : (
          <span>{t`走势没取到`}</span>
        )}
      </div>
    </section>
  )
}
