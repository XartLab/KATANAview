// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, InlineOverlays } from '@katana-ui/react'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { CATALOG } from './catalog'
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
