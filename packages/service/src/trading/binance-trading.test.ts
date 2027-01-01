// SPDX-License-Identifier: AGPL-3.0-only
// 币安账户（#3579）从网关走到假币安再回到台账：下、改、撤、止盈止损、没回话、断线、几个账户、急停。
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { PERP, SPOT, start, stop } from '../dev/binance-trading-rig.ts'
import { until } from '../dev/okx-rig.ts'

afterEach(stop)

type Rig = Awaited<ReturnType<typeof start>>
const pathsOf = (rig: Rig) => rig.fake.writes.map((item) => `${item.method} ${item.path}`)
const stateIs = (rig: Rig, id: string | undefined, state: string) =>
  until(() => rig.order(id)?.state === state, `委托变成 ${state}`).catch((error: unknown) => {
    throw new Error(`现在是 ${rig.order(id)?.state} ${rig.order(id)?.comment}，拒过 ${JSON.stringify(rig.refusals)}`, {
      cause: error,
    })
  })
/** 台账一收下就是「挂着」，这时假币安可能还没收到：等它真的在交易所那边挂上。 */
const resting = (rig: Rig, id: string | undefined) =>
  until(() => Boolean(rig.order(id)?.exchangeOrderId) && rig.order(id)?.state === 'working', '在交易所挂上')
const positionOf = (rig: Rig, index = 0) => rig.fake.accounts[index]!.positions.get('BTCUSDT:BOTH')?.amt ?? 0

describe('下单、撤单', () => {
  it('市价单成交后进台账，带手续费', async () => {
    const rig = await start()
    const placed = await rig.place({ type: 'market', qty: '0.01' })
    expect(placed.ok).toBe(true)
    await stateIs(rig, placed.id, 'filled')
    expect(positionOf(rig)).toBe(0.01)
    expect(rig.order(placed.id)).toMatchObject({ filledQty: '0.01', avgPrice: '60000' })
    await until(() => rig.trades().length === 1, '成交进台账')
  })

  it('限价单挂上、撤掉', async () => {
    const rig = await start()
    const placed = await rig.place({ price: '50000' })
    await stateIs(rig, placed.id, 'working')
    await until(() => Boolean(rig.order(placed.id)?.exchangeOrderId?.startsWith('BTCUSDT-PERP/')), '有交易所委托号')
    await rig.send('order.cancel', { order: placed.id })
    await stateIs(rig, placed.id, 'canceled')
    expect(rig.fake.accounts[0]!.orders.map((item) => item.status)).toEqual(['CANCELED'])
  })

  it('币安拒了：委托记成被拒，写着原因', async () => {
    const rig = await start()
    const placed = await rig.place({ price: '70000', tif: 'post_only' })
    await stateIs(rig, placed.id, 'rejected')
    expect(rig.order(placed.id)?.comment).toContain('-5022')
  })

  it('现货买、卖，数量不合步长的不发出去', async () => {
    const rig = await start()
    const bought = await rig.place({ instrument: SPOT, type: 'market', qty: '0.01' })
    await stateIs(rig, bought.id, 'filled')
    expect((await rig.place({ instrument: SPOT, price: '50000', qty: '0.0105' })).code).toBe('invalid')
    const sold = await rig.place({ instrument: SPOT, type: 'market', side: 'sell', qty: '0.005' })
    await stateIs(rig, sold.id, 'filled')
    expect(pathsOf(rig)).toEqual(['POST /api/v3/order', 'POST /api/v3/order'])
  })
})

describe('改单', () => {
  it('合约限价单原地改', async () => {
    const rig = await start()
    const placed = await rig.place({ price: '50000' })
    await resting(rig, placed.id)
    await rig.send('order.amend', { order: placed.id, patch: { price: '51000', qty: '0.02' } })
    await until(() => rig.fake.accounts[0]!.orders[0]!.price === 51_000, '假币安改了')
    await until(() => rig.order(placed.id)?.price === '51000' && rig.order(placed.id)?.qty === '0.02', '台账改了')
    expect(rig.fake.accounts[0]!.orders).toHaveLength(1)
  })

  it('现货限价单换一张新的，台账里还是那一张，换完能撤', async () => {
    const rig = await start()
    const placed = await rig.place({ instrument: SPOT, price: '50000' })
    await stateIs(rig, placed.id, 'working')
    for (const price of ['51000', '52000']) {
      await rig.send('order.amend', { order: placed.id, patch: { price } })
      await until(() => rig.order(placed.id)?.price === price, `台账改成 ${price}`)
    }
    const { orders } = rig.fake.accounts[0]!
    expect(orders.map((item) => [item.status, item.price])).toEqual([
      ['CANCELED', 50_000],
      ['CANCELED', 51_000],
      ['NEW', 52_000],
    ])
    expect(rig.orders()).toHaveLength(1)
    expect(rig.order(placed.id)?.state).toBe('working')
    await rig.send('order.cancel', { order: placed.id })
    await stateIs(rig, placed.id, 'canceled')
    expect(orders[2]!.status).toBe('CANCELED')
  })

  it('换出来的单断线重连以后还认得', async () => {
    const rig = await start()
    const placed = await rig.place({ instrument: SPOT, price: '50000' })
    await stateIs(rig, placed.id, 'working')
    await rig.send('order.amend', { order: placed.id, patch: { price: '51000' } })
    await until(() => rig.order(placed.id)?.price === '51000', '改了')
    rig.fake.accounts[0]!.dropStreams()
    await until(() => rig.accountOf(0)?.venue?.link === 'disconnected', '断了')
    rig.fake.setPrice('BTCUSDT', 50_500)
    await stateIs(rig, placed.id, 'filled')
    expect(rig.orders()).toHaveLength(1)
  })

  it('旧的撤了、新的没挂上：台账说清这张没了', async () => {
    const rig = await start()
    const placed = await rig.place({ instrument: SPOT, price: '50000', qty: '0.1' })
    await stateIs(rig, placed.id, 'working')
    // 改成买不起的数量：旧单撤成了，新单被拒
    await rig.send('order.amend', { order: placed.id, patch: { qty: '5' } })
    await stateIs(rig, placed.id, 'canceled')
    expect(rig.order(placed.id)?.comment).toContain('这张单没有了')
  })

  it('平仓方向的止损先挂新的再撤旧的，保护不断', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market' })).id, 'filled')
    const placed = await rig.place({ type: 'stop', side: 'sell', stopPrice: '55000', reduceOnly: true })
    await stateIs(rig, placed.id, 'working')
    await until(() => rig.fake.accounts[0]!.algos.length === 1, '条件单挂上')
    await rig.send('order.amend', { order: placed.id, patch: { stopPrice: '56000' } })
    await until(() => rig.order(placed.id)?.stopPrice === '56000', '台账改了')
    expect(rig.fake.accounts[0]!.algos.map((item) => [item.status, item.trigger])).toEqual([
      ['CANCELED', 55_000],
      ['NEW', 56_000],
    ])
    expect(pathsOf(rig).slice(-2)).toEqual(['POST /fapi/v1/algoOrder', 'DELETE /fapi/v1/algoOrder'])
    expect(rig.order(placed.id)?.state).toBe('working')
  })

  it('会开仓的止损先撤旧的，两张不会同时在', async () => {
    const rig = await start()
    const placed = await rig.place({ type: 'stop', side: 'buy', stopPrice: '65000' })
    await stateIs(rig, placed.id, 'working')
    await until(() => rig.fake.accounts[0]!.algos.length === 1, '条件单挂上')
    await rig.send('order.amend', { order: placed.id, patch: { stopPrice: '66000' } })
    await until(() => rig.order(placed.id)?.stopPrice === '66000', '台账改了')
    expect(pathsOf(rig).slice(-2)).toEqual(['DELETE /fapi/v1/algoOrder', 'POST /fapi/v1/algoOrder'])
  })
})

