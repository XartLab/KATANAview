// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/volume-profile.tsx 的 VolumeProfileStyleRows 改写，取自 28b5ede（2026-10-22）。
// 成交量分布（固定区间与锚定）样式页：「成交量分布」开关，子项「数值」（勾加颜色）、「宽度（占框的 %）」、「位置」、上涨 / 下跌量颜色、价值区上涨 / 下跌颜色；
// 然后 VAH、VAL、POC、动态 POC、动态价值区（勾加线）和「直方图框」颜色。

import { volumeProfileStyle, type VolumeProfileStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { ColorLineButton } from './ColorLineButton'
import { DecimalInput } from './DecimalInput'
import { Dropdown } from './Dropdown'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'

type LineKey = 'vah' | 'val' | 'poc' | 'developingPoc'
type ColorKey = 'upColor' | 'downColor' | 'vaUpColor' | 'vaDownColor'

export function VolumeProfileStyleRows() {
  const { t } = useLingui()
  const { drawing, patchStyle } = useSettings()
  const vp = volumeProfileStyle(drawing.kind, drawing.style)
  const patch = (change: Partial<VolumeProfileStyle>) => patchStyle({ vp: { ...vp, ...change } })
  const lineRow = (title: string, key: LineKey) => (
    <CheckRow checked={vp[key].visible} onChange={(visible) => patch({ [key]: { ...vp[key], visible } })} label={title}>
      <ColorLineButton
        label={t`${title} 的线`}
        color={vp[key].color}
        width={vp[key].width}
        lineStyle={vp[key].style}
        onColor={(color) => patch({ [key]: { ...vp[key], color } })}
        onWidth={(width) => patch({ [key]: { ...vp[key], width } })}
        onLineStyle={(style) => patch({ [key]: { ...vp[key], style } })}
      />
    </CheckRow>
  )
  const colorRow = (title: string, key: ColorKey) => (
    <SettingsRow child label={title}>
      <ColorButton label={title} color={vp[key]} onColor={(color) => patch({ [key]: color })} />
    </SettingsRow>
  )
  const developing = vp.developingVah
  const patchDeveloping = (change: Partial<typeof developing>) =>
    patch({ developingVah: { ...vp.developingVah, ...change }, developingVal: { ...vp.developingVal, ...change } })
  return (
    <>
      <CheckRow checked={vp.visible} onChange={(visible) => patch({ visible })} label={t`成交量分布`} />
      <CheckRow child checked={vp.showValues} onChange={(showValues) => patch({ showValues })} label={t`数值`}>
        <ColorButton label={t`数值的颜色`} color={vp.valuesColor} onColor={(valuesColor) => patch({ valuesColor })} />
      </CheckRow>
      <SettingsRow child label={t`宽度（占框的 %）`}>
        <DecimalInput
          label={t`宽度`}
          value={vp.percentWidth}
          onCommit={(value) => patch({ percentWidth: Math.min(100, Math.max(0, Math.round(value))) })}
        />
      </SettingsRow>
      <SettingsRow child label={t`位置`}>
        <Dropdown
          label={t`位置`}
          value={vp.placement}
          options={[
            ['right', t`右`],
            ['left', t`左`],
          ]}
          onChange={(placement) => patch({ placement: placement === 'right' ? 'right' : 'left' })}
        />
      </SettingsRow>
      {colorRow(t`上涨量`, 'upColor')}
      {colorRow(t`下跌量`, 'downColor')}
      {colorRow(t`价值区上涨`, 'vaUpColor')}
      {colorRow(t`价值区下跌`, 'vaDownColor')}
      {lineRow('VAH', 'vah')}
      {lineRow('VAL', 'val')}
      {lineRow('POC', 'poc')}
      {lineRow(t`动态 POC`, 'developingPoc')}
      {/* 动态价值区：一行同时管价值区高、低两条线。 */}
      <CheckRow checked={developing.visible} onChange={(visible) => patchDeveloping({ visible })} label={t`动态价值区`}>
        <ColorLineButton
          label={t`动态价值区的线`}
          color={developing.color}
          width={developing.width}
          lineStyle={developing.style}
          onColor={(color) => patchDeveloping({ color })}
          onWidth={(width) => patchDeveloping({ width })}
          onLineStyle={(style) => patchDeveloping({ style })}
        />
      </CheckRow>
      <SettingsRow label={t`直方图框`}>
        <ColorButton label={t`直方图框的颜色`} color={vp.boxColor} onColor={(boxColor) => patch({ boxColor })} />
      </SettingsRow>
    </>
  )
}
