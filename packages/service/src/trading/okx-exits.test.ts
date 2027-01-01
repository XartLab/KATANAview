// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clientOrderIdOf } from '@katanaview/execution'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { FAKE_CREDENTIALS } from '../dev/fake-okx-account.ts'
import { until } from '../dev/okx-rig.ts'
import { createOkxPrivateRest } from '../exchanges/okx/account/rest.ts'
import { OKX_RULES } from '../exchanges/okx/rules.ts'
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
/** 现货平仓：先问，再照问到的数确认；qty 不给就填两者里小的那个。 */
async function sellSpot(t: Rig, qty?: string) {
  const asked = await t.send('position.close', target(t, SPOT))
  const { ask } = asked as { ask?: { booked: string; available: string; orders: { id: string }[] } }
  if (!ask) return asked
  const { booked, available } = ask
  const least = Number(booked) < Number(available) ? booked : available
  return t.send('position.close', {
    ...target(t, SPOT),
    spot: { qty: qty ?? least, booked, available, orders: ask.orders.map(({ id }) => id), cancel: true },
  })
}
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

it.each([
  ['只去掉止盈', { takeProfit: null }],
  ['只去掉止损', { stopLoss: null }],
  ['去掉止盈、同时改止损', { takeProfit: null, stopLoss: '49000' }],
])('现货的止盈止损是同一张单，%s：不发单，说清原因，两边都还在', async (_name, change) => {
  const t = await start()
  const placed = await t.placeReady({
    instrument: SPOT,
    type: 'market',
    qty: '0.01',
    takeProfit: '65000',
    stopLoss: '50000',
  })
  expect(placed.ok).toBe(true)
  await until(() => t.trades().length === 1, '现货开仓成交')
  t.okx.account.setBalance('BTC', '0.01', { available: '0' })
  await until(() => available(t) === '0', '余额冻结写进台账')
  const result = await t.send('protection.set', { ...target(t, SPOT), ...change })
  expect(JSON.stringify(result)).toContain('spotPairOneSide')
  await quiet()
  expect(posts(t.okx, CANCEL_ALGO)).toEqual([])
  expect(posts(t.okx, '/api/v5/trade/amend-algos')).toEqual([])
  expect(t.orders().filter((row) => row.state === 'working')).toHaveLength(2)
  expect(await t.send('protection.set', { ...target(t, SPOT), takeProfit: null, stopLoss: null })).toMatchObject({
    ok: true,
  })
  await until(() => t.orders().every((row) => row.state !== 'working'), '两边一起撤掉')
})

it('已有 OKX 多仓同时设止盈止损，交易所一张只减仓 OCO，台账两条腿', async () => {
  const t = await start()
  await long(t, false)
  const result = await t.send('protection.set', { ...target(t), takeProfit: '65000', stopLoss: '58000' })
  expect(result).toMatchObject({ ok: true, pending: true })
  await until(() => posts(t.okx, ALGO).length === 1, '收到保护单')
  const [tp, sl] = (result as { ids?: string[] }).ids!
  expect(posts(t.okx, ALGO).map((item) => item.body)).toMatchObject([
    {
      instId: INST,
      algoClOrdId: clientOrderIdOf(tp!),
      ordType: 'oco',
      reduceOnly: true,
      tdMode: 'cross',
      tpTriggerPx: '65000',
      slTriggerPx: '58000',
      sz: '1',
    },
  ])
  expect(orderOf(t, tp)?.price).toBe('65000')
  expect(orderOf(t, sl)?.stopPrice).toBe('58000')
})

it('已成交随单腿原地启用自动保本，最新价到达后才改交易所止损', async () => {
  const t = await start()
  const stopId = await long(t)
  const path = '/api/v5/trade/amend-algos'
  const autoStop = { breakeven: { unit: 'percent', after: '1', offset: '0' } }
  expect(await t.send('protection.set', { ...target(t), autoStop })).toMatchObject({ ok: true })
  await until(() => orderOf(t, stopId)?.exit?.auto !== undefined, '规则写入原止损')
  expect(posts(t.okx, ALGO)).toHaveLength(0)
  expect(posts(t.okx, path)).toHaveLength(0)
  await until(() => t.okx.subscriptions.some((item) => item.channel === 'tickers'), '开始订阅最新价')
  t.okx.push('tickers', INST, { data: [{ instId: INST, last: '60600' }] })
  await until(() => orderOf(t, stopId)?.exit?.breakevenDone === true, '保本确认')
  expect(orderOf(t, stopId)?.stopPrice).toBe('60000')
  expect(posts(t.okx, path).map((item) => item.body)).toMatchObject([
    {
      algoClOrdId: clientOrderIdOf(stopId!),
      newSlTriggerPx: '60000',
      newSlOrdPx: '-1',
    },
  ])
})

it('止损的方向按最新价判，标记价和最新价不一样时不误拒', async () => {
  const t = await start()
  await long(t, false)
  await until(() => t.okx.subscriptions.some((item) => item.channel === 'tickers'), '开始订阅最新价')
  // 标记价还是 60000，最新价已经到 60600：60300 在最新价下方，是合法的多头止损
  t.okx.push('tickers', INST, { data: [{ instId: INST, last: '60600' }] })
  await quiet()
  expect(await t.send('protection.set', { ...target(t), stopLoss: '60700' })).toMatchObject({ ok: false })
  expect(await t.send('protection.set', { ...target(t), stopLoss: '60300' })).toMatchObject({ ok: true })
})

it('同时改两边并重提自动规则只发一次，确认后继续盯价', async () => {
  const t = await start()
  await long(t, false)
  const autoStop = { trailing: { unit: 'percent', distance: '1', step: '0.5' } }
  const result = await t.send('protection.set', { ...target(t), takeProfit: '65000', stopLoss: '58000', autoStop })
  const [tp, sl] = (result as { ids?: string[] }).ids!
  await until(() => orderOf(t, sl)?.stopPrice === '58000', '原止损挂出')
  expect((await t.send('protection.set', { ...target(t), takeProfit: '66000', stopLoss: '59000', autoStop })).ok).toBe(
    true,
  )
  await until(() => orderOf(t, sl)?.stopPrice === '59000' && orderOf(t, tp)?.price === '66000', '两腿改价')
  expect(posts(t.okx, '/api/v5/trade/amend-algos').map((item) => item.body)).toMatchObject([
    { algoClOrdId: clientOrderIdOf(tp!), newSlTriggerPx: '59000', newTpTriggerPx: '66000' },
  ])
  t.okx.push('tickers', INST, { data: [{ instId: INST, last: '60600' }] })
  await until(() => orderOf(t, sl)?.stopPrice === '59300', '从新止损推进一档')
})

it('没有保护单的多仓只设止损：发只减仓的止盈止损单，盯价后改得动', async () => {
  const t = await start()
  await long(t, false)
  const autoStop = { trailing: { unit: 'percent', distance: '1', step: '0.5' } }
  const result = await t.send('protection.set', { ...target(t), stopLoss: '58000', autoStop })
  const id = (result as { ids?: string[] }).ids![0]!
  await until(() => posts(t.okx, ALGO).length === 1, '收到止损')
  expect(posts(t.okx, ALGO)[0]!.body).toMatchObject({ ordType: 'conditional', reduceOnly: true, slTriggerPx: '58000' })
  await until(() => t.okx.subscriptions.some((item) => item.channel === 'tickers'), '开始订阅最新价')
  await quiet()
  t.okx.push('tickers', INST, { data: [{ instId: INST, last: '60600' }] })
  await until(() => orderOf(t, id)?.stopPrice === '58300', '推进一档')
})

it('只有止损时补止盈、再单独去掉止盈：重挂一张再撤旧的，止损和自动规则一直在', async () => {
  const t = await start()
  await long(t)
  const autoStop = { trailing: { unit: 'percent', distance: '1', step: '0.5' } }
  expect(await t.send('protection.set', { ...target(t), autoStop })).toMatchObject({ ok: true })
  expect(await t.send('protection.set', { ...target(t), takeProfit: '65000' })).toMatchObject({ ok: true })
  expect(await t.send('protection.set', { ...target(t), takeProfit: null })).toMatchObject({ ok: true })
  expect(posts(t.okx, ALGO).map((item) => item.body)).toMatchObject([
    { ordType: 'oco', sz: '1', tpTriggerPx: '65000', slTriggerPx: '58000' },
    { ordType: 'conditional', sz: '1', slTriggerPx: '58000', reduceOnly: true },
  ])
  const live = t.orders().filter((row) => row.state === 'working')
  expect(live).toMatchObject([{ stopPrice: '58000', exit: { leg: 'stopLoss', auto: autoStop } }])
})

it('两笔入场一笔只有止盈、一笔只有止损，减仓以后止损还在', async () => {
  const t = await start()
  await t.placeReady({ type: 'market', qty: '0.02', takeProfit: '65000' })
  await until(() => t.trades().length === 1, '第一笔成交')
  const second = await t.placeReady({ type: 'market', qty: '0.02', stopLoss: '58000' })
  const id = (second as { ids?: string[] }).ids![1]!
  await until(() => t.trades().length === 2, '第二笔成交')
  await t.place({ side: 'sell', type: 'market', qty: '0.02', reduceOnly: true })
  await until(() => t.trades().length === 3, '减仓')
  await quiet()
  expect(orderOf(t, id)).toMatchObject({ state: 'working', qty: '0.02' })
  expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(0)
})

