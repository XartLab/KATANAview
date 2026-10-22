// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import { displayZone, subscribeDisplayZone } from './current'
import type { DisplayZone } from './zone'

/** 组件里读全局显示时区：它变了组件重画（组件里写时间的地方都要订阅，不然改了时区文字不变）。 */
export function useDisplayZone(): DisplayZone {
  return useSyncExternalStore(subscribeDisplayZone, displayZone, displayZone)
}
