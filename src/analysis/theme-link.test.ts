// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { describe, expect, it, vi } from 'vite-plus/test'
import { BUILT_IN_BOARDS } from './board'
import type { ThemeFocus } from './theme-focus'
import { createThemeCounter, THEME_LINKS, themeLinkOf } from './theme-link'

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

describe('一格里几只跟选中的题材有关', () => {
  it('选中的变了马上重数；数的是几只，不是几行；取消是 0', async () => {
    const counter = createThemeCounter({ kind: 'stocks', count: 'cn.limitUp' })
    const heard = vi.fn()
    counter.subscribe(heard)
    counter.open('cn.limitUp').rows(rows())
    await settled()
    expect(counter.count()).toEqual({ total: 3, kept: 0 })
    counter.set(focus('B', 'Z'))
    expect(counter.count()).toEqual({ total: 3, kept: 1 })
    expect(heard).toHaveBeenCalledTimes(2)
    counter.set({ status: 'none' })
    expect(counter.count()).toEqual({ total: 3, kept: 0 })
  })

  it('没有代码的行（合计、指数）不算；where 之外的不算', async () => {
    const counter = createThemeCounter({ kind: 'stocks', count: 'cn.limitUp', where: (row) => row.breaks === 1 })
    counter.set(focus('A', 'B'))
    counter.open('cn.limitUp').rows([{ up: 3 }, { symbol: 'A', breaks: 1 }, { symbol: 'B', breaks: 0 }])
    await settled()
    expect(counter.count()).toEqual({ total: 1, kept: 1 })
  })

  it('几张表只数列出来的那张；关掉的表不再数', async () => {
    const counter = createThemeCounter({ kind: 'stocks', count: 'cn.ladder' })
    counter.open('cn.changes').rows([{ symbol: 'X' }])
    const main = counter.open('cn.ladder')
    main.rows([{ symbol: 'A' }])
    await settled()
    expect(counter.count()).toEqual({ total: 1, kept: 0 })
    main.close()
    await settled()
    expect(counter.count()).toBeNull()
  })

  it('快讯数的是几条', async () => {
    const counter = createThemeCounter({ kind: 'news', count: 'cn.news' })
    counter.set(focus('A'))
    const item = { title: '', summary: '', subjects: null, symbols: null }
    counter.open('cn.news').rows([{ ...item, title: '芯片涨价' }, { ...item, symbols: 'A,B' }, item])
    await settled()
    expect(counter.count()).toEqual({ total: 3, kept: 2 })
  })

  it('一行一个题材的格子数有没有这个名字', async () => {
    const counter = createThemeCounter({ kind: 'themes', dataset: 'cn.boards', field: 'name' })
    counter.open('cn.boards').rows([{ name: '芯片' }, { name: '贸易Ⅱ' }])
    counter.set(focus('A'))
    await settled()
    expect(counter.count()).toEqual({ total: 2, kept: 1 })
    counter.set({ status: 'unknown', name: '白酒' })
    expect(counter.count()).toEqual({ total: 2, kept: 0 })
  })
})
