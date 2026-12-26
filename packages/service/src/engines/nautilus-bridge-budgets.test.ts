// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineView } from '@katanaview/market/wire/engine'
import type { InstanceBudget } from '@katanaview/market/wire/engine-budget'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { RELAX_RULES } from '../trading/ops.ts'
import { createBudgetFileStorage, parseBudgetData } from './instance-budgets.ts'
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

async function setup(options: { path?: string; stopTimeoutMs?: number } = {}) {
  fake = await startFakeEngine()
  const clock = { now: 1_800_000_000_000 }
  bridge = createEngineBridge({
    url: fake.url,
    stopTimeoutMs: options.stopTimeoutMs ?? 2000,
    relax: RELAX_RULES,
    now: () => clock.now,
    ...(options.path ? { budgetStorage: createBudgetFileStorage(options.path) } : {}),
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

  it('0042 实例已建但额度档案不可读时保留两份结果，不重复创建', async () => {
    dir = await mkdtemp(join(tmpdir(), 'katana-budgets-'))
    const path = join(dir, 'engine-budgets.json')
    await writeFile(path, '{ broken')
    const { latest } = await setup({ path })
    const result = await bridge!.create({
      catalogId: 'trend_donchian',
      name: 'sol',
      instrument: 'SOL-USDT-SWAP.OKX',
      params: { risk: '10', entry_period: 5 },
      budget: BUDGET,
    })
    expect(result).toMatchObject({
      ok: true,
      id: 'Trend-sol',
      budget: { ok: false, message: expect.stringContaining('unreadable') },
    })
    await until(() => latest().snapshot?.instances.some((item) => item.id === 'Trend-sol') === true)
    expect(fake.commands).toEqual([
      { type: 'catalog' },
      expect.objectContaining({ type: 'instance.create', id: 'sol' }),
    ])
    expect(latest().budgets['Trend-sol']).toMatchObject({ budget: null, pending: null })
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
    // 之后再来的帧不重复发
    fake.push(lossFrame('-130'))
    await until(() => latest().budgets['trend-btc']?.drawdown === '130')
    expect(fake.commands).toHaveLength(1)
  })

  it('没设额度的、已经暂停的实例不管', async () => {
    const { latest } = await setup()
    fake.push(lossFrame('0'))
    fake.push(lossFrame('-500'))
    await until(() => latest().budgets['trend-btc']?.drawdown === '500')
    expect(fake.commands).toEqual([])
  })

  it('叫引擎暂停没成：撤销记录，下一帧再试', async () => {
    const { latest } = await setup()
    await bridge!.setBudget('trend-btc', BUDGET)
    fake.push(lossFrame('0'))
    fake.ack = { mode: 'fail', message: '节点没响应' }
    fake.push(lossFrame('-120'))
    await until(() => fake.commands.length === 1)
    await until(() => latest().budgets['trend-btc']?.riskPaused === null)
    fake.ack = { mode: 'ok' }
    fake.push(lossFrame('-121'))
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

  it('桥不在：不抛错', async () => {
    const { latest } = await setup()
    // 只读存档的用例不起假引擎
    await fake?.close()
    await until(() => latest().link === 'connecting')
    await expect(bridge!.tradeLocked()).resolves.toBeUndefined()
    fake = await startFakeEngine()
  })
})
