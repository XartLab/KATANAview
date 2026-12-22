// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/controls.tsx 的 FontStyleToggles 改写，取自 28b5ede（2026-10-22）。
// 粗体、斜体两个开关按钮。图标用 lucide，按下的样子靠 aria-pressed（styles/drawing-settings.css）。

import { useLingui } from '@lingui/react/macro'
import { Bold, Italic } from 'lucide-react'
import { IconButton } from '../../../../ui/IconButton'

export function FontStyleToggles({
  bold,
  italic,
  onBold,
  onItalic,
}: {
  bold: boolean
  italic: boolean
  onBold: (bold: boolean) => void
  onItalic: (italic: boolean) => void
}) {
  const { t } = useLingui()
  return (
    <>
      <IconButton className="kc-ds-toggle" label={t`粗体`} aria-pressed={bold} onClick={() => onBold(!bold)}>
        <Bold />
      </IconButton>
      <IconButton className="kc-ds-toggle" label={t`斜体`} aria-pressed={italic} onClick={() => onItalic(!italic)}>
        <Italic />
      </IconButton>
    </>
  )
}
