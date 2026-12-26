// SPDX-License-Identifier: AGPL-3.0-only
import { clientOrderIdOf } from '@katanaview/execution'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { until } from '../dev/okx-rig.ts'
import { BTC_PERP, posts, received, start, stop } from '../dev/okx-trading-rig.ts'

// 平仓、反手与原有止损的先后（真实 OKX 场所 + 假 OKX 回报）：仓位还在就要有止损，也不能开出多余的反向仓。
const INST = 'BTC-USDT-SWAP'
const SPOT = 'BTCUSDT.OKX'
const ORDER = '/api/v5/trade/order'
const CANCEL = '/api/v5/trade/cancel-order'
const ALGO = '/api/v5/trade/order-algo'
const CANCEL_ALGO = '/api/v5/trade/cancel-algos'

afterEach(stop)

type Rig = Awaited<ReturnType<typeof start>>
const orderOf = (t: Rig, id: string | undefined) => t.orders().find((item) => item.id === id)
const target = (t: Rig, instrument = BTC_PERP) => ({ account: t.accountId, instrument })
/** 等请求的回话与推送都走完。 */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 150))

/** 永续多 1 张（0.01 BTC），随单带止损 58000；返回止损那张的台账号。 */
async function long(t: Rig, withStop = true) {
  const placed = await t.placeReady({ type: 'market', qty: '0.01', ...(withStop ? { stopLoss: '58000' } : {}) })
  expect(placed.ok).toBe(true)
  await until(() => t.trades().length === 1, '开仓成交')
  return (placed as { ids?: string[] }).ids![1]
}

/** 现货多 0.01 BTC，随单带止损 50000；币被止损冻结着，可用是 0。 */
async function spotLong(t: Rig) {
  const placed = await t.placeReady({ instrument: SPOT, type: 'market', qty: '0.01', stopLoss: '50000' })
  expect(placed.ok).toBe(true)
  await until(() => t.trades().length === 1, '现货开仓成交')
  t.okx.account.setBalance('BTC', '0.01', { available: '0' })
  await until(() => available(t) === '0', '余额冻结写进台账')
  return (placed as { ids?: string[] }).ids![1]
}
const available = (t: Rig) =>
  [...t.records.accounts.values()][0].venue?.balances?.items.find((item) => item.ccy === 'BTC')?.available

describe('反手不超量', () => {
  it('连点两次反手：前一次没有最终结果前第二次被拒并写原因，最后只空 1 张', async () => {
    const t = await start()
    await long(t, false)
    const [first, second] = await Promise.all([
      t.send('position.reverse', target(t)),
      t.send('position.reverse', target(t)),
    ])
    expect(first.ok).toBe(true)
    expect(second).toMatchObject({ ok: false, code: 'position' })
    await until(() => t.okx.account.positionSize(INST) === '-1', '反手成交')
    await quiet()
    expect(t.okx.account.positionSize(INST)).toBe('-1')
  })

  it('撤挂单时交易所说已成交（51402）：按成交后的仓位重算，仓位已经没有了就不再发单', async () => {
    const t = await start()
    await long(t, false)
    await t.place({ side: 'sell', type: 'limit', qty: '0.01', price: '70000', reduceOnly: true })
    await until(() => t.orders().some((order) => order.exchangeOrderId === 'FO2'), '限价单认领')
    t.okx.account.intercept((path) => {
      if (path !== CANCEL) return undefined
      t.okx.account.fill('FO2', { tradeId: 'TX', px: '70000', sz: '1' })
      t.okx.account.setPosition({ posId: `P-${INST}-net`, instId: INST, pos: '0' })
      return { code: '51402', msg: 'Order already filled' }
    })
    const reversed = await t.send('position.reverse', target(t))
    expect(reversed.ok).toBe(true)
    await until(() => orderOf(t, reversed.id)?.endedAt != null, '反手有了结果')
    await quiet()
    expect(t.okx.account.positionSize(INST)).toBe('0')
    expect(posts(t.okx, ORDER)).toHaveLength(2)
  })
})

