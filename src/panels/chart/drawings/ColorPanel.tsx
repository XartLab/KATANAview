// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/ColorPanel.tsx，取自 28b5ede（2026-10-22）。
// 改写：颜色面板。调色板模式：8 行色块（第 1 行灰阶，第 2 行基色，之后由浅到深），一行自定义颜色，末尾是「+」；
// 「不透明度」滑块加数字框；T5 设置窗用的变体还有「粗细」「线型」两节。自定义模式：色相条加饱和度方块加十六进制框，「添加」后回到调色板。
// 改动：自定义颜色存进个人偏好（kv 换成 PanelHost 的 drawingToolsAction）；不透明度用 src/ui 的滑块与数字框；
// 色块、取色方块的外观是我们的（panel.css 的 kc-cp-*），不搬 OpenTrader 的 CSS。

import { applyOpacity, parseColor, type LineStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState, type PointerEvent } from 'react'
import { Button } from '../../../ui/Button'
import { NumberInput } from '../../../ui/NumberInput'
import { Slider } from '../../../ui/Slider'
import { TextInput } from '../../../ui/TextInput'
import { usePanelHost } from '../../kit/host'
import { hexToHsv, hsvToHex } from './color-hsv'
import { LINE_STYLE_DASH, LINE_WIDTHS } from './drawing-style-options'
import { COLOR_ROWS } from './drawing-palette'

// 空串是「颜色不一致」，哪一块都不算当前色（OpenTrader 把它当黑色，黑色块会亮着，这里改了）。
const sameHex = (a: string, b: string) => b !== '' && parseColor(a).hex === parseColor(b).hex
const clamp01 = (n: number) => Math.max(0, Math.min(1, n))

type Props = {
  /** 现在的颜色（十六进制或 rgba()）；多个对象颜色不一致时给空串。 */
  value: string
  onChange: (color: string) => void
  /** 点了色块或自定义「添加」之后：宿主的弹层可以关了。 */
  onPicked?: () => void
  /** 不画「不透明度」一节。 */
  noOpacity?: boolean
  /** 画「粗细」一节（设置窗用）。 */
  thickness?: number
  onThickness?: (width: number) => void
  /** 画「线型」一节（设置窗用）。 */
  lineStyle?: LineStyle
  onLineStyle?: (style: LineStyle) => void
}

