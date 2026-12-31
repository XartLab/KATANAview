// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Sunburst, useDistributionBrush } from '@katana-ui/react/blocks'
import { DistributionBars } from '@katana-ui/react/quant'
import { dec } from '@katanaview/ledger'
import { useDisplayZone } from '../../../time/use-display-zone'
import { zoneOffsetLabel } from '../../../time/zone'
import { Segmented } from '../../../ui/Segmented'
import type { CostSection } from './execution-cost'
import { Button } from '../../../ui/Button'
import { ListTable, type ListColumn } from '../../kit/table/ListTable'
import { calendarVolumes, marketCalendar, type CalendarStep } from './calendar-volumes'
import { volumeBins, marketBreakdown, volumeMetric, venueLabel } from './market-breakdown'
import type { useExecutionData } from './use-execution-data'

const compact = Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 })

export function ExecutionVolume({
  data,
  step,
  setStep,
  section,
  during,
  venues,
  now,
}: {
  step: 'auto' | CalendarStep
  setStep: (s: 'auto' | CalendarStep) => void
  during: CostSection['rows']
  data: ReturnType<typeof useExecutionData>
  section?: CostSection
  venues: string[]
  now?: number
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { period, setPeriod, filter, change } = data
  const unknown = t`未知场所`
  const rows = section?.rows ?? []
  const volume = volumeMetric(rows)
  const chart = marketBreakdown(during, unknown, venues, volume)
  const trendRows = data.prices(rows, ['range'])
  const amount = volume.countOnly ? t`成交笔数` : t`成交额`
  const calendar = step === 'auto' ? [] : calendarVolumes(trendRows, step, zone, venues, unknown, volume)
  const changeLabel = step === 'month' ? t`较上月` : t`较上日`
  const comparison = (b: (typeof calendar)[number]) =>
    [
      b.volumeChange == null ? null : `${amount}${changeLabel} ${b.volumeChange.toFixed(2)}%`,
      b.cost == null ? t`执行损耗不可比` : t`执行损耗 ${dec(b.cost).toFixed(2)} bp`,
      b.costChange == null ? null : `${changeLabel} ${b.costChange} bp`,
    ]
      .filter(Boolean)
      .join(' · ')
  const bars =
    step === 'auto'
      ? volumeBins(trendRows, venues, unknown, zone, volume)
      : calendar.map((b) => ({
          ...b,
          title: [
            b.key,
            t`${b.orders} 单 / ${b.fills} 笔`,
            ...b.segments.map((s) => s.label + ' ' + s.value),
            comparison(b),
          ].join(' · '),
        }))
  const first = period ? bars.findIndex((b) => b.end > period[0] && b.start < period[1]) : -1
  const last = period ? bars.findLastIndex((b) => b.start < period[1]) : -1
  const selectPeriod = (range: readonly [number, number] | null) => {
    setPeriod(range ? [bars[range[0]].start, bars[range[1] - 1].end] : null)
  }
  const brush = useDistributionBrush(bars, first < 0 ? null : [first, last + 1], selectPeriod)
  const recent = period && first < 0 ? undefined : calendar.at(last)
  const chartLabel =
    step === 'month' ? t`按月成交` : step === 'day' ? t`按日成交` : volume.countOnly ? t`分时成交笔数` : t`分时成交额`
  return (
    <section>
      <strong className="kc-uptime-heading">
        <span>
          {volume.countOnly ? t`分场所成交笔数` : t`分场所成交额`}
          {!volume.countOnly && section?.currency && ` · ${section.currency}`} ·{' '}
          {zoneOffsetLabel(zone, bars[0]?.start ?? now)}
        </span>
        <Segmented
          label={t`成交趋势周期`}
          size="sm"
          value={step}
          options={[
            ['auto', t`分时`],
            ['day', t`日`],
            ['month', t`月`],
          ]}
          onValue={(v) => {
            if (v === 'day' || v === 'month' || v === 'auto') setStep(v)
          }}
        />
      </strong>
      <div className="kc-market-volume">
        <Sunburst
          variant="compact"
          labels="auto"
          nodes={chart}
          label={t`场所 / 品种`}
          empty={volume.countOnly ? t`没有成交` : t`缺成交额`}
          format={(v) => compact.format(v)}
          selected={filter ? JSON.stringify(filter.symbol ? [filter.venue, filter.symbol] : [filter.venue]) : null}
          onSelect={(id) => {
            if (id === null) return change(null)
            for (const node of chart) {
              const child = node.children.find((c) => c.id === id)
              if (child || id === node.id) return change(JSON.parse(node.id)[0], child?.label)
            }
          }}
        />
        <div className="kc-volume-bars" data-calendar={step}>
          <DistributionBars
            bins={{ items: bars, brush, countPosition: 'axis' }}
            label={chartLabel}
            height="fill"
            formatCount={(n) => compact.format(n)}
            empty={t`未记录成交时间`}
          />
          {recent && (
            <span
              className="kc-volume-change"
              title={t`只列有回报的日期，和相邻自然日或自然月对比。缺手续费或基准时不比较成本。`}
            >
              {recent.key} · {comparison(recent)}
            </span>
          )}
        </div>
      </div>
    </section>
  )
}

export function CalendarCosts({
  rows,
  select,
  step,
}: {
  step: CalendarStep
  rows: CostSection['rows']
  select: ReturnType<typeof useExecutionData>['select']
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { dates, series } = marketCalendar(rows, zone, step)
  const [metric, setMetric] = useState('cost')
  const missing = rows.filter((r) => r.fill.time == null || !Number.isFinite(r.fill.time)).length
  const columns: ListColumn<(typeof series)[number]>[] = dates.map((date) => ({
    id: date,
    label: date,
    width: 164,
    align: 'end',
    cell: ({ cells, symbol, venue }) => {
      const c = cells.get(date)
      if (!c) return '—'
      const value =
        metric === 'amount' ? c.amount : metric === 'fees' ? c.fee : metric === 'slippage' ? c.slippage : c.cost
      const unit = metric === 'cost' || metric === 'slippage' ? ' bp' : ''
      const shown = value == null ? t`不可比` : dec(value).toFormat(2) + unit
      return (
        <Button size="sm" onClick={() => select({ symbol, venue, range: { from: c.start, to: c.end } })}>
          {shown} · {t`${c.fills} 笔`}
        </Button>
      )
    },
  }))
  return (
    <div>
      <div className="kc-cost-chips">
        <Segmented
          size="sm"
          label={t`场所对比指标`}
          value={metric}
          options={[
            ['cost', t`执行损耗`],
            ['slippage', t`滑点`],
            ['fees', t`手续费`],
            ['amount', t`成交额`],
          ]}
          onValue={(v) => {
            if (v) setMetric(v)
          }}
        />
        {(metric === 'fees' || metric === 'amount') && rows[0]?.currency}
      </div>
      <div className="kc-cost-note">
        {t`按现有回报计算。点击单元格核对成交，缺基准、规格或同币费用时相应指标不可比。`}{' '}
        {missing > 0 && t`缺成交时间 ${missing} 笔`}
      </div>
      {dates.length > 0 && (
        <ListTable
          label={step === 'month' ? t`场所与品种月度损耗` : t`场所与品种日度损耗`}
          rows={series}
          rowId={(r) => r.symbol}
          maxHeight={420}
          columns={[
            { id: 'venue', label: t`场所`, width: 94, cell: (r) => venueLabel(r.venue, t`未知场所`) },
            { id: 'symbol', label: t`品种`, width: 160, cell: (r) => r.symbol },
            ...columns,
          ]}
        />
      )}
    </div>
  )
}
