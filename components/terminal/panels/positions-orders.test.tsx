// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PositionsOrdersPanel } from './positions-orders'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

/** 让 effect + subscribePaperBroker 同步回调之后的微任务全部跑完再断言 DOM。 */
function flush() {
  return act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('PositionsOrdersPanel (DataTable migration, D-002 trade lock)', () => {
  it('renders the four trade tabs and the PAPER safety banner', async () => {
    await act(async () => root.render(<PositionsOrdersPanel />))

    // 必须显示的纸面交易锁标记（D-002）
    expect(host.textContent).toContain('PAPER 模拟盘')
    expect(host.textContent).toContain('AI Execution Forbidden')
    expect(host.textContent).toContain('持仓')
    expect(host.textContent).toContain('挂单')
    expect(host.textContent).toContain('成交')
    expect(host.textContent).toContain('账户')
  })

  it('positions tab renders rows from the deterministic PAPER fixture', async () => {
    await act(async () => root.render(<PositionsOrdersPanel />))
    await flush()
    const rows = host.querySelectorAll('tbody tr')
    expect(rows.length).toBeGreaterThan(0)
  })

  it('row click / keyboard activation MUST NOT trigger any trade side effect (D-002)', async () => {
    // D-002 守护：DataTable 在 onRowActivate 缺省时，click/Enter/Space 都不触发任何业务回调；
    // DOM 上 React 总会附 onClick / onKeyDown wrapper（用于 roving focus 锚点），但业务侧
    // 没有 onRowActivate 引用，所以不会有任何 trade side effect。
    // 外部可观察证据：onClose（panel chrome 唯一合法的外部入口）不被行点击调用。
    const onClose = vi.fn()
    await act(async () => root.render(<PositionsOrdersPanel onClose={onClose} />))
    await flush()
    const rows = host.querySelectorAll('tbody tr')
    expect(rows.length).toBeGreaterThan(0)
    // 模拟点击 + Enter / Space：完全不触发 onClose（也不会下单 / 平仓）
    await act(async () => (rows[0] as HTMLElement).click())
    await act(async () => {
      ;(rows[0] as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await act(async () => {
      ;(rows[0] as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    })
    // 没有任何外部 onClose 被行点击触发（D-002 路径整体封闭）
    expect(onClose).not.toHaveBeenCalled()
    // 行数稳定（没有触发任何卸载/重渲染破坏）
    expect(host.querySelectorAll('tbody tr').length).toBe(rows.length)
  })
})
