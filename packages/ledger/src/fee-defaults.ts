// SPDX-License-Identifier: AGPL-3.0-only
import type { InstrumentKind } from './types.ts'

// 手续费默认值的唯一一份：回放开户、模拟盘开户都从这里取（前端碰不到执行包，所以放在台账包）。
// 账户一旦开好，费率就写进账户，之后改这里不动已有账户。

/**
 * OKX 普通用户（Regular user，资产 < 100,000 USDT 且 30 天交易量低于档位门槛）的公开费率，小数（0.0008 = 0.08%）。
 * 出处：https://www.okx.com/zh-hans/fees ，2026-12-27 在页面上核对：「币币」一栏 挂单 0.0800% / 吃单 0.1000%，
 * 「合约」一栏（USDT 本位永续）挂单 0.0200% / 吃单 0.0500%。
 */
export const OKX_REGULAR_FEES = {
  spot: { maker: '0.0008', taker: '0.001' },
  perp: { maker: '0.0002', taker: '0.0005' },
} as const

export type OkxFeeRole = 'maker' | 'taker'

/** A 股的费用（原模拟盘默认值，印花税只卖出收）。 */
export const ASHARE_FEES = {
  commissionRate: '0.00025',
  commissionMin: '5',
  stampRate: '0.0005',
  transferRate: '0.00001',
} as const

/** 品种类型对应 OKX 哪一栏：币币是现货，其余（永续、交割）走合约一栏。 */
export const okxFeeClass = (kind: InstrumentKind): 'spot' | 'perp' => (kind === 'spot' ? 'spot' : 'perp')

/**
 * 回放开户的默认佣金比例（小数）。A 股（stock）用 A 股佣金；加密品种用 OKX 普通档，
 * 回放的单子按市价吃单算，取吃单价。
 */
export const defaultReplayCommissionRate = (kind: InstrumentKind): string =>
  kind === 'stock' ? ASHARE_FEES.commissionRate : OKX_REGULAR_FEES[okxFeeClass(kind)].taker