it('分档第二张被拒：撤掉新挂的，旧止损一直在', async () => {
  const t = await start()
  const placed = await t.placeReady({ type: 'market', qty: '0.02', stopLoss: '57000' })
  const id = (placed as { ids?: string[] }).ids![1]!
  await until(() => t.trades().length === 1, '开仓成交')
  t.okx.account.intercept((path, body) =>
    path === ALGO && (body as { slTriggerPx?: string }).slTriggerPx === '56000'
      ? { code: '51008', msg: 'Insufficient balance' }
      : undefined,
  )
  const result = await t.send('protection.set', {
    ...target(t),
    positionQty: '0.02',
    expectedExits: [{ id, rev: orderOf(t, id)!.rev }],
    levels: [
      { qty: '0.01', takeProfit: '64000', stopLoss: '58000' },
      { qty: '0.01', takeProfit: '65000', stopLoss: '56000' },
    ],
  })
  expect(result).toMatchObject({ ok: false, partial: { unknown: [], unrestored: [] } })
  expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(1)
  expect(posts(t.okx, ALGO)).toHaveLength(2)
  expect(t.orders().filter((row) => row.state === 'working')).toMatchObject([{ id, stopPrice: '57000' }])
})

it('换档路上断线：断开、重连，每一刻都有一张 58000 的止损', async () => {
  const t = await start()
  await long(t)
  const covered = () => t.orders().some((row) => row.state === 'working' && row.stopPrice === '58000')
  let cut = false
  t.okx.account.intercept((path) => {
    if (path === ALGO && !cut) {
      cut = true
      setTimeout(() => t.manager.disconnect('c1'), 0)
    }
    return undefined
  })
  void t.send('protection.set', { ...target(t), takeProfit: '65000' })
  await until(() => cut, '新单发出')
  await quiet()
  expect(covered()).toBe(true)
  t.manager.connect('c1')
  await until(() => {
    expect(covered()).toBe(true)
    return t.manager.tradeSession() !== null
  }, '重连')
  await quiet()
  expect(covered()).toBe(true)
})

/** 限价单不带止盈止损，挂着以后再补：由网关代管，成交后各发一张。 */
async function heldLegs(t: Rig, legs: { takeProfit?: string; stopLoss: string }, field = 'slTriggerPx') {
  const placed = await t.placeReady({ qty: '0.02', price: '50000' })
  const id = (placed as { id: string }).id
  await until(() => orderOf(t, id)?.exchangeOrderId?.startsWith('FO') === true, '挂单')
  expect(await t.send('order.brackets', { order: id, ...legs })).toMatchObject({ ok: true })
  t.okx.account.fill(orderOf(t, id)!.exchangeOrderId!, { tradeId: 'F1', px: '50000', sz: '2' })
  t.okx.account.setPosition({ posId: 'P-BTC-USDT-SWAP-net', instId: INST, pos: '2', avgPx: '50000' })
  await until(() => posts(t.okx, ALGO).some((item) => field in (item.body as object)), '止损发出')
  await quiet()
  const live = () => t.orders().filter((row) => row.state === 'working')
  return { live, stopLeg: () => live().find((row) => row.type === 'stop') }
}

it('代管的止损成交后改价：交易所那张真的跟着动', async () => {
  const t = await start()
  const legs = await heldLegs(t, { stopLoss: '48000' })
  expect(posts(t.okx, ALGO).at(-1)!.body).toMatchObject({ ordType: 'conditional', slTriggerPx: '48000' })
  expect(await t.send('protection.set', { ...target(t), stopLoss: '49000' })).toMatchObject({ ok: true })
  await until(() => legs.stopLeg()?.stopPrice === '49000', '改价')
  const body = posts(t.okx, '/api/v5/trade/amend-algos').at(-1)!.body
  expect(body).toMatchObject({ newSlTriggerPx: '49000' })
  expect(body).not.toHaveProperty('newTriggerPx')
})

it('代管的止盈止损去掉一边：去掉的是选的那边，另一边还在', async () => {
  const t = await start()
  const legs = await heldLegs(t, { takeProfit: '65000', stopLoss: '48000' })
  expect(legs.live()).toHaveLength(2)
  expect(await t.send('protection.set', { ...target(t), takeProfit: null })).toMatchObject({ ok: true })
  await quiet()
  expect(legs.live()).toMatchObject([{ type: 'stop', stopPrice: '48000' }])
})

it('已有浮盈才开、或手动挪过再重新启动移动止损：从现价算，止损不跳到现价跟前', async () => {
  const t = await start()
  const id = await long(t)
  const autoStop = { trailing: { unit: 'percent', distance: '1', step: '1' } }
  await until(() => t.okx.subscriptions.some((item) => item.channel === 'tickers'), '订阅最新价')
  const tick = async (last: string) => {
    t.okx.push('tickers', INST, { data: [{ instId: INST, last }] })
    await quiet()
  }
  await tick('66000')
  expect(await t.send('protection.set', { ...target(t), stopLoss: '63900', autoStop })).toMatchObject({ ok: true })
  await quiet()
  await tick('66001')
  expect(orderOf(t, id)?.stopPrice).toBe('63900')
  await tick('66660')
  expect(orderOf(t, id)?.stopPrice).toBe('64560')
})

it('双向持仓的代管止损是计划单：改价改的是计划单的触发价', async () => {
  const t = await start({ hedge: true })
  await heldLegs(t, { stopLoss: '48000' }, 'triggerPx')
  const id = t.orders().find((row) => row.type === 'stop')!.id
  expect(await t.send('order.amend', { order: id, patch: { stopPrice: '48500' } })).toMatchObject({ ok: true })
  await until(() => orderOf(t, id)?.stopPrice === '48500', '改价')
  const body = posts(t.okx, '/api/v5/trade/amend-algos').at(-1)!.body
  expect(body).toMatchObject({ newTriggerPx: '48500' })
  expect(body).not.toHaveProperty('newSlTriggerPx')
})

it('移动止损跑着，改止损价的同时补止盈：进观察模式，不会被下一笔价推回去', async () => {
  const t = await start()
  await long(t)
  const autoStop = { trailing: { unit: 'percent', distance: '1', step: '1' } }
  expect(await t.send('protection.set', { ...target(t), autoStop })).toMatchObject({ ok: true })
  await until(() => t.okx.subscriptions.some((item) => item.channel === 'tickers'), '订阅最新价')
  const tick = async (last: string) => {
    t.okx.push('tickers', INST, { data: [{ instId: INST, last }] })
    await quiet()
  }
  const stopLeg = () => t.orders().find((row) => row.type === 'stop' && row.state === 'working')
  await tick('66000')
  expect(stopLeg()?.stopPrice).toBe('64000')
  expect(await t.send('protection.set', { ...target(t), stopLoss: '62000', takeProfit: '70000' })).toMatchObject({
    ok: true,
  })
  await tick('66700')
  expect(stopLeg()).toMatchObject({ stopPrice: '62000', exit: { watching: true } })
})

it('换档途中旧止损触发、仓位没了：新挂的保护单跟着收掉', async () => {
  const t = await start()
  await long(t, false)
  await t.send('protection.set', { ...target(t), stopLoss: '58000' })
  await quiet()
  const old = (posts(t.okx, ALGO)[0]!.body as { algoClOrdId: string }).algoClOrdId
  let hit = false
  t.okx.account.intercept((path) => {
    if (path === CANCEL_ALGO && !hit) {
      hit = true
      t.okx.account.triggerAlgo(old, 'sl')
    }
    return undefined
  })
  await t.send('protection.set', { ...target(t), takeProfit: '65000' })
  expect(hit).toBe(true)
  await until(() => t.okx.account.positionSize(INST) === '0', '仓位归零')
  await until(() => t.orders().every((row) => row.state !== 'working'), '残单收掉', 3000)
}, 20_000)

it('触发价从标记价切回最新价以后，还能接着改止损价', async () => {
  const t = await start()
  await long(t)
  expect(await t.send('protection.set', { ...target(t), stopLoss: '58000', stopLossTrigger: 'mark' })).toMatchObject({
    ok: true,
  })
  const stop = () => t.orders().find((row) => row.type === 'stop' && row.state === 'working')!
  await until(() => stop()?.triggerPxType === 'mark', '改成标记价')
  await quiet()
  expect(await t.send('order.amend', { order: stop().id, patch: { triggerPxType: 'last' } })).toMatchObject({
    ok: true,
  })
  await until(() => stop().triggerPxType === undefined, '切回最新价')
  await quiet()
  expect(await t.send('order.amend', { order: stop().id, patch: { stopPrice: '57000' } })).toMatchObject({ ok: true })
  await until(() => stop().stopPrice === '57000', '改价')
})

