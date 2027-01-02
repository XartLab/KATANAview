// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT）src/window/drawings/overlay/text-edit.tsx，取自 28b5ede（2026-10-22）改写成 React：
// 文字类图形落点与双击时的行内编辑框。按键：Enter 确认、Esc 取消、失焦确认；Shift+Enter 换行照 lightweight-charts-drawing（取自 0291d9c）
// demo/demo.ts 的行内编辑器（OpenTrader 的是单行 input）。外观换成我们的 token。
import { Textarea } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { MessageDescriptor } from '@lingui/core'
import type { TextEditEnd } from './drawing-text'

/** 框的左上角离落点的偏移：0 让编辑框盖在图形自己的文字框上（截图里量过：OpenTrader 的 y - 12 在我们的画法下高出一截）。 */
const LIFT = 0

export function DrawingTextEdit({
  at,
  initial,
  hint,
  onEnd,
}: {
  /** 编辑框的锚点（图表区内的 CSS 像素）。 */
  at: { x: number; y: number }
  initial: string
  hint: MessageDescriptor
  onEnd: (text: string, how: TextEditEnd) => void
}) {
  const { i18n } = useLingui()
  const [value, setValue] = useState(initial)
  const field = useRef<HTMLTextAreaElement>(null)
  // Enter 之后输入框被摘掉会再触发一次失焦：只收一次场。
  const ended = useRef(false)
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  const end = (how: TextEditEnd) => {
    if (ended.current) return
    ended.current = true
    onEnd(field.current?.value ?? value, how)
  }
  // 用键收场后焦点回到图上，接着按 Delete 删图形之类的键才到得了图。
  const endByKey = (how: TextEditEnd) => {
    const plot = field.current?.closest<HTMLElement>('.kc-chart-plot')
    end(how)
    plot?.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // 键不往图上冒：字母不开品种搜索，Esc 不取消绘图层的选中。
    event.stopPropagation()
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      endByKey('commit')
    } else if (event.key === 'Escape') {
      event.preventDefault()
      endByKey('cancel')
    }
  }
  return (
    <Textarea
      variant="bare"
      ref={field}
      className="kc-drawing-text-edit"
      aria-label={i18n._(hint)}
      placeholder={i18n._(hint)}
      rows={Math.max(1, value.split('\n').length)}
      spellCheck={false}
      value={value}
      style={{ left: at.x, top: at.y - LIFT }}
      onChange={(event) => setValue(event.currentTarget.value)}
      onKeyDown={onKeyDown}
      onBlur={() => end('commit')}
      onPointerDown={(event) => event.stopPropagation()}
    />
  )
}
