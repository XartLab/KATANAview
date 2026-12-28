// SPDX-License-Identifier: AGPL-3.0-only
import { windowSortKey } from '@katanaview/market/cn-limit-window'
import { themeGroups } from '@katanaview/market/cn-theme-groups'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { ThemePoolTable } from './adapters/ThemePoolTable'
import { windowOfCell, windowText } from './adapters/cn-columns'
import { open, table } from './ashare-test-env'
import { themeCardsOf, windowOfRow } from './cn-pieces'
import { sortOfParam, sortParam } from './theme-pool-catalog'
import type { TableColumn, TableRow } from './table-rows'

// 最强题材的池子明细（#3004）：几天几板列、按题材分组、表头排序、题材卡的最高几天几板。
// 取数走真实的函数链（模拟 A 股 2026-09-30，ashare-test-env.ts）；画走真的 ThemePoolTable → DataTable，扫渲染出来的字。

beforeAll(() => activateLocale('zh-CN'))

const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;/g, ' ')
    .replace(/\s+/g, ' ')

const MAP = { first: '首板', run: '{b}连板', window: '{d}天{b}板' }

async function poolRows(): Promise<TableRow[]> {
  const { context, component } = open('cn-theme-pool')
  return (await table(context, component('table').rows, (got) => got.length > 0)) as TableRow[]
}

const columnsOf = () => open('cn-theme-pool').component('table').columns as TableColumn[]

describe('几天几板的写法', () => {
  it('一天一板是首板，天数等于板数是 N 连板，其余是 N 天 M 板；认不出的是空', () => {
    expect(windowText(windowOfCell('1/1'), MAP)).toBe('首板')
    expect(windowText(windowOfCell('3/3'), MAP)).toBe('3连板')
    expect(windowText(windowOfCell('5/4'), MAP)).toBe('5天4板')
    expect(windowText(windowOfCell('2/1'), MAP)).toBe('2天1板')
    expect(windowOfCell('3/4')).toBeNull()
    expect(windowOfCell(null)).toBeNull()
    expect(windowOfCell('首板')).toBeNull()
  })
})

