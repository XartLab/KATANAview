// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { WebSocket } from 'ws'
import { engineSnapshotSchema, type EngineView } from '@katanaview/market/wire/engine'
import type { InstanceBudget } from '@katanaview/market/wire/engine-budget'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { RELAX_RULES } from '../trading/ops.ts'
import {
  createBudgetFileStorage,
  createInstanceBudgets,
  parseBudgetData,
  type BudgetStorage,
} from './instance-budgets.ts'
import { createEngineBridge, type EngineBridge } from './nautilus-bridge.ts'

// 实例的额度与回撤线、交易锁（#1479，ADR 0042 第 2、3、4 条）：对着假引擎桥（真的本机 WebSocket）验证。
// 冷却的时长是传进来的（真入口传 execution 里 0021 的 COOLDOWN_MS）；这里用一个能认的数，时钟手拨。

const COOLDOWN = 24 * 3600_000 // 0021 的 COOLDOWN_MS
const TTL = 7 * COOLDOWN // 0021 的 PENDING_TTL_MS
const BUDGET: InstanceBudget = { drawdownStop: '100' }
const DRAWDOWN_REASON = '回撤到线'
const LOCK_REASON = '交易锁'

let fake: FakeEngine
let bridge: EngineBridge | undefined
let dir: string | undefined
afterEach(async () => {
  bridge?.close()
  bridge = undefined
  // 只读存档的用例不起假引擎
  await fake?.close()
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = undefined
})

async function setup(options: { path?: string; storage?: BudgetStorage; stopTimeoutMs?: number } = {}) {
  fake = await startFakeEngine()
  const clock = { now: 1_800_000_000_000 }
  bridge = createEngineBridge({
    url: fake.url,
    stopTimeoutMs: options.stopTimeoutMs ?? 2000,
    relax: RELAX_RULES,
    now: () => clock.now,
    ...(options.path ? { budgetStorage: createBudgetFileStorage(options.path) } : {}),
    ...(options.storage ? { budgetStorage: options.storage } : {}),
  })
  const views: EngineView[] = []
  bridge.watch((view) => views.push(view))
  fake.push(bridgeFrame())
  await until(() => views.at(-1)?.snapshot != null && views.at(-1)?.link === 'connected')
  return { views, clock, latest: () => views.at(-1)! }
}

/** 一帧：trend-btc 名下一笔持仓，浮动盈亏 pnl。 */
const lossFrame = (pnl: string) =>
  bridgeFrame({
    positions: [
      {
        instrument_id: 'BTC-USDT-SWAP.OKX',
        strategy_id: 'trend-btc',
        position_side: 'LONG',
        quantity: '1',
        avg_px_open: '67000',
        realized_pnl: '0',
        unrealized_pnl: pnl,
        ts_opened: 1_790_000_000_000,
      },
    ],
  })

describe('早先的存档', () => {
  it('带最大仓位、单笔名义上限的旧存档照样读得出回撤线，两项丢掉；别的多余键仍当损坏', () => {
    const file = (budget: object) =>
      JSON.stringify({ format: 1, instances: { a: { record: { budget, pending: null }, riskPaused: null } } })
    expect(
      parseBudgetData(file({ maxPosition: '1', maxOrderNotional: '10', drawdownStop: '100' }))?.instances.a?.record,
    ).toEqual({ budget: { drawdownStop: '100' }, pending: null })
    expect(parseBudgetData(file({ drawdownStop: '100', other: '1' }))).toBeNull()
  })
})

