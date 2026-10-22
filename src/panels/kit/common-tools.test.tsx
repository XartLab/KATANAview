// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { segmentTool } from './common-tools'
import type { MenuEntry, PanelAction, PanelContext } from './types'

const UNITS = [
  ['usd', '$'],
  ['base', '币'],
] as const

function context(units: string) {
  const actions: PanelAction[] = []
  const ctx = {
    settings: { units },
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
  } as unknown as PanelContext
  return { ctx, actions }
}

describe('工具条的分段按钮（segmentTool）', () => {
  it('工具 id 就是设置键；按钮上按下的是当前值', () => {
    const tool = segmentTool('units', '单位', UNITS, { usd: '美元' })
    expect(tool.id).toBe('units')
    const html = renderToStaticMarkup(<>{tool.render!(context('base').ctx)}</>)
    expect(html).toContain('aria-label="单位"')
    const pressed = [...html.matchAll(/aria-pressed="(true|false)"[^]*?k-seg-text">([^<]*)</g)].map((match) => [
      match[2],
      match[1],
    ])
    expect(pressed).toEqual([
      ['$', 'false'],
      ['币', 'true'],
    ])
  })

  it('⋮ 菜单里是打勾的子菜单，写法可以跟按钮不一样；点一项改设置', () => {
    const { ctx, actions } = context('usd')
    const menu = segmentTool('units', '单位', UNITS, { usd: '美元' }).menu!(ctx) as Extract<
      MenuEntry,
      { type: 'submenu' }
    >
    expect(menu.label).toBe('单位')
    const items = menu.entries as Extract<MenuEntry, { type: 'item' }>[]
    expect(items.map((item) => [item.label, item.checked])).toEqual([
      ['美元', true],
      ['币', false],
    ])
    items[1].onSelect()
    expect(actions).toEqual([{ type: 'set', key: 'units', value: 'base' }])
  })
})
