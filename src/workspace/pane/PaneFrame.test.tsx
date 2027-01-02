// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { PanelInstance } from '../../panels/kit/types'
import { PaneFrame, tabLabel, widgetLabel, type PaneFrameActions } from './PaneFrame'

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const noop = () => {}
const closed = () => true
const ALL = { left: true, right: true, up: true, down: true }
const actions: PaneFrameActions = {
  onFocus: noop,
  onChoose: noop,
  onSelectTab: noop,
  onCloseTab: closed,
  onMoveTab: closed,
  onMaximize: noop,
  onClose: closed,
  onRename: noop,
  onReplace: noop,
  onClone: noop,
  onMove: noop,
  onSplit: noop,
  onMerge: noop,
  onOpen: noop,
  onCloseOthers: noop,
  onCloseAll: noop,
  onVerify: noop,
}

function emptyPane(position: number) {
  return renderToStaticMarkup(
    <PaneFrame
      widgets={[]}
      activeWidgetIndex={0}
      position={position}
      catalog={[]}
      focused={false}
      maximized={false}
      canMaximize
      canClose
      canClone
      canMove={ALL}
      canMerge={ALL}
      canOpen
      hasOtherPanes
      actions={actions}
    />,
  )
}

describe('面板标签', () => {
  const widget = (kind: string, symbol: string | null): PanelInstance => ({ ...panel('w'), kind, symbol })
  it('看品种的面板写上品种；账户级的表（仓位、订单……）不写：它们的数据不按品种分', () => {
    expect(widgetLabel(widget('chart', 'SIM1USDT-PERP.SIM'))).toBe('SIM1USDT.P')
    expect(widgetLabel(widget('dom', 'SIM1USDT-PERP.SIM'))).toBe('市场深度 SIM1USDT.P')
    expect(widgetLabel(widget('chart', null))).toBe('图表')
    expect(widgetLabel(widget('positions', 'SIM1USDT-PERP.SIM'))).toBe('仓位')
    expect(widgetLabel(widget('orders', 'SIM1USDT-PERP.SIM'))).toBe('订单')
    expect(widgetLabel(widget('watchlist', 'SIM1USDT-PERP.SIM'))).toBe('自选')
  })
  it('自己改过名的照改的名字', () => {
    expect(widgetLabel({ ...widget('positions', null), title: '我的仓位' })).toBe('我的仓位')
  })
  it('A 股的图表标签写「名字 代码」；别的市场、没有简称、别的面板不变', () => {
    const stock = { venue: 'XSHE', name: '广东鸿图' }
    expect(widgetLabel(widget('chart', '002101.XSHE'), stock)).toBe('广东鸿图 002101')
    expect(tabLabel(widget('chart', '002101.XSHE'), stock)).toBe('广东鸿图 002101')
    expect(widgetLabel(widget('chart', '002101.XSHE'))).toBe('002101')
    expect(widgetLabel(widget('chart', 'SIM1USDT-PERP.SIM'), { venue: 'SIM', name: '模拟' })).toBe('SIM1USDT.P')
    expect(widgetLabel(widget('dom', '002101.XSHE'), stock)).toBe('市场深度 002101')
  })
})

