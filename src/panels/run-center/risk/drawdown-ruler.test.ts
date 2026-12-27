// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import type { EngineInstance, EngineOrder, EnginePosition, EngineSnapshot } from '@katanaview/market/wire/engine'
import { describe, expect, it } from 'vite-plus/test'
import { drawdownRulers as rulersAt, moveFor, usedAfter } from './drawdown-ruler'

const NOW = 10_000
const drawdownRulers = (view: EngineSnapshot, budgets: Record<string, EngineBudgetState>) =>
  rulersAt(view, budgets, NOW)

const instance = (id: string, patch: Partial<EngineInstance> = {}): EngineInstance => ({
  id,
  catalogId: 'trend',
  catalogVersion: '1',
  account: 'OKX-001',
  symbols: ['BTC-USDT-SWAP.OKX'],
  params: {},
  state: 'running',
  fillsToday: null,
  pnlToday: null,
  drawdown: null,
  ...patch,
})
const drawdown = (stop: string | null, peakPnl: string | null, pnl: string | null, tripped = false) => ({
  stop,
  currency: 'USDT',
  peakPnl,
  pnl,
  tripped,
  reason: tripped ? '回撤碰线' : pnl === null ? '没有报价' : null,
})
/** 2 张、乘数 0.01：开仓 60000，成本 1200；浮盈 40，现值 1240（多）。 */
const position = (strategyId: string, patch: Partial<EnginePosition> = {}): EnginePosition => ({
  instrumentId: 'BTC-USDT-SWAP.OKX',
  strategyId,
  positionSide: 'LONG',
  quantity: '2',
  avgPxOpen: '60000',
  realizedPnl: '0',
  unrealizedPnl: '40',
  priceTs: 1000,
  tsOpened: 1,
  ...patch,
})
const snapshot = (instances: EngineInstance[], positions: EnginePosition[] = []): EngineSnapshot => ({
  engine: { node: 'n', exec: 'sandbox', venue: 'OKX', state: 'running', halted: null, ts: 1 },
  account: { accountId: 'OKX-001', balances: [] },
  strategies: [],
  catalog: [],
  instances,
  instruments: [{ instrumentId: 'BTC-USDT-SWAP.OKX', multiplier: '0.01', priceIncrement: '0.1', sizeIncrement: '1' }],
  orders: [],
  fills: [],
  fillsTotal: null,
  fillsTruncated: false,
  positions,
  interventions: null,
})
const budget = (patch: Partial<EngineBudgetState>): EngineBudgetState => ({
  budget: null,
  pending: null,
  drawdown: null,
  riskPaused: null,
  unpriced: [],
  ...patch,
})

