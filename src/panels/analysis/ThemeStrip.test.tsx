// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { resolveTheme, themeChips, type ThemeFocus } from '../../analysis/theme-focus'
import type { ThemeLink } from '../../analysis/theme-link'
import { activateLocale, i18n } from '../../i18n/i18n'
import { ThemeStrip } from './ThemeStrip'
import { tileText } from './theme-text'
import { loadedTable, type BoardTable } from './use-board-dataset'
import { onDay, type BoardThemes } from './use-theme-focus'

beforeAll(() => activateLocale('zh-CN'))

const ready = (rows: Extract<BoardTable, { status: 'ready' }>['rows']): BoardTable => ({
  status: 'ready',
  rows,
  asOf: 0,
})
const none: BoardTable = { status: 'failed', reason: '没有', absent: true }
function themesOf(
  name: string,
  today: BoardTable,
  previous: BoardTable = ready([]),
  tencent = none,
  more: Partial<BoardThemes['tables']> = {},
): BoardThemes {
  const pools = [ready([{ symbol: 'C', changePercent: -4 }])]
  const tables = { today, previous, pools, boards: [], ...more }
  const focus = resolveTheme(name, tables, tencent, none)
  return { day: '2026-12-25', tables, tencent, board: none, focus, strip: themeChips(tables) }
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
    expect(plain(html(themesOf('', today)))).toBe(
      '芯片 +15.00% 2 只涨停票平均 2 算力 +20.00% 1 只涨停票平均 1 白酒 +10.00% 1 只涨停票平均 1',
    )
  })

  it('只有 1 只涨停的多了收成「其余 N 个」；选中的那个照样露着', () => {
    const many = ready([
      { symbol: 'B', reasons: '芯片', changePercent: 10 },
      { symbol: 'D', reasons: '芯片+算力', changePercent: 20 },
      ...['白酒', '黄金', '港口', '猪肉'].map((reasons, at) => ({ symbol: `S${at}`, reasons, changePercent: 10 })),
    ])
    expect(plain(html(themesOf('', many)))).toBe('芯片 +15.00% 2 只涨停票平均 2 其余 5 个')
    const out = plain(html(themesOf('黄金', many)))
    expect(out).toContain('黄金 +10.00% 1 只涨停票平均 1 其余 4 个')
    expect(out).not.toContain('猪肉')
  })

  it('腾讯有同名板块的显示板块涨跌，不拿涨停票的平均冒充；还在取时先不给数', () => {
    const boards = [ready([{ name: '芯片', changePercent: -2.2 }]), ready([{ name: '白酒Ⅱ', changePercent: 0.5 }])]
    const strip = (list: BoardTable[]) => plain(html(themesOf('', today, ready([]), none, { boards: list })))
    expect(strip(boards)).toBe('芯片 −2.20% 2 白酒 +0.50% 1 算力 +20.00% 1 只涨停票平均 1')
    expect(strip([boards[0], { status: 'loading' }])).toContain('算力 — 1')
  })

  it('换来源之前存下的日子是东方财富的板块：不当成腾讯的用，写出来', () => {
    const day = '2026-12-24'
    const stored = (provider: string) =>
      loadedTable(
        'k',
        {
          dataset: 'cn.boards',
          asOf: Date.parse(`${day}T07:00:00Z`),
          availableAt: 0,
          source: { provider, fallback: false },
          rows: [{ name: '芯片', changePercent: -2.2 }],
        },
        0,
      ).table
    const strip = (provider: string) =>
      plain(html(themesOf('', today, ready([]), none, { boards: [onDay(stored(provider), day)] })))
    expect(strip('tencent')).toContain('芯片 −2.20%')
    expect(strip('eastmoney')).toContain('芯片 +15.00% 2 只涨停票平均')
    expect(strip('eastmoney')).toMatch(/数据不全$/)
    expect(html(themesOf('', today, ready([]), none, { boards: [onDay(stored('eastmoney'), day)] }))).toContain(
      'title="概念板块行情没取到：那天存的是东方财富的板块',
    )
    expect(onDay(stored('tencent'), '2026-12-25')).toMatchObject({ status: 'failed', absent: true })
  })

  it('哪张表缺几只、停在几点、没取到放在悬停和读屏里，条上只写「数据不全」；都好就不占地方', () => {
    const at = Date.parse('2026-12-25T06:30:00Z')
    const pools: BoardTable[] = [
      { ...(ready([]) as Extract<BoardTable, { status: 'ready' }>), incomplete: '80 of 86 stocks, upstream repeated' },
      { ...(ready([]) as Extract<BoardTable, { status: 'ready' }>), stopped: { at, reason: '上游 502' } },
      { status: 'failed', reason: '超时' },
      ready([]),
    ]
    const out = html(themesOf('', today, ready([]), none, { pools }))
    expect(plain(out)).toMatch(/数据不全$/)
    expect(out).toContain(
      'aria-label="数据不全：涨停池缺 6 只；炸板池停在 14:30，之后没取到：上游 502；跌停池没取到：超时',
    )
    expect(plain(html(themesOf('', today)))).not.toContain('数据不全')
    const listed: BoardTable = {
      ...(ready([{ symbol: 'B' }]) as Extract<BoardTable, { status: 'ready' }>),
      incomplete: '1 of 4 constituents; no limit-up streaks',
    }
    expect(plain(html(themesOf('芯片', today, ready([]), listed)))).toContain('现在的成分 1 只（还缺 3 只没给）')
  })

  it('选中的按下去了，写明按什么认出几只，有取消的按钮', () => {
    const out = html(themesOf('芯片', today))
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(plain(out)).toContain('选了「芯片」 认出 2 只，只按当天和前一个交易日的涨停原因；腾讯板块里没有同名的')
    expect(out).toContain('aria-label="取消选中「芯片」"')
  })

  it('有腾讯成分的：两个来源各几只都写出来；成分没取到写原因', () => {
    const listed = ready([{ symbol: 'B' }, { symbol: 'X' }, { symbol: 'Y' }])
    expect(plain(html(themesOf('芯片', today, ready([]), listed)))).toContain(
      '认出 4 只：腾讯板块现在的成分 3 只，涨停原因写了它的 2 只（1 只不在成分里）',
    )
    expect(plain(html(themesOf('白色家电', today, ready([]), listed)))).toContain('这两天没有票的涨停原因写它')
    const lost: BoardTable = { status: 'failed', reason: '上游 502' }
    expect(plain(html(themesOf('芯片', today, ready([]), lost)))).toContain('腾讯板块没取到：上游 502')
  })

  it('认不出的名字：说没有变暗', () => {
    const out = plain(html(themesOf('某某板块', today)))
    expect(out).toContain('选了「某某板块」')
    expect(out).toContain('没有变暗')
  })

  it('盘前还没有涨停：列昨天的，涨跌写「—」；取不到写原因', () => {
    const early = html(themesOf('', ready([]), ready([{ symbol: 'A', reasons: '白酒', changePercent: 10 }])))
    expect(plain(early)).toBe('昨天的题材 白酒 — 1')
    expect(plain(html(themesOf('', { status: 'failed', reason: '上游 502' })))).toBe('题材没取到：上游 502')
  })
})

