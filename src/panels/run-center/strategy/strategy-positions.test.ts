// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { EnginePosition } from '@katanaview/market/wire/engine'
import { strategyPositionRows } from './strategy-positions'

const holding = (strategyId: string, overrides: Partial<EnginePosition> = {}): EnginePosition => ({
  instrumentId: '600000.XSHG',
  strategyId,
  positionSide: 'LONG',
  quantity: '200',
  avgPxOpen: '10.12',
  realizedPnl: '0',
  unrealizedPnl: '22.4',
  priceTs: 100,
  tsOpened: 90,
  ...overrides,
})
const source = (id: string, ...positions: EnginePosition[]) => ({
  id,
  account: 'shared',
  ledgerAccountId: 'A',
  engine: 'SIM1',
  positions,
})

it('同一账户持有同一只股票，按实例保留成本、数量和两种持仓盈亏', () => {
  const rows = strategyPositionRows([
    source('alpha', holding('alpha')),
    source('beta', holding('beta', { quantity: '100', avgPxOpen: '12', realizedPnl: '4', unrealizedPnl: '-8' })),
  ])
  expect(rows).toMatchObject([
    {
      strategy: 'alpha',
      quantity: '200',
      shares: true,
      cost: '10.12',
      currency: 'CNY',
      unrealized: '22.4',
      realized: '0',
    },
    { strategy: 'beta', quantity: '100', shares: true, cost: '12', currency: 'CNY', unrealized: '-8', realized: '4' },
  ])
})

it('同品种旧引擎只给合计，不能把同一份浮盈写给两个实例', () => {
  const legacy = (id: string) => {
    const { priceTs: _, ...position } = holding(id)
    return source(id, position)
  }
  const rows = strategyPositionRows([legacy('alpha'), legacy('beta')])
  expect(rows).toHaveLength(2)
  expect(rows.every((row) => row.aggregateOnly && row.unrealized === null && row.realized === '0')).toBe(true)
})

it('读取目录和已格式化数量，不再乘一次合约乘数，空头方向独立保留', () => {
  const ref = 'BTCUSDT-PERP.TEST'
  const item = { ref, category: 'crypto', product: 'perp', base: 'BTC', quote: 'USDT' } as const
  const size = { text: '0.1 BTC', hint: '1 张' }
  const [row] = strategyPositionRows(
    [
      {
        ...source('alpha', holding('alpha', { instrumentId: ref, quantity: '0.1', positionSide: 'SHORT' })),
        positionSizes: new Map([[ref + '|SHORT', size]]),
      },
    ],
    new Map([[ref, item]]),
  )
  expect(row).toMatchObject({ size, side: 'SHORT', quote: 'USDT', currency: 'USDT', quantity: '0.1' })
})

it('反向合约价格计价与盈亏结算分开，未知品种不猜币种，过滤空仓和归属不符的行', () => {
  const rows = strategyPositionRows([
    source(
      'alpha',
      holding('alpha', { instrumentId: 'BTC-USD-SWAP.OKX' }),
      holding('alpha', { instrumentId: 'UNKNOWN', avgPxOpen: null, unrealizedPnl: null, realizedPnl: null }),
      holding('alpha', { quantity: '0.000' }),
      holding('alpha', { positionSide: 'FLAT' }),
      holding('external'),
    ),
  ])
  expect(rows).toHaveLength(2)
  expect(rows.find((row) => row.instrument === 'BTC-USD-SWAP.OKX')).toMatchObject({ quote: 'USD', currency: 'BTC' })
  expect(rows.find((row) => row.instrument === 'UNKNOWN')).toMatchObject({
    currency: null,
    cost: null,
    unrealized: null,
    realized: null,
  })
})
