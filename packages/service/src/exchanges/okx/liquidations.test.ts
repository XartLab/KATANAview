// SPDX-License-Identifier: AGPL-3.0-only
import type { Liquidation } from '@katanaview/market/datafeed'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { FAKE_NOW } from '../../dev/fake-okx-data.ts'
import { BTC, BTC_INVERSE_PERP, BTC_PERP, collect, createRig, signal, until, type Rig } from '../../dev/okx-rig.ts'
import { LIQUIDATION_MAX_AGE_MS, liquidationsFromPush } from './liquidations.ts'
import type { OkxMeta } from './mapping.ts'

// 夹具：OKX 官方文档 Public Data › WebSocket › Liquidation orders channel 的示例推送，
// https://www.okx.com/docs-v5/en/#public-data-websocket-liquidation-orders-channel ，2026-11-12 读（IOST-USDT-SWAP，空头被强平，sz 13 张）。
// 文档只有这一条示例；多头（hedge 的 long / 净仓的 sell）、反向合约、缺字段这几种是照文档字段说明改的构造数据，不是真实推送。
// 没有对着真实推送验证过。
const DOC_EXAMPLE = {
  details: [{ bkLoss: '0', bkPx: '0.007831', ccy: '', posSide: 'short', side: 'buy', sz: '13', ts: '1692266434010' }],
  instFamily: 'IOST-USDT',
  instId: 'IOST-USDT-SWAP',
  instType: 'SWAP',
  uly: 'IOST-USDT',
}
const DOC_TS = 1692266434010

const meta = (patch: Partial<OkxMeta>): OkxMeta => ({
  instId: 'IOST-USDT-SWAP',
  ref: 'IOSTUSDT-PERP.OKX',
  product: 'perp',
  base: 'IOST',
  quote: 'USDT',
  ctVal: 1,
  inverse: false,
  ...patch,
})
const detail = (patch: Record<string, unknown>) => ({ ...DOC_EXAMPLE.details[0], ...patch })
const item = (details: unknown[], instId = 'IOST-USDT-SWAP') => ({ ...DOC_EXAMPLE, instId, details })
/** 离文档示例那一刻 1 秒后（没过期）。 */
const NOW = DOC_TS + 1000

describe('liquidation-orders 解析', () => {
  it('文档示例：空头被强平 → buy；价取 bkPx，数量 = 张数 × 合约面值', () => {
    expect(liquidationsFromPush([DOC_EXAMPLE], meta({ ctVal: 1 }), NOW)).toEqual([
      { id: `${DOC_TS}-buy-0.007831-13`, time: DOC_TS, price: 0.007831, amount: 13, side: 'buy' },
    ])
    // 一张 10 个币：13 张 = 130 个。
    expect(liquidationsFromPush([DOC_EXAMPLE], meta({ ctVal: 10 }), NOW)[0]).toMatchObject({ amount: 130 })
  })

  it('方向：hedge 的 long → sell（多头被强平）；净仓 net 取强平单自己的 side', () => {
    const long = liquidationsFromPush([item([detail({ posSide: 'long', side: 'sell' })])], meta({}), NOW)
    expect(long).toHaveLength(1)
    expect(long[0].side).toBe('sell')
    const netSell = liquidationsFromPush([item([detail({ posSide: 'net', side: 'sell' })])], meta({}), NOW)
    expect(netSell[0].side).toBe('sell')
    const netBuy = liquidationsFromPush([item([detail({ posSide: 'net', side: 'buy' })])], meta({}), NOW)
    expect(netBuy[0].side).toBe('buy')
  })

  it('反向合约：一张 ctVal 美元，数量按价格折成基础币', () => {
    const inverse = meta({ instId: 'BTC-USD-SWAP', inverse: true, ctVal: 100 })
    const found = liquidationsFromPush(
      [item([detail({ bkPx: '50000', sz: '500', posSide: 'long', side: 'sell' })], 'BTC-USD-SWAP')],
      inverse,
      NOW,
    )
    expect(found[0].amount).toBeCloseTo(1, 12)
  })

  it('只留要的品种；一次推送里多笔都解析', () => {
    const found = liquidationsFromPush(
      [
        item([detail({ ts: String(DOC_TS) }), detail({ ts: String(DOC_TS + 5), sz: '2' })]),
        item([detail({})], 'XRP-USDT-SWAP'),
      ],
      meta({}),
      NOW,
    )
    expect(found.map((one) => one.time)).toEqual([DOC_TS, DOC_TS + 5])
  })

  it('缺字段、方向对不上、数不对的丢掉，不抛', () => {
    const bad = [
      detail({ bkPx: undefined }),
      detail({ sz: undefined }),
      detail({ ts: undefined }),
      detail({ side: undefined, posSide: 'net' }),
      detail({ side: 'hold' }),
      detail({ posSide: 'long', side: 'buy' }),
      detail({ posSide: 'sideways' }),
      detail({ bkPx: '0' }),
      detail({ sz: '-1' }),
      detail({ sz: 'abc' }),
      null,
    ]
    expect(liquidationsFromPush([item(bad)], meta({}), NOW)).toEqual([])
    expect(
      liquidationsFromPush(
        [{ instId: 'IOST-USDT-SWAP' }, { instId: 'IOST-USDT-SWAP', details: 'x' }, null, 7],
        meta({}),
        NOW,
      ),
    ).toEqual([])
  })

  it('过期的丢掉：比现在早超过上限的不要，刚好在上限上的留着', () => {
    const edge = String(NOW - LIQUIDATION_MAX_AGE_MS)
    const stale = String(NOW - LIQUIDATION_MAX_AGE_MS - 1)
    const found = liquidationsFromPush([item([detail({ ts: stale }), detail({ ts: edge })])], meta({}), NOW)
    expect(found.map((one) => one.time)).toEqual([Number(edge)])
  })
})

