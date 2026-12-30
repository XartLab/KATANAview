// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { type EngineView } from '@katanaview/market/wire/engine'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { createRecordFileStorage } from './instance-records.ts'
import { createEngineBridge, engineFromEnv, type EngineBridge } from './nautilus-bridge.ts'

// 回撤线归引擎以后服务还管的两件事（到线叫停一次、启动时要求的线没到位就拦）和交易锁（ADR 0042 第 4 条）：对着假引擎桥（真的本机 WebSocket）验证。

const BREACH_REASON = '回撤到线'
const LOCK_REASON = '交易锁'
const START = {
  catalogId: 'trend_donchian',
  name: 'sol',
  instrument: 'SOL-USDT-SWAP.OKX',
  params: { risk: '10', entry_period: 5 },
  maxNotional: '500',
  maxPositionNotional: '2000',
  drawdownStop: '100',
}

let fake: FakeEngine
let bridge: EngineBridge | undefined
let dir: string | undefined
afterEach(async () => {
  vi.useRealTimers()
  bridge?.close()
  bridge = undefined
  await fake?.close()
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = undefined
})

async function setup(options: { path?: string; stopTimeoutMs?: number; stopOnly?: boolean } = {}) {
  fake = await startFakeEngine()
  const clock = { now: 1_800_000_000_000 }
  const logged: string[] = []
  bridge = createEngineBridge({
    url: fake.url,
    stopTimeoutMs: options.stopTimeoutMs ?? 2000,
    now: () => clock.now,
    log: (line) => void logged.push(line),
    ...(options.path ? { recordStorage: createRecordFileStorage(options.path) } : {}),
  })
  const views: EngineView[] = []
  bridge.watch((view) => views.push(view))
  fake.push(bridgeFrame(options.stopOnly ? { instances: [] } : {}))
  await until(() => views.at(-1)?.snapshot != null && views.at(-1)?.link === 'connected')
  return { views, clock, logged, latest: () => views.at(-1)! }
}

const commands = () => fake.commands as { type: string; id?: string; reason?: string }[]
const sentTypes = () => commands().map((command) => command.type)

const LINE = { stop: '100', currency: 'USDT', peak_pnl: '0', pnl: '-130', tripped: true, reason: null }

