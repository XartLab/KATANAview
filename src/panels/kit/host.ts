import type { Readable } from '@tanstack/react-store'
import { createContext, useContext } from 'react'

// 面板向宿主（工作区）要的东西只有这些：读跨工作区的个人偏好、切换指标收藏。面板实例本身的修改仍只走 ctx.dispatch。
// 面板只依赖这个接口，不依赖工作区的实现；工作区的控制器满足它，在路由里挂上。

/** 跨工作区的个人偏好：指标收藏与最近使用、开着的数据源连接。工作区负责存取，面板只读。 */
export type Prefs = { indicatorFavorites: string[]; indicatorRecents: string[]; connections: string[] }

export type PanelHost = {
  store: Readable<{ prefs: Prefs }>
  toggleIndicatorFavorite: (ref: string) => void
}

export const PanelHostContext = createContext<PanelHost | null>(null)

export function usePanelHost(): PanelHost {
  const host = useContext(PanelHostContext)
  if (!host) throw new Error('PanelHostContext missing')
  return host
}