describe('换单中途出岔子', () => {
  const live = (rig: Rig) => rig.fake.accounts[0]!.algos.filter((item) => item.status === 'NEW')
  /** 有仓位，挂着一张 55000 的平仓止损。 */
  async function guarded() {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market' })).id, 'filled')
    const placed = await rig.place({ type: 'stop', side: 'sell', stopPrice: '55000', reduceOnly: true })
    await until(() => live(rig).length === 1, '条件单挂上')
    return { rig, id: placed.id }
  }
  async function opening() {
    const rig = await start()
    const placed = await rig.place({ type: 'stop', side: 'buy', stopPrice: '65000' })
    await until(() => live(rig).length === 1, '条件单挂上')
    return { rig, id: placed.id }
  }

  it('新止损没回话、其实挂上了：旧的照样撤，只剩一张，还能撤掉', async () => {
    const { rig, id } = await guarded()
    rig.fake.fault('POST', '/fapi/v1/algoOrder', 'lose')
    await rig.send('order.amend', { order: id, patch: { stopPrice: '56000' } })
    await until(() => rig.order(id)?.stopPrice === '56000', '台账改了')
    expect(live(rig).map((item) => item.trigger)).toEqual([56_000])
    await rig.send('order.cancel', { order: id })
    await stateIs(rig, id, 'canceled')
    expect(live(rig)).toEqual([])
  })

  it('新止损没回话、真的没挂上：旧的留着，说没改成，还能再改', async () => {
    const { rig, id } = await guarded()
    rig.fake.fault('POST', '/fapi/v1/algoOrder', 'refuse')
    await rig.send('order.amend', { order: id, patch: { stopPrice: '56000' } })
    await until(() => Boolean(rig.order(id)?.comment?.includes('没有挂上')), '说没改成', 10_000)
    expect(rig.order(id)).toMatchObject({ state: 'working', stopPrice: '55000' })
    expect(live(rig).map((item) => item.trigger)).toEqual([55_000])
    await rig.send('order.amend', { order: id, patch: { stopPrice: '57000' } })
    await until(() => rig.order(id)?.stopPrice === '57000', '再改一次成了')
    expect(live(rig).map((item) => item.trigger)).toEqual([57_000])
  })

  it('旧止损两次都没撤掉：重新读账户以后再撤，不会留两张', async () => {
    const { rig, id } = await guarded()
    for (let n = 0; n < 2; n += 1) rig.fake.fault('DELETE', '/fapi/v1/algoOrder', 'refuse')
    await rig.send('order.amend', { order: id, patch: { stopPrice: '56000' } })
    await until(() => live(rig).length === 1 && live(rig)[0]!.trigger === 56_000, '旧的撤了')
    await until(() => rig.order(id)?.state === 'working', '台账里这张还在')
  })

  it('改到一半撤单：等换完再撤，一张都不留', async () => {
    const { rig, id } = await guarded()
    rig.fake.fault('POST', '/fapi/v1/algoOrder', 'hold')
    await rig.send('order.amend', { order: id, patch: { stopPrice: '56000' } })
    await until(() => rig.fake.held() === 1, '新的在路上')
    await rig.send('order.cancel', { order: id })
    rig.fake.release()
    await stateIs(rig, id, 'canceled')
    expect(live(rig)).toEqual([])
  })

  it.each([
    ['新的在路上', 'POST'],
    ['旧的正在撤', 'DELETE'],
  ])('会开仓的止损改到一半按了急停（%s）：不会急停以后又挂上', async (_name, method) => {
    const { rig, id } = await opening()
    rig.fake.fault(method, '/fapi/v1/algoOrder', 'hold')
    await rig.send('order.amend', { order: id, patch: { stopPrice: '66000' } })
    await until(() => rig.fake.held() === 1, '压住了')
    const stopped = rig.send('risk.estop', {})
    setTimeout(() => rig.fake.release(), 300)
    expect((await stopped).ok).toBe(true)
    expect(live(rig)).toEqual([])
    await stateIs(rig, id, 'canceled')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(live(rig)).toEqual([])
  })

  it.each([
    ['限价卖单', { price: '70000' }, { price: '71000' }],
    ['止损', { type: 'stop', stopPrice: '55000' }, { stopPrice: '54000' }],
  ])('现货%s改到一半撤单：撤的是换出来的那张，不是旧的', async (_name, order, patch) => {
    const rig = await start()
    const placed = await rig.place({ instrument: SPOT, side: 'sell', qty: '0.01', ...order })
    const book = rig.fake.accounts[0]!
    await resting(rig, placed.id)
    rig.fake.fault('POST', '/api/v3/order/cancelReplace', 'hold')
    await rig.send('order.amend', { order: placed.id, patch })
    await until(() => rig.fake.held() === 1, '改单在路上')
    await rig.send('order.cancel', { order: placed.id })
    rig.fake.release()
    await stateIs(rig, placed.id, 'canceled')
    expect(book.orders.map((item) => item.status)).toEqual(['CANCELED', 'CANCELED'])
  })

  it('现货旧单在改以前先成交了一部分：新的撤掉，不会多买', async () => {
    const rig = await start()
    const placed = await rig.place({ instrument: SPOT, price: '50000', qty: '0.01' })
    await resting(rig, placed.id)
    const book = rig.fake.accounts[0]!
    book.mute(true)
    book.fill(book.orders[0]!.clientId, 0.004)
    await rig.send('order.amend', { order: placed.id, patch: { price: '51000' } })
    await until(() => book.orders.length === 2, '换了')
    await until(() => book.orders[1]!.status === 'CANCELED', '新的撤了')
    await stateIs(rig, placed.id, 'canceled')
    expect(rig.order(placed.id)?.comment).toContain('先成交了')
    book.mute(false)
  })
})

