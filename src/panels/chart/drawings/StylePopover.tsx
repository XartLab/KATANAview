// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/DrawingStylePopovers.tsx，取自 28b5ede（2026-10-22）。
// 改写（StylePopover）：线型菜单：实线、虚线、点线，每行画一条预览线。

import type { LineStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { LINE_STYLE_DASH } from './drawing-style-options'
import { RadioMenu } from './RadioMenu'

export function StylePopover({
  value,
  onPick,
  className,
  children,
}: {
  value: LineStyle | null
  onPick: (style: LineStyle) => void
  className?: string
  children: ReactNode
}) {
  const { t } = useLingui()
  const rows: readonly (readonly [LineStyle, string])[] = [
    ['solid', t`实线`],
    ['dashed', t`虚线`],
    ['dotted', t`点线`],
  ]
  return (
    <RadioMenu
      value={value}
      onPick={onPick}
      label={t`线型`}
      className={className}
      options={rows.map(([style, label]) => ({
        value: style,
        label,
        preview: (
          <svg width={28} height={12} fill="none" aria-hidden="true">
            <path
              d="M2 6h24"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray={LINE_STYLE_DASH[style]}
            />
          </svg>
        ),
      }))}
    >
      {children}
    </RadioMenu>
  )
}