describe('格子上的那句话', () => {
  const focus: ThemeFocus = { status: 'ready', name: '芯片', basis: 'today', members: new Set(['A']) }
  const stocks: ThemeLink = { kind: 'stocks', count: 'cn.limitUp' }
  const boards: ThemeLink = { kind: 'themes', dataset: 'cn.boards', field: 'name' }

  it('选中以后每一种格子都有一句，没选时都没有', () => {
    const market: ThemeLink = { kind: 'none', why: 'market' }
    const other: ThemeLink = { kind: 'none', why: 'other' }
    expect(tileText(stocks, focus, { total: 24, kept: 3 })).toBe('24 只里 3 只是「芯片」的，亮着；其余变暗')
    expect(tileText(boards, focus, { total: 9, kept: 1 })).toBe('亮着的是「芯片」，别的变暗')
    expect(tileText(boards, focus, { total: 9, kept: 0 })).toBe('这格的 9 个名字里没有「芯片」，没有变暗')
    expect(tileText(market, focus, null)).toBe('这格是全市场的数，不分题材')
    expect(tileText(other, focus, null)).toBe('这格不分题材')
    for (const link of [stocks, boards, market, other]) expect(tileText(link, { status: 'none' }, null)).toBeNull()
  })

  it('一只都没有时写明没有它的票；快讯数几条', () => {
    expect(tileText(stocks, focus, { total: 15, kept: 0 })).toBe('这格 15 只里没有「芯片」的票，都变暗了')
    expect(tileText(stocks, focus, { total: 15, kept: 2 }, false)).toBe(
      '15 只里 2 只是「芯片」的，现在列出来的里没有，都变暗了',
    )
    const news: ThemeLink = { kind: 'news', count: 'cn.news' }
    expect(tileText(news, focus, { total: 50, kept: 4 })).toContain('50 条里 4 条')
  })

  it('认不出、还在认：说没有变暗', () => {
    expect(tileText(stocks, { status: 'unknown', name: '芯片' }, { total: 9, kept: 0 })).toBe(
      '认不出「芯片」的票，没有变暗',
    )
    expect(tileText(stocks, { status: 'loading', name: '芯片' }, null)).toContain('正在认')
  })
})
