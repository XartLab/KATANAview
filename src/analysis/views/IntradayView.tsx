// SPDX-License-Identifier: AGPL-3.0-only
import { createChart, type Bar, type ChartApi, type SeriesApi } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { intlLocale } from '../../i18n/intl-locale'
import { type Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { formatValue } from '../format'
import {
  averageBars,
  changeBars,
  changeOf,
  CN_SESSION_POINTS,
  minuteBars,
  strengthOrder,
  type MinuteSeries,
} from '../index-charts'
import { useThemeRevision } from '../../styles/appearance'
import { chartStyle, readChartTokens, type ChartStyle } from './chart-tokens'

// 分时（#2661，指数页）：用图表包画，横轴固定一整天（242 点，盘中右边留白），纵轴围绕昨收对称、刻度写涨跌幅，
// 上面一行读数（指针在图上时跟着十字线走，移开是最后一分钟）。
// - 单只：价格线（基线图，昨收上方涨色、下方跌色）、均价线（成交额加权，图例写口径）、下面每分钟成交额柱（按这一分钟涨跌上色）。
//   口径照 tick-stock-panel 指数页的分时（LightweightIntraday，51f0929，MIT：以前一天收盘为基准）；它关了均价线，我们画上并写明口径。
// - 对比：几只的涨跌幅叠在同一张图（同一个单位才比得了强弱，照复盘吧「四分时」2026-11-12 读），右边一列按强弱排（指针下那一分钟的），
//   联动组选中的那只在右边的强弱表里加粗。
// 高频刷新的面，不加装饰动效。

export type IntradayMode = 'single' | 'compare'

export function IntradayView({
  series,
  mode,
  highlight,
  names,
  label,
  reason,
  empty,
}: {
  /** 单只时只用第一只。 */
  series: readonly MinuteSeries[]
  mode: IntradayMode
  /** 对比时加粗的那只（联动组的品种）；单只时没用。 */
  highlight: string | null
  /** 名字的显示：上游给的名字 → 界面上的名字（模拟源给英文名）；没登记的原样。 */
  names: Readonly<Record<string, string>>
  label: string
  reason: string | Problem | null
  /** 没有数据时的标题（如「2026-10-20 的分时取不到」）。 */
  empty: string
}) {
  const { t } = useLingui()
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<ChartApi | null>(null)
  const extra = useRef<SeriesApi[]>([])
  const style = useRef<ChartStyle | null>(null)
  // 换主题、换涨跌颜色（#2661 审查）：画布读的是建图时算好的颜色，变了要重读、applyOptions，读数与图才同色。
  const theme = useThemeRevision()
  const [hover, setHover] = useState<number | null>(null)
  const shown = useMemo(() => (mode === 'single' ? series.slice(0, 1) : series), [series, mode])
  const main = shown[0]
  const has = main !== undefined && main.points.length > 0
  const nameOf = (item: { symbol: string; name: string | null }) =>
    item.name ? (names[item.name] ?? item.name) : item.symbol

  useEffect(() => {
    const element = host.current
    if (!element || !has) return
    const look = chartStyle(readChartTokens(element), mode)
    style.current = look
    const api = createChart(element, {
      localization: { locale: intlLocale(), labels: null },
      seriesType: mode === 'single' ? 'baseline' : 'line',
      timeZone: 'Asia/Shanghai',
      intervalMs: 60_000,
      // 纵轴是涨跌幅（小数）：四位小数才分得出 0.01%。
      precision: 4,
      grid: 'horizontal',
      volume: { visible: mode === 'single', height: 0.18 },
      lastPrice: { line: false, label: 'off', countdown: false, pulse: false, momentum: false },
      maxima: 'off',
      prevClose: 'off',
      sessionBreaks: false,
      buttons: { navigation: 'hidden', pane: 'hidden' },
      crosshair: { snap: 'strong' },
      timeScale: { rightOffset: 0, minBarSpacing: 0.5, maxBarSpacing: 12 },
      lineWidth: 1.5,
      colors: look.colors,
    })
    chart.current = api
    // 横轴画满一整天：盘中只画到现在，右边留白；格子变宽变窄都重新铺满（不然按原来的柱距裁掉上午）。
    const fitDay = () => api.setVisibleLogicalRange({ from: -2, to: CN_SESSION_POINTS + 1 })
    const observer = new ResizeObserver(fitDay)
    observer.observe(element)
    const stop = api.subscribeCrosshair((event) => setHover(event.external ? null : (event.bar?.time ?? null)))
    if (mode === 'single')
      extra.current = [api.addSeries('line', { color: look.line(0), priceScaleId: 'right', lastValueVisible: false })]
    return () => {
      observer.disconnect()
      stop()
      extra.current = []
      chart.current = null
      api.remove()
    }
  }, [has, mode])

  useEffect(() => {
    const api = chart.current
    const element = host.current
    if (!api || !element) return
    const look = chartStyle(readChartTokens(element), mode)
    style.current = look
    api.applyOptions({ colors: look.colors })
    extra.current.forEach((line, index) => line.applyOptions({ color: look.line(index) }))
  }, [theme, mode])

  useEffect(() => {
    const api = chart.current
    if (!api || !main) return
    if (mode === 'single') {
      // 有昨收时整张图换成涨跌幅画（价 ÷ 昨收 − 1）：刻度落在 0.00%、±0.25% 这样的整数上，0 就是昨收；点位写在上面的读数里。
      // 没有昨收（上游没给）只能按点位画，基线放在窗格正中。
      const base = main.prevClose
      const scale = (bars: Bar[]): Bar[] =>
        base === null || base <= 0
          ? bars
          : bars.map((bar) => ({
              ...bar,
              open: bar.open / base - 1,
              high: bar.high / base - 1,
              low: bar.low / base - 1,
              close: bar.close / base - 1,
            }))
      api.applyOptions({
        baselinePrice: base === null ? null : 0,
        priceScale: { centerOn: base === null ? null : 0 },
        priceFormatter: (value) =>
          base === null
            ? formatValue(value, 'price', { signed: false }).text
            : formatValue(value, 'percent', { signed: true }).text,
      })
      api.mainSeries().setData(scale(minuteBars(main)))
      extra.current[0]?.setData(scale(averageBars(main)))
    } else {
      api.applyOptions({
        priceScale: { centerOn: 0 },
        priceFormatter: (value) => formatValue(value, 'percent', { signed: true }).text,
      })
      api.mainSeries().setData(changeBars(main))
      // 别的几只：线数随数据变，先拿掉旧的再按次序加。
      for (const line of extra.current) line.remove()
      extra.current = shown.slice(1).map((item, index) => {
        const line = api.addSeries('line', {
          color: style.current?.line(index) ?? '',
          priceScaleId: 'right',
          lastValueVisible: false,
        })
        line.setData(changeBars(item))
        return line
      })
    }
    api.setVisibleLogicalRange({ from: -2, to: CN_SESSION_POINTS + 1 })
  }, [shown, main, mode])

  if (!has)
    return (
      <div className="kc-an-idx-empty" role="status">
        <b>{empty}</b>
        {reason ? (
          <span>
            <ReasonText reason={reason} />
          </span>
        ) : null}
      </div>
    )

  const date = new Date(main.points[0]!.time + 8 * 3_600_000).toISOString().slice(0, 10)
  const clock = (time: number) => new Date(time + 8 * 3_600_000).toISOString().slice(11, 16)
  const point = (hover !== null ? main.points.find((item) => item.time === hover) : undefined) ?? main.points.at(-1)!
  const toneOf = (value: number | null) => (value === null || value === 0 ? '' : value > 0 ? ' is-up' : ' is-down')
  const percent = (value: number | null) => formatValue(value, 'percent', { signed: true }).text
  const price = (value: number | null) => formatValue(value, 'price', { signed: false }).text
  const amount = (value: number | null) => formatValue(value, 'cnAmount', { signed: false, cn: true }).text

  if (mode === 'compare') {
    const order = strengthOrder(shown, hover)
    const index = new Map(shown.map((item, i) => [item.symbol, i]))
    return (
      <figure className="kc-an-idx kc-an-intraday is-compare" aria-label={label}>
        <figcaption className="kc-an-idx-read">
          <span className="kc-an-idx-when">
            {date} {clock(point.time)}
          </span>
          <span className="kc-an-idx-note">{t`涨跌幅，以各自昨收为 0`}</span>
        </figcaption>
        <div className="kc-an-idx-split">
          <div ref={host} className="kc-an-idx-chart" />
          <ol className="kc-an-idx-rank" aria-label={t`强弱，从强到弱`}>
            {order.map((item) => (
              <li
                key={item.symbol}
                className={item.symbol === highlight ? 'is-on' : undefined}
                style={{ '--kc-idx-line': `var(--series-${(index.get(item.symbol)! % 6) + 1})` } as CSSProperties}
              >
                <span className="kc-an-idx-name" title={nameOf(item)}>
                  {nameOf(item)}
                </span>
                <span className={`kc-an-idx-num${toneOf(item.change)}`}>{percent(item.change)}</span>
              </li>
            ))}
          </ol>
        </div>
      </figure>
    )
  }

  const change = changeOf(point.price, main.prevClose)
  return (
    <figure className="kc-an-idx kc-an-intraday" aria-label={label}>
      <figcaption className="kc-an-idx-read">
        <span className="kc-an-idx-when">
          {nameOf(main)} · {date} {clock(point.time)}
        </span>
        <span className={`kc-an-idx-big${toneOf(change)}`}>{price(point.price)}</span>
        <span className={`kc-an-idx-chg${toneOf(change)}`}>{percent(change)}</span>
        <dl className="kc-an-idx-ohlc">
          <div>
            <dt className="is-avg">{t`均价`}</dt>
            <dd>{price(point.avg)}</dd>
          </div>
          <div>
            <dt>{t`昨收`}</dt>
            <dd>{price(main.prevClose)}</dd>
          </div>
          <div>
            <dt>{t`分钟额`}</dt>
            <dd>{amount(point.amount)}</dd>
          </div>
          <div>
            <dt>{t`累计额`}</dt>
            <dd>{amount(point.cumAmount)}</dd>
          </div>
        </dl>
      </figcaption>
      <div ref={host} className="kc-an-idx-chart" />
    </figure>
  )
}
