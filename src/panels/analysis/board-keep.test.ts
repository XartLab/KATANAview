// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { KEEP_MS, keepPages, type KeptPage } from './board-keep'

const at = (shown: string, over: Partial<Parameters<typeof keepPages>[1]> = {}) => {
  const date = over.date ?? '2026-12-30'
  return { shown, drawn: date, date, clock: '2026-12-31 live', now: 0, ...over }
}
const ids = (pages: readonly KeptPage[]) => pages.map((page) => page.id)
const serialOf = (pages: readonly KeptPage[], id: string) => pages.find((page) => page.id === id)?.serial

describe('看板留着看过的页', () => {
  const both = keepPages(keepPages([], at('pre')), at('live'))

  it('切走的留着，切回来还是同一份', () => {
    expect(ids(both)).toEqual(['pre', 'live'])
    const back = keepPages(both, at('pre', { now: 1000 }))
    expect(serialOf(back, 'pre')).toBe(serialOf(both, 'pre'))
    expect(back.map((page) => page.leftAt)).toEqual([null, 1000])
  })

  it('什么都没变就原样返回，不引起重画', () => {
    expect(keepPages(both, at('live', { now: 5000 }))).toBe(both)
  })

  it('换了日期：藏着的页都丢掉，回去是新的一份，不出现旧日期的数', () => {
    const moved = keepPages(both, at('live', { date: '2026-12-29' }))
    expect(ids(moved)).toEqual(['live'])
    const back = keepPages(moved, at('pre', { date: '2026-12-29' }))
    expect(serialOf(back, 'pre')).not.toBe(serialOf(both, 'pre'))
  })

  it('日期刚换、格子还没画成新的就切走：那一页也不留', () => {
    const late = keepPages(both, at('live', { date: '2026-12-29', drawn: '2026-12-30' }))
    expect(ids(keepPages(late, at('pre', { date: '2026-12-29' })))).toEqual(['pre'])
  })

  it('最近一天过了 9:25、开盘、收盘：过界前建的页不留，亮着的那页不重建', () => {
    const later = at('live', { clock: '2026-12-31 after' })
    const crossed = keepPages(both, later)
    expect(crossed).toEqual([both[1]])
    expect(ids(keepPages(crossed, { ...later, shown: 'pre' }))).toEqual(['pre'])
  })

  it('切走太久就不留', () => {
    expect(ids(keepPages(both, at('live', { now: KEEP_MS })))).toEqual(['pre', 'live'])
    expect(ids(keepPages(both, at('live', { now: KEEP_MS + 1 })))).toEqual(['live'])
  })
})
