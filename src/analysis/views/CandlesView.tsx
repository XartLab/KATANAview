// SPDX-License-Identifier: AGPL-3.0-only
import { createChart, type ChartApi, type ChartPrimitive } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { intlLocale } from '../../i18n/intl-locale'
import { type Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { Button, type DateRange } from '@katana-ui/react'
import { DateRangeField } from '../adapters/DateRangeField'
import { formatValue } from '../format'
import { dayCandles, selectedIndex, stepDay, type DayCandle } from '../index-charts'
import type { TableRow } from '../table-rows'
import { useThemeRevision } from '../../styles/appearance'
import { chartStyle, readChartTokens } from './chart-tokens'

// 日 K（#2661，指数页）：用图表包画（跟图表面板同一个引擎：蜡烛、成交量、十字线、拖动与缩放），上面一行读数。
// 照 tick-stock-panel 指数页（frontend/src/pages/Indices.tsx，51f0929，MIT）：点日 K 某一天，旁边的分时换到那天；没选时是最新一天。
// 比它多的：选中的那天在图上一直有一条竖带标着，读数写那天的开高低收与涨跌幅；方向键 ← → 逐日挪、Home / End 跳到头尾；
// 指针在图上时读数跟着十字线走，移开回到选中的那天。选中的日子写进联动组的交易日（/tradeDate），同组的格子一起换。

/** 选中那天的竖带：画在 K 线下面，宽一根柱，主题的强调色压很淡。 */
/** 多少根以内一屏铺满：数据集不写起点时给 120 根（cn.dailyBars 的默认），再多按引擎的柱距画、能拖着往前看。 */
const FIT_BARS = 160
/** 不选起止日期时数据集给几根（cn.dailyBars 的 CN_DAILY_DEFAULT_BARS），写在「回到默认」的按钮上。 */
const DEFAULT_BARS = 120

type Band = { index: number; color: string; update: () => void }
function selectionBand(state: Band): ChartPrimitive {
  return {
    layer: 'bottom',
    pane: 'all',
    attached(host) {
      state.update = host.requestUpdate
    },
    draw(scope) {
      if (state.index < 0 || state.index >= scope.bars.length) return
      const center = scope.column(state.index)
      const width = Math.max(scope.dpr * 3, scope.barSpacing * scope.dpr)
      scope.ctx.fillStyle = state.color
      scope.ctx.fillRect(Math.round(center - width / 2), 0, Math.round(width), scope.height * scope.dpr)
    },
  }
}

export function CandlesView({
  rows,
  range,
  onRange,
  selected,
  onPick,
  label,
  reason,
  empty,
}: {
  rows: readonly TableRow[]
  /** 用户选的起止日期；没选是 null（数据集给默认的最近 120 根，框里写实际画的范围）。 */
  range?: DateRange | null
  /** 改起止日期；null 是回到默认。没给就不画起止日期。 */
  onRange?: (range: DateRange | null) => void
  /** 选中的日子（YYYY-MM-DD）；没选是 null（看最新一天）。 */
  selected: string | null
  /** 点了某一天（或方向键挪到某一天）；没给就不能选。 */
  onPick?: (date: string) => void
  label: string
  reason: string | Problem | null
  /** 没有行时写的话（如「先选一只指数」）；没给写 reason。 */
  empty?: string
}) {
  const { t } = useLingui()
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<ChartApi | null>(null)
  const band = useRef<Band>({ index: -1, color: 'transparent', update: () => {} })
  const days = useMemo(() => dayCandles(rows), [rows])
  const daysRef = useRef<readonly DayCandle[]>(days)
  const current = selectedIndex(days, selected)
  const [hover, setHover] = useState<number | null>(null)
  const has = days.length > 0

  const pick = useEffectEvent((index: number | null) => {
    const day = index === null ? undefined : daysRef.current[index]
    if (day && onPick) onPick(day.date)
  })

  useEffect(() => {
    const element = host.current
    if (!element || !has) return
    const tokens = readChartTokens(element)
    band.current.color = tokens.selection
    const api = createChart(element, {
      localization: { locale: intlLocale(), labels: null },
      seriesType: 'candles',
      dayBars: true,
      timeZone: 'utc',
      precision: 2,
      grid: 'horizontal',
      volume: { visible: true, height: 0.18 },
      lastPrice: { line: false, label: 'off', countdown: false, pulse: false, momentum: false },
      maxima: 'off',
      buttons: { navigation: 'hidden', pane: 'hidden' },
      crosshair: { snap: 'strong' },
      timeScale: { rightOffset: 1, minBarSpacing: 2, maxBarSpacing: 40 },
      priceFormatter: (value) => formatValue(value, 'price', { signed: false }).text,
      colors: chartStyle(tokens, 'candles').colors,
    })
    chart.current = api
    // 格子变宽变窄：一屏放得下的（默认 120 根）重新铺满，放不下的照引擎的柱距（能拖着看）。
    const observer = new ResizeObserver(() => {
      if (daysRef.current.length <= FIT_BARS) api.fitContent()
    })
    observer.observe(element)
    const detach = api.attachPrimitive(selectionBand(band.current))
    const stopCross = api.subscribeCrosshair((event) => setHover(event.external ? null : event.index))
    const stopClick = api.subscribeClick((event) => pick(event.index))
    return () => {
      observer.disconnect()
      stopCross()
      stopClick()
      detach()
      chart.current = null
      api.remove()
    }
  }, [has])

  // 换主题、换涨跌颜色（#2661 审查）：重读颜色给图，K 线与上面读数的涨跌色才一致。
  const theme = useThemeRevision()
  useEffect(() => {
    const api = chart.current
    const element = host.current
    if (!api || !element) return
    const tokens = readChartTokens(element)
    band.current.color = tokens.selection
    api.applyOptions({ colors: chartStyle(tokens, 'candles').colors })
  }, [theme, has])

  useEffect(() => {
    daysRef.current = days
    const api = chart.current
    if (!api) return
    api.mainSeries().setData(days.map((day) => day.bar))
    if (days.length <= FIT_BARS) api.fitContent()
  }, [days])

  useEffect(() => {
    band.current.index = current
    band.current.update()
  }, [current])

  const shown = hover !== null && days[hover] ? days[hover] : days[current]
  if (!has)
    return (
      <div className="kc-an-idx-empty" role="status">
        <b>{empty ?? t`没有日 K`}</b>
        {reason ? (
          <span>
            <ReasonText reason={reason} />
          </span>
        ) : null}
      </div>
    )
  const price = (value: number) => formatValue(value, 'price', { signed: false }).text
  const change = shown?.change ?? null
  const tone = change === null || change === 0 ? '' : change > 0 ? ' is-up' : ' is-down'
  return (
    <figure
      className="kc-an-idx kc-an-candles"
      tabIndex={onPick ? 0 : undefined}
      aria-label={label}
      onKeyDown={(event) => {
        const next = stepDay(days, current, event.key)
        if (next && onPick) {
          event.preventDefault()
          onPick(next)
        }
      }}
    >
      {onRange ? (
        <div className="kc-an-idx-range">
          {/* 没选起止日期时框里写实际画的范围（第一根到最后一根），不空着显示「年-月-日」。 */}
          <DateRangeField
            value={range ?? { start: days[0]!.date, end: days.at(-1)!.date }}
            onValue={(next) => onRange(next)}
          />
          {range ? (
            <Button variant="ghost" size="sm" className="kc-an-idx-reset" onClick={() => onRange(null)}>
              {t`回到最近 ${DEFAULT_BARS} 根`}
            </Button>
          ) : (
            <span className="kc-an-idx-note">{t`最近 ${days.length} 根`}</span>
          )}
        </div>
      ) : null}
      {shown ? (
        <figcaption className="kc-an-idx-read">
          <span className="kc-an-idx-when">
            {shown.date}
            {hover === null && onPick ? <em>{selected ? t`选中` : t`最新`}</em> : null}
          </span>
          <span className={`kc-an-idx-big${tone}`}>{price(shown.bar.close)}</span>
          <span className={`kc-an-idx-chg${tone}`}>{formatValue(change, 'percent', { signed: true }).text}</span>
          <dl className="kc-an-idx-ohlc">
            <div>
              <dt>{t`开`}</dt>
              <dd>{price(shown.bar.open)}</dd>
            </div>
            <div>
              <dt>{t`高`}</dt>
              <dd>{price(shown.bar.high)}</dd>
            </div>
            <div>
              <dt>{t`低`}</dt>
              <dd>{price(shown.bar.low)}</dd>
            </div>
          </dl>
        </figcaption>
      ) : null}
      <div ref={host} className="kc-an-idx-chart" />
      {onPick ? <p className="kc-an-idx-hint">{t`点一根 K 线看那天的分时 · ← → 逐日`}</p> : null}
    </figure>
  )
}