describe('止损、止盈止损', () => {
  it('止损触发以后，成交记在止损那张上，不是一张外部委托', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market' })).id, 'filled')
    const placed = await rig.place({ type: 'stop', side: 'sell', stopPrice: '55000', reduceOnly: true })
    await until(() => rig.fake.accounts[0]!.algos.length === 1, '条件单挂上')
    rig.fake.setPrice('BTCUSDT', 54_900)
    await stateIs(rig, placed.id, 'filled')
    expect(positionOf(rig)).toBe(0)
    expect(rig.orders()).toHaveLength(2)
    expect(rig.orders().filter((item) => item.by === 'external')).toEqual([])
  })

  it('持仓上挂止盈止损，止盈成交后止损自动撤', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market' })).id, 'filled')
    await until(() => rig.trades().length === 1, '持仓进台账')
    const set = await rig.send('protection.set', {
      account: rig.accountOf(0)!.id,
      instrument: PERP,
      takeProfit: '65000',
      stopLoss: '55000',
    })
    expect(JSON.stringify(set)).toContain('"ok":true')
    const book = rig.fake.accounts[0]!
    await until(() => book.algos.length + book.orders.length === 3, '两张都挂上')
    rig.fake.setPrice('BTCUSDT', 65_100)
    await until(() => positionOf(rig) === 0, '止盈平掉')
    await until(() => book.algos.every((item) => item.status !== 'NEW'), '止损撤了')
    expect(book.orders.filter((item) => item.status === 'NEW')).toEqual([])
  })

  it('现货不能带止盈止损：下单前就说清，不会买到以后才发现没护上', async () => {
    const rig = await start()
    const placed = await rig.place({ instrument: SPOT, price: '59000', stopLoss: '55000' })
    expect(placed.ok).toBe(false)
    expect(JSON.stringify(placed.message)).toContain('spotExits')
    expect(rig.fake.writes).toHaveLength(0)
  })

  it('止损还在路上时入场单又成交：等它挂上再改数量，备注不说它不在了', async () => {
    const rig = await start()
    const placed = await rig.place({ price: '59000', qty: '0.03', stopLoss: '55000' })
    await stateIs(rig, placed.id, 'working')
    const book = rig.fake.accounts[0]!
    await until(() => book.orders.length === 1, '入场单到了')
    const entry = book.orders[0]!.clientId
    rig.fake.fault('POST', '/fapi/v1/algoOrder', 'hold')
    book.fill(entry, 0.01)
    await until(() => rig.fake.held() === 1, '止损在路上')
    book.fill(entry, 0.02)
    await stateIs(rig, placed.id, 'filled')
    await new Promise((resolve) => setTimeout(resolve, 300))
    rig.fake.release()
    const stop = () => rig.orders().find((item) => item.type === 'stop')!
    const standing = () => book.algos.filter((item) => item.status === 'NEW').map((item) => item.qty)
    await until(() => standing().length === 1 && standing()[0] === 0.03, '止损跟到全部成交', 10_000)
    await until(() => stop().qty === '0.03', '台账跟上')
    expect(stop().comment ?? '').not.toContain('不在了')
  }, 15_000)

  it('入场单带止盈止损：入场成交以后才挂', async () => {
    const rig = await start()
    const placed = await rig.place({ price: '59000', takeProfit: '65000', stopLoss: '55000' })
    expect(placed.ok).toBe(true)
    await stateIs(rig, placed.id, 'working')
    const book = rig.fake.accounts[0]!
    expect(book.algos).toHaveLength(0)
    rig.fake.setPrice('BTCUSDT', 58_900)
    await until(() => book.algos.length === 1 && book.orders.length === 2, '止盈止损挂上')
    rig.fake.setPrice('BTCUSDT', 54_000)
    await until(() => positionOf(rig) === 0, '止损平掉')
    await until(() => book.orders.every((item) => item.status !== 'NEW'), '止盈撤了')
  })

  it('随入场单带的止盈止损，在仓位上改价是改原来那两张，不会多挂', async () => {
    const rig = await start()
    const placed = await rig.place({ type: 'market', takeProfit: '65000', stopLoss: '55000' })
    await stateIs(rig, placed.id, 'filled')
    const book = rig.fake.accounts[0]!
    const stops = () => book.algos.filter((item) => item.status === 'NEW').map((item) => Number(item.trigger))
    const takes = () => book.orders.filter((item) => item.status === 'NEW').map((item) => Number(item.price))
    await until(() => stops().length === 1 && takes().length === 1, '止盈止损挂上')
    const set = (change: object) =>
      rig.send('protection.set', { account: rig.accountOf(0)!.id, instrument: PERP, ...change })
    expect(JSON.stringify(await set({ stopLoss: '54000' }))).toContain('"ok":true')
    await until(() => stops().join() === '54000', '只剩改过价的那张止损')
    // 交易所改好了不等于本地收到了回报；没收到就再改会被拒（上一次修改还没确认），等本地也是新价
    await until(() => JSON.stringify(rig.orders()).includes('54000'), '本地收到改价回报')
    // 两边一起改：第一张的回报没到，第二张也照发
    expect(JSON.stringify(await set({ takeProfit: '66000', stopLoss: '53000' }))).toContain('"ok":true')
    await until(() => stops().join() === '53000' && takes().join() === '66000', '两边都改了，各只有一张')
    expect(JSON.stringify(await set({ stopLoss: null }))).toContain('"ok":true')
    await until(() => stops().length === 0, '止损撤了')
    expect(takes()).toEqual([66000])
  })

  it.each([
    ['随入场单带的', { takeProfit: '65000', stopLoss: '55000' }],
    ['后来在仓位上设的', {}],
  ])('%s止盈止损：两边一起去掉、去掉一边同时改另一边，都不漏撤', async (_name, exits) => {
    const rig = await start()
    const placed = await rig.place({ type: 'market', ...exits })
    await stateIs(rig, placed.id, 'filled')
    await until(() => rig.trades().length === 1, '持仓进台账')
    const book = rig.fake.accounts[0]!
    const stops = () => book.algos.filter((item) => item.status === 'NEW').map((item) => Number(item.trigger))
    const takes = () => book.orders.filter((item) => item.status === 'NEW').map((item) => Number(item.price))
    const set = (change: object) =>
      rig.send('protection.set', { account: rig.accountOf(0)!.id, instrument: PERP, ...change })
    if (!('stopLoss' in exits)) await set({ takeProfit: '65000', stopLoss: '55000' })
    await until(() => stops().length === 1 && takes().length === 1, '止盈止损挂上')
    expect(JSON.stringify(await set({ takeProfit: null, stopLoss: '54000' }))).toContain('"ok":true')
    await until(() => stops().join() === '54000' && takes().length === 0, '止损改了，止盈撤了')
    expect(JSON.stringify(await set({ takeProfit: '66000' }))).toContain('"ok":true')
    await until(() => takes().join() === '66000', '止盈又挂上')
    expect(JSON.stringify(await set({ takeProfit: null, stopLoss: null }))).toContain('"ok":true')
    await until(() => stops().length + takes().length === 0, '两张都撤了')
  })

  it('加过仓、原来的止损盖不住整个仓位：不另挂一张，说明要逐单改', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market', stopLoss: '54000' })).id, 'filled')
    const book = rig.fake.accounts[0]!
    const stops = () => book.algos.filter((item) => item.status === 'NEW').map((item) => Number(item.trigger))
    await until(() => stops().length === 1, '止损挂上')
    await stateIs(rig, (await rig.place({ type: 'market' })).id, 'filled')
    await until(() => rig.trades().length === 2, '加仓进台账')
    const set = await rig.send('protection.set', {
      account: rig.accountOf(0)!.id,
      instrument: PERP,
      stopLoss: '53000',
    })
    expect(JSON.stringify(set)).toContain('multiplePaperExits')
    expect(stops()).toEqual([54000])
  })

  // 下面四条是随机测试（exits.hegel.test.ts，#3615）找到的，这里留最小的复现
  it('去掉止损同时新设止盈：两件事都办成，不会只办一半', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market', stopLoss: '54000' })).id, 'filled')
    const book = rig.fake.accounts[0]!
    await until(() => book.algos.length === 1, '止损挂上')
    const target = { account: rig.accountOf(0)!.id, instrument: PERP }
    expect(await rig.send('protection.set', { ...target, stopLoss: null, takeProfit: '66000' })).toMatchObject({
      ok: true,
    })
    await until(() => book.algos[0]!.status === 'CANCELED', '止损撤了')
    await until(() => book.orders.some((item) => item.status === 'NEW' && item.price === 66_000), '止盈挂上了')
  })

  const closeAll = (rig: Rig, seen: string) =>
    rig.send('position.close', {
      account: rig.accountOf(0)!.id,
      instrument: PERP,
      ref: rig.accountOf(0)!.external!.ref,
      books: [{ mode: 'cross', leg: 'net', seen }],
    })

  it('急停以后点平仓：仓位没了，止盈止损也从交易所撤掉', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market', takeProfit: '65000', stopLoss: '55000' })).id, 'filled')
    const book = rig.fake.accounts[0]!
    const hanging = () => [...book.algos, ...book.orders].filter((item) => item.status === 'NEW').length
    await until(() => hanging() === 2, '止盈止损挂上')
    await rig.send('risk.estop', {})
    expect(await closeAll(rig, '0.01')).toMatchObject({ ok: true })
    await until(() => positionOf(rig) === 0 && hanging() === 0, '仓位平了，保护也撤了')
  })

  it('给仓位设的止损和随单带的止损并存：去掉时不会只撤一张还说成功', async () => {
    const rig = await start()
    const book = rig.fake.accounts[0]!
    const stops = () => book.algos.filter((item) => item.status === 'NEW').length
    const target = { account: rig.accountOf(0)!.id, instrument: PERP }
    await stateIs(rig, (await rig.place({ type: 'market', qty: '0.03' })).id, 'filled')
    await until(() => positionOf(rig) === 0.03, '开仓')
    expect(await rig.send('protection.set', { ...target, stopLoss: '54000' })).toMatchObject({ ok: true })
    await stateIs(rig, (await rig.place({ type: 'market', stopLoss: '54000' })).id, 'filled')
    await until(() => stops() === 2, '两张止损都挂着')
    await rig.place({ type: 'market', side: 'sell', qty: '0.03', reduceOnly: true })
    await until(() => positionOf(rig) === 0.01, '平掉三份')
    const removed = await rig.send('protection.set', { ...target, stopLoss: null })
    expect(removed.ok).toBe(false)
    expect(JSON.stringify(removed)).toContain('multiplePaperExits')
    expect(stops()).toBe(2)
  })

  it('平仓先撤反方向的限价单：不然它成交了会开出反向仓', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market' })).id, 'filled')
    await stateIs(rig, (await rig.place({ side: 'sell', price: '61000' })).id, 'working')
    expect(await closeAll(rig, '0.01')).toMatchObject({ ok: true })
    await until(() => positionOf(rig) === 0, '平掉')
    rig.fake.setPrice('BTCUSDT', 61_100)
    expect(positionOf(rig)).toBe(0)
  })
})

describe('没有回话', () => {
  it('其实下成了：查到以后照实记，不重下', async () => {
    const rig = await start()
    rig.fake.accounts[0]!.mute(true)
    rig.fake.fault('POST', '/fapi/v1/order', 'lose')
    const placed = await rig.place({ price: '50000' })
    await until(() => Boolean(rig.order(placed.id)?.exchangeOrderId), '核实到了')
    expect(rig.order(placed.id)?.state).toBe('working')
    expect(rig.fake.accounts[0]!.orders).toHaveLength(1)
  })

  it('其实没下成：核实以后记成未送达', async () => {
    const rig = await start()
    rig.fake.fault('POST', '/fapi/v1/order', 'refuse')
    const placed = await rig.place({ price: '50000' })
    await stateIs(rig, placed.id, 'rejected')
    expect(rig.order(placed.id)?.comment).toContain('未送达')
    expect(rig.fake.accounts[0]!.orders).toHaveLength(0)
  })

  it('改单没回话、其实换成了：重新读一遍以后还能撤到新的那张', async () => {
    const rig = await start()
    const placed = await rig.place({ instrument: SPOT, price: '50000' })
    await stateIs(rig, placed.id, 'working')
    rig.fake.fault('POST', '/api/v3/order/cancelReplace', 'lose')
    await rig.send('order.amend', { order: placed.id, patch: { price: '51000' } })
    await until(() => rig.fake.accounts[0]!.orders.length === 2, '换了')
    await until(() => rig.order(placed.id)?.price === '51000', '台账跟上')
    await rig.send('order.cancel', { order: placed.id })
    await stateIs(rig, placed.id, 'canceled')
    expect(rig.fake.accounts[0]!.orders.map((item) => item.status)).toEqual(['CANCELED', 'CANCELED'])
  })
})

