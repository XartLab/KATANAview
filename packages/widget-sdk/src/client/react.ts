// SPDX-License-Identifier: MIT
import { useSyncExternalStore } from 'react'
import type { WidgetContext } from '../protocol'
import type { WidgetConnection } from './index'

/** 订阅宿主推来的上下文（品种、联动组、周期、语言、参数、主题 token）：变了就重画。 */
export function useWidgetContext(connection: WidgetConnection): WidgetContext {
  return useSyncExternalStore(connection.subscribe, connection.context)
}
