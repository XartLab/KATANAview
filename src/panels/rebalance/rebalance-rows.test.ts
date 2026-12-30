// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { formatQty, signedQty } from '@katanaview/ledger'
import { CATALOG_ITEMS } from '../catalog'
import { isBuilt, specFor } from '../registry'
import type { Rebalance, RebalanceRow, RebalanceTrade } from '../ledger-tables/rebalance'
import { rebalanceColumns, rebalanceColumnSpecs } from './rebalance-columns'
import {
  CASH_ID,
  FOLD_ID,
  barScale,
  deskRows,
  driftText,
  sortRows,
  tradeText,
  type DeskView,
} from '../ledger-tables/rebalance-rows'
import { rebalanceSpec } from './spec'

const trade = (extra: Partial<RebalanceTrade> = {}): RebalanceTrade => ({
  side: 'sell',
  qty: '500',
  price: '246.8',
  value: '123400',
  rounded: true,
  lot: '100',
  capped: false,
  limit: null,
  limits: null,
  allocations: [{ accountId: 'a', code: 'A', name: '主', qty: '500', avail: '3000' }],
  unallocated: '0',
  fee: null,
  ...extra,
})
const row = (instrument: string, extra: Partial<RebalanceRow> = {}): RebalanceRow => ({
  instrument,
  state: 'ok',
  inTarget: true,
  price: '10',
  pricePlaces: 2,
  qtyPlaces: null,
  actual: '100',
  avail: '100',
  inflight: '0',
  flightOrders: 0,
  projected: '100',
  targetItem: '10',
  locked: false,
  target: '100',
  actualWeight: 0.1,
  projectedWeight: 0.1,
  targetWeight: 0.1,
  drift: 0,
  within: true,
  delta: '0',
  trade: null,
  noTrade: null,
  afterWeight: 0.1,
  afterDrift: 0,
  ...extra,
})
const view: DeskView = {
  mode: 'weights',
  scale: 0.5,
  accounts: 1,
  commit: () => ({ ok: true }),
  reweight: () => ({ ok: true }),
  lock: () => ({ ok: true }),
}
const result = (rows: RebalanceRow[]): Rebalance => ({
  rows,
  summary: {
    currency: 'CNY',
    base: '1000',
    cashTarget: 0.05,
    trades: 0,
    accounts: 0,
    turnover: 0,
    fee: null,
    feeKnown: false,
    maxDriftAfter: 0,
    withinCount: 0,
    skipped: 0,
    untargeted: 0,
    unallocatedRows: 0,
  },
})

describe('交易清单：一行一句', () => {
  it('卡上的样子：卖 500 @ 246.80 · A 可卖 3,000 · 整手', () => {
    expect(tradeText(row('600519.XSHG', { trade: trade() }), false)).toBe('卖 500 @ 246.80 · A 可卖 3,000 · 整手')
  })
  it('买：账户短码；受可卖限制、涨跌停价标出来；没有步长写未取整', () => {
    const buy = trade({
      side: 'buy',
      qty: '400',
      price: '142.1',
      limit: 'up',
      lot: null,
      allocations: [{ accountId: 'a', code: 'A', name: '主', qty: '400', avail: null }],
    })
    expect(tradeText(row('x@s', { trade: buy }), false)).toBe('买 400 @ 142.10 · A · 未取整 · 可能不成')
    expect(tradeText(row('x@s', { trade: trade({ capped: true }) }), false)).toContain('受可卖限制')
    // 有昨收算出涨跌停价就写在句子里，在「可能不成」前面；没有就不写
    const limits = { up: '156.31', down: '127.89' }
    expect(tradeText(row('x@s', { trade: { ...buy, limit: null, limits } }), false)).toBe(
      '买 400 @ 142.10 · A · 未取整 · 涨停 156.31 跌停 127.89',
    )
    expect(tradeText(row('x@s', { trade: { ...buy, limits } }), false)).toMatch(/跌停 127\.89 · 可能不成$/)
  })
  it('多账户写分配；没分到的写待选账户', () => {
    const many = trade({
      allocations: [
        { accountId: 'a', code: 'A', name: '主', qty: '300', avail: '600' },
        { accountId: 'b', code: 'B', name: '副', qty: '200', avail: '400' },
      ],
    })
    expect(tradeText(row('x@s', { trade: many }), true)).toBe('卖 500 @ 246.80 · A 300 · B 200 · 整手')
    expect(tradeText(row('x@s', { trade: trade({ allocations: [], unallocated: '500' }) }), true)).toBe(
      '卖 500 @ 246.80 · 待选账户 · 整手',
    )
  })
  it('数量按步长的位数写、加千分位；不知道步长最多 8 位', () => {
    expect(formatQty('1234.5', 3)).toBe('1,234.5')
    expect(formatQty('0.9', 3)).toBe('0.9')
    expect(formatQty('1500', 0)).toBe('1,500')
    expect(formatQty('1234.50000000001', null)).toBe('1,234.5')
    expect(signedQty('-4571.1', 1)).toBe('−4,571.1')
    expect(signedQty('0.02', 3)).toBe('+0.02')
    const places = trade({
      side: 'buy',
      qty: '4571.1',
      lot: '0.1',
      allocations: [
        { accountId: 'a', code: 'A', name: '主', qty: '3000', avail: null },
        { accountId: 'b', code: 'B', name: '副', qty: '1571.1', avail: null },
      ],
    })
    expect(tradeText(row('x@s', { trade: places, qtyPlaces: 1 }), true)).toBe(
      '买 4,571.1 @ 246.80 · A 3,000 · B 1,571.1 · 整手',
    )
  })
  it('没出交易写原因', () => {
    expect(tradeText(row('x@s', { noTrade: 'within' }), false)).toBe('阈值内 · 不交易')
    expect(tradeText(row('x@s', { noTrade: 'lessThanLot', within: false }), false)).toBe('不足一手')
  })
  it('漂移写百分点，带符号', () => {
    expect(driftText(0.064)).toBe('+6.4')
    expect(driftText(-0.028)).toBe('−2.8')
    expect(driftText(null)).toBe('—')
  })
})

