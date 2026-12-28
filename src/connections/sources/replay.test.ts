// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  caughtUp,
  decodeReplaySave,
  decodeReplayTemplates,
  MAX_REPLAY_TEMPLATES,
  upsertReplayTemplate,
  nextSession,
  playReplay,
  replayFollows,
  replaySpeed,
  replayStep,
  replayTime,
  setReplay,
  startReplay,
  stepReplay,
  subscribeReplay,
  type Replay,
  type ReplayStart,
} from './replay'
import { serviceSources } from './service-sources'
import { activeSources, liveSourceFor, sourceById, sourceFor } from './sources'
import { simInfo } from '../service/test-service'

// 回放数据源经本机服务做：服务那头在内存里搭（线上约定的内存传输 + 模拟市场），全局的 serviceSources 换成接着它的一份。
vi.mock('./service-sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./service-sources')>()
  const { simWire } = await import('../service/test-service')
  return { ...actual, serviceSources: actual.createServiceSources({ link: simWire().link }) }
})

const HOUR = 3_600_000
const MINUTE = 60_000
const WALL = Date.UTC(2026, 9, 8, 3)
const SIM1 = 'SIM1USDT-PERP.SIM'

const init = (patch: Partial<ReplayStart> = {}): ReplayStart => ({
  session: 1,
  scope: 'all',
  owner: 'chart-1',
  start: WALL - HOUR,
  step: MINUTE,
  speed: 2,
  ...patch,
})

describe('行情回放的时钟', () => {
  it('选好起点后暂停着；放着时一步一步走（每步一个回放周期，每秒走速度那么多步），暂停时不走', () => {
    const start = WALL - HOUR
    let replay = startReplay(init(), WALL)
    expect(replay.playing).toBe(false)
    expect(replayTime(replay, WALL + 5_000)).toBe(start)
    replay = playReplay(replay, true, WALL)
    expect(replayTime(replay, WALL)).toBe(start)
    // 一步还没走完不动；整步才动。
    expect(replayTime(replay, WALL + 499)).toBe(start)
    expect(replayTime(replay, WALL + 500)).toBe(start + MINUTE)
    expect(replayTime(replay, WALL + 3_000)).toBe(start + 6 * MINUTE)
    replay = playReplay(replay, false, WALL + 3_000)
    expect(replayTime(replay, WALL + 9_000)).toBe(start + 6 * MINUTE)
  })

  it('播放、暂停、换速度、换回放周期时回放时刻连续，不跳', () => {
    const start = WALL - HOUR
    let replay = playReplay(startReplay(init(), WALL), true, WALL)
    replay = replaySpeed(replay, 10, WALL + 1_000)
    expect(replayTime(replay, WALL + 1_000)).toBe(start + 2 * MINUTE)
    expect(replayTime(replay, WALL + 2_000)).toBe(start + 12 * MINUTE)
    replay = replayStep(replay, 5 * MINUTE, WALL + 2_000)
    expect(replayTime(replay, WALL + 2_000)).toBe(start + 12 * MINUTE)
    expect(replayTime(replay, WALL + 2_100)).toBe(start + 17 * MINUTE)
  })

  it('前进一根：推进一个回放周期并停住；放着时也一样，不追过现在', () => {
    const start = WALL - HOUR
    let replay = stepReplay(startReplay(init({ step: 5 * MINUTE }), WALL), WALL)
    expect(replay.playing).toBe(false)
    expect(replayTime(replay, WALL + 10_000)).toBe(start + 5 * MINUTE)
    replay = playReplay(replay, true, WALL + 1_000)
    replay = stepReplay(replay, WALL + 1_000 + 500)
    // 放了半秒（一步，速度 2）之后再前进一根：一共两步。
    expect(replayTime(replay, WALL + 99_000)).toBe(start + 15 * MINUTE)
    const last = startReplay(init({ start: WALL - MINUTE }), WALL)
    expect(replayTime(stepReplay(stepReplay(last, WALL), WALL), WALL)).toBe(WALL)
  })

  it('rev：开始是 1，播放、暂停、前进一根、改速度、改步长每改一次加一（经本机服务同步回放时钟时服务只收更大的）', () => {
    let replay = startReplay(init(), WALL)
    expect(replay.rev).toBe(1)
    replay = playReplay(replay, true, WALL + 1000)
    expect(replay.rev).toBe(2)
    replay = stepReplay(replay, WALL + 2000)
    expect(replay.rev).toBe(3)
    replay = replaySpeed(replay, 4, WALL + 3000)
    expect(replay.rev).toBe(4)
    replay = replayStep(replay, 5 * MINUTE, WALL + 4000)
    expect(replay.rev).toBe(5)
  })

  it('追上现在就停在现在', () => {
    const replay = playReplay(startReplay(init({ start: WALL - 10_000, step: 60_000, speed: 60 }), WALL), true, WALL)
    expect(caughtUp(replay, WALL)).toBe(false)
    expect(replayTime(replay, WALL + 1_000)).toBe(WALL + 1_000)
    expect(caughtUp(replay, WALL + 1_000)).toBe(true)
    // 起点不能在现在之后。
    expect(startReplay(init({ start: WALL + HOUR }), WALL).time).toBe(WALL)
  })

  it('继续存下的会话：回放时刻在上次看到的那一刻，不在起点', () => {
    const replay = startReplay(init({ time: WALL - 30 * MINUTE }), WALL)
    expect(replay.start).toBe(WALL - HOUR)
    expect(replayTime(replay, WALL)).toBe(WALL - 30 * MINUTE)
  })

  it('段的编号一直往上数，停了再开也不重用', () => {
    const first = nextSession()
    expect(nextSession()).toBe(first + 1)
  })

  it('跟不跟着回放走：全部图表都跟，单图只有发起的那张图，深度这类不传面板的只在全部图表时跟', () => {
    const all = startReplay(init({ scope: 'all' }), WALL)
    const single = startReplay(init({ scope: 'single' }), WALL)
    expect(replayFollows(null, 'chart-1')).toBe(false)
    expect(replayFollows(all, 'chart-2')).toBe(true)
    expect(replayFollows(all)).toBe(true)
    expect(replayFollows(single, 'chart-1')).toBe(true)
    expect(replayFollows(single, 'chart-2')).toBe(false)
    expect(replayFollows(single)).toBe(false)
  })
})

