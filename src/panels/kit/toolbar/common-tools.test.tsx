// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../../i18n/i18n'
import { groupTool, segmentTool } from './common-tools'
import { LinkMainContext } from '../link-main'
import type { MenuEntry, PanelAction, PanelContext } from '../types'

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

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

describe('工具条的联动组（groupTool，#1647）', () => {
  const render = (group: string | null) =>
    renderToStaticMarkup(
      <>
        {groupTool.render!({
          instance: { group, config: { settings: {} } },
          sync: {},
          dispatch: () => ({ ok: true }),
        } as unknown as PanelContext)}
      </>,
    )

  it('联动组写出组字母，旁边是组颜色的链条；读屏读的名字还是「联动组 B」', () => {
    const html = render('B')
    expect(html).toContain('aria-label="联动组 B"')
    expect(html).toContain('data-group="B"')
    expect(html).toMatch(/<span class="kc-group-letter" aria-hidden="true">B<\/span>/)
  })

  it('不联动：链条是断开的灰色，字母位写一条短横', () => {
    const html = render(null)
    expect(html).toContain('aria-label="联动组：不联动"')
    expect(html).not.toContain('data-group')
    expect(html).toMatch(/<span class="kc-group-letter" aria-hidden="true">–<\/span>/)
  })

  // #2357：组里别的格子画了品种框，这一格只留色点与组名，悬停色点看当前品种。
  it('组里的主面板之外：悬停提示与读屏名字里写当前品种；主面板与不联动的不写', () => {
    const ctx = {
      instance: { id: 'dom', group: 'A', symbol: 'SIM1USDT-PERP.SIM' },
      sync: {},
      dispatch: () => ({ ok: true }),
    }
    const html = (id: string, main: Map<'A', string> | null) =>
      renderToStaticMarkup(
        <LinkMainContext.Provider value={main}>
          {groupTool.render!({ ...ctx, instance: { ...ctx.instance, id } } as unknown as PanelContext)}
        </LinkMainContext.Provider>,
      )
    expect(html('dom', new Map([['A', 'chart']]))).toContain('aria-label="联动组 A · SIM1USDT.P"')
    expect(html('chart', new Map([['A', 'chart']]))).toContain('aria-label="联动组 A"')
    expect(html('dom', null)).toContain('aria-label="联动组 A"')
  })

  // #2365 审查：最大化品种详情时，组里没有一个看得见的面板画品种框（映射是空的），色点仍要能看当前品种。
  it('组里没有面板画品种框（映射为空）：悬停提示与读屏名字里写当前品种', () => {
    const ctx = {
      instance: { id: 'details', group: 'A', symbol: 'SIM1USDT-PERP.SIM' },
      sync: {},
      dispatch: () => ({ ok: true }),
    } as unknown as PanelContext
    const html = renderToStaticMarkup(
      <LinkMainContext.Provider value={new Map()}>{groupTool.render!(ctx)}</LinkMainContext.Provider>,
    )
    expect(html).toContain('aria-label="联动组 A · SIM1USDT.P"')
  })
})
