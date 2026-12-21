// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import {
  cnTrading,
  DELAYED_PERIODS,
  freshnessByDataset,
  freshnessOf,
  STALLED_PERIODS,
  worstFreshness,
  type FreshnessInput,
} from './freshness'

const PERIOD = 60_000
const at = (age: number, extra: Partial<FreshnessInput> = {}): FreshnessInput => ({
  lastSuccessAt: 1_000_000,
  periodMs: PERIOD,
  now: 1_000_000 + age,
  trading: true,
  ...extra,
})

describe('freshnessOf', () => {
  it('三档按刷新周期的倍数分：2 个周期以内实时，超过 2 个延迟，超过 5 个停更（边界上算前一档）', () => {
    expect(freshnessOf(at(0))).toBe('live')
    expect(freshnessOf(at(DELAYED_PERIODS * PERIOD))).toBe('live')
    expect(freshnessOf(at(DELAYED_PERIODS * PERIOD + 1))).toBe('delayed')
    expect(freshnessOf(at(STALLED_PERIODS * PERIOD))).toBe('delayed')
    expect(freshnessOf(at(STALLED_PERIODS * PERIOD + 1))).toBe('stalled')
  })
  it('最近一次取失败了（出错晚于最近成功）至少是延迟；出错早于最近成功（已经恢复）不算', () => {
    expect(freshnessOf(at(1000, { lastErrorAt: 1_000_500 }))).toBe('delayed')
    expect(freshnessOf(at(1000, { lastErrorAt: 999_000 }))).toBe('live')
    expect(freshnessOf(at(STALLED_PERIODS * PERIOD + 1, { lastErrorAt: 1_000_500 }))).toBe('stalled')
  })
  it('收盘数据：只取一次（没有周期）或不在盘中，取到过就是收盘数据，不亮实时灯，放多久都不算停更', () => {
    expect(freshnessOf(at(0, { periodMs: null }))).toBe('closed')
    expect(freshnessOf(at(100 * PERIOD, { trading: false }))).toBe('closed')
    // 收盘以后出过错，手上还有取到过的数：照旧是收盘数据。
    expect(freshnessOf(at(0, { trading: false, lastErrorAt: 1_000_500 }))).toBe('closed')
  })
  it('还没取到过：在等（按开始等的时刻量，过了停更线算停更）；出了错是停更', () => {
    const waiting = { lastSuccessAt: null, since: 1_000_000 }
    expect(freshnessOf(at(1000, waiting))).toBe('waiting')
    expect(freshnessOf(at(DELAYED_PERIODS * PERIOD + 1, waiting))).toBe('delayed')
    expect(freshnessOf(at(STALLED_PERIODS * PERIOD + 1, waiting))).toBe('stalled')
    expect(freshnessOf(at(1000, { lastSuccessAt: null }))).toBe('waiting')
    expect(freshnessOf(at(1000, { lastSuccessAt: null, lastErrorAt: 1_000_100 }))).toBe('stalled')
    expect(freshnessOf(at(0, { lastSuccessAt: null, periodMs: null }))).toBe('waiting')
    expect(freshnessOf(at(0, { lastSuccessAt: null, periodMs: null, lastErrorAt: 1 }))).toBe('stalled')
  })
})

describe('worstFreshness', () => {
  it('几份数据里挑最不新鲜的：停更 > 延迟 > 等待 > 实时 > 收盘数据；没有数据是 null', () => {
    expect(worstFreshness([])).toBeNull()
    const live = at(0)
    const closed = at(0, { periodMs: null })
    const delayed = at(DELAYED_PERIODS * PERIOD + 1)
    expect(worstFreshness([closed, live])).toEqual({ state: 'live', input: live })
    expect(worstFreshness([live, delayed, closed])).toEqual({ state: 'delayed', input: delayed })
  })
})

describe('cnTrading', () => {
  it('A 股连续竞价、集合竞价算盘中；午休、收盘后、周末不算', () => {
    // 2026-09-30 是周三（交易日）。
    expect(cnTrading(Date.parse('2026-09-30T10:00:00+08:00'))).toBe(true)
    expect(cnTrading(Date.parse('2026-09-30T09:20:00+08:00'))).toBe(true)
    expect(cnTrading(Date.parse('2026-09-30T12:00:00+08:00'))).toBe(false)
    expect(cnTrading(Date.parse('2026-09-30T20:00:00+08:00'))).toBe(false)
    expect(cnTrading(Date.parse('2026-10-03T10:00:00+08:00'))).toBe(false)
  })
})

describe('freshnessByDataset', () => {
  it('同一个数据集与来源的几个查询合成一组，写最不新鲜的那个；按第一次出现的顺序', () => {
    const base = {
      source: '模拟行情',
      periodMs: PERIOD,
      lastErrorAt: null,
      lastError: null,
      since: 0,
      session: 'always' as const,
    }
    const now = 1_000_000
    const groups = freshnessByDataset(
      [
        { ...base, name: '情绪', dataset: 'cn.sentiment', lastSuccessAt: now },
        { ...base, name: '梯队', dataset: 'cn.ladder', lastSuccessAt: now },
        { ...base, name: '情绪', dataset: 'cn.sentiment', lastSuccessAt: now - 3 * PERIOD },
      ],
      now,
    )
    expect(groups.map((group) => [group.source.dataset, group.state, group.queries])).toEqual([
      ['cn.sentiment', 'delayed', 2],
      ['cn.ladder', 'live', 1],
    ])
  })
})
