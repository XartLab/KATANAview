// SPDX-License-Identifier: AGPL-3.0-only
import { DEFAULT_DISPLAY_ZONE, type DisplayZone } from './zone-core'

// 现在生效的全局显示时区。真身是个人偏好 Prefs.displayZone（工作区控制器存取、跨标签页同步）；这里是它在本线程里的一份镜像，
// 让底下几层（台账、日志导出）和 Worker 里的画家不用拿着控制器也能按它写时间。镜像只有三个写入口：控制器（偏好变了就写）、
// 画图 Worker 收到主线程发来的 zone 消息、测试台。别处不许写，读一律经 displayZone() / useDisplayZone()。

let current: DisplayZone = DEFAULT_DISPLAY_ZONE
const listeners = new Set<() => void>()

export const displayZone = (): DisplayZone => current

export function setDisplayZone(zone: DisplayZone): void {
  if (zone === current) return
  current = zone
  for (const listener of listeners) listener()
}

export function subscribeDisplayZone(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 主线程发给画图 Worker 的消息：显示时区变了。 */
export type ZoneMessage = { type: 'zone'; zone: DisplayZone }