describe('交易清单切到英文', () => {
  beforeAll(() => activateLocale('en'))
  afterAll(() => activateLocale('zh-CN'))
  it('买卖、可卖、整手、不交易的原因都是英文', () => {
    expect(tradeText(row('600519.XSHG', { trade: trade() }), false)).toBe(
      'Sell 500 @ 246.80 · A can sell 3,000 · Round lot',
    )
    expect(tradeText(row('x@s', { noTrade: 'within' }), false)).toBe('Within threshold · no trade')
    expect(tradeText(row('x@s', { noTrade: 'lessThanLot', within: false }), false)).toBe('Less than one lot')
  })
})

describe('显示行', () => {
  const rows = [
    row('a@s', { drift: 0.01, within: true }),
    row('b@s', { drift: -0.09, within: false, delta: '5' }),
    row('c@s', { drift: 0.05, within: false, delta: '-5' }),
    row('d@s', { drift: null, within: false, inTarget: false, targetWeight: null }),
  ]
  it('默认按 |漂移| 从大到小，没有值的排最后', () => {
    expect(sortRows(rows, null).map((entry) => entry.instrument)).toEqual(['b@s', 'c@s', 'a@s', 'd@s'])
    expect(sortRows(rows, { id: 'drift', desc: false }).map((entry) => entry.instrument)).toEqual([
      'a@s',
      'c@s',
      'b@s',
      'd@s',
    ])
  })
  it('阈值内的行折叠成一行，展开才出子行；现金行永远在底', () => {
    const closed = deskRows(result(rows), { sort: null, foldOpen: false, view, showCash: true })
    expect(closed.map((entry) => entry.id)).toEqual(['b@s', 'c@s', 'd@s', FOLD_ID, CASH_ID])
    expect(closed.find((entry) => entry.kind === 'fold')).toMatchObject({ count: 1, expanded: false })
    const open = deskRows(result(rows), { sort: { id: 'delta', desc: false }, foldOpen: true, view, showCash: true })
    expect(open.map((entry) => entry.id).slice(-3)).toEqual([FOLD_ID, 'a@s', CASH_ID])
    expect(open.find((entry) => entry.id === 'a@s')).toMatchObject({ level: 2 })
  })
  it('双条同一刻度：所有行里最大的权重，至少 5%', () => {
    expect(barScale([row('a@s', { actualWeight: 0.3, projectedWeight: 0.2, targetWeight: 0.4 })], null)).toBe(0.4)
    expect(barScale([row('a@s', { actualWeight: 0.01 })], null)).toBe(0.1)
  })
})

describe('面板契约', () => {
  it('目录里挨着仓位、已实装；列的 id 和表头一一对上', () => {
    const items = CATALOG_ITEMS.filter((item) => item.kind === 'rebalanceDesk')
    expect(items).toHaveLength(1)
    expect(isBuilt('rebalanceDesk')).toBe(true)
    expect(specFor('rebalanceDesk')).toBe(rebalanceSpec)
    const ids = (list: readonly { id: string }[]) => list.map((column) => column.id)
    expect(ids(rebalanceColumns)).toEqual(ids(rebalanceColumnSpecs))
    expect(Object.keys(rebalanceSpec.dialogs!).sort()).toEqual([
      'editTarget',
      'execution',
      'export',
      'import',
      'newTarget',
      'pending',
      'reset',
      'restore',
      'trace',
    ])
  })
  it('五个数都在列里：Actual · In-flight · Projected · Target · New Delta，没有执行按钮', () => {
    const labels = rebalanceColumnSpecs.map((column) => column.label)
    for (const name of ['Actual', 'In-flight', 'Projected', 'Target', 'New Delta']) expect(labels).toContain(name)
    expect(rebalanceSpec.tools?.map((tool) => tool.id)).not.toContain('close')
  })
})