describe('订阅强平（假 OKX）', () => {
  let rig: Rig
  beforeEach(async () => {
    rig = await createRig()
  })
  afterEach(async () => {
    await rig.close()
  })

  const raw = (details: unknown[], instId = 'BTC-USDT-SWAP') => ({ instType: 'SWAP', instId, uly: 'BTC-USDT', details })
  const fresh = (patch: Record<string, unknown> = {}) => ({
    bkLoss: '0',
    bkPx: '60000',
    ccy: '',
    posSide: 'long',
    side: 'sell',
    sz: '50',
    ts: String(FAKE_NOW - 1000),
    ...patch,
  })

  it('能力声明：强平开了', () => {
    expect(rig.adapter.info().capabilities.liquidations).toEqual({ ok: true })
  })

  it('永续按 instType: SWAP 订；推来整个 SWAP 市场的强平，只留订的品种；重复的只出一条；张数乘面值', async () => {
    const got = collect<Liquidation>()
    const stop = rig.source.feed!.subscribeLiquidations!({ symbol: BTC_PERP }, got.push, got.status)
    await until(() => rig.fake.subscriptions.some((s) => s.channel === 'liquidation-orders'), '订阅 liquidation-orders')
    await until(() => got.last()?.live === true, '状态在线')
    expect(rig.fake.subscriptions.find((s) => s.channel === 'liquidation-orders')).toMatchObject({
      op: 'subscribe',
      instId: 'SWAP',
    })
    const push = { data: [raw([fresh()]), raw([fresh({ ts: String(FAKE_NOW - 500) })], 'ETH-USDT-SWAP')] }
    expect(rig.fake.push('liquidation-orders', 'SWAP', push)).toBe(1)
    await until(() => got.items.length === 1, '收到一笔')
    expect(got.items[0]).toEqual({
      id: `${FAKE_NOW - 1000}-sell-60000-50`,
      time: FAKE_NOW - 1000,
      price: 60000,
      amount: 0.5,
      side: 'sell',
    })
    // 同一笔再推一次：不重发。
    rig.fake.push('liquidation-orders', 'SWAP', push)
    // 过期的：不发。
    rig.fake.push('liquidation-orders', 'SWAP', {
      data: [raw([fresh({ ts: String(FAKE_NOW - LIQUIDATION_MAX_AGE_MS - 1), sz: '7' })])],
    })
    // 空头：buy。
    rig.fake.push('liquidation-orders', 'SWAP', {
      data: [raw([fresh({ ts: String(FAKE_NOW - 200), posSide: 'short', side: 'buy', sz: '3' })])],
    })
    await until(() => got.items.length === 2, '收到空头那一笔')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(got.items.map((one) => [one.side, one.amount])).toEqual([
      ['sell', 0.5],
      ['buy', 0.03],
    ])
    stop()
  })

  it('getLiquidations 给本次运行里收到过的（升序、limit 取最近、按时间截取）；现货给空', async () => {
    const got = collect<Liquidation>()
    const stop = rig.source.feed!.subscribeLiquidations!({ symbol: BTC_PERP }, got.push, got.status)
    await until(() => rig.fake.subscriptions.some((s) => s.channel === 'liquidation-orders'), '订阅 liquidation-orders')
    await until(() => got.last()?.live === true, '状态在线')
    const times = [3000, 2000, 1000].map((back) => FAKE_NOW - back)
    rig.fake.push('liquidation-orders', 'SWAP', {
      data: [raw(times.map((time, index) => fresh({ ts: String(time), sz: String(index + 1) })))],
    })
    await until(() => got.items.length === 3, '三笔')
    const feed = rig.source.feed!
    const all = await feed.getLiquidations!({ symbol: BTC_PERP, limit: 10, signal: signal() })
    expect(all.map((one) => one.time)).toEqual([...times].sort((a, b) => a - b))
    const last = await feed.getLiquidations!({ symbol: BTC_PERP, limit: 1, signal: signal() })
    expect(last.map((one) => one.time)).toEqual([FAKE_NOW - 1000])
    const ranged = await feed.getLiquidations!({
      symbol: BTC_PERP,
      start: FAKE_NOW - 2500,
      end: FAKE_NOW - 1500,
      limit: 10,
      signal: signal(),
    })
    expect(ranged.map((one) => one.time)).toEqual([FAKE_NOW - 2000])
    expect(await feed.getLiquidations!({ symbol: BTC, limit: 10, signal: signal() })).toEqual([])
    stop()
  })

  it('反向永续：张数 × 面值 ÷ bkPx；两个订阅者共用一次订阅，都收到；全走了才退订', async () => {
    const a = collect<Liquidation>()
    const b = collect<Liquidation>()
    const feed = rig.source.feed!
    const stopA = feed.subscribeLiquidations!({ symbol: BTC_INVERSE_PERP }, a.push, a.status)
    const stopB = feed.subscribeLiquidations!({ symbol: BTC_INVERSE_PERP }, b.push, b.status)
    await until(() => rig.fake.subscriptions.some((s) => s.channel === 'liquidation-orders'), '订阅')
    await until(() => a.last()?.live === true && b.last()?.live === true, '状态在线')
    rig.fake.push('liquidation-orders', 'SWAP', {
      data: [raw([fresh({ bkPx: '50000', sz: '500' })], 'BTC-USD-SWAP')],
    })
    await until(() => a.items.length === 1 && b.items.length === 1, '两个订阅者都收到')
    expect(a.items[0].amount).toBeCloseTo(1, 12)
    expect(
      rig.fake.subscriptions.filter((s) => s.op === 'subscribe' && s.channel === 'liquidation-orders'),
    ).toHaveLength(1)
    stopA()
    expect(rig.fake.subscriptions.some((s) => s.op === 'unsubscribe' && s.channel === 'liquidation-orders')).toBe(false)
    stopB()
    await until(
      () => rig.fake.subscriptions.some((s) => s.op === 'unsubscribe' && s.channel === 'liquidation-orders'),
      '全走了才退订',
    )
  })

  it('现货订阅直接回「没有」，不订通道', async () => {
    const got = collect<Liquidation>()
    const stop = rig.source.feed!.subscribeLiquidations!({ symbol: BTC }, got.push, got.status)
    await until(() => got.statuses.length > 0, '状态')
    expect(got.statuses[0]).toMatchObject({ live: false, message: 'OKX 现货没有强平推送，只有永续有' })
    expect(rig.fake.subscriptions.some((s) => s.channel === 'liquidation-orders')).toBe(false)
    stop()
  })
})
