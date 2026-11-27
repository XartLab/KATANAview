// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, InlineOverlays } from '@katana-ui/react'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { CATALOG, type MarketScope } from './catalog'
import { CatalogHostContext, createCatalogHostStore } from './catalog-host'
import type { MenuEntry } from './kit/types'
import { panelMenuEntries, type PanelWindow } from './panel-menu'

// 目录项能不能拖由入口定（#2280，#2285 审查后主会话定）：「添加面板」能拖，「替换面板」不能（拖进去是新开一份，不是替换）。

beforeAll(() => activateLocale('zh-CN'))

const noop = () => {}
const win: PanelWindow = {
  catalog: CATALOG,
  hasPanel: true,
  add: noop,
  maximize: noop,
  maximized: false,
  canMaximize: true,
  rename: noop,
  replace: noop,
  clone: noop,
  canClone: true,
  move: noop,
  canMove: { left: true, right: true, up: true, down: true },
  split: noop,
  canSplit: true,
  merge: noop,
  canMerge: { left: true, right: true, up: true, down: true },
  open: noop,
  canOpen: true,
  close: noop,
  canClose: true,
  closeOthers: noop,
  hasOtherPanes: true,
  closeAll: noop,
  presentArea: false,
  setPresentArea: noop,
  canPresentArea: true,
}

/** 画布在、能拖（看得见不止一格）时，把这一项二级菜单的目录原地画出来（静态渲染没有 Portal，InlineOverlays 让弹层原地渲染）。 */
const renderCatalog = (label: string): string => {
  const entry = panelMenuEntries(null, win).find(
    (item): item is Extract<MenuEntry, { type: 'submenu' }> => item.type === 'submenu' && item.label === label,
  )
  expect(entry?.content, label).toBeTruthy()
  const host = createCatalogHostStore()
  host.setState(() => ({ market: 'all', open: new Map(), reveal: noop, drag: noop }))
  const tree = (content: ReactNode) => (
    <I18nProvider i18n={i18n}>
      <CatalogHostContext.Provider value={host}>
        <InlineOverlays>
          <DropdownMenu open modal={false}>
            <DropdownMenuContent>{content}</DropdownMenuContent>
          </DropdownMenu>
        </InlineOverlays>
      </CatalogHostContext.Provider>
    </I18nProvider>
  )
  return renderToStaticMarkup(tree(entry!.content))
}
const dragItems = (markup: string) => markup.split('data-catalog-drag').length - 1

describe('目录项能不能拖，由入口定', () => {
  it('「添加面板」的目录项能拖', () => {
    const markup = renderCatalog('添加面板')
    expect(markup).toContain('role="menu"')
    expect(dragItems(markup)).toBeGreaterThan(10)
  })

  it('「替换面板」的目录项不能拖，照样列出来、能点', () => {
    const markup = renderCatalog('替换面板')
    expect(markup).toContain('role="menu"')
    expect(markup).toContain('role="menuitem"')
    expect(dragItems(markup)).toBe(0)
  })
})

// 置灰而不是滤掉（#2348）：不适用当前市场的、单例已经有一份的，照样列出来，aria-disabled，原因写在行里（悬停 / 聚焦时才显示）。
describe('目录里置灰的项', () => {
  const render = (market: MarketScope, open: readonly string[]): string => {
    const entry = panelMenuEntries(null, win).find(
      (item): item is Extract<MenuEntry, { type: 'submenu' }> => item.type === 'submenu' && item.label === '添加面板',
    )
    const host = createCatalogHostStore()
    host.setState(() => ({
      market,
      open: new Map(open.map((key) => [key, { paneId: 'p1', index: 0 }])),
      reveal: noop,
      drag: noop,
    }))
    return renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <CatalogHostContext.Provider value={host}>
          <InlineOverlays>
            <DropdownMenu open modal={false}>
              <DropdownMenuContent>{entry!.content}</DropdownMenuContent>
            </DropdownMenu>
          </InlineOverlays>
        </CatalogHostContext.Provider>
      </I18nProvider>,
    )
  }
  /** 一行（项本身）的标记：从项的 menuitem 起到它的结束。 */
  const rowOf = (markup: string, name: string): string => {
    const at = markup.indexOf(`>${name}</span>`)
    expect(at, name).toBeGreaterThan(0)
    const start = markup.lastIndexOf('role="menuitem"', at)
    return markup.slice(start, markup.indexOf('</div>', at))
  }

  it('加密工作区里 A 股的组件照样列出来，置灰并写「组件不适用于当前市场」', () => {
    const markup = render('crypto', [])
    const row = rowOf(markup, '涨停梯队')
    expect(row).toContain('aria-disabled="true"')
    expect(row).toContain('data-catalog-off="market"')
    expect(row).toContain('组件不适用于当前市场')
    expect(row).not.toContain('data-catalog-drag')
  })

  it('A 股工作区里同一个组件是能选的，没有原因', () => {
    const row = rowOf(render('cn', []), '涨停梯队')
    expect(row).not.toContain('aria-disabled')
    expect(row).not.toContain('data-catalog-off')
    expect(row).not.toContain('组件不适用于当前市场')
    expect(row).toContain('data-catalog-drag')
  })

  it('单例已经有一份：下单面板置灰并写「已添加此组件」，行尾仍有「已开」可跳过去；图表已开照样能再加', () => {
    const markup = render('all', ['orderTicket', 'chart'])
    const row = rowOf(markup, '下单面板')
    expect(row).toContain('data-catalog-off="singleton"')
    expect(row).toContain('已添加此组件')
    expect(markup).toContain('跳到已开的下单面板')
    expect(rowOf(markup, '图表')).not.toContain('data-catalog-off')
    // 没有已开的下单面板时能选。
    expect(rowOf(render('all', ['chart']), '下单面板')).not.toContain('data-catalog-off')
  })

  it('跨市场的工作区没有不适用的项', () => {
    expect(render('all', [])).not.toContain('data-catalog-off="market"')
  })
})
