// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { rawPrint } from '@katanaview/execution/testing'
import type { Account, Order, Trade } from '@katanaview/ledger'
import { log } from '../logging/log'
import { PERP, START, tradingEnv, type TradingEnv } from './test-env'

let env: TradingEnv
afterEach(() => env?.dispose())

const orders = () => env.ledger.queryAll({ kind: 'orders' }) as Order[]
const trades = () => env.ledger.queryAll({ kind: 'trades' }) as Trade[]

describe('执行客户端：命令经线路到服务，结果和台账镜像回到前端', () => {
  it('下单：服务里的网关接下，委托和成交经 ledger.watch 进前端台账的镜像', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '10000' })
    env.fake.feed(PERP, [rawPrint(START + 1, 100, 1)])
    const placed = await env.client.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '2' })
    expect(placed).toMatchObject({ ok: true })
    env.fake.feed(PERP, [rawPrint(START + 10, 100, 5)])
    await env.settle()
    expect(orders()).toHaveLength(1)
    expect(trades().map((trade) => trade.qty)).toEqual(['2'])
    expect(env.client.positions(account)[0]).toMatchObject({ instrument: PERP, qty: '2' })
    // 镜像是只读的：前端台账不能改这个账户的记录
    expect(env.ledger.action({ type: 'account.delete', account, withRecords: true }, 'ui')).toMatchObject({ ok: false })
  })

  it('交易锁在服务里：锁上以后开仓被拒（code locked），平仓放行；锁状态经 trading.watch 回到 store', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '10000' })
    env.fake.feed(PERP, [rawPrint(START + 1, 100, 1)])
    await env.client.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' })
    env.fake.feed(PERP, [rawPrint(START + 10, 100, 5)])
    await env.settle()
    expect(await env.client.setLocked(true)).toMatchObject({ ok: true })
    await env.settle()
    expect(env.client.store.state).toMatchObject({ locked: true, connected: true, lockedBy: 'ui' })
    expect(await env.client.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' })).toMatchObject({
      ok: false,
      code: 'locked',
    })
    expect(await env.client.close(account, PERP)).toMatchObject({ ok: true })
  })

  it('被拒的命令记一行日志（#1803）：图表、盘口上的拒单提示关掉以后，日志面板里还查得到为什么被拒', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '10000' })
    await env.client.setLocked(true)
    await env.settle()
    const before = log.entries().length
    const result = await env.client.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' })
    expect(result).toMatchObject({ ok: false, code: 'locked' })
    const added = log.entries().slice(before)
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ level: 'warn', source: 'execution' })
    expect(added[0].message).toContain('order.place 被拒：')
  })

  it('链路没连上：命令不发出去，回「未连接本机服务」，台账不变', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '10000' })
    env.wire.drop()
    await env.settle()
    expect(env.client.store.state.connected).toBe(false)
    const before = orders().length
    expect(
      await env.client.place({ account, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: '90' }),
    ).toEqual({
      ok: false,
      code: 'venue',
      message: '未连接本机服务，不能下单',
    })
    env.wire.connect()
    await env.settle()
    expect(orders().length).toBe(before)
    expect(env.client.store.state.connected).toBe(true)
  })

  it('账户自己的行情：回放账户的最新价经 account.quote.watch 推来，非回放账户是 undefined', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '10000' })
    env.fake.feed(PERP, [rawPrint(START + 1, 123, 1)])
    await env.settle()
    expect(env.client.quote(account, PERP)).toBe('123')
    expect(env.client.ownQuote(account, PERP)).toBe('123')
    expect(env.client.ownQuote('不存在的账户', PERP)).toBeUndefined()
  })

  it('能否原地改单读网关报的场所能力：回放场所能改；QMT 场所报不能改，QMT 账户就不能改（#1702）', async () => {
    env = await tradingEnv()
    const id = await env.openReplay({ initialCash: '10000' })
    const replay = env.ledger.queryAll({ kind: 'accounts' }).find((item) => (item as Account).id === id) as Account
    expect(env.client.store.state.venues).toEqual([
      { id: 'replay', source: 'replay', amend: true, tifs: ['GTC'], state: 'ready' },
    ])
    expect(env.client.canAmend(replay)).toBe(true)
    const qmt = { ...replay, source: 'sim', external: { provider: 'qmt', ref: 'qmt:1' } } as Account
    const okx = { ...qmt, external: { provider: 'okx', ref: 'okx:1:demo' } } as Account
    env.client.store.setState((state) => ({
      ...state,
      venues: [
        { id: 'okx', source: 'sim', amend: true, tifs: ['GTC', 'IOC', 'FOK', 'post_only'], state: 'ready' },
        { id: 'qmt', source: 'sim', provider: 'qmt', amend: false, tifs: ['GTC'], state: 'ready' },
      ],
    }))
    expect(env.client.canAmend(qmt)).toBe(false)
    expect(env.client.canAmend(okx)).toBe(true)
    expect(env.client.canAmend({ ...okx, source: 'live' })).toBe(false)
    // 能选的有效期也读网关报的场所能力（#1046）：回放只有 GTC，OKX 场所报了四种，没有场所只有 GTC
    expect(env.client.tifsOf(replay)).toEqual(['GTC'])
    expect(env.client.tifsOf(okx)).toEqual(['GTC', 'IOC', 'FOK', 'post_only'])
    expect(env.client.tifsOf({ ...okx, source: 'live' })).toEqual(['GTC'])
  })

  it('服务换了一份库（epoch 变了）：镜像清空重来，不留旧记录', async () => {
    env = await tradingEnv()
    await env.openReplay({ initialCash: '10000' })
    expect(env.ledger.queryAll({ kind: 'accounts' })).toHaveLength(1)
    await env.restartService()
    expect(env.ledger.queryAll({ kind: 'accounts' })).toHaveLength(0)
    expect(env.client.store.state.connected).toBe(true)
  })

  it('删除回放记录：服务删了，镜像里也没了', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '10000' })
    expect(await env.client.deleteReplayRecord(account)).toMatchObject({ ok: true })
    await env.settle()
    expect(env.ledger.queryAll({ kind: 'accounts' })).toHaveLength(0)
  })
})
