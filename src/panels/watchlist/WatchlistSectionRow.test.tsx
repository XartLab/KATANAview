// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { WatchlistSectionRow } from './WatchlistSectionRow'

const render = (props: {
  average: number | null
  collapsed?: boolean
  total?: number
  columns?: string[]
  stat?: Parameters<typeof WatchlistSectionRow>[0]['stat']
}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <WatchlistSectionRow
        section={{ type: 'section', id: 's1', name: '科技', collapsed: props.collapsed ?? false }}
        total={props.total ?? 3}
        average={props.average}
        stat={props.stat}
        rowIndex={2}
        columns={props.columns ?? ['symbol', 'price', 'change', 'volume']}
        editing={false}
        drop={null}
        onToggle={() => {}}
        onStartEdit={() => {}}
        onRename={() => true}
        onCancelEdit={() => {}}
        onDragOver={() => {}}
        onDrop={() => {}}
      />
    </I18nProvider>,
  )

describe('自选的分组标题行', () => {
  afterEach(async () => {
    await activateLocale('zh-CN')
  })

  it('写组名、个数与组内平均涨跌（涨绿跌红），展开状态给读屏', () => {
    const html = render({ average: 1.234 })
    expect(html).toContain('aria-expanded="true" aria-label="折叠分组「科技」"')
    // 平均涨跌落在「24h 涨跌」那一列（第三格）下面；那一列关了落在最后一列。
    const cells = html.split('role="gridcell"').slice(1)
    expect(cells).toHaveLength(4)
    expect(cells[2]).toContain('+1.23%')
    expect(render({ average: 1, columns: ['symbol', 'price'] }).split('role="gridcell"')[2]).toContain('+1.00%')
    expect(html).toContain('>科技</b>')
    expect(html).toMatch(/kc-wl-section-count"[^>]*>3</)
    expect(html).toMatch(/kc-wl-section-avg is-up"[^>]*>.*\+1\.23%/)
    expect(render({ average: -0.5, collapsed: true })).toMatch(
      /aria-expanded="false" aria-label="展开分组「科技」".*kc-wl-section-avg is-down/,
    )
    // 组里没有一个有行情的品种：平均写「—」，不上色。
    expect(render({ average: null, total: 0 })).toMatch(/kc-wl-section-avg"[^>]*>.*—/)
  })

  it('标题行上的统计可换：中位数、上涨占比、最强、最弱（#2168）', () => {
    const stats = {
      count: 4,
      avg: 1.75,
      median: 1.5,
      upShare: 50,
      up: 2,
      best: { code: '000001', change: 5 },
      worst: { code: '000002', change: -1 },
    }
    const at = (key: 'median' | 'up' | 'best' | 'worst') => render({ average: 1.75, stat: { key, stats } })
    expect(at('median')).toMatch(/kc-wl-section-avg is-up"[^>]*>.*中位涨跌.*\+1\.50%/)
    // 上涨占比：一半在涨，不上色
    expect(at('up')).toMatch(/kc-wl-section-avg"[^>]*>.*上涨占比.*50%/)
    expect(at('up')).toContain('4 只有行情的品种里 2 只在涨')
    expect(at('best')).toMatch(/kc-wl-section-avg is-up"[^>]*>.*最强.*\+5\.00%/)
    expect(at('best')).toContain('000001')
    expect(at('worst')).toMatch(/kc-wl-section-avg is-down"[^>]*>.*最弱.*-1\.00%/)
    // 没有行情：写「—」
    const none = { ...stats, count: 0, median: null, upShare: null, up: 0, best: null, worst: null }
    expect(render({ average: null, stat: { key: 'best', stats: none } })).toMatch(/kc-wl-section-avg"[^>]*>.*—/)
  })

  it('切到英文：提示与读屏文字跟着换', async () => {
    await activateLocale('en')
    const html = render({ average: 2 })
    expect(html).toContain('3 instruments in this section')
    expect(html).toContain('Average change')
  })
})
