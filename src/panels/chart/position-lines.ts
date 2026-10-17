import type { PositionRow } from '../../ledger/derive'
import { dec } from '../../ledger/num'
import type { Account, InstrumentSpec } from '../../ledger/types'
import { positionOpenPnl } from '../../portfolio/money'
import { NO_PNL, pnlText, type PnlText, type PnlUnit } from './position-pnl'
import type { PositionInput } from './trade-overlay'

// 图上画哪个账户的持仓、盈亏怎么写（#349）。
// 回放交易中（回放跟着这张图）只画回放账户的持仓：它的现价是回放到的那一刻的价，别的账户的现价是实时的，两边混着画对不上。
// 平时画手工 / 导入这类账户的持仓（只读，只显示、不能在图上改），现价用实时价；回放账户的持仓是回放时刻的，不在平时的图上画。
// 同一品种好几个账户都有持仓时，设置里的「持仓账户」决定画哪个：指定了就画它（它没有这个品种的持仓就不画），自动取建账最早的那个。

const live = (account: Account) => account.archivedAt === null && account.source !== 'replay'

export function readOnlyRows(
  accounts: readonly Account[],
  positions: readonly PositionRow[],
  instrument: string,
  setting: string,
): PositionRow[] {
  const held = positions.filter((row) => row.instrument === instrument && !dec(row.qty).isZero())
  const candidates = accounts
    .filter(live)
    .filter((account) => held.some((row) => row.accountId === account.id))
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
  const chosen = setting === 'auto' ? candidates[0] : candidates.find((account) => account.id === setting)
  return chosen ? held.filter((row) => row.accountId === chosen.id) : []
}

/** 一行持仓在某个价上的盈亏文字（金额由台账按合约乘数、反向合约算；跳数、百分比只看价差）。 */
export function pnlAt(
  unit: PnlUnit,
  row: PositionRow,
  spec: InstrumentSpec | undefined,
  price: string | null,
): PnlText {
  if (price === null) return NO_PNL
  const tick = spec && dec(spec.tickSize).gt(0) ? spec.tickSize : null
  return pnlText(unit, {
    qty: row.qty,
    avgPrice: row.avgPrice,
    price,
    money: positionOpenPnl(row, spec, new Map([[row.instrument, price]])),
    tick,
  })
}

/** 持仓线的输入：回放账户的是 POSITION_LINE；只读的各自一个 id（对冲账户两条腿各一条）。 */
export const readOnlyLineId = (row: PositionRow) => `trade:ro:${row.accountId}:${row.leg}`

export function positionInput(
  row: PositionRow,
  unit: PnlUnit,
  spec: InstrumentSpec | undefined,
  last: string | null,
): PositionInput {
  return { qty: row.qty, avgPrice: row.avgPrice, pnl: pnlAt(unit, row, spec, last) }
}