describe('断线与对账', () => {
  it('断开期间的成交、撤单、条件单触发，连回来都补上', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market', qty: '0.02' })).id, 'filled')
    const limit = await rig.place({ price: '50000' })
    const stopped = await rig.place({ type: 'stop', side: 'sell', stopPrice: '55000', reduceOnly: true })
    const dropped = await rig.place({ type: 'stop', side: 'sell', stopPrice: '40000', reduceOnly: true })
    const book = rig.fake.accounts[0]!
    await until(() => book.algos.length === 2 && book.orders.length === 2, '都挂上')
    await stateIs(rig, limit.id, 'working')

    rig.fake.refuseStreams(true)
    book.dropStreams()
    await until(() => rig.accountOf(0)?.venue?.link === 'disconnected', '断了')
    book.cancel('perp', book.orders[1]!.clientId)
    book.cancelAlgo(book.algos[1]!.clientAlgoId)
    rig.fake.setPrice('BTCUSDT', 54_900)
    rig.fake.refuseStreams(false)

    await stateIs(rig, limit.id, 'canceled')
    await stateIs(rig, stopped.id, 'filled')
    await stateIs(rig, dropped.id, 'canceled')
    await until(() => rig.accountOf(0)?.venue?.link === 'connected', '连回来')
    expect(positionOf(rig)).toBe(0.01)
    expect(rig.orders()).toHaveLength(4)
  })

  it('关了几天再开：历史里已经没有的单按单号问清楚，不会一直显示挂着', async () => {
    const rig = await start()
    const gone = await rig.place({ price: '50000' })
    const filled = await rig.place({ price: '49000' })
    const kept = await rig.place({ price: '48000' })
    const stopped = await rig.place({ type: 'stop', side: 'buy', stopPrice: '70000' })
    // 入场单没成交，它的止盈止损还没发给交易所：不能当成没了
    const entry = await rig.place({ price: '47000', takeProfit: '65000', stopLoss: '40000' })
    const book = rig.fake.accounts[0]!
    await until(() => book.orders.length === 4 && book.algos.length === 1, '都挂上')
    for (const { id } of [gone, filled, kept, entry]) await resting(rig, id)
    const legs = rig.orders().filter((item) => item.exchangeOrderId === `held:${entry.id}`)
    expect(legs).toHaveLength(2)

    rig.fake.refuseStreams(true)
    book.dropStreams()
    await until(() => rig.accountOf(0)?.venue?.link === 'disconnected', '断了')
    book.cancel('perp', book.orders[0]!.clientId)
    book.fill(book.orders[1]!.clientId, 0.01)
    book.cancelAlgo(book.algos[0]!.clientAlgoId)
    book.age(8)
    rig.clock.ahead = 60_000
    rig.fake.refuseStreams(false)

    await stateIs(rig, gone.id, 'canceled')
    await stateIs(rig, filled.id, 'filled')
    await stateIs(rig, stopped.id, 'canceled')
    expect(rig.order(kept.id)?.state).toBe('working')
    expect(rig.order(entry.id)?.state).toBe('working')
    expect(legs.map((leg) => rig.order(leg.id)?.state)).toEqual(['working', 'working'])
  })

  it('推送漏了的成交，重连以后补，不重复', async () => {
    const rig = await start()
    const placed = await rig.place({ price: '50000', qty: '0.03' })
    await resting(rig, placed.id)
    const book = rig.fake.accounts[0]!
    const { clientId } = book.orders[0]!
    book.fill(clientId, 0.01)
    await until(() => rig.order(placed.id)?.filledQty === '0.01', '第一笔')
    book.mute(true)
    book.fill(clientId, 0.01)
    book.mute(false)
    book.dropStreams()
    await until(() => rig.order(placed.id)?.filledQty === '0.02', '补上第二笔')
    book.fill(clientId, 0.01)
    await stateIs(rig, placed.id, 'filled')
    expect(book.fills).toHaveLength(3)
  })

  it('在币安自己的界面上下的单也看得到，标成外部', async () => {
    const rig = await start()
    rig.fake.accounts[0]!.place('perp', {
      symbol: 'ETHUSDT',
      side: 'BUY',
      type: 'LIMIT',
      quantity: '1',
      price: '2000',
      timeInForce: 'GTC',
    })
    await until(() => rig.orders().length === 1, '进台账')
    const [order] = rig.orders()
    expect(order).toMatchObject({ by: 'external', instrument: 'ETHUSDT-PERP.BINANCE', state: 'working' })
    await rig.send('order.cancel', { order: order!.id })
    await stateIs(rig, order!.id, 'canceled')
  })

  it.each([
    ['现货', 'spot'],
    ['合约', 'perp'],
  ] as const)('别的电脑上用 KATANA 下的%s单：不在这份台账里，也撤得掉', async (_name, product) => {
    const rig = await start()
    const book = rig.fake.accounts[0]!
    book.place(product, {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      quantity: '0.01',
      price: '50000',
      timeInForce: 'GTC',
      newClientOrderId: 'kothermachine00000000000000000001',
    })
    await until(() => rig.orders().length === 1, '进台账')
    await rig.send('order.cancel', { order: rig.orders()[0]!.id })
    await until(() => book.orders[0]!.status === 'CANCELED', '币安上撤了')
    await stateIs(rig, rig.orders()[0]!.id, 'canceled')
  })

  it('改过价的止损触发成限价单以后，撤的是触发出来的那张', async () => {
    const rig = await start()
    const placed = await rig.place({ type: 'stop_limit', side: 'buy', stopPrice: '65000', price: '64000' })
    const book = rig.fake.accounts[0]!
    await until(() => book.algos.length === 1, '条件单挂上')
    await rig.send('order.amend', { order: placed.id, patch: { stopPrice: '66000' } })
    await until(() => rig.order(placed.id)?.stopPrice === '66000', '改了')
    rig.fake.setPrice('BTCUSDT', 66_100)
    await until(
      () => Boolean(rig.order(placed.id)?.exchangeOrderId?.match(/\d$/)) && book.orders.length === 1,
      '触发了',
    )
    await rig.send('order.cancel', { order: placed.id })
    await stateIs(rig, placed.id, 'canceled')
    expect(book.orders[0]!.status).toBe('CANCELED')
  })
})

