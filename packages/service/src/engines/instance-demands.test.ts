// SPDX-License-Identifier: AGPL-3.0-only
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { WebSocket } from 'ws'
import type { EngineCreateInput, EngineView } from '@katanaview/market/wire/engine'
import type { EngineOrderGateway } from '@katanaview/market/wire/engine-orders'
import type { LaunchRecord } from '@katanaview/market/wire/engine-launch'
import { TEST_BACKTEST } from '@katanaview/market/wire/engine-launch-test-support'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, defaultInstances, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { parseRecordData, type RecordData } from './instance-records.ts'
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
  drawdownStop: '100',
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
          : { ok: true as const, data: disk.text === null ? null : parseRecordData(disk.text) },
      save(data: RecordData) {
        if (disk.full) throw new Error('disk full')
        disk.text = JSON.stringify(data)
      },
    },
  })
}
type Disk = ReturnType<typeof createDisk>

const types = () => fake.commands.map((command) => (command as { type: string }).type)
const pauses = () => types().filter((type) => type === 'instance.pause').length
const demand = (disk: Disk) => parseRecordData(disk.text!)?.demands?.[0]?.demand

/** 接上引擎；再调一次就是服务重启。 */
async function connect(disk: Disk, stopTimeoutMs = 300) {
  bridge?.close()
  const mine = createEngineBridge({
    url: fake.url,
    stopTimeoutMs,
    recordStorage: disk.storage,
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
  own_limits: { max_notional, max_position_notional, drawdown_stop: '100' },
})

describe('成交额名次候选很多', () => {
  it('30 个候选：服务重启后存档读得回来，实例不因此停；待确认的长设置界面读得到', async () => {
    const { bridge, disk } = await setup()
    const candidates = Array.from({ length: 30 }, (_, index) => `COIN${index}-USDT-SWAP.OKX`)
    const volumeTop = `10:SOL-USDT-SWAP.OKX,${candidates.join(',')}`
    expect(volumeTop.length).toBeGreaterThan(512)
    expect(await bridge.create({ ...START, volumeTop })).toMatchObject({ ok: true, id: ID })
    expect(demand(disk)?.volumeTop).toBe(volumeTop)
    const again = await connect(disk)
    expect(again.sol()?.state).toBe('running')
    expect(again.sol()?.ownLimits?.volumeTop).toBe(volumeTop)
    push({
      limits_pending: {
        volume_top: { value: volumeTop, confirmable_at: '2026-12-29T00:00:00Z', expires_at: '2026-12-30T00:00:00Z' },
      },
    })
    await until(() => again.sol()?.limitsPending?.[0]?.value === volumeTop)
  })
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
    expect(demand(disk)).toMatchObject({ drawdownStop: '100' })
    // 服务这时重启也一样认得
    const again = await connect(disk)
    expect(await again.bridge.instance('resume', ID)).toMatchObject({ error: 'limits_missing' })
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
})

describe('记录跟着人改，别的时候一直管着', () => {
  it('自动暂停回执丢失，重连后限额仍过松就再次叫停', async () => {
    const { sol, latest } = await started()
    fake.ack.mode = 'silent'
    push(caps('900'))
    await until(() => pauses() === 1)
    await delay(600)
    expect(sol()?.state).toBe('running')
    fake.ack.mode = 'ok'
    for (const elapsed of [600, 60_000]) {
      ahead += elapsed
      push(caps('900'))
      await delay(150)
      expect.soft(pauses()).toBe(2)
      expect.soft(sol()?.state).toBe('paused')
      expect.soft(latest().link).toBe('connected')
    }
  })

  it('重连首帧的限额已恢复，不按旧帧补发暂停', async () => {
    const { sol } = await started()
    // 只在旧连接上报限额过松，假引擎重连时仍发启动时的快照。
    const instances = fake.instances.map((item) => (item.id === ID ? { ...item, ...caps('900') } : item))
    const loose = bridgeFrame({ interventions: undefined, instances })
    fake.ack.mode = 'silent'
    fake.send(loose)
    await until(() => pauses() === 1)
    await until(() => sol()?.ownLimits?.maxNotional === '500')
    expect(sol()?.state).toBe('running')
    expect(pauses()).toBe(1)
  })

  it('重连后旧连接才送达的成功回执不能盖掉第二次暂停的拒绝', async () => {
    const { sol } = await started()
    using terminate = vi.spyOn(WebSocket.prototype, 'terminate')
    fake.ack.mode = 'silent'
    push(caps('900'))
    await until(() => pauses() === 1)
    await delay(600)
    ahead += 600
    push(caps('900'))
    await until(() => pauses() === 2)
    const old = terminate.mock.contexts[0]
    if (!(old instanceof WebSocket)) throw new Error('没有捕获到重连前的 WebSocket')
    const ack = { v: 2, type: 'ack', cmd: 'instance.pause', id: ID }
    expect(old.emit('message', Buffer.from(JSON.stringify({ ...ack, ok: true })), false)).toBe(true)
    fake.send({ ...ack, ok: false, message: 'refused' })
    push(caps('901'))
    await until(() => sol()?.ownLimits?.maxNotional === '901')
    fake.ack.mode = 'ok'
    ahead += 600
    push(caps('901'))
    await until(() => sol()?.state === 'paused')
    expect(pauses()).toBe(3)
  })

  it('没要求的项明确记成 null；写在发启动指令之前', async () => {
    const { bridge, disk } = await setup()
    await bridge.catalog()
    fake.ack = { mode: 'silent' }
    void bridge.create(REQUEST)
    await until(() => types().includes('instance.create'))
    expect(parseRecordData(disk.text!)?.scope).toBe('katana-engine|OKX-001')
    expect(parseRecordData(disk.text!)?.starts).toMatchObject([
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
    await bridge.setLimits(ID, { values: { drawdownStop: '50' }, confirmed: false })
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
    expect(parseRecordData(disk.text!)?.demands).toEqual([])
  })

  it('引擎说没挂上：再看几秒还没有它，要求才删掉', async () => {
    const { bridge, disk } = await setup()
    expect(await bridge.create({ ...START, instrument: 'BTC-USDT-SWAP.OKX' })).toMatchObject({ ok: false })
    ahead = 3000
    push()
    await until(() => parseRecordData(disk.text!)?.starts?.length === 0)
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
    expect(demand(disk)).toMatchObject({ drawdownStop: '100' })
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
    await until(() => again.latest().records[ID]?.unknown === undefined)
    expect(await again.bridge.instance('resume', ID)).toEqual({ ok: true })
  })

  it('删掉后马上同名重建：不拿旧的那行核对', async () => {
    const { bridge, latest } = await setup()
    expect(await bridge.create({ ...START, maxNotional: '900' })).toMatchObject({ ok: true })
    const birth = latest().records[ID]?.birth
    await bridge.instance('stop', ID)
    await bridge.instance('remove', ID)
    expect(await bridge.create(START)).toMatchObject({ ok: true })
    expect(latest().records[ID]?.birth).not.toBe(birth)
    expect(pauses()).toBe(0)
  })

  it('引擎说没挂上、其实已经跑起来：要求照样管着它', async () => {
    const { bridge, disk, sol } = await setup()
    await bridge.catalog()
    fake.ack = { mode: 'fail', message: '写实例存档失败' }
    expect(await bridge.create(START)).toMatchObject({ ok: false })
    fake.ack = { mode: 'ok' }
    const added = { ...defaultInstances()[0]!, id: ID, symbols: ['SOL-USDT-SWAP.OKX'], ...caps('900') }
    fake.push(bridgeFrame({ interventions: undefined, instances: [...defaultInstances(), added] }))
    await until(() => sol()?.state === 'paused')
    expect(demand(disk)).toMatchObject({ drawdownStop: '100' })
  })

  it('换到别的账户：那边的同名实例不拿这边的记录比；换回来还在', async () => {
    const { bridge, disk, latest } = await started()
    const mine = fake.instances
    const account = { account_id: 'OKX-002', balances: [] }
    const other = { ...mine.at(-1)!, account: 'OKX-002', ...caps(null, null) }
    fake.push(bridgeFrame({ interventions: undefined, account, instances: [other] }))
    await until(() => latest().snapshot?.account.accountId === 'OKX-002')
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
    expect(demand(disk)).toMatchObject({ drawdownStop: '100' })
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
    expect(await bridge.setLimits(ID, { values: { drawdownStop: '50' }, confirmed: false })).toEqual(refused)
    expect(demand(disk)).toEqual({ maxNotional: '500', maxPositionNotional: '2000', drawdownStop: '100' })
  })

  it('收紧限额超时：在途不重发，重连快照确认后落盘并能继续改', async () => {
    const { bridge, disk } = await started()
    fake.ack = { mode: 'silent' }
    const change = (maxNotional: string, confirmed: boolean) =>
      bridge.setLimits(ID, { values: { maxNotional }, confirmed })
    const first = change('400', false)
    await until(() => types().at(-1) === 'instance.limits')
    expect(await change('900', true)).toMatchObject({ message: expect.stringContaining('still waiting') })
    expect(await first).toMatchObject({ ok: false })
    expect(demand(disk)?.maxNotional).toBe('500')
    push(caps('400'))
    await until(() => demand(disk)?.maxNotional === '400')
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
    expect(again.latest().records[ID]?.limitsMissing).toEqual(missing)
    fake.ack = { mode: 'ok' }
    ahead = 1000
    push(caps(null))
    await until(() => again.sol()?.state === 'paused')
    expect(again.latest().records[ID]?.limitsMissing).toEqual(missing)
    push(caps('500'))
    await until(() => again.sol()?.ownLimits?.maxNotional === '500')
    expect(again.latest().records[ID]?.limitsMissing).toBeUndefined()
  })

  it('存档读不出来：写明不知道，不写成没设', async () => {
    const { disk } = await started()
    disk.broken = true
    const again = await connect(disk)
    expect(again.latest().records[ID]).toEqual({ unknown: 'archive' })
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
    const before = sol()
    await bridge.setLimits(ID, { values: { maxNotional: '900' }, confirmed: true })
    await until(() => !!sol() && sol() !== before)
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

  it('改另一项被拒：没等到回执的那一项还留着待核对', async () => {
    const { bridge, disk, latest } = await started()
    fake.ack = { mode: 'silent' }
    const asked = bridge.setLimits(ID, { values: { maxNotional: '900' }, confirmed: true })
    await until(() => types().at(-1) === 'instance.limits')
    fake.drop()
    await asked
    await until(() => latest().link === 'connected' && latest().snapshot !== null)
    const other = bridge.setLimits(ID, { values: { maxPositionNotional: '1' }, confirmed: false })
    await until(() => types().at(-1) === 'instance.limits')
    fake.send({ v: 2, type: 'ack', cmd: 'instance.limits', id: ID, ok: false, message: 'refused' })
    expect(await other).toMatchObject({ ok: false })
    expect(parseRecordData(disk.text!)?.demands?.[0]?.proposed).toEqual({ maxNotional: '900' })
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
    expect(parseRecordData(disk.text!)?.demands?.[0]?.proposed).toEqual({})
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
  const known = { gateState: 'running', unknown: undefined, missing: MISSING, pauses: true }
  it.each([
    {
      name: '没报：加仓交网关按账户不明拒，人改的一律拒收，不拿存档说事',
      frames: [null],
      want: { gateState: 'no_account', unknown: 'account', missing: undefined, pauses: false },
      writes: 'refused',
    },
    { name: '报 A：照 A 的记录管', frames: [A], want: known, writes: 'taken' },
    { name: '报过 A 又漏报：照旧，人改的先拒收', frames: [A, null], want: known, writes: 'refused' },
    {
      name: '报过 A 又报 B：旧的不带过来',
      frames: [A, 'OKX-002'],
      want: { gateState: 'running', unknown: undefined, missing: undefined, pauses: false },
      writes: 'taken',
    },
    {
      name: '报过 A、报 B、再漏报：沿用的是 B',
      frames: [A, 'OKX-002', null],
      want: { gateState: 'running', unknown: undefined, missing: undefined, pauses: false },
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
    const state = latest().records[ID]
    expect({
      gateState: states[0],
      unknown: state?.unknown,
      missing: state?.limitsMissing,
      pauses: want.pauses,
    }).toEqual(want)

    const text = disk.text
    const answers = {
      setLine: await bridge.setLimits(ID, { values: { drawdownStop: '50' }, confirmed: false }),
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
})
