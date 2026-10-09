import type { Readable } from '@tanstack/react-store'
import type { AgentPref } from '../../connections/agents'
import { createContext, useContext } from 'react'
import type { SoundSettings } from './alert-sound'
import type { AlertAction, AlertBook } from './alerts'
import type { LinkBus } from './link-bus'
import type { ActionResult, PanelAction, PanelInstance } from './types'
import type { Watchlist, WatchlistAction } from './watchlists'

// 面板向宿主（工作区）要的东西只有这些：读跨工作区的个人偏好、切换指标收藏、改自选列表与告警；告警面板还要看见并开关
// 各磁带面板的提醒；同组的图之间同步十字线与可见时间范围走 link 这条短暂通道。面板实例本身的修改仍只走 ctx.dispatch，
// 改别的面板走 panelAction（跟 ctx.dispatch、Agent 的 exec 同一个入口）。
// 面板只依赖这个接口，不依赖工作区的实现；工作区的控制器满足它，在路由里挂上。

/** 跨工作区、跟账户走的个人数据：指标收藏与最近使用、开着的数据源连接、Agent 连接、自选列表、价格告警、提示音的总音量与静音。工作区负责存取，面板只读。 */
export type Prefs = {
  indicatorFavorites: string[]
  indicatorRecents: string[]
  connections: string[]
  agent: AgentPref
  watchlists: Watchlist[]
  alerts: AlertBook
  sound: SoundSettings
}

/** 面板看得到的工作区：每个工作区里有哪些面板（只读）。 */
export type HostWorkspaces = {
  workspaces: readonly {
    id: string
    name: string
    layout: { panes: readonly { widgets: readonly PanelInstance[] }[] }
  }[]
}

export type PanelHost = {
  store: Readable<{ prefs: Prefs; workspace: HostWorkspaces }>
  toggleIndicatorFavorite: (ref: string) => void
  /** 自选列表的唯一修改入口，Agent 的 window.katana.watchlist 也走它。 */
  watchlistAction: (action: WatchlistAction) => ActionResult
  /** 价格告警的唯一修改入口（建、改、停、恢复、删），Agent 的 window.katana.alert 也走它。 */
  alertAction: (action: AlertAction) => ActionResult
  /** 改另一个面板（告警面板开关磁带提醒用）：跟 ctx.dispatch、Agent 的 exec 是同一个入口。 */
  panelAction: (widgetId: string, action: PanelAction) => ActionResult
  /** 联动组内的短暂通道：同步十字线与可见时间范围（视图状态，不入存档，不走 panelAction；见 link-bus.ts）。 */
  link: LinkBus
}

export const PanelHostContext = createContext<PanelHost | null>(null)

export function usePanelHost(): PanelHost {
  const host = useContext(PanelHostContext)
  if (!host) throw new Error('PanelHostContext missing')
  return host
}
