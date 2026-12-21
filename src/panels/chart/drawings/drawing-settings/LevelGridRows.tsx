// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-sections.tsx 的 LevelGridRows 改写，取自 28b5ede（2026-10-22）。
// 档位表（斐波那契、江恩扇、叉子线、通道）：每档一行「勾 + 数值 + 颜色」，斐波那契回撤、扩展、通道与江恩箱两列排，档位颜色只有颜色格，其余的颜色格带线宽线型；
// 表上方「档位线」（斐波那契的整表线宽线型）和「延长」，表下方「同一颜色」和「背景」。照抄：江恩扇的档位用比率当名字；平行通道的第 2、6 档锁着开。

import { parseColor, type DrawingStyle, type LevelDef, type LineStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Checkbox } from '../../../../ui/Checkbox'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { ColorLineButton } from './ColorLineButton'
import { DecimalInput } from './DecimalInput'
import { LEVEL_FRAGMENT_KINDS, LEVELS_LINE_KINDS } from './kind-config'
import { LineGlyphSelect } from './LineGlyphSelect'
import { SettingsRow } from './SettingsRow'
import { TransparencyControl } from './TransparencyControl'

export function LevelGridRows({
  kind,
  style,
  defaults,
  patchStyle,
  extendRow,
}: {
  kind: string
  style: DrawingStyle
  defaults: LevelDef[]
  patchStyle: (patch: Partial<DrawingStyle>) => void
  extendRow?: ReactNode
}) {
  const { t } = useLingui()
  const levels = style.levels ?? defaults
  const patchLevel = (index: number, patch: Partial<LevelDef>) =>
    patchStyle({ levels: levels.map((level, i) => (i === index ? { ...level, ...patch } : { ...level })) })
  const fragment = LEVEL_FRAGMENT_KINDS.has(kind)
  // 「同一颜色」：大家一个颜色就写它，不一样时画空的占位。
  const same =
    levels.length > 0 && levels.every((level) => parseColor(level.color).hex === parseColor(levels[0].color).hex)
  const first = levels[0]
  return (
    <>
      {LEVELS_LINE_KINDS.has(kind) && (
        <SettingsRow label={t`档位线`}>
          <LineGlyphSelect
            kind="width"
            value={first?.width ?? style.width}
            onChange={(width) => patchStyle({ levels: levels.map((level) => ({ ...level, width })) })}
          />
          <LineGlyphSelect
            kind="style"
            value={(first?.style ?? style.lineStyle) as LineStyle}
            onChange={(next) => patchStyle({ levels: levels.map((level) => ({ ...level, style: next })) })}
          />
        </SettingsRow>
      )}
      {extendRow}
      <div className={`kc-ds-levels${fragment ? ' two-col' : ''}`}>
        {levels.map((level, i) => (
          <div key={i} className={`kc-ds-level${level.visible ? '' : ' is-off'}`}>
            {level.label ? (
              // 江恩扇：比率就是这一档的名字。
              <Checkbox checked={level.visible} onChange={(on) => patchLevel(i, { visible: on })}>
                {level.label}
              </Checkbox>
            ) : (
              <>
                <Checkbox
                  checked={level.visible}
                  label={t`档位 ${level.coeff}`}
                  // 平行通道：第 2、6 档（0 和 1）锁着开。
                  disabled={kind === 'parallel-channel' && (i === 1 || i === 5)}
                  onChange={(on) => patchLevel(i, { visible: on })}
                />
                <DecimalInput
                  label={t`档位 ${i + 1} 的值`}
                  width={84}
                  value={level.coeff}
                  onCommit={(coeff) => patchLevel(i, { coeff })}
                />
              </>
            )}
            {fragment ? (
              <ColorButton
                label={t`档位 ${level.label ?? level.coeff} 的颜色`}
                color={level.color}
                onColor={(color) => patchLevel(i, { color })}
              />
            ) : (
              <ColorLineButton
                label={t`档位 ${level.label ?? level.coeff} 的线`}
                color={level.color}
                width={level.width ?? style.width}
                lineStyle={level.style ?? style.lineStyle}
                onColor={(color) => patchLevel(i, { color })}
                onWidth={(width) => patchLevel(i, { width })}
                onLineStyle={(next) => patchLevel(i, { style: next })}
              />
            )}
          </div>
        ))}
      </div>
      {kind !== 'parallel-channel' && (
        <>
          <SettingsRow label={t`同一颜色`}>
            <ColorButton
              label={t`全部档位的颜色`}
              color={levels[0]?.color ?? '#808080'}
              mixed={!same}
              onColor={(color) => patchStyle({ levels: levels.map((level) => ({ ...level, color })) })}
            />
          </SettingsRow>
          {style.fillBackground !== undefined && (
            <CheckRow
              checked={!!style.fillBackground}
              onChange={(on) => patchStyle({ fillBackground: on })}
              label={t`背景`}
            >
              <TransparencyControl
                label={t`背景透明度`}
                value={style.transparency ?? 80}
                onChange={(transparency) => patchStyle({ transparency })}
              />
            </CheckRow>
          )}
        </>
      )}
    </>
  )
}
