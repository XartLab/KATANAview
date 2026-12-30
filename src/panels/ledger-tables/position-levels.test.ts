// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { expect, it } from 'vite-plus/test'
import { BRACKET_TAG, PROTECTION_TAG, legComment, type Order } from '@katanaview/ledger'
import { BTC_PERP } from '@katanaview/ledger/testing'
import { draftFrom } from './position-protect'
import {
  distanceOf,
  fromPercent,
  exitCover,
  levelSnapshot,
  percentage,
  planLevels,
  priceFrom,
  projectedExit,
  resetTexts,
  splitLevels,
} from './position-levels'

const request = { accountId: 'paper', instrument: BTC_PERP.ref }
const spec = { ...BTC_PERP, allowShort: true, rev: 1, deletedAt: null }
const first = { qty: '0.01', takeProfit: '120', stopLoss: '105' }
const second = { ...first, takeProfit: '130' }
const snapshot = levelSnapshot([], request, '0.02')

it('同一止损价可对应不同档位，方向按最新价判断，盈亏按成本和开平手续费估算', () => {
  const planned = planLevels([first, second], snapshot, spec, '110')
  expect(planned).toMatchObject({ used: '0.02', remaining: '0', error: null })
  expect(planned.change).toEqual({ levels: [first, second], positionQty: '0.02', expectedExits: [] })
  expect(planLevels([first, second], { ...snapshot, levels: [first, second] }, spec, '110').unchanged).toBe(true)
  expect(planLevels([first], { ...snapshot, levels: [first, second] }, spec, '110').unchanged).toBe(false)
  expect(projectedExit(first, '105', '0.02', '100', spec, '0.001')).toBe('+0.05 USDT')
  expect(projectedExit({ qty: '1' }, '105', '-2', '100', spec, '0.001')).toBe('-5.21 USDT')
  expect(planLevels([first], snapshot, spec, '105').error).toContain('最新价')
  const short = { ...snapshot, positionQty: '-0.02' }
  expect(planLevels([{ ...first, takeProfit: '90', stopLoss: '100' }], short, spec, '95')).toMatchObject({
    error: null,
    remaining: '0.01',
    change: { positionQty: '-0.02' },
  })
  expect(planLevels([first], short, spec, '110').error).toContain('最新价')
})

it('浮亏时多头止盈在最新价与成本之间，预估扣除本档开平手续费', () => {
  const level = { qty: '0.001', takeProfit: '45591.1', stopLoss: '45585.1' }
  expect(planLevels([level], levelSnapshot([], request, '0.002'), spec, '45589.1').error).toBeNull()
  expect(projectedExit(level, level.takeProfit, '0.002', '45624.9', spec, '0.001')).toBe('-0.13 USDT')
  expect(projectedExit(level, '45592', '0.002', '45624.9', spec, '0.001')).toBe('-0.12 USDT')
})

it('按比例向下对齐数量步长；拆成两档时保留原仓位止损，第二档自行填止盈', () => {
  const draft = draftFrom({ takeProfit: '120', stopLoss: '105' })
  expect(splitLevels(draft, '-0.021', '0.001')).toEqual([first, { qty: '0.011', takeProfit: '', stopLoss: '105' }])
  expect(fromPercent('33.33', '-0.02', '0.001')).toBe('0.006')
  expect(percentage('0.006', '-0.02')).toBe('30')
  expect(percentage('0.02', '-0.02')).toBe('100')
  expect(fromPercent('110', '0.02', '0.001')).toBe('')
  expect(planLevels([{ ...first, percent: '50' }], snapshot, spec, '110').change.levels).toEqual([first])
})

it('无报价、缺腿、超量、步长不符或超过四档均不得提交', () => {
  expect(planLevels([first], snapshot, spec, null).error).toContain('最新价')
  expect(planLevels([{ ...first, takeProfit: '', stopLoss: '' }], snapshot, spec, '110').error).toContain('至少')
  expect(planLevels([{ ...first, stopLoss: 'x' }], snapshot, spec, '110').error).toContain('正数')
  expect(planLevels([{ ...first, takeProfit: '', stopLoss: '111' }], snapshot, spec, '110').error).toContain('最新价')
  expect(planLevels([first, second, first], snapshot, spec, '110').error).toContain('超过')
  expect(planLevels([{ ...first, qty: '0.0001' }], snapshot, spec, '110').error).toContain('数量')
  expect(planLevels([{ ...first, stopLoss: '105.01' }], snapshot, spec, '110').error).toContain('最小价位')
  const four = [first, second, first, second].map((row) => ({ ...row, qty: '0.005' }))
  expect(planLevels(four, snapshot, spec, '110').error).toBeNull()
  expect(planLevels([...four, first], snapshot, spec, '110').error).toContain('4')
})

