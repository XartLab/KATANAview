// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { useDomTrading, type DomTrading } from './use-dom-trading'

beforeAll(() => activateLocale('zh-CN'))

/** 没有持仓的模拟盘账户在盘口上的点价与市价；check 是网关预检。 */
function domOn(market: 'ashare' | 'crypto') {
  const account = { id: 'a1', name: '模拟', source: 'paper', paper: { market } }
  const check = vi.fn(async () => ({ ok: false, code: 'position', message: '网关拒' }))
  const query = (request: { kind: string }) => (request.kind === 'accounts' ? [account] : [])
  const host = {
    ledger: { store: createStore({ version: 1, status: 'ready' }), query, queryAll: query },
    store: createStore({ prefs: { tradeAccount: 'a1', connections: [] } }),
    execution: {
      store: createStore({ version: 1, locked: false, connected: true }),
      tradable: () => true,
      positions: () => [],
      check,
    },
  } as unknown as PanelHost
  let trading!: DomTrading
  function Probe() {
    trading = useDomTrading(
      { instance: { id: 'dom-1' } } as unknown as PanelContext,
      '605990.XSHG',
      { tickSize: 0.01, minQty: 100, qtyStep: 100, base: '' },
      10,
    )
    return null
  }
  renderToStaticMarkup(
    <PanelHostContext value={host}>
      <Probe />
    </PanelHostContext>,
  )
  const click = (column: 'bids' | 'asks', ticks: number) =>
    trading.act({ type: 'place', column, ticks, bidTicks: 1000, askTicks: 1001 } as never)
  return { check, trading, click }
}

describe('盘口卖出：A 股没有可卖的股', () => {
  it('点卖盘列和市价卖出都不送网关预检', () => {
    const { check, trading, click } = domOn('ashare')
    click('asks', 1005)
    trading.market('sell')
    expect(check).not.toHaveBeenCalled()
  })

  it('点价买入照常送预检', () => {
    const { check, click } = domOn('ashare')
    click('bids', 995)
    expect(check).toHaveBeenCalledOnce()
  })

  it('别的账户点价卖出不受影响', () => {
    const { check, click } = domOn('crypto')
    click('asks', 1005)
    expect(check).toHaveBeenCalledOnce()
  })
})
