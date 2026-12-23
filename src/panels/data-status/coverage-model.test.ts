// SPDX-License-Identifier: AGPL-3.0-only
// 覆盖与停更（#2859）的界面纯逻辑：财务各期先列缺的、齐的收起；画像格里「来源没有」不当 0；存档缺的日子分能补与补不回来。
import { describe, expect, it } from 'vite-plus/test'
import type { FinancialPeriod } from '../../connections/sources/data-health'
import { financialCell, lagCell, orderPeriods, splitMissing, staleTone, tableTone } from './coverage-model'

const period = (periodEnd: string, state: FinancialPeriod['state']): FinancialPeriod => ({
  periodEnd,
  kind: 'q3',
  due: '2026-10-31',
  announceDate: null,
  state,
})

describe('覆盖与停更的纯逻辑', () => {
  it('财务各期：缺、逾期、未到截止、上市前在前，同类新的在前；齐的另放', () => {
    const got = orderPeriods([
      period('2025-06-30', 'present'),
      period('2026-09-30', 'not-due'),
      period('2024-09-30', 'missing'),
      period('2025-09-30', 'missing'),
      period('2025-12-31', 'late'),
    ])
    expect(got.flagged.map((p) => `${p.periodEnd} ${p.state}`)).toEqual([
      '2025-09-30 missing',
      '2024-09-30 missing',
      '2025-12-31 late',
      '2026-09-30 not-due',
    ])
    expect(got.present.map((p) => p.periodEnd)).toEqual(['2025-06-30'])
  })

  it('画像格：没选品种是「没查」，来源回空是「来源没有」（不是 0），查不了单写', () => {
    expect(lagCell(null)).toEqual({ kind: 'unchecked' })
    expect(
      lagCell({
        state: 'checked',
        source: 'sim',
        local: '2026-10-12',
        from: '2026-10-12',
        sourceLatest: null,
        behind: 0,
      }),
    ).toEqual({ kind: 'source-none' })
    expect(
      lagCell({
        state: 'checked',
        source: 'sim',
        local: '2026-10-12',
        from: '2026-10-12',
        sourceLatest: '2026-10-15',
        behind: 3,
      }),
    ).toEqual({ kind: 'days', behind: 3 })
    expect(lagCell({ state: 'failed', source: 'sim', reason: '502' })).toEqual({ kind: 'unavailable' })
    expect(financialCell({ state: 'empty', source: 'sim' })).toEqual({ kind: 'source-none' })
    expect(financialCell({ state: 'not-stock' })).toEqual({ kind: 'not-stock' })
    expect(financialCell(null)).toEqual({ kind: 'unchecked' })
  })

  it('语气：停更 warn、不算停更灰；存档停更与缺几天都是 warn（同一节只用 warn / danger / 灰，#3027 评审）', () => {
    expect(staleTone('stale')).toBe('warn')
    expect(staleTone('halted')).toBe('neutral')
    expect(tableTone({ stale: true, missing: [] })).toBe('warn')
    expect(tableTone({ stale: false, missing: [{ date: '2026-10-08', recoverable: true }] })).toBe('warn')
    expect(tableTone({ stale: false, missing: [{ date: '2026-09-03', recoverable: false }] })).toBe('warn')
    expect(tableTone({ stale: false, missing: [] })).toBe('neutral')
  })

  it('存档缺的日子分两种：还在上游保留期里的与补不回来的', () => {
    expect(
      splitMissing([
        { date: '2026-09-09', recoverable: false },
        { date: '2026-09-10', recoverable: true },
      ]),
    ).toEqual({ recoverable: ['2026-09-10'], lost: ['2026-09-09'] })
  })
})
