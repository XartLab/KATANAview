// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineCreateInput, EngineView } from '@katanaview/market/wire/engine'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, defaultInstances, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { RELAX_RULES } from '../trading/ops.ts'
import { parseBudgetData, type BudgetData } from './instance-budgets.ts'
import { createEngineBridge, type EngineBridge } from './nautilus-bridge.ts'

// 启动时要求的限额写进存档以后：断线、服务重启、引擎重启都照它核对，松了就停、不让恢复。对着假引擎桥（真的本机 WebSocket）。

const REQUEST: EngineCreateInput = {
  catalogId: 'trend_donchian',
  name: 'sol',
  instrument: 'SOL-USDT-SWAP.OKX',
  params: { risk: '10', entry_period: 5 },
}
const START: EngineCreateInput = {
  ...REQUEST,
  maxNotional: '500',
  maxPositionNotional: '2000',
  budget: { drawdownStop: '100' },
}
const ID = 'Trend-sol'

let fake: FakeEngine
let bridge: EngineBridge | undefined
afterEach(async () => {
  bridge?.close()
  bridge = undefined
  await fake.close()
})

/** 一块盘：写进去的重启后读得到；full 时写不进去。 */
function createDisk() {
  const disk = { text: null as string | null, full: false }
  return Object.assign(disk, {
    storage: {
      load: () => ({ ok: true as const, data: disk.text === null ? null : parseBudgetData(disk.text) }),
      save(data: BudgetData) {
        if (disk.full) throw new Error('disk full')
        disk.text = JSON.stringify(data)
      },
    },
  })
}
type Disk = ReturnType<typeof createDisk>

const types = () => fake.commands.map((command) => (command as { type: string }).type)
const pauses = () => types().filter((type) => type === 'instance.pause').length

/** 接上引擎；再调一次就是服务重启。 */
async function connect(disk: Disk, stopTimeoutMs = 300) {
  bridge?.close()
  const mine = createEngineBridge({ url: fake.url, stopTimeoutMs, relax: RELAX_RULES, budgetStorage: disk.storage })
  bridge = mine
  let view: EngineView | undefined
  mine.watch((next) => (view = next))
  await until(() => view?.link === 'connected' && view.snapshot != null)
  return { bridge: mine, latest: () => view!, sol: () => view!.snapshot?.instances.find((item) => item.id === ID) }
}
async function setup() {
  fake = await startFakeEngine()
  // 真引擎的快照不带干预记录
  fake.push(bridgeFrame({ interventions: undefined }))
  const disk = createDisk()
  return { disk, ...(await connect(disk)) }
}
/** 引擎里的实例换成这样，再推一帧。 */
const push = (patch: Partial<FakeEngine['instances'][number]> = {}) => {
  const instances = fake.instances.map((item) => (item.id === ID ? { ...item, ...patch } : item))
  fake.push(bridgeFrame({ interventions: undefined, instances }))
}
const caps = (max_notional: string | null, max_position_notional: string | null = '2000') => ({
  own_limits: { max_notional, max_position_notional },
})

