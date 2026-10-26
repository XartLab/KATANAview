// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { setDisplayZone } from '../time/current'
import { PanelBoundary } from './PanelBoundary'

// 一格坏了只坏一格（决策记录 0037）。单测环境没有 DOM，React 的错误边界在服务端渲染里不工作，所以这里手动走错误边界的生命周期：
// getDerivedStateFromError 给出状态，再渲染这个状态；「拷下最后的画面」那一步要真 DOM，由 e2e/panel-stale-on-error.spec.ts 在浏览器里验。

const render = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const AT = Date.UTC(2026, 9, 8, 14, 32)
const frozen = {
  html: '<p class="last-view">最后一次的画面</p>',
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
  setDisplayZone('utc')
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
    expect(html).toContain('<p class="last-view">最后一次的画面</p>')
    expect(html).toContain('停在 14:32 · 读不出这根柱')
    expect(html).toContain('重新加载')
    expect(html).not.toContain('这个面板出错了')
  })

  it('停在的时刻按全局显示时区写', () => {
    setDisplayZone('Asia/Shanghai')
    expect(caught(new Error('x'), true)).toContain('停在 22:32 · x')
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
    await activateLocale('en')
    const html = caught(new Error('x'), true)
    expect(html).toContain('Stopped at 14:32 · x')
    expect(html).toContain('Reload')
  })
})
