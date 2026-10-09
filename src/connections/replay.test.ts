import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  caughtUp,
  nextSession,
  playReplay,
  replaySpeed,
  replayTime,
  setReplay,
  startReplay,
  subscribeReplay,
} from './replay'
import { activeSources, liveSourceFor, sourceById, sourceFor } from './sources'

const HOUR = 3_600_000
const WALL = Date.UTC(2026, 9, 8, 3)
const SIM1 = 'SIM1USDT.P@sim'

describe('市场回放的时钟', () => {
  it('放着时按速度走，暂停时不走；播放、暂停、换速度时回放时刻连续，不跳', () => {
    const start = WALL - HOUR
    let replay = startReplay(1, start, 10, WALL)
    expect(replayTime(replay, WALL)).toBe(start)
    expect(replayTime(replay, WALL + 1_000)).toBe(start + 10_000)
    replay = playReplay(replay, false, WALL + 1_000)
    expect(replayTime(replay, WALL + 5_000)).toBe(start + 10_000)
    replay = playReplay(replay, true, WALL + 5_000)
    expect(replayTime(replay, WALL + 5_000)).toBe(start + 10_000)
    replay = replaySpeed(replay, 60, WALL + 6_000)
    expect(replayTime(replay, WALL + 6_000)).toBe(start + 20_000)
    expect(replayTime(replay, WALL + 7_000)).toBe(start + 80_000)
  })

  it('追上现在就停在现在', () => {
    const replay = startReplay(1, WALL - 10_000, 60, WALL)
    expect(caughtUp(replay, WALL)).toBe(false)
    expect(replayTime(replay, WALL + 1_000)).toBe(WALL + 1_000)
    expect(caughtUp(replay, WALL + 1_000)).toBe(true)
    // 起点不能在现在之后。
    expect(startReplay(1, WALL + HOUR, 1, WALL).time).toBe(WALL)
  })

  it('段的编号一直往上数，停了再开也不重用', () => {
    const first = nextSession()
    expect(nextSession()).toBe(first + 1)
  })
})

describe('回放的数据源', () => {
  afterEach(() => setReplay(null))

  it('回放开着时接管模拟市场（实时的没连也算），关了回到实时；价格告警用的实时数据源不受影响', () => {
    expect(sourceFor(SIM1, ['sim'])?.id).toBe('sim')
    expect(sourceFor(SIM1, [])).toBeNull()
    let changed = 0
    const stop = subscribeReplay(() => changed++)
    setReplay(startReplay(7, WALL - HOUR, 1, WALL))
    expect(changed).toBe(1)
    expect(sourceFor(SIM1, ['sim'])?.id).toBe('replay-7')
    expect(sourceFor(SIM1, [])?.id).toBe('replay-7')
    expect(activeSources(['sim']).map((source) => source.id)).toEqual(['replay-7'])
    expect(sourceFor(SIM1, ['sim'])?.replay).toBe(true)
    expect(liveSourceFor(SIM1, ['sim'])?.id).toBe('sim')
    expect(liveSourceFor(SIM1, [])).toBeNull()
    setReplay(null)
    expect(sourceFor(SIM1, ['sim'])?.id).toBe('sim')
    stop()
  })

  it('Worker 按 id 建同一段回放的数据源；它的时钟是回放时刻', async () => {
    const replay = startReplay(9, WALL - HOUR, 1, Date.now() - 1_000)
    setReplay(replay)
    const source = sourceById('replay-9')!
    expect(source).toBe(sourceById('replay-9'))
    expect(source.now()).toBeLessThan(Date.now() - HOUR + 5_000)
    expect(source.now()).toBeGreaterThanOrEqual(WALL - HOUR)
    // 回放的模拟市场：最新一根 1 分钟 K 线是回放时刻那一分钟，不是现在。
    const bars = await source
      .feed()
      .getBars({ symbol: SIM1, interval: 'M1', limit: 3, signal: new AbortController().signal })
    expect(Math.floor(source.now() / 60_000) * 60_000 - bars[bars.length - 1].time).toBeLessThanOrEqual(60_000)
    expect(sourceById('sim')?.replay).toBe(false)
  })
})
