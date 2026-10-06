import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { PanelInstance } from '../panels/kit/types'
import { PaneFrame, type PaneFrameActions } from './PaneFrame'

const noop = () => {}
const actions: PaneFrameActions = {
  onFocus: noop, onChoose: noop, onSelectTab: noop, onCloseTab: noop, onMaximize: noop, onClose: noop,
  onRename: noop, onReplace: noop, onClone: noop, onOpen: noop, onCloseOthers: noop, onCloseAll: noop,
}

function emptyPane(position: number) {
  return renderToStaticMarkup(<PaneFrame widgets={[]} activeWidgetIndex={0} position={position} catalog={[]} focused={false}
    maximized={false} canMaximize canClose canClone canOpen hasOtherPanes actions={actions} />)
}

describe('PaneFrame 的无障碍名字', () => {
  // axe landmark-unique：两个空格子都叫「空白区域」时读屏分不出（#5）。
  it('同名格子带上序号，地标名字不重复', () => {
    expect(emptyPane(1)).toContain('aria-label="空白区域（窗格 1）"')
    expect(emptyPane(2)).toContain('aria-label="空白区域（窗格 2）"')
  })

  // axe heading-order：页面一级标题之下，空格子的引导标题接二级，不跳级。
  it('空格子的引导标题是二级标题', () => {
    expect(emptyPane(1)).toContain('<h2>设置您的工作区</h2>')
  })

  // axe aria-prohibited-attr：没有角色的 header 不许带 aria-label。
  it('格子头不带 aria-label', () => {
    expect(emptyPane(1)).not.toMatch(/<header[^>]*aria-label=/)
  })
})

const panel = (id: string, title: string): PanelInstance => ({ id, kind: 'dom', title, symbol: null, group: null, config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null } })

function tabbedPane(active: number) {
  return renderToStaticMarkup(<PaneFrame widgets={[panel('a', '甲'), panel('b', '乙'), panel('c', '丙')]} activeWidgetIndex={active} position={1}
    catalog={[]} focused={false} maximized={false} canMaximize canClose canClone canOpen hasOtherPanes actions={actions}><p>内容</p></PaneFrame>)
}

describe('PaneFrame 的 Tab 条（#22）', () => {
  // axe aria-required-parent：tab 必须在 tablist 里；nested-interactive：tab 里不能再放按钮。
  it('tablist 里只有 tab，tab 里没有按钮', () => {
    const html = tabbedPane(1)
    const list = html.match(/<div role="tablist"[^>]*>(.*?)<\/div><\/section>/s)?.[1] ?? ''
    expect(html).toContain('<div role="tablist" class="kc-widget-tabs" aria-label="格子内的面板">')
    expect(list.match(/role="tab"/g)).toHaveLength(3)
    expect(list).not.toContain('<button')
    expect(list).toContain('class="kc-widget-tab-close" aria-hidden="true"')
  })

  it('只有当前标签可聚焦、被选中，面板内容是它的 tabpanel', () => {
    const html = tabbedPane(1)
    const tabs = [...html.matchAll(/<div[^>]*role="tab"[^>]*>/g)].map(([tag]) => tag)
    expect(tabs.map((tag) => /aria-selected="true"/.test(tag))).toEqual([false, true, false])
    expect(tabs.map((tag) => tag.match(/tabindex="(-?\d)"/)?.[1])).toEqual(['-1', '0', '-1'])
    const activeId = tabs[1].match(/ id="([^"]+)"/)?.[1]
    const panelId = tabs[1].match(/aria-controls="([^"]+)"/)?.[1]
    expect(html).toContain(`role="tabpanel" id="${panelId}" aria-labelledby="${activeId}"`)
  })

  it('只有一个面板时没有 Tab 条，内容也不是 tabpanel', () => {
    const html = renderToStaticMarkup(<PaneFrame widgets={[panel('a', '甲')]} activeWidgetIndex={0} position={1} catalog={[]} focused={false}
      maximized={false} canMaximize canClose canClone canOpen hasOtherPanes actions={actions}><p>内容</p></PaneFrame>)
    expect(html).not.toContain('role="tablist"')
    expect(html).not.toContain('role="tabpanel"')
  })
})
