// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { BoardCellContext } from './board-cell'
import { MarketHeat } from './MarketHeat'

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