it('自动改单碰上限频：规则不停，下一笔价接着移', async () => {
  const t = await start()
  const id = await long(t)
  const autoStop = { trailing: { unit: 'percent', distance: '1', step: '1' } }
  expect(await t.send('protection.set', { ...target(t), autoStop })).toMatchObject({ ok: true })
  await until(() => t.okx.subscriptions.some((item) => item.channel === 'tickers'), '订阅最新价')
  let limited = 0
  t.okx.account.intercept((path) =>
    path === '/api/v5/trade/amend-algos' && limited++ === 0 ? { code: '50011', msg: 'Too Many Requests' } : undefined,
  )
  for (const last of ['60600', '60601']) {
    t.okx.push('tickers', INST, { data: [{ instId: INST, last }] })
    await quiet()
  }
  expect(orderOf(t, id)).toMatchObject({ stopPrice: '58600' })
  expect(orderOf(t, id)?.exit?.fault).toBeUndefined()
})

it('持仓减半时按组缩量，平掉后只撤一次', async () => {
  const t = await start()
  await t.placeReady({ type: 'market', qty: '0.02' })
  await until(() => t.trades().length === 1, '多仓成交')
  const result = await t.send('protection.set', { ...target(t), takeProfit: '65000', stopLoss: '58000' })
  const ids = (result as { ids?: string[] }).ids!
  await until(() => ids.every((id) => orderOf(t, id)?.qty === '0.02'), '两腿挂出')
  const reduce = () => t.place({ side: 'sell', type: 'market', qty: '0.01', reduceOnly: true })
  expect((await reduce()).ok).toBe(true)
  await until(() => ids.every((id) => orderOf(t, id)?.qty === '0.01'), '两腿一起缩量')
  expect(posts(t.okx, '/api/v5/trade/amend-algos').map((item) => item.body)).toEqual([
    { instId: INST, algoClOrdId: clientOrderIdOf(ids[0]!), newSz: '1' },
  ])
  expect((await reduce()).ok).toBe(true)
  await until(() => ids.every((id) => orderOf(t, id)?.state === 'canceled'), '平仓撤两腿')
  expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(1)
})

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

  it('反手还没走完又点平仓：平掉就停，不反向开', async () => {
    const t = await start()
    await long(t, false)
    const [reversed, closed] = await Promise.all([
      t.send('position.reverse', target(t)),
      t.send('position.close', target(t)),
    ])
    expect([reversed.ok, closed.ok]).toEqual([true, true])
    await until(() => t.okx.account.positionSize(INST) === '0', '平掉')
    await quiet()
    expect(t.okx.account.positionSize(INST)).toBe('0')
  })
})

describe('平仓、反手有了成交才撤止损', () => {
  it('反手已经平掉、旧止损还没撤完时点平仓：最后停在空仓', async () => {
    const t = await start()
    await long(t)
    // 撤单没有回话，查单也卡着：结果一直没出来
    t.okx.account.dropNextResponse(CANCEL_ALGO, { process: false })
    const release = t.okx.account.holdAlgoQueries()
    await t.send('position.reverse', target(t))
    await until(() => t.okx.account.algoQueries().length > 0, '去查止损')
    // 第一次撤止损没有回话，服务会再撤一次；反手办完了再平，照那时的仓位平掉
    expect(await t.send('position.close', target(t))).toMatchObject({ ok: true })
    release()
    await quiet()
    expect(t.okx.account.positionSize(INST)).toBe('0')
    // 开、平、反向开、再平，各一张
    expect(posts(t.okx, ORDER)).toHaveLength(4)
  })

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

  /** 只减仓的止盈、没勾只减仓的止损（备注冒充保护单）、限价买单各一张。 */
  async function crowd(t: Rig) {
    const rows = [
      { side: 'sell', type: 'limit', qty: '0.01', price: '70000', reduceOnly: true },
      { side: 'sell', type: 'stop', qty: '0.01', stopPrice: '55000', comment: '保护单：止损' },
      { side: 'buy', type: 'limit', qty: '0.01', price: '50000' },
    ]
    const ids: string[] = []
    for (const row of rows) ids.push((await t.place(row)).id!)
    await received(t.okx, ORDER, 3)
    await received(t.okx, ALGO)
    await quiet()
    return ids
  }

  it('平仓：普通挂单先撤干净，再发只减仓市价单；止损等仓位没了才撤', async () => {
    const t = await start()
    const sl = await long(t)
    const ids = await crowd(t)
    const before = t.okx.account.writes().length
    const asked = t.okx.requests.length
    expect((await t.send('position.close', target(t))).ok).toBe(true)
    await until(() => [sl, ...ids].every((id) => orderOf(t, id)?.state === 'canceled'), '残留的单都撤掉')
    // OKX 每 2 秒只让查 20 次，7 类全查三遍就超了（#3636）
    const looks = t.okx.requests.slice(asked).filter((item) => item.path === '/api/v5/trade/orders-algo-pending')
    expect(looks.length).toBeGreaterThanOrEqual(14)
    expect(looks.length).toBeLessThanOrEqual(18)
    const writes = t.okx.account.writes().slice(before)
    expect(writes.slice(0, 2).map((item) => item.path)).toEqual([CANCEL, CANCEL])
    expect(writes[2]).toMatchObject({
      path: ORDER,
      body: { side: 'sell', ordType: 'market', sz: '1', reduceOnly: true },
    })
    expect(t.okx.account.positionSize(INST)).toBe('0')
  })

  for (const [op, end] of [
    ['position.close', '0'],
    ['position.reverse', '-1'],
  ] as const)
    it(`${op}：反方向的普通限价单先发撤单再平，不会多卖；止损不先撤`, async () => {
      const t = await start()
      const sl = await long(t)
      const limit = await t.place({ side: 'sell', type: 'limit', qty: '0.01', price: '60001' })
      await until(() => orderOf(t, limit.id)?.exchangeOrderId?.startsWith('FO') === true, '限价单认领')
      const before = t.okx.account.writes().length
      expect((await t.send(op, target(t))).ok).toBe(true)
      await until(() => t.okx.account.positionSize(INST) === end, '成交')
      await until(() => orderOf(t, sl)?.state === 'canceled', '止损归零后收掉')
      await quiet()
      const paths = t.okx.account.writes().slice(before)
      expect(paths.map((item) => item.path)).toEqual(
        [CANCEL, ORDER, CANCEL_ALGO, ORDER].slice(0, op === 'position.close' ? 3 : 4),
      )
      expect(orderOf(t, limit.id)?.state).toBe('canceled')
      expect(t.okx.account.positionSize(INST)).toBe(end)
    })

  it('平仓被拒：先撤掉的限价单不挂回，原因里写明撤了哪张；止损还在', async () => {
    const t = await start()
    const sl = await long(t)
    const limit = await t.place({ side: 'sell', type: 'limit', qty: '0.01', price: '60001' })
    await until(() => orderOf(t, limit.id)?.exchangeOrderId?.startsWith('FO') === true, '限价单认领')
    t.okx.account.intercept((path) => (path === ORDER ? { code: '50011', msg: 'Too Many Requests' } : undefined))
    const closed = await t.send('position.close', target(t))
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '平仓被拒')
    await until(() => orderOf(t, limit.id)?.state === 'canceled', '限价单撤掉')
    await quiet()
    expect(orderOf(t, closed.id)?.comment).toMatch(/Too Many Requests.*0\.01 @ 60001/)
    expect(orderOf(t, sl)?.state).toBe('working')
    expect(posts(t.okx, ORDER)).toHaveLength(3)
  })

  it('先撤的限价单没撤成：平仓照发，仓位归零后再撤一次，还不行就提醒', async () => {
    const t = await start()
    await long(t)
    const limit = await t.place({ side: 'sell', type: 'limit', qty: '0.01', price: '60001' })
    await until(() => orderOf(t, limit.id)?.exchangeOrderId?.startsWith('FO') === true, '限价单认领')
    t.okx.account.intercept((path) => (path === CANCEL ? { code: '50001', msg: 'Unavailable' } : undefined))
    expect(await t.send('position.close', target(t))).toMatchObject({ ok: true, leftover: true })
    await until(() => orderOf(t, limit.id)?.cancelFailed?.includes('Unavailable') === true, '记下原因')
    expect(t.okx.account.positionSize(INST)).toBe('0')
    // 平仓前在两秒内最多试三次（direct.ts 的 DROP_MS、ROUNDS），机器忙时可能只来得及试一次；仓位没了再试一次
    const sent = t.okx.account.writes().flatMap(({ path }) => (path === CANCEL || path === ORDER ? [path] : []))
    const closed = sent.lastIndexOf(ORDER)
    const before = sent.slice(0, closed).filter((path) => path === CANCEL).length
    expect(before).toBeGreaterThanOrEqual(1)
    expect(before).toBeLessThanOrEqual(3)
    expect(sent.slice(closed + 1)).toEqual([CANCEL])
  })

  it('平仓被限流拒掉（50011）：止损都还在，先撤掉的两张限价单写进原因', async () => {
    const t = await start()
    const sl = await long(t)
    const ids = await crowd(t)
    t.okx.account.intercept((path) => (path === ORDER ? { code: '50011', msg: 'Too Many Requests' } : undefined))
    const closed = await t.send('position.close', target(t))
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '平仓被拒')
    await quiet()
    expect([sl, ...ids].map((id) => orderOf(t, id)?.state)).toEqual(['working', 'canceled', 'working', 'canceled'])
    expect(posts(t.okx, CANCEL_ALGO)).toEqual([])
    expect(orderOf(t, closed.id)?.comment).toMatch(/Too Many Requests(?=.*0\.01 @ 70000)(?=.*0\.01 @ 50000)/)
  })

  it('平仓单还在路上时新挂的、没勾只减仓的止损：不冒充保护单，平掉以后记在单上提醒', async () => {
    const t = await start()
    await long(t)
    const release = t.okx.holdOrders()
    const closed = await t.send('position.close', target(t))
    // 比仓位大：不超过仓位的条件单网关会自己带上只减仓（#1991）
    const loose = await t.place({
      side: 'sell',
      type: 'stop',
      qty: '0.02',
      stopPrice: '55000',
      comment: '保护单：止损',
    })
    release()
    expect([closed.ok, loose.ok]).toEqual([true, true])
    await until(() => (orderOf(t, loose.id)?.cancelFailed ?? '') !== '', '记下提醒')
    expect(orderOf(t, loose.id)).toMatchObject({ state: 'working', side: 'sell', qty: '0.02', stopPrice: '55000' })
    expect(orderOf(t, loose.id)?.exit).toBeUndefined()
  })

  it('锁着（急停）时没点平仓、仓位没了：止损不自动撤，解锁以后再收', async () => {
    const t = await start()
    const sl = await long(t)
    await t.send('lock.set', { locked: true })
    expect((await t.place({ side: 'sell', type: 'market', qty: '0.01', reduceOnly: true })).ok).toBe(true)
    await until(() => t.trades().length === 2, '平掉')
    await quiet()
    expect(posts(t.okx, CANCEL_ALGO)).toEqual([])
    expect(orderOf(t, sl)?.state).toBe('working')
    await t.send('lock.set', { locked: false })
    await t.place({ side: 'buy', type: 'limit', qty: '0.01', price: '50000' })
    await until(() => orderOf(t, sl)?.state === 'canceled', '解锁后收掉')
  })

  it('平掉以后残留的单撤不掉：每一张都记下原因', async () => {
    const t = await start()
    const sl = await long(t)
    const [, loose, bid] = await crowd(t)
    t.okx.account.intercept((path) =>
      path === CANCEL_ALGO || path === CANCEL ? { code: '50001', msg: 'Unavailable' } : undefined,
    )
    await t.send('position.close', target(t))
    const stuck = [sl, loose, bid]
    await until(() => stuck.every((id) => orderOf(t, id)?.cancelFailed?.includes('Unavailable')), '每张都记下')
    expect(t.okx.account.positionSize(INST)).toBe('0')
  })

  it('反手：挂着的单都在仓位归零以后撤干净，再开反向仓', async () => {
    const t = await start()
    const sl = await long(t)
    const ids = await crowd(t)
    expect((await t.send('position.reverse', target(t))).ok).toBe(true)
    await until(() => t.okx.account.positionSize(INST) === '-1', '反手成交')
    expect([sl, ...ids].map((id) => orderOf(t, id)?.state)).toEqual(Array(4).fill('canceled'))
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
    const open = t.orders().find((order) => order.comment.includes('没有反向开仓'))
    expect(open).toMatchObject({ state: 'rejected' })
    expect(open?.comment).toContain('58000')
  })
})

