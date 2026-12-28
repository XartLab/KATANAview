// SPDX-License-Identifier: AGPL-3.0-only
import type { MinuteDay } from '@katanaview/market/cn-minute-features'
import type { Instrument } from '@katanaview/market/instruments'
import type { ServedSource } from '@katanaview/market/wire/source'
import { WireError } from '@katanaview/market/wire/protocol'
import type { DatasetOrigin } from '@katanaview/market/wire/dataset'
import {
  createMinuteSignals,
  dayLimits,
  minuteBarsByDate,
  type MinuteLoader,
} from '../exchanges/ashare/minute-signals.ts'
import type { SourceAdapter } from '../sources.ts'

// 模拟的盘中分钟信号（cn.minuteFeatures、cn.minuteReplay，#3043）：只给开发与测试。分钟柱就是模拟市场的 K 线（图表上看到的同一份，点触发跳过去对得上），
// 昨收取前一根日 K 的收盘，涨跌停按规则表算（同真实源）。模拟 K 线没有成交额：额按「量 × 收盘价」估（模拟数据，不是真实成交额），分时均价才有数。
// 能回看的天数照真实源（腾讯分时最近 5 个交易日），界面上「回看到哪天」跟接真实源时一样。

const BEIJING = 8 * 3_600_000
/** 回看几个交易日：同真实源（腾讯分时一次给最近 5 个交易日，minute-signals.ts 文件头）。 */
const DAYS = 5
/** 一天 240 根连续竞价的分钟柱（模拟 A 股不出开盘竞价那一点，sim/ashare.ts）。 */
const BARS_PER_DAY = 240

export const SIM_MINUTE_ORIGIN: DatasetOrigin = {
  provider: 'sim',
  official: false,
  note: 'Deterministic simulated data, not a real market',
}

const dateOf = (time: number) => new Date(time + BEIJING).toISOString().slice(0, 10)

function simMinuteLoader(deps: {
  feed: NonNullable<ServedSource['feed']>
  instrument: (symbol: string) => Promise<Instrument | null>
}): MinuteLoader {
  return async (symbol, signal) => {
    const instrument = await deps.instrument(symbol)
    if (!instrument) throw new WireError('not_found', `模拟行情里没有 ${symbol} 这只 A 股`)
    const abort = signal ?? new AbortController().signal
    const [minutes, daily] = await Promise.all([
      deps.feed.getBars({ symbol, interval: 'M1', limit: DAYS * BARS_PER_DAY, signal: abort }),
      deps.feed.getBars({ symbol, interval: 'D', limit: DAYS + 2, signal: abort }),
    ])
    const closes = daily.map((bar) => ({ date: dateOf(bar.time), close: bar.close }))
    const byDate = minuteBarsByDate(minutes, (bar) => Math.round(bar.volume * bar.close * 100) / 100)
    const days = [...byDate.keys()]
      .sort()
      .slice(-DAYS)
      .map((date): MinuteDay => {
        const prevClose = closes.filter((one) => one.date < date).at(-1)?.close ?? null
        return { symbol, date, prevClose, ...dayLimits(instrument, date, prevClose), bars: byDate.get(date) ?? [] }
      })
    return { name: instrument.name ?? null, days }
  }
}

/** 给模拟源接上分钟信号两张表：分钟柱就是这个模拟市场的 K 线。fault 让数据集取不到时照原来的路抛原因。 */
export function withSimMinuteSignals(fault: { reason: unknown } | undefined, adapter: SourceAdapter): SourceAdapter {
  return {
    ...adapter,
    open: (clock) => {
      const served = adapter.open(clock)
      const signals = createMinuteSignals({
        load: simMinuteLoader({
          feed: served.feed!,
          instrument: async (symbol) =>
            (await served.directory!()).instruments.find((item) => item.ref === symbol) ?? null,
        }),
        now: () => clock.now(),
        provider: 'sim',
        origin: SIM_MINUTE_ORIGIN,
      })
      return {
        ...served,
        query: (dataset, params, ...rest) =>
          !fault?.reason && signals.handles(dataset)
            ? signals.query(dataset, params)
            : served.query!(dataset, params, ...rest),
      }
    },
  }
}
