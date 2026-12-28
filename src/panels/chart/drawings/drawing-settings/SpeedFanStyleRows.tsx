// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-sections.tsx 的 SpeedFanStyleRows 改写，取自 28b5ede（2026-10-22）。
// 斐波那契速度阻力扇样式页：「价格档位」表加左右标签、「时间档位」表加上下标签、同一颜色（每档加网格）、背景、网格（勾加线）、反向。

import { SPEED_FAN_GRID_DEFAULT, SPEED_FAN_LEVEL_DEFAULTS, type DrawingStyle, type LevelDef } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { Checkbox } from '../../../../ui/Checkbox'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { ColorLineButton } from './ColorLineButton'
import { DecimalInput } from './DecimalInput'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'
import { TransparencyControl } from './TransparencyControl'

export function SpeedFanStyleRows() {
  const { t } = useLingui()
  const { drawing, patchStyle } = useSettings()
  const style = drawing.style
  const hLevels = style.levels ?? SPEED_FAN_LEVEL_DEFAULTS
  const vLevels = style.vLevels ?? style.levels ?? SPEED_FAN_LEVEL_DEFAULTS
  const grid = style.fanGrid ?? SPEED_FAN_GRID_DEFAULT
  const table = (key: 'levels' | 'vLevels', list: LevelDef[]) => (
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
  return (
    <>
      <div className="k-label kc-ds-section">{t`价格档位`}</div>
      {table('levels', hLevels)}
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
      <div className="k-label kc-ds-section">{t`时间档位`}</div>
      {table('vLevels', vLevels)}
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
      <SettingsRow label={t`同一颜色`}>
        <ColorButton
          label={t`全部档位的颜色`}
          color={hLevels[0]?.color ?? '#808080'}
          onColor={(color) =>
            patchStyle({
              levels: hLevels.map((level) => ({ ...level, color })),
              vLevels: vLevels.map((level) => ({ ...level, color })),
              fanGrid: { ...grid, color },
            })
          }
        />
      </SettingsRow>
      <CheckRow
        checked={style.fillBackground !== false}
        onChange={(on) => patchStyle({ fillBackground: on })}
        label={t`背景`}
      >
        <TransparencyControl
          label={t`背景透明度`}
          value={style.transparency ?? 80}
          onChange={(transparency) => patchStyle({ transparency })}
        />
      </CheckRow>
      <CheckRow
        checked={grid.visible}
        onChange={(visible) => patchStyle({ fanGrid: { ...grid, visible } })}
        label={t`网格`}
      >
        <ColorLineButton
          label={t`网格的线`}
          color={grid.color}
          width={grid.width}
          lineStyle={grid.style}
          onColor={(color) => patchStyle({ fanGrid: { ...grid, color } })}
          onWidth={(width) => patchStyle({ fanGrid: { ...grid, width } })}
          onLineStyle={(next) => patchStyle({ fanGrid: { ...grid, style: next } })}
        />
      </CheckRow>
      <CheckRow checked={!!style.reverse} onChange={(reverse) => patchStyle({ reverse })} label={t`反向`} />
    </>
  )
}