describe('平仓、反手有了成交才撤止损', () => {
  for (const op of ['position.close', 'position.reverse'])
    it(`${op} 被交易所拒（51008）：止损还在`, async () => {
      const t = await start()
      const sl = await long(t)
      t.okx.account.intercept((path) => (path === ORDER ? { code: '51008', msg: 'Insufficient balance' } : undefined))
      const sent = await t.send(op, target(t))
      expect(sent.ok).toBe(true)
      await until(() => orderOf(t, sent.id)?.state === 'rejected', '被拒写进台账')
      await quiet()
      expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(0)
      expect(orderOf(t, sl)?.state).toBe('working')
      expect(t.okx.account.positionSize(INST)).toBe('1')
    })

  it('反手：先平掉并撤掉旧止损，再开反向仓，不会多开', async () => {
    const t = await start()
    const sl = await long(t)
    const reversed = await t.send('position.reverse', target(t))
    expect(reversed.ok).toBe(true)
    await until(() => t.okx.account.positionSize(INST) === '-1', '反手成交')
    expect(orderOf(t, sl)?.state).toBe('canceled')
    const paths = t.okx.account.writes().map((item) => item.path)
    expect(paths).toEqual([ORDER, ORDER, CANCEL_ALGO, ORDER])
    expect(posts(t.okx, ORDER)[1].body).toMatchObject({ side: 'sell', sz: '1', reduceOnly: true })
  })

  it('单独挂的、没勾只减仓的止损：平仓和反手都先不发，写明原因，止损还在', async () => {
    const t = await start()
    await long(t, false)
    const stop = await t.place({ side: 'sell', type: 'stop', stopPrice: '58000', qty: '0.01' })
    await until(() => t.orders().some((order) => order.id === stop.id), '止损进台账')
    const sent = posts(t.okx, ORDER).length
    for (const op of ['position.close', 'position.reverse'])
      expect(await t.send(op, { account: t.accountId, instrument: BTC_PERP })).toMatchObject({
        ok: false,
        code: 'position',
      })
    expect(posts(t.okx, ORDER)).toHaveLength(sent)
    expect(t.orders().find((order) => order.id === stop.id)?.state).toBe('working')
  })

  it('反手平掉以后旧止损撤不掉：停在空仓，不开反向仓，并留下撤不掉的记号', async () => {
    const t = await start()
    const sl = await long(t)
    t.okx.account.intercept((path) => (path === CANCEL_ALGO ? { code: '50001', msg: 'Unavailable' } : undefined))
    const reversed = await t.send('position.reverse', target(t))
    await until(() => (orderOf(t, sl)?.cancelFailed ?? '') !== '', '撤不掉写进台账')
    await quiet()
    expect(reversed.ok).toBe(true)
    expect(t.okx.account.positionSize(INST)).toBe('0')
    expect(posts(t.okx, ORDER)).toHaveLength(2)
  })
})

describe('挂着的限价单没撤干净，不平也不反手', () => {
  const CANCEL = '/api/v5/trade/cancel-order'
  it('平仓：限价卖单撤不掉就不发市价单，写明原因；止损还在', async () => {
    const t = await start()
    const sl = await long(t)
    const limit = await t.place({ side: 'sell', type: 'limit', qty: '0.01', price: '70000' })
    await received(t.okx, ORDER, 2)
    t.okx.account.intercept((path) => (path === CANCEL ? { code: '50001', msg: 'Unavailable' } : undefined))
    const closed = await t.send('position.close', target(t))
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '平仓写明没成')
    expect(orderOf(t, closed.id)?.comment).toContain('Unavailable')
    expect(posts(t.okx, ORDER)).toHaveLength(2)
    expect(orderOf(t, limit.id)?.state).toBe('working')
    expect(orderOf(t, sl)?.state).toBe('working')
  })

  it('反手：在 OKX 那边下的限价卖单也要先撤掉，撤掉了才平、才反向开', async () => {
    const t = await start()
    await long(t)
    t.okx.account.placeOrder({ ordId: 'APP2', instId: INST, side: 'sell', ordType: 'limit', sz: '1', px: '70000' })
    const outside = () => t.orders().find((order) => order.exchangeOrderId === 'APP2')
    await until(() => outside()?.state === 'working', '外面下的单进台账')
    expect((await t.send('position.reverse', target(t))).ok).toBe(true)
    await until(() => t.okx.account.positionSize(INST) === '-1', '反手完成')
    expect(outside()?.state).toBe('canceled')
    expect(posts(t.okx, CANCEL)[0].body).toMatchObject({ ordId: 'APP2' })
  })
})