describe('几个账户、几种账户', () => {
  it('两个币安账户同时连，单只到选中的那个', async () => {
    const rig = await start({ connect: 2 })
    const first = await rig.place({ type: 'market' }, 0)
    const second = await rig.place({ price: '50000' }, 1)
    await stateIs(rig, first.id, 'filled')
    await stateIs(rig, second.id, 'working')
    expect(rig.fake.writes.map((item) => item.account)).toEqual([0, 1])
    expect([positionOf(rig, 0), positionOf(rig, 1)]).toEqual([0.01, 0])
    // 断掉第一个，第二个不受影响，第一个也不会改走第二个
    const account = rig.accountOf(0)!
    rig.accounts.manager.disconnect('b0')
    await until(() => rig.accountOf(0)?.venue?.link === 'disconnected', '第一个断开')
    const refused = await rig.send('order.place', {
      request: { account: account.id, instrument: PERP, side: 'buy', type: 'market', qty: '0.01' },
    })
    expect(refused.ok).toBe(false)
    expect(rig.fake.writes).toHaveLength(2)
    await rig.send('order.cancel', { order: second.id })
    await stateIs(rig, second.id, 'canceled')
  })

  it('同一个账户不能绑第二次', async () => {
    const rig = await start()
    const { key } = rig.fake.accounts[0]!
    const again = await rig.accounts.admin.put('b9', { provider: 'binance', env: 'demo', ...key })
    expect(again.status).toBe(422)
  })

  it('双向持仓：每张单指明腿、不带 reduceOnly，改止损还在原来那条腿上', async () => {
    const rig = await start({ setup: (fake) => void (fake.accounts[0]!.settings.dual = true) })
    await stateIs(rig, (await rig.place({ type: 'market' })).id, 'filled')
    expect(rig.fake.writes[0]!.params).toMatchObject({ side: 'BUY', positionSide: 'LONG' })
    const book = rig.fake.accounts[0]!
    const { trade } = rig.accounts.manager.tradeSession()!
    const stopLoss = {
      instrument: PERP,
      clientId: 'kstoploss0001',
      exchangeId: null,
      stop: true,
      side: 'sell' as const,
      type: 'stop' as const,
      qty: '0.01',
      price: null,
      stopPrice: '55000',
      reduceOnly: true,
    }
    expect((await trade.place({ ...stopLoss, posSide: 'long' })).kind).toBe('ok')
    // 台账里没有记腿，改的时候不带 posSide
    const next = { qty: '0.01', price: null, stopPrice: '56000' }
    expect((await trade.amend({ ...stopLoss, filledQty: '0' }, next)).kind).toBe('ok')
    expect(book.algos.map((item) => [item.status, item.positionSide, item.trigger])).toEqual([
      ['CANCELED', 'LONG', 55_000],
      ['NEW', 'LONG', 56_000],
    ])
    expect(rig.fake.writes.every((item) => item.params.reduceOnly === undefined)).toBe(true)
    // 触发以后就改不了，也不会多挂一张
    rig.fake.setPrice('BTCUSDT', 55_900)
    expect((await trade.amend({ ...stopLoss, filledQty: '0' }, next)).kind).toBe('rejected')
    expect(book.algos).toHaveLength(2)
  })

  it('平仓按钮：一键平掉', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market' })).id, 'filled')
    await until(() => rig.trades().length === 1, '持仓进台账')
    // 界面发的样子：带上人看到的那一份和交易所的账户号
    const account = rig.accountOf(0)!
    const closed = await rig.send('position.close', {
      account: account.id,
      instrument: PERP,
      ref: account.external!.ref,
      books: [{ mode: 'cross', leg: 'net', seen: '0.01' }],
    })
    expect(closed).toMatchObject({ ok: true })
    await until(() => positionOf(rig) === 0, '平掉')
    expect(rig.fake.writes.at(-1)!.params).toMatchObject({ side: 'SELL', reduceOnly: 'true' })
  })

  it('实盘账户：部分平仓、全平、反手、全部平仓都不发单，也不先撤挂单', async () => {
    const rig = await start({ env: 'live' })
    const book = rig.fake.accounts[0]!
    const base = { symbol: 'BTCUSDT', side: 'BUY', quantity: '0.02' }
    book.place('perp', { ...base, type: 'MARKET' })
    book.place('perp', { ...base, type: 'LIMIT', price: '50000', timeInForce: 'GTC' })
    const account = () => rig.accountOf(0)!
    await until(() => rig.orders().length === 2, '进台账')
    const target = { instrument: PERP, ref: account().external!.ref }
    const partial = { ...target, books: [{ mode: 'cross', leg: 'net', seen: '0.02', qty: '0.01' }] }
    for (const [op, params] of [
      ['position.close', { account: account().id, ...partial }],
      ['position.close', { account: account().id, ...target }],
      ['position.reverse', { account: account().id, ...target }],
    ] as const)
      expect(await rig.send(op, params)).toMatchObject({ ok: false, code: 'venue' })
    await rig.send('position.flatten', { targets: [{ accountId: account().id, ...target }] })
    expect(rig.fake.writes).toEqual([])
    expect(book.orders.at(-1)!.status).toBe('NEW')
  })

  it('没有合约权限的密钥：现货照样能用', async () => {
    const rig = await start({ setup: (fake) => void (fake.accounts[0]!.settings.perpAllowed = false) })
    const bought = await rig.place({ instrument: SPOT, type: 'market' })
    await stateIs(rig, bought.id, 'filled')
  })
})

describe('急停', () => {
  it('现货币种很多、断线重连正在补历史时按下去：不等历史读完就撤', async () => {
    // 每个币读成交和委托历史各 20：连一次 3600，断了再连又要 3600，我们一分钟只用 4800
    const rig = await start({
      setup: (fake) => Array.from({ length: 90 }, (_, n) => `C${n}`).forEach((base) => fake.list(base)),
    })
    const placed = await rig.place({ price: '50000' })
    await stateIs(rig, placed.id, 'working')
    const spot = await rig.place({ instrument: SPOT, price: '50000' })
    await stateIs(rig, spot.id, 'working')
    const history = () => rig.fake.requests.filter((item) => item.path.endsWith('/myTrades')).length
    const before = history()
    rig.fake.accounts[0]!.dropStreams()
    await until(() => history() > before, '重连后又在读历史')
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(history()).toBeLessThan(before * 2)
    const at = Date.now()
    await rig.send('risk.estop', {})
    const { orders } = rig.fake.accounts[0]!
    await until(() => orders.every((item) => item.status === 'CANCELED'), '两张都撤了')
    expect(orders).toHaveLength(2)
    expect(Date.now() - at).toBeLessThan(5000)
  })

  it('撤掉现货、合约、条件单三处的挂单，留下平仓方向的止损', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market' })).id, 'filled')
    await rig.place({ price: '50000' })
    await rig.place({ instrument: SPOT, price: '50000' })
    await rig.place({ type: 'stop', side: 'buy', stopPrice: '65000' })
    await rig.place({ type: 'stop', side: 'sell', stopPrice: '55000', reduceOnly: true })
    const book = rig.fake.accounts[0]!
    await until(() => book.algos.length === 2 && book.orders.length === 3, '都挂上')
    const result = await rig.send('risk.estop', {})
    expect(result.ok).toBe(true)
    await until(() => book.orders.every((item) => item.status !== 'NEW'), '普通挂单都撤了')
    await until(() => book.algos.filter((item) => item.status === 'NEW').length === 1, '条件单只剩一张')
    expect(book.algos.find((item) => item.status === 'NEW')).toMatchObject({ side: 'SELL', trigger: 55_000 })
  })
})

