// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createViewWindow } from './view-window'

afterEach(() => vi.unstubAllGlobals())

describe('自选小图看得见的行', () => {
  it('面板藏起来（滚动区高 0、行全量成 0）时没有看得见的行；重新显示后恢复', () => {
    let resize = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => (run(), 0))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    let shown = true
    const rows = Array.from({ length: 251 }, (_, i) => ({
      get offsetTop() {
        return shown ? i * 40 : 0
      },
      get offsetHeight() {
        return shown ? 40 : 0
      },
      getAttribute: () => String(i + 1),
    }))
    const body = {
      scrollTop: 0,
      get clientHeight() {
        return shown ? 400 : 0
      },
      addEventListener() {},
      removeEventListener() {},
    }
    const view = createViewWindow(body as unknown as HTMLElement, { children: rows } as unknown as HTMLElement)
    const seen = () => rows.filter((_, i) => view.has(i + 1)).length
    const before = seen()
    expect(before).toBeGreaterThan(0)
    expect(before).toBeLessThan(20)
    shown = false
    resize()
    expect(seen()).toBe(0)
    shown = true
    resize()
    expect(seen()).toBe(before)
  })
})
