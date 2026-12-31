// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import type { vi } from 'vite-plus/test'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { usePanelTrading, type PanelTrading } from './use-panel-trading'
export function tradeRig(
  spies: Pick<typeof vi, 'fn'>,
  locked = false,
  exitTemplate = 'builtin-scalp-10-5',
  confirmAbove = '',
  source = 'paper',
  symbol = 'okx:BTCUSDT.P',
  /** 另有一个连着的实盘账户，而选中的这个断线了。 */
  offline = false,
  /** 另加一张卖出止损和它护着的多仓。 */
  guarded = false,
) {
  const account = {
    id: 'paper',
    name: 'paper',
    source,
    paper: { market: 'crypto' },
    external: { provider: 'okx', ref: 'okx:1:demo' },
  }
  const others = offline ? [{ id: 'live', name: 'live', source: 'live' }] : []
  const orders = [
    {
      id: 'a',
      instrument: symbol,
      accountId: account.id,
      type: 'limit',
      price: '99',
      side: 'buy',
      qty: '3',
      filledQty: '1',
      state: 'working',
    },
  ]
  if (guarded)
    orders.push({ ...orders[0]!, id: 'sl', type: 'stop', price: '', side: 'sell', filledQty: '0', state: 'working' })
  const query = ({ kind }: { kind: string }) =>
    kind === 'accounts' ? [...others, account] : kind === 'orders' ? orders : []
  const ok = async () => ({ ok: true })
  const execution = {
    store: createStore({ version: 1, locked, connected: true }),
    positions: () => (guarded ? [{ instrument: symbol, qty: '2' }] : []),
    cancelAll: spies.fn(ok),
    tradable: (item: { id: string }) => !offline || item.id !== account.id,
    canAmend: () => true,
    check: spies.fn(ok),
    place: spies.fn(ok),
    amend: spies.fn(ok),
    cancel: spies.fn(ok),
  }
  const host = {
    execution,
    ledger: { store: createStore({ version: 1, status: 'ready' }), query, queryAll: query },
    store: createStore({ prefs: { tradeAccount: account.id, confirmAbove, connections: [] } }),
  } as unknown as PanelHost
  let trading!: PanelTrading
  function Probe() {
    trading = usePanelTrading(
      { instance: { id: 'test' }, settings: { exitTemplate } } as unknown as PanelContext,
      symbol,
      { tickSize: 1, minQty: 2, base: 'BTC' },
      200,
    )
    return null
  }
  renderToStaticMarkup(
    <PanelHostContext value={host}>
      <Probe />
    </PanelHostContext>,
  )
  return { trading, execution, base: { account: 'paper', instrument: symbol, qty: '2' } }
}
