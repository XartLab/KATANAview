// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { rawPrint } from '@katanaview/execution/testing'
import type { Order } from '@katanaview/ledger'
import { setReplay, startReplay, type ReplayScope } from '../connections/sources/replay'
import { watchOrderFailures } from './order-failures'
import { createReplayGuard } from './order-guard'
import { PERP, SPECS, START, tradingEnv, type TradingEnv } from './test-env'

const OTHER = 'OTHER@t'
let env: TradingEnv
afterEach(() => {
  setReplay(null)
  env?.dispose()
})

/** 一个模拟盘账户，持多 2，挂着一张限价单；图（面板 chart，品种 PERP）还没回放。 */
async function setup() {
  const guard = createReplayGuard()
  guard.bind((id) => (id === 'chart' ? PERP : null))
  guard.attach()
  const tapes = new Map<string, (prints: ReturnType<typeof rawPrint>[]) => void>()
  let now = START
  env = await tradingEnv({
    guard: guard.guard,
    now: () => now,
    specs: { ...SPECS, [OTHER]: { ...SPECS[PERP], ref: OTHER } },
    paper: {
      feed: { now: () => now, tape: (ref, cb) => (tapes.set(ref, cb), () => void tapes.delete(ref)) },
      rules: {
        market: () => 'crypto',
        ashare: () => {
          throw new Error('没有 A 股')
        },
        settled: () => null,
        sealed: () => null,
      },
    },
  })
  const { client, settle } = env
  await settle()
  const opened = await client.openPaperAccount({
    name: '模拟',
    market: 'crypto',
    initialCash: '10000',
    slippageBps: '0',
  })
  if (!opened.ok) throw new Error(opened.message)
  const account = opened.id!
  await settle()
  const print = async (price: number, ref = PERP) => {
    now += 1000
    tapes.get(ref)?.([rawPrint(now, price, 100)])
    await settle()
  }
  const buy = { account, instrument: PERP, side: 'buy' as const, type: 'market' as const, qty: '2' }
  expect(await client.place(buy)).toMatchObject({ ok: true })
  await print(100)
  const resting = await client.place({ ...buy, type: 'limit', price: '90', qty: '1' })
  if (!resting.ok) throw new Error(resting.message)
  await settle()
  const replay = (scope: ReplayScope = 'single') =>
    setReplay(startReplay({ session: 1, scope, owner: 'chart', start: START, step: 60_000, speed: 1 }, START + 5000))
  const orders = () => env.ledger.queryAll({ kind: 'orders' }) as Order[]
  const held = () => client.positions(account).find((row) => row.instrument === PERP)?.qty
  return { guard, client, settle, account, buy, resting: resting.id!, replay, orders, held, print }
}

