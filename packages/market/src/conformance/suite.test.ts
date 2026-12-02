// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { createSimDataSource } from '../sim'
import { START, manualClock } from '../wire/test-support.ts'
import { simSubject } from './test-support.ts'
import { DataSourceError, msToNs, type CapabilityDeclaration, type DataSource } from '../wire/standard/index.ts'
import {
  auditCapabilities,
  auditHistory,
  auditHistoryReport,
  auditLive,
  auditLiveSettled,
  checkLiveBars,
  type ConformanceRig,
  type ConformanceSubject,
  type HistoryCase,
  type LiveCase,
} from './test-audit.ts'

// 套件自己的规则（suite.ts 里的 rule 名）也各有一个坏的源：好的源是模拟行情，坏的源是在它外面包一层、只弄坏一处。
// 先证明好的源不报这一条（对照），再证明坏的源报。

const at = (iso: string) => msToNs(Date.parse(iso))
const PERP = 'SIM1USDT-PERP.SIM'
const A = '004998.XSHE'

const rig =
  (over: (inner: DataSource) => Partial<DataSource> = () => ({})) =>
  (): ConformanceRig => {
    const clock = manualClock(START)
    const inner = createSimDataSource(clock)
    return { source: { ...inner, ...over(inner) }, advance: (ms) => clock.advance(ms) }
  }

const noStatistics = (over: (inner: DataSource) => Partial<DataSource> = () => ({})) =>
  rig((inner) => ({
    capabilities: () => inner.capabilities().filter((c) => c.schema !== 'statistics'),
    ...over(inner),
  }))

const bars: HistoryCase = {
  schema: 'ohlcv-1m',
  instrument: PERP,
  start: at('2026-10-06T10:00:00Z'),
  end: at('2026-10-06T10:30:00Z'),
}
const tradesCase: HistoryCase = {
  schema: 'trades',
  instrument: PERP,
  start: at('2026-10-06T12:00:00Z'),
  end: at('2026-10-06T12:00:05Z'),
}
const days: HistoryCase = {
  schema: 'ohlcv-1d',
  instrument: A,
  start: at('2026-06-08T00:00:00Z'),
  end: at('2026-06-20T00:00:00Z'),
}
const liveBars: LiveCase = { schema: 'ohlcv-1s', instrument: PERP, advanceMs: 5_000 }

const history = async (make: () => ConformanceRig, c: HistoryCase) =>
  new Set((await auditHistory(make(), c)).map((v) => v.rule))
const live = async (make: () => ConformanceRig, c: LiveCase) => new Set((await auditLive(make(), c)).map((v) => v.rule))
const capability = async (make: () => ConformanceRig, over: Partial<ConformanceSubject> = {}) =>
  new Set((await auditCapabilities(make(), { ...simSubject, create: make, ...over })).map((v) => v.rule))

