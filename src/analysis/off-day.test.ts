// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { offDay, pastDay } from './off-day'

const at = (text: string) => Date.parse(`${text}+08:00`)
const table = (text: string) => ({ asOf: at(text) })

describe('看往日时，别的日子的数不画（#3124）', () => {
  it('选的日子早于最近一个有数的交易日才算往日；09:25 以前最近的是上一个交易日', () => {
    const evening = at('2026-12-25T20:00:00')
    expect(pastDay('', evening)).toBeNull()
    expect(pastDay('2026-12-25', evening)).toBeNull()
    expect(pastDay('2026-12-24', evening)).toBe('2026-12-24')
    expect(pastDay('2026-12-24', at('2026-12-25T09:00:00'))).toBeNull()
    // 周六看周五的不算往日。
    expect(pastDay('2026-12-25', at('2026-12-26T10:00:00'))).toBeNull()
  })

  it('表是另一天的就写明只有哪天的；对得上、看最近一天的不管', () => {
    const today = table('2026-12-25T15:00:00')
    expect(offDay('cn.changes', {}, today, '2026-12-08')?.values).toEqual({
      have: '2026-12-25',
      day: '2026-12-08',
    })
    expect(offDay('cn.boards', { type: 'concept' }, today, '2026-12-25')).toBeNull()
    expect(offDay('cn.changes', {}, today, null)).toBeNull()
  })

  it('查询自己写了前一个交易日的，按它写的那天核', () => {
    const before = table('2026-12-07T15:00:00')
    expect(offDay('cn.limitUpReasons', { date: '2026-12-07' }, before, '2026-12-08')).toBeNull()
    expect(offDay('cn.limitUpReasons', { date: '2026-12-08' }, before, '2026-12-08')).not.toBeNull()
  })

  it('别的市场的数据集、写着将来安排的事件不按这个核', () => {
    const today = table('2026-12-25T15:00:00')
    expect(offDay('macro.calendar', {}, today, '2026-12-08')).toBeNull()
    expect(offDay('cn.events', { date: '2026-12-08' }, today, '2026-12-08')).toBeNull()
  })
})
