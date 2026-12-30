// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { dec, formatQty, type Account } from '@katanaview/ledger'
import { readAccounts, readPositions, readSpecs } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { bookTag, otherBooks } from '../kit/order/held-books'
import type { DomPosition } from './dom-position'

// 盘口上画哪条持仓（#1732 F8）：先看盘口选中的交易账户，它在这个品种上没有仓位时取第一个有仓位的账户（手工、导入、模拟盘都算；
// 回放账户不算：盘口的行情是实时的，回放账户的仓位价是回放时刻的，同 use-panel-trading 的账户选法）。没有仓位、均价读不出是 null。

export function useDomPosition(symbol: string, account: Account | null): DomPosition | null {
  const accounts = useLedgerRead(readAccounts)
  const positions = useLedgerRead(readPositions)
  const specs = useLedgerRead(readSpecs)
  const places = useInstrumentPlaces()(symbol)
  const usable = new Set(
    accounts.filter((item) => item.archivedAt === null && item.source !== 'replay').map((item) => item.id),
  )
  const held = positions.filter(
    (row) => row.instrument === symbol && usable.has(row.accountId) && !dec(row.qty).isZero() && row.avgPrice !== null,
  )
  const row = held.find((item) => item.accountId === account?.id) ?? held[0]
  if (!row?.avgPrice) return null
  const others = held.filter((item) => item !== row && item.accountId === row.accountId)
  const spec = specs.get(symbol)
  const qty = Number(row.qty)
  const avg = Number(row.avgPrice)
  if (!Number.isFinite(qty) || !(avg > 0)) return null
  const size = Number(spec?.contractSize ?? '1')
  const amount = formatQty(dec(row.qty).abs().toFixed(), places.qty)
  return {
    qty,
    avg,
    size: Number.isFinite(size) && size > 0 ? size : 1,
    inverse: spec?.kind === 'inverse',
    label: [
      bookTag(row, others.length > 0),
      qty > 0 ? t`多 ${amount}` : t`空 ${amount}`,
      otherBooks(others, places.qty),
    ]
      .filter((part) => part !== '')
      .join(' '),
  }
}
