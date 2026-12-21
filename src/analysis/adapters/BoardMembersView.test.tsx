// SPDX-License-Identifier: AGPL-3.0-only
// 板块成分件（#2692）：读数条写的数跟表里的行对得上、龙头写得出为什么是它，四种没有成分的情形各写各的话。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { unavailable } from '../format'
import { tableData, type TableRow } from '../table-rows'
import { BoardMembersView, type BoardMembersViewProps } from './BoardMembersView'

beforeAll(() => activateLocale('zh-CN'))

/** 一行（query 已把百分数换成小数）。 */
const row = (symbol: string, name: string, change: number | null, extra: Partial<TableRow> = {}): TableRow => ({
  symbol,
  name,
  last: 10,
  changePercent: change,
  amount: 1e8,
  limitUp: false,
  streak: 0,
  suspended: false,
  leader: false,
  boardCode: 'BK1036',
  boardName: '半导体',
  boardKind: 'industry',
  membershipDate: '2026-12-22',
  ...extra,
})
const ROWS = [
  row('920001.BJSE', '北辰材料', 0.3, { limitUp: true, streak: null }),
  row('600001.XSHG', '甲', 0.1, { limitUp: true, streak: 3, leader: true }),
  row('600002.XSHG', '乙', 0),
  row('600003.XSHG', '丙', -0.02),
  row('600004.XSHG', '停牌股', null, { suspended: true }),
]
const props = (override: Partial<BoardMembersViewProps> = {}): BoardMembersViewProps => ({
  sector: '电子-半导体',
  data: tableData({ dataset: 'cn.boardMembers', rows: ROWS }),
  provider: 'eastmoney+tencent',
  onPick: () => {},
  ...override,
})
const render = (override: Partial<BoardMembersViewProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <BoardMembersView {...props(override)} />
    </I18nProvider>,
  )
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('读数条', () => {
  it('板块名、类别、只数与归属日期；平均涨跌不算停牌；涨跌平停牌各几家、涨停几只；龙头与赢在哪一项', () => {
    const head = textOf(/<header[\s\S]*<\/header>/.exec(render())![0])
    expect(head).toContain('半导体')
    expect(head).toContain('行业 · 5 只 · 归属 12-22')
    // (30 + 10 + 0 − 2) ÷ 4 = 9.5%
    expect(head).toContain('+9.50%')
    expect(head).toMatch(/涨停 2 .*涨 2 平 1 跌 1 停牌 1/)
    expect(head).toMatch(/龙头 · 连板最高 .*甲 3板 \+10\.00%/)
    expect(render()).toContain('title="龙头 · 连板最高"')
  })

  it('全在跌：不标龙头，写明为什么', () => {
    const html = render({ data: tableData({ rows: [row('600003.XSHG', '丙', -0.02)] }) })
    expect(textOf(html)).toContain('没有上涨的票，不标龙头')
    // 涨停 0 写淡色，不跟有涨停时一样亮。
    expect(html).toMatch(/k-gauge-value[^"]*is-muted"[^>]*>0</)
  })

  it('封住但不知道几板的写「封板」，没封住的连板写淡的「—」、不写 0；龙头、停牌在名字后面标出来', () => {
    const html = render()
    expect(html).toMatch(/data-slot="limit-status"[^>]*>封板/)
    expect(html).toContain('<span class="kc-an-cell-muted">—</span>')
    expect(html).not.toContain('<span class="kc-an-cell-muted">0</span>')
    expect(html).toMatch(/甲<\/span><span class="kc-an-badge is-neutral">龙头/)
    expect(html).toMatch(/停牌股<\/span><span class="kc-an-badge is-neutral">停牌/)
  })
})

describe('没有成分时各写各的话', () => {
  it('还没选板块：说去哪儿点，不画表', () => {
    const html = render({ sector: '', data: null })
    expect(textOf(html)).toContain('还没选板块')
    expect(html).not.toContain('kc-bm-head')
  })

  it('在取：先写板块名，表还没到', () => {
    const html = render({ data: null })
    expect(textOf(html)).toContain('电子-半导体')
    expect(html).not.toContain('kc-bm-average')
  })

  it('服务说的原因原样写（归属还没取到、没有这个板块、行情没取到都由服务写）', () => {
    const html = render({ data: tableData(unavailable('东方财富的板块归属还没取到，后台在取（约两分钟）')) })
    expect(textOf(html)).toContain('东方财富的板块归属还没取到')
    expect(html).not.toContain('kc-an-grid')
  })
})
