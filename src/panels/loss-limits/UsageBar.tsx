// SPDX-License-Identifier: AGPL-3.0-only
import type { Level } from '@katanaview/execution'

// 使用度条（设计卡 LossLimits：< 80% 系列色，80–100% 琥珀，≥ 100% 红）。文字和 role=meter 同时给，颜色之外也读得出。

export function UsageBar({ usage, level, label }: { usage: number | null; level: Level; label: string }) {
  if (usage === null) return null
  const percent = Math.round(usage * 100)
  return (
    <span className="kc-ll-usage">
      <span
        className={`kc-ll-bar is-${level}`}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(percent, 100)}
        aria-valuetext={`${percent}%`}
      >
        <span style={{ width: `${Math.min(100, Math.max(0, usage * 100))}%` }} />
      </span>
      <span className="kc-ll-pct">{percent}%</span>
    </span>
  )
}
