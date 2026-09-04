// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Lab } from './lab'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('model lab surface', () => {
  it('renders the backtest dashboard and switches to the component gallery', async () => {
    for (const width of [1440, 390]) {
      window.innerWidth = width
      await act(async () => root.render(<Lab />))

      expect(host.textContent).toContain('回测仪表盘')
      expect(host.textContent).toContain('权益曲线与回撤')
      expect(host.querySelector('[aria-label="选择策略"]')).toBeTruthy()
      expect(host.querySelector('[aria-label="返回终端"]')).toBeTruthy()
    }

    const galleryButton = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .find((button) => button.textContent?.includes('组件库'))
    expect(galleryButton).toBeTruthy()
    await act(async () => galleryButton!.click())
    expect(host.textContent).toContain('指标卡组')
    expect(host.textContent).toContain('成交明细 / 交易列表')
  })
})
