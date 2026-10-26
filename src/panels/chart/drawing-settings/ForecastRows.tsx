// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-tab.tsx 的 forecastColors 一段改写，取自 28b5ede（2026-10-22）。
// 预测样式页：十个颜色行（起点、终点、成功、失败各自的文字 / 背景 / 边框）；起点背景的颜色格带透明度（不透明度 = 100 − transparency）。

import type { DrawingStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { backgroundWithOpacity, splitOpacity } from './color-opacity'
import { ColorButton } from './ColorButton'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'

type Key =
  | 'sourceTextColor'
  | 'sourceBackColor'
  | 'sourceStrokeColor'
  | 'targetTextColor'
  | 'targetBackColor'
  | 'targetStrokeColor'
  | 'successTextColor'
  | 'successBackground'
  | 'failureTextColor'
  | 'failureBackground'

export function ForecastRows() {
  const { t } = useLingui()
  const { drawing, patchStyle } = useSettings()
  const style = drawing.style
  const rows: [Key, string, string][] = [
    ['sourceTextColor', t`起点文字`, '#ffffff'],
    ['sourceBackColor', t`起点背景`, '#2962FF'],
    ['sourceStrokeColor', t`起点边框`, '#2962FF'],
    ['targetTextColor', t`终点文字`, '#ffffff'],
    ['targetBackColor', t`终点背景`, '#2962FF'],
    ['targetStrokeColor', t`终点边框`, '#2962FF'],
    ['successTextColor', t`成功文字`, '#ffffff'],
    ['successBackground', t`成功背景`, '#4caf50'],
    ['failureTextColor', t`失败文字`, '#ffffff'],
    ['failureBackground', t`失败背景`, '#F23645'],
  ]
  return (
    <>
      {rows.map(([key, title, fallback]) => (
        <SettingsRow key={key} label={title}>
          {key === 'sourceBackColor' ? (
            <ColorButton
              label={title}
              color={backgroundWithOpacity(style[key] ?? fallback, style.transparency ?? 10)}
              onColor={(color) => {
                const { hex, transparency } = splitOpacity(color)
                patchStyle({ sourceBackColor: hex, transparency })
              }}
            />
          ) : (
            <ColorButton
              label={title}
              color={style[key] ?? fallback}
              onColor={(color) => patchStyle({ [key]: color } as Partial<DrawingStyle>)}
            />
          )}
        </SettingsRow>
      ))}
    </>
  )
}