type Row = { rule: string; good: () => Promise<Set<string>>; bad: () => Promise<Set<string>> }
const rows: Row[] = [
  {
    rule: 'empty',
    good: () => history(rig(), bars),
    bad: () =>
      history(
        rig(() => ({ request: async () => [] })),
        bars,
      ),
  },
  {
    rule: 'repeatable',
    good: () => history(rig(), tradesCase),
    bad: () =>
      history(
        rig((inner) => {
          let calls = 0
          return {
            request: async (request) => {
              const records = await inner.request!(request)
              if (request.schema !== 'trades') return records
              calls += 1
              // 第二次起，每条的成交量多一点。
              return calls < 2
                ? records
                : (records.map((r) => ({ ...r, size: (r as { size: bigint }).size + 1n })) as typeof records)
            },
          }
        }),
        tradesCase,
      ),
  },
  {
    rule: 'partition',
    good: () => history(rig(), bars),
    bad: () =>
      history(
        rig((inner) => ({
          request: async (request) => {
            const records = await inner.request!(request)
            // 窗口比整段小的请求，丢掉第一条。
            return (request.end - request.start < bars.end - bars.start ? records.slice(1) : records) as typeof records
          },
        })),
        bars,
      ),
  },
  {
    rule: 'limit',
    good: () => history(rig(), bars),
    bad: () =>
      history(
        rig((inner) => ({ request: (request) => inner.request!({ ...request, limit: undefined }) })),
        bars,
      ),
  },
  {
    rule: 'case',
    good: () => history(rig(), bars),
    bad: () => history(rig(), { ...bars, schema: 'mbp-10' }),
  },
  {
    // 源不给 statistics：日线由前一根收盘推涨跌停价核对（路径细节在 invariants.test.ts），坏的源把最高价翻倍就被抓到。
    rule: 'price-limit-derived',
    good: () => history(noStatistics(), days),
    bad: () =>
      history(
        noStatistics((inner) => ({
          request: async (request) => {
            const records = await inner.request!(request)
            return (
              request.schema === 'ohlcv-1d'
                ? records.map((r) => ({ ...r, high: (r as { high: bigint }).high * 2n }))
                : records
            ) as never
          },
        })),
        days,
      ),
  },
  {
    rule: 'live-empty',
    good: () => live(rig(), liveBars),
    bad: () =>
      live(
        rig(() => ({ subscribe: () => () => {} })),
        liveBars,
      ),
  },
  {
    rule: 'live-unsubscribe',
    good: () => live(rig(), liveBars),
    bad: () =>
      live(
        rig((inner) => ({
          subscribe: (subscription, onRecords, onStatus) => (
            inner.subscribe!(subscription, onRecords, onStatus),
            () => {}
          ),
        })),
        liveBars,
      ),
  },
  {
    rule: 'capability',
    good: () => capability(rig()),
    bad: () => {
      const extra: CapabilityDeclaration[] = [{ schema: 'mbo', mode: 'history', venues: ['SIM'] }]
      return capability(rig((inner) => ({ capabilities: () => [...inner.capabilities(), ...extra] })))
    },
  },
  {
    rule: 'uncovered',
    good: () => capability(rig()),
    // 声明了 ohlcv-1h 的历史，用例里没有人问它。
    bad: () => capability(rig(), { history: simSubject.history.filter((c) => c.schema !== 'ohlcv-1h') }),
  },
  {
    rule: 'unsupported',
    good: () => capability(rig()),
    bad: () =>
      capability(
        rig((inner) => ({
          request: async (request) => {
            try {
              return await inner.request!(request)
            } catch (error) {
              if (error instanceof DataSourceError && error.code === 'unsupported') return []
              throw error
            }
          },
        })),
      ),
  },
  {
    rule: 'unknown-instrument',
    good: () => capability(rig()),
    bad: () =>
      capability(
        rig((inner) => ({
          request: async (request) => {
            try {
              return await inner.request!(request)
            } catch (error) {
              if (error instanceof DataSourceError && error.code === 'unknown_instrument') return []
              throw error
            }
          },
        })),
      ),
  },
  {
    rule: 'bad-window',
    good: () => capability(rig()),
    bad: () =>
      capability(
        rig((inner) => ({
          request: async (request) => (request.end <= request.start ? [] : await inner.request!(request)),
        })),
      ),
  },
]

