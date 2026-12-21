// SPDX-License-Identifier: AGPL-3.0-only
import { lazy, type ComponentType } from 'react'
import type { PanelContext, PanelDialogProps } from './types'

/** 面板主体按需加载：第一次放出这个面板才取它的代码，首屏不带。默认首屏用到的面板（图表、自选、盘口梯、订单、仓位、品种详情、账户）不用它。 */
export function lazyBody<K extends string>(
  load: () => Promise<Record<K, ComponentType<{ ctx: PanelContext }>>>,
  name: K,
): ComponentType<{ ctx: PanelContext }> {
  return lazy(async () => {
    const module = await load()
    const component: ComponentType<{ ctx: PanelContext }> = module[name]
    return { default: component }
  })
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
