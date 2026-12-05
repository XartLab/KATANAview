// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { TableData } from '../table-rows'
import { BullBoardView } from './BullBoardView'

beforeAll(() => activateLocale('zh-CN'))

const base = {
  reasonFrom: '2026-10-08',
  archiveFrom: '2026-09-01',
  archiveDays: 40,
  archiveWanted: 260,
  lastDate: '2026-10-22',
}
const data = (rows: Record<string, unknown>[], reason: string | null = null): TableData => ({
  rows,
  fields: null,
  reason,
  stale: null,
  exchangeZone: 'Asia/Shanghai',
  cn: true,
})
const rows = [
  {
    ...base,
    rank: 1,
    symbol: '605899.XSHG',
    name: '*ST模拟超长简称退市整理股份',
    startDate: '2026-09-07',
    endDate: '2026-09-18',
    changePercent: 12.3456,
    path: '10,21,33.1',
    limitDays: '110',
    peakDate: '2026-09-18',
    drawdownPercent: -0.21,
    reasonState: 'early',
    reason: null,
  },
  {
    ...base,
    rank: 2,
    symbol: '605001.XSHG',
    name: '模拟甲',
    startDate: '2026-10-08',
    endDate: '2026-10-21',
    changePercent: 0.5,
    path: '-1,2,4',
    limitDays: '000',
    peakDate: null,
    gapDate: '2026-10-20',
    drawdownPercent: null,
    reasonState: 'found',
    reason: '算力+液冷服务器',
  },
]

const render = (table: TableData, month = 'all') =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <BullBoardView
        data={table}
        params={{ window: '20', month, bse: 'exclude' }}
        onLink={() => {}}
        onDate={() => {}}
      />
    </I18nProvider>,
  )

describe('近一年牛股的一格（#2724）', () => {
  it('月份条每月一根，主表的大数不截断、路径带涨停点、原因与「早于存档」照写、见顶接不上写「—」；存档没攒满写差几天', () => {
    const html = render(data(rows))
    expect(html.match(/class="kc-an-bull-month( is-empty)?"/g)).toHaveLength(2)
    expect(html).toContain('+1234.6%')
    expect(html.match(/kc-an-bull-path-limit/g)).toHaveLength(2)
    expect(html).not.toContain('早于存档）')
    expect(html).toContain('title="涨停日早于涨停原因存档（2026-10-08 起）"')
    expect(html).toContain('上涨原因取自 2026-10-08 起的涨停原因存档')
    expect(html).toContain('算力+液冷服务器')
    expect(html).toContain('2026-10-20 整天没存档，见顶接不上')
    expect(html).toContain('还差 220 天攒满')
    expect(html).toContain('存档只回到 2026-09')
    expect(html).toContain('26-09-07 → 09-18')
  })

  it('没有涨停原因存档：汇总行写「还没有涨停原因存档」，格子是淡色「—」', () => {
    const html = render(data(rows.map((row) => ({ ...row, reasonFrom: null }))))
    expect(html).toContain('还没有涨停原因存档')
    expect(html).toContain('kc-an-bull-reason is-muted')
  })

  it('按月筛：只剩那个月起涨的，写「共 N 只」；表是空的带原因时只写原因', () => {
    const html = render(data(rows), '2026-10')
    expect(html).toContain('2026-10 起涨的 1 只（共 2 只）')
    expect(html).not.toContain('*ST模拟超长简称退市整理股份</span>')
    const empty = render(data([], '日线存档到 2026-10-22 只有 30 个交易日，60 日窗口还差 30 天'))
    expect(empty).toContain('还差 30 天')
    expect(empty).not.toContain('kc-an-bull-months')
  })
})