describe('套件自己的规则：好的源不报，坏的源报', () => {
  it.each(rows)('$rule', async ({ rule, good, bad }) => {
    expect(await good(), `好的源不该报 ${rule}`).not.toContain(rule)
    expect(await bad(), `坏的源要报 ${rule}`).toContain(rule)
  })

  it('live-ohlcv-replace：同一根的开盘价、最高、最低、成交量不许往回走', async () => {
    const clock = manualClock(START)
    const source = createSimDataSource(clock)
    const records: Parameters<typeof checkLiveBars>[0][number][] = []
    const stop = source.subscribe!({ schema: 'ohlcv-1m', instrument: PERP }, (batch) =>
      records.push(...(batch as typeof records)),
    )
    for (let i = 0; i < 12; i += 1) clock.advance(250)
    stop()
    expect(checkLiveBars(records)).toEqual([])
    const second = records.findIndex((r, i) => i > 0 && r.hd.ts_event === records[i - 1].hd.ts_event)
    expect(second).toBeGreaterThan(0)
    const bad = records.map((r, i) =>
      i === second
        ? {
            ...r,
            open: r.open + 1n,
            volume: records[i - 1].volume - 1n,
            high: records[i - 1].high - 1n,
            low: records[i - 1].low + 1n,
          }
        : r,
    )
    expect(new Set(checkLiveBars(bad).map((v) => v.rule))).toEqual(new Set(['live-ohlcv-replace']))
    // 坏的那一条自己报四项；它后面的同一根拿它当对照，可能再多报。
    expect(checkLiveBars(bad).length).toBeGreaterThanOrEqual(4)
  })

  it('auditLiveSettled（真上游的实时体检）：连上了不报；订阅就失败报 live-unavailable；退订后还在推报 live-unsubscribe；没有新记录只记提示', async () => {
    const rulesOf = async (make: () => ConformanceRig) => {
      const made = make()
      const outcome = await auditLiveSettled(made, liveBars, async () => made.advance!(5_000))
      return { rules: new Set(outcome.violations.map((v) => v.rule)), notes: outcome.notes }
    }
    expect((await rulesOf(rig())).rules).toEqual(new Set())
    const failing = rig((inner) => ({
      subscribe: (subscription, onRecords, onStatus) => (
        onStatus?.(false, 'down'),
        inner.subscribe!(subscription, onRecords)
      ),
    }))
    expect((await rulesOf(failing)).rules).toContain('live-unavailable')
    const leaking = rig((inner) => ({
      subscribe: (subscription, onRecords, onStatus) => (inner.subscribe!(subscription, onRecords, onStatus), () => {}),
    }))
    expect((await rulesOf(leaking)).rules).toContain('live-unsubscribe')
    const quiet = rig(() => ({
      subscribe: (_subscription, _onRecords, onStatus) => (onStatus?.(true), () => {}),
    }))
    const outcome = await rulesOf(quiet)
    expect(outcome.rules).toEqual(new Set())
    expect(outcome.notes).toHaveLength(1)
  })

  it('price-limit-unchecked：源不给涨跌停价时，除权日记「未核对」列在报告里，不判不合格', async () => {
    const withoutStatistics = await auditHistoryReport(noStatistics()(), days)
    expect(withoutStatistics.violations).toEqual([])
    expect(withoutStatistics.notes.map((note) => note.rule)).toEqual(['price-limit-unchecked'])
    expect(withoutStatistics.notes[0].message).toContain('2026-06-15')
    // 声明了 statistics 却一条都没给，同样走推算的路径。
    const emptyStatistics = await auditHistoryReport(
      rig((inner) => ({
        request: async (request) => (request.schema === 'statistics' ? [] : await inner.request!(request)) as never,
      }))(),
      days,
    )
    expect(emptyStatistics.violations).toEqual([])
    expect(emptyStatistics.notes).toHaveLength(1)
    // 有 statistics 的源没有「未核对」。
    expect((await auditHistoryReport(rig()(), days)).notes).toEqual([])
  })

  it('suite.ts 里的每个规则名都有坏的源', () => {
    const covered = new Set([
      ...rows.map((row) => row.rule),
      'live-ohlcv-replace',
      'price-limit-unchecked',
      'live-unavailable',
    ])
    // 下面几条来自 invariants.ts 里的同名规则，在 invariants.test.ts 里已逐条证明。
    const shared = new Set(['factor-ex-date'])
    const text = readFileSync(new URL('./test-audit.ts', import.meta.url), 'utf8')
    const named = [...text.matchAll(/rule: '([a-z-]+)'/g)].map((m) => m[1])
    expect(named.length).toBeGreaterThan(10)
    for (const rule of named) expect(covered.has(rule) || shared.has(rule), `规则 ${rule} 没有坏的源`).toBe(true)
  })

  it('好的源（模拟行情）过能力审计：用例覆盖了它声明的全部能力', async () => {
    expect(await auditCapabilities(simSubject.create() as ConformanceRig, simSubject)).toEqual([])
  })
})