describe('回撤尺', () => {
  it('差多少钱、占线多少、价格再走多少会碰线', () => {
    const [ruler] = drawdownRulers(
      snapshot([instance('a', { drawdown: drawdown('100', '50', '-12') })], [position('a')]),
      {},
    )
    expect(ruler).toMatchObject({ state: 'line', line: { by: 'engine', stop: '100', used: '62', remaining: '38' } })
    expect(ruler.exposure).toBeCloseTo(1240)
    // 多头：再跌 38 / 1240。
    expect(ruler.breachPct).toBeCloseTo((-38 / 1240) * 100)
    expect(ruler.legs[0].price).toBeCloseTo(62000)
  })

  it('空头反着来，多空对冲按净额', () => {
    const short = position('a', { positionSide: 'SHORT', unrealizedPnl: '-40' })
    const [ruler] = drawdownRulers(snapshot([instance('a', { drawdown: drawdown('100', '0', '-40') })], [short]), {})
    expect(ruler.exposure).toBeCloseTo(-1240)
    expect(ruler.breachPct).toBeCloseTo((60 / 1240) * 100)
  })

  it('先碰线的排前面，已碰线的最前，没设线的最后', () => {
    const rows = drawdownRulers(
      snapshot(
        [
          instance('none'),
          instance('far', { drawdown: drawdown('500', '0', '0') }),
          instance('blind', { drawdown: drawdown('100', '0', null) }),
          instance('near', { drawdown: drawdown('100', '0', '-90') }),
          instance('hit', { drawdown: drawdown('100', '0', '-101', true) }),
          instance('flat', { drawdown: drawdown('100', '0', '-10') }),
        ],
        [position('far'), position('near')],
      ),
      {},
    )
    expect(rows.map((row) => [row.id, row.state])).toEqual([
      ['hit', 'tripped'],
      ['near', 'line'],
      ['far', 'line'],
      ['flat', 'line'],
      ['blind', 'unknown'],
      ['none', 'no-line'],
    ])
    expect(rows[3]).toMatchObject({ exposure: 0, breachPct: null })
    expect(rows[4].why).toBe('没有报价')
  })

  it('引擎和面板各有一条线：画先到的那条，另一条也留着', () => {
    const [ruler] = drawdownRulers(snapshot([instance('a', { drawdown: drawdown('100', '0', '-10') })]), {
      a: budget({ budget: { drawdownStop: '30' }, drawdown: '20' }),
    })
    expect(ruler.line).toMatchObject({ by: 'panel', stop: '30', remaining: '10' })
    expect(ruler.other).toMatchObject({ by: 'engine', remaining: '90' })
  })

  it('面板的线已经停过、还没量过、缺价', () => {
    const rulers = drawdownRulers(snapshot([instance('a'), instance('b'), instance('c')]), {
      a: budget({ budget: { drawdownStop: '30' }, drawdown: '31', riskPaused: { at: 1, drawdown: '31', line: '30' } }),
      b: budget({ budget: { drawdownStop: '30' } }),
      c: budget({ budget: { drawdownStop: '30' }, drawdown: '3', unpriced: ['BTC-USDT-SWAP.OKX'] }),
    })
    expect(rulers.map((row) => [row.id, row.state])).toEqual([
      ['a', 'tripped'],
      ['c', 'line'],
      ['b', 'unknown'],
    ])
    expect(rulers[1].unpriced).toEqual(['BTC-USDT-SWAP.OKX'])
  })

  it('有仓没价、不是 U 本位：说不出再走多少，不当成 0', () => {
    const line = { drawdown: drawdown('100', '0', '-10') }
    const [noPrice] = drawdownRulers(snapshot([instance('a', line)], [position('a', { unrealizedPnl: null })]), {})
    expect(noPrice).toMatchObject({ exposure: null, breachPct: null })
    const coin = position('a', { instrumentId: 'BTC-USD-SWAP.OKX' })
    expect(drawdownRulers(snapshot([instance('a', line)], [coin]), {})[0].exposure).toBeNull()
  })

  it('多头跌到 0 也碰不到线时不给百分比', () => {
    const [ruler] = drawdownRulers(
      snapshot([instance('a', { drawdown: drawdown('5000', '0', '0') })], [position('a')]),
      {},
    )
    expect(ruler.breachPct).toBeNull()
    expect(ruler.unreachable).toBe(true)
  })

  it('推演：同一个涨跌幅算回撤，拖到某个回撤反推涨跌幅', () => {
    const [ruler] = drawdownRulers(
      snapshot([instance('a', { drawdown: drawdown('100', '0', '-10') })], [position('a')]),
      {},
    )
    expect(usedAfter(ruler, -5)).toBeCloseTo(10 + 62)
    expect(usedAfter(ruler, 5)).toBe(0)
    expect(moveFor(ruler, 72)).toBeCloseTo(-5)
  })

  it('叫停被拒、实例还在跑：不算已经停住', () => {
    const risk = {
      a: budget({ budget: { drawdownStop: '10' }, drawdown: '12', riskPaused: { at: 1, drawdown: '12', line: '10' } }),
    }
    expect(drawdownRulers(snapshot([instance('a')]), risk)[0]).toMatchObject({ state: 'tripped', halted: false })
    expect(drawdownRulers(snapshot([instance('a', { state: 'paused' })]), risk)[0].halted).toBe(true)
  })

  it('止损只认场上挂着的单，计划里的止损价不算', () => {
    const plan = {
      strategyId: 'a',
      instrumentId: 'BTC-USDT-SWAP.OKX',
      stopPrice: '95',
      stopDistancePct: '5',
      placesStop: false,
    } as EngineSnapshot['strategies'][number]
    const base = { ...snapshot([instance('a')], [position('a')]), strategies: [plan] }
    expect(drawdownRulers(base, {})[0].legs[0].stop).toBeNull()
    const order = {
      strategyId: 'a',
      instrumentId: 'BTC-USDT-SWAP.OKX',
      role: 'stop',
      orderSide: 'SELL',
      orderStatus: 'ACCEPTED',
      triggerPrice: '95.0',
      price: null,
    } as EngineOrder
    expect(drawdownRulers({ ...base, orders: [order] }, {})[0].legs[0].stop).toEqual({
      price: '95.0',
      distancePct: '5',
      confirmed: true,
    })
    // 挪过的单跟计划价不一样：引擎给的距离不是它的。
    expect(drawdownRulers({ ...base, orders: [{ ...order, triggerPrice: '97' }] }, {})[0].legs[0].stop).toEqual({
      price: '97',
      distancePct: null,
      confirmed: true,
    })
    expect(drawdownRulers({ ...base, orders: [{ ...order, orderStatus: 'CANCELED' }] }, {})[0].legs[0].stop).toBeNull()
    // 只是发出去了、交易所还没接单。
    const sent = { ...order, orderStatus: 'SUBMITTED', venueOrderId: null }
    const stopOf = (...orders: EngineOrder[]) => drawdownRulers({ ...base, orders }, {})[0].legs[0].stop
    expect(stopOf(sent)?.confirmed).toBe(false)
    expect(stopOf({ ...sent, venueOrderId: '1' })?.confirmed).toBe(true)
    // 两张里有一张接了：认接了的那张。
    expect(stopOf(sent, { ...order, triggerPrice: '94' })).toMatchObject({ price: '94', confirmed: true })
  })

  it('老引擎不带价的时间、浮盈是品种合计：不算', () => {
    const line = { drawdown: drawdown('10', '0', '0') }
    const old = (id: string) => {
      const { priceTs: _, ...row } = position(id, { quantity: '1', avgPxOpen: '100', unrealizedPnl: '20' })
      return row
    }
    const [ruler] = drawdownRulers(snapshot([instance('a', line), instance('b', line)], [old('a'), old('b')]), {})
    expect(ruler).toMatchObject({ exposure: null, breachPct: null })
    expect(ruler.legs[0].price).toBeNull()
  })

  it('价过期一小时：不算、不排在新鲜的前面，说得出过期多久', () => {
    const near = instance('old', { drawdown: drawdown('100', '0', '-99') })
    const far = instance('new', { drawdown: drawdown('500', '0', '0') })
    const rows = drawdownRulers(
      snapshot([near, far], [position('old', { priceTs: NOW - 3_600_000 }), position('new')]),
      {},
    )
    expect(rows.map((row) => row.id)).toEqual(['new', 'old'])
    expect(rows[1]).toMatchObject({ staleFor: 3_600_000, exposure: null, breachPct: null })
  })
})