describe('最强题材的池子明细（模拟行情）', () => {
  it('几天几板列有值：今天首板但前天也涨停的是 3 天 2 板，昨天首板今天没接上的是 2 天 1 板，连板列只给封住的', async () => {
    const rows = await poolRows()
    const of = (code: string) => rows.find((row) => String(row.symbol).startsWith(code))!
    expect(of('309790').window).toBe('3/2')
    expect(of('309790').boards).toBe(1)
    const missed = rows.filter((row) => row.status !== 'sealed')
    expect(missed.length).toBeGreaterThan(0)
    expect(missed.every((row) => row.window === '2/1' && row.boards === null)).toBe(true)
  })

  it('按题材分组：组头写题材名、家数与成交额合计；跨题材的票在别的题材组里淡显；没有题材的票在最后一组', async () => {
    const rows = await poolRows()
    const groups = themeGroups(rows, { reasons: 'reason', boards: 'boards', amount: 'amount' })
    expect(groups.map((group) => group.theme)).toEqual(['模拟题材 A', '模拟题材 B', null])
    const html = text(
      renderToStaticMarkup(
        <I18nProvider i18n={i18n}>
          <ThemePoolTable columns={columnsOf()} groups={groups} sort={null} cn />
        </I18nProvider>,
      ),
    )
    expect(html).toContain('模拟题材 A 2 只')
    expect(html).toContain('模拟题材 B 1 只')
    // 模拟题材 B 组只有 605990 一只，它主归模拟题材 A。
    expect(html).toContain('这 1 只都主归其他题材，淡显')
    expect(html).not.toContain('另有')
    expect(html).toContain('没有题材')
    expect(html).toContain('3天2板')
    expect(html).toContain('2天1板')
    // 连板的票（605990 当天 3 连板）几天几板跟连板列一样，格子留空，不再写「3连板」。
    expect(html).not.toContain('>3连板<')
    // 组头的成交额是组里全部行之和（跨题材的也算），跟题材卡同一口径。
    const a = groups[0]!
    expect(a.amount).toBe([...a.rows, ...a.cross].reduce((sum, row) => sum + Number(row.amount), 0))
  })

  it('平铺时一节，没有组头', async () => {
    const rows = await poolRows()
    const html = text(
      renderToStaticMarkup(
        <I18nProvider i18n={i18n}>
          <ThemePoolTable columns={columnsOf()} groups={[]} flat={rows} sort={null} cn />
        </I18nProvider>,
      ),
    )
    expect(html).not.toContain('跨题材')
    expect(html).not.toContain('没有题材')
  })

  it('点表头排：按几天几板从多到少、从少到多，顺序跟着变；没有值的行不论正倒序都在最后', async () => {
    const rows = await poolRows()
    const columns = columnsOf()
    const at = columns.findIndex((column) => column.key === 'window')
    expect(columns[at - 1]!.key).toBe('boards') // 与连板并列
    // 渲染出来的行序：按每只票的名称在 HTML 里出现的位置排，读出它们的几天几板排序值。
    const keys = (desc: boolean) => {
      const html = text(
        renderToStaticMarkup(
          <I18nProvider i18n={i18n}>
            <ThemePoolTable columns={columns} groups={[]} flat={rows} sort={{ id: 'window', desc }} cn />
          </I18nProvider>,
        ),
      )
      return [...rows]
        .sort((a, b) => html.indexOf(String(a.name)) - html.indexOf(String(b.name)))
        .map((row) => windowSortKey(windowOfCell(row.window)) ?? -1)
    }
    const desc = keys(true)
    const asc = keys(false)
    expect(desc).toContain(windowSortKey({ days: 3, boards: 2 }))
    for (let i = 1; i < desc.length; i += 1) expect(desc[i]!).toBeLessThanOrEqual(desc[i - 1]!)
    const valued = asc.filter((key) => key >= 0)
    for (let i = 1; i < valued.length; i += 1) expect(valued[i]!).toBeGreaterThanOrEqual(valued[i - 1]!)
    expect(desc).not.toEqual(asc)
  })

  it('排序存成一个字段：「列:asc|desc」，空串是不排', () => {
    expect(sortOfParam('window:desc')).toEqual({ id: 'window', desc: true })
    expect(sortOfParam('')).toBeNull()
    expect(sortParam({ id: 'boards', desc: false })).toBe('boards:asc')
    expect(sortParam(null)).toBe('')
  })

  it('题材卡跟组头对得上：只看封板时，每个题材组头的成交额合计等于那张卡上的成交额；卡记下最强的几天几板', async () => {
    const { context, component } = open('cn-theme-pool')
    const cards = component('cards') as {
      rows: unknown
      members: { rows: unknown }
      stocks: { rows: unknown }
    }
    const themes = await table(context, cards.rows, (got) => got.length > 0)
    const reasons = await table(context, cards.members.rows, (got) => got.length > 0)
    const ladder = await table(context, cards.stocks.rows, (got) => got.length > 0)
    const extras = new Map(
      ladder.map((row) => [
        String(row.symbol),
        { amount: typeof row.amount === 'number' ? row.amount : null, spark: null, window: windowOfRow(row) },
      ]),
    )
    const built = themeCardsOf(
      themes,
      reasons,
      { theme: 'theme', count: 'count', highest: 'maxStreak' },
      { code: 'symbol', name: 'name', time: 'firstSealedAt', streak: 'streakLabel', reasons: 'reasons' },
      'Asia/Shanghai',
      undefined,
      extras,
    )
    const sealed = (await poolRows()).filter((row) => row.status === 'sealed')
    const groups = themeGroups(sealed, { reasons: 'reason', boards: 'boards', amount: 'amount' })
    expect(built.length).toBeGreaterThan(0)
    for (const card of built) expect(groups.find((group) => group.theme === card.key)?.amount).toBe(card.amount)
    const a = built.find((card) => card.key === '模拟题材 A')!
    expect(a.bestWindow?.window).toEqual({ days: 3, boards: 3 })
  })

  it('刷新失败留着旧表时写停更（Codex 评审 #3007）：分组与平铺都把 stale 交给表格，显示「停在 … · 原因」', async () => {
    const rows = await poolRows()
    const groups = themeGroups(rows, { reasons: 'reason', boards: 'boards', amount: 'amount' })
    const stale = { at: Date.parse('2026-09-30T06:00:00Z'), reason: { id: 'x', message: '上游超时' } }
    for (const flat of [undefined, rows]) {
      const html = renderToStaticMarkup(
        <I18nProvider i18n={i18n}>
          <ThemePoolTable columns={columnsOf()} groups={flat ? [] : groups} flat={flat} sort={null} stale={stale} cn />
        </I18nProvider>,
      )
      expect(html).toContain('kc-stale-note')
      expect(text(html)).toContain('上游超时')
    }
  })
})