describe('额度：收紧立刻生效，放宽进冷却', () => {
  it('第一次设立刻生效；收紧立刻生效；放宽进待生效，旧额度继续管用，冷却后要确认，过 7 天作废', async () => {
    const { clock, latest } = await setup()
    await expect(bridge!.setBudget('trend-btc', BUDGET)).resolves.toEqual({ ok: true, effect: 'applied' })
    expect(latest().budgets['trend-btc']).toMatchObject({ budget: BUDGET, pending: null })

    await expect(bridge!.setBudget('trend-btc', { ...BUDGET, drawdownStop: '50' })).resolves.toEqual({
      ok: true,
      effect: 'applied',
    })
    expect(latest().budgets['trend-btc']?.budget?.drawdownStop).toBe('50')

    const loosen = { ...BUDGET, drawdownStop: '80' }
    const at = clock.now
    await expect(bridge!.setBudget('trend-btc', loosen)).resolves.toEqual({
      ok: true,
      effect: 'pending',
      confirmableAt: at + COOLDOWN,
      expiresAt: at + TTL,
    })
    expect(latest().budgets['trend-btc']).toMatchObject({
      budget: { drawdownStop: '50' },
      pending: { budget: loosen, confirmableAt: at + COOLDOWN, expiresAt: at + TTL },
    })
    // 冷却没到：确认被拒，旧的管用
    clock.now = at + COOLDOWN - 1
    expect(await bridge!.confirmBudget('trend-btc')).toMatchObject({
      ok: false,
      message: expect.stringContaining('cooldown'),
    })
    // 到点不自动换，要确认
    clock.now = at + COOLDOWN
    fake.push(bridgeFrame())
    await until(() => latest().receivedAt !== null)
    expect(latest().budgets['trend-btc']?.budget?.drawdownStop).toBe('50')
    await expect(bridge!.confirmBudget('trend-btc')).resolves.toEqual({ ok: true, effect: 'applied' })
    expect(latest().budgets['trend-btc']).toMatchObject({ budget: loosen, pending: null })

    // 过期作废：再放宽一次，7 天不确认
    const again = clock.now
    await bridge!.setBudget('trend-btc', { drawdownStop: '90' })
    clock.now = again + TTL
    expect(await bridge!.confirmBudget('trend-btc')).toMatchObject({
      ok: false,
      message: expect.stringContaining('expired'),
    })
    fake.push(bridgeFrame())
    await until(() => latest().budgets['trend-btc']?.pending === null)
    expect(latest().budgets['trend-btc']?.budget).toEqual(loosen)
  })

  it('没有这个实例、额度一样、形状不对：拒收', async () => {
    await setup()
    expect(await bridge!.setBudget('nobody', BUDGET)).toMatchObject({ ok: false })
    await bridge!.setBudget('trend-btc', BUDGET)
    expect(await bridge!.setBudget('trend-btc', BUDGET)).toMatchObject({ ok: false })
  })

  const START = {
    catalogId: 'trend_donchian',
    name: 'sol',
    instrument: 'SOL-USDT-SWAP.OKX',
    params: { risk: '10', entry_period: 5 },
    maxNotional: '500',
    maxPositionNotional: '2000',
    budget: BUDGET,
  }
  const commands = () => fake.commands.map((command) => (command as { type: string }).type)

  it('0042 额度档案读不出来或写不进去：不启动', async () => {
    dir = await mkdtemp(join(tmpdir(), 'katana-budgets-'))
    const path = join(dir, 'engine-budgets.json')
    await writeFile(path, '{ broken')
    await setup({ path })
    expect(await bridge!.create(START)).toMatchObject({
      ok: false,
      error: 'budget_unavailable',
      message: expect.stringContaining('unreadable'),
    })
    expect(commands()).not.toContain('instance.create')
    bridge!.close()
    await fake.close()

    await rm(path)
    await setup({ path })
    await mkdir(path) // 档案的位置被一个目录占着：改名改不过去
    expect(await bridge!.create(START)).toMatchObject({ ok: false, error: 'budget_unavailable' })
    expect(commands()).not.toContain('instance.create')
  })

  it('0042 启动以后回撤线才没存上：暂停实例，回报没存上和停住没有', async () => {
    let saves = 0
    const storage: BudgetStorage = {
      load: () => ({ ok: true, data: null }),
      // 头一次是启动前写要求的限额
      save: () => {
        saves += 1
        if (saves > 1) throw new Error('disk full')
      },
    }
    const { latest } = await setup({ storage })
    expect(await bridge!.create(START)).toEqual({
      ok: false,
      error: 'budget_not_saved',
      id: 'Trend-sol',
      paused: true,
      message: expect.stringContaining('disk full'),
    })
    await until(() => latest().snapshot?.instances.at(-1)?.state === 'paused')
    expect(latest().budgets['Trend-sol']?.budget ?? null).toBeNull()
  })

  it('0042 回撤线没存上、引擎头一次没让暂停：下一帧再叫，直到停住', async () => {
    let saves = 0
    const save = () => {
      saves += 1
      if (saves === 2) fake.ack = { mode: 'fail', message: 'not ready' }
      if (saves > 1) throw new Error('disk full')
    }
    const { clock, latest } = await setup({ storage: { load: () => ({ ok: true, data: null }), save } })
    const created = bridge!.create(START)
    const pauses = () => commands().filter((type) => type === 'instance.pause').length
    await until(() => pauses() === 1)
    fake.ack = { mode: 'ok' }
    await until(() => {
      clock.now += 500
      fake.push(bridgeFrame({ instances: fake.instances }))
      return pauses() > 1
    })
    expect(await created).toMatchObject({ error: 'budget_not_saved', paused: true })
    await until(() => latest().snapshot?.instances.at(-1)?.state === 'paused')
  })

  it('同名旧实例留下的额度不算新实例的：照这次填的记，一样的数也算存上', async () => {
    const old = {
      record: { budget: { drawdownStop: '100' }, pending: null },
      riskPaused: { at: 1, drawdown: '100', line: '100' },
    }
    const storage: BudgetStorage = {
      load: () => ({ ok: true, data: { format: 1, instances: { 'Trend-sol': old } } }),
      save: () => {},
    }
    const { latest } = await setup({ storage })
    expect(await bridge!.create(START)).toMatchObject({ ok: true, id: 'Trend-sol' })
    expect(latest().budgets['Trend-sol']).toMatchObject({ budget: BUDGET, riskPaused: null })
  })

  it('改额度时写不进去：回失败，额度不变', async () => {
    const save = () => {
      throw new Error('disk full')
    }
    const { latest } = await setup({ storage: { load: () => ({ ok: true, data: null }), save } })
    expect(await bridge!.setBudget('trend-btc', BUDGET)).toMatchObject({
      ok: false,
      message: expect.stringContaining('disk full'),
    })
    expect(latest().budgets['trend-btc']?.budget ?? null).toBeNull()
  })

  it('额度存进数据目录，重启（新建一座桥）还在；存档读不出来就不覆盖、不让改', async () => {
    dir = await mkdtemp(join(tmpdir(), 'katana-budgets-'))
    const path = join(dir, 'engine-budgets.json')
    const first = await setup({ path })
    await bridge!.setBudget('trend-btc', BUDGET)
    await bridge!.setBudget('trend-btc', { drawdownStop: '500' })
    expect(first.latest().budgets['trend-btc']?.pending).not.toBeNull()
    bridge!.close()
    // 只读存档的用例不起假引擎
    await fake?.close()

    const second = await setup({ path })
    expect(second.latest().budgets['trend-btc']).toMatchObject({
      budget: BUDGET,
      pending: { budget: { drawdownStop: '500' } },
    })

    bridge!.close()
    // 只读存档的用例不起假引擎
    await fake?.close()
    await writeFile(path, '{ broken')
    await setup({ path })
    const refused = await bridge!.setBudget('trend-btc', BUDGET)
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining('unreadable') })
  })
})

