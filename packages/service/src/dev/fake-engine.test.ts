// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineInstanceCommand, EngineInstanceState } from '@katanaview/market/wire/engine'
import { WebSocket } from 'ws'
import { bridgeFrame, defaultInstances, startFakeEngine, type FakeEngine } from './fake-engine.ts'

// 假引擎的实例状态迁移（ADR 0042 第 2、3 条）：每条合法迁移一条断言，非法迁移回失败且状态不变。
// 期望表在这里独立写一份，不引用假引擎自己的表，免得两边一起错。

let fake: FakeEngine
afterEach(async () => {
  await fake.close()
})

type Ack = { cmd: string; id?: string; ok: boolean; message?: string }

async function send(command: Record<string, unknown>): Promise<Ack> {
  const socket = new WebSocket(fake.url)
  const ack = new Promise<Ack>((resolve) =>
    socket.on('message', (data: Buffer) => {
      const frame = JSON.parse(data.toString('utf8')) as { type: string } & Ack
      if (frame.type === 'ack' || frame.type === 'catalog') resolve(frame)
    }),
  )
  await new Promise((resolve) => socket.once('open', resolve))
  socket.send(JSON.stringify(command))
  const result = await ack
  socket.close()
  return result
}

const STATES: EngineInstanceState[] = [
  'running',
  'paused',
  'entries_stopped',
  'needs_setup',
  'risk_paused',
  'stopped',
  'error',
]

// null = 非法迁移；删（remove）把实例从帧里拿掉，单独测
const EXPECTED: Record<
  Exclude<EngineInstanceCommand, 'remove'>,
  Record<EngineInstanceState, EngineInstanceState | null>
> = {
  pause: {
    running: 'paused',
    paused: null,
    entries_stopped: 'paused',
    risk_paused: null,
    stopped: null,
    error: null,
    needs_setup: null,
    unknown: null,
  },
  stop_entries: {
    running: 'entries_stopped',
    paused: null,
    entries_stopped: null,
    risk_paused: null,
    stopped: null,
    error: null,
    needs_setup: null,
    unknown: null,
  },
  resume: {
    running: null,
    paused: 'running',
    entries_stopped: 'running',
    risk_paused: 'running',
    stopped: null,
    error: null,
    needs_setup: null,
    unknown: null,
  },
  stop: {
    running: 'stopped',
    paused: 'stopped',
    entries_stopped: 'stopped',
    risk_paused: 'stopped',
    stopped: null,
    error: 'stopped',
    needs_setup: 'stopped',
    unknown: null,
  },
  close_stop: {
    running: 'entries_stopped',
    paused: 'entries_stopped',
    entries_stopped: 'entries_stopped',
    risk_paused: null,
    stopped: null,
    error: 'entries_stopped',
    needs_setup: 'entries_stopped',
    unknown: null,
  },
}

