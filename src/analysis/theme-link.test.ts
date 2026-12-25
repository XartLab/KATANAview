// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { describe, expect, it, vi } from 'vite-plus/test'
import { BUILT_IN_BOARDS } from './board'
import { registerSources, sourcesOf } from './cite-source'
import type { ThemeFocus } from './theme-focus'
import { createThemeFilter, recountTiers, THEME_LINKS, themeLinkOf } from './theme-link'

const focus = (...symbols: string[]): ThemeFocus => ({
  status: 'ready',
  name: '芯片',
  basis: 'today',
  members: new Set(symbols),
})
const rows = (): DatasetRow[] => [{ symbol: 'A' }, { symbol: 'B' }, { symbol: 'B' }, { symbol: 'C' }]
const settled = () => Promise.resolve()

describe('每个工具跟不跟选中的题材', () => {
  it('「盘前盘中盘后」三页摆着的工具全列着，不靠没列时的说法', () => {
    const pages = BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')?.board.pages ?? []
    expect(pages.map((page) => page.id)).toHaveLength(3)
    const used = new Set(pages.flatMap((page) => page.tiles.flatMap((tile) => tile.tools)))
    expect([...used].filter((tool) => !(tool in THEME_LINKS))).toEqual([])
    expect([...used].filter((tool) => themeLinkOf(tool).kind === 'stocks').length).toBeGreaterThan(10)
  })

  it('没列的工具写「不分题材」，不会默默不变', () => {
    expect(themeLinkOf('cn-something-new')).toEqual({ kind: 'none', why: 'other' })
  })
})

describe('筛行', () => {
  it('选中的变了：不重取，手上的表再筛一遍；取消就回到全部', async () => {
    const filter = createThemeFilter({ kind: 'stocks', count: 'cn.limitUp' })
    const again = vi.fn()
    const table = filter.open('cn.limitUp', again)
    const all = rows()
    expect(table.rows(all)).toBe(all)
    await settled()
    expect(filter.count()).toEqual({ total: 3, kept: 3 })

    filter.set(focus('B', 'Z'))
    expect(again).toHaveBeenCalledTimes(1)
    expect(table.rows(all)).toEqual([{ symbol: 'B' }, { symbol: 'B' }])
    expect(filter.count()).toEqual({ total: 3, kept: 1 })

    filter.set({ status: 'none' })
    expect(table.rows(all)).toBe(all)
  })

  it('还在认、认不出：一行都不筛', () => {
    const filter = createThemeFilter({ kind: 'stocks', count: 'cn.limitUp' })
    const table = filter.open('cn.limitUp', () => {})
    filter.set({ status: 'unknown', name: '芯片' })
    expect(table.rows(rows())).toHaveLength(4)
    filter.set({ status: 'loading', name: '芯片' })
    expect(table.rows(rows())).toHaveLength(4)
  })

  it('没有代码的行（合计、指数）留着；来源跟着筛后的表走', () => {
    const filter = createThemeFilter({ kind: 'stocks', count: 'cn.limitUp' })
    filter.set(focus('A'))
    const source = [{ id: 'cn.limitUp' }] as never
    const kept = filter.open('cn.limitUp', () => {}).rows(registerSources([{ up: 3 }, ...rows()], source))
    expect(kept).toEqual([{ up: 3 }, { symbol: 'A' }])
    expect(sourcesOf(kept)).toBe(source)
  })

  it('几张表只数列出来的那张；关掉的表不再数', async () => {
    const filter = createThemeFilter({ kind: 'stocks', count: 'cn.ladder' })
    const other = filter.open('cn.changes', () => {})
    const main = filter.open('cn.ladder', () => {})
    other.rows([{ symbol: 'X' }])
    main.rows([{ symbol: 'A', status: 'sealed' }])
    await settled()
    expect(filter.count()).toEqual({ total: 1, kept: 1 })
    main.close()
    await settled()
    expect(filter.count()).toBeNull()
  })

  it('一行一个题材的格子不筛行，只数有没有这个名字', () => {
    const filter = createThemeFilter({ kind: 'themes', dataset: 'cn.boards', field: 'name' })
    const table = filter.open('cn.boards', () => {})
    const boards = [{ name: '芯片' }, { name: '贸易Ⅱ' }]
    table.rows(boards)
    filter.set(focus('A'))
    expect(table.rows(boards)).toBe(boards)
    expect(filter.count()).toEqual({ total: 2, kept: 1 })
    filter.set({ status: 'unknown', name: '白酒' })
    expect(filter.count()).toEqual({ total: 2, kept: 0 })
  })
})

it('连板梯队筛完，几只、几进几按剩下的行重算；数不出来的进级留空', () => {
  const row = (symbol: string, tier: number, status: string, promoted: number | null) => ({
    symbol,
    tier,
    status,
    tierCount: 9,
    tierPromoted: promoted,
    tierCandidates: 9,
  })
  const all = [
    row('A', 2, 'sealed', 2),
    row('B', 2, 'sealed', 2),
    row('C', 2, 'missed', 2),
    row('D', 3, 'sealed', 0),
    row('E', 1, 'sealed', null),
  ]
  const kept = recountTiers([all[0], all[2], all[3], all[4]], all)
  expect(kept.map(({ tierCount, tierPromoted, tierCandidates }) => [tierCount, tierPromoted, tierCandidates])).toEqual([
    [1, 1, 2],
    [1, 1, 2],
    [1, null, null],
    [1, null, null],
  ])
})
