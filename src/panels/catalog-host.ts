// SPDX-License-Identifier: AGPL-3.0-only
import { createStore, useSelector } from '@tanstack/react-store'
import { createContext, useContext } from 'react'
import type { CatalogItem, MarketScope } from './catalog'
import type { OpenPanel } from './catalog-view'

// 面板目录（CatalogItems）要知道的工作区现状（#2280）：三个入口（顶栏「+」› 新面板、面板菜单 › 添加 / 替换面板、空格子「选择一个面板」）共用一份。
// 工作区画布（workspace/WorkspaceCanvas）每次渲染把它写进这个小 store；顶栏的「+」不在画布里，所以由外壳建好 store、两边各拿一份（不在面板层往上引）。
// 没有画布（单测、别处借用目录）时是 null：目录照旧能点，只是不标已开、不能拖。

export type CatalogHost = {
  /** 工作区市场：整组只在这个市场出现的组排到最前。 */
  market: MarketScope
  /** 已开的面板（catalog-view 的 catalogKey → 第一处所在）。 */
  open: ReadonlyMap<string, OpenPanel>
  /** 点「已开」：聚焦那一格、切到那个页签。 */
  reveal: (at: OpenPanel) => void
  /**
   * 在目录项上按下：交给画布跟踪，拖过 4px 才算拖（onStart 里收起菜单），落点同拖面板标题的五个区。
   * null 是不能拖（只看得见一格：最大化、窄屏，同拖标题的条件），只能点。
   */
  drag: ((event: PointerEvent, item: CatalogItem, onStart: () => void) => void) | null
}

export type CatalogHostStore = ReturnType<typeof createCatalogHostStore>
export const createCatalogHostStore = () => createStore<CatalogHost | null>(null)

export const CatalogHostContext = createContext<CatalogHostStore | null>(null)

const NONE = createCatalogHostStore()

/** 目录所在的工作区现状；没有画布时是 null。 */
export function useCatalogHost(): CatalogHost | null {
  return useSelector(useContext(CatalogHostContext) ?? NONE, (state) => state)
}