describe('等撤单的时候情况变了', () => {
  const CANCEL = '/api/v5/trade/cancel-order'
  const hanging = (t: Rig) => t.orders().filter((order) => order.stopPrice && order.state === 'working')

  for (const added of [
    { type: 'limit', price: '70000' },
    { type: 'stop', stopPrice: '58000' },
  ])
    it(`又挂了一张会开出反向仓的 ${added.type} 单：不平，写明原因`, async () => {
      const t = await start()
      await long(t)
      const bid = await t.place({ side: 'buy', type: 'limit', qty: '0.01', price: '50000' })
      await received(t.okx, ORDER, 2)
      t.okx.account.intercept((path) => (path === CANCEL ? { code: '51400', msg: 'filled or canceled' } : undefined))
      const closed = await t.send('position.close', target(t))
      await received(t.okx, CANCEL)
      expect((await t.place({ side: 'sell', qty: '0.01', ...added })).ok).toBe(true)
      const seen = posts(t.okx, ORDER).filter((item) => (item.body as { ordType: string }).ordType === 'market').length
      const ordId = orderOf(t, bid.id)!.exchangeOrderId!
      t.okx.account.cancel(ordId)
      await until(() => orderOf(t, closed.id)?.state === 'rejected', '平仓写明没成')
      const after = posts(t.okx, ORDER).filter((item) => (item.body as { ordType: string }).ordType === 'market').length
      expect(after).toBe(seen)
      expect(t.okx.account.positionSize(INST)).toBe('1')
    })

  it('撤带止损的买单时它抢先成交，平仓又被拒：两张止损都在', async () => {
    const t = await start()
    await long(t)
    const bid = await t.place({ side: 'buy', type: 'limit', qty: '0.01', price: '50000', stopLoss: '48000' })
    await received(t.okx, ORDER, 2)
    await until(() => !!orderOf(t, bid.id)?.exchangeOrderId, '买单挂上')
    t.okx.account.intercept((path) => {
      if (path === ORDER) return { code: '51008', msg: 'Insufficient balance' }
      if (path !== CANCEL) return undefined
      t.okx.account.fill(orderOf(t, bid.id)!.exchangeOrderId!, { tradeId: 'TBID', px: '50000', sz: '1' })
      return { code: '51402', msg: 'filled' }
    })
    const closed = await t.send('position.close', target(t))
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '平仓被拒')
    await quiet()
    const hung = hanging(t).map((order) => order.stopPrice)
    expect(new Set(hung)).toEqual(new Set(['48000', '58000']))
    expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(0)
  })

  it('平仓被限流拒掉（50011）：随单的止盈、止损都还在，仓位不变', async () => {
    const t = await start()
    const opened = await t.placeReady({ type: 'market', qty: '0.02', takeProfit: '65000', stopLoss: '58000' })
    await until(() => t.trades().length === 1, '开仓成交')
    t.okx.account.intercept((path) => (path === ORDER ? { code: '50011', msg: 'Too Many Requests' } : undefined))
    const closed = await t.send('position.close', target(t))
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '平仓被拒')
    await quiet()
    const legs = (opened as { ids?: string[] }).ids!.slice(1)
    expect(legs.map((id) => orderOf(t, id)?.state)).toEqual(['working', 'working'])
    expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(0)
    expect(t.okx.account.positionSize(INST)).toBe('2')
  })
})

