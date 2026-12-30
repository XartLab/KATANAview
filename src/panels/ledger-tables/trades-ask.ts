// SPDX-License-Identifier: AGPL-3.0-only
import type { InstrumentSpec, Side } from '@katanaview/ledger'
import { t } from '@lingui/core/macro'
import { displayZone } from '../../time/current'
import type { DisplayZone } from '../../time/zone'
import { clock, inZone, orNone, withUnit, zoneTag } from '../kit/ask-text'
import { instrumentCode, type TradeTableRow } from './ledger-view'

// 交易表「问 Agent」（#786）：选中的成交写成一段话放进 Agent 对话的输入框。格式见 #786；数用台账里的原值（十进制字符串），
// 品种、方向、数量、价格、时间、来源、账户都写；单位取品种登记的基础币与计价币，没登记就写「单位无」，不猜。

export type SpecUnits = Pick<InstrumentSpec, 'base' | 'quote' | 'contractSize'>

/** 一次最多写几笔：选中太多整段塞进输入框没法看，超出的只报个数。 */
export const MAX_TRADES = 20

const sideName = (side: Side): string => (side === 'buy' ? t`买入` : t`卖出`)

/** 成交的来源：台账里的 origin；其余（适配器来源等）原样写台账里的值，不改写。 */
export function originName(origin: string): string {
  if (origin === 'ui') return t`手动录入`
  if (origin === 'agent') return t`Agent 补录`
  if (origin === 'import') return t({ message: '导入', context: '成交来源' })
  return origin
}

/** 数量的单位：每个数量单位正好是 1 个基础币时写基础币；否则是合约张数，写成「张（每张 N 基础币）」；品种没登记是 null。 */
export function qtyUnit(spec: SpecUnits | undefined): string | null {
  if (!spec) return null
  if (spec.contractSize === '1') return spec.base
  const { contractSize, base } = spec
  return t`张（每张 ${contractSize} ${base}）`
}

function oneTrade(row: TradeTableRow, spec: SpecUnits | undefined, zone: DisplayZone): string {
  const side = sideName(row.side)
  const code = instrumentCode(row.instrument)
  const qty = withUnit(row.qty, qtyUnit(spec))
  const price = withUnit(row.price, spec?.quote)
  const time = inZone(clock(row.time, zone, 'second'), zoneTag(zone, row.time))
  const origin = orNone(row.origin ? originName(row.origin) : null)
  const account = orNone(row.account)
  return [
    t`[交易] ${side} ${code} · 数量 ${qty} · 价格 ${price}`,
    t`时间 ${time} · 来源 ${origin} · 账户 ${account}`,
  ].join('\n')
}

/** 选中的成交（按表里的次序）写成摘要文字；一笔也没选是 null（只打开对话面板）。 */
export function tradeAskText(
  rows: readonly TradeTableRow[],
  specs: ReadonlyMap<string, SpecUnits>,
  zone: DisplayZone = displayZone(),
): string | null {
  if (rows.length === 0) return null
  const shown = rows.slice(0, MAX_TRADES).map((row) => oneTrade(row, specs.get(row.instrument), zone))
  if (rows.length > MAX_TRADES) {
    const total = rows.length
    const limit = MAX_TRADES
    shown.push(t`（选中了 ${total} 笔，这里只写了前 ${limit} 笔）`)
  }
  return shown.join('\n\n')
}