describe('假引擎的实例', () => {
  it('默认带两个实例，随快照发出', async () => {
    fake = await startFakeEngine()
    expect(fake.instances).toEqual(defaultInstances())
    expect(fake.instances).toHaveLength(2)
    expect(bridgeFrame().instances).toEqual(defaultInstances())
  })

  for (const [command, table] of Object.entries(EXPECTED) as [
    Exclude<EngineInstanceCommand, 'remove'>,
    (typeof EXPECTED)['pause'],
  ][])
    for (const from of STATES)
      it(`${command} 从 ${from}：${table[from] ?? '非法，回失败、状态不变'}`, async () => {
        fake = await startFakeEngine()
        fake.instances[0]!.state = from
        const ack = await send({ type: `instance.${command}`, id: 'trend-btc', reason: '测' })
        expect(ack).toMatchObject({ cmd: `instance.${command}`, id: 'trend-btc', ok: table[from] !== null })
        expect(fake.instances[0]!.state).toBe(table[from] ?? from)
        if (table[from] === null) expect(ack.message).toContain(from)
        // 成功的记一条干预，失败的不记
        expect(fake.interventions).toHaveLength(table[from] === null ? 0 : 1)
      })

  it('认领仓位：带来的要和待认领的逐条一致，不一致或没有待认领的就拒', async () => {
    fake = await startFakeEngine()
    const leg = { instrument_id: 'BTC-USDT-SWAP.OKX', quantity: '-1E+2', avg_price: '45720.1' }
    fake.instances[0]!.unclaimed = [leg]
    const answer = (quantity: string) =>
      send({
        type: 'instance.adopt_position',
        id: 'trend-btc',
        positions: [{ instrument_id: leg.instrument_id, quantity }],
      })
    expect(await answer('-70')).toMatchObject({
      ok: false,
      message: '仓位已从 BTC-USDT-SWAP.OKX -70 变成 BTC-USDT-SWAP.OKX -100, 请重新确认',
    })
    expect(fake.instances[0]!.unclaimed).toEqual([leg])
    expect(await answer('-100')).toMatchObject({ cmd: 'instance.adopt_position', ok: true })
    expect(fake.instances[0]).not.toHaveProperty('unclaimed')
    expect(await answer('-100')).toMatchObject({ ok: false, message: '实例 trend-btc 没有待认领的仓位' })
  })

  it('干预日志：原因去空白，没填记「未填」', async () => {
    fake = await startFakeEngine()
    await send({ type: 'instance.pause', id: 'trend-btc', reason: ' 核对 ' })
    await send({ type: 'instance.resume', id: 'trend-btc' })
    expect(fake.interventions).toMatchObject([
      { action: 'instance.pause', source: 'panel', instance: 'trend-btc', reason: '核对', after: { state: 'paused' } },
      { action: 'instance.resume', reason: 'panel instance.resume (未填)', before: { state: 'paused' } },
    ])
  })

  it('挂策略：catalog 原样回；create 挂上运行中的实例、回执带编号，重名与品种被占回失败；remove 只删停了的', async () => {
    fake = await startFakeEngine()
    const catalog = await send({ type: 'catalog' })
    expect(catalog).toMatchObject({ type: 'catalog', venues: [{ account: 'OKX-001' }] })
    const created = await send({
      type: 'instance.create',
      id: 'sol',
      catalog_id: 'trend_donchian',
      instrument: 'SOL-USDT-SWAP.OKX',
    })
    expect(created).toMatchObject({ cmd: 'instance.create', id: 'sol', ok: true, instance: 'Trend-sol' })
    expect(fake.instances.at(-1)).toMatchObject({ id: 'Trend-sol', state: 'running', symbols: ['SOL-USDT-SWAP.OKX'] })
    expect(
      await send({ type: 'instance.create', id: 'sol', catalog_id: 'trend_donchian', instrument: 'ETH-USDT-SWAP.OKX' }),
    ).toMatchObject({ ok: false })
    expect(
      await send({ type: 'instance.create', id: 'x', catalog_id: 'trend_donchian', instrument: 'BTC-USDT-SWAP.OKX' }),
    ).toMatchObject({ ok: false })
    expect(await send({ type: 'instance.remove', id: 'Trend-sol' })).toMatchObject({ ok: false })
    await send({ type: 'instance.stop', id: 'Trend-sol' })
    expect(await send({ type: 'instance.remove', id: 'Trend-sol' })).toMatchObject({ cmd: 'instance.remove', ok: true })
    expect(fake.instances.map((item) => item.id)).toEqual(['trend-btc', 'trend-eth'])
  })

  it('不认识的实例回失败', async () => {
    fake = await startFakeEngine()
    expect(await send({ type: 'instance.pause', id: 'nope' })).toMatchObject({ ok: false })
  })

  it('set_params：只在 paused 下改；越界、不认识的键、running 下都回失败；成功记前后', async () => {
    fake = await startFakeEngine()
    fake.push(bridgeFrame())
    expect(await send({ type: 'instance.set_params', id: 'trend-btc', params: { entry_period: 30 } })).toMatchObject({
      ok: false,
      message: expect.stringContaining('not paused'),
    })
    expect(await send({ type: 'instance.set_params', id: 'trend-eth', params: { entry_period: 1 } })).toMatchObject({
      ok: false,
    })
    expect(await send({ type: 'instance.set_params', id: 'trend-eth', params: { leverage: 2 } })).toMatchObject({
      ok: false,
    })
    expect(fake.interventions).toEqual([])
    expect(await send({ type: 'instance.set_params', id: 'trend-eth', params: { entry_period: 30 } })).toMatchObject({
      ok: true,
    })
    expect(fake.instances[1]!.params).toEqual({ risk: '30', entry_period: 30, atr_period: 20 })
    expect(fake.interventions).toMatchObject([
      {
        action: 'instance.set_params',
        before: { params: { entry_period: 55 } },
        after: { params: { entry_period: 30 } },
      },
    ])
  })

  it('整台 stop 不变：照旧回执、记干预，不动实例', async () => {
    fake = await startFakeEngine()
    expect(await send({ type: 'stop', reason: '核对仓位' })).toMatchObject({ cmd: 'stop', ok: true })
    expect(fake.instances.map((item) => item.state)).toEqual(['running', 'paused'])
    expect(fake.interventions).toMatchObject([{ action: 'stop', reason: '核对仓位', outcome: 'requested' }])
  })

  it('停止回执失败：干预照 k-atana bridge.py 记 outcome failed（#1261）', async () => {
    fake = await startFakeEngine()
    fake.ack = { mode: 'fail', message: 'bridge down' }
    expect(await send({ type: 'stop', reason: '收工' })).toMatchObject({ cmd: 'stop', ok: false })
    expect(fake.interventions).toMatchObject([{ action: 'stop', reason: '收工', outcome: 'failed' }])
  })
})

