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

describe('replayTradeDate：看板在 A 股回放里取哪一天', () => {
  it('回放到前一个交易日 10:30：就是那一天（日级，数据集给的是那天收盘后的样子）', () => {
    const replay = startReplay(init('2026-11-26T10:30:00+08:00'), WALL)
    expect(replayTradeDate(replay, 'analysis-1', WALL)).toBe('2026-11-26')
  })

  it('回放时刻在周末：往前找上一个交易日', () => {
    const replay = startReplay(init('2026-11-22T10:00:00+08:00'), WALL)
    expect(replayTradeDate(replay, 'analysis-1', WALL)).toBe('2026-11-20')
  })

  it('凌晨按北京时间算：UTC 的前一天不影响', () => {
    const replay = startReplay(init('2026-11-26T00:30:00+08:00'), WALL)
    expect(replayTradeDate(replay, 'analysis-1', WALL)).toBe('2026-11-26')
  })

  it('单图回放只有发起的那张图跟：看板不跟，取默认的最近交易日', () => {
    const replay = startReplay(init('2026-11-26T10:30:00+08:00', { scope: 'single' }), WALL)
    expect(replayTradeDate(replay, 'analysis-1', WALL)).toBeNull()
  })

  it('追上现在了、或没有回放：不跟', () => {
    const caught = startReplay(init('2026-11-27T11:59:00+08:00', { playing: true, speed: 60 }), WALL - 30_000)
    expect(replayTradeDate(caught, 'analysis-1', WALL + 3_600_000)).toBeNull()
    expect(replayTradeDate(null, 'analysis-1', WALL)).toBeNull()
  })

  it('放着时一天一天往后走', () => {
    const replay = startReplay(init('2026-11-25T14:00:00+08:00', { playing: true, step: 3_600_000, speed: 1 }), WALL)
    // 墙钟走 24 秒 = 24 步 = 24 小时：回放时刻从 11-25 14:00 走到 11-26 14:00
    expect(replayTradeDate(replay, 'analysis-1', WALL + 24_000)).toBe('2026-11-26')
    expect(replayTradeDate(replay, 'analysis-1', WALL)).toBe('2026-11-25')
  })
})
