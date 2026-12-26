// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineCreateInput, EngineView } from '@katanaview/market/wire/engine'
import type { EngineOrderGateway } from '@katanaview/market/wire/engine-orders'
import type { LaunchRecord } from '@katanaview/market/wire/engine-launch'
import { TEST_BACKTEST } from '@katanaview/market/wire/engine-launch-test-support'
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
const LAUNCH: LaunchRecord = {
  strategyId: 'trend_donchian',
  instrument: 'SOL-USDT-SWAP.OKX',
  symbol: 'SOLUSDT-PERP.OKX',
  params: { risk: '10', entry_period: 5 },
  changed: {},
  backtest: TEST_BACKTEST,
}

let fake: FakeEngine
let bridge: EngineBridge | undefined
/** 时钟拨快多少毫秒。 */
let ahead = 0
afterEach(async () => {
  bridge?.close()
  bridge = undefined
  ahead = 0
  await fake.close()
})

/** 一块盘：写进去的重启后读得到；full 时写不进去。 */
function createDisk() {
  const disk = { text: null as string | null, full: false, broken: false }
  return Object.assign(disk, {
    storage: {
      load: () =>
        disk.broken
          ? { ok: false as const, message: 'cannot read' }
          : { ok: true as const, data: disk.text === null ? null : parseBudgetData(disk.text) },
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
  const mine = createEngineBridge({
    url: fake.url,
    stopTimeoutMs,
    relax: RELAX_RULES,
    budgetStorage: disk.storage,
    now: () => Date.now() + ahead,
  })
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
const started = async () => {
  const context = await setup()
  expect(await context.bridge.create(START)).toMatchObject({ ok: true, id: ID })
  return context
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
  const demand = (disk: Disk) => parseBudgetData(disk.text!)?.demands?.[0]?.demand

  it('没要求的项明确记成 null；写在发启动指令之前', async () => {
    const { bridge, disk } = await setup()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    void bridge.create(REQUEST)
    await until(() => types().includes('instance.create'))
    expect(parseBudgetData(disk.text!)?.scope).toBe('katana-engine|OKX-001')
    expect(parseBudgetData(disk.text!)?.starts).toMatchObject([
      {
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

  it('引擎说没挂上：再看几秒还没有它，要求才删掉', async () => {
    const { bridge, disk } = await setup()
    expect(await bridge.create({ ...START, instrument: 'BTC-USDT-SWAP.OKX' })).toMatchObject({ ok: false })
    ahead = 3000
    push()
    await until(() => parseBudgetData(disk.text!)?.starts?.length === 0)
  })

  it('没等到回执服务就关了：要求留着，重启后照样认、照样停', async () => {
    const { bridge, disk } = await setup()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    const result = bridge.create(START)
    await until(() => types().includes('instance.create'))
    bridge.close()
    expect(await result).toMatchObject({ error: 'unanswered' })
    fake.ack = { mode: 'ok' }
    const added = { ...defaultInstances()[0]!, id: ID, symbols: ['SOL-USDT-SWAP.OKX'], ...caps('900') }
    fake.push(bridgeFrame({ interventions: undefined, instances: [...defaultInstances(), added] }))
    const again = await connect(disk)
    await until(() => again.sol()?.state === 'paused')
    expect(again.latest().budgets[ID]?.budget).toEqual(START.budget)
  })

  it('没确认的放宽没等到回执：要求不变；引擎照做了但存不下：如实说', async () => {
    const { bridge, disk } = await started()
    fake.ack = { mode: 'silent' }
    expect(await bridge.setLimits(ID, { values: { maxNotional: '900' }, confirmed: false })).toMatchObject({
      ok: false,
    })
    expect(demand(disk)).toMatchObject({ maxNotional: '500' })
    fake.ack = { mode: 'ok' }
    disk.full = true
    expect(await bridge.setLimits(ID, { values: { maxNotional: '100' }, confirmed: false })).toMatchObject({
      ok: false,
      message: expect.stringContaining('disk full'),
    })
    // 盘好了，下一帧补写
    disk.full = false
    push(caps('100'))
    await until(() => demand(disk)?.maxNotional === '100')
    expect(pauses()).toBe(0)
  })

  it('断线前没结果的同名启动：刚重连时不许再来一次，免得换掉头一次的要求', async () => {
    const { bridge, latest } = await setup()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    const first = bridge.create(START)
    await until(() => types().includes('instance.create'))
    fake.drop()
    await first
    fake.ack = { mode: 'ok' }
    await until(() => latest().link === 'connected' && latest().snapshot !== null)
    expect(await bridge.create({ ...REQUEST, maxNotional: '900' })).toMatchObject({ error: 'unanswered' })
    expect(types().filter((type) => type === 'instance.create')).toHaveLength(1)
  })

  it('存档读不出来：在跑的叫停、不让恢复；读得出来了就照常', async () => {
    const { disk } = await started()
    disk.broken = true
    const again = await connect(disk)
    await until(() => again.sol()?.state === 'paused')
    expect(await again.bridge.instance('resume', ID)).toMatchObject({ error: 'limits_unreadable' })
    disk.broken = false
    push()
    await until(() => again.latest().budgets[ID]?.budget != null)
    expect(await again.bridge.instance('resume', ID)).toEqual({ ok: true })
  })

  it('删掉后马上同名重建：不拿旧的那行核对', async () => {
    const { bridge } = await setup()
    expect(await bridge.create({ ...START, maxNotional: '900' })).toMatchObject({ ok: true })
    await bridge.instance('stop', ID)
    await bridge.instance('remove', ID)
    expect(await bridge.create(START)).toMatchObject({ ok: true })
    expect(pauses()).toBe(0)
  })

  it('引擎说没挂上、其实已经跑起来：要求照样管着它', async () => {
    const { bridge, latest, sol } = await setup()
    await bridge.catalog()
    fake.ack = { mode: 'fail', message: '写实例存档失败' }
    expect(await bridge.create(START)).toMatchObject({ ok: false })
    fake.ack = { mode: 'ok' }
    const added = { ...defaultInstances()[0]!, id: ID, symbols: ['SOL-USDT-SWAP.OKX'], ...caps('900') }
    fake.push(bridgeFrame({ interventions: undefined, instances: [...defaultInstances(), added] }))
    await until(() => sol()?.state === 'paused')
    expect(latest().budgets[ID]?.budget).toEqual(START.budget)
  })

  it('换到别的账户：那边的同名实例不拿这边的记录比；换回来还在', async () => {
    const { bridge, disk, latest } = await started()
    const mine = fake.instances
    const account = { account_id: 'OKX-002', balances: [] }
    const other = { ...mine.at(-1)!, account: 'OKX-002', ...caps(null, null) }
    fake.push(bridgeFrame({ interventions: undefined, account, instances: [other] }))
    await until(() => latest().snapshot?.account.accountId === 'OKX-002')
    expect(latest().budgets[ID]?.budget ?? null).toBeNull()
    await bridge.instance('pause', ID)
    expect(await bridge.instance('resume', ID)).toEqual({ ok: true })
    expect(pauses()).toBe(1)
    // 刚连上还没报账户的帧不比；换回来的账户照旧管着，服务重启过也一样
    const lost = mine.map((item) => (item.id === ID ? { ...item, ...caps(null, null) } : item))
    fake.push(bridgeFrame({ interventions: undefined, account: { account_id: null, balances: [] }, instances: lost }))
    const again = await connect(disk)
    expect(pauses()).toBe(1)
    fake.push(bridgeFrame({ interventions: undefined, instances: lost }))
    await until(() => again.sol()?.state === 'paused')
    expect(again.latest().budgets[ID]?.budget).toEqual(START.budget)
  })

  it('引擎丢了限额、回撤线没存上时想补得更松：限额要确认，回撤线照样等冷却', async () => {
    const { bridge, disk } = await setup()
    await bridge.catalog()
    const save = disk.storage.save
    let saves = 0
    disk.storage.save = (data) => {
      saves += 1
      if (saves === 2) throw new Error('disk full')
      save(data)
    }
    fake.limits = 'ignored'
    expect(await bridge.create(START)).toMatchObject({ error: 'budget_not_saved' })
    expect(await bridge.setLimits(ID, { values: { maxNotional: '900' }, confirmed: false })).toMatchObject({
      ok: false,
      loosens: ['maxNotional'],
    })
    expect(await bridge.setBudget(ID, { drawdownStop: '999' })).toMatchObject({ ok: true, effect: 'pending' })
    expect(demand(disk)).toMatchObject({ maxNotional: '500', drawdownStop: '100' })
  })

  it('确认过的放宽没等到回执：引擎报出那个数才算，别的数照样不行', async () => {
    const { bridge, disk, sol } = await started()
    fake.ack = { mode: 'silent' }
    const change = { values: { maxNotional: '900' }, confirmed: true }
    expect(await bridge.setLimits(ID, change)).toMatchObject({ ok: false })
    expect(demand(disk)).toMatchObject({ maxNotional: '500' })
    push(caps('900'))
    await until(() => demand(disk)?.maxNotional === '900')
    expect(pauses()).toBe(0)
    expect(await bridge.setLimits(ID, { ...change, values: { maxNotional: '2000' } })).toMatchObject({ ok: false })
    fake.ack = { mode: 'ok' }
    push(caps('1500'))
    await until(() => sol()?.state === 'paused')
  })

  it('引擎说没挂上、其实跑起来了，马上不带限额重试：头一次的要求不会被换掉', async () => {
    const { bridge, disk, sol } = await setup()
    await bridge.catalog()
    fake.ack = { mode: 'fail', message: '写实例存档失败' }
    expect(await bridge.create(START)).toMatchObject({ ok: false })
    fake.ack = { mode: 'ok' }
    const added = { ...defaultInstances()[0]!, id: ID, symbols: ['SOL-USDT-SWAP.OKX'], ...caps('900') }
    const retry = bridge.create(REQUEST)
    fake.push(bridgeFrame({ interventions: undefined, instances: [...defaultInstances(), added] }))
    expect(await retry).toMatchObject({ ok: false })
    await until(() => sol()?.state === 'paused')
    expect(demand(disk)).toMatchObject({ maxNotional: '500', drawdownStop: '100' })
  })

  it('重连后还没报账户：不删、不恢复、不改记录', async () => {
    const { bridge, disk, latest, sol } = await started()
    await bridge.instance('stop', ID)
    await until(() => sol()?.state === 'stopped')
    fake.push(
      bridgeFrame({
        interventions: undefined,
        account: { account_id: null, balances: [] },
        instances: fake.instances,
      }),
    )
    fake.drop()
    await until(() => latest().link === 'connecting')
    await until(() => latest().link === 'connected' && latest().snapshot !== null)
    const refused = { ok: false, message: expect.stringContaining('account') }
    expect(await bridge.instance('remove', ID)).toEqual(refused)
    expect(await bridge.instance('resume', ID)).toEqual(refused)
    expect(await bridge.setBudget(ID, { drawdownStop: '50' })).toEqual(refused)
    expect(demand(disk)).toEqual({ maxNotional: '500', maxPositionNotional: '2000', drawdownStop: '100' })
  })

  it('改限额超时：晚到的回执算在它自己头上，这之前不许再改', async () => {
    const { bridge, disk } = await started()
    fake.ack = { mode: 'silent' }
    const change = (maxNotional: string, confirmed: boolean) =>
      bridge.setLimits(ID, { values: { maxNotional }, confirmed })
    expect(await change('400', false)).toMatchObject({ ok: false })
    expect(await change('900', true)).toMatchObject({ message: expect.stringContaining('still waiting') })
    fake.send({ v: 2, type: 'ack', cmd: 'instance.limits', id: ID, ok: true })
    await until(() => demand(disk)?.maxNotional === '400')
    push(caps('400'))
    fake.ack = { mode: 'ok' }
    expect(await change('300', false)).toEqual({ ok: true })
    expect(demand(disk)?.maxNotional).toBe('300')
  })

  it('叫不停：限额没落实一直写在视图里，停住了也还写着差哪项；补齐才没有', async () => {
    const { disk } = await started()
    fake.ack = { mode: 'fail', message: 'busy' }
    push(caps(null))
    const again = await connect(disk)
    const missing = [{ field: 'maxNotional', required: '500', actual: null }]
    await until(() => pauses() > 0)
    expect(again.sol()?.state).toBe('running')
    expect(again.latest().budgets[ID]?.limitsMissing).toEqual(missing)
    fake.ack = { mode: 'ok' }
    ahead = 1000
    push(caps(null))
    await until(() => again.sol()?.state === 'paused')
    expect(again.latest().budgets[ID]?.limitsMissing).toEqual(missing)
    push(caps('500'))
    await until(() => again.sol()?.ownLimits?.maxNotional === '500')
    expect(again.latest().budgets[ID]?.limitsMissing).toBeUndefined()
  })

  it('重启后还没报账户：不把存着的回撤线、凭据当成它的，写明在等账户；账户忽然不报时碰线照样叫停', async () => {
    const { disk, latest } = await started()
    const gone = { account_id: null, balances: [] }
    const before = fake.instances
    fake.push(bridgeFrame({ interventions: undefined, account: gone, instances: before }))
    await until(() => latest().snapshot?.account.accountId === null)
    // 这条连接认过账户：漏报一帧，记录照旧
    expect(latest().budgets[ID]?.unknown).toBeUndefined()
    expect(latest().budgets[ID]?.budget).toEqual(START.budget)
    const again = await connect(disk)
    expect(again.latest().budgets[ID]).toMatchObject({ budget: null, drawdown: null, unknown: 'account' })
    expect(again.latest().budgets[ID]).not.toHaveProperty('launch')
    fake.push(bridgeFrame({ interventions: undefined, instances: before }))
    await until(() => again.latest().budgets[ID]?.budget?.drawdownStop === '100')
    expect(again.latest().budgets[ID]?.unknown).toBeUndefined()
    // 这条连接认过账户了：之后哪一帧没报，要求照样管着
    const count = pauses()
    const loose = before.map((item) => (item.id === ID ? { ...item, ...caps(null) } : item))
    fake.push(bridgeFrame({ interventions: undefined, account: gone, instances: loose }))
    await until(() => pauses() > count)
  })

  it('存档读不出来：写明不知道，不写成没设', async () => {
    const { disk } = await started()
    disk.broken = true
    const again = await connect(disk)
    expect(again.latest().budgets[ID]).toMatchObject({ budget: null, unknown: 'archive' })
  })

  it('同一条连接里账户忽然不报了：不删同名的，要求还在', async () => {
    const { bridge, disk, latest, sol } = await started()
    await bridge.instance('stop', ID)
    await until(() => sol()?.state === 'stopped')
    const gone = { account_id: null, balances: [] }
    fake.push(bridgeFrame({ interventions: undefined, account: gone, instances: fake.instances }))
    await until(() => latest().snapshot?.account.accountId === null)
    expect(await bridge.instance('remove', ID)).toEqual({ ok: false, message: expect.stringContaining('account') })
    expect(demand(disk)).toEqual({ maxNotional: '500', maxPositionNotional: '2000', drawdownStop: '100' })
  })

  it('改限额没等到回执，删掉同名重建：旧回执到了不动新的要求', async () => {
    const { bridge, disk, sol } = await started()
    fake.ack = { mode: 'silent' }
    await bridge.setLimits(ID, { values: { maxNotional: '900' }, confirmed: true })
    fake.ack = { mode: 'ok' }
    await bridge.instance('stop', ID)
    await until(() => sol()?.state === 'stopped')
    expect(await bridge.instance('remove', ID)).toEqual({ ok: true })
    fake.push(bridgeFrame({ interventions: undefined, instances: defaultInstances() }))
    await until(() => sol() === undefined)
    await bridge.create({ ...START, maxNotional: '300' })
    await until(() => demand(disk)?.maxNotional === '300')
    fake.send({ v: 2, type: 'ack', cmd: 'instance.limits', id: ID, ok: true })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(demand(disk)?.maxNotional).toBe('300')
  })

  it('撤销了的放宽不再算数：引擎报出那个数也要停', async () => {
    const { bridge, disk, latest, sol } = await started()
    fake.ack = { mode: 'silent' }
    const asked = bridge.setLimits(ID, { values: { maxNotional: '900' }, confirmed: true })
    await until(() => types().at(-1) === 'instance.limits')
    fake.drop()
    await asked
    await until(() => latest().link === 'connected' && latest().snapshot !== null)
    const cancelled = bridge.cancelLimits(ID)
    await until(() => types().at(-1) === 'instance.limits.cancel')
    fake.send({ v: 2, type: 'ack', cmd: 'instance.limits.cancel', id: ID, ok: true })
    expect(await cancelled).toEqual({ ok: true })
    expect(parseBudgetData(disk.text!)?.demands?.[0]?.proposed).toEqual({})
    fake.ack = { mode: 'ok' }
    push(caps('900'))
    const again = await connect(disk)
    await until(() => again.sol()?.state === 'paused')
    expect(sol()).toBeDefined()
  })
})

describe('账户：没报、报 A、漏报、报 B', () => {
  const frame = (account: string | null, own: string | null) => {
    const instance = { ...defaultInstances()[0]!, id: ID, symbols: ['SOL-USDT-SWAP.OKX'], ...caps(own) }
    return bridgeFrame({
      interventions: undefined,
      account: { account_id: account, balances: [] },
      instances: [{ ...instance, account: account ?? 'OKX-001' }],
    })
  }
  /** 网关只记下收到的实例状态：不是 running 的，网关只放行减仓、撤单（engine-orders.test.ts）。 */
  const gateway = () => {
    const states: (string | undefined)[] = []
    const stub: EngineOrderGateway = {
      locked: () => false,
      gated: () => true,
      watch: () => () => {},
      backlog: () => [],
      handle: (intent, instance) => {
        states.push(instance?.state)
        return {
          v: 2,
          type: 'order.reject',
          client_order_id: intent.client_order_id,
          reason: 'stub',
          check: 'unknown',
        }
      },
    }
    return { states, stub }
  }
  const MISSING = [{ field: 'maxNotional', required: '500', actual: null }]
  const A = 'OKX-001'
  const known = { gateState: 'running', unknown: undefined, budget: START.budget, missing: MISSING, pauses: true }
  it.each([
    {
      name: '没报：加仓交网关按账户不明拒，人改的一律拒收，不拿存档说事',
      frames: [null],
      want: { gateState: 'no_account', unknown: 'account', budget: null, missing: undefined, pauses: false },
      writes: 'refused',
    },
    { name: '报 A：照 A 的记录管', frames: [A], want: known, writes: 'taken' },
    { name: '报过 A 又漏报：照旧，人改的先拒收', frames: [A, null], want: known, writes: 'refused' },
    {
      name: '报过 A 又报 B：旧的不带过来',
      frames: [A, 'OKX-002'],
      want: { gateState: 'running', unknown: undefined, budget: null, missing: undefined, pauses: false },
      writes: 'taken',
    },
    {
      name: '报过 A、报 B、再漏报：沿用的是 B',
      frames: [A, 'OKX-002', null],
      want: { gateState: 'running', unknown: undefined, budget: null, missing: undefined, pauses: false },
      writes: 'refused',
    },
  ])('$name', async ({ frames, want, writes }) => {
    const { disk } = await started()
    fake.ack = { mode: 'fail', message: 'busy' }
    const [first, ...rest] = frames
    fake.push(frame(first!, null))
    const { bridge, latest } = await connect(disk)
    const { states, stub } = gateway()
    bridge.attachOrders!(stub)
    for (const account of rest) {
      fake.push(frame(account, null))
      await until(() => latest().snapshot?.account.accountId === account)
    }
    // 最后一种账户再来一帧：还没停下的照样再叫
    const before = pauses()
    ahead += 60_000
    fake.push(frame(frames.at(-1)!, null))
    if (want.pauses) await until(() => pauses() > before)
    fake.send({
      v: 2,
      type: 'order.submit',
      instance_id: ID,
      client_order_id: 'c-1',
      instrument: 'SOL-USDT-SWAP.OKX',
      side: 'buy',
      order_type: 'market',
      qty: '0.5',
      reduce_only: false,
    })
    await until(() => states.length === 1)
    if (!want.pauses) expect(pauses()).toBe(before)
    const state = latest().budgets[ID]
    expect({
      gateState: states[0],
      unknown: state?.unknown,
      budget: state?.budget ?? null,
      missing: state?.limitsMissing,
      pauses: want.pauses,
    }).toEqual(want)

    const text = disk.text
    const answers = {
      setBudget: await bridge.setBudget(ID, { drawdownStop: '50' }),
      setLimits: await bridge.setLimits(ID, { values: { maxNotional: '400' }, confirmed: false }),
      resume: await bridge.instance('resume', ID),
      remove: await bridge.instance('remove', ID),
      create: await bridge.create({ ...REQUEST, name: 'other', launch: LAUNCH }),
    }
    const refused = Object.entries(answers).filter(
      ([, result]) => !result.ok && String((result as { message?: string }).message).includes('reported its account'),
    )
    expect(refused.map(([name]) => name)).toEqual(writes === 'refused' ? Object.keys(answers) : [])
    if (writes === 'refused') expect(disk.text).toBe(text)
  })

  it('空存档、首帧没报账户：回撤线不收，后来报 B 的同名实例不会继承', async () => {
    fake = await startFakeEngine()
    fake.push(frame(null, null))
    const disk = createDisk()
    const { bridge, latest } = await connect(disk)
    expect(await bridge.setBudget(ID, { drawdownStop: '50' })).toMatchObject({
      ok: false,
      message: expect.stringContaining('account'),
    })
    expect(latest().budgets[ID]).toMatchObject({ budget: null, unknown: 'account' })
    expect(disk.text).toBeNull()
    fake.push(frame('OKX-002', null))
    await until(() => latest().snapshot?.account.accountId === 'OKX-002')
    expect(latest().budgets[ID]?.budget ?? null).toBeNull()
  })

  it('存着回撤 110 碰线 100 的风控暂停，重启首帧没报账户、实例在跑：加仓按账户不明交网关', async () => {
    const { disk } = await started()
    const data = parseBudgetData(disk.text!)!
    const riskPaused = { at: 1, drawdown: '110', line: '100' }
    disk.text = JSON.stringify({ ...data, instances: { [ID]: { ...data.instances[ID]!, riskPaused } } })
    fake.push(frame(null, '500'))
    const { bridge, latest } = await connect(disk)
    const { states, stub } = gateway()
    bridge.attachOrders!(stub)
    fake.send({ v: 2, type: 'order.cancel', instance_id: ID, client_order_id: 'c-1' })
    await until(() => states.length === 1)
    expect(states).toEqual(['no_account'])
    fake.push(frame('OKX-001', '500'))
    await until(() => pauses() > 0)
    expect(latest().budgets[ID]?.riskPaused).toEqual(riskPaused)
  })
})