describe('回放会话的存档', () => {
  const save = {
    scope: 'single',
    symbol: SIM1,
    timeframe: 'M5',
    start: WALL - HOUR,
    time: WALL - 30 * MINUTE,
    step: null,
    speed: 5,
    peers: [{ id: 'w2', symbol: SIM1, timeframe: 'M3' }],
  }

  it('形状对的原样读回来，手选的回放周期也认', () => {
    expect(decodeReplaySave(save)).toEqual(save)
    expect(decodeReplaySave({ ...save, step: 3 * MINUTE })).toEqual({ ...save, step: 3 * MINUTE })
  })

  it('形状不对的整个丢掉', () => {
    for (const bad of [
      null,
      'x',
      [],
      { ...save, scope: 'both' },
      { ...save, symbol: '' },
      { ...save, timeframe: 5 },
      { ...save, time: save.start - 1 },
      { ...save, step: 0 },
      { ...save, step: 'auto' },
      { ...save, speed: Number.NaN },
      { ...save, peers: undefined },
      { ...save, peers: [{ id: 'w2', symbol: '', timeframe: 'M3' }] },
      { ...save, peers: ['x'] },
    ])
      expect(decodeReplaySave(bad)).toBeNull()
  })
})

describe('回放模板', () => {
  const template = {
    name: '早盘急跌',
    scope: 'single' as const,
    symbol: SIM1,
    timeframe: 'M1',
    start: WALL - HOUR,
    step: null,
    speed: 10,
    peers: [],
  }

  it('偏好里读回来：形状对的原样，不对的、同名的那一个丢掉', () => {
    expect(decodeReplayTemplates([template])).toEqual([template])
    expect(
      decodeReplayTemplates([
        template,
        { ...template, speed: 2 },
        { ...template, name: '' },
        { ...template, name: ' ' },
        { ...template, name: 'x'.repeat(61) },
        { ...template, name: '坏', scope: 'both' },
        'x',
        null,
      ]),
    ).toEqual([template])
    expect(decodeReplayTemplates(undefined)).toEqual([])
  })

  it('存：同名原地替换，新名字加在最后，满了不加', () => {
    const other = { ...template, name: '午后反弹' }
    const list = upsertReplayTemplate([template], other)!
    expect(list.map((item) => item.name)).toEqual(['早盘急跌', '午后反弹'])
    expect(upsertReplayTemplate(list, { ...template, speed: 60 })).toEqual([{ ...template, speed: 60 }, other])
    const full = Array.from({ length: MAX_REPLAY_TEMPLATES }, (_, index) => ({ ...template, name: `t${index}` }))
    expect(upsertReplayTemplate(full, other)).toBeNull()
    expect(upsertReplayTemplate(full, { ...template, name: 't3', speed: 2 })?.[3].speed).toBe(2)
  })
})

