// SPDX-License-Identifier: AGPL-3.0-only
import { Meter } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import type { Level } from '../../execution/risk'

// 预警线与硬限按 execution/risk/evaluate.ts 的 levelOf（2026-12-23 读）。显示值取整，判档保留原始精度。
export function UsageBar({ usage, level, label }: { usage: number | null; level: Level; label: string }) {
  const { t } = useLingui()
  if (usage === null) return null
  return (
    <Meter
      className="kc-ll-usage"
      label={<span className="kc-visually-hidden">{label}</span>}
      value={usage * 100}
      valueText={`${Math.round(usage * 100)}%`}
      warnAt={80}
      hardAt={100}
      limitLabels={{ warn: t`预警 80%`, hard: t`限额 100%` }}
      tone={level === 'breached' ? 'danger' : level === 'near' ? 'warn' : 'ok'}
    />
  )
}
