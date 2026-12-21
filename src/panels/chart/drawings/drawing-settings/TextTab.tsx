// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/text-tab.tsx 的 textTab 改写，取自 28b5ede（2026-10-22）。
// 文字页：文字格式一行（颜色、字号、粗体、斜体，在文字框上面）、文字框（文字、标注 9 行，其余 5 行）、文字对齐（线类、价格注释、矩形）、
// 垂直线的文字方向，文字类工具另有背景 / 边框 / 自动换行几行（TextBoxRows）。
// 照抄：线类的文字存在 style.text，文字类与带文字的图形存在顶层 text；文字颜色文字工具用 color、标注与其余用 textColor、区间工具有自己的一套 customText*。

import type { Drawing } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { inputClass } from '../../../../ui/TextInput'
import { ColorButton } from './ColorButton'
import { Dropdown } from './Dropdown'
import { FontStyleToggles } from './FontStyleToggles'
import {
  capitalize,
  FONT_SIZES,
  labelVertDefault,
  LINE_LABEL_KINDS,
  RANGE_TEXT_KINDS,
  SHAPE_TEXT_KINDS,
  sizeOptions,
  TEXT_ANNOTATION_KINDS,
  TEXT_BOX_KINDS,
  TEXT_KINDS,
  vertAlignFromTitle,
  vertTitle,
} from './kind-config'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'
import { useAlignOptions, useLabel } from './settings-labels'
import { TextBoxRows } from './TextBoxRows'

export function TextTab() {
  const { t } = useLingui()
  const label = useLabel()
  const { horz } = useAlignOptions()
  const { drawing, kind, patchStyle, onUpdate } = useSettings()
  const st = drawing.style
  if (!TEXT_KINDS.has(kind)) return <p className="kc-ds-empty">{t`这种绘图没有文字选项。`}</p>

  const topLevel = TEXT_ANNOTATION_KINDS.has(kind) || SHAPE_TEXT_KINDS.has(kind)
  const value = (topLevel ? drawing.text : st.text) ?? ''
  const setText = (text: string) => (topLevel ? onUpdate({ ...drawing, text } as Drawing) : patchStyle({ text }))
  const range = RANGE_TEXT_KINDS.has(kind)
  // 文字工具的文字颜色就是它的 color；其余标注另有 textColor；区间工具用 customTextColor。
  const colorValue =
    (range ? (st.customTextColor ?? '#2962ff') : kind === 'text' ? st.color : (st.textColor ?? st.color)) ?? '#ffffff'
  const setColor = (color: string) =>
    range
      ? patchStyle({ customTextColor: color })
      : kind === 'text'
        ? patchStyle({ color })
        : patchStyle({ textColor: color })
  const size = range ? (st.customTextSize ?? 12) : (st.fontSize ?? 14)
  const setSize = (next: number) => (range ? patchStyle({ customTextSize: next }) : patchStyle({ fontSize: next }))
  const bold = !!(range ? st.customTextBold : st.bold)
  const italic = !!(range ? st.customTextItalic : st.italic)
  const tall = kind === 'text' || kind === 'callout'
  // 箭头标记的文字跟着箭头方向走，没有对齐项。
  const aligned =
    (LINE_LABEL_KINDS.has(kind) && kind !== 'arrow-marker') || kind === 'price-note' || kind === 'rectangle'

  return (
    <>
      {/* 格式一行在文字框上面：颜色、字号、粗体、斜体；便签与评论前面多一个「文字」。 */}
      <div className="kc-ds-row">
        {(kind === 'note' || kind === 'comment') && <div className="kc-ds-label">{t`文字`}</div>}
        <div className="kc-ds-inputs">
          {kind !== 'signpost' && <ColorButton label={t`文字颜色`} color={colorValue} onColor={setColor} />}
          <Dropdown
            label={t`文字字号`}
            width={80}
            value={String(size)}
            options={sizeOptions(FONT_SIZES, String(size))}
            onChange={(next) => setSize(Number(next))}
          />
          {kind !== 'comment' && (
            <FontStyleToggles
              bold={bold}
              italic={italic}
              onBold={() => (range ? patchStyle({ customTextBold: !bold }) : patchStyle({ bold: !bold }))}
              onItalic={() => (range ? patchStyle({ customTextItalic: !italic }) : patchStyle({ italic: !italic }))}
            />
          )}
        </div>
      </div>
      <textarea
        className={inputClass({ multiline: true, className: `kc-ds-textarea${tall ? ' tall' : ''}` })}
        rows={tall ? 9 : 5}
        aria-label={t`文字`}
        placeholder={t`添加文字`}
        value={value}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      {aligned && (
        <SettingsRow label={t`文字对齐`}>
          <Dropdown
            label={t`文字的垂直对齐`}
            value={vertTitle(st.vertLabelsAlign ?? labelVertDefault(kind), kind)}
            options={[
              ['Top', label('Top')],
              kind === 'rectangle' ? ['Inside', label('Inside')] : ['Middle', label('Middle')],
              ['Bottom', label('Bottom')],
            ]}
            onChange={(next) => patchStyle({ vertLabelsAlign: vertAlignFromTitle(next) })}
          />
          <Dropdown
            label={t`文字的水平对齐`}
            value={capitalize(st.horzLabelsAlign ?? 'center')}
            options={horz}
            onChange={(next) => patchStyle({ horzLabelsAlign: next.toLowerCase() as 'left' | 'center' | 'right' })}
          />
        </SettingsRow>
      )}
      {/* 垂直线「文字方向」（出厂垂直）。 */}
      {kind === 'vertical-line' && (
        <SettingsRow label={t`文字方向`}>
          <Dropdown
            label={t`文字方向`}
            value={st.textOrientation === 'horizontal' ? 'Horizontal' : 'Vertical'}
            options={[
              ['Vertical', label('Vertical')],
              ['Horizontal', label('Horizontal')],
            ]}
            onChange={(next) => patchStyle({ textOrientation: next === 'Horizontal' ? 'horizontal' : 'vertical' })}
          />
        </SettingsRow>
      )}
      {TEXT_BOX_KINDS.has(kind) && <TextBoxRows />}
    </>
  )
}
