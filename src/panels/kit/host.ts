import type { Readable } from '@tanstack/react-store'
import { createContext, useContext } from 'react'
import type { AlertAction, AlertBook } from './alerts'
import type { ActionResult } from './types'
import type { Watchlist, WatchlistAction } from './watchlists'

// 面板向宿主（工作区）要的东西只有这些：读跨工作区的个人偏好、切换指标收藏、改自选列表与告警。面板实例本身的修改仍只走 ctx.dispatch。
// 面板只依赖这个接口，不依赖工作区的实现；工作区的控制器满足它，在路由里挂上。

/** 跨工作区、跟账户走的个人数据：指标收藏与最近使用、开着的数据源连接、自选列表、价格告警。工作区负责存取，面板只读。 */
export type Prefs = { indicatorFavorites: string[]; indicatorRecents: string[]; connections: string[]; watchlists: Watchlist[]; alerts: AlertBook }

export type PanelHost = {
  store: Readable<{ prefs: Prefs }>
  toggleIndicatorFavorite: (ref: string) => void
  /** 自选列表的唯一修改入口，Agent 的 window.katana.watchlist 也走它。 */
  watchlistAction: (action: WatchlistAction) => ActionResult
  /** 价格告警的唯一修改入口（建、改、停、恢复、删），Agent 的 window.katana.alert 也走它。 */
  alertAction: (action: AlertAction) => ActionResult
}

export const PanelHostContext = createContext<PanelHost | null>(null)

export function usePanelHost(): PanelHost {
  const host = useContext(PanelHostContext)
  if (!host) throw new Error('PanelHostContext missing')
  return host
}
