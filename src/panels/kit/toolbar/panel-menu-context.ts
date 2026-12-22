// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'
import type { MenuEntry } from '../types'

// 面板菜单（⋮ 与格子标题右键）的项只定义一处（panels/panel-menu.tsx），由格子外壳算好，经这条上下文交给头部的工具条。
// 工具条不依赖外壳：没有外壳（组件测试台）时是空菜单。

export const PanelMenuContext = createContext<readonly MenuEntry[]>([])

export const usePanelMenu = () => useContext(PanelMenuContext)
