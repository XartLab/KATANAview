// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { MenuEntry, PanelContext } from '../kit/types'
import { textOf } from '../../i18n/text'
import { tapeSpec } from './spec'
import { StrengthBar } from './StrengthBar'

const render = (node: React.ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

beforeAll(() => activateLocale('en'))
afterAll(() => activateLocale('zh-CN'))

describe('Smart Tape 切到英文', () => {
  it('买方强弱条写 Buy 62%，悬停提示是英文，没有中文', () => {
    const html = render(<StrengthBar buy={0.62} />)
    expect(html).toContain('Buy 62%')
    expect(html).toContain('Buyer strength: aggressive buys are 62%')
    expect(html).not.toMatch(/[一-鿿]/)
  })

  it('列名、设置项名和方向分段按钮都是英文', () => {
    expect(tapeSpec.columns?.map((column) => textOf(column.label))).toEqual([
      'Strength bar',
      'Price',
      'Qty',
      'Time',
      '+/-',
      'Bid',
      'Ask',
      'Resting size',
      'Avg size',
    ])
    const ctx = { settings: { side: 'all' }, dispatch: () => ({ ok: true }) } as unknown as PanelContext
    const side = tapeSpec.tools?.find((tool) => tool.id === 'side')
    const menu = side?.menu?.(ctx) as Extract<MenuEntry, { type: 'submenu' }>
    expect(menu.label).toBe('Side')
    expect((menu.entries as Extract<MenuEntry, { type: 'item' }>[]).map((item) => item.label)).toEqual([
      'All',
      'Buy',
      'Sell',
    ])
  })
})
