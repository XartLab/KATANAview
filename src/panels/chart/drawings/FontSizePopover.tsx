// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/DrawingStylePopovers.tsx，取自 28b5ede（2026-10-22）。
// 改写（FontSizePopover）：字号菜单，档位照抄。

import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { FONT_SIZES } from './drawing-style-options'
import { RadioMenu } from './RadioMenu'

export function FontSizePopover({
  value,
  onPick,
  className,
  children,
}: {
  value: number | null
  onPick: (size: number) => void
  className?: string
  children: ReactNode
}) {
  const { t } = useLingui()
  return (
    <RadioMenu
      value={value}
      onPick={onPick}
      label={t`字号`}
      className={className}
      options={FONT_SIZES.map((size) => ({ value: size, label: String(size) }))}
    >
      {children}
    </RadioMenu>
  )
}