describe('图在回放时拦下实时单', () => {
  it('每个会成交的命令都拦得住，用户没点之前什么也没发；撤单不拦', async () => {
    const { guard, client, settle, account, buy, resting, replay, orders } = await setup()
    replay()
    const before = JSON.stringify(orders())
    const entries: [string, () => Promise<{ ok: boolean }>, string][] = [
      ['下单', () => client.place(buy), 'order'],
      ['只减仓的单', () => client.place({ ...buy, side: 'sell', reduceOnly: true }), 'close'],
      ['改单', () => client.amend(resting, { price: '95' }), 'order'],
      ['换单', () => client.replace(resting, { ...buy, type: 'limit', price: '95' }), 'order'],
      ['平仓', () => client.close(account, PERP), 'close'],
      ['反手', () => client.reverse(account, PERP), 'reverse'],
      ['全平', () => client.flatten([{ accountId: account, instrument: PERP }]), 'close'],
      ['止盈止损', () => client.setProtection(account, PERP, { stopLoss: '80' }), 'protect'],
      [
        '分档止盈止损',
        () => client.setProtection(account, PERP, { levels: [{ qty: '2', takeProfit: '120', stopLoss: '80' }] }),
        'protect',
      ],
      ['挂单上的止盈止损', () => client.setBrackets(resting, { stopLoss: '80' }), 'protect'],
    ]
    for (const [name, run, kind] of entries) {
      const sent = run()
      const { ask } = guard.store.state
      expect(ask?.intent.kind, name).toBe(kind)
      expect(ask?.time).toBe(START)
      ask!.answer({ go: 'stop', message: '没下' })
      expect(await sent, name).toMatchObject({ ok: false, message: '没下' })
      await settle()
      expect(JSON.stringify(orders()), name).toBe(before)
    }
    expect(await client.cancel(resting)).toMatchObject({ ok: true })
    expect(guard.store.state.ask).toBeNull()
  })

  it('接受 Agent 的待确认订单也拦', async () => {
    const { guard, client, settle, buy, replay, orders } = await setup()
    const pending = await client.submitPending(buy, '理由', 'agent')
    if (!pending.ok) throw new Error(pending.message)
    await settle()
    const count = orders().length
    replay()
    const sent = client.acceptPending(pending.id!)
    expect(guard.store.state.ask?.intent.kind).toBe('order')
    guard.store.state.ask!.answer({ go: 'stop', message: '没下' })
    expect(await sent).toMatchObject({ ok: false })
    await settle()
    expect(orders()).toHaveLength(count)
  })

  it('选了回放账户：单下到回放账户，模拟盘账户不动；回放账户自己的单不问', async () => {
    const { guard, client, settle, account, buy, replay, orders } = await setup()
    const inReplay = await env.openReplay({ initialCash: '10000' })
    replay()
    const mine = () => orders().filter((row) => row.accountId === account).length
    const before = mine()
    const sent = client.place(buy)
    guard.store.state.ask!.answer({ go: 'replay', account: inReplay })
    expect(await sent).toMatchObject({ ok: true })
    await settle()
    expect(orders().filter((row) => row.accountId === inReplay)).toMatchObject([{ type: 'market', qty: '2' }])
    expect(mine()).toBe(before)
    expect(await client.place({ ...buy, account: inReplay })).toMatchObject({ ok: true })
    expect(guard.store.state.ask).toBeNull()
  })

  it('平仓确认后照发，仓真的平掉', async () => {
    const { guard, client, account, replay, held, print } = await setup()
    replay()
    const sent = client.close(account, PERP)
    guard.store.state.ask!.answer({ go: 'live' })
    expect(await sent).toMatchObject({ ok: true })
    await print(101)
    expect(held()).toBe('0')
  })

  it('不在回放、或下的是没在回放的品种：照常下；全部图表一起回放时别的品种也拦', async () => {
    const { guard, client, buy, replay } = await setup()
    expect(await client.place(buy)).toMatchObject({ ok: true })
    replay()
    expect(await client.place({ ...buy, instrument: OTHER })).toMatchObject({ ok: true })
    replay('all')
    void client.place({ ...buy, instrument: OTHER })
    expect(guard.store.state.ask).not.toBeNull()
  })

  it('对话框没挂上时直接拦下，不会一直等', async () => {
    const guard = createReplayGuard()
    setReplay(startReplay({ session: 1, scope: 'single', owner: 'x', start: 0, step: 1, speed: 1 }, 1))
    expect(
      await guard.guard({ kind: 'order', legs: [{ account: 'a', instrument: PERP }], toReplay: true }),
    ).toMatchObject({ go: 'stop' })
  })
})

describe('市价单提交以后没成交', () => {
  it('被场所撤掉时报出原因；成交了的、用户自己撤的不报', async () => {
    const { client, settle, account, buy, print } = await setup()
    const failed: string[] = []
    const stop = watchOrderFailures(env.ledger, (order) => failed.push(order.comment))
    const mine = await client.place({ ...buy, qty: '1' })
    if (!mine.ok) throw new Error(mine.message)
    await settle()
    await client.cancel(mine.id!)
    await client.place({ ...buy, qty: '1' })
    await print(100)
    expect(failed).toEqual([])
    // 止损比平仓单先挂：同一笔到价时止损先平掉整仓，平仓单没有仓位可减，下一笔时被撤
    expect(await client.setProtection(account, PERP, { stopLoss: '95' })).toMatchObject({ ok: true })
    expect(await client.close(account, PERP)).toMatchObject({ ok: true })
    await print(94)
    await print(94)
    stop()
    expect(failed).toEqual(['仓位已经没了'])
  })
})
