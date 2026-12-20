// SPDX-License-Identifier: AGPL-3.0-only
import { bidBucket } from '../kit/toolbar/grouping'

// 盘口上的持仓（#1732 F8）：纯函数，画图 Worker 与主线程共用。
// 价格列在开仓均价那一档标持仓（ATAS Smart DOM 的 Price 列显示持仓的数量、方向与价，help.atas.net smart-dom-window-columns，
// 2026-11-10 读自 #1732 调研第 40 行）；「盈亏」列写在每一档平仓的浮盈（ATAS 的 PNL & Orders 列，同页第 41 行）。

/** 盘口这个品种上的一条持仓：有符号数量（多正空负）、开仓均价、合约乘数；inverse 是反向合约（盈亏以基础币计）。 */
export type DomPosition = { qty: number; avg: number; size: number; inverse: boolean; label: string }

/** 开仓均价落在哪一档（按合并后的档位往下归，同买单的归法：档位的价不高于均价）。 */
export const positionIndex = (position: DomPosition, tick: number, step: number): number =>
  bidBucket(Math.round(position.avg / tick), step)

/**
 * 在 price 平掉这条持仓的盈亏（与台账同一算式）：线性合约 = 量 ×（价 − 均价）× 乘数；反向合约 = 量 × 乘数 ×（1 / 均价 − 1 / 价）。
 * 价或均价不是正数是 null。
 */
export function levelPnl(position: DomPosition, price: number): number | null {
  if (!(price > 0) || !(position.avg > 0)) return null
  return position.inverse
    ? position.qty * position.size * (1 / position.avg - 1 / price)
    : position.qty * (price - position.avg) * position.size
}