describe('止盈止损丢了一步，仓位照样有人管', () => {
  const live = <T extends { status: string }>(items: T[]) => items.filter((item) => item.status === 'NEW')
  const legOf = (rig: Rig, type: 'stop' | 'limit', state = 'working') =>
    rig.orders().find((item) => item.type === type && item.side === 'sell' && item.state === state)

  it.each([
    ['止盈止损都带', { takeProfit: '65000', stopLoss: '55000' }],
    ['只带止盈时后面的也有止盈', { takeProfit: '65000' }],
  ])(
    '入场单分笔成交，止盈先平掉一截，后面成交的仓位照样护着（#3618）：%s',
    async (_name, exits) => {
      const rig = await start()
      const placed = await rig.place({ price: '59000', qty: '0.01', ...exits })
      await resting(rig, placed.id)
      const book = rig.fake.accounts[0]!
      const entry = book.orders[0]!.clientId
      book.fill(entry, 0.004)
      await until(() => live(book.orders).some((item) => item.side === 'SELL'), '止盈挂上')
      const take = book.orders.find((item) => item.side === 'SELL')!
      book.fill(take.clientId, 0.004)
      await until(() => live(book.algos).length === 0, '第一张止损撤掉')
      await until(() => legOf(rig, 'limit')?.exchangeOrderId?.startsWith('held:') === true, '新的一对等着')
      book.fill(entry, 0.006)
      await stateIs(rig, placed.id, 'filled')
      const stops = 'stopLoss' in exits ? [[55_000, 0.006]] : []
      await until(() => live(book.algos).length === stops.length, '新仓位有止损')
      await until(() => live(book.orders).length === 1, '新仓位有止盈')
      expect(live(book.algos).map((item) => [Number(item.trigger), item.qty])).toEqual(stops)
      expect(live(book.orders).map((item) => [item.price, item.qty])).toEqual([[65_000, 0.006]])
      expect(positionOf(rig)).toBeCloseTo(0.006)
    },
    15_000,
  )

  it('止盈成交了一截，入场单又成交：止盈、止损剩下挂着的都等于仓位', async () => {
    const rig = await start()
    const placed = await rig.place({ price: '59000', qty: '0.01', takeProfit: '65000', stopLoss: '55000' })
    await resting(rig, placed.id)
    const book = rig.fake.accounts[0]!
    const entry = book.orders[0]!.clientId
    book.fill(entry, 0.004)
    await until(() => live(book.orders).some((item) => item.side === 'SELL'), '止盈挂上')
    book.fill(book.orders.find((item) => item.side === 'SELL')!.clientId, 0.002)
    await until(() => Number(legOf(rig, 'limit', 'partial')?.filledQty) === 0.002, '止盈成交一截')
    book.fill(entry, 0.003)
    await until(() => Number(legOf(rig, 'limit', 'partial')?.qty) === 0.007, '止盈总量 = 已成交 0.002 + 仓位 0.005')
    await until(() => live(book.algos).some((item) => item.qty === 0.005), '止损跟上仓位')
    expect(positionOf(rig)).toBeCloseTo(0.005)
  }, 15_000)

  it('没回话的改单已经确认改成，接着又改了一次：前一次的核实不来搅后一次', async () => {
    const rig = await start()
    const placed = await rig.place({ price: '50000' })
    await resting(rig, placed.id)
    rig.fake.fault('PUT', '/fapi/v1/order', 'lose')
    expect((await rig.send('order.amend', { order: placed.id, patch: { price: '51000' } })).ok).toBe(true)
    await until(() => rig.order(placed.id)?.price === '51000', '第一次确认改成')
    expect((await rig.send('order.amend', { order: placed.id, patch: { price: '52000' } })).ok).toBe(true)
    await until(() => rig.order(placed.id)?.price === '52000', '第二次改单生效')
    // 第一次的核实在第 1、3、7 秒，6 秒后还对不上就会说没改成
    await new Promise((resolve) => setTimeout(resolve, 8_000))
    expect(rig.order(placed.id)).toMatchObject({ price: '52000', state: 'working' })
    expect(rig.order(placed.id)?.comment ?? '').not.toContain('没有改成')
  }, 25_000)

  it('止盈平掉以后入场单撤了：等着的那一对也收掉，不留单', async () => {
    const rig = await start()
    const placed = await rig.place({ price: '59000', qty: '0.01', takeProfit: '65000', stopLoss: '55000' })
    await resting(rig, placed.id)
    const book = rig.fake.accounts[0]!
    book.fill(book.orders[0]!.clientId, 0.004)
    await until(() => live(book.orders).some((item) => item.side === 'SELL'), '止盈挂上')
    book.fill(book.orders.find((item) => item.side === 'SELL')!.clientId, 0.004)
    await until(() => legOf(rig, 'stop')?.exchangeOrderId?.startsWith('held:') === true, '新的一对等着')
    await rig.send('order.cancel', { order: placed.id })
    await until(() => rig.orders().every((item) => ['filled', 'canceled'].includes(item.state)), '都结束了')
    expect([...live(book.orders), ...live(book.algos)]).toEqual([])
  }, 15_000)

  it.each([
    ['限价单', { price: '50000' }, '/fapi/v1/order', { price: '51000' }, { price: '52000' }],
    ['丢了回话、其实改成了', { price: '50000' }, '/fapi/v1/order', { price: '51000' }, { price: '52000' }],
  ])(
    '改%s没回话：查明以后能再改（#3619）',
    async (name, order, path, first, second) => {
      const rig = await start()
      const placed = await rig.place(order)
      await resting(rig, placed.id)
      const landed = name.includes('改成了')
      rig.fake.fault('PUT', path, landed ? 'lose' : 'refuse')
      expect((await rig.send('order.amend', { order: placed.id, patch: first })).ok).toBe(true)
      // 还没查明：照旧拦着
      expect(JSON.stringify(await rig.send('order.amend', { order: placed.id, patch: second }))).toContain(
        'amendPending',
      )
      await until(
        () =>
          landed ? rig.order(placed.id)?.price === first.price : /没有改成/.test(rig.order(placed.id)?.comment ?? ''),
        '查明了',
        20_000,
      )
      expect((await rig.send('order.amend', { order: placed.id, patch: second })).ok).toBe(true)
      await until(() => rig.fake.accounts[0]!.orders[0]!.price === 52_000, '再改成了')
    },
    30_000,
  )

  it('止盈成交后止损两次都没撤掉：台账不说已撤，接着撤到成（#3620）', async () => {
    const rig = await start()
    await stateIs(rig, (await rig.place({ type: 'market', takeProfit: '65000', stopLoss: '55000' })).id, 'filled')
    const book = rig.fake.accounts[0]!
    await until(() => live(book.algos).length === 1 && live(book.orders).length === 1, '止盈止损挂上')
    const stop = legOf(rig, 'stop')!.id
    for (let n = 0; n < 2; n += 1) rig.fake.fault('DELETE', '/fapi/v1/algoOrder', 'refuse')
    rig.fake.setPrice('BTCUSDT', 65_100)
    await until(() => positionOf(rig) === 0, '止盈平掉')
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect([live(book.algos).length, rig.order(stop)?.state]).toEqual([1, 'working'])
    await until(() => live(book.algos).length === 0, '后来撤掉了', 20_000)
    await stateIs(rig, stop, 'canceled')
  }, 30_000)

  it('币安资金费初始同步与实时推送写入台账，重连复读同一 tranId 不重复记账（#2030）', async () => {
    const t1 = Date.now() - 10_000
    const rig = await start({
      setup: (fake) => {
        fake.accounts[0]!.settleFunding({ symbol: 'BTCUSDT', income: '-4.5', time: t1, tranId: 910001, push: false })
      },
    })
    await until(() => rig.cashflows().length === 1, '首次同步写入资金费')
    expect(rig.cashflows()).toMatchObject([
      { dedupeKey: 'binance:income:910001', kind: 'funding', instrument: PERP, currency: 'USDT', amount: '-4.5' },
    ])
    const book = rig.fake.accounts[0]!
    book.settleFunding({ symbol: 'BTCUSDT', income: '1.75', time: Date.now() - 1_000, tranId: 910002, push: true })
    await until(() => rig.cashflows().length === 2, '实时资金费推送入账')
    book.dropStreams()
    await until(() => rig.accountOf(0)?.venue?.link === 'disconnected', '断开')
    await until(() => rig.accountOf(0)?.venue?.link === 'connected', '重连')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(rig.cashflows().map((item) => [item.dedupeKey, item.amount])).toEqual([
      ['binance:income:910001', '-4.5'],
      ['binance:income:910002', '1.75'],
    ])
  })

  it('双向持仓模式首次同步与断线重连后同样补齐币安资金费（#2030）', async () => {
    const t1 = Date.now() - 20_000
    const rig = await start({
      setup: (fake) => {
        fake.accounts[0]!.settings.dual = true
        fake.accounts[0]!.settleFunding({ symbol: 'BTCUSDT', income: '-4.5', time: t1, tranId: 910101, push: false })
      },
    })
    await until(() => rig.cashflows().length === 1, '双向持仓首次同步写入资金费')
    expect(rig.cashflows()).toMatchObject([
      { dedupeKey: 'binance:income:910101', kind: 'funding', instrument: PERP, currency: 'USDT', amount: '-4.5' },
    ])
    const book = rig.fake.accounts[0]!
    book.settleFunding({ symbol: 'BTCUSDT', income: '-2.25', time: Date.now() - 1_000, tranId: 910102, push: false })
    book.dropStreams()
    await until(() => rig.accountOf(0)?.venue?.link === 'disconnected', '断开')
    await until(() => rig.accountOf(0)?.venue?.link === 'connected', '重连')
    await until(() => rig.cashflows().length === 2, '双向持仓重连补齐漏掉的资金费')
    expect(rig.cashflows().map((item) => [item.dedupeKey, item.amount])).toEqual([
      ['binance:income:910101', '-4.5'],
      ['binance:income:910102', '-2.25'],
    ])
  })

  it('实时资金费推送触发读取失败后保留起点并自动重试入账（#2030）', async () => {
    const rig = await start()
    rig.fake.fault('GET', '/fapi/v1/income', 'refuse')
    rig.fake.accounts[0]!.settleFunding({
      symbol: 'BTCUSDT',
      income: '-3.5',
      time: Date.now() - 1_000,
      tranId: 910201,
      push: true,
    })
    await until(() => rig.cashflows().length === 1, '失败后自动重试并写入资金费')
    expect(rig.cashflows()).toMatchObject([
      { dedupeKey: 'binance:income:910201', kind: 'funding', instrument: PERP, currency: 'USDT', amount: '-3.5' },
    ])
  })

  it('币安资金费接口初始失败不阻塞账户连接与下单成交，恢复后独立补齐（#2030）', async () => {
    const rig = await start({
      setup: (fake) => {
        fake.fault('GET', '/fapi/v1/income', 'refuse')
        fake.fault('GET', '/fapi/v1/income', 'refuse')
        fake.accounts[0]!.settleFunding({
          symbol: 'BTCUSDT',
          income: '-2.1',
          time: Date.now() - 10_000,
          tranId: 910301,
          push: false,
        })
      },
    })
    expect(rig.accountOf(0)?.venue?.link).toBe('connected')
    const placed = await rig.place({ type: 'market', qty: '0.01' })
    await stateIs(rig, placed.id, 'filled')
    await until(
      () => rig.cashflows().some((item) => item.dedupeKey === 'binance:income:910301'),
      '资金费接口恢复后自动补齐',
    )
  })

  it('币安收到 FUNDING_FEE 推送但 /fapi/v1/income 延迟可见时按退避重试直至入账（#2030）', async () => {
    const rig = await start({
      setup: (fake) => {
        fake.accounts[0]!.settleFunding({
          symbol: 'BTCUSDT',
          income: '-1.2',
          time: Date.now() - 15_000,
          tranId: 910401,
          push: false,
        })
      },
    })
    await until(() => rig.cashflows().length === 1, '首次同步写入较早一笔资金费')
    const beforeCalls = rig.fake.requests.filter(
      (item) => item.path === '/fapi/v1/income' && item.params.incomeType === 'FUNDING_FEE',
    ).length
    rig.fake.accounts[0]!.settleFunding({
      symbol: 'BTCUSDT',
      income: '-3.3',
      time: Date.now() - 500,
      tranId: 910402,
      push: true,
      hideForCalls: 2,
    })
    await until(() => rig.cashflows().length === 2, '延迟可见的资金费经退避重试入账')
    const afterCalls = rig.fake.requests.filter(
      (item) => item.path === '/fapi/v1/income' && item.params.incomeType === 'FUNDING_FEE',
    ).length
    expect(afterCalls - beforeCalls).toBeGreaterThanOrEqual(3)
    expect(rig.cashflows().map((item) => [item.dedupeKey, item.amount])).toEqual([
      ['binance:income:910401', '-1.2'],
      ['binance:income:910402', '-3.3'],
    ])
  })

  it('币安实盘充提与跨边界万向划转写入台账，跳过现货合约内部互转和资金钱包充提，重连按流水号去重', async () => {
    const base = Math.floor(Date.now() / 1000) * 1000 - 30_000
    const rig = await start({
      env: 'live',
      setup: (fake) => {
        const book = fake.accounts[0]!
        // 现货外部充值（进账）+ 资金钱包充值（walletType=1，不在交易边界内，跳过）
        book.addDeposit({ id: 'dep-1', coin: 'USDT', amount: '1000', time: base + 1_000 })
        book.addDeposit({ id: 'dep-funding', coin: 'USDT', amount: '500', walletType: 1, time: base + 2_000 })
        // 现货外部提现（出账，负号）+ 未完成提现（status=4，跳过）
        book.addWithdraw({ id: 'wd-1', coin: 'USDT', amount: '200', time: base + 3_000 })
        book.addWithdraw({ id: 'wd-pending', coin: 'USDT', amount: '150', status: 4, time: base + 4_000 })
        // 资金账户 <-> 现货/合约（跨交易边界，入账）+ 现货 <-> 合约内部互转（不入账）
        book.addTransfer({ tranId: 920001, type: 'FUNDING_MAIN', asset: 'USDT', amount: '300', time: base + 5_000 })
        book.addTransfer({ tranId: 920002, type: 'UMFUTURE_FUNDING', asset: 'USDT', amount: '120', time: base + 6_000 })
        book.addTransfer({ tranId: 920003, type: 'MAIN_UMFUTURE', asset: 'USDT', amount: '400', time: base + 7_000 })
      },
    })
    await until(() => rig.cashflows().length === 4, '币安实盘首次同步写入 4 笔跨边界转账流水')
    await until(() => (rig.accountOf(0)?.venue?.transferCheckedTo ?? 0) > 0, '推进 transferCheckedTo')
    expect(
      rig.cashflows().map((item) => [item.dedupeKey, item.kind, item.instrument, item.currency, item.amount]),
    ).toEqual([
      ['binance:deposit:dep-1', 'deposit', null, 'USDT', '1000'],
      ['binance:withdraw:wd-1', 'withdraw', null, 'USDT', '-200'],
      ['binance:transfer:920001', 'deposit', null, 'USDT', '300'],
      ['binance:transfer:920002', 'withdraw', null, 'USDT', '-120'],
    ])

    // 断线重连复读同一窗口：按 dedupeKey 去重，不重复入账
    rig.fake.accounts[0]!.dropStreams()
    await until(() => rig.accountOf(0)?.venue?.link === 'disconnected', '断开')
    await until(() => rig.accountOf(0)?.venue?.link === 'connected', '重连')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(rig.cashflows()).toHaveLength(4)
  })

  it('币安实盘收到现货 balanceUpdate 与合约 ACCOUNT_UPDATE(DEPOSIT/WITHDRAW) 延迟可见时按退避重试入账', async () => {
    const rig = await start({ env: 'live' })
    await until(() => (rig.accountOf(0)?.venue?.transferCheckedTo ?? 0) > 0, '初始转账同步完成')
    const book = rig.fake.accounts[0]!
    book.addDeposit({
      id: 'dep-live-1',
      coin: 'USDT',
      amount: '600',
      time: Date.now() - 500,
      push: true,
      hideForCalls: 2,
    })
    await until(
      () => rig.cashflows().some((item) => item.dedupeKey === 'binance:deposit:dep-live-1'),
      '现货推送退避入账',
    )

    book.addTransfer({
      tranId: 920101,
      type: 'FUNDING_UMFUTURE',
      asset: 'USDT',
      amount: '250',
      time: Date.now() - 500,
      push: 'perp',
      hideForCalls: 1,
    })
    await until(
      () => rig.cashflows().some((item) => item.dedupeKey === 'binance:transfer:920101'),
      '合约 DEPOSIT 推送退避入账',
    )
    expect(rig.cashflows().map((item) => [item.dedupeKey, item.kind, item.amount])).toEqual([
      ['binance:deposit:dep-live-1', 'deposit', '600'],
      ['binance:transfer:920101', 'deposit', '250'],
    ])
  })

  it('币安转账接口失败不阻塞账户连接与下单成交，恢复后自动补齐；模拟盘不调用 /sapi 转账接口', async () => {
    const demoRig = await start({ env: 'demo' })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(demoRig.accountOf(0)?.venue?.transferCheckedTo).toBeUndefined()
    expect(demoRig.fake.requests.some((item) => item.path.startsWith('/sapi/v1/capital/'))).toBe(false)
    await stop()

    const liveRig = await start({
      env: 'live',
      setup: (fake) => {
        fake.fault('GET', '/sapi/v1/capital/deposit/hisrec', 'refuse')
        fake.fault('GET', '/sapi/v1/capital/deposit/hisrec', 'refuse')
        fake.accounts[0]!.addDeposit({ id: 'dep-retry-1', coin: 'USDT', amount: '750', time: Date.now() - 5_000 })
      },
    })
    expect(liveRig.accountOf(0)?.venue?.link).toBe('connected')
    const session = liveRig.accounts.manager.tradeSession({
      uid: String(liveRig.fake.accounts[0]!.settings.uid),
      env: 'live',
    })
    expect(session).not.toBeNull()
    const placed = await session!.trade.place({
      instrument: PERP,
      clientId: 'katana-live-transfer-fail-1',
      exchangeId: null,
      stop: false,
      side: 'buy',
      type: 'market',
      qty: '0.01',
      price: null,
      stopPrice: null,
    })
    expect(placed.kind).toBe('ok')
    expect(positionOf(liveRig)).toBe(0.01)
    await until(() => liveRig.trades().length === 1, '实盘成交同步进台账')
    expect(liveRig.orders().some((item) => item.state === 'filled')).toBe(true)
    await until(
      () => liveRig.cashflows().some((item) => item.dedupeKey === 'binance:deposit:dep-retry-1'),
      '转账接口恢复后自动补齐',
    )
  })

  it('币安实盘：2 小时前提交的现货充值到账并推送 balanceUpdate 时按提交时间回溯补齐入账', async () => {
    const rig = await start({ env: 'live' })
    await until(() => (rig.accountOf(0)?.venue?.transferCheckedTo ?? 0) > 0, '初始转账同步完成')
    const book = rig.fake.accounts[0]!
    const submittedAt = Date.now() - 2 * 3_600_000
    book.addDeposit({
      id: 'dep-2h',
      coin: 'USDT',
      amount: '900',
      status: 0,
      insertTime: submittedAt,
    })
    book.completeDeposit('dep-2h', Date.now(), true)
    await until(
      () => rig.cashflows().some((item) => item.dedupeKey === 'binance:deposit:dep-2h'),
      '2 小时前提交的充值到账后经 7 天提交时间窗口补齐',
    )
    expect(rig.cashflows().map((item) => [item.dedupeKey, item.kind, item.amount])).toEqual([
      ['binance:deposit:dep-2h', 'deposit', '900'],
    ])
  })

  it('币安实盘：处理中提现钉住水位并无推送续查至完成，取消或失败的提现停止轮询且不入账', async () => {
    const applyProc = Math.floor((Date.now() - 10 * 60_000) / 1000) * 1000
    const applyCancel = Math.floor((Date.now() - 5 * 60_000) / 1000) * 1000
    const rig = await start({
      env: 'live',
      setup: (fake) => {
        const book = fake.accounts[0]!
        book.addWithdraw({ id: 'wd-proc', coin: 'USDT', amount: '320', status: 4, applyTime: applyProc })
        book.addWithdraw({ id: 'wd-cancel', coin: 'USDT', amount: '80', status: 4, applyTime: applyCancel })
      },
    })
    await until(() => (rig.accountOf(0)?.venue?.transferCheckedTo ?? 0) > 0, '首次同步写下被未完成提现钉住的水位')
    expect(rig.accountOf(0)?.venue?.transferCheckedTo).toBeLessThan(applyProc)
    expect(rig.cashflows()).toHaveLength(0)

    // 既不推 WS 也不重连：一笔完成（status=6），另一笔被取消（status=1）
    const book = rig.fake.accounts[0]!
    book.updateWithdraw('wd-proc', 6, Date.now(), false)
    book.updateWithdraw('wd-cancel', 1, undefined, false)
    await until(
      () => rig.cashflows().some((item) => item.dedupeKey === 'binance:withdraw:wd-proc'),
      '无推送续查到提现完成并写入台账',
    )
    await until(
      () => (rig.accountOf(0)?.venue?.transferCheckedTo ?? 0) >= applyProc,
      '所有在途提现到终态后水位越过提交时间',
    )
    expect(rig.cashflows().map((item) => [item.dedupeKey, item.kind, item.amount])).toEqual([
      ['binance:withdraw:wd-proc', 'withdraw', '-320'],
    ])
  })

  it('币安实盘：早于上次同步提交的在途充提在断线期间完成，重连后补齐不漏', async () => {
    const submittedAt = Math.floor((Date.now() - 2 * 3_600_000) / 1000) * 1000
    const rig = await start({
      env: 'live',
      setup: (fake) => {
        const book = fake.accounts[0]!
        book.addDeposit({ id: 'dep-off', coin: 'USDT', amount: '550', status: 0, insertTime: submittedAt })
        book.addWithdraw({ id: 'wd-off', coin: 'USDT', amount: '180', status: 4, applyTime: submittedAt + 1_000 })
      },
    })
    await until(() => (rig.accountOf(0)?.venue?.transferCheckedTo ?? 0) > 0, '首次同步钉住水位在最早在途充提之前')
    expect(rig.accountOf(0)?.venue?.transferCheckedTo).toBeLessThan(submittedAt)

    const book = rig.fake.accounts[0]!
    // 审核中先经历一次断线重连：水位仍不得越过未完成充提的提交时间
    rig.fake.refuseStreams(true)
    book.dropStreams()
    await until(() => rig.accountOf(0)?.venue?.link === 'disconnected', '审核中第一次断线')
    rig.fake.refuseStreams(false)
    await until(() => rig.accountOf(0)?.venue?.link === 'connected', '审核中第一次重连')
    expect(rig.accountOf(0)?.venue?.transferCheckedTo).toBeLessThan(submittedAt)

    // 再断线一次并在离线期间完成，重连后全部补齐
    rig.fake.refuseStreams(true)
    book.dropStreams()
    await until(() => rig.accountOf(0)?.venue?.link === 'disconnected', '第二次断线')
    book.completeDeposit('dep-off', Date.now(), false)
    book.updateWithdraw('wd-off', 6, Date.now(), false)
    rig.fake.refuseStreams(false)
    await until(() => rig.accountOf(0)?.venue?.link === 'connected', '第二次重连')
    await until(
      () =>
        rig.cashflows().some((item) => item.dedupeKey === 'binance:deposit:dep-off') &&
        rig.cashflows().some((item) => item.dedupeKey === 'binance:withdraw:wd-off'),
      '断线期间完成的充提在重连后全部补齐',
    )
    await until(() => (rig.accountOf(0)?.venue?.transferCheckedTo ?? 0) >= submittedAt + 1_000, '重连补齐后推进水位')
  })

  it('币安实盘钱包接口无权限（-2015）不让账户断开，只标 transferUnread，下单成交正常且恢复权限后补齐', async () => {
    const rig = await start({
      env: 'live',
      setup: (fake) => {
        const book = fake.accounts[0]!
        book.settings.walletAllowed = false
        book.addDeposit({ id: 'dep-perm-1', coin: 'USDT', amount: '420', time: Date.now() - 10_000 })
      },
    })
    expect(rig.accountOf(0)?.venue?.link).toBe('connected')
    await until(() => rig.accountOf(0)?.venue?.transferUnread === true, '钱包接口 -2015 标记 transferUnread')
    expect(rig.accountOf(0)?.venue?.link).toBe('connected')

    const session = rig.accounts.manager.tradeSession({
      uid: String(rig.fake.accounts[0]!.settings.uid),
      env: 'live',
    })
    expect(session).not.toBeNull()
    const placed = await session!.trade.place({
      instrument: PERP,
      clientId: 'katana-live-wallet-2015-1',
      exchangeId: null,
      stop: false,
      side: 'buy',
      type: 'market',
      qty: '0.01',
      price: null,
      stopPrice: null,
    })
    expect(placed.kind).toBe('ok')
    await until(() => rig.trades().length === 1, '钱包无权限期间下单成交照常入账')

    rig.fake.accounts[0]!.settings.walletAllowed = true
    await until(
      () =>
        rig.cashflows().some((item) => item.dedupeKey === 'binance:deposit:dep-perm-1') &&
        rig.accountOf(0)?.venue?.transferUnread === undefined,
      '恢复权限后自动补齐转账并清除 transferUnread 标记',
    )
  })

  it('币安首次回补覆盖 89 天窗口且已下架品种的资金费照常写入台账', async () => {
    const fourteenDaysAgo = Date.now() - 14 * 86_400_000
    const rig = await start({
      env: 'live',
      setup: (fake) => {
        const book = fake.accounts[0]!
        book.addDeposit({ id: 'dep-14d', coin: 'USDT', amount: '2000', time: fourteenDaysAgo })
        book.settleFunding({
          symbol: 'LUNAUSDT',
          income: '-1.75',
          time: fourteenDaysAgo + 1_000,
          tranId: 910901,
          push: false,
        })
      },
    })
    await until(
      () =>
        rig.cashflows().some((item) => item.dedupeKey === 'binance:deposit:dep-14d') &&
        rig.cashflows().some((item) => item.dedupeKey === 'binance:income:910901'),
      '14 天前的充值与已下架品种资金费在首次回补全部入账',
    )
    expect(rig.cashflows().map((item) => [item.dedupeKey, item.kind, item.instrument, item.amount])).toEqual([
      ['binance:deposit:dep-14d', 'deposit', null, '2000'],
      ['binance:income:910901', 'funding', 'LUNAUSDT-PERP.BINANCE', '-1.75'],
    ])
  })

  it('币安实盘：已拒绝（status=2）的现货充值按终态处理，不钉住水位、不标 transferUnread 也不入账', async () => {
    const threeDaysAgo = Math.floor((Date.now() - 3 * 86_400_000) / 1000) * 1000
    const rig = await start({
      env: 'live',
      setup: (fake) => {
        const book = fake.accounts[0]!
        book.addDeposit({ id: 'dep-rej-3d', coin: 'USDT', amount: '500', status: 2, insertTime: threeDaysAgo })
      },
    })
    await until(
      () =>
        (rig.accountOf(0)?.venue?.transferCheckedTo ?? 0) > threeDaysAgo &&
        rig.accountOf(0)?.venue?.transferUnread === undefined,
      '已拒绝充值按终态处理后水位越过提交时间且不标未读',
    )
    expect(rig.cashflows()).toHaveLength(0)
  })
})
