// drawing-toolbar.test.tsx —— Phase 4.1 绘图工具共享工具栏冒烟测试（jsdom）。
// 纯受控组件：工具状态与数据归宿主面板管，本文件只验证按钮→回调的真实接线
// （选择/切换/退出/清除/导出/导入 JSON 文件），引擎状态机由 engine.drawing.test.ts
// 覆盖、数据校验由 drawing-model.test.ts 覆盖，本层只补 React 接线这一空档。
// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrawingsToolbar } from './drawing-toolbar'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

function render(props: Partial<Parameters<typeof DrawingsToolbar>[0]> = {}) {
  const defaults: Parameters<typeof DrawingsToolbar>[0] = {
    activeTool: null,
    onSelectTool: vi.fn(),
    onClear: vi.fn(),
    onExport: vi.fn(),
    onImportText: vi.fn(),
    ...props,
  }
  return defaults
}

describe('DrawingsToolbar', () => {
  it('渲染 4 个工具按钮 + 清除/导出/导入；无激活工具时不渲染退出按钮', async () => {
    const p = render()
    await act(async () => root.render(<DrawingsToolbar {...p} />))
    expect(container.querySelector('[aria-label="标记"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="趋势线"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="水平线"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="执行箭头"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="清除绘图"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="导出 JSON"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="导入 JSON"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="退出绘图"]')).toBeNull()
  })

  it('点击工具 → onSelectTool(type)；再次点击同一工具 → onSelectTool(null)（切换关闭）', async () => {
    const p = render()
    await act(async () => root.render(<DrawingsToolbar {...p} />))
    const trend = container.querySelector('[aria-label="趋势线"]') as HTMLButtonElement
    await act(async () => trend.click())
    expect(p.onSelectTool).toHaveBeenCalledWith('trendline')
    // 重新挂载使 activeTool 生效（受控组件由宿主驱动）
    await act(async () =>
      root.render(<DrawingsToolbar {...p} activeTool="trendline" />),
    )
    const again = container.querySelector('[aria-label="趋势线"]') as HTMLButtonElement
    await act(async () => again.click())
    expect(p.onSelectTool).toHaveBeenLastCalledWith(null)
  })

  it('激活工具时渲染退出按钮，点击退出 → onSelectTool(null)', async () => {
    const p = render()
    await act(async () => root.render(<DrawingsToolbar {...p} activeTool="marker" />))
    expect(container.querySelector('[aria-label="退出绘图"]')).not.toBeNull()
    await act(async () => (container.querySelector('[aria-label="退出绘图"]') as HTMLButtonElement).click())
    expect(p.onSelectTool).toHaveBeenCalledWith(null)
  })

  it('清除/导出按钮触发对应回调', async () => {
    const p = render()
    await act(async () => root.render(<DrawingsToolbar {...p} />))
    await act(async () => (container.querySelector('[aria-label="清除绘图"]') as HTMLButtonElement).click())
    expect(p.onClear).toHaveBeenCalledTimes(1)
    await act(async () => (container.querySelector('[aria-label="导出 JSON"]') as HTMLButtonElement).click())
    expect(p.onExport).toHaveBeenCalledTimes(1)
  })

  it('导入：选择 JSON 文件 → onImportText 收到文件文本', async () => {
    const p = render()
    await act(async () => root.render(<DrawingsToolbar {...p} />))
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input).not.toBeNull()
    const fileContent = '{"schemaVersion":1,"drawings":[]}'
    const fakeFile = { name: 'drawings.json', text: () => Promise.resolve(fileContent) }
    Object.defineProperty(input, 'files', { value: [fakeFile], configurable: true })
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
      // file.text().then(onImportText) 在微任务里执行——flush 两拍
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(p.onImportText).toHaveBeenCalledWith(fileContent)
  })

  it('disabled 时所有按钮禁用', async () => {
    const p = render()
    await act(async () => root.render(<DrawingsToolbar {...p} disabled />))
    const buttons = container.querySelectorAll('button')
    expect(buttons.length).toBeGreaterThan(0)
    for (const btn of buttons) expect((btn as HTMLButtonElement).disabled).toBe(true)
  })
})
