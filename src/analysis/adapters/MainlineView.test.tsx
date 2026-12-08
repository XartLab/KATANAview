// SPDX-License-Identifier: AGPL-3.0-only
import { cnMainlineRows, type MainlineStock } from '@katanaview/market/cn-mainline'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { TableRow } from '../table-rows'
import { MainlineView } from './MainlineView'

beforeAll(() => activateLocale('zh-CN'))

const stocks = (theme: string, boards: number[]): MainlineStock[] =>
  boards.map((streak, i) => ({ symbol: `${theme}${i}.XSHE`, name: `${theme}${i}`, streak, themes: [theme], amount: i }))

// 三天：11-02 老主线、11-03 没数据、11-04 只有「明天的题材」——往日回放到 11-03 时不能出现。
const rows = cnMainlineRows([
  { date: '2026-11-02', stocks: [...stocks('老主线', [1, 2, 3]), ...stocks('跟风', [1, 1, 1])] },
  { date: '2026-11-03', stocks: null, missing: '装机前没有存档' },
  { date: '2026-11-04', stocks: stocks('明天的题材', [1, 2, 5]) },
]) as TableRow[]

const render = (end: string) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <MainlineView rows={rows} end={end} days={10} onLink={() => {}} />
    </I18nProvider>,
  )

describe('主线排行件', () => {
  it('最近一天：排行里有全部在榜过的题材，缺日写出来、格子画斜线', () => {
    const html = render('')
    expect(html).toContain('明天的题材')
    expect(html).toContain('老主线')
    expect(html).toContain('1 天没有数据（11-03）')
    expect(html).toContain('is-missing')
    expect(html).toContain('截至 2026-11-04')
  })

  it('往日回放只用那天及以前的行（界面这一道 PIT）', () => {
    const html = render('2026-11-03')
    expect(html).not.toContain('明天的题材')
    expect(html).toContain('老主线')
    expect(html).toContain('截至 2026-11-03')
  })

  it('板数是估的日子（涨停池没取到）：单列一行写明哪几天，格子带标记，读数写「板数按涨停原因估算」（#2690 Codex P2）', () => {
    const estimated = cnMainlineRows([
      {
        date: '2026-11-02',
        stocks: stocks('老主线', [1, 2, 3]),
        note: '没有这一天的涨停池，板数按涨停原因里的「N天M板」估',
      },
      { date: '2026-11-04', stocks: stocks('老主线', [1, 2, 4]) },
    ]) as TableRow[]
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <MainlineView rows={estimated} end="" days={5} onLink={() => {}} />
      </I18nProvider>,
    )
    expect(html).toContain('1 天没取到涨停池（11-02）')
    expect(html.match(/is-estimated/g)).toHaveLength(1)
    expect(html).toContain('2026-11-02：主线分 0.0，第 1 名（板数按涨停原因估算）')
    expect(html).not.toContain('天没有数据')
  })

  it('没有题材够门槛时写原因，不画空表', () => {
    const empty = cnMainlineRows([{ date: '2026-11-02', stocks: stocks('小', [1, 1]) }]) as TableRow[]
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <MainlineView rows={empty} end="" days={5} onLink={() => {}} />
      </I18nProvider>,
    )
    expect(html).toContain('没有题材够得上门槛')
  })
})
