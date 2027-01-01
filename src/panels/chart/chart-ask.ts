// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { formatDate } from '../../time/format'
import type { DisplayZone } from '../../time/zone'
import { clock, inZone, none, orNone, withUnit, zoneTag } from '../kit/ask-text'
import { compactNumber } from './hud/readout'

// 图表「问 Agent」（#786）：鼠标下（十字光标下）那根 K 线和当前可见的时间范围，写成一段话放进 Agent 对话的输入框。格式：
//   [图表] BTCUSDT 15m · 2026-10-24 09:45–10:00（UTC+8）
//   开 67210.5 高 67380.0 低 67150.2 收 67322.1 量 182.4 BTC
//   可见范围：2026-10-23 18:00 – 2026-10-24 10:00
// 数用图上的原值（价格按图的价格精度写满小数位，量照图例的缩写），取不到的写「无」，不编：没有这根柱、不知道量的单位、可见范围没出来都是。

const DAY_MS = 86_400_000
const MINUTE_MS = 60_000

export type ChartAskInput = {
  /** 品种的显示代码（BTCUSDT.P）；没选品种是 null。 */
  code: string | null
  /** 周期按钮上的字（15m、Range 100）。 */
  timeframe: string | null
  bar: Pick<Bar, 'time' | 'open' | 'high' | 'low' | 'close' | 'volume'> | null
  /** 时间柱一根的毫秒数；非时间柱和月线、年线没有定长，是 null。 */
  intervalMs: number | null
  /** 日线以上：柱的时间戳是交易日的 UTC 0 点，只写日期、时区写 UTC（跟图上的十字线一致）。 */
  dayBars: boolean
  /** 图的价格精度（几位小数）；不知道是 null，那时价格原样写。 */
  precision: number | null
  /** 成交量的单位（加密货币写基础币）；品种没给就是 null，写「单位无」。 */
  volumeUnit: string | null
  /** 第一根、最后一根可见 K 线的开盘时间；图还没数据是 null。 */
  visible: { from: number; to: number } | null
  /** 这张图实际用的时区。 */
  zone: DisplayZone
}

/**
 * 成交量的单位：稳定币计价的加密现货与永续，K 线的量是基础币数量（币安 klines 的 volume 是 base asset volume）；
 * 期货、期权、币本位（美元计价）的量可能是合约张数，单位不确定，不猜，返回 null（摘要里写「单位无」）。
 */
export function volumeUnitOf(
  instrument: { category: string; product: string; base: string; quote: string } | null,
): string | null {
  if (!instrument || instrument.category !== 'crypto') return null
  if (instrument.product !== 'spot' && instrument.product !== 'perp') return null
  return instrument.quote === 'USDT' || instrument.quote === 'USDC' ? instrument.base : null
}

const daily = (input: ChartAskInput) => input.dayBars || (input.intervalMs !== null && input.intervalMs >= DAY_MS)
const minuteGrid = (input: ChartAskInput) => input.intervalMs !== null && input.intervalMs % MINUTE_MS === 0

function price(value: number | undefined, precision: number | null): string {
  if (value === undefined || !Number.isFinite(value)) return none()
  return precision === null ? String(value) : value.toFixed(precision)
}

/** 量照图例的写法（readout 的 compactNumber，同一份），摘要和图上看到的一样；没有或不是数写「无」。 */
function volume(value: number | undefined): string | null {
  if (value === undefined || !Number.isFinite(value)) return null
  return compactNumber(value)
}

function barSpan(input: ChartAskInput, bar: NonNullable<ChartAskInput['bar']>): string {
  const { zone, intervalMs } = input
  if (daily(input)) return inZone(formatDate(bar.time, 'utc'), 'UTC')
  const precision = minuteGrid(input) ? 'minute' : 'second'
  const start = clock(bar.time, zone, precision)
  const tag = zoneTag(zone, bar.time)
  // 非时间柱不知道哪一刻收，只写开盘。
  if (intervalMs === null) return t`${start} 开（${tag}）`
  const end = clock(bar.time + intervalMs, zone, precision)
  const sameDay = start.slice(0, 10) === end.slice(0, 10)
  return inZone(`${start}–${sameDay ? end.slice(11) : end}`, tag)
}

function visibleRange(input: ChartAskInput): string {
  if (!input.visible) return none()
  const { from, to } = input.visible
  if (daily(input)) return `${formatDate(from, 'utc')} – ${formatDate(to, 'utc')}`
  const precision = minuteGrid(input) ? 'minute' : 'second'
  return `${clock(from, input.zone, precision)} – ${clock(to, input.zone, precision)}`
}

export function chartAskText(input: ChartAskInput, ref?: { source: string; symbol: string; period: string }): string {
  const { bar, precision } = input
  const code = orNone(input.code)
  const timeframe = orNone(input.timeframe)
  const span = bar ? barSpan(input, bar) : none()
  const open = price(bar?.open, precision)
  const high = price(bar?.high, precision)
  const low = price(bar?.low, precision)
  const close = price(bar?.close, precision)
  const shownVolume = bar ? volume(bar.volume) : null
  const amount = shownVolume === null ? none() : withUnit(shownVolume, input.volumeUnit)
  const range = visibleRange(input)
  // 非时间柱可能多根共用开盘时间，不能用时刻冒充唯一标识（0043）。
  const key =
    ref && bar && (input.intervalMs !== null || input.dayBars)
      ? [ref.source, ref.symbol, ref.period, String(bar.time)].map(encodeURIComponent).join('/')
      : null
  return [
    t`[图表] ${code} ${timeframe} · ${span}`,
    t`开 ${open} 高 ${high} 低 ${low} 收 ${close} 量 ${amount}`,
    t`可见范围：${range}`,
    ...(key ? [`kref:bar/${key}`] : []),
  ].join('\n')
}
