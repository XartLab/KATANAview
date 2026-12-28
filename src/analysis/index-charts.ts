// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { TableRow } from './table-rows'

// 指数页的两张图（#2661）：日 K（Candles）与分时（Intraday）的纯模型，不碰界面，好测。
// 行来自 query（cn.dailyBars、cn.intraday），百分数已换成小数（functions.ts）；这里只认价，涨跌幅自己按昨收算，
// 不读行里的 changePercent（日 K 的第一根、北交所的分时都可能没有，按价算的不会缺）。
// 口径照 tick-stock-panel 指数页（frontend/src/pages/Indices.tsx，51f0929，MIT）：没选日子时看最新一天，分时以昨收为基准。

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** 日 K 的一天：图表用的柱（time 是交易日的 UTC 0 点，同日线的约定 #193）、日子、对前一天收盘的涨跌幅（小数，第一根没有前一天时按行里给的）。 */
export type DayCandle = { bar: Bar; date: string; change: number | null }

/** 日 K 表 → 一天一根，从早到晚；开高低收缺一个的行不画（不拿 0 补）。 */
export function dayCandles(rows: readonly TableRow[]): DayCandle[] {
  const out: DayCandle[] = []
  for (const row of rows) {
    const date = str(row.date)
    const open = num(row.open)
    const high = num(row.high)
    const low = num(row.low)
    const close = num(row.close)
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || open === null || high === null || low === null || close === null)
      continue
    out.push({
      bar: { time: Date.parse(`${date}T00:00:00Z`), open, high, low, close, volume: num(row.volume) ?? 0 },
      date,
      change: null,
    })
  }
  out.sort((a, b) => a.bar.time - b.bar.time)
  // 涨跌幅：有前一根按前一根的收盘算；第一根用行里给的（服务多取了一根算好的）。
  const given = new Map(rows.flatMap((row) => (str(row.date) ? [[row.date as string, num(row.changePercent)]] : [])))
  out.forEach((day, index) => {
    const before = out[index - 1]
    day.change = before ? day.bar.close / before.bar.close - 1 : (given.get(day.date) ?? null)
  })
  return out
}

/** 选中的是第几根：选了且在表里就是它，没选或不在表里是最后一根（没选交易日 = 最近一个交易日）；空表是 -1。 */
export function selectedIndex(days: readonly DayCandle[], selected: string | null): number {
  if (days.length === 0) return -1
  if (selected) {
    const index = days.findIndex((day) => day.date === selected)
    if (index >= 0) return index
  }
  return days.length - 1
}

/** 方向键挪选中的那天：左一天、右一天，Home 第一天、End 最后一天；挪不动是 null。 */
export function stepDay(days: readonly DayCandle[], current: number, key: string): string | null {
  const last = days.length - 1
  const next =
    key === 'ArrowLeft'
      ? current - 1
      : key === 'ArrowRight'
        ? current + 1
        : key === 'Home'
          ? 0
          : key === 'End'
            ? last
            : -1
  if (next < 0 || next > last || next === current) return null
  return days[next]!.date
}

/** 一分钟：时刻（毫秒）、价、昨收、均价、这一分钟的成交额、累计成交额。 */
export type MinutePoint = {
  time: number
  price: number
  avg: number | null
  amount: number | null
  cumAmount: number | null
}

/** 一只品种这一天的分时。 */
export type MinuteSeries = {
  symbol: string
  name: string | null
  prevClose: number | null
  points: MinutePoint[]
}

/** 分时表 → 按品种分开（品种之间照表里第一次出现的次序），同一品种按时刻排；价缺的点不画。 */
export function minuteSeries(rows: readonly TableRow[]): MinuteSeries[] {
  const bySymbol = new Map<string, MinuteSeries>()
  for (const row of rows) {
    const symbol = str(row.symbol) ?? ''
    const time = num(row.time)
    const price = num(row.price)
    if (time === null || price === null) continue
    let series = bySymbol.get(symbol)
    if (!series) {
      series = { symbol, name: str(row.name), prevClose: num(row.prevClose), points: [] }
      bySymbol.set(symbol, series)
    }
    series.prevClose ??= num(row.prevClose)
    series.points.push({ time, price, avg: num(row.avgPrice), amount: num(row.amount), cumAmount: num(row.cumAmount) })
  }
  for (const series of bySymbol.values()) series.points.sort((a, b) => a.time - b.time)
  return [...bySymbol.values()]
}

/** 涨跌幅（小数）：没有昨收是 null。 */
export const changeOf = (price: number, prevClose: number | null): number | null =>
  prevClose !== null && prevClose > 0 ? price / prevClose - 1 : null

/**
 * 分时的柱：一分钟一根，收是这一分钟的价、开是上一分钟的价（第一根开在昨收），所以成交额柱按这一分钟涨还是跌上色（行情软件分时量柱的惯例）；
 * 量放这一分钟的成交额（没有成交额的品种是 0，量柱就不画）。
 */
export function minuteBars(series: MinuteSeries): Bar[] {
  return series.points.map((point, index) => {
    const open = index === 0 ? (series.prevClose ?? point.price) : series.points[index - 1]!.price
    return {
      time: point.time,
      open,
      high: Math.max(open, point.price),
      low: Math.min(open, point.price),
      close: point.price,
      volume: point.amount ?? 0,
    }
  })
}

/** 均价线：一分钟一个点（收就是均价）；没有均价的分钟不画。 */
export const averageBars = (series: MinuteSeries): Bar[] =>
  series.points.flatMap((point) =>
    point.avg === null
      ? []
      : [{ time: point.time, open: point.avg, high: point.avg, low: point.avg, close: point.avg, volume: 0 }],
  )

/** 对比：每只的涨跌幅线（收是涨跌幅，小数）；没有昨收的品种画不出涨跌幅，不进来。 */
export function changeBars(series: MinuteSeries): Bar[] {
  return series.points.flatMap((point) => {
    const change = changeOf(point.price, series.prevClose)
    return change === null
      ? []
      : [{ time: point.time, open: change, high: change, low: change, close: change, volume: 0 }]
  })
}

/**
 * A 股一天的分钟数：09:30–11:30、13:00–15:00 各含两头，共 242 点（跟数据集一样，09:30 那一点是开盘集合竞价，11:30 与 13:00 各一点）。
 * 横轴固定画满一天：盘中只画到现在，右边留白，看得出这一天走到哪了。
 */
export const CN_SESSION_POINTS = 242

/** 对比的强弱：每只在 index 这一点（没给是最后一点）的涨跌幅，从强到弱；取不到的放最后。 */
export function strengthOrder(
  series: readonly MinuteSeries[],
  at: number | null,
): { symbol: string; name: string | null; change: number | null }[] {
  return series
    .map((item) => {
      const point = at === null ? item.points.at(-1) : item.points.find((candidate) => candidate.time === at)
      return { symbol: item.symbol, name: item.name, change: point ? changeOf(point.price, item.prevClose) : null }
    })
    .sort((a, b) => (b.change ?? -Infinity) - (a.change ?? -Infinity))
}
