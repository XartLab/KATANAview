// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { reconcileTrades, type ExchangeFill, type ReconcileTradesInput } from './reconcile.ts'

const FROM = 1_000
const TO = 10_000
type Ours = ReconcileTradesInput['ours'][number]

const mine = (id: string, patch: Partial<Ours> = {}): Ours => ({
  id,
  instrument: 'BTCUSDT.OKX',
  side: 'buy',
  qty: '0.01',
  price: '60000',
  time: 2_000,
  execId: id,
  kind: 'fill',
  deletedAt: null,
  fees: [{ kind: 'commission', amount: '0.3', currency: 'USDT' }],
  ...patch,
})
const theirs = (execId: string, patch: Partial<ExchangeFill> = {}): ExchangeFill => ({
  execId,
  instrument: 'BTCUSDT.OKX',
  side: 'buy',
  qty: '0.01',
  price: '60000',
  time: 2_000,
  fee: { kind: 'commission', amount: '0.3', currency: 'USDT' },
  ...patch,
})
const run = (o: Ours[], t: ExchangeFill[], patch: Partial<ReconcileTradesInput> = {}) =>
  reconcileTrades({
    from: FROM,
    to: TO,
    ours: o,
    theirs: t,
    coveredFrom: FROM,
    unverifiable: 0,
    at: TO,
    endpoint: 'fills',
    ...patch,
  })

describe('成交层对账', () => {
  it('全对上记 ok，数值按十进制比（0.30 和 0.3 一样）', () => {
    const result = run([mine('a')], [theirs('a', { fee: { kind: 'commission', amount: '0.30', currency: 'USDT' } })])
    expect(result).toMatchObject({
      status: 'ok',
      layer: 'trades',
      counts: { ours: 1, theirs: 1, matched: 1 },
      diffs: [],
    })
  })
  it('交易所有、台账没有记 missing；台账有、交易所没有记 extra', () => {
    const result = run([mine('a'), mine('x')], [theirs('a'), theirs('b')])
    expect(result.status).toBe('diff')
    expect(result.diffs).toEqual([
      { kind: 'extra', ourId: 'x', theirId: null, field: 'BTCUSDT.OKX', ours: 'buy 0.01 @ 60000', theirs: null },
      { kind: 'missing', ourId: null, theirId: 'b', field: 'BTCUSDT.OKX', ours: null, theirs: 'buy 0.01 @ 60000' },
    ])
    expect(result.counts).toEqual({ ours: 2, theirs: 2, matched: 1 })
  })
  it('数量、价格、手续费、币种各记一种差异，写清两边的值', () => {
    const result = run(
      [mine('q'), mine('p'), mine('f'), mine('c')],
      [
        theirs('q', { qty: '0.02' }),
        theirs('p', { price: '60001' }),
        theirs('f', { fee: { kind: 'commission', amount: '0.72', currency: 'USDT' } }),
        theirs('c', { fee: { kind: 'commission', amount: '0.3', currency: 'USDC' } }),
      ],
    )
    expect(result.diffs!.map((d) => [d.kind, d.ourId, d.field, d.ours, d.theirs])).toEqual([
      ['qty', 'q', 'qty', '0.01', '0.02'],
      ['price', 'p', 'price', '60000', '60001'],
      ['fee', 'f', 'fee.USDT', '0.3', '0.72'],
      ['currency', 'c', 'fee.currency', 'USDT', 'USDC'],
    ])
  })
  it('一边有手续费一边没有，也是手续费差异', () => {
    const result = run([mine('a', { fees: [] })], [theirs('a')])
    expect(result.diffs).toMatchObject([{ kind: 'fee', ours: '0', theirs: '0.3' }])
  })
  it('成交号相同但方向不同不是同一笔；没有成交号的台账成交记 extra', () => {
    const result = run([mine('a'), mine('m', { execId: null })], [theirs('a', { side: 'sell' })])
    expect(result.diffs!.map((d) => d.kind).sort()).toEqual(['extra', 'extra', 'missing'])
  })
  it('窗口外的、墓碑、期初持仓都不比', () => {
    const result = run(
      [mine('old', { time: 500 }), mine('dead', { deletedAt: 5 }), mine('open', { kind: 'opening' })],
      [theirs('late', { time: TO })],
    )
    expect(result).toMatchObject({ status: 'incomplete', counts: { ours: 0, theirs: 0, matched: 0 } })
  })
  it('交易所数据没覆盖到窗口开头：没差异记 incomplete，不记 ok；有差异照记 diff，且只比覆盖到的那段', () => {
    const early = mine('e', { time: 1_500 })
    expect(run([early], [], { coveredFrom: 3_000 }).status).toBe('incomplete')
    expect(run([early], [], { coveredFrom: null }).status).toBe('incomplete')
    expect(run([early], [theirs('z', { time: 4_000 })], { coveredFrom: 3_000 })).toMatchObject({
      status: 'diff',
      counts: { ours: 0, theirs: 1 },
    })
  })
  it('有换算不了单位的成交，没差异也不记 ok', () => {
    expect(run([mine('a')], [theirs('a')], { unverifiable: 1 }).status).toBe('incomplete')
  })
  it('两边一笔都没比过：记 incomplete，不记 ok', () => {
    expect(run([], [])).toMatchObject({ status: 'incomplete', counts: { ours: 0, theirs: 0, matched: 0 } })
  })
  it('配对键是品种加成交号：不同品种撞号各配各的；台账里重复的成交号第二笔记 extra', () => {
    const other = { instrument: 'ETHUSDT.OKX' }
    const same = run([mine('a'), mine('e', { ...other, execId: 'a' })], [theirs('a'), theirs('a', other)])
    expect(same).toMatchObject({ status: 'ok', counts: { ours: 2, theirs: 2, matched: 2 } })
    const twice = run([mine('a'), mine('a2', { execId: 'a' })], [theirs('a')])
    expect(twice.diffs).toMatchObject([{ kind: 'extra', ourId: 'a2' }])
  })
})
