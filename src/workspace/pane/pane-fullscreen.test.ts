// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { togglePaneFullscreen } from './pane-fullscreen'

// 一个假的 document：记着全屏元素与 fullscreenchange 的监听，requestFullscreen 可以设成被拒绝。
function fakeDoc(allow = true) {
  const listeners = new Set<() => void>()
  const doc = {
    fullscreenElement: null as Element | null,
    exitFullscreen: async () => {
      doc.fullscreenElement = null
      for (const listener of listeners) listener()
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    documentElement: {
      requestFullscreen: async () => {
        if (!allow) throw new Error('denied')
        doc.fullscreenElement = {} as Element
        for (const listener of listeners) listener()
      },
    },
  }
  return doc as unknown as Parameters<typeof togglePaneFullscreen>[1] & { fullscreenElement: Element | null }
}

function fakePane(maximized = false, canMaximize = true) {
  const state = { maximized, toggles: 0 }
  const pane = {
    maximized: () => state.maximized,
    canMaximize,
    toggleMaximize: () => {
      state.maximized = !state.maximized
      state.toggles++
    },
  }
  return { state, pane }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('一格全屏', () => {
  it('进全屏：先把这一格最大化；退出时还原回去', async () => {
    const doc = fakeDoc()
    const { state, pane } = fakePane()
    togglePaneFullscreen(pane, doc)
    await settle()
    expect(doc.fullscreenElement).not.toBeNull()
    expect(state.maximized).toBe(true)
    togglePaneFullscreen(pane, doc)
    await settle()
    expect(doc.fullscreenElement).toBeNull()
    expect(state.maximized).toBe(false)
  })

  it('本来就最大化着：退出全屏以后还是最大化，不替用户还原', async () => {
    const doc = fakeDoc()
    const { state, pane } = fakePane(true)
    togglePaneFullscreen(pane, doc)
    await settle()
    togglePaneFullscreen(pane, doc)
    await settle()
    expect(state.maximized).toBe(true)
    expect(state.toggles).toBe(0)
  })

  it('全屏里用户自己点了「还原」：退出时不再把它翻回最大化', async () => {
    const doc = fakeDoc()
    const { state, pane } = fakePane()
    togglePaneFullscreen(pane, doc)
    await settle()
    pane.toggleMaximize()
    togglePaneFullscreen(pane, doc)
    await settle()
    expect(state.maximized).toBe(false)
  })

  it('浏览器不给全屏：刚才的最大化退回去', async () => {
    const doc = fakeDoc(false)
    const { state, pane } = fakePane()
    togglePaneFullscreen(pane, doc)
    await settle()
    expect(doc.fullscreenElement).toBeNull()
    expect(state.maximized).toBe(false)
  })

  it('只有一格（不能最大化）：照样进全屏，不碰最大化', async () => {
    const doc = fakeDoc()
    const { state, pane } = fakePane(false, false)
    togglePaneFullscreen(pane, doc)
    await settle()
    expect(doc.fullscreenElement).not.toBeNull()
    expect(state.toggles).toBe(0)
  })
})
