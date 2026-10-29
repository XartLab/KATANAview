// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-tab.tsx 的 vwapBands 一段改写，取自 28b5ede（2026-10-22）。
// 锚定 VWAP 样式页：下轨 1、上轨 1、背景 1（勾加颜色，颜色的不透明度就是 100 − 透明度）、下轨 2、上轨 2、下轨 3、上轨 3（勾加颜色线宽）、价格标签。

import { vwapBandLine, type DrawingStyle, type RegressionLine } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { backgroundWithOpacity, splitOpacity } from './color-opacity'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { ColorLineButton } from './ColorLineButton'
import { useSettings } from './settings-context'

export function VwapBandRows() {
  const { t } = useLingui()
  const { drawing, patchStyle } = useSettings()
  const style = drawing.style
  const bandRow = (index: number, side: 'upper' | 'lower') => {
    const key = side === 'upper' ? 'vwapUpper' : 'vwapLower'
    const line = vwapBandLine(style, index, side)
    const patchLine = (change: Partial<RegressionLine>) => {
      const all = [0, 1, 2].map((i) => ({ ...vwapBandLine(style, i, side) }))
      all[index] = { ...all[index], ...change }
      patchStyle({ [key]: all } as Partial<DrawingStyle>)
    }
    const title = side === 'upper' ? t`上轨 #${index + 1}` : t`下轨 #${index + 1}`
    return (
      <CheckRow
        key={`${side}${index}`}
        checked={line.visible}
        onChange={(visible) => patchLine({ visible })}
        label={title}
      >
        <ColorLineButton
          label={t`${title} 的线`}
          color={line.color}
          width={line.width}
          onColor={(color) => patchLine({ color })}
          onWidth={(width) => patchLine({ width })}
        />
      </CheckRow>
    )
  }
  return (
    <>
      {bandRow(0, 'lower')}
      {bandRow(0, 'upper')}
      <CheckRow
        checked={style.fillBackground !== false}
        onChange={(fillBackground) => patchStyle({ fillBackground })}
        label={t`背景 #1`}
      >
        <ColorButton
          label={t`背景 #1 的颜色`}
          color={backgroundWithOpacity(style.backgroundColor ?? '#4caf50', style.transparency ?? 95)}
          onColor={(color) => {
            const { hex, transparency } = splitOpacity(color)
            patchStyle({ backgroundColor: hex, transparency })
          }}
        />
      </CheckRow>
      {bandRow(1, 'lower')}
      {bandRow(1, 'upper')}
      {bandRow(2, 'lower')}
      {bandRow(2, 'upper')}
      <CheckRow
        checked={style.vwapPriceLabel !== false}
        onChange={(vwapPriceLabel) => patchStyle({ vwapPriceLabel })}
        label={t`价格标签`}
      />
    </>
  )
}