describe('回放的数据源', () => {
  beforeEach(() => serviceSources.set([simInfo()]))
  afterEach(() => {
    setReplay(null)
    serviceSources.set([])
  })

  const open = (patch: Partial<ReplayStart>): Replay => startReplay(init(patch), WALL)
  const ids = (sources: readonly { id: string }[]) => sources.map((source) => source.id)

  it('全部图表：接管模拟市场（实时的没连也算），关了回到实时；价格提醒用的实时数据源不受影响', () => {
    expect(sourceFor(SIM1, ['service:sim'])?.id).toBe('service:sim')
    expect(sourceFor(SIM1, [])).toBeNull()
    let changed = 0
    const stop = subscribeReplay(() => changed++)
    setReplay(open({ session: 7 }))
    expect(changed).toBe(1)
    expect(sourceFor(SIM1, ['service:sim'])?.id).toBe('replay-7@service:sim')
    expect(ids(activeSources(['service:sim']))).toEqual(['replay-7@service:sim'])
    expect(sourceFor(SIM1, ['service:sim'])?.replay).toBe(true)
    expect(liveSourceFor(SIM1, ['service:sim'])?.id).toBe('service:sim')
    expect(liveSourceFor(SIM1, [])).toBeNull()
    setReplay(null)
    expect(sourceFor(SIM1, ['service:sim'])?.id).toBe('service:sim')
    stop()
  })

  it('没连能回放的数据源时回放接管不了：没连就没有，连着但服务没有回放能力就还是实时的', () => {
    setReplay(open({ session: 7 }))
    expect(sourceFor(SIM1, [], 'chart-2')).toBeNull()
    serviceSources.set([simInfo(['replay'])])
    expect(sourceFor(SIM1, ['service:sim'])?.id).toBe('service:sim')
  })

  it('单图：只有发起的那张图换成回放数据源，别的图和不传面板的（深度、磁带）还是实时', () => {
    setReplay(open({ session: 8, scope: 'single', owner: 'chart-1' }))
    expect(sourceFor(SIM1, ['service:sim'], 'chart-1')?.id).toBe('replay-8@service:sim')
    expect(sourceFor(SIM1, ['service:sim'], 'chart-2')?.id).toBe('service:sim')
    expect(sourceFor(SIM1, ['service:sim'])?.id).toBe('service:sim')
    expect(ids(activeSources(['service:sim']))).toEqual(['service:sim'])
    expect(ids(activeSources(['service:sim'], 'chart-1'))).toEqual(['replay-8@service:sim'])
  })

  it('Worker 按 id 建同一段回放的数据源；它的时钟是回放时刻', async () => {
    const wall = Date.now() - 1_000
    setReplay(startReplay(init({ session: 9, start: wall - HOUR }), wall))
    const source = sourceById('replay-9@service:sim')!
    expect(source).toBe(sourceById('replay-9@service:sim'))
    // 暂停着：回放时刻就是起点，不随墙上时间走。
    expect(source.now()).toBe(wall - HOUR)
    expect(source.firstTime).toBeLessThan(wall - HOUR)
    // 回放的模拟市场：最新一根 1 分钟 K 线是回放时刻那一分钟，不是现在。
    const bars = await source
      .feed()
      .getBars({ symbol: SIM1, interval: 'M1', limit: 3, signal: new AbortController().signal })
    expect(bars[bars.length - 1].time).toBe(Math.floor((wall - HOUR) / MINUTE) * MINUTE)
    expect(sourceById('service:sim')?.replay).toBe(false)
  })
})
