// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, StudyMarket } from '../model/types'
import { fade, int, MUTED, n, upDown } from './study-kit'
import { emptyOutput, type Series, type StudyDef, type StudyNote } from './types'

// 量比（A 股的量价副图，TSP 对齐表 I04）：这一根的成交量 ÷ 前 length 根的平均成交量（不含这一根）。
// 口径照 tick-stock-panel（MIT）backend/app/indicators/pipeline.py 的 vol_ratio_5d（shy3130/tick-stock-panel@51f0929，445–523 行，
// 2026-12-06 读）：分母是 volume.shift(1).rolling_mean(5)，同花顺 / 东财的标准量比口径；按本包的写法重写，没有拷代码。
// 金样例由 TSP 的 compute_indicators 真跑出来（fixtures/tsp-volume-price.json），volume-ratio.test.ts 逐项对。
//
// 跟 TSP 不同的地方：
// - 分母是 0（前 5 根都停牌、留了量 0 的行）时 TSP 得 inf / NaN，这里没有值（不画），不把无穷大画成一根顶天的柱。
// - 只在日 K 上算（StudyEnv.intervalMs 是一天）：量比的定义是「今天比过去几天」，分钟 K 上拿前 5 根分钟比是另一个指标
//   （同时段相对成交量已有 relative-volume-at-time），周 K、月 K 也不是这个口径。别的周期不出图，图例里写一句说明，不乱算。
// - 盘中折算：最后一根是今天（交易所当地日期）且盘中时，这一根的量按「全天交易分钟 ÷ 已交易分钟」折算到全天再比（TSP 同处的修正，
//   pipeline.py 506–515 行；已交易分钟照 tivelo_market_cn/legacy/market_time.py 的 trading_minutes_elapsed_from_dt：
//   开盘前 0、午休停在上午累计、收盘后是全天，秒按分钟的小数算）。全天分钟不写死 240，按宿主给的交易时段加起来
//   （沪深：9:30–11:30 120 分钟 + 13:00–14:57 117 分钟 + 14:57–15:00 收盘集合竞价 3 分钟 = 240，时段来自市场包 rules-cn.ts）。
//   已交易分钟是 0（开盘前、只有集合竞价的量）或满了（收盘后）都不折算，同 TSP（0 < elapsed < 240 才折算）。
//   折算中的那一根柱压淡一半，图例写「折算中 · 已过 N 分钟」（N 取整），不把盘中的估算当成定数。

const DAY = 86_400_000

/** 默认 5 根：同花顺 / 东财的量比按前 5 个交易日（TSP pipeline.py 445 行的注释与 rolling_mean(5)）。 */
const DEFAULT_LENGTH = 5

const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))

const formatters = new Map<string, Intl.DateTimeFormat>()

/** 这一刻在交易所当地是哪天（'YYYY-MM-DD'）、当天第几分钟（带秒的小数）。指标层不引 model/zone.ts（依赖规则），这里用 Intl 自己换。 */
function localTime(time: number, timeZone: string): { date: string; minute: number } {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    formatters.set(timeZone, formatter)
  }
  const parts: Record<string, string> = {}
  for (const part of formatter.formatToParts(time)) parts[part.type] = part.value
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minute: Number(parts.hour) * 60 + Number(parts.minute) + Number(parts.second) / 60,
  }
}

/** 一天的交易分钟数（各段加起来）。 */
export const sessionMinutes = (market: StudyMarket) =>
  market.tradingSessions.reduce((sum, span) => sum + minutesOf(span.to) - minutesOf(span.from), 0)

/** 到 time 这一刻当天已交易了多少分钟（交易所当地时间）：段外不计（午休停在上午累计），开盘前 0，收盘后是全天。 */
export function tradingMinutesElapsed(time: number, market: StudyMarket): number {
  const { minute } = localTime(time, market.timeZone)
  return market.tradingSessions.reduce((sum, span) => {
    const from = minutesOf(span.from)
    const to = minutesOf(span.to)
    return sum + Math.max(0, Math.min(minute, to) - from)
  }, 0)
}

export type VolumeRatio = {
  values: Series
  /** 最后一根正在按已交易分钟折算：它的下标与已交易分钟；没有折算是 null。 */
  projected: { index: number; elapsed: number } | null
}

/**
 * 量比。柱是日 K（时间戳是交易日的 UTC 0 点）；给了 market 与 now 时，最后一根是今天且在盘中就折算（见文件头）。
 */
export function volumeRatio(
  bars: readonly Bar[],
  options: { length?: number; market?: StudyMarket | null; now?: number } = {},
): VolumeRatio {
  const length = options.length ?? DEFAULT_LENGTH
  const values: Series = bars.map(() => null)
  let sum = 0
  for (let index = 0; index < bars.length; index++) {
    if (index >= length) {
      const average = sum / length
      if (average > 0) values[index] = bars[index].volume / average
      sum -= bars[index - length].volume
    }
    sum += bars[index].volume
  }
  const { market, now } = options
  const last = bars.length - 1
  if (!market || now === undefined || last < 0 || values[last] === null) return { values, projected: null }
  const today = localTime(now, market.timeZone).date
  if (new Date(bars[last].time).toISOString().slice(0, 10) !== today) return { values, projected: null }
  const total = sessionMinutes(market)
  const elapsed = tradingMinutesElapsed(now, market)
  if (elapsed <= 0 || elapsed >= total) return { values, projected: null }
  values[last] = (values[last]! * total) / elapsed
  return { values, projected: { index: last, elapsed } }
}

/** 折算中那一根柱的透明度：比别的柱（0.55，照成交量副图）淡一半，看得出「这一根还没定」。 */
const BAR_ALPHA = 0.55
const PROJECTED_ALPHA = BAR_ALPHA / 2

export const VOLUME_RATIO: StudyDef = {
  id: 'volume-ratio',
  title: 'Volume Ratio',
  short: 'Vol ratio',
  overlay: false,
  precision: 2,
  clock: 'minute',
  notes: [
    ['projected', 'Projected · {n} min elapsed'],
    ['dailyOnly', 'Daily bars only'],
  ],
  inputs: [int('length', 'Length', DEFAULT_LENGTH, 1, 60)],
  compute: (bars, inputs, env) => {
    // 没说周期（单独调 computeStudy）时当日 K 算；引擎总会给。
    const daily = env.intervalMs === undefined || env.intervalMs === DAY
    if (!daily) {
      const note: StudyNote = { key: 'dailyOnly', text: 'Daily bars only' }
      return { ...emptyOutput(), notes: bars.map(() => note) }
    }
    const { up, down } = upDown(env)
    const { values, projected } = volumeRatio(bars, { length: n(inputs, 'length'), market: env.market, now: env.now })
    const notes: (StudyNote | null)[] = bars.map(() => null)
    if (projected) {
      const minutes = Math.floor(projected.elapsed)
      notes[projected.index] = {
        key: 'projected',
        text: `Projected · ${minutes} min elapsed`,
        values: { n: minutes },
      }
    }
    return {
      ...emptyOutput(),
      plots: [
        {
          key: 'ratio',
          title: 'Volume ratio',
          kind: 'histogram',
          values,
          color: up,
          colors: bars.map((bar, index) =>
            fade(bar.close >= bar.open ? up : down, projected?.index === index ? PROJECTED_ALPHA : BAR_ALPHA),
          ),
        },
      ],
      // 1 倍线：等于前几天的平均量（量比的定义里 1 就是分界，放量 / 缩量）。
      levels: [{ value: 1, color: MUTED, dashed: true }],
      notes,
    }
  },
}
