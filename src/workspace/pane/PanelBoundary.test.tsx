// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { setDisplayZone } from '../../time/current'
import { freezeNodes, mountFrozen, PanelBoundary } from './PanelBoundary'

// 一格坏了只坏一格（决策记录 0037）。单测环境没有 DOM，React 的错误边界在服务端渲染里不工作，所以这里手动走错误边界的生命周期：
// getDerivedStateFromError 给出状态，再渲染这个状态；「拷下最后的画面」那一步要真 DOM，由 e2e/panel-stale-on-error.spec.ts 在浏览器里验。

const render = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const AT = Date.UTC(2026, 9, 8, 14, 32)
const frozen = {
  nodes: [{ nodeName: 'P' } as unknown as Node],
  display: 'flex',
  direction: 'column',
  at: AT,
}

/** 面板主体渲染时抛了错、边界接住以后的样子。 */
function caught(error: Error, withFrozen: boolean) {
  const boundary = new PanelBoundary({ resetKey: 1, children: <p>好画面</p> })
  boundary.state = {
    ...boundary.state,
    ...PanelBoundary.getDerivedStateFromError(error),
    ...(withFrozen ? { frozen } : {}),
  }
  return render(boundary.render())
}

afterEach(async () => {
  setDisplayZone('local')
  await activateLocale('zh-CN')
})

describe('面板错误边界', () => {
  it('没出错：原样渲染子树', () => {
    const boundary = new PanelBoundary({ resetKey: 1, children: <p>好画面</p> })
    expect(render(boundary.render())).toContain('<p>好画面</p>')
  })

  it('渲染时抛错、有最后一次的画面：画面还在，顶上写停在什么时候和原因，不是空白', () => {
    setDisplayZone('utc')
    const html = caught(new Error('读不出这根柱'), true)
    expect(html).toContain('class="kc-stale-frame"')
    expect(html).toContain('停在 14:32 · 读不出这根柱')
    expect(html).toContain('重新加载')
    expect(html).not.toContain('这个面板出错了')
  })

  it('停在的时刻按全局显示时区写', () => {
    setDisplayZone('Asia/Shanghai')
    expect(caught(new Error('x'), true)).toContain('停在 22:32 · x')
  })

  it('冻结画面是拷出来的节点，不经 HTML 字符串（防 mutation XSS）', () => {
    const a = { nodeName: 'A' }
    const b = { nodeName: 'B' }
    const copy = { querySelectorAll: () => [], childNodes: [a, b] }
    const host = {
      querySelectorAll: () => [],
      cloneNode: (deep: boolean) => (deep ? copy : null),
    } as unknown as HTMLElement
    const nodes = freezeNodes(host)
    expect(nodes).toHaveLength(2)
    expect(nodes[0]).toBe(a)
    expect(nodes[1]).toBe(b)
    // 摆上去的就是这几个节点本身（replaceChildren），服务端渲染出的框里没有任何内容字符串。
    const placed: unknown[][] = []
    mountFrozen({ replaceChildren: (...n: unknown[]) => void placed.push(n) }, nodes)
    expect(placed).toHaveLength(1)
    expect(placed[0][0]).toBe(a)
    expect(placed[0][1]).toBe(b)
    const html = caught(new Error('x'), true)
    expect(html).toMatch(/<div class="kc-stale-frame"[^>]*><\/div>/)
    expect(html).not.toContain('dangerouslySetInnerHTML')
  })

  it('停在的说明条在冻结画面上方，不盖住画面', () => {
    const html = caught(new Error('x'), true)
    expect(html.indexOf('kc-stale-note')).toBeLessThan(html.indexOf('kc-stale-frame'))
  })

  it('停的时刻跟着子树最后一次真的变动，不是边界自己的提交时刻', () => {
    class FakeObserver {
      static last: FakeObserver
      pending = 0
      readonly callback: () => void
      constructor(callback: () => void) {
        this.callback = callback
        FakeObserver.last = this
      }
      observe() {}
      disconnect() {}
      takeRecords() {
        const records = new Array<unknown>(this.pending)
        this.pending = 0
        return records
      }
    }
    vi.stubGlobal('MutationObserver', FakeObserver)
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000)
      const boundary = new PanelBoundary({ resetKey: 1, children: null })
      const copy = { querySelectorAll: () => [], childNodes: [] }
      const host = {
        firstElementChild: {},
        parentElement: null,
        querySelectorAll: () => [],
        cloneNode: () => copy,
      } as unknown as HTMLDivElement
      ;(boundary as unknown as { setHost: (el: HTMLDivElement) => void }).setHost(host)
      // 子树自己更新（边界没有重新渲染）：观察器回调记下时刻。
      vi.setSystemTime(5_000)
      FakeObserver.last.callback()
      // 出错那一刻前刚有、回调还没跑的变动：取快照时算上。
      vi.setSystemTime(9_000)
      FakeObserver.last.pending = 1
      boundary.state = { ...boundary.state, error: new Error('x') }
      const snapshot = boundary.getSnapshotBeforeUpdate(
        { resetKey: 1, children: null },
        { ...boundary.state, error: null },
      )
      expect(snapshot?.at).toBe(9_000)
      vi.setSystemTime(12_000)
      expect(
        boundary.getSnapshotBeforeUpdate({ resetKey: 1, children: null }, { ...boundary.state, error: null })?.at,
      ).toBe(9_000)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('最后的画面是不能点、不读屏的拷贝', () => {
    const html = caught(new Error('x'), true)
    expect(html).toMatch(/class="kc-stale-frame"[^>]*aria-hidden="true"/)
    expect(html).toContain('inert')
  })

  it('第一次渲染就出错、没有好画面可留：退回「这个面板出错了」', () => {
    const html = caught(new Error('一开始就坏'), false)
    expect(html).toContain('这个面板出错了')
    expect(html).toContain('一开始就坏')
    expect(html).not.toContain('停在')
  })

  it('面板实例换了（resetKey）就清掉错误和旧画面，再试一次', () => {
    const boundary = new PanelBoundary({ resetKey: 1, children: null })
    const state = { ...boundary.state, ...PanelBoundary.getDerivedStateFromError(new Error('x')), frozen }
    expect(PanelBoundary.getDerivedStateFromProps({ resetKey: 1, children: null }, state)).toBeNull()
    expect(PanelBoundary.getDerivedStateFromProps({ resetKey: 2, children: null }, state)).toEqual({
      error: null,
      frozen: null,
      resetKey: 2,
    })
  })

  it('英文界面写英文', async () => {
    setDisplayZone('utc')
    await activateLocale('en')
    const html = caught(new Error('x'), true)
    expect(html).toContain('Stopped at 14:32 · x')
    expect(html).toContain('Reload')
  })
})
