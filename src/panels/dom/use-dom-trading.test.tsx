// SPDX-License-Identifier: AGPL-3.0-only
import { DEFAULT_EXIT_TEMPLATES, EXIT_TEMPLATES_STORAGE_KEY } from '../ledger-tables/exit-templates'
import { exitOptions } from '../ledger-tables/panel-exits'
import { tradeRig } from '../ledger-tables/panel-trading-fixture'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { usePanelTrading, type PanelTrading } from '../ledger-tables/use-panel-trading'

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
  let trading!: PanelTrading
  function Probe() {
    trading = usePanelTrading(
      { settings: {}, instance: { id: 'dom-1' } } as unknown as PanelContext,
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
it('市价按最新价换算百分比，并在预检后重新检查锁', async () => {
  const { trading, execution, base } = tradeRig(vi, false, 'builtin-swing-2-1')
  trading.market('sell')
  await Promise.resolve()
  expect(execution.place).toHaveBeenCalledWith({
    ...base,
    side: 'sell',
    type: 'market',
    stopLoss: '202',
    takeProfit: '196',
  })
  trading.market('buy')
  execution.store.setState((s) => ({ ...s, locked: true }))
  await Promise.resolve()
  expect(execution.place).toHaveBeenCalledOnce()
})
it('简单模板附自动止损，多级模板不出现在选择中，默认不带保护', async () => {
  const template = {
    ...DEFAULT_EXIT_TEMPLATES[0],
    id: 'auto',
    builtIn: false,
    autoStop: { trailing: { unit: 'money', distance: '10', step: '2' } },
  }
  vi.stubGlobal('localStorage', {
    getItem: (key: string) =>
      key === EXIT_TEMPLATES_STORAGE_KEY
        ? JSON.stringify([
            template,
            { ...template, id: 'levels', levels: [{ percent: '100', takeProfit: '5', stopLoss: '2' }] },
          ])
        : null,
    setItem: () => {},
  })
  try {
    expect(exitOptions().map(([id]) => id)).toContain('auto')
    expect(exitOptions().map(([id]) => id)).not.toContain('levels')
    const { trading, execution, base } = tradeRig(vi, false, 'auto')
    trading.market('buy')
    await Promise.resolve()
    expect(execution.place).toHaveBeenCalledWith({
      ...base,
      type: 'market',
      side: 'buy',
      stopLoss: '195',
      takeProfit: '210',
      autoStop: { trailing: { unit: 'ticks', distance: '5', step: '1' } },
    })
    const plain = tradeRig(vi, false, '')
    plain.trading.market('buy')
    await Promise.resolve()
    expect(plain.execution.place).toHaveBeenCalledWith({ ...base, type: 'market', side: 'buy' })
  } finally {
    vi.unstubAllGlobals()
  }
})
it('成交确认门槛拦截点价和改价，账户切换丢弃旧动作', async () => {
  const { execution, trading } = tradeRig(vi, false, '', '1')
  const action = { type: 'place' as const, seq: 1, ticks: 100, column: 'bids', bidTicks: 100, askTicks: 101 }
  trading.act({ ...action, account: 'old' })
  expect(execution.check).not.toHaveBeenCalled()
  trading.act(action)
  await Promise.resolve()
  expect(execution.check).toHaveBeenCalledOnce()
  expect(execution.place).not.toHaveBeenCalled()
  trading.act({ type: 'move', seq: 2, ids: ['a'], ticks: 98 })
  expect(execution.amend).not.toHaveBeenCalled()
})

it('实盘没设确认门槛时，点价和市价都先确认；模拟盘照旧直接下', async () => {
  const live = tradeRig(vi, false, '', '', 'live')
  live.trading.market('buy')
  await vi.waitFor(() => expect(live.execution.check).toHaveBeenCalledOnce())
  await Promise.resolve()
  expect(live.execution.place).not.toHaveBeenCalled()
  const paper = tradeRig(vi, false, '')
  paper.trading.market('buy')
  await vi.waitFor(() => expect(paper.execution.place).toHaveBeenCalledOnce())
})

it('公式品种只能看图：市价和点价都不送出', async () => {
  const { trading, execution } = tradeRig(vi, false, '', '', 'paper', 'BTCUSDT@OKX/ETHUSDT@OKX.FORMULA')
  expect(trading.placeable).toBe(false)
  trading.market('buy')
  await Promise.resolve()
  expect(execution.check).not.toHaveBeenCalled()
  expect(execution.place).not.toHaveBeenCalled()
})

it('选中的模拟账户断了、实盘还连着：点价和市价都不下，不改发到实盘', async () => {
  const { trading, execution } = tradeRig(vi, false, '', '100000', 'sim', 'okx:BTCUSDT.P', true)
  expect(trading.account).toBeNull()
  expect(trading.waiting?.id).toBe('paper')
  expect(trading.placeable).toBe(false)
  expect(trading.reason).toContain('已断开')
  expect(trading.choices.map((item) => item.id)).toEqual(['live'])
  trading.market('buy')
  trading.act({ type: 'place', seq: 1, ticks: 100, column: 'bids', bidTicks: 100, askTicks: 101 } as never)
  await Promise.resolve()
  expect(execution.check).not.toHaveBeenCalled()
  expect(execution.place).not.toHaveBeenCalled()
})
