// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { rawPrint } from '@katanaview/execution/testing'
import { createLedger, createMemoryPort, type Account, type Order, type Trade } from '@katanaview/ledger'
import { WireError } from '@katanaview/market/wire/protocol'
import { playReplay, setReplay, startReplay } from '../connections/sources/replay'
import { createExecutionClient } from './client'
import { watchOrderFailures } from './order-failures'
import { PERP, START, tradingEnv, type TradingEnv } from './test-env'

let env: TradingEnv
afterEach(() => env?.dispose())

const orders = () => env.ledger.queryAll({ kind: 'orders' }) as Order[]
const trades = () => env.ledger.queryAll({ kind: 'trades' }) as Trade[]

describe('币本位合约：回放和模拟盘盈亏还算不准，不让开单', () => {
  const INV = 'INV@t'
  const specs = {
    [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
    [INV]: { ref: INV, kind: 'inverse', base: 'B', quote: 'USD', tickSize: '1', contractSize: '100', qtyStep: '0' },
  } as const
  it('回放账户对 inverse 合约下单被拒并写明原因；线性合约照常；平仓不拦', async () => {
    env = await tradingEnv({ specs: specs as never })
    const account = await env.openReplay({ initialCash: '10000', instrument: INV, currency: 'USD' })
    const refused = await env.client.place({ account, instrument: INV, side: 'buy', type: 'market', qty: '1' })
    expect(refused).toMatchObject({ ok: false })
    expect(refused.ok === false && refused.message).toContain('币本位合约的盈亏还算不准')
    expect(await env.client.check({ account, instrument: INV, side: 'buy', type: 'market', qty: '1' })).toMatchObject({
      ok: false,
    })
    env.fake.feed(PERP, [rawPrint(START + 1, 100, 1)])
    expect(await env.client.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' })).toMatchObject({
      ok: true,
    })
  })
})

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

  it('回放播着的时候，每个命令前面先报页面播到了哪一刻（同一条链路，先进先出）', async () => {
    env = await tradingEnv()
    const account = await env.openReplay()
    const wall = Date.now()
    const replay = startReplay({ session: 1, scope: 'all', owner: 'p1', start: START, step: 1000, speed: 1 }, wall)
    try {
      setReplay(playReplay(replay, true, wall))
      await env.client.place({ account, instrument: PERP, side: 'buy', type: 'limit', price: '90', qty: '1' })
      const ops = env.wire.frames.up.map((text) => JSON.parse(text)).filter((frame) => frame.op)
      const placed = ops.findIndex((frame) => frame.op === 'order.place')
      expect(ops[placed - 1]).toMatchObject({ op: 'replay.seen', params: { session: 1 } })
      expect(ops[placed - 1].params.time).toBeGreaterThanOrEqual(START)
    } finally {
      setReplay(null)
    }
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

  it('打板的确认发出后断线：不补发，回错误让人自己去看（#2453，同 #3123 的一次确认）', async () => {
    const sent: string[] = []
    let fail: (error: Error) => void = () => {}
    env = await tradingEnv()
    const { open } = env.wire.link
    env.wire.link.open = (op, params, handlers) => {
      if (op !== 'limitup.confirm') return open(op, params, handlers)
      sent.push(op)
      fail = (error) => handlers.error(error as never)
      return { close() {} } as never
    }
    const answer = env.client.limitUp.confirm('p1', [{ draft: 'd1', version: 1 }])
    await env.settle()
    fail(new WireError('disconnected', '本机服务已断开'))
    expect(await answer).toMatchObject({ ok: false })
    env.wire.drop()
    env.wire.connect()
    await env.settle()
    expect(sent).toEqual(['limitup.confirm'])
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
      {
        id: 'replay',
        source: 'replay',
        amend: true,
        tifs: ['GTC', 'DAY'],
        triggerPxTypes: ['last', 'mark'],
        state: 'ready',
      },
    ])
    expect(env.client.canAmend(replay)).toBe(true)
    expect(env.client.triggerTypesOf(replay)).toEqual(['last', 'mark'])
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
    // 能选的有效期也读网关报的场所能力（#1046）：上面换掉场所表以后回放没有场所，只有 GTC；OKX 场所报了四种
    expect(env.client.tifsOf(replay)).toEqual(['GTC'])
    expect(env.client.tifsOf(okx)).toEqual(['GTC', 'IOC', 'FOK', 'post_only'])
    expect(env.client.tifsOf({ ...okx, source: 'live' })).toEqual(['GTC'])
    // 止盈止损触发价能选哪几种价同样读场所能力：回放最新价与标记价，没报的场所与实盘没有场所只有最新价
    expect(env.client.triggerTypesOf(okx)).toEqual(['last'])
    expect(env.client.triggerTypesOf({ ...okx, source: 'live' })).toEqual(['last'])
  })

  it('服务换了一份库（epoch 变了）：镜像清空重来，不留旧记录', async () => {
    env = await tradingEnv()
    await env.openReplay({ initialCash: '10000' })
    expect(env.ledger.queryAll({ kind: 'accounts' })).toHaveLength(1)
    await env.restartService()
    expect(env.ledger.queryAll({ kind: 'accounts' })).toHaveLength(0)
    expect(env.client.store.state.connected).toBe(true)
  })

  it('镜像清空、重新首推期间台账没有记录时，ledgerSynced 已经是 false（持仓提醒不会把没推到的账户当成删了，#3078）', async () => {
    env = await tradingEnv()
    await env.openReplay({ initialCash: '10000' })
    const seen: { accounts: number; synced: boolean }[] = []
    const subscription = env.ledger.store.subscribe(() =>
      seen.push({
        accounts: env.ledger.queryAll({ kind: 'accounts' }).length,
        synced: env.client.store.state.ledgerSynced,
      }),
    )
    await env.restartService()
    subscription.unsubscribe()
    expect(seen.some((item) => item.accounts === 0)).toBe(true)
    expect(seen.filter((item) => item.accounts === 0 && item.synced)).toEqual([])
  })

  it('删除回放记录：服务删了，镜像里也没了', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '10000' })
    expect(await env.client.deleteReplayRecord(account)).toMatchObject({ ok: true })
    await env.settle()
    expect(env.ledger.queryAll({ kind: 'accounts' })).toHaveLength(0)
  })

  it('limitup.watch / margin.watch 收到空数组帧时不传 undefined、不崩溃（#3739 RC-17）', async () => {
    type Link = Parameters<typeof createExecutionClient>[0]['link']
    type ChannelHandlers = Parameters<Link['open']>[2]
    const channels = new Map<string, ChannelHandlers>()
    const link: Link = {
      state: () => 'up',
      onState: () => () => {},
      open(op, _params, handlers) {
        channels.set(op, handlers)
        return { close() {} }
      },
    }
    const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => 0 })
    await ledger.ready
    const client = createExecutionClient({ link, ledger })
    try {
      const seen: unknown[] = []
      const stopLimitUp = client.limitUp.watch((state) => seen.push(state))
      channels.get('limitup.watch')!.data([])
      expect(seen).toEqual([null])
      stopLimitUp()

      const stopMargin = client.margin.watch('acc-1')
      expect(() => channels.get('margin.watch')!.data([])).not.toThrow()
      expect(client.store.state.margins['acc-1']).toBeUndefined()
      stopMargin()
    } finally {
      client.dispose()
      ledger.close()
    }
  })

  it('连续到达的多批 ledger.watch synced 合成一次镜像通知，已同步后不再重复推 execution.store（#3570）', async () => {
    const ledgerSink: { data: ((body: unknown) => void) | null } = { data: null }
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '10000' })
    const origOpen = env.wire.link.open.bind(env.wire.link)
    env.wire.link.open = (op, params, handlers) => {
      if (op === 'ledger.watch') ledgerSink.data = handlers.data
      return origOpen(op, params, handlers)
    }
    env.wire.drop()
    env.wire.connect()
    await env.settle()
    expect(env.client.store.state.ledgerSynced).toBe(true)
    const sendLedger = ledgerSink.data
    const existing = (env.ledger.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.id === account)
    if (!sendLedger || !existing) throw new Error('missing ledger stream or account')
    let ledgerBumps = 0
    let execBumps = 0
    const stopLedger = env.ledger.store.subscribe(() => {
      ledgerBumps += 1
    })
    const stopExec = env.client.store.subscribe(() => {
      execBumps += 1
    })
    try {
      for (let i = 1; i <= 5; i += 1) {
        sendLedger([
          { type: 'record', kind: 'accounts', record: { ...existing, name: `批处理-${i}` } },
          { type: 'synced', rev: 10_000 + i },
        ])
      }
      await env.settle()
    } finally {
      stopLedger.unsubscribe()
      stopExec.unsubscribe()
    }
    expect(ledgerBumps).toBe(1)
    expect(execBumps).toBe(0)
    const updated = (env.ledger.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.id === account)
    expect(updated?.name).toBe('批处理-5')
  })

  it('同批次连续到达的 working 与 canceled 不会吞掉失败撤单提示（#3570）', async () => {
    const ledgerSink: { data: ((body: unknown) => void) | null } = { data: null }
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '10000' })
    const placed = await env.client.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1' })
    if (!placed.ok) throw new Error(placed.message)
    await env.settle()
    const sample = (env.ledger.queryAll({ kind: 'orders' }) as Order[])[0]
    if (!sample) throw new Error('missing sample order')
    const origOpen = env.wire.link.open.bind(env.wire.link)
    env.wire.link.open = (op, params, handlers) => {
      if (op === 'ledger.watch') ledgerSink.data = handlers.data
      return origOpen(op, params, handlers)
    }
    env.wire.drop()
    env.wire.connect()
    await env.settle()
    const sendLedger = ledgerSink.data
    if (!sendLedger) throw new Error('missing ledger stream')
    const failed: string[] = []
    const stop = watchOrderFailures(env.ledger, (order) => failed.push(order.comment))
    const burstOrder: Order = { ...sample, id: 'ord-burst-cancel', state: 'working', comment: '' }
    try {
      sendLedger([
        { type: 'record', kind: 'orders', record: burstOrder },
        { type: 'synced', rev: 20_001 },
      ])
      sendLedger([
        { type: 'record', kind: 'orders', record: { ...burstOrder, state: 'canceled', comment: '仓位已经没了' } },
        { type: 'synced', rev: 20_002 },
      ])
      await env.settle()
    } finally {
      stop()
    }
    expect(failed).toEqual(['仓位已经没了'])
  })
})