describe('PaneFrame 的无障碍名字', () => {
  // axe landmark-unique：两个空格子都叫「空白区域」时读屏分不出（#5）。
  it('同名格子带上序号，地标名字不重复', () => {
    expect(emptyPane(1)).toContain('aria-label="空白区域（窗格 1）"')
    expect(emptyPane(2)).toContain('aria-label="空白区域（窗格 2）"')
  })

  it('切到英文：窗格名字、引导标题、右键菜单的名字都是英文', async () => {
    try {
      await activateLocale('en')
      const html = emptyPane(2)
      expect(html).toContain('aria-label="Empty area (pane 2)"')
      expect(html).toContain('<h2>Set up your workspace</h2>')
      expect(html).toContain('aria-label="Close"')
      expect(html.replace(/<[^>]*>/g, '')).not.toMatch(/[\u4e00-\u9fff]/)
    } finally {
      await activateLocale('zh-CN')
    }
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

const panel = (id: string, title?: string): PanelInstance => ({
  id,
  kind: 'dom',
  title,
  symbol: null,
  group: null,
  config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
})

function tabbedPane(active: number, maximized = false, toolbar?: ReactNode) {
  return renderToStaticMarkup(
    <PaneFrame
      widgets={[panel('a', '甲'), panel('b', '乙'), panel('c', '丙')]}
      activeWidgetIndex={active}
      toolbar={toolbar}
      position={1}
      catalog={[]}
      focused={false}
      maximized={maximized}
      canMaximize
      canClose
      canClone
      canMove={ALL}
      canMerge={ALL}
      canOpen
      hasOtherPanes
      actions={actions}
    >
      <p>内容</p>
    </PaneFrame>,
  )
}

describe('PaneFrame 的 Tab 条（#22）', () => {
  // #2138：标签跟工具条同一行，不另占一行；底部没有标签条。
  it('标签在头部里，内容区后面没有标签条', () => {
    const html = tabbedPane(1)
    const header = html.match(/<header[^>]*>(.*?)<\/header>/s)?.[1] ?? ''
    expect(header).toContain('role="tablist"')
    expect(html.slice(html.indexOf('</header>'))).not.toContain('role="tablist"')
  })

  // #2357：页签加工具一行放得下就同一行，放不下才两行。服务端渲染与首帧按「放得下」画（一行），量过宽度以后才可能落到第二行
  // （use-stacked-head.ts，两行的样子在 e2e/pane-tab-reorder.spec.ts 里量真实的位置）。
  it('叠了几个面板：先按一行画，页签与工具条都在头部里', () => {
    const html = tabbedPane(1, false, <div>工具条</div>)
    const header = html.match(/<header[^>]*>(.*?)<\/header>/s)?.[1] ?? ''
    expect(header).toContain('role="tablist"')
    expect(header).toContain('工具条')
    // 工具条的外框一直在（两行时靠样式换行，里面的按钮不重建、不丢焦点）；是不是两行看 is-stacked。
    expect(html).not.toContain('is-stacked')
  })

  it('叠了几个面板但面板没有工具条：没有第二行', () => {
    expect(tabbedPane(1)).not.toContain('kc-pane-toolrow')
  })

  it('一个面板：工具条在头部里，没有第二行', () => {
    const html = withPanel(panel('a'), true)
    expect(html.match(/<header[^>]*>(.*?)<\/header>/s)?.[1]).toContain('工具条')
    expect(html).not.toContain('kc-pane-toolrow')
  })

  it('页签的位置与总数按格子里全部页签计（条上可能只画一部分）', () => {
    const html = tabbedPane(1)
    expect(
      [...html.matchAll(/aria-posinset="(\d)" aria-setsize="(\d)"/g)].map((match) => [match[1], match[2]]),
    ).toEqual([
      ['1', '3'],
      ['2', '3'],
      ['3', '3'],
    ])
  })

  it('每个页签带它在格子里的序号；量宽度的影子不进读屏、没有文字', () => {
    const html = tabbedPane(1)
    const triggers = [...html.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map(([tag]) => tag)
    expect(triggers.map((tag) => tag.match(/data-index="(\d)"/)?.[1])).toEqual(['0', '1', '2'])
    expect(html).toContain('data-variant="bare"')
    expect(html).toContain('class="kc-widget-tabs-ghost" aria-hidden="true"')
    expect(html.match(/data-text="[^"]*"/g)).toEqual(['data-text="甲"', 'data-text="乙"', 'data-text="丙"'])
  })

  it('头部没有常驻的「最大化」；最大化以后才出「还原」', () => {
    expect(tabbedPane(1)).not.toContain('aria-label="最大化"')
    expect(tabbedPane(1)).not.toContain('aria-label="还原"')
    expect(tabbedPane(1)).toContain('aria-label="关闭"')
    expect(tabbedPane(1, true)).toContain('aria-label="还原"')
  })

  it('标签上只写面板名，品种不写第二遍（工具条上有）；全名留给悬停提示和读屏', () => {
    const dom: PanelInstance = { ...panel('w'), kind: 'dom', symbol: 'SIM1USDT-PERP.SIM' }
    expect(tabLabel(dom)).toBe('市场深度')
    expect(tabLabel({ ...dom, kind: 'chart' })).toBe('SIM1USDT.P')
    expect(tabLabel({ ...dom, title: '我的盘口' })).toBe('我的盘口')
    const html = renderToStaticMarkup(
      <PaneFrame
        widgets={[dom, panel('b', '乙')]}
        activeWidgetIndex={0}
        position={1}
        catalog={[]}
        focused={false}
        maximized={false}
        canMaximize
        canClose
        canClone
        canMove={ALL}
        canMerge={ALL}
        canOpen
        hasOtherPanes
        actions={actions}
      />,
    )
    expect(html).toContain('aria-label="市场深度 SIM1USDT.P"')
    expect(html).toContain('<span class="kc-widget-tab-label">市场深度</span>')
  })

  // axe aria-required-parent：tab 必须在 tablist 里；nested-interactive：tab 里不能再放按钮。
  it('tablist 里只有 tab，tab 里没有按钮', () => {
    const html = tabbedPane(1)
    const list = html.match(/<div[^>]*role="tablist"[^>]*>(.*?)<\/div>/s)?.[1] ?? ''
    expect(html).toContain('aria-label="格子内的面板"')
    expect(list.match(/role="tab"/g)).toHaveLength(3)
    expect(list.match(/<button/g)).toHaveLength(3)
    expect(list).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*<button/s)
    expect(list).toContain('class="kc-widget-tab-close" aria-hidden="true"')
  })

  it('只有当前标签可聚焦、被选中，面板内容是它的 tabpanel', () => {
    const html = tabbedPane(1)
    const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map(([tag]) => tag)
    expect(tabs.map((tag) => /aria-selected="true"/.test(tag))).toEqual([false, true, false])
    expect(tabs.map((tag) => tag.match(/tabindex="(-?\d)"/)?.[1])).toEqual(['-1', '0', '-1'])
    const activeId = tabs[1].match(/ id="([^"]+)"/)?.[1]
    const panelId = tabs[1].match(/aria-controls="([^"]+)"/)?.[1]
    const panel = html.match(/<div[^>]*role="tabpanel"[^>]*>/)?.[0]
    expect(panel).toContain(`id="${panelId}"`)
    expect(panel).toContain(`aria-labelledby="${activeId}"`)
    expect(panel).toContain('data-slot="tabs-content"')
    expect(panel).toContain('data-state="active"')
    expect(new Set(tabs.map((tag) => tag.match(/aria-controls="([^"]+)"/)?.[1])).size).toBe(3)
  })

  it('只有一个面板时没有 Tab 条，内容也不是 tabpanel', () => {
    const html = renderToStaticMarkup(
      <PaneFrame
        widgets={[panel('a', '甲')]}
        activeWidgetIndex={0}
        position={1}
        catalog={[]}
        focused={false}
        maximized={false}
        canMaximize
        canClose
        canClone
        canMove={ALL}
        canMerge={ALL}
        canOpen
        hasOtherPanes
        actions={actions}
      >
        <p>内容</p>
      </PaneFrame>,
    )
    expect(html).not.toContain('role="tablist"')
    expect(html).not.toContain('role="tabpanel"')
  })
})

const withPanel = (widget: PanelInstance, toolbar?: boolean, showsOwnTitle?: boolean) =>
  renderToStaticMarkup(
    <PaneFrame
      widgets={[widget]}
      activeWidgetIndex={0}
      position={1}
      toolbar={toolbar ? <div>工具条</div> : undefined}
      showsOwnTitle={showsOwnTitle}
      catalog={[]}
      focused={false}
      maximized={false}
      canMaximize
      canClose
      canClone
      canMove={ALL}
      canMerge={ALL}
      canOpen
      hasOtherPanes
      actions={actions}
    >
      <p>内容</p>
    </PaneFrame>,
  )

describe('PaneFrame 的二级标题（#27）', () => {
  // axe heading-order：空态的 h3 要有上级 h2。
  it('工具条自己写着标题（图表的品种条、自选的列表）时标题看不见，但还在', () => {
    expect(withPanel(panel('a'), true, true)).toContain('<h2 class="kc-visually-hidden">市场深度</h2>')
  })

  // #2281：订单、仓位这类工具条上认不出是谁的面板，单独成格时名字写在头部。
  it('单面板、工具条上没有它自己的标题：名字可见', () => {
    const html = withPanel(panel('a'), true)
    expect(html).toContain('<h2 class="kc-pane-title">市场深度</h2>')
    expect(html).not.toContain('kc-visually-hidden')
  })

  it('叠了几个面板时名字照旧写在标签上，标题只给读屏', () => {
    expect(tabbedPane(0)).toContain('<h2 class="kc-visually-hidden">甲</h2>')
  })

  it('没工具条、或改过名时照常显示', () => {
    expect(withPanel(panel('a'))).toContain('<h2 class="kc-pane-title">市场深度</h2>')
    expect(withPanel(panel('a', '我的盘口'), true)).toContain('<h2 class="kc-pane-title">我的盘口</h2>')
  })
})