describe('审查单里的四种', () => {
  it('回执前断线，重连认出实例、还没停住又断线：再连上照样叫停', async () => {
    const { bridge, disk, latest, sol } = await setup()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    const result = bridge.create(START)
    await until(() => types().includes('instance.create'))
    const added = { ...defaultInstances()[0]!, id: ID, symbols: ['SOL-USDT-SWAP.OKX'], ...caps(null, null) }
    fake.drop()
    expect(await result).toMatchObject({ error: 'unanswered' })
    fake.push(bridgeFrame({ interventions: undefined, instances: [...defaultInstances(), added] }))
    await until(() => sol() !== undefined && latest().link === 'connected')
    fake.drop()
    await until(() => latest().link === 'connecting')
    const before = pauses()
    fake.ack = { mode: 'ok' }
    await until(() => sol()?.state === 'paused')
    expect(pauses()).toBeGreaterThan(before)
    expect(latest().budgets[ID]?.budget).toEqual(START.budget)
    // 服务这时重启也一样认得
    const again = await connect(disk)
    expect(await again.bridge.instance('resume', ID)).toMatchObject({ error: 'limits_missing' })
  })

  it('回撤线没存上、服务重启、快照没有干预记录：不让恢复，写明缺回撤线', async () => {
    const { bridge, disk } = await setup()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    const result = bridge.create(START)
    await until(() => types().includes('instance.create'))
    disk.full = true
    fake.ack = { mode: 'ok' }
    fake.instances = [
      ...defaultInstances(),
      { ...defaultInstances()[0]!, id: ID, symbols: ['SOL-USDT-SWAP.OKX'], ...caps('500') },
    ]
    fake.send({ v: 2, type: 'ack', cmd: 'instance.create', id: 'sol', ok: true, instance: ID })
    expect(await result).toMatchObject({ error: 'budget_not_saved', paused: true })
    const again = await connect(disk)
    expect(await again.bridge.instance('resume', ID)).toMatchObject({
      error: 'limits_missing',
      missing: [{ field: 'drawdownStop', required: '100', actual: null }],
    })
    disk.full = false
    expect(await again.bridge.setBudget(ID, { drawdownStop: '100' })).toMatchObject({ ok: true })
    expect(await again.bridge.instance('resume', ID)).toEqual({ ok: true })
  })

  it('引擎记的限额比要求的松：服务重启后也不让恢复，写明哪项；补齐就能恢复', async () => {
    const { bridge, disk } = await setup()
    fake.limits = 'ignored'
    expect(await bridge.create(START)).toMatchObject({ error: 'limits_not_applied', paused: true })
    push(caps('900'))
    const again = await connect(disk)
    expect(await again.bridge.instance('resume', ID)).toMatchObject({
      error: 'limits_missing',
      missing: [{ field: 'maxNotional', required: '500', actual: '900' }],
    })
    expect(types()).not.toContain('instance.resume')
    await again.bridge.setLimits(ID, { values: { maxNotional: '500' }, confirmed: false })
    await until(() => again.sol()?.ownLimits?.maxNotional === '500')
    expect(await again.bridge.instance('resume', ID)).toEqual({ ok: true })
  })

  it('只要求了回撤线：没存上时停着，补上以后重启也能恢复', async () => {
    const { bridge, disk } = await setup()
    // 这一种要快照带干预记录：原来就是看到那次暂停，把没要求的两项也当成缺
    fake.push(bridgeFrame())
    await bridge.catalog()
    const save = disk.storage.save
    let saves = 0
    disk.storage.save = (data) => {
      saves += 1
      if (saves === 2) throw new Error('disk full')
      save(data)
    }
    expect(await bridge.create({ ...REQUEST, budget: START.budget })).toMatchObject({ error: 'budget_not_saved' })
    expect(await bridge.instance('resume', ID)).toMatchObject({ error: 'limits_missing' })
    expect(await bridge.setBudget(ID, { drawdownStop: '100' })).toMatchObject({ ok: true })
    const again = await connect(disk)
    expect(await again.bridge.instance('resume', ID)).toEqual({ ok: true })
  })
})

