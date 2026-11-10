// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Replay } from '../connections/replay'

// 底栏的 REPLAY 段：只在回放中渲染（StatusBar 按 statusSegments 决定）。读数是回放的真状态：播放（每秒几步）或暂停。
// 不放灯：整条栏亮灯 ≤ 2 盏（组件卡 StatusBar），预算给 SERVICE 与 FEEDS。
export function ReplaySegment({ replay }: { replay: Replay }) {
  const { t } = useLingui()
  const value = replay.playing ? t`播放 ${replay.speed} 步/秒` : t`暂停`
  return (
    <div className="kc-status-seg kc-status-replay" role="status" aria-label={t`回放：${value}`}>
      <span className="kc-status-key" aria-hidden="true">
        REPLAY
      </span>
      <span className="kc-status-val" aria-hidden="true">
        {value}
      </span>
    </div>
  )
}
