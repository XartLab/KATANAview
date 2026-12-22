// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/DrawingStylePopovers.tsx，取自 28b5ede（2026-10-22）。
// 改写（WidthPopover）：线宽菜单，一行一档，带预览条；高亮笔另给一组档位，没有预览。

import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { LINE_WIDTHS } from './drawing-style-options'
import { RadioMenu } from './RadioMenu'

export function WidthPopover({
  value,
  options,
  onPick,
  className,
  children,
}: {
  value: number | null
  /** 不给用 1-4 px 并画预览条；高亮笔给自己的档位。 */
  options?: readonly number[]
  onPick: (width: number) => void
  className?: string
  children: ReactNode
}) {
  const { t } = useLingui()
  const widths = options ?? LINE_WIDTHS
  return (
    <RadioMenu
      value={value}
      onPick={onPick}
      label={t`线宽`}
      className={className}
      options={widths.map((width) => ({
        value: width,
        label: `${width}px`,
        preview: options ? undefined : (
          <svg viewBox={`0 0 18 ${width}`} width={18} height={width} aria-hidden="true">
            <rect width={18} height={width} rx={width / 2} fill="currentColor" />
          </svg>
        ),
      }))}
    >
      {children}
    </RadioMenu>
  )
}
