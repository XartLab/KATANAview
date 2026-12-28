// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-sections.tsx 的 GannStyleRows 改写，取自 28b5ede（2026-10-22）。
// 江恩方格（固定与不固定）样式页：「水平线 / 扇线 / 弧线」三张表（勾、名字、颜色加线宽，两列排）、同一颜色、背景（勾加透明度）、反向；
// 江恩方格另有「价格/K 线比」（改的是第二个点的价格）与「范围与比率」标签（开关、字号、粗体、斜体）。
// 照抄：反向时固定方格把两个点对调存，不固定的只记 reverse。

import {
  GANN_ARC_DEFAULTS,
  GANN_FAN_DEFAULTS,
  GANN_LEVEL_DEFAULTS,
  type Drawing,
  type DrawingStyle,
  type GannLine,
  type GannRatioLine,
} from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { ColorLineButton } from './ColorLineButton'
import { DecimalInput } from './DecimalInput'
import { Dropdown } from './Dropdown'
import { FontStyleToggles } from './FontStyleToggles'
import { Checkbox } from '../../../../ui/Checkbox'
import { FONT_SIZES, sizeOptions } from './kind-config'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'
import { TransparencyControl } from './TransparencyControl'

type GridKey = 'gannLevels' | 'gannFans' | 'gannArcs'

export function GannStyleRows() {
  const { t } = useLingui()
  const { drawing, coords, patchStyle, onUpdate } = useSettings()
  const style = drawing.style
  const levels = style.gannLevels ?? GANN_LEVEL_DEFAULTS
  const fans = style.gannFans ?? GANN_FAN_DEFAULTS
  const arcs = style.gannArcs ?? GANN_ARC_DEFAULTS

  const grid = <T extends GannLine>(key: GridKey, list: T[], title: (line: T, index: number) => string) => (
    <div className="kc-ds-levels two-col">
      {list.map((line, i) => {
        const patch = (change: Partial<GannLine>) =>
          patchStyle({
            [key]: list.map((item, index) => (index === i ? { ...item, ...change } : { ...item })),
          } as Partial<DrawingStyle>)
        return (
          <div key={i} className={`kc-ds-level${line.visible ? '' : ' is-off'}`}>
            <Checkbox checked={line.visible} onChange={(on) => patch({ visible: on })}>
              <span className="kc-ds-level-title">{title(line, i)}</span>
            </Checkbox>
            <ColorLineButton
              label={t`${title(line, i)} 的线`}
              color={line.color}
              width={line.width}
              onColor={(color) => patch({ color })}
              onWidth={(width) => patch({ width })}
            />
          </div>
        )
      })}
    </div>
  )
  const ratio = (): number | null => {
    const [p0, p1] = drawing.points
    if (!coords || !p0 || !p1) return null
    const i0 = coords.timeToBarIndex(p0.time)
    const i1 = coords.timeToBarIndex(p1.time)
    return i0 == null || i1 == null || i0 === i1 ? null : Math.abs((p1.price - p0.price) / (i1 - i0))
  }
  const setRatio = (value: number) => {
    const [p0, p1] = drawing.points
    if (!coords || !p0 || !p1 || !(value > 0)) return
    const i0 = coords.timeToBarIndex(p0.time)
    const i1 = coords.timeToBarIndex(p1.time)
    if (i0 == null || i1 == null) return
    const bars = Math.abs(i1 - i0)
    // 动第二个点（反向时动第一个），留在另一个点的同一侧。
    if (style.reverse) {
      const sign = p0.price - p1.price >= 0 ? 1 : -1
      onUpdate({ ...drawing, points: [{ ...p0, price: p1.price + sign * bars * value }, p1] } as Drawing)
    } else {
      const sign = p1.price - p0.price >= 0 ? 1 : -1
      onUpdate({ ...drawing, points: [p0, { ...p1, price: p0.price + sign * bars * value }] } as Drawing)
    }
  }
  const setReverse = (reverse: boolean) => {
    // 固定方格对调存两个点；不固定的方格是画的时候对调。
    if (drawing.kind === 'gann-square-fixed') {
      const [p0, p1] = drawing.points
      onUpdate({ ...drawing, points: [p1, p0], style: { ...style, reverse } } as Drawing)
    } else patchStyle({ reverse })
  }
  const sizeText = String(style.labelFontSize ?? 12)
  return (
    <>
      <div className="k-label kc-ds-section">{t`水平线`}</div>
      {grid('gannLevels', levels, (_line, i) => String(i))}
      <div className="k-label kc-ds-section">{t`扇线`}</div>
      {grid('gannFans', fans, (line: GannRatioLine) => `${line.x}x${line.y}`)}
      <div className="k-label kc-ds-section">{t`弧线`}</div>
      {grid('gannArcs', arcs, (line: GannRatioLine) => `${line.x}x${line.y}`)}
      <SettingsRow label={t`同一颜色`}>
        <ColorButton
          label={t`全部线的颜色`}
          color={levels[0]?.color ?? '#808080'}
          onColor={(color) =>
            patchStyle({
              gannLevels: levels.map((line) => ({ ...line, color })),
              gannFans: fans.map((line) => ({ ...line, color })),
              gannArcs: arcs.map((line) => ({ ...line, color })),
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
      <CheckRow checked={!!style.reverse} onChange={setReverse} label={t`反向`} />
      {drawing.kind === 'gann-square' && (
        <>
          <SettingsRow label={t`价格/K 线比`}>
            <DecimalInput label={t`价格/K 线比`} value={ratio() ?? 0} onCommit={setRatio} />
          </SettingsRow>
          <CheckRow
            checked={style.showLabels !== false}
            onChange={(on) => patchStyle({ showLabels: on })}
            label={t`范围与比率`}
          >
            <Dropdown
              label={t`范围与比率的字号`}
              width={80}
              value={sizeText}
              options={sizeOptions(FONT_SIZES, sizeText)}
              onChange={(size) => patchStyle({ labelFontSize: Number(size) })}
            />
            <FontStyleToggles
              bold={!!style.bold}
              italic={!!style.italic}
              onBold={(bold) => patchStyle({ bold })}
              onItalic={(italic) => patchStyle({ italic })}
            />
          </CheckRow>
        </>
      )}
    </>
  )
}
