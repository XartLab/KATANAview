// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/text-tab.tsx 的 textBoxRows 改写，取自 28b5ede（2026-10-22）。
// 文字类工具文字页里文字后面的几行：文字、图钉带勾的「背景」「边框」，标注、便签只有颜色；标注的边框带线宽；文字、标注另有「自动换行」。

import { useLingui } from '@lingui/react/macro'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { ColorLineButton } from './ColorLineButton'
import { backgroundWithOpacity, splitOpacity } from './color-opacity'
import { TEXT_BORDER_DEFAULT, TEXT_BOX_TRANSPARENCY } from './kind-config'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'

export function TextBoxRows() {
  const { t } = useLingui()
  const { drawing, kind, patchStyle } = useSettings()
  const st = drawing.style
  const background = backgroundWithOpacity(
    st.backgroundColor ?? (kind === 'callout' ? st.color : '#2962ff'),
    st.transparency ?? TEXT_BOX_TRANSPARENCY[kind] ?? 0,
  )
  const checked = kind === 'text' || kind === 'pin'
  const backgroundButton = (
    <ColorButton
      label={t`背景颜色`}
      color={background}
      onColor={(color) => {
        const { hex, transparency } = splitOpacity(color)
        patchStyle({ backgroundColor: hex, transparency })
      }}
    />
  )
  const borderButton =
    kind === 'callout' ? (
      <ColorLineButton
        label={t`边框的线`}
        color={st.borderColor ?? st.color}
        width={st.width}
        onColor={(borderColor) => patchStyle({ borderColor })}
        onWidth={(width) => patchStyle({ width })}
      />
    ) : (
      <ColorButton
        label={t`边框颜色`}
        color={st.borderColor ?? TEXT_BORDER_DEFAULT[kind] ?? st.color}
        onColor={(borderColor) => patchStyle({ borderColor })}
      />
    )
  return (
    <>
      {checked ? (
        <CheckRow
          checked={kind === 'pin' ? st.fillBackground !== false : !!st.fillBackground}
          onChange={(fillBackground) => patchStyle({ fillBackground })}
          label={t`背景`}
        >
          {backgroundButton}
        </CheckRow>
      ) : (
        <SettingsRow label={t`背景`}>{backgroundButton}</SettingsRow>
      )}
      {checked ? (
        <CheckRow checked={!!st.drawBorder} onChange={(drawBorder) => patchStyle({ drawBorder })} label={t`边框`}>
          {borderButton}
        </CheckRow>
      ) : (
        <SettingsRow label={t`边框`}>{borderButton}</SettingsRow>
      )}
      {(kind === 'text' || kind === 'callout') && (
        <CheckRow checked={!!st.wordWrap} onChange={(wordWrap) => patchStyle({ wordWrap })} label={t`自动换行`} />
      )}
    </>
  )
}
