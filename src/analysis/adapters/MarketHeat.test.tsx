// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { BoardCellContext } from './board-cell'
import { largest, MarketHeat } from './MarketHeat'

beforeAll(() => activateLocale('zh-CN'))

const rows = Array.from({ length: 60 }, (_, index) => ({ name: `板块${index}`, cap: 1000 - index, change: 0.01 }))
const html = (inBoard: boolean) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <BoardCellContext value={inBoard}>
        <MarketHeat
          rows={rows}
          nameField="name"
          sizes={[{ field: 'cap', label: '市值' }]}
          colors={[{ field: 'change', label: '涨跌幅' }]}
          groups={[]}
        />
      </BoardCellContext>
    </I18nProvider>,
  )

it('看板小格里只画最大的几十个，并写明一共几个；单独打开画全部', () => {
  expect(html(true)).toMatch(/最大的 \d+ 个，共 60 个/)
  expect(html(false)).not.toContain('共 60 个')
})
it('图例写百分数，不写成 0.03', () => {
  expect(html(false)).toContain('+3%')
  expect(html(false)).not.toContain('0.03')
})
it('换「大小来自」时，看到的是那个指标最大的几个', () => {
  const items = [
    { code: '大市值', name: '大市值', size: { cap: 9, turnover: 1 }, value: {} },
    { code: '中', name: '中', size: { cap: 5, turnover: 2 }, value: {} },
    { code: '高换手', name: '高换手', size: { cap: 1, turnover: 9 }, value: {} },
  ]
  const sizes = ['cap', 'turnover'].map((field) => ({ field, label: field }))
  const kept = largest(items, sizes, 1)
  const shown = (field: string) => kept.filter((item) => (item.size[field] ?? 0) > 0).map((item) => item.code)
  expect(shown('cap')).toEqual(['大市值'])
  expect(shown('turnover')).toEqual(['高换手'])
  expect(largest(items, sizes, 3)).toBe(items)
})
