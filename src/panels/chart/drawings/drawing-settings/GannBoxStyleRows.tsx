// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-sections.tsx 的 GannBoxStyleRows 改写，取自 28b5ede（2026-10-22）。
// 江恩箱样式页：「价格档位」表（勾、数值、颜色，两列排）加左右标签、背景；「时间档位」表加上下标签、背景；
// 「同一颜色」（图形、角度线和每一档的颜色，不一致时画占位）、「角度线」（勾加颜色）、反向。

import { GANN_BOX_LEVEL_DEFAULTS, parseColor, type DrawingStyle, type LevelDef } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { Checkbox } from '../../../../ui/Checkbox'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { DecimalInput } from './DecimalInput'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'
import { TransparencyControl } from './TransparencyControl'

export function GannBoxStyleRows() {
  const { t } = useLingui()
  const { drawing, patchStyle } = useSettings()
  const style = drawing.style
  const hLevels = style.levels ?? GANN_BOX_LEVEL_DEFAULTS
  const vLevels = style.vLevels ?? GANN_BOX_LEVEL_DEFAULTS
  const fans = style.fans ?? { visible: false, color: '#9C9C9C' }
  const grid = (key: 'levels' | 'vLevels', list: LevelDef[]) => (
    <div className="kc-ds-levels two-col">
      {list.map((level, i) => {
        const patch = (change: Partial<LevelDef>) =>
          patchStyle({
            [key]: list.map((item, index) => (index === i ? { ...item, ...change } : { ...item })),
          } as Partial<DrawingStyle>)
        return (
          <div key={i} className={`kc-ds-level${level.visible ? '' : ' is-off'}`}>
            <Checkbox
              checked={level.visible}
              label={t`档位 ${level.coeff}`}
              onChange={(on) => patch({ visible: on })}
            />
            <DecimalInput
              label={t`档位 ${i + 1} 的值`}
              width={84}
              value={level.coeff}
              onCommit={(coeff) => patch({ coeff })}
            />
            <ColorButton
              label={t`档位 ${level.coeff} 的颜色`}
              color={level.color}
              onColor={(color) => patch({ color })}
            />
          </div>
        )
      })}
    </div>
  )
  const background = (
    on: boolean,
    transparency: number,
    onOn: (on: boolean) => void,
    onTransparency: (value: number) => void,
  ) => (
    <CheckRow checked={on} onChange={onOn} label={t`背景`}>
      <TransparencyControl label={t`背景透明度`} value={transparency} onChange={onTransparency} />
    </CheckRow>
  )
  // 线的颜色：主色、角度线和每一档。
  const colors = [style.color, fans.color, ...hLevels.map((l) => l.color), ...vLevels.map((l) => l.color)]
  const same = colors.every((color) => parseColor(color).hex === parseColor(colors[0]).hex)
  return (
    <>
      <div className="k-label kc-ds-section">{t`价格档位`}</div>
      {grid('levels', hLevels)}
      <CheckRow
        checked={style.showLeftLabels !== false}
        onChange={(on) => patchStyle({ showLeftLabels: on })}
        label={t`左标签`}
      />
      <CheckRow
        checked={style.showRightLabels !== false}
        onChange={(on) => patchStyle({ showRightLabels: on })}
        label={t`右标签`}
      />
      {background(
        style.fillBackground !== false,
        style.transparency ?? 80,
        (on) => patchStyle({ fillBackground: on }),
        (transparency) => patchStyle({ transparency }),
      )}
      <div className="k-label kc-ds-section">{t`时间档位`}</div>
      {grid('vLevels', vLevels)}
      <CheckRow
        checked={style.showTopLabels !== false}
        onChange={(on) => patchStyle({ showTopLabels: on })}
        label={t`上标签`}
      />
      <CheckRow
        checked={style.showBottomLabels !== false}
        onChange={(on) => patchStyle({ showBottomLabels: on })}
        label={t`下标签`}
      />
      {background(
        style.fillVertBackground !== false,
        style.vertTransparency ?? 80,
        (on) => patchStyle({ fillVertBackground: on }),
        (vertTransparency) => patchStyle({ vertTransparency }),
      )}
      <SettingsRow label={t`同一颜色`}>
        <ColorButton
          label={t`全部线的颜色`}
          color={hLevels[0]?.color ?? '#808080'}
          mixed={!same}
          onColor={(color) =>
            patchStyle({
              color,
              fans: { ...fans, color },
              levels: hLevels.map((level) => ({ ...level, color })),
              vLevels: vLevels.map((level) => ({ ...level, color })),
            })
          }
        />
      </SettingsRow>
      <CheckRow
        checked={fans.visible}
        onChange={(visible) => patchStyle({ fans: { ...fans, visible } })}
        label={t`角度线`}
      >
        <ColorButton
          label={t`角度线的颜色`}
          color={fans.color}
          onColor={(color) => patchStyle({ fans: { ...fans, color } })}
        />
      </CheckRow>
      <CheckRow checked={!!style.reverse} onChange={(reverse) => patchStyle({ reverse })} label={t`反向`} />
    </>
  )
}
