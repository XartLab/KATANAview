// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { lazyBody, preloadBody } from './lazy-body'
import type { PanelContext } from './types'

const ctx = {} as PanelContext

describe('工作区预取', () => {
  it('指针、焦点和路由复用一次加载，不挂载组件，返回页签时同步取到实现', async () => {
    const Component = vi.fn(() => '订单簿')
    const load = vi.fn(async () => ({ Component }))
    const body = lazyBody(load, 'Component')
    expect(load).not.toHaveBeenCalled()
    await Promise.all([preloadBody(body), preloadBody(body), preloadBody(body)])
    await preloadBody(body)
    expect(load).toHaveBeenCalledOnce()
    expect(Component).not.toHaveBeenCalled()
    expect(renderToStaticMarkup(createElement(body, { ctx }))).toBe('订单簿')
  })

  it('第一次预取失败不污染下一次打开，普通组件保持原引用', async () => {
    const Component = () => '回测'
    const load = vi.fn(async () => ({ Component })).mockRejectedValueOnce(new Error('offline'))
    const body = lazyBody(load, 'Component')
    await preloadBody(body)
    expect(load).toHaveBeenCalledOnce()
    await preloadBody(body)
    expect(load).toHaveBeenCalledTimes(2)
    expect(renderToStaticMarkup(createElement(body, { ctx }))).toBe('回测')
    expect(preloadBody(Component)).toBeUndefined()
  })
})