it('按 OCO 根单及已结束入场单重开，快照排除其他账户、未成交和仍在途的部分成交父单附件', () => {
  const leg = (id: string, patch: Partial<Order> = {}) =>
    ({
      ...request,
      id,
      rev: 2,
      side: 'sell',
      type: 'limit',
      price: '120',
      state: 'working',
      comment: legComment(PROTECTION_TAG, 'takeProfit'),
      qty: '0.01',
      filledQty: '0',
      exchangeOrderId: null,
      ...patch,
    }) as Order
  const bracket = (id: string, parentId: string, patch: Partial<Order> = {}) =>
    leg(id, {
      exchangeOrderId: 'bracket:' + parentId,
      parentId,
      comment: legComment(BRACKET_TAG, 'takeProfit'),
      price: '130',
      ...patch,
    })
  const orders = [
    leg('root'),
    leg('sl', {
      exchangeOrderId: 'oco:root',
      type: 'stop',
      stopPrice: '105',
      comment: legComment(PROTECTION_TAG, 'stopLoss'),
    }),
    leg('entry', { side: 'buy', state: 'filled', filledQty: '0.01', comment: '' }),
    bracket('tp2', 'entry'),
    bracket('sl2', 'entry', { type: 'stop', stopPrice: '105', comment: legComment(BRACKET_TAG, 'stopLoss') }),
    leg('pending', { side: 'buy', comment: '' }),
    bracket('waiting', 'pending'),
    leg('partial', { side: 'buy', state: 'partial', filledQty: '0.001', comment: '' }),
    bracket('pendingExit', 'partial'),
    leg('other', { accountId: 'other' }),
    leg('wrong', { side: 'buy' }),
    leg('ended', { state: 'canceled' }),
  ]
  expect(levelSnapshot(orders, request, '0.02')).toEqual({
    levels: [first, second],
    positionQty: '0.02',
    expectedExits: ['root', 'sl', 'tp2', 'sl2'].map((id) => ({ id, rev: 2 })),
  })
})

it('一档只设止损或只设止盈（ATAS 每档各自勾选）：另一边不发', () => {
  const plan = planLevels(
    [
      { ...first, takeProfit: '' },
      { ...second, stopLoss: '' },
    ],
    snapshot,
    spec,
    '110',
  )
  expect(plan.error).toBeNull()
  expect(plan.change.levels).toEqual([
    { qty: '0.01', stopLoss: '105' },
    { qty: '0.01', takeProfit: '130' },
  ])
})

it('跳数、百分比与价格互换：止盈往赚钱方向为正，止损往亏钱方向为正', () => {
  expect(priceFrom('takeProfit', '10', 'ticks', '100', true, '0.1')).toBe('101')
  expect(priceFrom('stopLoss', '10', 'ticks', '100', true, '0.1')).toBe('99')
  expect(priceFrom('stopLoss', '10', 'ticks', '100', false, '0.1')).toBe('101')
  expect(priceFrom('takeProfit', '2', 'percent', '100', false, '0.1')).toBe('98')
  expect(priceFrom('takeProfit', '2', 'percent', null, false, '0.1')).toBe('')
  expect(distanceOf('stopLoss', '99', 'ticks', '100', true, '0.1')).toBe('10')
  expect(distanceOf('stopLoss', '101', 'percent', '100', false, '0.1')).toBe('1')
  expect(distanceOf('stopLoss', '', 'ticks', '100', true, '0.1')).toBe('')
})

it.each([
  ['stopLoss', '50.5', '止损'],
  ['stopLoss', '', '止损'],
  ['takeProfit', '50.5', '止盈'],
] as const)('勾着 %s 但填的「%s」没有价：报错不发，换单位后仍勾着', (leg, text, name) => {
  const row = { ...first, [leg]: priceFrom(leg, text, 'ticks', '100', true, spec.tickSize), text: { [leg]: text } }
  expect(row[leg]).toBe('')
  expect(planLevels([row], snapshot, spec, '110').error).toContain(name)
  const switched = resetTexts(row)
  expect(switched.text).toEqual({ [leg]: '' })
  expect(planLevels([switched], snapshot, spec, '110').error).toContain(name)
  // 取消勾选才是不要这一边
  expect(planLevels([{ ...row, text: undefined }], snapshot, spec, '110').error).toBeNull()
})

