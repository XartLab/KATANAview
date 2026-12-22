// SPDX-License-Identifier: AGPL-3.0-only
import type { Order, Position } from '@katana-ui/react/blocks'
import { accountMargin, defaultMarginRules, type MarginInstrumentIn } from '@katanaview/execution'
import { bookLeaves, canon, dec, exitLegOf, lastPriceOf } from '@katanaview/ledger'
import { accountRows, feeText, instrumentCode, readSummaries } from '../../src/panels/ledger-tables/ledger-view'
import { readFills } from '../../src/panels/ledger-tables/book-sellable'
import { usePositionBookInput } from '../../src/panels/ledger-tables/use-book-input'
import { useLedgerRead, useLedgerState } from '../../src/panels/ledger-tables/use-ledger'

const amount = (value: string | null) => (value === null ? null : Number(value))

export function useAccountData(selectedId: string | null) {
  const input = usePositionBookInput()
  const state = useLedgerState()
  const summaries = useLedgerRead(readSummaries)
  const trades = useLedgerRead(readFills)
  const accounts = input.accounts.filter((a) => a.archivedAt === null)
  const account = accounts.find((a) => a.id === selectedId) ?? accounts.at(0)
  const active = input.liveOrders.filter((o) => o.accountId === account?.id).sort((a, b) => b.createdAt - a.createdAt)
  const orders: Order[] = active.map((o) => ({
    id: o.id,
    symbol: instrumentCode(o.instrument),
    side: o.side,
    type: o.type === 'stop' || o.type === 'stop_limit' ? 'conditional' : o.type,
    price: amount(o.price),
    triggerPrice: amount(o.stopPrice),
    quantity: Number(o.qty),
    filled: Number(o.filledQty),
    status: o.state === 'partial' ? 'partial' : o.stopPrice !== null ? 'pending' : 'open',
    time: o.createdAt,
    pricePrecision: input.pricePlaces?.(o.instrument) ?? undefined,
  }))
  const fills = trades
    .filter((t) => t.accountId === account?.id && t.kind === 'fill')
    .reverse()
    .map((t) => ({
      id: t.id,
      time: t.time,
      symbol: instrumentCode(t.instrument),
      side: t.side,
      price: t.price,
      quantity: t.qty,
      fees: feeText(t.fees),
    }))
  const pending = { accounts, account, orders, fills, positions: [] as Position[], equity: null }
  if (!account || !summaries.has(account.id)) return pending
  const [row] = accountRows({ ...input, accounts: [account], summaries, state, privacy: false })
  if (row.balance === null || row.openPnl === null) return pending

  // 白板账本只含线性永续净仓。沿用执行包的模拟规则和计算器，行情未到时保留订单、成交，等待估值。
  const held = bookLeaves(input).filter((p) => p.account.id === account.id && p.held)
  const instruments = new Map<string, MarginInstrumentIn>()
  for (const ref of new Set([...held, ...active].map((p) => p.instrument))) {
    const spec = input.specs.get(ref)
    if (spec?.kind !== 'linear') return pending
    const rules = defaultMarginRules(ref)
    instruments.set(ref, {
      ref,
      contractSize: spec.contractSize,
      mode: rules.defaultMode,
      leverage: rules.defaultLeverage,
      brackets: rules.brackets,
      mark: lastPriceOf(input.prices, input.ownQuote, account.id, ref),
    })
  }
  const positions = []
  for (const p of held) {
    if (p.avgPrice === null || p.leg !== 'net') return pending
    positions.push({ ref: p.instrument, qty: p.qty, entry: p.avgPrice })
  }
  const margin = accountMargin({
    balance: row.balance,
    instruments,
    positions,
    orders: active
      .filter((o) => !exitLegOf(o))
      .map((o) => ({
        ref: o.instrument,
        side: o.side,
        qty: canon(dec(o.qty).minus(dec(o.filledQty))),
        price: o.price ?? o.stopPrice,
      })),
  })
  const { equity, available, crossMargin, isolatedMargin, reserved } = margin
  if (equity === null || available === null || crossMargin === null || isolatedMargin === null || reserved === null)
    return pending
  const rows: Position[] = []
  for (const p of margin.positions) {
    if (p.mark === null || p.unrealized === null) return pending
    rows.push({
      id: account.id + '/' + p.ref,
      symbol: instrumentCode(p.ref),
      side: Number(p.qty) > 0 ? 'long' : 'short',
      quantity: Math.abs(Number(p.qty)),
      entryPrice: Number(p.entry),
      markPrice: Number(p.mark),
      liquidationPrice: amount(p.liquidationPrice),
      unrealizedPnl: Number(p.unrealized),
      margin: amount(p.initialMargin),
      leverage: p.leverage,
      pricePrecision: input.pricePlaces?.(p.ref) ?? undefined,
    })
  }
  return {
    accounts,
    account,
    orders,
    fills,
    positions: rows,
    equity: {
      equity: Number(equity),
      available: Number(available),
      usedMargin: dec(crossMargin).plus(isolatedMargin).plus(reserved).toNumber(),
      unrealizedPnl: Number(row.openPnl),
      currency: account.currency,
    },
  }
}
