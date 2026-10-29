// SPDX-License-Identifier: AGPL-3.0-only
import { builtInToolSettings } from '../analysis/tools'
import type { CatalogItem } from './catalog'
import type { Settings } from './kit/types'

// 从 catalog.ts 拆出来：catalog 被工作区模型引入，而工作区模型会被浏览器测试在 Node 里直接加载；
// 内置工具的定义里有 Lingui 宏（economic-calendar.ts），Node 里不展开，所以 catalog 不能依赖 analysis/tools（#1333）。

/** 选中目录里一项时新面板的初始设置：内置分析工具入口换成那份工具（清掉默认模板带来的定义与参数），其余没有。 */
export const catalogSettings = (item: CatalogItem): Settings | undefined =>
  item.tool ? builtInToolSettings(item.tool) : undefined
