// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  blockKind,
  HISTORY_MAX_AGE_MS,
  HISTORY_MAX_BYTES,
  isEvidence,
  joinHistory,
  joins,
  keepFiles,
  readingAt,
  segmentsOf,
  trimHistory,
  type EngineHistory,
  type HistoryCondition,
} from './engine-history.ts'

// 数取自合约 docs/architecture/quant/contract/katana.service.history.vdmsl 上用 ssot eval 求过的实例。
const run: HistoryCondition = { state: 'running', account: 'A', canOpen: true, reason: null }
const blocked = (reason: string): HistoryCondition => ({ ...run, canOpen: false, reason })
const span = (since: number, until: number, c = run) => ({ since, until, ...c })

describe('运行记录的规则', () => {
  it('头一帧、重发的帧、换了连接的帧不算依据', () => {
    const at = (source: string, beat: number) => ({ source, beat, at: 0 })
    expect(isEvidence(null, at('1', 5))).toBe(false)
    expect(isEvidence(at('1', 5), at('1', 5))).toBe(false)
    expect(isEvidence(at('1', 5), at('2', 6))).toBe(false)
    expect(isEvidence(at('1', 5), at('1', 6))).toBe(true)
  })

  it('差 3 秒接得上，多 1 毫秒就断；往回拨也一样', () => {
    const last = { source: '1', until: 10_000 }
    expect(joins(last, { source: '1', at: 13_000 })).toBe(true)
    expect(joins(last, { source: '1', at: 13_001 })).toBe(false)
    expect(joins(last, { source: '1', at: 6_999 })).toBe(false)
    expect(joins(last, { source: '2', at: 10_000 })).toBe(false)
  })

  it('超龄、超量都从最旧的整份删，最后一份不删', () => {
    const now = HISTORY_MAX_AGE_MS + 1
    expect(
      keepFiles(
        [
          { lastAt: 0, bytes: 1 },
          { lastAt: now, bytes: 1 },
          { lastAt: now, bytes: 1 },
        ],
        now,
      ),
    ).toHaveLength(2)
    expect(
      keepFiles(
        [
          { lastAt: 5, bytes: HISTORY_MAX_BYTES },
          { lastAt: 6, bytes: 1 },
        ],
        6,
      ),
    ).toHaveLength(1)
    expect(keepFiles([{ lastAt: 0, bytes: HISTORY_MAX_BYTES * 3 }], now * 9)).toHaveLength(1)
  })

  it('没有依据的时刻说不知道，不当成在跑；重叠时后写的为准', () => {
    const whole = [{ since: 0, until: 9000 }]
    const paused: HistoryCondition = { ...run, state: 'paused' }
    const instance = { spans: [span(0, 9000), span(2000, 3000, paused)] }
    const history = { service: whole, engine: whole }
    const states = [1000, 2500, 5000, 9001].map((at) => {
      const reading = readingAt(history, instance, at)
      return typeof reading === 'object' ? reading.state : reading
    })
    expect(states).toEqual(['running', 'paused', 'running', 'no-record'])
    expect(readingAt({ service: whole, engine: [] }, undefined, 5)).toBe('no-engine')
    expect(readingAt(history, undefined, 5)).toBe('not-there')
  })

  it('切段：每段里处处跟逐刻读的一样，断开的地方单独成段', () => {
    const history = {
      service: [{ since: 0, until: 100 }],
      engine: [
        { since: 10, until: 40 },
        { since: 60, until: 90 },
      ],
    }
    const instance = {
      spans: [span(10, 25), span(25, 40, blocked('行情断着: 缺 1')), span(60, 80, blocked('行情断着: 缺 2'))],
    }
    const segments = segmentsOf(history, instance, 0, 120)
    expect(
      segments.map((s) => [s.since, s.until, typeof s.reading === 'object' ? s.reading.canOpen : s.reading]),
    ).toEqual([
      [0, 10, 'no-engine'],
      [10, 25, true],
      [25, 40, false],
      [40, 60, 'no-engine'],
      [60, 80, false],
      [80, 90, 'not-there'],
      [90, 100, 'no-engine'],
      [100, 120, 'no-record'],
    ])
    for (const s of segments) expect(readingAt(history, instance, (s.since + s.until) / 2)).toEqual(s.reading)
  })

  it('认得出引擎的每一句拦截原因', () => {
    const kinds = [
      '行情断着: BTC-USDT-SWAP.OKX 1-MINUTE 缺 13:01 到 13:05',
      '指标还没热好',
      '等你认领 BTC-USDT-SWAP.OKX 上的仓位',
      '对账还没出结论, 先不开仓',
      '本实例只许减仓: 回撤 101 到线 100',
      '本实例只许减仓: 连亏 3 笔',
      '策略已锁, 只许减仓: 日亏到线',
      '没见过的一句',
    ].map((reason) => blockKind(blocked(reason)))
    expect(kinds).toEqual(['data', 'warming', 'claim', 'reconcile', 'drawdown', 'streak', 'stopped', 'other'])
    expect(blockKind({ ...blocked('实例 paused'), state: 'paused' })).toBeNull()
    expect(blockKind(run)).toBeNull()
  })

  const page = (from: number, spans: EngineHistory['instances'][number]['spans'], at: number[]): EngineHistory => ({
    from,
    source: 'e',
    at: 100,
    broken: null,
    service: [{ since: 0, until: 100 }],
    engine: [{ since: 0, until: 100 }],
    equity: at.map((time) => ({ at: time, equity: '1', currency: null })),
    instances: [
      {
        id: 'a',
        symbols: [],
        spans,
        positions: at.map((time) => ({ at: time, legs: [] })),
        decisions: [],
        pnl: [],
        errors: [],
      },
    ],
  })

  it('两页接起来：跨过接口的一段还是一段，重复的只留一份', () => {
    const all = joinHistory(page(0, [span(0, 100)], [5, 45]), page(50, [span(0, 100)], [45, 60]))
    expect(all.from).toBe(0)
    expect(all.engine).toEqual([{ since: 0, until: 100 }])
    expect(all.instances[0].spans).toEqual([span(0, 100)])
    expect(all.instances[0].positions.map((row) => row.at)).toEqual([5, 45, 60])
  })

  it('时钟回拨留下的重叠，接完以后先后不变', () => {
    const spans = [span(0, 100), span(20, 40, blocked('对账'))]
    const all = joinHistory(page(0, spans, []), page(50, spans, []))
    expect([10, 30, 45, 60].map((at) => (readingAt(all, all.instances[0], at) as HistoryCondition).canOpen)).toEqual([
      true,
      false,
      true,
      true,
    ])
  })

  it('窗口往后走：旧的去掉，仓位留一条当起点', () => {
    const kept = trimHistory(page(0, [span(0, 10), span(10, 100)], [5, 45, 60]), 50)
    expect(kept.instances[0].spans).toHaveLength(1)
    expect(kept.instances[0].positions.map((row) => row.at)).toEqual([45, 60])
    expect(kept.equity.map((row) => row.at)).toEqual([60])
  })
})
