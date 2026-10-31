// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { WatchlistSectionRow } from './WatchlistSectionRow'

const render = (props: { average: number | null; collapsed?: boolean; total?: number; columns?: string[] }) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <WatchlistSectionRow
        section={{ type: 'section', id: 's1', name: '科技', collapsed: props.collapsed ?? false }}
        total={props.total ?? 3}
        average={props.average}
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

  it('切到英文：提示与读屏文字跟着换', async () => {
    await activateLocale('en')
    const html = render({ average: 2 })
    expect(html).toContain('3 instruments in this section')
    expect(html).toContain('Average change')
  })
})
