// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/LineEndSelect.tsx 的 LineGlyphSelect 改写，取自 28b5ede（2026-10-22）。
// 设置窗里单独的线宽、线型下拉（档位线的「线」、艾略特的波浪线宽）：触发件画当前的线，点开就是 #1054 的线宽菜单、线型菜单（WidthPopover、StylePopover），不另做一套。

import type { LineStyle } from '@katanaview/chart'
import { ChevronDown } from 'lucide-react'
import { selectClass } from '../../../../ui/Select'
import { LINE_STYLE_DASH } from '../drawing-style-options'
import { StylePopover } from '../StylePopover'
import { WidthPopover } from '../WidthPopover'

export function LineGlyphSelect(
  props:
    | { kind: 'width'; value: number; onChange: (width: number) => void }
    | { kind: 'style'; value: LineStyle; onChange: (style: LineStyle) => void },
) {
  if (props.kind === 'width') {
    return (
      <WidthPopover value={props.value} onPick={props.onChange} className={selectClass('kc-ds-glyph')}>
        <svg width="28" height="12" aria-hidden="true">
          <rect y={6 - props.value / 2} width="28" height={props.value} rx={props.value / 2} fill="currentColor" />
        </svg>
        <ChevronDown />
      </WidthPopover>
    )
  }
  return (
    <StylePopover value={props.value} onPick={props.onChange} className={selectClass('kc-ds-glyph')}>
      <svg width="28" height="12" fill="none" aria-hidden="true">
        <path d="M1 6h26" stroke="currentColor" strokeWidth="2" strokeDasharray={LINE_STYLE_DASH[props.value]} />
      </svg>
      <ChevronDown />
    </StylePopover>
  )
}
