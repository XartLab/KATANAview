// SPDX-License-Identifier: AGPL-3.0-only
import { ENGINE_OPS } from '@katanaview/market/wire/engine'
import type { EngineHistory, HistoryCondition, HistoryInstance } from '@katanaview/market/wire/engine-history'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import { bandsOf, durationText, summaryOf, ticksOf } from './timeline-model'
import { windowOf } from './use-engine-history'

beforeAll(() => activateLocale('zh-CN'))

const MIN = 60_000
const run: HistoryCondition = { state: 'running', account: 'A', canOpen: true, reason: null }
const instance = (
  id: string,
  spans: HistoryInstance['spans'],
  patch: Partial<HistoryInstance> = {},
): HistoryInstance => ({
  id,
  symbols: ['BTC-USDT-SWAP.OKX'],
  spans,
  positions: [],
  decisions: [],
  pnl: [],
  errors: [],
  ...patch,
})
const history = (instances: HistoryInstance[], patch: Partial<EngineHistory> = {}): EngineHistory => ({
  from: 0,
  source: 'e',
  at: 100 * MIN,
  service: [{ since: 0, until: 100 * MIN }],
  engine: [{ since: 10 * MIN, until: 100 * MIN }],
  instances,
  equity: [],
  broken: null,
  ...patch,
})
const cut = { ...run, canOpen: false, reason: '行情断着: 缺 13:01' }

describe('运行时间带', () => {
  it('能开仓的占比只在有记录的时间里算，不知道的不算能开也不算不能开', () => {
    const rows = bandsOf(
      history([
        instance('a', [
          { since: 10 * MIN, until: 40 * MIN, ...run },
          { since: 40 * MIN, until: 50 * MIN, ...cut },
          { since: 60 * MIN, until: 70 * MIN, ...cut },
        ]),
      ]),
      ['a'],
      0,
      100 * MIN,
    )
    const summary = summaryOf(rows)
    expect(summary.known).toBe(50 * MIN)
    expect(summary.canOpen).toBe(30 * MIN)
    expect(summary.unknown).toBe(50 * MIN)
    // 中间断过记录，算两次。
    expect(summary.blocks).toEqual([{ kind: 'data', ms: 20 * MIN, count: 2 }])
  })

  it('老引擎不说能不能开仓：不给占比', () => {
    const rows = bandsOf(
      history([instance('a', [{ since: 10 * MIN, until: 40 * MIN, ...run, canOpen: null }])]),
      ['a'],
      0,
      100 * MIN,
    )
    expect(summaryOf(rows).canOpen).toBeNull()
  })

  it('前半没说能不能开仓、后半能开：分母只有后半', () => {
    const spans = [
      { since: 10 * MIN, until: 40 * MIN, ...run, canOpen: null },
      { since: 40 * MIN, until: 70 * MIN, ...run },
    ]
    const summary = summaryOf(bandsOf(history([instance('a', spans)]), ['a'], 0, 100 * MIN))
    expect(summary).toMatchObject({ known: 60 * MIN, told: 30 * MIN, canOpen: 30 * MIN })
  })

  it('眼下有的实例在前，已经不在的也列；没有记录时整条是不知道', () => {
    const rows = bandsOf(
      history([instance('old', [{ since: 10 * MIN, until: 20 * MIN, ...run }])]),
      ['a'],
      0,
      100 * MIN,
    )
    expect(rows.map((row) => row.id)).toEqual(['a', 'old'])
    expect(rows[0].segments.map((row) => row.reading)).toEqual(['no-engine', 'not-there'])
    expect(bandsOf(null, ['a'], 0, MIN)[0].segments).toEqual([{ since: 0, until: MIN, reading: 'no-record' }])
  })

  it('仓位只画在有记录的时段里，断开以后不续', () => {
    const leg = { instrumentId: 'BTC-USDT-SWAP.OKX', side: 'LONG', quantity: '2' }
    const [row] = bandsOf(
      history([
        instance(
          'a',
          [
            { since: 10 * MIN, until: 40 * MIN, ...run },
            { since: 60 * MIN, until: 70 * MIN, ...run },
          ],
          {
            positions: [
              { at: 10 * MIN, legs: [] },
              { at: 20 * MIN, legs: [leg] },
              { at: 60 * MIN, legs: [{ ...leg, side: 'SHORT', quantity: '1' }] },
            ],
          },
        ),
      ]),
      ['a'],
      0,
      100 * MIN,
    )
    expect(row.holdings.map(({ since, until, size }) => [since / MIN, until / MIN, size])).toEqual([
      [20, 40, 1],
      [60, 70, -0.5],
    ])
  })

  it('窗口是奇数毫秒时挪半窗，问服务的仍是整毫秒', () => {
    const span = 3_600_001
    const asked = windowOf(1_790_000_000_000 - span / 2, span)
    expect(ENGINE_OPS['engine.history'].params.safeParse(asked).success).toBe(true)
  })

  it('刻度落在整点上，时长说人话', () => {
    expect(ticksOf(0, 24 * 60 * MIN, 'utc').map((at) => at / 60 / MIN)).toEqual([0, 4, 8, 12, 16, 20, 24])
    expect(ticksOf(Date.UTC(2026, 0, 1, 0, 30), Date.UTC(2026, 0, 1, 1, 30), 'utc').length).toBeGreaterThan(3)
    expect([500, 42_000, 5 * MIN, 130 * MIN, 49 * 60 * MIN].map(durationText)).toEqual([
      '不到 1 秒',
      '42 秒',
      '5 分',
      '2 小时 10 分',
      '2 天 1 小时',
    ])
  })
})
