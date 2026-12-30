// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { expect, it } from 'vite-plus/test'
import { computeTicketLeg, stopConfirmation, type TicketLegContext } from './ticket-leg'

const ctx: TicketLegContext = {
  account: {
    id: 'a',
    name: 'OKX',
    source: 'sim',
    currency: 'USDT',
    positionMode: 'netting',
    costMethod: 'fifo',
    external: { provider: 'okx', ref: 'okx:1:demo' },
    archivedAt: null,
    createdAt: 0,
    rev: 0,
    deletedAt: null,
  },
  instrument: 'BTCUSDT-PERP.OKX',
  type: 'limit',
  tif: 'GTC',
  last: '51000',
  tick: '0.5',
  book: null,
  bbo: null,
  prices: { price: '50000', stopPrice: '', takeProfit: '', stopLoss: '49900' },
  byTicks: {},
  triggers: { takeProfit: 'last', stopLoss: 'last' },
  triggerTypes: ['last'],
  exitsOk: true,
  exitsOn: true,
  autoStop: { trailing: { unit: 'percent', distance: '5', step: '1' } },
  closing: false,
  reducing: false,
  margin: true,
  contractSize: '1',
  faceValue: '0.01',
  contractIsRequestUnit: false,
  qtyStep: '0.01',
  qtyPlaces: 2,
  leverage: 1,
  held: null,
  otherBookCount: 0,
  typed: '10',
  closeTyped: '',
  refill: false,
  fallbackQty: '1',
  unit: 'risk',
  closeUnit: 'base',
}

it('移动止损从固定止损价起步，按风险反算数量只看固定价', () => {
  const leg = computeTicketLeg(ctx, 'buy')
  expect(leg.qty).toBe('0.1')
  expect(leg.plan.risk?.toFixed()).toBe('10')
  expect(stopConfirmation(leg, String)).toBe('止损 49900 · 移动止损 5%')
  expect(leg.request).toMatchObject({ stopLoss: '49900', autoStop: ctx.autoStop })

  const short = {
    ...ctx,
    prices: { ...ctx.prices, stopLoss: '50400' },
    autoStop: { trailing: { unit: 'ticks' as const, distance: '400', step: '1' } },
  }
  expect(computeTicketLeg(short, 'sell').qty).toBe('0.02')
  expect(stopConfirmation(computeTicketLeg(short, 'sell'), String)).toBe('止损 50400 · 移动止损 400 跳')
})
