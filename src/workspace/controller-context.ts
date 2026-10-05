import { createContext, useContext } from 'react'
import type { ConsoleController } from './store'

// 面板里需要跨工作区的个人偏好（指标收藏、最近使用）时从这里拿控制器；面板实例本身的修改仍只走 ctx.dispatch。
export const ControllerContext = createContext<ConsoleController | null>(null)

export function useController(): ConsoleController {
  const controller = useContext(ControllerContext)
  if (!controller) throw new Error('ControllerContext missing')
  return controller
}
