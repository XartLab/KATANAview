// SPDX-License-Identifier: AGPL-3.0-only
import { frameLabel, parseFrame } from '@katanaview/market/frames'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { now } from '../../connections/clock'
import { useServiceSources } from '../../connections/sources/data-sources'
import { textOf } from '../../i18n/text'
import { translateText } from '../../i18n/translate-message'
import { zonedClock } from '../../time/clock'
import { formatDate, formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { zoneLabel, type DisplayZone } from '../../time/zone'
import { RefreshCw } from 'lucide-react'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { Select } from '../../ui/Select'
import { chartFrame } from '../kit/chart-interval'
import { usePanelHost } from '../kit/host'
import { useSpanProgress } from '../kit/order/backtest-bars'
import {
  BACKTEST_SETTING,
  backtestSetup,
  barMs,
  isAshare,
  latestSpan,
  MAX_SPAN_BARS,
  recentSpan,
  SPAN_DAYS,
  spanBars,
  withSpan,
  type BacktestSpan,
} from '../kit/order/backtest-setup'
import { chartSlot, coversSpan } from '../kit/order/current-report'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { PanelInstance } from '../kit/types'

// 回测跑的是哪一段：起止、根数、数据从哪来，都写在报告上头；改区间也在这里。
// 区间存在图表的设置里，平移、刷新、来新 K 线都不动它，点「更新到现在」或换一段才重算。

const DAY = 86_400_000

/** 头一根比要的起点晚这么多才说「更早的没有」：加密照两根算；A 股隔着周末和长假（起步值，待定）。 */
const lateBy = (bars: number, symbol: string, timeframe: string) =>
  Math.max(bars * barMs(timeframe), isAshare(symbol) ? 12 * DAY : 0)

export function BacktestSpanBar({ run, chart }: { run: StrategyRun; chart: PanelInstance }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const zone = useDisplayZone()
  const sources = useServiceSources()
  const loaded = useSpanProgress(chart.id)
  const [picking, setPicking] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const { settings } = chart.config
  const { symbol } = chart
  if (!symbol) return null
  const slot = chartSlot(symbol, settings)
  const wanted = backtestSetup(settings).spans[slot]
  if (!wanted) return null
  const id = chartFrame(settings)
  const isTime = id !== null
  // 非时间柱不按周期估根数，用不到。
  const timeframe = id ?? 'M1'
  const frame = isTime ? parseFrame(timeframe) : null
  const coarse = frame !== null && barMs(timeframe) >= DAY
  // 一分钟以上的 K 线，秒是噪音：写到分，页头一行放得下。
  const when = (time: number) => (coarse ? formatDate(time, zone) : formatDateTime(time, zone).replace(/:\d{2}$/, ''))

  const apply = (span: BacktestSpan) => {
    const result = host.panelAction(chart.id, {
      type: 'set',
      key: BACKTEST_SETTING,
      value: withSpan(settings, slot, span),
    })
    setFailure(result.ok ? null : result.message)
    if (result.ok) setPicking(false)
  }

  const { span, times } = run
  const shown = span?.slot === slot && times.length > 0 ? span : null
  // 设置改了、报告还是上一段的。
  const stale = shown !== null && !coversSpan(shown, wanted)
  const source = sources.find((item) => item.id === run.basis?.source)
  const name = source ? textOf(source.name) : (run.basis?.source ?? '')
  const total = spanBars(symbol, timeframe, (wanted.to - wanted.from) / DAY)
  const [first, last] = [times[0] ?? 0, times.at(-1) ?? 0]
  const range = shown ? { first, last } : { first: wanted.from, last: wanted.to }

  const label = (days: number) =>
    days < 365
      ? t`最近 ${plural(days, { other: '# 天' })}`
      : t`最近 ${plural(Math.round(days / 365), { other: '# 年' })}`
  const tooLong = new Set(
    SPAN_DAYS.filter((days) => spanBars(symbol, timeframe, days) > MAX_SPAN_BARS).map((days) => String(days)),
  )
  // 比一根还短的不列；太长的留一个灰的，写明为什么。
  const presets = SPAN_DAYS.filter((days) => spanBars(symbol, timeframe, days) >= 20)
  const limit = MAX_SPAN_BARS.toLocaleString('en-US')
  const options = presets.map(
    (days) => [String(days), tooLong.has(String(days)) ? t`${label(days)}（超过 ${limit} 根）` : label(days)] as const,
  )
  const custom = wanted.days === null || !presets.includes(wanted.days as (typeof SPAN_DAYS)[number])
  const count = times.length.toLocaleString('en-US')
  const from = when(range.first)
  const to = when(range.last)

  return (
    <div className="kc-backtest-span" role="group" aria-label={t`回测区间`} data-stale={stale || undefined}>
      <div className="kc-backtest-bar">
        {isTime && (
          <Select
            label={t`回测多长`}
            width={112}
            value={custom ? 'custom' : String(wanted.days)}
            options={[...options, ['custom', t`自己选日期`]]}
            disabledOptions={tooLong}
            onValue={(value) => {
              if (value === 'custom') setPicking(true)
              else if (value !== String(wanted.days)) apply(recentSpan(timeframe, Number(value), now()))
            }}
          />
        )}
        <span className="kc-backtest-summary" data-testid="backtest-span">
          {frame && `${translateText(frameLabel(frame))} · `}
          <b>{t`${from} 至 ${to}`}</b>
          {shown && ` · ${t`${count} 根`}`}
          {shown && name && ` · ${name}`}
        </span>
        <IconButton
          label={t`更新到现在`}
          title={t({ message: '长度不变，右边挪到最后一根收了盘的 K 线，再重算', context: 'tooltip' })}
          onClick={() => apply(isTime ? latestSpan(timeframe, wanted, now()) : { from: 0, to: now(), days: null })}
        >
          <RefreshCw size={14} aria-hidden="true" />
        </IconButton>
        {loaded !== null && (
          <span role="status">
            {t`正在取 K 线，${loaded.toLocaleString('en-US')} / 约 ${total.toLocaleString('en-US')} 根`}
          </span>
        )}
      </div>
      {picking && isTime && (
        <SpanPicker
          key={`${wanted.from}:${wanted.to}`}
          zone={zone}
          span={wanted}
          limit={(days) => spanBars(symbol, timeframe, days) <= MAX_SPAN_BARS}
          latest={recentSpan(timeframe, 1, now()).to}
          onApply={apply}
          onCancel={() => setPicking(false)}
        />
      )}
      {stale && <p className="kc-backtest-note">{t`下面还是上一段的报告，新的这段算完就换。`}</p>}
      {shown?.chart && (
        <p className="kc-backtest-note">
          {t`这种柱从逐笔成交建，取不到更早的历史，只用了图上已有的 ${count} 根。重开图表后这段会变，要比较结果请换成时间周期。`}
        </p>
      )}
      {shown?.capped && <p className="kc-backtest-note">{t`区间太长，只用了后面的 ${limit} 根。`}</p>}
      {shown && !shown.chart && !shown.capped && first - shown.from > lateBy(2, symbol, timeframe) && (
        <p className="kc-backtest-note">{t`数据源里最早的 K 线是 ${from}，更早的没有，回测从这里开始。`}</p>
      )}
      {failure && <p role="alert">{failure}</p>}
    </div>
  )
}

const day = (time: number, zone: DisplayZone) => {
  const { year, month, day } = zonedClock(zone).parts(time)
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
const midnight = (text: string, zone: DisplayZone, plus = 0): number | null => {
  const [, year, month, date] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text) ?? []
  return year ? zonedClock(zone).midnight(Number(year), Number(month), Number(date) + plus) : null
}

/** 自己选起止日期：起是当天 0 点，止是当天最后一根收了盘的。 */
export function SpanPicker({
  zone,
  span,
  limit,
  latest,
  blocked,
  submit,
  onApply,
  onCancel,
}: {
  zone: DisplayZone
  span: BacktestSpan
  /** 这么多天取不取得下。 */
  limit: (days: number) => boolean
  latest: number
  /** 这段不能用的原因；能用是 null。 */
  blocked?: (span: BacktestSpan) => string | null
  /** 按钮上的字。 */
  submit?: string
  onApply: (span: BacktestSpan) => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const [from, setFrom] = useState(day(span.from, zone))
  const [to, setTo] = useState(day(span.to, zone))
  const start = midnight(from, zone)
  const next = midnight(to, zone, 1)
  const end = next === null ? null : Math.min(next - 1, latest)
  const max = MAX_SPAN_BARS.toLocaleString('en-US')
  const problem =
    start === null || end === null
      ? t`请把起止日期选全。`
      : start >= end
        ? t`起要在止之前，也不能晚于现在。`
        : !limit((end - start) / DAY)
          ? t`这段超过 ${max} 根，选短一点，或把图表换成更大的周期。`
          : (blocked?.({ from: start, to: end, days: null }) ?? null)
  return (
    <div className="kc-backtest-bar">
      <DateTimeInput size="sm" label={t`回测起`} date={from} onDate={setFrom} />
      <span>{t`至`}</span>
      <DateTimeInput size="sm" label={t`回测止`} date={to} onDate={setTo} />
      <span>{zoneLabel(zone)}</span>
      <Button
        size="sm"
        variant="primary"
        disabled={problem !== null}
        onClick={() => start !== null && end !== null && onApply({ from: start, to: end, days: null })}
      >
        {submit ?? t`按这段回测`}
      </Button>
      <Button size="sm" onClick={onCancel}>{t`取消`}</Button>
      {problem && <span role="alert">{problem}</span>}
    </div>
  )
}