it('护住多少：加仓没跟上、多空、两边不一样、入场单只成交一部分，都按真会卖出的量算', () => {
  const at = { accountId: 'a', instrument: BTC_PERP.ref, leg: 'net' as const, qty: '1' }
  let next = 0
  const order = (patch: Partial<Order>) =>
    ({
      ...at,
      id: `o${++next}`,
      side: 'sell',
      type: 'limit',
      state: 'working',
      comment: '',
      filledQty: '0',
      exchangeOrderId: null,
      ...patch,
    }) as Order
  const exit = (leg: 'takeProfit' | 'stopLoss', qty: string, patch: Partial<Order> = {}) =>
    order({ qty, comment: legComment(PROTECTION_TAG, leg), ...patch })
  const count = (orders: Order[], qty: string) => exitCover(orders, at, qty).levels
  const cover = (orders: Order[], qty: string) => {
    const { levels: _, ...rest } = exitCover(orders, at, qty)
    return rest
  }
  const tp = (qty: string, patch?: Partial<Order>) => exit('takeProfit', qty, patch)
  const sl = (qty: string, patch?: Partial<Order>) => exit('stopLoss', qty, patch)

  expect(cover([], '1')).toEqual({ stopLoss: null, takeProfit: null, short: false })
  expect(cover([tp('0.5'), sl('0.5')], '1')).toEqual({ stopLoss: '0.5', takeProfit: '0.5', short: true })
  expect(cover([sl('0.5', { side: 'buy' })], '-1')).toEqual({ stopLoss: '0.5', takeProfit: null, short: true })
  expect(cover([sl('0.4'), tp('0.2')], '1')).toEqual({ stopLoss: '0.4', takeProfit: '0.2', short: true })
  expect(cover([sl('0.4'), sl('0.6')], '1')).toEqual({ stopLoss: '1', takeProfit: null, short: false })
  expect(cover([sl('1', { state: 'partial', filledQty: '0.3' })], '1').stopLoss).toBe('0.7')

  const entry = (filledQty: string) => order({ id: 'entry', side: 'buy', state: 'partial', qty: '2', filledQty })
  const attached = sl('2', {
    exchangeOrderId: 'bracket:entry',
    parentId: 'entry',
    comment: legComment(BRACKET_TAG, 'stopLoss'),
  })
  // 原有 1 没保护，加仓 2 先成交 0.5：止损只会卖出 0.5
  expect(cover([entry('0.5'), attached], '1.5')).toEqual({ stopLoss: '0.5', takeProfit: null, short: true })
  // 原有 1 已全额保护：合起来正好护住 1.5，不误报
  expect(cover([sl('1'), entry('0.5'), attached], '1.5')).toEqual({ stopLoss: '1.5', takeProfit: null, short: false })
  expect(cover([entry('0'), attached], '1').stopLoss).toBeNull()
  // 带的止盈已经把成交的 0.5 卖掉：止损再触发也没有可卖的
  const sold = tp('2', {
    state: 'partial',
    filledQty: '0.5',
    exchangeOrderId: 'bracket:entry',
    parentId: 'entry',
    comment: legComment(BRACKET_TAG, 'takeProfit'),
  })
  expect(cover([entry('0.5'), attached, sold], '1')).toEqual({ stopLoss: null, takeProfit: null, short: false })
  // 档数跟护住数量数的是同一批单：部分成交的入场单带的一组也算一档，卖完的不算
  const pair = [tp('1', { id: 'root' }), sl('1', { exchangeOrderId: 'oco:root' })]
  const second = [attached, { ...sold, filledQty: '0' }]
  expect(count(pair, '1')).toBe(1)
  expect(count([...pair, entry('0.5'), ...second], '1.5')).toBe(2)
  expect(count([...pair, entry('0'), ...second], '1')).toBe(1)
  expect(count([...pair, entry('0.5'), attached, sold], '1')).toBe(1)
  // 减仓以后止损单比仓位大：只算到整个仓位
  expect(cover([tp('0.5'), sl('0.5'), sl('1.5')], '1.5')).toEqual({ stopLoss: '1.5', takeProfit: '0.5', short: true })
})
