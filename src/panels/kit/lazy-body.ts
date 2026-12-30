// SPDX-License-Identifier: AGPL-3.0-only
import { createElement, lazy, Suspense, useState, type ComponentType } from 'react'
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
  // 每个面板打开时选定一个，之后不换：Lazy 和 loaded 是两个组件类型，中途换掉，React 会拆了重建，填到一半的内容全丢。
  const DeferredBody: Body = (props) => {
    const [Shown] = useState<Body>(() => loaded ?? (Lazy as Body))
    return createElement(Shown, props)
  }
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

/**
 * 外壳浮层按需加载：第一次要打开（when）时才取代码并挂上，之后一直挂着，内部状态与退场动效照旧。
 * 静态引用它们会进首屏（scripts/check-first-screen.mjs）。preload 给空闲时预取，第一次打开不用等。
 */
export function onDemand<P extends object>(load: () => Promise<ComponentType<P>>) {
  let pending: Promise<{ default: ComponentType<P> }> | undefined
  let loaded: ComponentType<P> | undefined
  const resolve = () => {
    pending ??= load()
      .then((component) => {
        loaded = component
        return { default: component }
      })
      .catch((error: unknown) => {
        pending = undefined
        throw error
      })
    return pending
  }
  const Lazy = lazy(resolve) as unknown as ComponentType<P>
  function OnDemand({ when, ...props }: P & { when: boolean }) {
    const [seen, setSeen] = useState(false)
    if (when && !seen) setSeen(true)
    // 同 lazyBody：预取完了第一次打开就同步画出来（紧跟着的按键不丢）；挂上时选定一个，之后不换。
    const [picked, setPicked] = useState<{ Shown: ComponentType<P> } | null>(null)
    if (!seen && !when) return null
    const Shown = picked?.Shown ?? loaded ?? Lazy
    if (!picked) setPicked({ Shown })
    return createElement(Suspense, { fallback: null }, createElement(Shown, props as unknown as P))
  }
  return Object.assign(OnDemand, { preload: () => resolve().catch(() => undefined) })
}