describe('记录跟着人改，别的时候一直管着', () => {
  const started = async () => {
    const context = await setup()
    expect(await context.bridge.create(START)).toMatchObject({ ok: true, id: ID })
    return context
  }
  const demand = (disk: Disk) => parseBudgetData(disk.text!)?.demands?.[0]?.demand

  it('没要求的项明确记成 null；写在发启动指令之前', async () => {
    const { bridge, disk } = await setup()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    void bridge.create(REQUEST)
    await until(() => types().includes('instance.create'))
    expect(parseBudgetData(disk.text!)?.starts).toMatchObject([
      {
        engine: 'katana-engine',
        account: 'OKX-001',
        name: 'sol',
        demand: { maxNotional: null, maxPositionNotional: null, drawdownStop: null },
      },
    ])
  })

  it('引擎重启丢了限额：叫停', async () => {
    const { disk, sol } = await started()
    push(caps(null, null))
    await until(() => sol()?.state === 'paused')
    // 服务重启时实例又在跑，一样叫停
    push({ state: 'running' })
    const again = await connect(disk)
    await until(() => again.sol()?.state === 'paused')
  })

  it('人确认过的放宽、收紧都记下：不会被停，重启后按新的核对', async () => {
    const { bridge, disk, sol } = await started()
    // 引擎不肯（要确认）的不算
    expect(await bridge.setLimits(ID, { values: { maxNotional: '900' }, confirmed: false })).toMatchObject({
      loosens: ['maxNotional'],
    })
    expect(demand(disk)).toMatchObject({ maxNotional: '500' })
    expect(await bridge.setLimits(ID, { values: { maxNotional: '900' }, confirmed: true })).toEqual({ ok: true })
    await until(() => sol()?.ownLimits?.maxNotional === '900')
    await bridge.setLimits(ID, { values: { maxPositionNotional: '1000' }, confirmed: false })
    await until(() => sol()?.ownLimits?.maxPositionNotional === '1000')
    await bridge.setBudget(ID, { drawdownStop: '50' })
    expect(demand(disk)).toEqual({ maxNotional: '900', maxPositionNotional: '1000', drawdownStop: '50' })
    const again = await connect(disk)
    push()
    expect(await again.bridge.instance('pause', ID)).toEqual({ ok: true })
    expect(await again.bridge.instance('resume', ID)).toEqual({ ok: true })
    expect(pauses()).toBe(1)
  })

  it('放宽要等冷却：确认之前按原来的数，确认后按新的', async () => {
    const { bridge, disk, sol } = await started()
    fake.ack = { mode: 'silent' }
    const ack = (cmd: string, message?: string) =>
      fake.send({ v: 2, type: 'ack', cmd, id: ID, ok: true, ...(message ? { message } : {}) })
    const asked = bridge.setLimits(ID, { values: { maxNotional: '900' }, confirmed: true })
    await until(() => types().at(-1) === 'instance.limits')
    ack('instance.limits', '要到明天以后再确认一次才生效')
    expect(await asked).toMatchObject({ ok: true })
    expect(demand(disk)).toMatchObject({ maxNotional: '500' })
    const pending = { max_notional: { value: '900', confirmable_at: '2026-01-01', expires_at: '2027-01-01' } }
    push({ limits_pending: pending } as never)
    await until(() => sol()?.limitsPending !== undefined)
    const confirmed = bridge.confirmLimits(ID, ['maxNotional'], { maxNotional: '500' })
    await until(() => types().at(-1) === 'instance.limits.confirm')
    // 引擎照做的那一帧可能先于回执到
    push(caps('900'))
    await until(() => sol()?.ownLimits?.maxNotional === '900')
    ack('instance.limits.confirm')
    expect(await confirmed).toEqual({ ok: true })
    expect(demand(disk)).toMatchObject({ maxNotional: '900' })
    expect(pauses()).toBe(0)
  })

  it('没有记录的老实例照旧能恢复；删掉的实例清掉记录', async () => {
    const { bridge, disk } = await started()
    expect(await bridge.instance('resume', 'trend-eth')).toEqual({ ok: true })
    await bridge.instance('stop', ID)
    expect(await bridge.instance('remove', ID)).toEqual({ ok: true })
    expect(parseBudgetData(disk.text!)?.demands).toEqual([])
  })

  it('引擎说没挂上：要求不留着', async () => {
    const { bridge, disk } = await setup()
    expect(await bridge.create({ ...START, instrument: 'BTC-USDT-SWAP.OKX' })).toMatchObject({ ok: false })
    expect(parseBudgetData(disk.text!)?.starts).toEqual([])
  })
})