describe('回撤碰线：叫引擎暂停并记风控暂停（事后守）', () => {
  it('回撤碰到线：发 instance.pause（原因「回撤到线」），记风控暂停，只发一次', async () => {
    const { latest } = await setup()
    await bridge!.setBudget('trend-btc', BUDGET)
    fake.push(lossFrame('0'))
    fake.push(lossFrame('-99'))
    await until(() => latest().budgets['trend-btc']?.drawdown === '99')
    expect(fake.commands).toEqual([])
    expect(latest().budgets['trend-btc']?.riskPaused).toBeNull()

    fake.push(lossFrame('-120'))
    await until(() => fake.instances[0]!.state === 'paused')
    expect(fake.commands).toEqual([{ type: 'instance.pause', id: 'trend-btc', reason: DRAWDOWN_REASON }])
    await until(() => latest().budgets['trend-btc']?.riskPaused !== null)
    expect(latest().budgets['trend-btc']).toMatchObject({
      drawdown: '120',
      riskPaused: { drawdown: '120', line: '100' },
    })
    // 之后再来的帧（实例已暂停）不重复发
    fake.push({ ...lossFrame('-130'), instances: fake.instances })
    await until(() => latest().budgets['trend-btc']?.drawdown === '130')
    expect(fake.commands).toHaveLength(1)
  })

  it('先叫停再告诉别人：听的人看到这一帧时，指令已经发出去了', async () => {
    await setup()
    await bridge!.setBudget('trend-btc', BUDGET)
    fake.push(lossFrame('0'))
    const sent = vi.spyOn(WebSocket.prototype, 'send')
    const before: number[] = []
    const stop = bridge!.watch((view) => {
      if (view.budgets['trend-btc']?.riskPaused)
        before.push(
          sent.mock.calls.filter(([text]) => typeof text === 'string' && text.includes('instance.pause')).length,
        )
    })
    fake.push(lossFrame('-120'))
    await until(() => before.length > 0)
    stop()
    sent.mockRestore()
    expect(before[0]).toBe(1)
  })

  it('没设额度的、已经暂停的实例不管', async () => {
    const { latest } = await setup()
    fake.push(lossFrame('0'))
    fake.push(lossFrame('-500'))
    await until(() => latest().budgets['trend-btc']?.drawdown === '500')
    expect(fake.commands).toEqual([])
  })

  it('叫引擎暂停没成：记录留着，不每帧重发，隔几秒再试到成', async () => {
    const { clock, latest } = await setup()
    await bridge!.setBudget('trend-btc', BUDGET)
    fake.push(lossFrame('0'))
    fake.ack = { mode: 'fail', message: '节点没响应' }
    fake.push(lossFrame('-120'))
    await until(() => fake.commands.length === 1)
    for (const pnl of ['-121', '-122', '-123']) {
      fake.push(lossFrame(pnl))
      await until(() => latest().budgets['trend-btc']?.drawdown === pnl.slice(1))
    }
    expect(fake.commands).toHaveLength(1)
    expect(latest().budgets['trend-btc']?.riskPaused).toMatchObject({ drawdown: '120', line: '100' })
    fake.ack = { mode: 'ok' }
    clock.now += 5000
    // 盈亏涨回线内也照样要停：碰过线就算
    fake.push(lossFrame('0'))
    await until(() => fake.instances[0]!.state === 'paused')
    expect(fake.commands).toHaveLength(2)
  })

  it('恢复以后风控暂停清掉，回撤从恢复那一帧重新量', async () => {
    const { latest } = await setup()
    await bridge!.setBudget('trend-btc', BUDGET)
    fake.push(lossFrame('0'))
    fake.push(lossFrame('-120'))
    await until(() => latest().budgets['trend-btc']?.riskPaused !== null)
    await expect(bridge!.instance('resume', 'trend-btc')).resolves.toEqual({ ok: true })
    expect(latest().budgets['trend-btc']?.riskPaused).toBeNull()
    // 还是同样的亏损，但高点从恢复起算：不会马上又碰线
    fake.push(lossFrame('-120'))
    fake.push(lossFrame('-130'))
    await until(() => latest().budgets['trend-btc']?.drawdown === '10')
    expect(fake.instances[0]!.state).toBe('running')
  })

  // 真引擎的帧只带没平的仓位（k-atana snapshot.py 的 positions_open）：平掉的一笔从 positions 里消失，亏损不能跟着没了。
  it('一笔笔平掉的亏损累加：每笔都没到线，加起来到线就暂停', async () => {
    const { latest } = await setup()
    await bridge!.setBudget('trend-btc', BUDGET)
    const fill = (id: string, side: 'BUY' | 'SELL', ts: number) => ({
      trade_id: id,
      client_order_id: `O-${id}`,
      venue_order_id: null,
      strategy_id: 'trend-btc',
      instrument_id: 'BTC-USDT-SWAP.OKX',
      order_side: side,
      last_qty: '1',
      last_px: side === 'BUY' ? '67000' : '66950',
      commission: '5',
      commission_currency: 'USDT',
      ts_event: ts,
    })
    const fills: ReturnType<typeof fill>[] = []
    const instruments = [
      { instrument_id: 'BTC-USDT-SWAP.OKX', multiplier: '1', price_increment: '0.1', size_increment: '0.01' },
    ]
    const flat = () => fake.push(bridgeFrame({ instruments, positions: [], fills: [...fills] }))
    flat()
    for (const round of [1, 2]) {
      const opened = 1_790_000_000_000 + round * 60_000
      fills.push(fill(`open-${round}`, 'BUY', opened))
      const open = lossFrame('-50').positions as Record<string, unknown>[]
      fake.push(bridgeFrame({ positions: [{ ...open[0]!, realized_pnl: '-5', ts_opened: opened }], fills: [...fills] }))
      fills.push(fill(`close-${round}`, 'SELL', opened + 30_000))
      flat()
      await until(() => latest().budgets['trend-btc']?.drawdown === String(round * 60))
    }
    await until(() => fake.commands.length === 1)
    expect(latest().budgets['trend-btc']?.riskPaused).toMatchObject({ line: '100' })
  })

  // 引擎重启（k-atana#3852）：旧引擎不记暂停，重启后实例自己跑起来；风控暂停还记着，服务要再拦一次。
  describe('已经记了风控暂停，实例却又在跑', () => {
    /** 带着假引擎眼下的实例状态推一帧（bridgeFrame 自带的实例永远是运行中）。 */
    const pushLoss = (pnl: string) => fake.push({ ...lossFrame(pnl), instances: fake.instances })
    const PAUSE = { type: 'instance.pause', id: 'trend-btc', reason: DRAWDOWN_REASON }

    /** 碰线并停住：引擎回了执，服务也看到了「已暂停」。 */
    async function pausedAtLine(options: Parameters<typeof setup>[0] = {}) {
      const context = await setup(options)
      await bridge!.setBudget('trend-btc', BUDGET)
      pushLoss('0')
      pushLoss('-120')
      await until(() => context.latest().snapshot?.instances[0]?.state === 'paused')
      expect(fake.commands).toEqual([PAUSE])
      return context
    }

    /** 引擎重启：连接断开再连上，连上后的第一帧实例就是 state。 */
    async function restartEngine(views: EngineView[], state: 'running' | 'entries_stopped' | 'paused', pnl: string) {
      const seen = views.length
      fake.drop()
      fake.instances[0]!.state = state
      pushLoss(pnl) // 没有连接时推的帧，等重连后发出
      await until(() => views.slice(seen).some((view) => view.link === 'connecting'))
      await until(() => views.at(-1)!.link === 'connected')
    }

    it.each(['running', 'entries_stopped'] as const)('引擎重启后实例是 %s：重新暂停，记录留着', async (state) => {
      const { views, latest } = await pausedAtLine()
      // 重启后盈亏从 0 算起，回撤没到线：照样要拦
      await restartEngine(views, state, '0')
      await until(() => fake.commands.length === 2)
      expect(fake.commands).toEqual([PAUSE, PAUSE])
      await until(() => latest().snapshot?.instances[0]?.state === 'paused')
      expect(latest().budgets['trend-btc']?.riskPaused).toMatchObject({ drawdown: '120', line: '100' })
    })

    it('重启的引擎先报一帧已停止（策略还没起来）再报运行中：不算人恢复的，照样重新暂停', async () => {
      const { views, latest } = await pausedAtLine()
      fake.drop()
      fake.push({ ...lossFrame('0'), instances: [{ ...fake.instances[0]!, state: 'stopped' }] })
      await until(() => views.at(-1)!.link === 'connected' && latest().snapshot?.instances[0]?.state === 'stopped')
      fake.instances[0]!.state = 'running'
      pushLoss('0')
      await until(() => fake.commands.length === 2)
      expect(fake.commands).toEqual([PAUSE, PAUSE])
      expect(latest().budgets['trend-btc']?.riskPaused).not.toBeNull()
    })

    it('引擎重启后还是暂停：不再发', async () => {
      const { views, latest } = await pausedAtLine()
      await restartEngine(views, 'paused', '-130')
      await until(() => latest().budgets['trend-btc']?.drawdown === '130')
      expect(fake.commands).toEqual([PAUSE])
    })

    it('服务和引擎都重启：靠存下来的记录重新暂停', async () => {
      dir = await mkdtemp(join(tmpdir(), 'katana-budgets-'))
      const path = join(dir, 'engine-budgets.json')
      await pausedAtLine({ path })
      bridge!.close()
      await fake.close()
      await setup({ path }) // 新的假引擎第一帧就是运行中
      await until(() => fake.commands.length === 1)
      expect(fake.commands).toEqual([PAUSE])
    })

    it('暂停的回执没到：不管过多久都不重复发', async () => {
      const { clock, latest } = await setup()
      await bridge!.setBudget('trend-btc', BUDGET)
      fake.push(lossFrame('0'))
      fake.ack = { mode: 'silent' }
      fake.push(lossFrame('-120'))
      await until(() => fake.commands.length === 1)
      clock.now += 60_000
      fake.push(lossFrame('-121'))
      await until(() => latest().budgets['trend-btc']?.drawdown === '121')
      expect(fake.commands).toHaveLength(1)
    })

    it('回执超时没到，但已经看到它停住：算停成了，之后引擎重启照样拦', async () => {
      const { views, latest } = await setup({ stopTimeoutMs: 200 })
      await bridge!.setBudget('trend-btc', BUDGET)
      pushLoss('0')
      fake.ack = { mode: 'silent' }
      pushLoss('-120')
      await until(() => fake.commands.length === 1)
      fake.instances[0]!.state = 'paused'
      pushLoss('-121')
      await until(() => latest().snapshot?.instances[0]?.state === 'paused')
      await new Promise((resolve) => setTimeout(resolve, 400)) // 等回执超时
      expect(latest().budgets['trend-btc']?.riskPaused).toMatchObject({ drawdown: '120', line: '100' })
      fake.ack = { mode: 'ok' }
      await restartEngine(views, 'running', '0')
      await until(() => fake.commands.length === 2)
      expect(fake.commands).toEqual([PAUSE, PAUSE])
    })

    it('回执没到引擎就断了：记录留着，连上后重新暂停', async () => {
      const { views, latest } = await setup()
      await bridge!.setBudget('trend-btc', BUDGET)
      pushLoss('0')
      fake.ack = { mode: 'silent' }
      pushLoss('-120')
      await until(() => fake.commands.length === 1)
      fake.ack = { mode: 'ok' }
      await restartEngine(views, 'running', '0')
      await until(() => latest().snapshot?.instances[0]?.state === 'paused')
      expect(fake.commands).toEqual([PAUSE, PAUSE])
      expect(latest().budgets['trend-btc']?.riskPaused).toMatchObject({ drawdown: '120' })
    })

    it('回执刚到：排在前面的旧帧还写着运行中，不重复发；几秒后还在跑才再发', () => {
      let now = 1_800_000_000_000
      const budgets = createInstanceBudgets({ now: () => now, relax: RELAX_RULES })
      budgets.set('trend-btc', BUDGET)
      const observe = (pnl: string) => budgets.observe(engineSnapshotSchema.parse(lossFrame(pnl))).pauses.length
      expect(observe('0')).toBe(0)
      expect(observe('-120')).toBe(1)
      budgets.pauseAcked('trend-btc')
      expect(observe('-121')).toBe(0)
      now += 5000
      expect(observe('-122')).toBe(1)
    })

    it('引擎回执说停了、帧里却一直在跑：过几秒再叫一次', async () => {
      const { clock, latest } = await setup()
      await bridge!.setBudget('trend-btc', BUDGET)
      fake.ack = { mode: 'idle' }
      pushLoss('0')
      pushLoss('-120')
      await until(() => fake.commands.length === 1)
      pushLoss('-121')
      await until(() => latest().budgets['trend-btc']?.drawdown === '121')
      expect(fake.commands).toHaveLength(1)
      clock.now += 5000
      pushLoss('-122')
      await until(() => fake.commands.length === 2)
    })

    it('时钟往回拨：等待时间算过期，不会一直不再拦', () => {
      let now = 1_800_000_000_000
      const budgets = createInstanceBudgets({ now: () => now, relax: RELAX_RULES })
      budgets.set('trend-btc', BUDGET)
      const observe = (pnl: string) => budgets.observe(engineSnapshotSchema.parse(lossFrame(pnl))).pauses.length
      observe('0')
      expect(observe('-120')).toBe(1)
      budgets.pauseFailed('trend-btc')
      now -= 3600_000
      expect(observe('-121')).toBe(1)
    })

    it('已经看到停住就算了结：回执一直没来，之后又跑起来马上再叫停', () => {
      const budgets = createInstanceBudgets({ now: () => 1_800_000_000_000, relax: RELAX_RULES })
      budgets.set('trend-btc', BUDGET)
      const observe = (pnl: string, state: 'running' | 'paused') => {
        const frame = engineSnapshotSchema.parse(lossFrame(pnl))
        const instances = frame.instances.map((instance) =>
          instance.id === 'trend-btc' ? { ...instance, state } : instance,
        )
        return budgets.observe({ ...frame, instances }).pauses.length
      }
      observe('0', 'running')
      expect(observe('-120', 'running')).toBe(1)
      expect(observe('-120', 'paused')).toBe(0)
      // 停住以后在别处恢复，又亏到线：那次没回执的暂停不能挡着这一次
      expect(observe('0', 'running')).toBe(0)
      expect(observe('-120', 'running')).toBe(1)
    })

    it('重新暂停没成：记录留着，过一会儿再试', async () => {
      const { views, clock, latest } = await pausedAtLine()
      fake.ack = { mode: 'fail', message: '节点没响应' }
      await restartEngine(views, 'running', '0')
      await until(() => fake.commands.length === 2)
      pushLoss('-1')
      await until(() => latest().budgets['trend-btc']?.drawdown === '1')
      expect(latest().budgets['trend-btc']?.riskPaused).not.toBeNull()
      fake.ack = { mode: 'ok' }
      clock.now += 5000
      pushLoss('-2')
      await until(() => fake.instances[0]!.state === 'paused')
      expect(fake.commands).toHaveLength(3)
    })

    it('没断过连接、从暂停变回运行：是人在别处恢复的，清掉记录、回撤从这一帧重新量', async () => {
      const { latest } = await pausedAtLine()
      fake.instances[0]!.state = 'running'
      pushLoss('-120')
      await until(() => latest().budgets['trend-btc']?.riskPaused === null)
      expect(latest().budgets['trend-btc']?.drawdown).toBe('0')
      pushLoss('-219')
      await until(() => latest().budgets['trend-btc']?.drawdown === '99')
      expect(fake.commands).toEqual([PAUSE])
      // 恢复以后再亏到线，照样拦
      pushLoss('-220')
      await until(() => fake.commands.length === 2)
      expect(latest().budgets['trend-btc']?.riskPaused).toMatchObject({ drawdown: '100', line: '100' })
    })
  })
})