describe('现货平仓：止损冻结着币', () => {
  it('先撤止损、等余额解冻再卖', async () => {
    const t = await start()
    const sl = await spotLong(t)
    t.okx.account.intercept((path) => {
      if (path === CANCEL_ALGO) setTimeout(() => t.okx.account.setBalance('BTC', '0.01'), 60)
      return undefined
    })
    const closed = await t.send('position.close', target(t, SPOT))
    expect(closed.ok).toBe(true)
    await until(() => orderOf(t, closed.id)?.state === 'filled', '平仓成交')
    expect(orderOf(t, sl)?.state).toBe('canceled')
    expect(posts(t.okx, ORDER)[1].body).toMatchObject({ side: 'sell', sz: '0.01' })
    await quiet()
    expect(posts(t.okx, ALGO)).toHaveLength(0)
  })

  it('卖不出去：立刻按原价把止损挂回', async () => {
    const t = await start()
    await spotLong(t)
    t.okx.account.intercept((path) => {
      if (path === CANCEL_ALGO) t.okx.account.setBalance('BTC', '0.01')
      return path === ORDER ? { code: '51008', msg: 'Insufficient balance' } : undefined
    })
    const closed = await t.send('position.close', target(t, SPOT))
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '卖单被拒')
    await received(t.okx, ALGO)
    expect(posts(t.okx, ALGO)[0].body).toMatchObject({ side: 'sell', sz: '0.01', triggerPx: '50000' })
    await quiet()
    expect(t.orders().filter((order) => order.type === 'stop' && order.state === 'working')).toHaveLength(1)
  })

  it('等解冻的时候又挂了一张带止损的买单：没成交的买单护不住原来的币，原止损照样挂回', async () => {
    const t = await start()
    await spotLong(t)
    const closed = await t.send('position.close', target(t, SPOT))
    await until(() => t.orders().some((order) => order.type === 'stop' && order.state === 'canceled'), '止损撤掉')
    const bid = { instrument: SPOT, side: 'buy', type: 'limit', qty: '0.01', price: '49000', stopLoss: '48000' }
    expect((await t.place(bid)).ok).toBe(true)
    t.okx.account.intercept((path) => (path === ORDER ? { code: '51008', msg: 'Insufficient balance' } : undefined))
    t.okx.account.setBalance('BTC', '0.01')
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '卖单被拒')
    await received(t.okx, ALGO)
    expect(posts(t.okx, ALGO)[0].body).toMatchObject({ side: 'sell', sz: '0.01', triggerPx: '50000' })
  })

  it('止损没撤掉、平仓没成，之后用户在 OKX 自己撤掉这张止损：不替他挂回', async () => {
    const t = await start()
    const sl = await spotLong(t)
    t.okx.account.intercept((path) => (path === CANCEL_ALGO ? { code: '50001', msg: 'Unavailable' } : undefined))
    const closed = await t.send('position.close', target(t, SPOT))
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '平仓没成')
    t.okx.account.intercept(null)
    t.okx.account.cancelAlgo(clientOrderIdOf(sl))
    await until(() => orderOf(t, sl)?.state === 'canceled', '止损撤掉写进台账')
    await quiet()
    expect(posts(t.okx, ALGO)).toHaveLength(0)
  })

  for (const [name, legs, hung, lost] of [
    ['止盈和止损：止损挂回，止盈写明没能挂回', { takeProfit: '65000', stopLoss: '58000' }, ['58000'], ['65000']],
    ['只有止盈：按原价挂回', { takeProfit: '65000' }, ['65000'], []],
  ] as const)
    it(`平仓被限流拒掉（50011），原来带着${name}`, async () => {
      const t = await start()
      await t.placeReady({ instrument: SPOT, type: 'market', qty: '0.02', ...legs })
      await until(() => t.trades().length === 1, '现货开仓成交')
      t.okx.account.setBalance('BTC', '0.02', { available: '0' })
      await until(() => available(t) === '0', '余额冻结写进台账')
      let refused = false
      t.okx.account.intercept((path) => {
        if (path === CANCEL_ALGO) t.okx.account.setBalance('BTC', '0.02')
        if (path !== ORDER || refused) return undefined
        refused = true
        return { code: '50011', msg: 'Too Many Requests' }
      })
      const closed = await t.send('position.close', target(t, SPOT))
      await until(() => orderOf(t, closed.id)?.state === 'rejected', '卖单被拒')
      await quiet()
      const again = t.orders().filter((order) => order.parentId === closed.id)
      const at = (state: string) =>
        again.filter((order) => order.state === state).map((order) => order.stopPrice ?? order.price)
      expect([at('working'), at('rejected')]).toEqual([hung, lost])
    })

  it('止损也挂不回：那张止损记着被拒、指着平仓单，界面据此一直提醒', async () => {
    const t = await start()
    await spotLong(t)
    t.okx.account.intercept((path) => {
      if (path === CANCEL_ALGO) t.okx.account.setBalance('BTC', '0.01')
      return path === ORDER || path === ALGO ? { code: '51008', msg: 'Insufficient balance' } : undefined
    })
    const closed = await t.send('position.close', target(t, SPOT))
    await until(
      () => t.orders().some((order) => order.parentId === closed.id && order.state === 'rejected'),
      '挂回被拒',
    )
    expect(orderOf(t, closed.id)?.freed).toHaveLength(1)
    await quiet()
    expect(posts(t.okx, ALGO)).toHaveLength(1)
  })

  it('止损撤不掉：不卖，止损还在，平仓写明原因', async () => {
    const t = await start()
    const sl = await spotLong(t)
    t.okx.account.intercept((path) => (path === CANCEL_ALGO ? { code: '50001', msg: 'Unavailable' } : undefined))
    const closed = await t.send('position.close', target(t, SPOT))
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '平仓写明没做成')
    expect(orderOf(t, closed.id)?.comment).toContain('Unavailable')
    expect(orderOf(t, sl)?.state).toBe('working')
    expect(posts(t.okx, ORDER)).toHaveLength(1)
  })
})

