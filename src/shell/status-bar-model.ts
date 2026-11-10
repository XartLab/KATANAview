// SPDX-License-Identifier: AGPL-3.0-only
import type { ConnectionSummary } from '../connections/connection-summary'
import type { Replay } from '../connections/replay'

// 底栏状态段的显隐与读数（#1097，组件卡 StatusBar 的"无事则隐藏"）。纯函数，不碰 React。
// 只放有真数据的段：SERVICE 与 FEEDS 一直有（服务状态、连接数都是真值），REPLAY 只在回放中出现（卡上的 hideWhen）。

export type StatusSegmentId = 'service' | 'feeds' | 'replay'

/** 这一刻该画哪几段，按从左到右的顺序。 */
export function statusSegments(input: { replay: Replay | null }): StatusSegmentId[] {
  return input.replay === null ? ['service', 'feeds'] : ['service', 'feeds', 'replay']
}

/** FEEDS 段的读数：已连接数 / 总数，只数「启动时自动连接」的那些（跟状态药丸同一口径，connection-summary.ts）。 */
export function feedsReading(summary: Pick<ConnectionSummary, 'counts'>): { connected: number; total: number } {
  const { error, connecting, connected, off } = summary.counts
  return { connected, total: error + connecting + connected + off }
}
