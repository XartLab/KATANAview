// SPDX-License-Identifier: AGPL-3.0-only
import { lazy, type ComponentType } from 'react'
import type { PanelContext } from './types'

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
