// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { marketStatusOf, type MarketStatus } from '@katanaview/market'
import type { WatchRow } from '../kit/watchlist-model'

// 自选行里品种名后的两个小标，顺序照 TradingView 自选：代码、延迟 / 实时角标（D / R）、开休市点
// （2026-11-10 在 cn.tradingview.com 未登录的 Watchlist 里量：D 是橙色 10px / 700，点是 6px 圆、休市灰，悬停写「报价延迟 10 分钟」「休市」「开市」）。
// 数据只用现成的，没有就不画：延迟看数据源随品种声明的 Instrument.delaySeconds（声明 0 是实时，没声明什么也不写，不猜），
// 开休市由市场包按交易所日历与时段算（marketStatusOf；交易所没有规则又不是 7×24 的是 null）。行上没有行情（没连数据源）时两个都不画。

export type RowBadges = {
  delay: { kind: 'delayed' | 'realtime'; letter: 'D' | 'R'; title: string } | null
  status: { status: MarketStatus; title: string } | null
}

function delayTitle(seconds: number): string {
  if (seconds % 60 === 0) {
    const minutes = seconds / 60
    return t({ message: `报价延迟 ${minutes} 分钟`, context: 'tooltip' })
  }
  const rounded = Math.round(seconds)
  return t({ message: `报价延迟 ${rounded} 秒`, context: 'tooltip' })
}

function statusTitle(status: MarketStatus): string {
  switch (status) {
    case 'open':
      return t({ message: '开市', context: 'tooltip' })
    case 'auction':
      return t({ message: '集合竞价', context: 'tooltip' })
    case 'break':
      return t({ message: '午休', context: 'tooltip' })
    case 'post':
      return t({ message: '盘后', context: 'tooltip' })
    case 'closed':
      return t({ message: '休市', context: 'tooltip' })
  }
}

/** time 是毫秒时间戳（开休市按这一刻算）。 */
export function rowBadges(row: WatchRow, time: number): RowBadges {
  const instrument = row.instrument
  if (!instrument || !row.data) return { delay: null, status: null }
  const seconds = instrument.delaySeconds
  const delay =
    seconds === undefined || !Number.isFinite(seconds) || seconds < 0
      ? null
      : seconds === 0
        ? ({ kind: 'realtime', letter: 'R', title: t({ message: '实时报价', context: 'tooltip' }) } as const)
        : ({ kind: 'delayed', letter: 'D', title: delayTitle(seconds) } as const)
  const status = marketStatusOf(instrument, time)
  return { delay, status: status === null ? null : { status, title: statusTitle(status) } }
}
