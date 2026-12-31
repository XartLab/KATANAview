// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { UptimeBars } from '@katana-ui/react/blocks'
import { done, type ExecutionRow } from './execution-monitor'
import { GaugeBar } from '@katana-ui/react/quotes'
import type { DataSource } from '../../../connections/sources/source-types'
import { formatDate, formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { activityDuring, type CostFill, type CostSection } from './execution-cost'
import { useCostBasisLabels } from './use-cost-exclusions'
import { Select } from '../../../ui/Select'
import { Button } from '../../../ui/Button'
import { durationText } from '../timeline/timeline-model'
import type { CalendarStep } from './calendar-volumes'
import {
  localObservations,
  mergeSpans,
  observationSegments,
  observedPeriods,
  observedTime,
  observeQuotes,
  type Span,
} from './quote-history'

const percent = (share: number) =>
  share > 0 && share * 100 < 0.05
    ? '<0.1%'
    : share < 1 && share * 100 >= 99.95
      ? '>99.9%'
      : (share * 100).toFixed(1) + '%'
type Props = {
  label: string
  symbol: string
  source: DataSource | null
  color: string
  active: boolean
  records: boolean
  period: readonly [number, number] | null
  symbols: string[]
  onSymbol: (next: string) => void
  orders: readonly ExecutionRow[]
  onInspect: (row: ExecutionRow) => void
  fills: readonly CostFill[]
  onFills: (from: number, to: number, section: CostSection) => void
  onVenue: () => void
  onRange: (from: number, to: number) => void
}

export function MarketUptime({
  source,
  symbol,
  label,
  color,
  active,
  records,
  period,
  onVenue,
  orders,
  onInspect,
  onRange,
  symbols,
  onSymbol,
  fills,
  onFills,
}: Props) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const labels = useCostBasisLabels()
  const activity = (from: number, to: number) => {
    const groups = activityDuring(fills, symbol, from, to)
    if (!groups.length) return <span>{t`时段内无成交`}</span>
    return groups.map((section) => {
      const { basis, currency, stats } = section
      const loss =
        basis === 'none' ? t`缺基准` : stats.feesComplete ? t`含费损耗 ${stats.cost} ${currency}` : t`缺同币费用`
      return (
        <Button size="sm" key={JSON.stringify([basis, currency])} onClick={() => onFills(from, to, section)}>
          {t`查看时段成交`} · {stats.count} · {labels[basis]} · {loss}
        </Button>
      )
    })
  }
  const [spans, setSpans] = useState<readonly Span[]>([])
  const device = useMemo(
    () => (source && !source.replay ? localObservations(source.id, symbol) : null),
    [source, symbol],
  )
  const [archive, setArchive] = useState<readonly Span[] | null>(() => {
    try {
      return device?.read() ?? null
    } catch {
      return null
    }
  })
  const [failed, setFailed] = useState(false)
  const [step, setStep] = useState<CalendarStep | null>(null)
  useEffect(() => {
    if (!source) return
    return observeQuotes(source, symbol, setSpans)
  }, [source, symbol])
  const enabled = archive !== null
  const history = archive ? mergeSpans(archive, spans, Number.MAX_SAFE_INTEGER) : spans
  const { observed, offline, share, outages } = observedTime(history, period)
  const [picked, setPicked] = useState<number | null>(null)
  const start = history[0]?.from
  const end = history.at(-1)?.to
  const window =
    period ??
    (records && start != null && end != null
      ? ([
          orders.reduce(
            (at, { order }) =>
              order.instrumentId === symbol && order.submittedAt != null && order.submittedAt > 0
                ? Math.min(at, order.submittedAt)
                : at,
            start,
          ),
          end,
        ] as const)
      : null)
  const range = window ? window[1] - window[0] : 0
  const gap = range > observed ? durationText(range - observed) : null
  const state = !source ? t`未连接` : period ? t`无记录` : t`待回报`
  const value = share === null ? state : percent(share)
  const downtime = offline ? durationText(offline) : t`0 秒`
  const detail = observed ? t`已观测 ${durationText(observed)} · 中断 ${downtime}` : state
  if (!records)
    return (
      <button type="button" aria-pressed={active} title={symbol + ' · ' + detail} style={{ color }} onClick={onVenue}>
        <GaugeBar label={label} share={share} value={value} unavailable={share === null} />
      </button>
    )
  const statuses = { up: t`在线`, down: t`中断`, none: t`未观测` }
  const segments = observationSegments(history, window)
  const cells = segments.map(({ from, to, status }) => ({
    id: String(from),
    label:
      statuses[status] +
      ' · ' +
      formatDateTime(from, zone) +
      ' – ' +
      formatDateTime(to, zone) +
      ' · ' +
      durationText(to - from),
    status,
    durationMs: to - from,
    selected: from === picked,
  }))
  const chosen = segments.find((s) => s.from === picked)
  const affected =
    chosen?.status === 'down'
      ? orders.filter(({ order, children }) => {
          if (
            children.length ||
            order.instrumentId !== symbol ||
            order.submittedAt == null ||
            order.submittedAt >= chosen.to
          )
            return false
          const end = order.endTime ?? (done(order) ? order.tsLast : Infinity)
          return end != null && end >= order.submittedAt && end >= chosen.from
        })
      : []
  return (
    <div
      className="kc-observation"
      data-symbol={symbol}
      data-source={source?.id}
      data-unobserved-ms={Math.max(0, range - observed)}
      data-observed-ms={observed}
      data-unavailable-ms={offline}
    >
      <div>
        <Button size="sm" aria-pressed={active} onClick={onVenue}>
          {label}
        </Button>
        {symbols.length > 1 ? (
          <Select
            label={t`观测品种 · ${label}`}
            value={symbol}
            options={symbols.map((item) => [item, item] as const)}
            onValue={onSymbol}
          />
        ) : (
          <span>{symbol}</span>
        )}
        {observed > 0 && <strong>{value}</strong>}
        <span>{detail}</span>
        {gap && <span>{t`未观测 ${gap}`}</span>}
      </div>
      <div>
        <Button size="sm" onClick={() => setStep(step === null ? 'day' : step === 'day' ? 'month' : null)}>
          {step === null ? t`按日观测` : step === 'day' ? t`按月观测` : t`返回中断记录`}
        </Button>
        {device && (
          <Button
            size="sm"
            onClick={() => {
              try {
                if (enabled) {
                  device.clear()
                  setArchive(null)
                } else setArchive(device.save(spans, true))
                setFailed(false)
              } catch {
                setFailed(true)
              }
            }}
          >
            {enabled ? t`删除本机记录` : t`保留本机记录`}
          </Button>
        )}
        {failed && <span role="status">{t`本机存储不可用`}</span>}
      </div>
      {observed > 0 && !step && (
        <>
          <UptimeBars
            label={t`行情观测时段` + ' · ' + symbol}
            actionLabels={{ group: t`图表操作`, table: t`表格`, exportCsv: t`导出`, fullscreen: t`全屏` }}
            tableLabel={t`行情观测时段`}
            tableHead={[t`时段`, t`状态`]}
            cells={cells}
            idle={cells.find((cell) => cell.selected)?.label ?? detail}
            onSelect={(cell) => setPicked(picked === Number(cell.id) ? null : Number(cell.id))}
          />
          {chosen?.status === 'down' && (
            <div>
              <span>
                {t`中断期间在场委托`} · {affected.length}
              </span>
              {affected.map((row) => (
                <Button key={row.key} size="sm" onClick={() => onInspect(row)}>
                  {row.order.clientOrderId}
                </Button>
              ))}
            </div>
          )}
        </>
      )}
      {step &&
        observedPeriods(history, period, zone, step).map((row) => (
          <div key={row.from}>
            <Button size="sm" onClick={() => onRange(row.from, row.to)}>
              {formatDate(row.from, zone).slice(0, step === 'month' ? 7 : 10)}
            </Button>
            <span>{percent(1 - row.offline / row.observed)}</span>
            <span>{t`已观测 ${durationText(row.observed)} · 中断 ${durationText(row.offline)}`}</span>
            {activity(row.from, row.to)}
          </div>
        ))}
      {!step &&
        outages.reverse().map(({ from, to }) => (
          <div key={from}>
            <time dateTime={new Date(from).toISOString()}>
              {formatDateTime(from, zone)} – {formatDateTime(to, zone)}
            </time>
            <span title={to - from + ' ms'}>{t`中断 ${durationText(to - from)}`}</span>
            <Button size="sm" onClick={() => onRange(from, to)}>{t`查看时段委托`}</Button>
            {activity(from, to)}
          </div>
        ))}
    </div>
  )
}
