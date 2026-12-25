// SPDX-License-Identifier: AGPL-3.0-only
import { createElement, lazy, type ComponentType } from 'react'
import type { PanelContext, PanelDialogProps } from './types'

type Body = ComponentType<{ ctx: PanelContext }>
const loaders = new WeakMap<Body, () => Promise<{ default: Body }>>()

/** 预取只下载模块，不挂面板、不订阅行情。失败时让真正打开面板的那次重试。 */
export function preloadBody(body: Body) {
  return loaders
    .get(body)?.()
    .catch(() => undefined)
}

export function lazyBody<K extends string>(load: () => Promise<Record<K, Body>>, name: K): Body {
  let pending: Promise<{ default: Body }> | undefined
  let loaded: Body | undefined
  const resolve = () => {
    pending ??= load()
      .then((module) => {
        loaded = module[name]
        return { default: loaded }
      })
      .catch((error: unknown) => {
        pending = undefined
        throw error
      })
    return pending
  }
  const Lazy = lazy(resolve)
  // 面板宿主持有同一个入口。预取已完成时，第一次渲染就能显示内容。
  const DeferredBody: Body = (props) => createElement(loaded ?? Lazy, props)
  loaders.set(DeferredBody, resolve)
  return DeferredBody
}

/** 面板的对话框按需加载：第一次打开才取代码（宿主见 deferred 才挂它，渲染处有 Suspense，没加载好之前什么也不画）。 */
export function lazyDialog<K extends string>(
  load: () => Promise<Record<K, ComponentType<PanelDialogProps>>>,
  name: K,
): ComponentType<PanelDialogProps> {
  const Dialog = lazy(async () => {
    const module = await load()
    const component: ComponentType<PanelDialogProps> = module[name]
    return { default: component }
  })
  // deferred：宿主等到第一次要打开才挂上它（lazy 组件一渲染就会取代码，不管 open）。
  return Object.assign(Dialog, { deferred: true as const })
}