describe('反手的平仓单到达时，买入条件单先触发了', () => {
  it('平仓单成交了、仓位还在：不反向开，也不说已平', async () => {
    const t = await start()
    await long(t, false)
    const extra = await t.place({ side: 'buy', type: 'stop', qty: '0.01', stopPrice: '61000' })
    await received(t.okx, ALGO)
    await quiet()
    t.okx.account.intercept((path) => {
      // 先撤它也撤不掉
      if (path === CANCEL_ALGO) return { code: '50001', msg: 'Unavailable' }
      if (path === ORDER) {
        t.okx.account.intercept(null)
        t.okx.account.triggerAlgo(clientOrderIdOf(extra.id!))
      }
      return undefined
    })
    await t.send('position.reverse', target(t))
    await until(() => t.orders().some((order) => order.comment.includes('没有反向开仓')), '反手停下')
    const comment = t.orders().find((order) => order.comment.includes('没有反向开仓'))!.comment
    expect(comment).toContain('现在还有多 0.01')
    expect(comment).not.toContain('已平')
    expect(t.okx.account.positionSize(INST)).toBe('1')
  })
})

describe('撤带止损的买单时它抢先成交了一部分', () => {
  it('台账以交易所查回来的为准：止损还在，护着成交的那部分', async () => {
    const t = await start()
    const bid = await t.placeReady({ side: 'buy', type: 'limit', qty: '0.02', price: '50000', stopLoss: '48000' })
    const sl = (bid as { ids?: string[] }).ids![1]
    await until(() => !!orderOf(t, bid.id)?.exchangeOrderId, '买单挂上')
    t.okx.account.intercept((path) => {
      if (path === CANCEL) {
        t.okx.account.fill(orderOf(t, bid.id)!.exchangeOrderId!, { tradeId: 'TBID', px: '50000', sz: '1' })
        t.okx.account.setPosition({ posId: `P-${INST}-net`, instId: INST, pos: '1', avgPx: '50000' })
      }
      return undefined
    })
    await t.send('order.cancel', { order: bid.id })
    await until(() => orderOf(t, bid.id)?.state === 'canceled', '余量撤掉')
    await quiet()
    expect(orderOf(t, bid.id)?.filledQty).toBe('0.01')
    expect(orderOf(t, sl)).toMatchObject({ state: 'working', qty: '0.01', stopPrice: '48000' })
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
    const closed = await sellSpot(t)
    expect(closed.ok).toBe(true)
    await until(() => orderOf(t, closed.id)?.state === 'filled', '平仓成交')
    expect(orderOf(t, sl)?.state).toBe('canceled')
    expect(posts(t.okx, ORDER)[1].body).toMatchObject({ side: 'sell', sz: '0.01' })
    await quiet()
    expect(posts(t.okx, ALGO)).toHaveLength(0)
  })

  it('只卖一部分：占着币的止损先撤，卖完不挂回：留着的话之后还会卖，卖的可能是原有的币', async () => {
    const t = await start()
    await t.placeReady({ instrument: SPOT, type: 'market', qty: '0.02', stopLoss: '58000' })
    await until(() => t.trades().length === 1, '现货开仓成交')
    t.okx.account.setBalance('BTC', '0.02', { available: '0' })
    await until(() => available(t) === '0', '余额冻结写进台账')
    t.okx.account.intercept((path) => {
      if (path === CANCEL_ALGO) t.okx.account.setBalance('BTC', '0.02')
      return undefined
    })
    expect(await sellSpot(t, '0.005')).toMatchObject({ ok: true })
    await until(() => t.trades().length === 2, '卖掉了')
    expect(posts(t.okx, ORDER).at(-1)!.body).toMatchObject({ side: 'sell', sz: '0.005' })
    await quiet()
    expect(posts(t.okx, ALGO)).toEqual([])
    expect(t.orders().filter((order) => order.type === 'stop' && order.state === 'working')).toEqual([])
  })

  it('卖不出去：立刻按原价把止损挂回', async () => {
    const t = await start()
    await spotLong(t)
    t.okx.account.intercept((path) => {
      if (path === CANCEL_ALGO) t.okx.account.setBalance('BTC', '0.01')
      return path === ORDER ? { code: '51008', msg: 'Insufficient balance' } : undefined
    })
    const closed = await sellSpot(t)
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '卖单被拒')
    await received(t.okx, ALGO)
    expect(posts(t.okx, ALGO)[0].body).toMatchObject({ side: 'sell', sz: '0.01', slTriggerPx: '50000' })
    await quiet()
    expect(t.orders().filter((order) => order.type === 'stop' && order.state === 'working')).toHaveLength(1)
  })

  /** 平仓的卖单第一次被限流拒掉（50011）；撤掉止盈止损就解冻。 */
  function refuseOnce(t: Rig, qty: string) {
    let refused = false
    t.okx.account.intercept((path) => {
      if (path === CANCEL_ALGO) t.okx.account.setBalance('BTC', qty)
      if (path !== ORDER || refused) return undefined
      refused = true
      return { code: '50011', msg: 'Too Many Requests' }
    })
  }
  const sold = (t: Rig) =>
    t.okx.account
      .allFills()
      .filter((item) => item.side === 'sell')
      .reduce((sum, item) => sum + Number(item.fillSz), 0)

  it('一笔带止盈止损、一笔不带，平仓被拒：挂回的还是一项 OCO、同数量同价；止盈成交后止损跟着没，不会多卖', async () => {
    const t = await start()
    await t.placeReady({ instrument: SPOT, type: 'market', qty: '0.01', takeProfit: '65000', stopLoss: '58000' })
    await t.place({ instrument: SPOT, type: 'market', qty: '0.01' })
    await until(() => t.trades().length === 2, '两笔成交')
    t.okx.account.setBalance('BTC', '0.02', { available: '0.01' })
    await until(() => available(t) === '0.01', '余额冻结写进台账')
    refuseOnce(t, '0.02')
    const closed = await sellSpot(t)
    await received(t.okx, ALGO)
    await quiet()
    expect(posts(t.okx, ALGO).map((item) => item.body)).toMatchObject([
      { ordType: 'oco', side: 'sell', sz: '0.01', tpTriggerPx: '65000', slTriggerPx: '58000' },
    ])
    const legs = t.orders().filter((order) => order.freed && order.type !== 'market')
    expect(legs.map((order) => order.state)).toEqual(['working', 'working'])
    expect(orderOf(t, closed.id)?.lostStop).toBeUndefined()
    t.okx.account.triggerAlgo((posts(t.okx, ALGO)[0].body as { algoClOrdId: string }).algoClOrdId, 'tp')
    await until(
      () => t.orders().filter((order) => order.freed && order.state === 'canceled').length === 1,
      '止损跟着没',
    )
    expect(sold(t)).toBeCloseTo(0.01)
    // 再平一次：挂回的那项已经用掉，只卖剩下的
    t.okx.account.setBalance('BTC', '0.01')
    await until(() => available(t) === '0.01', '余额')
    await sellSpot(t)
    await until(() => Math.abs(sold(t) - 0.02) < 1e-9, '剩下的卖掉')
  })

  it('挂回以后再平仓：挂回的那一项照样能撤、能卖', async () => {
    const t = await start()
    await t.placeReady({ instrument: SPOT, type: 'market', qty: '0.02', takeProfit: '65000', stopLoss: '58000' })
    await until(() => t.trades().length === 1, '现货开仓成交')
    t.okx.account.setBalance('BTC', '0.02', { available: '0' })
    await until(() => available(t) === '0', '余额冻结写进台账')
    refuseOnce(t, '0.02')
    await sellSpot(t)
    await received(t.okx, ALGO)
    await quiet()
    const again = await sellSpot(t)
    expect(again.ok).toBe(true)
    await until(() => orderOf(t, again.id)?.state === 'filled', '卖掉')
    expect(sold(t)).toBeCloseTo(0.02)
    // 成交入账以后才算得出还剩多少、要不要再挂
    await until(() => !t.orders().some((order) => order.freed && order.state === 'working'), '收尾')
    expect(posts(t.okx, ALGO)).toHaveLength(1)
  })

  it('查挂单的额度刚用光时平仓：等窗口过去照样能卖，不说「挂单刚变了」', async () => {
    const t = await start()
    await t.placeReady({ instrument: SPOT, type: 'market', qty: '0.02', stopLoss: '58000' })
    await until(() => t.trades().length === 1, '现货开仓成交')
    t.okx.account.setBalance('BTC', '0.02', { available: '0' })
    await until(() => available(t) === '0', '余额冻结写进台账')
    t.okx.account.intercept((path) => {
      if (path === CANCEL_ALGO) t.okx.account.setBalance('BTC', '0.02')
      return undefined
    })
    const { urgent } = createOkxPrivateRest({ credentials: FAKE_CREDENTIALS, env: 'demo', baseUrl: t.okx.url })
    const { limit } = OKX_RULES.demo.pools['GET /api/v5/trade/orders-algo-pending']!
    await Promise.allSettled(Array.from({ length: limit }, () => urgent.pendingAlgos('trigger')))
    expect(await sellSpot(t)).toMatchObject({ ok: true })
  })

  it('只有止盈：挂回的还是只有止盈的一项', async () => {
    const t = await start()
    await t.placeReady({ instrument: SPOT, type: 'market', qty: '0.02', takeProfit: '65000' })
    await until(() => t.trades().length === 1, '现货开仓成交')
    t.okx.account.setBalance('BTC', '0.02', { available: '0' })
    await until(() => available(t) === '0', '余额冻结写进台账')
    refuseOnce(t, '0.02')
    await sellSpot(t)
    await received(t.okx, ALGO)
    expect(posts(t.okx, ALGO)[0].body).toMatchObject({ ordType: 'conditional', sz: '0.02', tpTriggerPx: '65000' })
    expect(posts(t.okx, ALGO)[0].body).not.toHaveProperty('slTriggerPx')
  })

  it('两笔各带各的，挂回时后一项被拒：被拒的那张留着原因，界面据此提醒', async () => {
    const t = await start()
    await t.placeReady({ instrument: SPOT, type: 'market', qty: '0.01', takeProfit: '65000', stopLoss: '58000' })
    await t.place({ instrument: SPOT, type: 'market', qty: '0.01', takeProfit: '66000' })
    await until(() => t.trades().length === 2, '两笔成交')
    t.okx.account.setBalance('BTC', '0.02', { available: '0' })
    await until(() => available(t) === '0', '余额冻结写进台账')
    t.okx.account.intercept((path, body) => {
      if (path === CANCEL_ALGO) t.okx.account.setBalance('BTC', '0.02')
      if (path === ORDER) return { code: '50011', msg: 'Too Many Requests' }
      return path === ALGO && (body as { tpTriggerPx: string }).tpTriggerPx === '66000'
        ? { code: '51008', msg: 'Insufficient balance' }
        : undefined
    })
    await sellSpot(t)
    const back = () => t.orders().filter((order) => order.freed && order.type !== 'market')
    await until(() => back().some((order) => order.state === 'rejected'), '后一项被拒')
    // 同一毫秒记下的几张在列表里先后不定，只看各自的结果
    expect(Object.fromEntries(back().map((order) => [order.stopPrice ?? order.price, order.state]))).toEqual({
      65000: 'working',
      58000: 'working',
      66000: 'rejected',
    })
  })

  it('卖不出去，挂着的买单一张没动', async () => {
    const t = await start()
    await spotLong(t)
    const bid = await t.place({ instrument: SPOT, side: 'buy', type: 'limit', qty: '0.01', price: '49000' })
    await received(t.okx, ORDER, 2)
    refuseOnce(t, '0.01')
    await sellSpot(t)
    await received(t.okx, ALGO)
    await quiet()
    expect(posts(t.okx, CANCEL)).toEqual([])
    expect(orderOf(t, bid.id)?.state).toBe('working')
  })

  it('撤止损被限流、查单也失败：不卖、不挂，写明这笔没有止损；用户后来自己撤掉也不替他挂', async () => {
    const t = await start()
    const sl = await spotLong(t)
    t.okx.account.intercept((path) => (path === CANCEL_ALGO ? { code: '50011', msg: 'Too Many Requests' } : undefined))
    t.okx.account.failAlgoQueries(true)
    const closed = await sellSpot(t)
    await until(() => !!orderOf(t, closed.id)?.lostStop, '记下没有止损')
    expect(orderOf(t, closed.id)?.state).toBe('rejected')
    t.okx.account.intercept(null)
    t.okx.account.cancelAlgo(clientOrderIdOf(sl))
    await until(() => orderOf(t, sl)?.state === 'canceled', '止损撤掉写进台账')
    await quiet()
    expect(posts(t.okx, ALGO)).toEqual([])
    expect(posts(t.okx, ORDER)).toHaveLength(1)
  })

  it('撤单请求到之前用户自己在 OKX 撤掉了：不替他挂回，写明这笔没有止损', async () => {
    const t = await start()
    const sl = await spotLong(t)
    t.okx.account.intercept((path) => {
      if (path === ORDER) return { code: '50011', msg: 'Too Many Requests' }
      if (path !== CANCEL_ALGO) return undefined
      t.okx.account.setBalance('BTC', '0.01')
      t.okx.account.cancelAlgo(clientOrderIdOf(sl))
      return { code: '51400', msg: 'canceled' }
    })
    const closed = await sellSpot(t)
    await until(() => !!orderOf(t, closed.id)?.lostStop, '记下没有止损')
    await quiet()
    expect(posts(t.okx, ALGO)).toEqual([])
  })

  for (const refused of [false, true])
    it(`止损限价触发后只成交一半：撤掉剩下的那张委托再卖${refused ? '；卖不出去就写明没有止损' : ''}`, async () => {
      const t = await start()
      expect((await t.placeReady({ instrument: SPOT, type: 'market', qty: '0.02' })).ok).toBe(true)
      await until(() => t.trades().length === 1, '现货开仓成交')
      t.okx.account.setBalance('BTC', '0.02')
      await until(() => available(t) === '0.02', '余额写进台账')
      const stop = { instrument: SPOT, side: 'sell', type: 'stop_limit', qty: '0.02', stopPrice: '58000' }
      const sl = (await t.place({ ...stop, price: '57000' })).id!
      await received(t.okx, ALGO)
      await quiet()
      const fired = t.okx.account.triggerAlgo(clientOrderIdOf(sl), undefined, { fill: false })
      t.okx.account.fill(fired, { tradeId: 'THALF', px: '57000', sz: '0.01' })
      t.okx.account.setBalance('BTC', '0.01', { available: '0' })
      await until(() => orderOf(t, sl)?.filledQty === '0.01' && available(t) === '0', '止损成交一半')
      t.okx.account.intercept((path) => {
        if (path === CANCEL) t.okx.account.setBalance('BTC', '0.01')
        return refused && path === ORDER ? { code: '51008', msg: 'Insufficient balance' } : undefined
      })
      const closed = await sellSpot(t)
      await until(() => orderOf(t, closed.id)?.state === (refused ? 'rejected' : 'filled'), '平仓有了结果')
      await quiet()
      expect(orderOf(t, sl)).toMatchObject({ state: 'canceled', filledQty: '0.01' })
      expect(posts(t.okx, ORDER).at(-1)!.body).toMatchObject({ side: 'sell', sz: '0.01' })
      expect(posts(t.okx, ALGO)).toHaveLength(1)
      if (refused) expect(orderOf(t, closed.id)?.lostStop).toContain('触发')
    })

  it('止损抢先触发：不再卖一次', async () => {
    const t = await start()
    const sl = await spotLong(t)
    t.okx.account.intercept((path) => {
      if (path !== CANCEL_ALGO) return undefined
      t.okx.account.setBalance('BTC', '0')
      t.okx.account.triggerAlgo(clientOrderIdOf(sl))
      return { code: '51000', msg: 'Algo order does not exist' }
    })
    const closed = await sellSpot(t)
    await until(() => orderOf(t, closed.id)?.endedAt != null, '平仓有了结果')
    await quiet()
    expect(sold(t)).toBeCloseTo(0.01)
    expect(posts(t.okx, ALGO)).toEqual([])
    expect(posts(t.okx, ORDER)).toHaveLength(1)
  })

  it('止损挂回又被拒：只试一次，被拒的那张留着原因', async () => {
    const t = await start()
    await spotLong(t)
    t.okx.account.intercept((path) => {
      if (path === CANCEL_ALGO) t.okx.account.setBalance('BTC', '0.01')
      return path === ORDER || path === ALGO ? { code: '51008', msg: 'Insufficient balance' } : undefined
    })
    await sellSpot(t)
    await until(
      () => t.orders().some((order) => order.freed && order.state === 'rejected' && order.type === 'stop'),
      '挂回被拒',
    )
    await quiet()
    expect(posts(t.okx, ALGO)).toHaveLength(1)
  })

  it('止损撤不掉、查到还好好挂着：不卖，止损还在，平仓写明原因', async () => {
    const t = await start()
    const sl = await spotLong(t)
    t.okx.account.intercept((path) => (path === CANCEL_ALGO ? { code: '50001', msg: 'Unavailable' } : undefined))
    const closed = await sellSpot(t)
    await until(() => orderOf(t, closed.id)?.state === 'rejected', '平仓写明没做成')
    expect(orderOf(t, closed.id)?.comment).toContain('Unavailable')
    expect(orderOf(t, closed.id)?.lostStop).toBeUndefined()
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

describe('重连没读全成交：止损不撤（#1992）', () => {
  /** 断线期间在 OKX 上成交 501 笔、净数量没变：最早一笔买入排在最近 500 笔外面。 */
  function churn(t: Rig, instId: string, unit: string, double: string) {
    const api = t.okx.account
    const rest = { ts: String(Date.now()) }
    api.placeOrder({ ordId: 'X-B', instId, side: 'buy', sz: '900', px: '59000' }, { push: false })
    api.placeOrder({ ordId: 'X-S', instId, side: 'sell', sz: '900', px: '59000' }, { push: false })
    let seq = 0
    const fill = (ordId: string, sz: string) =>
      api.fill(ordId, { tradeId: `X-${(seq += 1)}`, px: '59000', sz, rest }, { push: false })
    fill('X-B', unit)
    fill('X-S', unit)
    fill('X-B', double)
    fill('X-S', unit)
    fill('X-S', unit)
    for (let index = 0; index < 248; index += 1) {
      fill('X-B', unit)
      fill('X-S', unit)
    }
  }

  it('现货：台账净数量是零也不撤，补齐以后仓位和止损都在；真卖掉了再撤', async () => {
    const t = await start()
    const sl = await spotLong(t)
    churn(t, 'BTC-USDT', '0.01', '0.02')
    t.okx.dropSockets()
    await until(() => t.trades().length >= 501, '补回最近 500 笔')
    expect(orderOf(t, sl)?.state).toBe('working')
    await until(() => t.trades().length === 502, '接着读，漏的那笔也补回来')
    expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(0)
    await quiet()
    expect(orderOf(t, sl)?.state).toBe('working')
    const last = { tradeId: 'X-LAST', px: '59000', sz: '0.01', rest: { ts: String(Date.now()) } }
    t.okx.account.fill('X-S', last, { push: false })
    // 连上了、成交还没读到：台账还有仓位，止损不动
    const release = t.okx.holdPath('/api/v5/trade/fills')
    t.okx.dropSockets()
    await quiet()
    expect(orderOf(t, sl)?.state).toBe('working')
    release()
    await until(() => orderOf(t, sl)?.state === 'canceled', '真卖掉了，止损撤掉')
  })

  it('永续：交易所说仓位还在，不撤', async () => {
    const t = await start()
    const sl = await long(t)
    churn(t, INST, '1', '2')
    t.okx.dropSockets()
    await until(() => t.trades().length === 502, '补齐')
    await quiet()
    expect(posts(t.okx, CANCEL_ALGO)).toHaveLength(0)
    expect(orderOf(t, sl)?.state).toBe('working')
  })

  it('永续平掉了：别的品种没读全不耽误撤残留的止损，不会触发成反向仓', async () => {
    for (const bracket of [false, true]) {
      const t = await start()
      const leg = await long(t, bracket)
      const stopId = bracket
        ? leg
        : ((await t.placeReady({ side: 'sell', type: 'stop', stopPrice: '55000', qty: '0.02' })) as { id?: string }).id
      await quiet()
      churn(t, 'BTC-USDT', '0.01', '0.02')
      t.okx.dropSockets()
      await until(() => t.trades().length === 502, '补齐现货')
      await quiet()
      expect(orderOf(t, stopId)?.state).toBe('working')
      expect((await t.send('position.close', target(t))).ok).toBe(true)
      await until(() => t.okx.account.positionSize(INST) === '0', '平掉')
      await until(() => orderOf(t, stopId)?.state === 'canceled', '残留的止损撤掉')
      expect(t.okx.account.positionSize(INST)).toBe('0')
      await stop()
    }
  })
})

// 随机测试（exits.hegel.test.ts，#3615）找到的
it('带止盈止损的挂单在 OKX 网页上撤掉：台账里那两条腿跟着结束，不留着装作还有保护', async () => {
  const t = await start()
  const placed = await t.placeReady({ price: '59000', qty: '0.01', takeProfit: '65000', stopLoss: '58000' })
  expect(placed.ok).toBe(true)
  await until(() => t.okx.account.resting().orders.length === 1, '挂到交易所')
  t.okx.account.cancel(t.okx.account.resting().orders[0]!.ordId)
  await until(() => t.orders().every((item) => item.state === 'canceled'), '三张都结束')
})

describe('只撤一条腿，另一条要留着（#3600）', () => {
  it.each([
    ['止盈', 'takeProfit'],
    ['止损', 'stopLoss'],
  ] as const)('永续撤%s：先把另一边另挂好，再撤旧的那张', async (_name, dropped) => {
    const t = await start()
    const placed = await t.placeReady({ type: 'market', qty: '0.01', takeProfit: '65000', stopLoss: '58000' })
    const [, tp, sl] = (placed as { ids?: string[] }).ids!
    await until(() => t.trades().length === 1, '开仓成交')
    const before = t.okx.requests.length
    expect(await t.send('order.cancel', { order: dropped === 'takeProfit' ? tp : sl })).toMatchObject({ ok: true })
    await until(
      () => [tp, sl].every((id) => t.orders().find((row) => row.id === id)?.state === 'canceled'),
      '旧的那张撤掉',
    )
    const live = t.orders().filter((row) => row.state === 'working')
    expect(live).toHaveLength(1)
    expect(live[0]).toMatchObject(
      dropped === 'takeProfit' ? { type: 'stop', stopPrice: '58000' } : { type: 'limit', price: '65000' },
    )
    expect(live[0]!.qty).toBe('0.01')
    const sent = t.okx.requests
      .slice(before)
      .filter((item) => item.method === 'POST')
      .map((item) => item.path)
    expect(sent.filter((path) => path === ALGO || path === CANCEL_ALGO)).toEqual([ALGO, CANCEL_ALGO])
  })

  it('现货撤止盈：不发单，说清原因，两边都还在；全撤照样能撤', async () => {
    const t = await start()
    const placed = await t.placeReady({
      instrument: SPOT,
      type: 'market',
      qty: '0.01',
      takeProfit: '65000',
      stopLoss: '50000',
    })
    const [, tp] = (placed as { ids?: string[] }).ids!
    await until(() => t.trades().length === 1, '现货开仓成交')
    expect(JSON.stringify(await t.send('order.cancel', { order: tp }))).toContain('pairOneSide')
    await quiet()
    expect(posts(t.okx, CANCEL_ALGO)).toEqual([])
    expect(t.orders().filter((row) => row.state === 'working')).toHaveLength(2)
    expect(await t.send('order.cancelAll', { account: t.accountId })).toMatchObject({ ok: true })
    await until(() => t.orders().every((row) => row.state !== 'working'), '两边一起撤掉')
  })
})

describe('换止损途中重启（#3651）', () => {
  const hasLiveStop = (t: Rig) => t.okx.account.resting().algos.some((algo) => algo.slTriggerPx !== undefined)

  it('新止损受理后、撤旧止损前重启：重启后撤掉旧止损，全程至少留一张止损，加仓后触发只平设定数量', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-okx-replace-'))
    const dbPath = join(dir, 'trading.db')
    try {
      const t1 = await start({ path: dbPath })
      const oldStopId = await long(t1)
      await until(() => t1.okx.account.resting().algos.length === 1, '旧止损已在假 OKX 挂出')
      let crashed = false
      let algosAtCrash = 0
      t1.okx.account.intercept((path) => {
        if (path === CANCEL_ALGO && !crashed) {
          crashed = true
          algosAtCrash = t1.okx.account.resting().algos.length
          t1.closeService()
          return { code: '50001', msg: 'Service crashed before cancel' }
        }
        return undefined
      })
      void t1.send('protection.set', { ...target(t1), takeProfit: '65000', stopLoss: '57000' }).catch(() => {})
      await until(() => crashed, '新止损已受理、撤旧止损前崩溃')
      t1.okx.account.intercept(() => undefined)
      // 崩溃瞬间新旧两张止损都在交易所挂着，绝无空窗
      expect(algosAtCrash).toBe(2)
      expect(t1.okx.account.resting().algos).toHaveLength(2)

      const t2 = await t1.restart()
      await until(() => {
        expect(hasLiveStop(t2)).toBe(true)
        return t2.okx.account.resting().algos.length === 1 && orderOf(t2, oldStopId)?.state === 'canceled'
      }, '重启后认出并撤掉多出来的旧止损')
      const [surviving] = t2.okx.account.resting().algos
      expect(surviving).toMatchObject({ slTriggerPx: '57000', sz: '1' })

      // 同方向再加 1 张（总共 2 张），旧止损（58000）已撤不会触发；触发新止损（57000）只平设定的 1 张
      expect((await t2.placeReady({ type: 'market', qty: '0.01' })).ok).toBe(true)
      await until(() => t2.okx.account.positionSize(INST) === '2', '同方向加仓至 2 张')
      expect(t2.okx.account.resting().algos.every((algo) => algo.slTriggerPx !== '58000')).toBe(true)
      t2.okx.account.triggerAlgo(surviving!.algoClOrdId, 'sl')
      await until(() => t2.okx.account.positionSize(INST) === '1', '触发只平设定的 1 张，不因旧止损多平')
    } finally {
      await stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('停机期间新止损在交易所被撤掉：重启核实后不撤旧止损，仓位始终有保护', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-okx-replace-gone-'))
    const dbPath = join(dir, 'trading.db')
    try {
      const t1 = await start({ path: dbPath })
      const oldStopId = await long(t1)
      let crashed = false
      t1.okx.account.intercept((path) => {
        if (path === CANCEL_ALGO && !crashed) {
          crashed = true
          t1.closeService()
          return { code: '50001', msg: 'Service crashed before cancel' }
        }
        return undefined
      })
      void t1.send('protection.set', { ...target(t1), takeProfit: '65000', stopLoss: '57000' }).catch(() => {})
      await until(() => crashed, '新止损受理后、撤旧止损前崩溃')
      t1.okx.account.intercept(() => undefined)
      const addedAlgo = t1.okx.account.resting().algos.find((algo) => algo.slTriggerPx === '57000')
      expect(addedAlgo).toBeDefined()
      // 模拟停机期间新止损在交易所端被撤
      t1.okx.account.cancelAlgo(addedAlgo!.algoClOrdId)

      const t2 = await t1.restart()
      await until(
        () => t2.orders().some((row) => row.stopPrice === '57000' && row.state === 'canceled'),
        '重启核实到新止损已撤',
      )
      await quiet()
      expect(orderOf(t2, oldStopId)?.state).toBe('working')
      expect(t2.okx.account.resting().algos).toMatchObject([{ slTriggerPx: '58000', sz: '1' }])
    } finally {
      await stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('分档换止损第二档被拒、回滚第一档前重启：重启后回滚残缺新档，完整保留原来的全仓止损', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-okx-replace-levels-'))
    const dbPath = join(dir, 'trading.db')
    try {
      const t1 = await start({ path: dbPath })
      const placed = await t1.placeReady({ type: 'market', qty: '0.02', stopLoss: '57000' })
      const oldStopId = (placed as { ids?: string[] }).ids![1]!
      await until(() => t1.trades().length === 1, '开仓 2 张成交')
      let crashed = false
      t1.okx.account.intercept((path, body) => {
        if (path === ALGO && (body as { slTriggerPx?: string }).slTriggerPx === '56000')
          return { code: '51008', msg: 'Insufficient balance' }
        if (path === CANCEL_ALGO && !crashed) {
          crashed = true
          t1.closeService()
          return { code: '50001', msg: 'Service crashed before rollback' }
        }
        return undefined
      })
      void t1
        .send('protection.set', {
          ...target(t1),
          positionQty: '0.02',
          expectedExits: [{ id: oldStopId, rev: orderOf(t1, oldStopId)!.rev }],
          levels: [
            { qty: '0.01', takeProfit: '64000', stopLoss: '58000' },
            { qty: '0.01', takeProfit: '65000', stopLoss: '56000' },
          ],
        })
        .catch(() => {})
      await until(() => crashed, '第一档已挂出、第二档被拒且尚未回滚第一档时崩溃')
      t1.okx.account.intercept(() => undefined)
      expect(t1.okx.account.resting().algos).toHaveLength(2)

      const t2 = await t1.restart()
      await until(() => {
        expect(hasLiveStop(t2)).toBe(true)
        return t2.okx.account.resting().algos.length === 1
      }, '重启后回滚残缺的第一档新保护单')
      expect(orderOf(t2, oldStopId)?.state).toBe('working')
      expect(t2.okx.account.resting().algos).toMatchObject([{ slTriggerPx: '57000', sz: '2' }])
    } finally {
      await stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('停机期间旧止损在交易所被手动撤掉：重启核实新旧单后不撤最后一张新止损', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-okx-replace-old-gone-'))
    const dbPath = join(dir, 'trading.db')
    try {
      const t1 = await start({ path: dbPath })
      const placed = await t1.placeReady({ type: 'market', qty: '0.02', stopLoss: '57000' })
      const oldStopId = (placed as { ids?: string[] }).ids![1]!
      await until(() => t1.trades().length === 1, '开仓 2 张成交')
      let crashed = false
      t1.okx.account.intercept((path, body) => {
        if (path === ALGO && (body as { slTriggerPx?: string }).slTriggerPx === '56000')
          return { code: '51008', msg: 'Insufficient balance' }
        if (path === CANCEL_ALGO && !crashed) {
          crashed = true
          t1.closeService()
          return { code: '50001', msg: 'Service crashed before rollback' }
        }
        return undefined
      })
      void t1
        .send('protection.set', {
          ...target(t1),
          positionQty: '0.02',
          expectedExits: [{ id: oldStopId, rev: orderOf(t1, oldStopId)!.rev }],
          levels: [
            { qty: '0.01', takeProfit: '64000', stopLoss: '58000' },
            { qty: '0.01', takeProfit: '65000', stopLoss: '56000' },
          ],
        })
        .catch(() => {})
      await until(() => crashed, '第一档新止损已挂出、回滚前崩溃')
      t1.okx.account.intercept(() => undefined)
      const oldAlgo = t1.okx.account.resting().algos.find((algo) => algo.slTriggerPx === '57000')
      expect(oldAlgo).toBeDefined()
      // 停机期间用户在交易所手动撤掉旧止损，现在场上只剩第一档新止损（58000）
      t1.okx.account.cancelAlgo(oldAlgo!.algoClOrdId)

      const t2 = await t1.restart()
      await until(() => orderOf(t2, oldStopId)?.state === 'canceled', '重启后核实到旧止损已不在交易所')
      await new Promise((resolve) => setTimeout(resolve, 1_200))
      expect(hasLiveStop(t2)).toBe(true)
      expect(t2.okx.account.resting().algos).toMatchObject([{ slTriggerPx: '58000', sz: '1' }])
    } finally {
      await stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('断线期间旧止损在交易所被手动撤掉：重连先核实新旧单，绝不撤掉剩下的新止损', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'market', qty: '0.02', stopLoss: '57000' })
    const oldStopId = (placed as { ids?: string[] }).ids![1]!
    await until(() => t.trades().length === 1, '开仓 2 张成交')
    let dropped = false
    t.okx.account.intercept((path, body) => {
      if (path === ALGO && (body as { slTriggerPx?: string }).slTriggerPx === '56000')
        return { code: '51008', msg: 'Insufficient balance' }
      if (path === CANCEL_ALGO && !dropped) {
        dropped = true
        t.okx.refuseConnections(1000)
        t.okx.dropSockets()
        return { code: '50011', msg: 'Rate limit reached' }
      }
      return undefined
    })
    const result = await t.send('protection.set', {
      ...target(t),
      positionQty: '0.02',
      expectedExits: [{ id: oldStopId, rev: orderOf(t, oldStopId)!.rev }],
      levels: [
        { qty: '0.01', takeProfit: '64000', stopLoss: '58000' },
        { qty: '0.01', takeProfit: '65000', stopLoss: '56000' },
      ],
    })
    expect(result.ok).toBe(false)
    await until(() => t.manager.tradeSession() === null, '连接已断开')
    t.okx.account.intercept(() => undefined)
    const oldAlgo = t.okx.account.resting().algos.find((algo) => algo.slTriggerPx === '57000')
    expect(oldAlgo).toBeDefined()
    // 断线期间用户在交易所端手动撤掉旧止损（客户端收不到推送）
    t.okx.account.cancelAlgo(oldAlgo!.algoClOrdId)

    // 等初始建连的 1 秒 IP 窗口滚过再放行重连，不触发假 OKX 建连限速
    await new Promise((resolve) => setTimeout(resolve, OKX_RULES.demo.pools.connects!.windowMs + 100))
    t.okx.refuseConnections(0)
    await until(() => t.manager.tradeSession() !== null, '账户通道重新连上')
    await until(() => orderOf(t, oldStopId)?.state === 'canceled', '重连核实到旧止损已不在交易所')
    await new Promise((resolve) => setTimeout(resolve, 1_200))
    expect(hasLiveStop(t)).toBe(true)
    expect(t.okx.account.resting().algos).toMatchObject([{ slTriggerPx: '58000', sz: '1' }])
  })

  it('重启后核实查询失败：确认不了要留下的单还挂着，新旧两张都留着，恢复查单后再收尾', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-okx-replace-verify-fail-'))
    const dbPath = join(dir, 'trading.db')
    try {
      const t1 = await start({ path: dbPath })
      const oldStopId = await long(t1)
      let crashed = false
      t1.okx.account.intercept((path) => {
        if (path === CANCEL_ALGO && !crashed) {
          crashed = true
          t1.closeService()
          return { code: '50001', msg: 'Service crashed before cancel' }
        }
        return undefined
      })
      void t1.send('protection.set', { ...target(t1), takeProfit: '65000', stopLoss: '57000' }).catch(() => {})
      await until(() => crashed, '新止损受理后、撤旧止损前崩溃')
      t1.okx.account.intercept(() => undefined)
      t1.okx.account.failAlgoQueries(true)

      const t2 = await t1.restart()
      await new Promise((resolve) => setTimeout(resolve, 1_200))
      expect(t2.okx.account.resting().algos).toHaveLength(2)
      expect(orderOf(t2, oldStopId)?.state).toBe('working')

      t2.okx.account.failAlgoQueries(false)
      await until(
        () => t2.okx.account.resting().algos.length === 1 && orderOf(t2, oldStopId)?.state === 'canceled',
        '查单恢复后核实完成并撤掉旧止损',
      )
      expect(t2.okx.account.resting().algos).toMatchObject([{ slTriggerPx: '57000', sz: '1' }])
    } finally {
      await stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('放松止损途中按交易锁且回滚撤新单失败：绝不撤旧止损，按退回方向重试撤掉更松的新止损', async () => {
    const t = await start()
    const oldStopId = await long(t)
    await until(() => t.okx.account.resting().algos.length === 1, '旧止损 58000 已挂出')
    const oldAlgoClOrdId = t.okx.account.resting().algos[0]!.algoClOrdId

    let releaseAdd!: () => void
    let addHeld = false
    let cancelFailures = 0
    const cancelTargets: string[] = []
    t.okx.account.intercept((path, body) => {
      if (path === ALGO && (body as { slTriggerPx?: string }).slTriggerPx === '55000' && !addHeld) {
        addHeld = true
        return {
          hold: new Promise<void>((resolve) => {
            releaseAdd = resolve
          }),
        }
      }
      if (path === CANCEL_ALGO) {
        const list = body as { algoClOrdId?: string }[]
        for (const item of list) if (item.algoClOrdId) cancelTargets.push(item.algoClOrdId)
        if (cancelFailures === 0) {
          cancelFailures += 1
          return { code: '50011', msg: 'Rate limit reached' }
        }
      }
      return undefined
    })

    const replacing = t.send('protection.set', { ...target(t), takeProfit: '65000', stopLoss: '55000' })
    await until(() => addHeld, '新止损 55000 已到假 OKX，回执暂挂')
    expect((await t.send('lock.set', { locked: true })).ok).toBe(true)
    releaseAdd()

    const outcome = await replacing
    expect(outcome.ok).toBe(false)
    await until(
      () => t.okx.account.resting().algos.length === 1 && cancelTargets.length >= 2,
      '退回方向重试撤掉更松的新止损 55000',
    )
    expect(cancelTargets).not.toContain(oldAlgoClOrdId)
    expect(orderOf(t, oldStopId)?.state).toBe('working')
    expect(t.okx.account.resting().algos).toMatchObject([{ slTriggerPx: '58000', sz: '1' }])
  })

  it('提交撤旧止损曾被拒且停机期间新档残缺：重启核实旧止损仍完整后回滚残缺新档，不只写日志丢弃', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-okx-replace-reject-old-'))
    const dbPath = join(dir, 'trading.db')
    try {
      const t1 = await start({ path: dbPath })
      const placed = await t1.placeReady({ type: 'market', qty: '0.02', stopLoss: '57000' })
      const oldStopId = (placed as { ids?: string[] }).ids![1]!
      await until(() => t1.trades().length === 1, '开仓 2 张成交')
      let crashed = false
      t1.okx.account.intercept((path) => {
        if (path === CANCEL_ALGO && !crashed) {
          crashed = true
          t1.closeService()
          return { code: '50011', msg: 'Rate limit reached' }
        }
        return undefined
      })
      void t1
        .send('protection.set', {
          ...target(t1),
          positionQty: '0.02',
          expectedExits: [{ id: oldStopId, rev: orderOf(t1, oldStopId)!.rev }],
          levels: [
            { qty: '0.01', takeProfit: '64000', stopLoss: '58000' },
            { qty: '0.01', takeProfit: '65000', stopLoss: '56000' },
          ],
        })
        .catch(() => {})
      await until(() => crashed, '两档新单都已挂出、撤旧单被拒时崩溃')
      t1.okx.account.intercept(() => undefined)
      expect(t1.okx.account.resting().algos).toHaveLength(3)
      // 停机期间第二档新单（56000）在交易所被撤，旧止损（57000）仍然完整在场
      const secondNew = t1.okx.account.resting().algos.find((algo) => algo.slTriggerPx === '56000')
      expect(secondNew).toBeDefined()
      t1.okx.account.cancelAlgo(secondNew!.algoClOrdId)

      const t2 = await t1.restart()
      await until(() => {
        expect(hasLiveStop(t2)).toBe(true)
        return t2.okx.account.resting().algos.length === 1
      }, '重启后回滚残缺的第一档新单，保留完整旧止损')
      expect(orderOf(t2, oldStopId)?.state).toBe('working')
      expect(t2.okx.account.resting().algos).toMatchObject([{ slTriggerPx: '57000', sz: '2' }])
    } finally {
      await stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('停机期间用户在交易所手动撤掉新旧两组止损：重启核实后明确提示仓位没有止损', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-okx-replace-both-gone-'))
    const dbPath = join(dir, 'trading.db')
    try {
      const t1 = await start({ path: dbPath })
      const oldStopId = await long(t1)
      let crashed = false
      t1.okx.account.intercept((path) => {
        if (path === CANCEL_ALGO && !crashed) {
          crashed = true
          t1.closeService()
          return { code: '50001', msg: 'Service crashed before cancel' }
        }
        return undefined
      })
      void t1.send('protection.set', { ...target(t1), takeProfit: '65000', stopLoss: '57000' }).catch(() => {})
      await until(() => crashed, '新止损受理后、撤旧止损前崩溃')
      t1.okx.account.intercept(() => undefined)
      for (const algo of t1.okx.account.resting().algos) t1.okx.account.cancelAlgo(algo.algoClOrdId)
      expect(t1.okx.account.resting().algos).toHaveLength(0)

      const t2 = await t1.restart()
      await until(
        () =>
          orderOf(t2, oldStopId)?.state === 'canceled' && t2.orders().some((row) => row.lostStop?.includes('没有止损')),
        '核实两组止损均不在后标出仓位没有止损',
      )
      expect(t2.okx.account.resting().algos).toHaveLength(0)
    } finally {
      await stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('退回撤新止损时用户在交易所撤旧止损且推送晚到 300ms：删计划前核实仍标无止损', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'market', qty: '0.02', stopLoss: '57000' })
    const oldStopId = (placed as { ids?: string[] }).ids![1]!
    await until(() => t.trades().length === 1, '开仓 2 张成交')
    const oldAlgo = t.okx.account.resting().algos.find((algo) => algo.slTriggerPx === '57000')
    expect(oldAlgo).toBeDefined()
    let canceledOldLate = false
    t.okx.account.intercept((path, body) => {
      if (path === ALGO && (body as { slTriggerPx?: string }).slTriggerPx === '56000')
        return { code: '51008', msg: 'Insufficient balance' }
      if (path === CANCEL_ALGO && !canceledOldLate) {
        canceledOldLate = true
        t.okx.account.cancelAlgo(oldAlgo!.algoClOrdId, { pushDelayMs: 300 })
      }
      return undefined
    })
    const result = await t.send('protection.set', {
      ...target(t),
      positionQty: '0.02',
      expectedExits: [{ id: oldStopId, rev: orderOf(t, oldStopId)!.rev }],
      levels: [
        { qty: '0.01', takeProfit: '64000', stopLoss: '58000' },
        { qty: '0.01', takeProfit: '65000', stopLoss: '56000' },
      ],
    })
    expect(result).toMatchObject({ ok: false })
    expect(canceledOldLate).toBe(true)
    expect(t.okx.account.resting().algos).toHaveLength(0)
    expect(orderOf(t, oldStopId)?.state).toBe('canceled')
    expect(t.orders().some((row) => row.lostStop?.includes('没有止损'))).toBe(true)
  })
})
