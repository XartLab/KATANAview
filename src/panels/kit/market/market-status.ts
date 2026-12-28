// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { MarketStatus } from '@katanaview/market/market-status'
import type { LedState } from '../../../ui/Led'

// 图例行上的市场状态与延迟标记（#700）的字和灯色。状态本身由市场包按交易所日历与时段算（marketStatusOf），这里只管写成什么。
// 照 TradingView 状态行：品种名后一个市场状态的小标（开盘绿、收盘灰，盘前盘后另一种颜色），延迟数据另有一个「D」标、悬停写数据延迟多久
// （库文档 Legend 页，2026-10-26 按对齐表 6.88、6.89 的转述，图标与颜色待核对）。我们用 StatusLED 加文字，延迟直接写「延迟 N 分钟」。

/** 状态的名字：开盘、集合竞价、午休、盘后、休市。在函数里取，跟着当时的界面语言。 */
export function marketStatusName(status: MarketStatus): string {
  switch (status) {
    case 'open':
      return t`开盘`
    case 'auction':
      return t`集合竞价`
    case 'break':
      return t`午休`
    case 'post':
      return t`盘后`
    case 'closed':
      return t`休市`
  }
}

/** 灯色：开盘绿；集合竞价、午休、盘后这些「今天还会动或刚动过」的琥珀；休市熄灭。 */
export const MARKET_STATUS_LED = {
  open: 'ok',
  auction: 'warn',
  break: 'warn',
  post: 'warn',
  closed: 'off',
} as const satisfies Readonly<Record<MarketStatus, LedState>>

/** 悬停说明：状态按哪个交易所的时段算。 */
export const marketStatusTitle = (status: MarketStatus, roundTheClock: boolean): string =>
  roundTheClock
    ? t`市场状态：${marketStatusName(status)}（7×24 交易）`
    : t`市场状态：${marketStatusName(status)}（按交易所的交易时段与休市日历）`

/**
 * 数据源声明的行情延迟（Instrument.delaySeconds）写成「延迟 N 分钟」；不满一分钟或不是整分钟的写秒。
 * 没声明、声明 0（实时）或不是个数是 null，图例上什么也不写（没有声明不等于实时，也不等于延迟，不猜）。
 */
export function quoteDelayText(delaySeconds: number | undefined): string | null {
  if (delaySeconds === undefined || !Number.isFinite(delaySeconds) || delaySeconds <= 0) return null
  if (delaySeconds % 60 === 0) {
    const minutes = delaySeconds / 60
    return t`延迟 ${minutes} 分钟`
  }
  const seconds = Math.round(delaySeconds)
  return t`延迟 ${seconds} 秒`
}