export function ColorPanel({
  value,
  onChange,
  onPicked,
  noOpacity,
  thickness,
  onThickness,
  lineStyle,
  onLineStyle,
}: Props) {
  const { t } = useLingui()
  const host = usePanelHost()
  const custom = useSelector(host.store, (state) => state.prefs.drawingTools.customColors)
  const [mode, setMode] = useState<'palette' | 'custom'>('palette')
  const [opacity, setOpacity] = useState(() => parseColor(value).opacity)
  const hex = parseColor(value).hex

  const pick = (color: string) => {
    onChange(applyOpacity(parseColor(color).hex, opacity))
    onPicked?.()
  }
  const changeOpacity = (next: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(next)))
    setOpacity(clamped)
    onChange(applyOpacity(hex, clamped))
  }

  if (mode === 'custom')
    return (
      <CustomPicker
        initial={hex}
        onAdd={(color) => {
          host.drawingToolsAction({ type: 'addCustomColor', color })
          onChange(applyOpacity(color, opacity))
          setMode('palette')
          onPicked?.()
        }}
      />
    )

  const swatch = (color: string) => (
    <button
      type="button"
      key={color}
      aria-label={color}
      aria-pressed={sameHex(color, value)}
      className="kc-cp-swatch"
      style={{ backgroundColor: color }}
      onClick={() => pick(color)}
    />
  )
  return (
    <div className="kc-cp">
      <div className="kc-cp-grid" role="group" aria-label={t`颜色`}>
        {COLOR_ROWS.map((row, index) => (
          <div key={index} className={`kc-cp-row${index === 1 ? ' gap' : ''}`}>
            {row.map(swatch)}
          </div>
        ))}
        <div className="kc-cp-row">
          {custom.map(swatch)}
          <button
            type="button"
            className="kc-cp-swatch add"
            title={t`添加自定义颜色`}
            aria-label={t`添加自定义颜色`}
            onClick={() => setMode('custom')}
          >
            +
          </button>
        </div>
      </div>

      {!noOpacity && (
        <>
          <div className="kc-cp-title">{t`不透明度`}</div>
          <div className="kc-cp-opacity">
            <Slider value={opacity} min={0} max={100} onValue={changeOpacity} label={t`不透明度`} />
            <NumberInput
              value={opacity}
              onValue={changeOpacity}
              min={0}
              max={100}
              unit="%"
              size="sm"
              width={64}
              label={t`不透明度百分比`}
            />
          </div>
        </>
      )}

      {onThickness && (
        <>
          <div className="kc-cp-title">{t`粗细`}</div>
          <div className="kc-cp-items" role="radiogroup" aria-label={t`粗细`}>
            {LINE_WIDTHS.map((width) => (
              <Button
                variant="ghost"
                key={width}
                role="radio"
                aria-checked={thickness === width}
                aria-label={`${width}px`}
                className="kc-cp-item"
                onClick={() => onThickness(width)}
              >
                <span className="kc-cp-bar" style={{ borderTopWidth: width }} />
              </Button>
            ))}
          </div>
        </>
      )}

      {onLineStyle && (
        <>
          <div className="kc-cp-title">{t`线型`}</div>
          <div className="kc-cp-items" role="radiogroup" aria-label={t`线型`}>
            {(['solid', 'dashed', 'dotted'] as const).map((style) => (
              <Button
                variant="ghost"
                key={style}
                role="radio"
                aria-checked={lineStyle === style}
                aria-label={style === 'solid' ? t`实线` : style === 'dashed' ? t`虚线` : t`点线`}
                className="kc-cp-item"
                onClick={() => onLineStyle(style)}
              >
                <svg width="30" height="12" fill="none" aria-hidden="true">
                  <path
                    d="M1 6h28"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeDasharray={LINE_STYLE_DASH[style]}
                  />
                </svg>
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** 自定义取色：饱和度方块加竖的色相条，十六进制框，「添加」。 */
function CustomPicker({ initial, onAdd }: { initial: string; onAdd: (hex: string) => void }) {
  const { t } = useLingui()
  const [hsv, setHsv] = useState(() => hexToHsv(initial))
  // 十六进制框跟着取色走，但打字时可以先写不完整的，提交（失焦、回车）才解析。
  const [text, setText] = useState(() => initial.replace('#', '').toLowerCase())
  const current = hsvToHex(hsv.h, hsv.s, hsv.v)

  const move = (next: { h: number; s: number; v: number }) => {
    setHsv(next)
    setText(hsvToHex(next.h, next.s, next.v).replace('#', '').toLowerCase())
  }
  const commitText = (raw: string) => {
    const match = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(raw.trim())
    if (match) move(hexToHsv('#' + match[1]))
    else setText(current.replace('#', '').toLowerCase())
  }

  // 按下去开始拖，pointer capture 让指针出了方块也继续跟。
  const drag = (apply: (event: PointerEvent<HTMLDivElement>, rect: DOMRect) => void) => ({
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId)
      apply(event, event.currentTarget.getBoundingClientRect())
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId))
        apply(event, event.currentTarget.getBoundingClientRect())
    },
  })

  return (
    <div className="kc-cp-custom">
      <div className="kc-cp-custom-form">
        <div className="kc-cp-custom-preview" style={{ backgroundColor: current }} />
        <TextInput
          size="sm"
          value={text}
          aria-label={t`十六进制颜色`}
          onChange={(event) => setText(event.currentTarget.value)}
          onBlur={(event) => commitText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitText(event.currentTarget.value)
          }}
        />
        <Button size="sm" variant="primary" onClick={() => onAdd(current)}>
          {t`添加`}
        </Button>
      </div>
      <div className="kc-cp-custom-area">
        <div
          className="kc-cp-sat"
          style={{ backgroundColor: hsvToHex(hsv.h, 1, 1) }}
          {...drag((event, rect) =>
            move({
              ...hsv,
              s: clamp01((event.clientX - rect.left) / rect.width),
              v: clamp01(1 - (event.clientY - rect.top) / rect.height),
            }),
          )}
        >
          <div className="kc-cp-sat-pointer" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
        </div>
        <div
          className="kc-cp-hue"
          {...drag((event, rect) =>
            move({ ...hsv, h: Math.min(359.9, clamp01((event.clientY - rect.top) / rect.height) * 360) }),
          )}
        >
          <div className="kc-cp-hue-pointer" style={{ top: `${(hsv.h / 360) * 100}%` }} />
        </div>
      </div>
    </div>
  )
}
