// SPDX-License-Identifier: AGPL-3.0-only
// 白板只把隔离账本送入已有的纯计算模型，保证金读数不向账户服务发请求。
import { useMemo, type ReactNode } from 'react'
import { accountMargin, defaultMarginRules, type MarginInstrumentIn } from '@katanaview/execution'
import {
  bookLeaves,
  canon,
  dec,
  exitLegOf,
  lastPriceOf,
  type Account,
  type BookInput,
  type BookLeaf,
} from '@katanaview/ledger'
import { PanelHostContext, usePanelHost, type PanelHost } from '../../src/panels/kit/host'
import { usePositionBookInput } from '../../src/panels/ledger-tables/use-book-input'

function simulatedMargin(account: Account, balance: string | null, input: BookInput, held: BookLeaf[]) {
  if (account.source !== 'paper' || account.venue || balance === null) return null
  const active = input.liveOrders.filter((order) => !exitLegOf(order))
  const instruments = new Map<string, MarginInstrumentIn>()
  for (const ref of new Set([...held, ...active].map((p) => p.instrument))) {
    const spec = input.specs.get(ref)
    if (spec?.kind !== 'linear' || spec.quote !== account.currency) return null
    const rules = defaultMarginRules(ref)
    const setting = account.margin?.find((item) => item.instrument === ref)
    instruments.set(ref, {
      ref,
      contractSize: spec.contractSize,
      mode: setting?.mode ?? rules.defaultMode,
      leverage: Math.min(setting?.leverage ?? rules.defaultLeverage, rules.maxLeverage),
      brackets: rules.brackets,
      mark: lastPriceOf(input.prices, input.ownQuote, account.id, ref),
    })
  }
  const positions = []
  for (const p of held) {
    if (p.avgPrice === null || p.leg !== 'net') return null
    positions.push({ ref: p.instrument, qty: p.qty, entry: p.avgPrice })
  }
  return accountMargin({
    balance,
    instruments,
    positions,
    orders: active.map((o) => ({
      ref: o.instrument,
      side: o.side,
      qty: canon(dec(o.qty).minus(dec(o.filledQty))),
      price: o.price ?? o.stopPrice,
    })),
  })
}

export function BoardMargin({ children }: { children: ReactNode }) {
  const host = usePanelHost()
  const input = usePositionBookInput()
  const value = useMemo<PanelHost>(() => {
    const account: PanelHost['execution']['margin']['account'] = async (id) => {
      const selected = input.accounts.find((a) => a.id === id)
      const balance = host.ledger.derive().summary(id)?.balance ?? null
      if (!selected) return { ok: true, account: null }
      const mine = {
        ...input,
        accounts: [selected],
        positions: input.positions.filter((p) => p.accountId === id),
        liveOrders: input.liveOrders.filter((o) => o.accountId === id),
      }
      const result = simulatedMargin(
        selected,
        balance,
        mine,
        bookLeaves(mine).filter((p) => p.held),
      )
      if (!result) return { ok: true, account: null }
      const sum = (key: 'maintenanceMargin' | 'unrealized') =>
        result.positions.some((p) => p[key] == null)
          ? null
          : canon(result.positions.reduce((acc, p) => acc.plus(p[key]!), dec('0')))
      return {
        ok: true,
        account: {
          ...result,
          accountId: id,
          currency: selected.currency,
          maintenance: sum('maintenanceMargin'),
          unrealized: sum('unrealized'),
          fundsKnown: balance !== null,
        },
      }
    }
    return { ...host, execution: { ...host.execution, margin: { ...host.execution.margin, account } } }
  }, [host, input])
  return <PanelHostContext value={value}>{children}</PanelHostContext>
}
