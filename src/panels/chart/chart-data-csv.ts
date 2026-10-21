// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'

// 导出图表数据（CSV）的文本：纯函数，下载在 LiveChart.tsx 的 exportChartData。
// 照 TradingView 的 Export chart data，2026-10-10 读自 tradingview.com 帮助中心的布局指南页（功能在 Manage layouts 菜单里、下载 CSV）、
// quantnomad.com 与 blog.traderspost.io 的实测文章：文件含时间、开高低收、成交量与图上各指标的值，范围是图上已加载的数据，
// 时间可选 UNIX 时间戳或 ISO（例 2020-07-21T06:00:00Z）。我们只出 ISO 8601，带时区：按图表的时区设置，UTC 写 Z，本地写 ±hh:mm。
// 列名用英文（time、open、high、low、close、volume），分析软件直接认；指标列的名字就是图例上的名字。

export type CsvPlot = { title: string; values: readonly (number | null)[] }
/** 一个指标：label 是图例上的名字，precision 是图例写它的小数位。 */
export type CsvStudy = { label: string; precision: number; plots: readonly CsvPlot[] }

export type ChartCsvInput = {
  bars: readonly Bar[]
  /** 价格的小数位（图上用的那个）。 */
  precision: number
  timeZone: 'local' | 'utc'
  studies: readonly CsvStudy[]
}

const two = (value: number) => String(value).padStart(2, '0')

/**
 * 毫秒时间戳 → ISO 8601。UTC 写 Z，本地写那一刻的偏移（夏令时、半点偏移都按那一刻算）。
 * milliseconds：带不带毫秒（非时间柱几根可以同一秒开，整份文件统一）。
 */
export function isoTime(time: number, zone: 'local' | 'utc', milliseconds = false): string {
  const offset = zone === 'utc' ? 0 : -Math.round(new Date(time).getTimezoneOffset())
  // 把时间挪上偏移再按 UTC 读，读出来的就是那个时区的墙上时间。
  const wall = new Date(time + offset * 60_000).toISOString().slice(0, milliseconds ? 23 : 19)
  if (zone === 'utc') return `${wall}Z`
  const abs = Math.abs(offset)
  return `${wall}${offset < 0 ? '-' : '+'}${two(Math.floor(abs / 60))}:${two(abs % 60)}`
}

/** 按小数位写；没有值、不是有限数留空。 */
const fixed = (value: number | null | undefined, digits: number) =>
  value == null || !Number.isFinite(value) ? '' : value.toFixed(digits)

/** 成交量按原样写，去掉累加出来的浮点尾巴（0.30000000000000004 → 0.3）。 */
const plain = (value: number) => (Number.isFinite(value) ? String(Number(value.toPrecision(15))) : '')

/** 含逗号、引号、换行的字段加引号，引号写两个（RFC 4180）。 */
const field = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)

/**
 * 图表数据 → CSV：表头 + 每根 K 线一行，早的在前；列是 time、open、high、low、close、volume，后面每个指标的每条线一列
 * （只有一条线的用图例上的名字，多条线的在后面加线的名字）。价格按图的精度、指标按图例写它的小数位，没有值留空。
 * 换行用 CRLF（RFC 4180）。
 */
export function chartCsv({ bars, precision, timeZone, studies }: ChartCsvInput): string {
  const columns = studies.flatMap((study) =>
    study.plots.map((plot) => ({
      name: study.plots.length === 1 ? study.label : `${study.label} ${plot.title}`,
      digits: study.precision,
      values: plot.values,
    })),
  )
  const milliseconds = bars.some((bar) => bar.time % 1000 !== 0)
  const lines = [['time', 'open', 'high', 'low', 'close', 'volume', ...columns.map((column) => column.name)].map(field)]
  bars.forEach((bar, index) => {
    lines.push([
      isoTime(bar.time, timeZone, milliseconds),
      fixed(bar.open, precision),
      fixed(bar.high, precision),
      fixed(bar.low, precision),
      fixed(bar.close, precision),
      plain(bar.volume),
      ...columns.map((column) => fixed(column.values[index], column.digits)),
    ])
  })
  return `${lines.map((line) => line.join(',')).join('\r\n')}\r\n`
}