describe('有仓位没有浮动盈亏（引擎还没收到报价）', () => {
  const position = (instrument: string, pnl: string | null, patch: object = {}) => ({
    instrument_id: `${instrument}-USDT-SWAP.OKX`,
    strategy_id: 'trend-btc',
    position_side: 'LONG',
    quantity: '1',
    avg_px_open: '67000',
    realized_pnl: '0',
    unrealized_pnl: pnl,
    ts_opened: 1_790_000_000_000,
    ...patch,
  })
  function watch() {
    const clock = { now: 1_800_000_000_000 }
    const logs: string[] = []
    const budgets = createInstanceBudgets({
      now: () => clock.now,
      relax: RELAX_RULES,
      log: (message) => logs.push(message),
    })
    budgets.set('trend-btc', BUDGET)
    const observe = (...positions: ReturnType<typeof position>[]) => {
      const snapshot = engineSnapshotSchema.parse(bridgeFrame({ positions } as never))
      budgets.recognize(snapshot)
      return budgets.observe(snapshot)
    }
    return { clock, logs, budgets, observe, state: () => budgets.states(null)['trend-btc']! }
  }

  it('一个仓位没数、另一个亏过线：照样暂停', () => {
    const { observe, state } = watch()
    expect(observe(position('BTC', null), position('ETH', '0')).pauses).toHaveLength(0)
    expect(observe(position('BTC', null), position('ETH', '-5000')).pauses).toMatchObject([{ drawdown: '5000' }])
    expect(state().riskPaused).toMatchObject({ drawdown: '5000', line: '100' })
  })

  it('没量全的帧不抬高高点：别的仓位先赚 120 再回到 0，不算回撤', () => {
    const { observe, state } = watch()
    observe(position('BTC', '0'), position('ETH', '0'))
    observe(position('BTC', null), position('ETH', '120'))
    expect(observe(position('BTC', null), position('ETH', '0')).pauses).toHaveLength(0)
    expect(state().drawdown).toBe('0')
  })

  it('原来浮盈 120，引擎重启后还没行情：不当成亏了 120', () => {
    const { observe, state } = watch()
    observe(position('BTC', '0'))
    observe(position('BTC', '120'))
    expect(observe(position('BTC', null, { ts_opened: 1_800_000_000_000 })).pauses).toHaveLength(0)
    expect(state().drawdown).toBe('0')
  })

  it('服务重启后第一帧就没数：头一个数当起点，浮盈浮亏都不算成回撤，之后的亏损照算', () => {
    for (const [first, next] of [
      ['120', '20'],
      ['-300', '-400'],
    ] as const) {
      const { observe, state } = watch()
      observe(position('BTC', null))
      expect(observe(position('BTC', first)).pauses).toHaveLength(0)
      expect(state().drawdown).toBe('0')
      expect(observe(position('BTC', next)).pauses).toMatchObject([{ drawdown: '100' }])
    }
  })

  it('过十秒还没数：写一次日志，状态里列出缺哪个；有数了就撤掉', () => {
    const { clock, logs, observe, state } = watch()
    observe(position('BTC', null))
    clock.now += 9_999
    observe(position('BTC', null))
    expect([logs, state().unpriced]).toEqual([[], []])
    clock.now += 1
    expect(observe(position('BTC', null)).changed).toBe(true)
    expect(observe(position('BTC', null)).changed).toBe(false)
    expect(logs).toEqual([expect.stringContaining('BTC-USDT-SWAP.OKX')])
    expect(state().unpriced).toEqual(['BTC-USDT-SWAP.OKX'])
    expect(observe(position('BTC', '0')).changed).toBe(true)
    expect(state().unpriced).toEqual([])
  })

  it('等过十秒才有数：旧仓位的浮亏从开仓价起全算，宁可多停', () => {
    const { clock, observe } = watch()
    observe(position('BTC', null))
    clock.now += 10_000
    observe(position('BTC', null))
    expect(observe(position('BTC', '-300')).pauses).toMatchObject([{ drawdown: '300' }])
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
    fake.ack = { mode: 'silent' }
    await bridge!.tradeLocked()
    expect(latest().lockStop).toMatchObject({ ok: false, message: expect.any(String) })
    fake.ack = { mode: 'ok' }
    await bridge!.tradeLocked()
    expect(latest().lockStop).toMatchObject({ ok: true })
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
    const { latest } = await setup({ stopTimeoutMs: 300 })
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
    const { latest } = await setup({ stopTimeoutMs: 200 })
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