describe('回撤到线', () => {
  /** 每一帧的 pnl 都不一样，好认出服务读到的是哪一帧。 */
  let serial = 130
  const frameWith = (state: string, tripped: boolean) => {
    serial += 1
    const [first, ...rest] = fake.instances
    return bridgeFrame({
      instances: [{ ...first, state, drawdown: { ...LINE, pnl: String(-serial), tripped } }, ...rest],
    })
  }
  const pauses = () => commands().filter((command) => command.type === 'instance.pause')

  it('引擎报到线：叫停一次（撤加仓单）；之后的帧、人恢复以后都不再叫；解锁后再到线重新叫', async () => {
    const { latest } = await setup()
    // 第一次叫停由测试按顺序回执、报停，避免假引擎的自动补帧和手推的恢复帧交错。
    fake.ack.mode = 'silent'
    fake.push(frameWith('running', true))
    await until(() => pauses().length === 1, '首次到线未收到暂停指令')
    expect(pauses()).toEqual([expect.objectContaining({ id: 'trend-btc', reason: BREACH_REASON })])
    fake.ack.mode = 'ok'
    fake.send({ v: 2, type: 'ack', cmd: 'instance.pause', id: 'trend-btc', ok: true })

    // 一帧一帧来：等服务读到这一帧再推下一帧（看不出是哪一帧就分不清等到的是不是旧的）
    const seen = async (state: string, tripped: boolean) => {
      fake.push(frameWith(state, tripped))
      await until(() => {
        const instance = latest().snapshot?.instances[0]
        return instance?.state === state && instance.drawdown?.pnl === String(-serial)
      })
    }
    await seen('paused', true)
    await seen('running', true)
    expect(pauses()).toHaveLength(1)

    await seen('running', false)
    fake.push(frameWith('running', true))
    await until(() => pauses().length === 2, '解锁后再次到线未收到第二次暂停指令')
    await until(() => latest().snapshot?.instances[0]?.state === 'paused', '第二次暂停未生效')
  })

  it('重连时换了一把新锁：没看到「没到线」的帧也再叫停一次；同一把锁换了 token 不再叫', async () => {
    const { latest } = await setup()
    const locked = (state: string, since: number, token: string) => {
      const frame = frameWith(state, true)
      const lock = { lock: 'drawdown', id: 'trend-btc', why: 'w', effect: 'e', since, token, releasable: true }
      return { ...frame, engine: { ...(frame.engine as object), locks: [lock] } }
    }
    const seen = () => until(() => latest().snapshot?.instances[0]?.drawdown?.pnl === String(-serial))
    fake.push(locked('running', 1_790_000_000_000, 'old'))
    await until(() => fake.instances[0]!.state === 'paused')
    fake.push(locked('running', 1_790_000_000_000, 'old'))
    await seen()
    const redial = async (since: number, token: string) => {
      fake.push(locked('running', since, token))
      fake.drop()
      await until(() => latest().link === 'connecting')
      await until(() => latest().link === 'connected')
      fake.push(locked('running', since, token))
      await seen()
    }
    await redial(1_790_000_000_000, 'same-lock-new-token')
    expect(pauses()).toHaveLength(1)
    await redial(1_790_000_060_000, 'new')
    await until(() => pauses().length === 2)
  })

  it('B 暂停超时重连不重复暂停已恢复的 A', async () => {
    const { clock, logged, latest } = await setup({ stopTimeoutMs: 200 })
    fake.instances[1]!.state = 'running'
    fake.push(frameWith('running', true))
    await until(() => latest().snapshot?.instances[0]?.state === 'paused')
    expect(await bridge!.instance('resume', 'trend-btc')).toEqual({ ok: true })
    await until(() => latest().snapshot?.instances[0]?.state === 'running')
    fake.ack.mode = 'silent'
    fake.instances[1]!.drawdown = LINE
    fake.push(frameWith('running', true))
    await until(() => logged.some((line) => line.includes('acknowledgement')))
    clock.now += 60_000
    fake.ack.mode = 'ok'
    fake.push(frameWith('running', true))
    await until(() => latest().snapshot?.instances[1]?.state === 'paused')
    expect(pauses().map(({ id }) => id)).toEqual(['trend-btc', 'trend-eth', 'trend-eth'])
    expect(latest().snapshot?.instances[0]?.state).toBe('running')
  })

  /**
   * 第一次叫停没等到回执、但引擎的帧报过已经停住。超时由 timedOut 拨：靠真的等，机器一卡
   * 超时就会抢在那一帧前面。假时钟下 until 不会走，所以这里用 setImmediate 轮询。
   */
  async function stoppedWithoutAck() {
    const { latest, clock, logged } = await setup({ stopTimeoutMs: 300 })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const soon = async (found: () => boolean) => {
      const deadline = Date.now() + 20_000
      while (!found()) {
        if (Date.now() > deadline) throw new Error('等不到')
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
    const seen = async (state: string, tripped: boolean) => {
      fake.push(frameWith(state, tripped))
      const pnl = String(-serial)
      await soon(() => latest().snapshot?.instances[0]?.drawdown?.pnl === pnl)
    }
    const timedOut = async () => {
      vi.advanceTimersByTime(300)
      await soon(() => logged.some((line) => line.includes('could not pause')))
      await soon(() => latest().link === 'connecting')
      vi.advanceTimersByTime(0)
      await soon(() => latest().link === 'connected' && latest().snapshot != null)
    }
    fake.ack.mode = 'silent'
    fake.push(frameWith('running', true))
    await soon(() => pauses().length === 1)
    await seen('paused', true)
    return { clock, seen, soon, timedOut }
  }

  it('叫停的回执超时，但引擎的帧报过已经停住：人恢复以后同一次到线不再叫', async () => {
    const { clock, seen, timedOut } = await stoppedWithoutAck()
    await timedOut()
    await seen('running', true)
    clock.now += 60_000 // 早过了重试的间隔
    await seen('running', true)
    await seen('running', true)
    expect(pauses()).toHaveLength(1)
  })

  it('上一次叫停超时后又到线：等过重试间隔才叫，迟到的旧回执不算这一次的，被拒了接着重试', async () => {
    const { clock, seen, soon, timedOut } = await stoppedWithoutAck()
    await seen('running', false)
    await timedOut()
    await seen('running', true)
    expect(pauses()).toHaveLength(1)
    fake.send({ v: 2, type: 'ack', cmd: 'instance.pause', id: 'trend-btc', ok: true })
    await seen('running', true)

    fake.ack = { mode: 'fail', message: 'refused' }
    clock.now += 600
    await seen('running', true)
    await soon(() => pauses().length === 2)
    await seen('running', true)
    clock.now += 600
    await seen('running', true)
    await soon(() => pauses().length === 3)
  })

  it('叫停的回执还没到，引擎已经停过、解锁、又到线：回执到了以后照样再叫一次', async () => {
    const { latest } = await setup()
    fake.ack.mode = 'silent'
    fake.push(frameWith('running', true))
    await until(() => pauses().length === 1)
    fake.push(frameWith('paused', true))
    fake.push(frameWith('running', false))
    fake.push(frameWith('running', true))
    fake.send({ v: 2, type: 'ack', cmd: 'instance.pause', id: 'trend-btc', ok: true })
    // 回执以后的帧才看得出：引擎一直在报
    fake.push(frameWith('running', true))
    const last = String(-serial)
    await until(() => latest().snapshot?.instances[0]?.drawdown?.pnl === last)
    fake.push(frameWith('running', true))
    await until(() => pauses().length === 2)
  })

  it('没到线的不叫', async () => {
    const { latest } = await setup()
    fake.push(frameWith('running', false))
    await until(() => latest().snapshot?.instances[0]?.drawdown?.tripped === false)
    expect(pauses()).toEqual([])
  })
})

describe('启动时的回撤线', () => {
  it('随 instance.create 发 drawdown_stop', async () => {
    await setup()
    const made = await bridge!.create(START)
    expect(made).toEqual(expect.objectContaining({ ok: true }))
    expect(commands().find((command) => command.type === 'instance.create')).toMatchObject({ drawdown_stop: '100' })
  })

  it('旧引擎（快照没有 engine.locks）不认回撤线：直接不启动', async () => {
    const { latest } = await setup()
    const frame = bridgeFrame()
    const { locks: _locks, ...engine } = frame.engine as Record<string, unknown>
    fake.push({ ...frame, engine })
    await until(() => latest().snapshot?.engine.locks === undefined)
    expect(await bridge!.create(START)).toMatchObject({ ok: false, error: 'limits_unsupported' })
    expect(sentTypes()).not.toContain('instance.create')
  })

  it('要求的限额档案读不出来或写不进去：不启动', async () => {
    dir = await mkdtemp(join(tmpdir(), 'katana-limits-'))
    const path = join(dir, 'engine-budgets.json')
    await writeFile(path, '{ broken')
    await setup({ path })
    expect(await bridge!.create(START)).toMatchObject({
      ok: false,
      error: 'limits_unsaved',
      message: expect.stringContaining('unreadable'),
    })
    expect(sentTypes()).not.toContain('instance.create')
    bridge!.close()
    await fake.close()

    await rm(path)
    await setup({ path })
    await mkdir(path) // 档案的位置被一个目录占着：改名改不过去
    expect(await bridge!.create(START)).toMatchObject({ ok: false, error: 'limits_unsaved' })
    expect(sentTypes()).not.toContain('instance.create')
  })
})

describe('升级', () => {
  it('主线格式的旧档案（engine-budgets.json）升级后启动时要求的限额仍在：松了的实例照样暂停', async () => {
    dir = await mkdtemp(join(tmpdir(), 'katana-limits-'))
    const demand = { maxNotional: '500', maxPositionNotional: null, drawdownStop: null }
    await writeFile(
      join(dir, 'engine-budgets.json'),
      JSON.stringify({
        format: 1,
        scope: null,
        instances: [{ id: 'trend-btc', maxNotional: '500' }],
        starts: [],
        demands: [{ id: 'trend-btc', demand, proposed: {}, launch: null }],
      }),
    )
    fake = await startFakeEngine()
    fake.push(bridgeFrame())
    const engine = engineFromEnv({ KATANA_ENGINE_URL: fake.url }, () => {}, dir).engine!
    let view: EngineView | undefined
    engine.watch((next) => (view = next))
    try {
      await until(() => sentTypes().includes('instance.pause'))
      expect(view?.records?.['trend-btc']?.limitsMissing).toEqual([
        { field: 'maxNotional', required: '500', actual: null },
      ])
    } finally {
      engine.close()
    }
  })
})

describe('交易锁', () => {
  it('锁上：每个还在交易的实例都 pause（原因「交易锁」），整台 stop 也发出；已暂停、已停的不管', async () => {
    const { latest } = await setup()
    const frame = bridgeFrame()
    const instances = frame.instances as { id: string; state: string }[]
    frame.instances = [
      ...instances,
      { ...instances[0]!, id: 'trend-sol', state: 'entries_stopped' },
      { ...instances[0]!, id: 'trend-old', state: 'stopped' },
    ]
    fake.push(frame)
    await until(() => latest().snapshot?.instances.length === 4)
    await bridge!.tradeLocked()
    const sent = fake.commands as { type: string; id?: string; reason?: string }[]
    expect(
      sent
        .filter((command) => command.type === 'instance.pause')
        .map((command) => command.id)
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(['trend-btc', 'trend-sol'])
    expect(
      sent.filter((command) => command.type === 'instance.pause').every((command) => command.reason === LOCK_REASON),
    ).toBe(true)
    // 每次锁恰好一次整台 stop（发的只有服务一处）
    expect(sent.filter((command) => command.type === 'stop')).toEqual([{ type: 'stop', reason: LOCK_REASON }])
    expect(latest().lockStop).toMatchObject({ ok: true })
    expect(fake.instances.map((item) => [item.id, item.state])).toEqual([
      ['trend-btc', 'paused'],
      ['trend-eth', 'paused'],
      ['trend-sol', 'paused'],
      ['trend-old', 'stopped'],
    ])
  })

  it('引擎不回执：lockStop 记失败和原因（顶栏牌子写「引擎未确认停止」）；下一次锁上先清掉', async () => {
    const { latest } = await setup({ stopTimeoutMs: 100 })
    const before = latest().snapshot
    fake.ack = { mode: 'silent' }
    await bridge!.tradeLocked()
    expect(latest().lockStop).toMatchObject({ ok: false, message: expect.any(String) })
    await until(() => latest().snapshot != null && latest().snapshot !== before)
    fake.ack = { mode: 'ok' }
    await bridge!.tradeLocked()
    expect(latest().lockStop).toMatchObject({ ok: true })
    const commands = fake.commands as { type: string }[]
    expect(commands.map((row) => row.type)).toEqual(['instance.pause', 'stop', 'instance.pause', 'stop'])
  })

  it('回执 ok 不算停好：之后的快照里实例还在跑就不写停了，并列出是哪些；真停下的那一帧才算', async () => {
    const { latest } = await setup()
    // idle：回执说成功，状态没变（停机失败、实例仍是 running）
    fake.ack = { mode: 'idle' }
    await bridge!.tradeLocked('e1')
    fake.push(bridgeFrame())
    await until(() => latest().lockStop?.running.length === 1)
    expect(latest().lockStop).toMatchObject({ ok: true, estopId: 'e1', stoppedAt: null, running: ['trend-btc'] })
    // 实例停了、引擎自己还在跑：仍不算
    const frame = bridgeFrame()
    frame.instances = (frame.instances as object[]).map((item) => ({ ...item, state: 'paused' }))
    fake.push(frame)
    await until(() => latest().lockStop?.running.length === 0)
    expect(latest().lockStop?.stoppedAt).toBeNull()
    fake.push({ ...frame, engine: { ...(frame.engine as object), state: 'stopped' } })
    await until(() => latest().lockStop?.stoppedAt != null)
  })

  it('连按两次：第二条停止等第一条有了结果才发，各记各的回执，第二条失败不会被第一条的成功盖掉', async () => {
    const { views } = await setup()
    fake.ack = { mode: 'silent' }
    const first = bridge!.tradeLocked('e1')
    const second = bridge!.tradeLocked('e2')
    const stops = () => (fake.commands as { type: string }[]).filter((command) => command.type === 'stop').length
    await until(() => stops() === 1)
    const reply = (ok: boolean) => fake.send({ v: 2, type: 'ack', cmd: 'stop', ok, ...(ok ? {} : { message: 'no' }) })
    const pauses = () => fake.send({ v: 2, type: 'ack', cmd: 'instance.pause', id: 'trend-btc', ok: true })
    pauses()
    reply(true)
    await first
    await until(() => stops() === 2)
    reply(false)
    await second
    const seen = views.flatMap((view) => (view.lockStop ? [`${view.lockStop.estopId} ${view.lockStop.ok}`] : []))
    expect([...new Set(seen)]).toEqual(['e1 true', 'e2 false'])
  })

  it('第一条超时、回执迟到：不算到第二条头上，第二条自己的失败留得住', async () => {
    const { latest } = await setup({ stopTimeoutMs: 300, stopOnly: true })
    fake.ack = { mode: 'silent' }
    await bridge!.tradeLocked('e1')
    expect(latest().lockStop).toMatchObject({ estopId: 'e1', ok: false })
    const second = bridge!.tradeLocked('e2')
    await until(() => (fake.commands as { type: string }[]).filter((command) => command.type === 'stop').length === 2)
    fake.send({ v: 2, type: 'ack', cmd: 'stop', ok: true })
    fake.send({ v: 2, type: 'ack', cmd: 'stop', ok: false, message: 'cannot stop' })
    await second
    expect(latest().lockStop).toMatchObject({ estopId: 'e2', ok: false, message: 'cannot stop' })
  })

  it('第二条也超时：等待时只来了第一条的成功，不当成第二条的；第二条的失败晚到也认得回来', async () => {
    const { latest } = await setup({ stopTimeoutMs: 200, stopOnly: true })
    fake.ack = { mode: 'silent' }
    await bridge!.tradeLocked('e1')
    const second = bridge!.tradeLocked('e2')
    await until(() => (fake.commands as { type: string }[]).filter((command) => command.type === 'stop').length === 2)
    fake.send({ v: 2, type: 'ack', cmd: 'stop', ok: true })
    await second
    expect(latest().lockStop).toMatchObject({ estopId: 'e2', ok: false, stoppedAt: null })
    fake.send({ v: 2, type: 'ack', cmd: 'stop', ok: false, message: 'cannot stop' })
    await until(() => latest().lockStop?.message === 'cannot stop')
    expect(latest().lockStop).toMatchObject({ estopId: 'e2', ok: false })
  })

  it('停过一次后引擎断开，再急停：请求没发出去，旧快照不能证明这一次停了', async () => {
    const { latest } = await setup()
    await bridge!.tradeLocked('e1')
    await until(() => latest().lockStop?.stoppedAt != null)
    await fake.close()
    await until(() => latest().link === 'connecting')
    await bridge!.tradeLocked('e2')
    expect(latest().lockStop).toMatchObject({ estopId: 'e2', ok: false, stoppedAt: null })
    fake = await startFakeEngine()
  })

  it('回执和已停的快照挤在一起到：不用再等下一帧就认出已停', async () => {
    const { latest } = await setup()
    await bridge!.tradeLocked('e1')
    await until(() => latest().snapshot?.engine.state === 'stopped')
    expect(latest().lockStop).toMatchObject({ running: [], stoppedAt: expect.any(Number) })
  })

  it('桥不在：不抛错', async () => {
    const { latest } = await setup()
    // 只读存档的用例不起假引擎
    await fake?.close()
    await until(() => latest().link === 'connecting')
    await expect(bridge!.tradeLocked()).resolves.toBeUndefined()
    fake = await startFakeEngine()
  })
})
