// SPDX-License-Identifier: AGPL-3.0-only
import type { ReplayAccountInput } from '@katanaview/market/wire/trading'
import { D } from '@katanaview/ledger'
import { parseSymbolRef } from '@katanaview/market/catalog'
import type { Settings } from '../kit/types'
import { formatDateTimeOrDash } from '../ledger-tables/journal-view'
import type { DisplayZone } from '../../time/zone'

// 回放交易开账户的表单（#253）：设置里的数字 → Gateway 要的十进制字符串。
// 字段照 TradingView 帮助中心 Replay Trading（2026-10-11 读自 support/solutions/43000691889）：开始回放前先设初始资金、币种、佣金。
// 帮助中心没写默认值，下面 10 万、佣金 0 是我们定的（待核对）。币种固定是品种的计价币：盈亏落在计价币上，我们没有汇率换算
// （TradingView 能选基础币种并换算：待核对）。

const decimal = (value: number): string => new D(value).toFixed()
const numberOf = (settings: Settings, key: string, fallback: number): number => {
  const value = settings[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** 账户名：回放品种 + 回放起点（按这张图的时区写，开账户那一刻的），台账里一眼分得出是哪一次。 */
export const accountNameOf = (instrument: string, start: number, zone?: DisplayZone): string =>
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 账户名写进台账，是写下去的数据，不随界面语言变（同台账备注的做法）
  `回放 ${parseSymbolRef(instrument).code} ${formatDateTimeOrDash(start, zone)}`

/**
 * 设置 → 开账户的输入。初始资金 0 是「不设」（报告里就没有权益和收益率）；佣金比例在设置里按百分数填（0.04 就是万四），这里除以 100。
 */
export function accountInput(
  settings: Settings,
  context: { instrument: string; currency: string; start: number; zone?: DisplayZone },
): ReplayAccountInput {
  const cash = numberOf(settings, 'cash', 100_000)
  return {
    name: accountNameOf(context.instrument, context.start, context.zone),
    currency: context.currency,
    instrument: context.instrument,
    ...(cash > 0 ? { initialCash: decimal(cash) } : {}),
    commissionRate: new D(decimal(numberOf(settings, 'commissionPercent', 0))).div(100).toFixed(),
    commissionPerUnit: decimal(numberOf(settings, 'commissionPerUnit', 0)),
    slippageTicks: Math.round(numberOf(settings, 'slippageTicks', 0)),
    limitTouchFills: settings.limitTouchFills === true,
  }
}
