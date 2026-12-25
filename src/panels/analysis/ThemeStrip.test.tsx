// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { resolveTheme, themeChips, type ThemeFocus } from '../../analysis/theme-focus'
import type { ThemeLink } from '../../analysis/theme-link'
import { activateLocale, i18n } from '../../i18n/i18n'
import { ThemeStrip } from './ThemeStrip'
import { tileText } from './theme-text'
import type { BoardTable } from './use-board-dataset'
import type { BoardThemes } from './use-theme-focus'

beforeAll(() => activateLocale('zh-CN'))

const ready = (rows: Extract<BoardTable, { status: 'ready' }>['rows']): BoardTable => ({
  status: 'ready',
  rows,
  asOf: 0,
})
const none: BoardTable = { status: 'failed', reason: '没有', absent: true }
function themesOf(name: string, today: BoardTable, previous: BoardTable = ready([])): BoardThemes {
  const tables = { today, previous, pools: [ready([{ symbol: 'C', changePercent: -4 }])] }
  return { day: '2026-12-25', tables, board: none, focus: resolveTheme(name, tables, none), strip: themeChips(tables) }
}
const today = ready([
  { symbol: 'A', reasons: '白酒', changePercent: 10 },
  { symbol: 'B', reasons: '芯片', changePercent: 10 },
  { symbol: 'D', reasons: '芯片+算力', changePercent: 20 },
])
const html = (themes: BoardThemes) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <ThemeStrip themes={themes} onPick={() => {}} />
    </I18nProvider>,
  )
const plain = (text: string) =>
  text
    .replaceAll(/<[^>]+>/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim()

describe('题材条', () => {
  it('每个题材写名字、涨幅、涨停几只，按只数再按涨幅排；没选时右边不占地方', () => {
    expect(plain(html(themesOf('', today)))).toBe('题材 芯片 +15.00% 2 只 算力 +20.00% 1 只 白酒 +10.00% 1 只')
  })

  it('选中的按下去了，写明按什么认出几只，有取消的按钮', () => {
    const out = html(themesOf('芯片', today))
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(plain(out)).toContain('只看「芯片」 认出 2 只，按涨停原因')
    expect(out).toContain('aria-label="取消只看「芯片」"')
  })

  it('认不出的名字：说没有筛，不说「只看」', () => {
    const out = plain(html(themesOf('某某板块', today)))
    expect(out).toContain('选了「某某板块」')
    expect(out).toContain('没有筛')
    expect(out).not.toContain('只看')
  })

  it('盘前还没有涨停：列昨天的，涨跌写「—」；取不到写原因', () => {
    const early = html(themesOf('', ready([]), ready([{ symbol: 'A', reasons: '白酒', changePercent: 10 }])))
    expect(plain(early)).toBe('昨天的题材 白酒 — 1 只')
    expect(plain(html(themesOf('', { status: 'failed', reason: '上游 502' })))).toBe('题材 题材没取到：上游 502')
  })
})

describe('格子上的那句话', () => {
  const focus: ThemeFocus = { status: 'ready', name: '芯片', basis: 'today', members: new Set(['A']) }
  const stocks: ThemeLink = { kind: 'stocks', count: 'cn.limitUp' }
  const boards: ThemeLink = { kind: 'themes', dataset: 'cn.boards', field: 'name' }

  it('选中以后每一种格子都有一句，没选时都没有', () => {
    const market: ThemeLink = { kind: 'none', why: 'market' }
    const other: ThemeLink = { kind: 'none', why: 'other' }
    expect(tileText(stocks, focus, { total: 24, kept: 3 })).toEqual({ text: '只看「芯片」：24 只里的 3 只' })
    expect(tileText(boards, focus, { total: 9, kept: 1 })?.text).toBe('亮着的是「芯片」，别的变暗')
    expect(tileText(boards, focus, { total: 9, kept: 0 })?.text).toBe('这格的 9 个名字里没有「芯片」，没有变暗')
    expect(tileText(market, focus, null)?.text).toBe('这格是全市场的数，不分题材')
    expect(tileText(other, focus, null)?.text).toBe('这格不分题材')
    for (const link of [stocks, boards, market, other]) expect(tileText(link, { status: 'none' }, null)).toBeNull()
  })

  it('一只都没有时盖住正文；格子里还有全市场的数时写明', () => {
    expect(tileText(stocks, focus, { total: 15, kept: 0 })).toEqual({
      text: '这格 15 只里没有认得出是「芯片」的票',
      empty: true,
    })
    expect(tileText({ ...stocks, head: true }, focus, { total: 9, kept: 2 })?.text).toContain('全市场的')
  })

  it('认不出、还在认：说显示的是全部', () => {
    expect(tileText(stocks, { status: 'unknown', name: '芯片' }, { total: 9, kept: 9 })?.text).toBe(
      '认不出「芯片」的票，显示的是全部',
    )
    expect(tileText(stocks, { status: 'loading', name: '芯片' }, null)?.text).toContain('先显示全部')
  })
})
