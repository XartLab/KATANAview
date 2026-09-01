// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TerminalPanelHeader, TerminalPanelTabs } from './terminal-panel-header'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('TerminalPanelHeader', () => {
  it('keeps title, instrument, status, slots, and close action in one accessible header', () => {
    const onClose = () => undefined
    act(() =>
      root.render(
        <TerminalPanelHeader
          icon="candlestick_chart"
          title="K线图表"
          metadata={<span>AAPL</span>}
          status={<span>LIVE · SINA</span>}
          hint="5m"
          headerSlot={<span>GROUP A</span>}
          headerExtra={<button type="button">设置</button>}
          onClose={onClose}
        />,
      ),
    )

    const header = container.querySelector('header')
    expect(header?.className).toContain('panel-header')
    expect(header?.querySelector('h2')?.textContent).toBe('K线图表')
    expect(header?.textContent).toContain('AAPL')
    expect(header?.textContent).toContain('LIVE · SINA')
    expect(header?.textContent).toContain('GROUP A')
    expect(header?.querySelector('button[aria-label="关闭面板"]')).not.toBeNull()
  })

  it('renders tab content through the same internal header layer', () => {
    act(() =>
      root.render(
        <TerminalPanelHeader
          icon="grid_view"
          title="市场"
          tabs={
            <TerminalPanelTabs>
              <button role="tab" aria-selected="true">自选股</button>
            </TerminalPanelTabs>
          }
        />,
      ),
    )

    expect(container.querySelector('.panel-header-tabs .pc-tabbar')?.getAttribute('role')).toBe('tablist')
    expect(container.querySelector('[role="tab"]')?.textContent).toBe('自选股')
  })
})