describe('仓位没了，残留的止损撤掉', () => {
  it('下单面板的只减仓市价单平掉', async () => {
    const t = await start()
    const sl = await long(t)
    await t.place({ side: 'sell', type: 'market', qty: '0.01', reduceOnly: true })
    await until(() => orderOf(t, sl)?.state === 'canceled', '止损跟着撤掉')
    expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(1)
  })

  it('平仓按钮平掉', async () => {
    const t = await start()
    const sl = await long(t)
    await t.send('position.close', target(t))
    await until(() => orderOf(t, sl)?.state === 'canceled', '止损跟着撤掉')
    expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(1)
  })

  it('断线期间在 OKX 平掉，重连后从快照里知道', async () => {
    const t = await start()
    const sl = await long(t)
    const silent = { push: false }
    t.okx.account.placeOrder({ ordId: 'APP1', instId: INST, side: 'sell', ordType: 'market', sz: '1', px: '' }, silent)
    t.okx.account.fill('APP1', { tradeId: 'TAPP', px: '60000', sz: '1' }, silent)
    t.okx.account.setPosition({ posId: `P-${INST}-net`, instId: INST, pos: '0' }, silent)
    t.okx.dropSockets()
    await until(() => orderOf(t, sl)?.state === 'canceled', '止损跟着撤掉')
  })

  it('撤不掉：止损上记着原因，不反复重发', async () => {
    const t = await start()
    const sl = await long(t)
    t.okx.account.intercept((path) => (path === CANCEL_ALGO ? { code: '50001', msg: 'Unavailable' } : undefined))
    await t.place({ side: 'sell', type: 'market', qty: '0.01', reduceOnly: true })
    await until(() => orderOf(t, sl)?.cancelFailed?.includes('Unavailable') === true, '撤不掉写进台账')
    await quiet()
    expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(1)
    expect(clientOrderIdOf(sl)).toBeTruthy()
  })
})