describe('假引擎的平仓并停止（k-atana#3764）', () => {
  const own = [{ instrument_id: 'BTC-USDT-SWAP.OKX', side: 'LONG' as const, quantity: '0.02' }]

  const run = async (outcome: 'closed' | 'unfinished') => {
    fake = await startFakeEngine()
    fake.closeDelayMs = 10
    fake.closeOutcome = { 'trend-btc': outcome }
    const instances = defaultInstances()
    instances[0]!.own_positions = own
    const mine = { instrument_id: 'BTC-USDT-SWAP.OKX', strategy_id: 'trend-btc', quantity: '0.02' }
    const manual = { ...mine, strategy_id: 'manual' }
    fake.push(bridgeFrame({ instances, positions: [mine, manual] }))
    const socket = new WebSocket(fake.url)
    const frames: { instances: typeof instances; positions: unknown[] }[] = []
    const done = new Promise<void>((resolve) =>
      socket.on('message', (data: Buffer) => {
        const frame = JSON.parse(data.toString('utf8')) as (typeof frames)[number] & { type: string }
        if (frame.type !== 'snapshot') return
        frames.push(frame)
        const now = frame.instances[0]!
        if (now.note?.includes('没平完') || now.state === 'stopped') resolve()
      }),
    )
    await new Promise((resolve) => socket.once('open', resolve))
    socket.send(JSON.stringify({ type: 'instance.close_stop', id: 'trend-btc' }))
    await done
    socket.close()
    return { frames, manual }
  }

  it('受理后是只停开仓加说明，平完才停；只拿掉本实例的仓', async () => {
    const { frames, manual } = await run('closed')
    expect(frames.map((frame) => frame.instances[0]!.state)).toContain('entries_stopped')
    expect(frames.at(-1)!.instances[0]).toMatchObject({ state: 'stopped', own_positions: [], close_unfinished: false })
    expect(frames.at(-1)!.positions).toEqual([manual])
  })

  it('没平完：留在只停开仓，note 照引擎写还剩哪些', async () => {
    const { frames, manual } = await run('unfinished')
    expect(frames.at(-1)!.positions).toEqual([{ ...manual, strategy_id: 'trend-btc', quantity: '0.01' }, manual])
    expect(frames.at(-1)!.instances[0]).toMatchObject({
      state: 'entries_stopped',
      close_unfinished: true,
      own_positions: [{ ...own[0], quantity: '0.01' }],
      note: expect.stringContaining('60 秒内没平完 (剩 BTC-USDT-SWAP.OKX): 没有停实例, 只停开仓'),
    })
  })

  it('有归属未确认的仓：整条拒，什么都不改', async () => {
    fake = await startFakeEngine()
    fake.instances[0]!.unconfirmed_positions = own
    const ack = await send({ type: 'instance.close_stop', id: 'trend-btc' })
    expect(ack).toMatchObject({ ok: false })
    expect(ack.message).toContain('归属未确认')
    expect(fake.instances[0]!.state).toBe('running')
  })

  it('不能平时回中文原因，什么都不改', async () => {
    fake = await startFakeEngine()
    fake.instances[0]!.state = 'stopped'
    const ack = await send({ type: 'instance.close_stop', id: 'trend-btc' })
    expect(ack).toMatchObject({ ok: false, message: '实例 trend-btc 现在是 stopped，不能平仓并停止' })
    expect(fake.instances[0]!.state).toBe('stopped')
  })
})
