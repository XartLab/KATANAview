// SPDX-License-Identifier: AGPL-3.0-only
// 「数据 › 体检」的纯逻辑（#2787）：停牌不能勾、勾选随体检结果收窄、批量重取的进度怎么数、「在图上看」摆哪一段。
import { describe, expect, it } from 'vite-plus/test'
import type { HealthIssue } from '../../connections/sources/data-health'
import {
  KIND_ORDER,
  KIND_TONE,
  badFields,
  canRefetch,
  dayRange,
  keepSelected,
  outcomeOf,
  tallyOf,
} from './data-health-model'

const issue = (kind: HealthIssue['kind'], date: string): HealthIssue => ({
  id: `${kind}|ohlcv-1d|605990.XSHG|${date}`,
  kind,
  schema: 'ohlcv-1d',
  instrument: '605990.XSHG',
  date,
  source: 'sim',
})

describe('体检的纯逻辑', () => {
  it('停牌排最后、灰着（neutral），不能重取；坏数据用状态语义色，不用涨跌色', () => {
    expect(KIND_ORDER.at(-1)).toBe('halted')
    expect(KIND_TONE).toEqual({ 'bad-row': 'danger', snapshot: 'warn', 'minute-gap': 'info', halted: 'neutral' })
    expect(canRefetch(issue('halted', '2026-10-14'))).toBe(false)
    expect(canRefetch(issue('bad-row', '2026-10-09'))).toBe(true)
  })

  it('重新体检后勾选只留还在、还能重取的', () => {
    const bad = issue('bad-row', '2026-10-09')
    const halted = issue('halted', '2026-10-14')
    const selected = new Set([bad.id, halted.id, 'bad-row|ohlcv-1d|605990.XSHG|2026-10-12'])
    expect([...keepSelected(selected, [bad, halted])]).toEqual([bad.id])
  })

  it('批量重取逐条数：好了、还是这样、没取到（空、取不到）、没取（服务拒了或停下了）', () => {
    const a = issue('bad-row', '2026-10-09')
    const tally = tallyOf([
      { issue: a, status: { state: 'done', reply: { ok: true, value: { result: 'fixed', rows: 1 } } } },
      { issue: a, status: { state: 'done', reply: { ok: true, value: { result: 'still', rows: 1, issue: a } } } },
      { issue: a, status: { state: 'done', reply: { ok: true, value: { result: 'empty' } } } },
      { issue: a, status: { state: 'done', reply: { ok: true, value: { result: 'failed', reason: '502' } } } },
      { issue: a, status: { state: 'done', reply: { ok: false, error: 'stopped' } } },
      { issue: a, status: { state: 'running' } },
      { issue: a, status: { state: 'queued' } },
    ])
    expect(tally).toEqual({ total: 7, done: 5, fixed: 1, still: 1, missed: 2, refused: 1 })
    expect(outcomeOf({ ok: false, error: 'no_issue' })).toBe('refused')
  })

  it('在图上看：那一天的 A 股交易时段（北京 09:30–15:00 = UTC 01:30–07:00）', () => {
    expect(dayRange('2026-10-09')).toEqual({ from: Date.UTC(2026, 9, 9, 1, 30), to: Date.UTC(2026, 9, 9, 7) })
  })

  it('判据落在哪几格：高<开标最高价，零价标所有不大于 0 的价，缺量标成交量', () => {
    const row = { open: 0, high: 10, low: 0, close: 9, volume: 5 }
    expect([...badFields({ row, hits: [{ check: 'high-below', undetermined: false }] })]).toEqual(['high'])
    expect([...badFields({ row, hits: [{ check: 'non-positive-price', undetermined: false }] })]).toEqual([
      'open',
      'low',
    ])
    expect([...badFields({ row, hits: [{ check: 'volume-invalid', undetermined: false }] })]).toEqual(['volume'])
    expect([...badFields({ row, hits: [{ check: 'non-trading-day', undetermined: false }] })]).toEqual([])
  })
})
