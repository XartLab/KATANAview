// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { GaugeBar } from '@katana-ui/react/quotes'
import type { DataSource } from '../../../connections/sources/source-types'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { durationText } from '../timeline/timeline-model'
import { observedTime, observeQuotes, type Span } from './quote-history'

type Props = {
  label: string
  symbol: string
  source: DataSource | null
  color: string
  active: boolean
  records: boolean
  period: readonly [number, number] | null
  onVenue: () => void
  onRange: (from: number, to: number) => void
}

export function MarketUptime({ source, symbol, label, color, active, records, period, onVenue, onRange }: Props) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [spans, setSpans] = useState<readonly Span[]>([])
  useEffect(() => {
    if (source) return observeQuotes(source, symbol, setSpans)
  }, [source, symbol])

  const { observed, offline, share, outages } = observedTime(spans, period)
  const range = period ? period[1] - period[0] : 0
  const gap = range > observed ? durationText(range - observed) : null
  const state = !source ? t`未连接` : period ? t`无记录` : t`待回报`
  const value =
    share === null
      ? state
      : share > 0 && share * 100 < 0.05
        ? '<0.1%'
        : share < 1 && share * 100 >= 99.95
          ? '>99.9%'
          : (share * 100).toFixed(1) + '%'
  const downtime = offline ? durationText(offline) : t`0 秒`
  const detail = observed ? t`已观测 ${durationText(observed)} · 中断 ${downtime}` : state
  if (!records)
    return (
      <button type="button" aria-pressed={active} title={symbol + ' · ' + detail} style={{ color }} onClick={onVenue}>
        <GaugeBar label={label} share={share} value={value} unavailable={share === null} />
      </button>
    )
  return (
    <div className="kc-observation" data-observed-ms={observed} data-unavailable-ms={offline}>
      <div>
        <Button size="sm" aria-pressed={active} onClick={onVenue}>
          {label}
        </Button>
        <span>{symbol}</span>
        {observed > 0 && <strong>{value}</strong>}
        <span>{detail}</span>
        {gap && <span>{t`未观测 ${gap}`}</span>}
      </div>
      {outages.reverse().map(({ from, to }) => (
        <div key={from}>
          <time dateTime={new Date(from).toISOString()}>
            {formatDateTime(from, zone)} – {formatDateTime(to, zone)}
          </time>
          <span title={to - from + ' ms'}>{t`中断 ${durationText(to - from)}`}</span>
          <Button size="sm" onClick={() => onRange(from, to)}>{t`查看时段委托`}</Button>
        </div>
      ))}
    </div>
  )
}
