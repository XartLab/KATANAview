// SPDX-License-Identifier: AGPL-3.0-only
import type { ConnectionSummary } from '../connections/connection-summary'
import { StatusSegmentBody } from './StatusSegmentBody'
import { feedsReading } from './status-bar-model'

// 底栏的 FEEDS 段：已连接数 / 总数，点开连接窗。无障碍名沿用原来顶栏药丸的话（「N 个连接 · …」，服务有问题时先说服务），
// 灯取连接汇总里最差的那个（useConnectionSummary，口径不变）。
export function FeedsSegment({ summary, onOpen }: { summary: ConnectionSummary; onOpen: () => void }) {
  const { connected, total } = feedsReading(summary)
  return (
    <button
      type="button"
      className="kc-status-seg kc-status-feeds"
      aria-label={summary.label}
      title={summary.hint}
      onClick={onOpen}
    >
      <StatusSegmentBody led={summary.tone} name="FEEDS" value={`${connected}/${total}`} />
    </button>
  )
}
