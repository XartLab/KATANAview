// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '../../workspace/model'
import { createConsoleController } from '../../workspace/store'
import { DockSync } from './DockSync'

// 服务端渲染时展开弹层，记录每个关闭按钮绑定的定位操作。
const locate = vi.hoisted(() => vi.fn())
vi.mock(import('@katana-ui/react'), async (original) => {
  const ui = await original()
  return {
    ...ui,
    PopoverContent: (props) => <ui.PopoverContent {...props} forceMount />,
    PopoverClose: (props) => {
      locate(props.onClick)
      return <ui.PopoverClose {...props} />
    },
  }
})

beforeAll(() => activateLocale('zh-CN'))

function setup() {
  locate.mockClear()
  const controller = createConsoleController({
    getItem: (key) => (key === WORKSPACE_STORAGE_KEY ? serializeWorkspaceState(emptyWorkspaceState()) : null),
    setItem: () => {},
  })
  const ws = controller.activeWorkspace().id
  controller.addWidget(ws, 'p1', 'help')
  const first = controller.addWidget(ws, 'p1', 'chart')!
  const second = controller.addWidget(ws, 'p1', 'chart')!
  controller.addWidget(ws, 'p2', 'orderBook')
  controller.panelAction(first, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })
  controller.panelAction(first, { type: 'group', group: 'A' })
  controller.panelAction(second, { type: 'symbol', symbol: 'BTCUSDT.OKX' })
  controller.panelAction(second, { type: 'group', group: 'B' })
  controller.selectWidgetTab(ws, 'p1', 2)
  const render = () =>
    renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <DockSync controller={controller} ws={ws} />
      </I18nProvider>,
    )
  return { controller, ws, render }
}

describe('联动菜单', () => {
  it('同格同名图表显示原页码、完整品种与当前页，组别预览与价格轴区分场所', () => {
    const { render } = setup()
    const html = render()
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('A BTCUSDT.BINANCE')
    expect(text).toContain('B BTCUSDT.OKX')
    expect(text).toContain('1.2 · 图表BTCUSDT.BINANCE')
    expect(text).toContain('1.3 · 图表BTCUSDT.OKX当前')
    expect(text).toContain('未选品种')
    expect(html).toContain('aria-label="1.2 · 图表 BTCUSDT.BINANCE 价格轴"')
    expect(html).toContain('aria-label="1.3 · 图表 BTCUSDT.OKX 价格轴"')
    expect(html.match(/aria-current="true"/g)).toHaveLength(1)
  })

  it('从另一格最大化状态直达指定页签，不改面板和分组', () => {
    const { controller, ws, render } = setup()
    controller.maximizePane(ws, 'p2')
    const before = controller.activeWorkspace().layout.panes
    render()
    expect(locate).toHaveBeenCalledTimes(3)
    locate.mock.calls[0][0]()
    const layout = controller.activeWorkspace().layout
    expect(layout.maximizedPaneId).toBeNull()
    expect(layout.focusedPaneId).toBe('p1')
    expect(layout.panes[0].activeWidgetIndex).toBe(1)
    expect(layout.panes.map((pane) => pane.widgets)).toEqual(before.map((pane) => pane.widgets))
  })
})
