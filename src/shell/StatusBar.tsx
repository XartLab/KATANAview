// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ConnectionSummary } from '../connections/connection-summary'
import type { LocalServiceMonitor } from '../connections/local-service'
import type { Replay } from '../connections/replay'
import { FeedsSegment } from './FeedsSegment'
import { GoBarButton } from './GoBarButton'
import { LocalServiceStatus } from './LocalServiceStatus'
import { ReplaySegment } from './ReplaySegment'
import { StatusClock } from './StatusClock'
import { statusSegments } from './status-bar-model'

// 底栏（#1097，组件卡 StatusBar + CommandLine，layout.md 外壳尺寸 44）：左边 GO Bar 按钮，右边状态段，最右是时钟。
// 段之间斜切、bg-400 / bg-200 交替（shell.css）。这一刀只放有真数据的段，ALICE / ACCOUNTS / BREAK / LINK 等各自有数据再加。
export function StatusBar({
  summary,
  replay,
  monitor,
  onSearch,
  onOpenConnections,
}: {
  summary: ConnectionSummary
  replay: Replay | null
  monitor?: LocalServiceMonitor
  onSearch: () => void
  onOpenConnections: () => void
}) {
  const { t } = useLingui()
  const segments = statusSegments({ replay })
  return (
    <footer className="kc-statusbar" aria-label={t`状态栏`}>
      <GoBarButton onOpen={onSearch} />
      <div className="kc-status-segments">
        {segments.map((id, index) => (
          <div key={id} className={`kc-status-slot ${index % 2 === 0 ? 'is-a' : 'is-b'}`}>
            {id === 'service' && <LocalServiceStatus monitor={monitor} onOpen={onOpenConnections} />}
            {id === 'feeds' && <FeedsSegment summary={summary} onOpen={onOpenConnections} />}
            {id === 'replay' && replay && <ReplaySegment replay={replay} />}
          </div>
        ))}
      </div>
      <StatusClock />
    </footer>
  )
}
