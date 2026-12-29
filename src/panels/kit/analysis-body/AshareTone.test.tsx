// SPDX-License-Identifier: AGPL-3.0-only
// 单独打开的 A 股面板红涨绿跌（#3466）：按工具编号认；改过定义的、别的市场的跟全局颜色。
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { BUILT_IN_TOOLS } from '../../../analysis/tools'
import { AshareTone } from './AshareTone'

const state = { prefs: { appearance: { updownChoice: 'auto' } } }
vi.mock('@tanstack/react-store', () => ({
  useSelector: (_: unknown, pick: (s: typeof state) => unknown) => pick(state),
}))
vi.mock('../host', () => ({ usePanelHost: () => ({ store: {} }) }))

const red = (settings: Record<string, unknown>) =>
  renderToStaticMarkup(<AshareTone settings={settings}>x</AshareTone>).includes('data-updown="cn"')

describe('单独打开的面板的涨跌颜色', () => {
  it('内置 A 股工具都是红涨绿跌，别的不变', () => {
    for (const { id } of BUILT_IN_TOOLS) expect([id, red({ tool: id })]).toEqual([id, id.startsWith('cn-')])
  })

  it('带自己定义的（可能混了别的市场）跟全局颜色', () => {
    expect(red({ tool: 'cn-period-rank', definition: '{}' })).toBe(false)
  })
})
