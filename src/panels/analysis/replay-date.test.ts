// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { startReplay, type ReplayStart } from '../../connections/replay'
import { replayTradeDate } from './replay-date'

// 2026-11-27（周五）中午，北京时间。
const WALL = Date.parse('2026-11-27T12:00:00+08:00')
const init = (start: string, patch: Partial<ReplayStart> = {}): ReplayStart => ({
  session: 1,
  scope: 'all',
  owner: 'chart-1',
  start: Date.parse(start),
  step: 60_000,
  speed: 1,
  ...patch,
})

describe('replayTradeDate：看板在 A 股回放里取哪一天（只取已经收盘的，不泄漏未来）', () => {
  it('回放到盘中（10:30）：取前一个交易日，当天收盘后才有的数不能提前看到', () => {
    const replay = startReplay(init('2026-11-26T10:30:00+08:00'), WALL)
    expect(replayTradeDate(replay, 'analysis-1', WALL)).toBe('2026-11-25')
  })

  it('盘前（09:00）也取前一个交易日；周一盘中取上周五', () => {
    expect(replayTradeDate(startReplay(init('2026-11-26T09:00:00+08:00'), WALL), 'analysis-1', WALL)).toBe('2026-11-25')
    expect(replayTradeDate(startReplay(init('2026-11-23T10:30:00+08:00'), WALL), 'analysis-1', WALL)).toBe('2026-11-20')
  })

  it('15:00 起才取当天：14:59 还不是，15:00 是', () => {
    expect(replayTradeDate(startReplay(init('2026-11-26T14:59:00+08:00'), WALL), 'analysis-1', WALL)).toBe('2026-11-25')
    expect(replayTradeDate(startReplay(init('2026-11-26T15:00:00+08:00'), WALL), 'analysis-1', WALL)).toBe('2026-11-26')
    expect(replayTradeDate(startReplay(init('2026-11-26T20:00:00+08:00'), WALL), 'analysis-1', WALL)).toBe('2026-11-26')
  })

  it('回放时刻在周末：取上一个交易日（周五）', () => {
    const replay = startReplay(init('2026-11-22T10:00:00+08:00'), WALL)
    expect(replayTradeDate(replay, 'analysis-1', WALL)).toBe('2026-11-20')
  })

  it('凌晨按北京时间算：UTC 的前一天不影响', () => {
    const replay = startReplay(init('2026-11-26T00:30:00+08:00'), WALL)
    expect(replayTradeDate(replay, 'analysis-1', WALL)).toBe('2026-11-25')
  })

  it('单图回放只有发起的那张图跟：看板不跟，取默认的最近交易日', () => {
    const replay = startReplay(init('2026-11-26T16:00:00+08:00', { scope: 'single' }), WALL)
    expect(replayTradeDate(replay, 'analysis-1', WALL)).toBeNull()
  })

  it('追上现在了、或没有回放：不跟', () => {
    const caught = startReplay(init('2026-11-27T11:59:00+08:00', { playing: true, speed: 60 }), WALL - 30_000)
    expect(replayTradeDate(caught, 'analysis-1', WALL + 3_600_000)).toBeNull()
    expect(replayTradeDate(null, 'analysis-1', WALL)).toBeNull()
  })

  it('放着时往后走：走过 15:00 那一刻，取的日子从前一天换成当天', () => {
    const replay = startReplay(init('2026-11-26T14:00:00+08:00', { playing: true, step: 60_000, speed: 1 }), WALL)
    // 每秒一步、一步一分钟：墙钟走 59 秒是 14:59，走 60 秒是 15:00
    expect(replayTradeDate(replay, 'analysis-1', WALL + 59_000)).toBe('2026-11-25')
    expect(replayTradeDate(replay, 'analysis-1', WALL + 60_000)).toBe('2026-11-26')
  })
})
