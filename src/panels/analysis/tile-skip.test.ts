// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import type { FetchFreshness } from '../../analysis/fetching'
import { askSkipped, hasNothing, NOTHING_SKIPPED, shownTab, skipsOf, skipTool, unskip } from './tile-skip'

const TOOLS = ['cn-seal-book', 'cn-near-limit', 'cn-limit-up-feed']
const table = (rows: DatasetTable['rows']): DatasetTable => ({
  dataset: 'x',
  asOf: 0,
  availableAt: 0,
  source: { provider: 'sim', fallback: false },
  rows,
})
const query = (dataset: string, absent: boolean, ask?: () => Promise<DatasetTable>): FetchFreshness =>
  ({ dataset, absent, lastSuccessAt: null, lastError: null, ...(ask ? { ask } : {}) }) as unknown as FetchFreshness
const shown = (skips: typeof NOTHING_SKIPPED, active = 0, free = true) => shownTab(skips, TOOLS, active, free)

describe('默认的页签这天没有数，先看下一个有数的（#3124）', () => {
  const first = skipTool(skipsOf(NOTHING_SKIPPED, '2026-12-08'), TOOLS[0], [])

  it('一路跳到第一个有数的；都没有就停在第一个，让它自己写为什么', () => {
    expect(shown(skipsOf(NOTHING_SKIPPED, '2026-12-08'))).toEqual({ shown: 0, passed: false })
    expect(shown(first)).toEqual({ shown: 1, passed: true })
    const two = skipTool(first, TOOLS[1], [])
    expect(shown(two)).toEqual({ shown: 2, passed: true })
    expect(shown(skipTool(two, TOOLS[2], []))).toEqual({ shown: 0, passed: false })
  })

  it('人点过页签就听他的；自己停在后面的、正在编辑布局的不跳', () => {
    expect(shown({ ...first, touched: true })).toEqual({ shown: 0, passed: false })
    expect(shown(first, 2)).toEqual({ shown: 2, passed: false })
    expect(shown(first, 0, false)).toEqual({ shown: 0, passed: false })
  })

  it('换了日期重来：没有数的、点过的都不带过去', () => {
    const next = skipsOf({ ...first, touched: true }, '2026-12-10')
    expect(next).toEqual({ day: '2026-12-10', none: new Map(), touched: false })
    expect(skipsOf(first, '2026-12-08')).toBe(first)
  })

  it('什么算没有数：各张表都没有、少了主表、或者表里说的就是没有；取坏了、还在取的不算', () => {
    const gone = query('x', true)
    const done = { ...query('x', false), lastSuccessAt: 1 }
    const failed = { ...query('x', false), lastErrorAt: 1, lastError: '上游 502' } as unknown as FetchFreshness
    const nothing = (queries: FetchFreshness[], rows = 0, tool = 'cn-news') =>
      hasNothing(tool, { rows, queries }, false)
    expect(nothing([gone])).toBe(true)
    // 板块排行没选板块时，成分那张是取到了的空表。
    expect(nothing([gone, done])).toBe(true)
    expect(nothing([gone, done], 5)).toBe(false)
    expect(nothing([gone, failed])).toBe(false)
    expect(nothing([gone, query('x', false)])).toBe(false)
    expect(nothing([done])).toBe(false)
    expect(nothing([query('cn.boardFlowTrail', true), done], 5, 'cn-money-shift')).toBe(true)
    expect(hasNothing('cn-seal-book', { rows: 3, queries: [done] }, true)).toBe(true)
    expect(hasNothing('cn-seal-book', null, false)).toBe(false)
  })

  it('开盘后数来了就回到前面的页签；还没有的、问不到的留着，点过的记着', async () => {
    let rows: DatasetTable['rows'] = [{ status: 'pending', reason: 'historical' }]
    let skips = skipTool(skipsOf(NOTHING_SKIPPED, ''), 'cn-seal-book', [
      query('cn.seals', true, () => Promise.resolve(table(rows))),
    ])
    skips = skipTool(skips, 'cn-near-limit', [
      query('cn.nearLimit', true, () => Promise.reject(new Error('not ready'))),
    ])
    expect(await askSkipped(skips)).toEqual([])
    rows = [{ status: 'real' }]
    const back = await askSkipped(skips)
    expect(back).toEqual(['cn-seal-book'])
    expect(shown(unskip(skips, back))).toEqual({ shown: 0, passed: false })
    expect(unskip({ ...skips, touched: true }, back)).toMatchObject({ touched: true })
    expect([...unskip(skips, back).none.keys()]).toEqual(['cn-near-limit'])
  })
})
