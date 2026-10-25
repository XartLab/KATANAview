// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT）src/window/drawings/overlay/table.tsx，取自 28b5ede（2026-10-22）改写成 React：
// 表格单元格的行内编辑框（盖在活动格上，字号、颜色、对齐跟表格一致）和插入、删除行列。按键：Tab / Shift+Tab 换格、Esc 取消、
// 失焦确认；Enter 确认、Shift+Enter 换行照 lightweight-charts-drawing（取自 0291d9c）demo/demo.ts（OpenTrader 里 Enter 是格内换行，
// 改字当场写进图形）。行列增删在 OpenTrader 走右键菜单，这里（右键菜单另有票）先放在编辑框上方一条小按钮。
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { Button } from '../../ui/Button'
import type { TableEdit, TableOpName } from './use-drawings'
import type { TextEditEnd } from './drawing-text'

/** 单元格里字离格边的距离：边线 1 + 内边距 8（图表包 table.ts 的 TABLE_BORDER、TABLE_PAD）。 */
const INSET = 9
/** 小按钮条的高度，放不进格子上方时放到格子下面。 */
const BAR = 28

export function DrawingTableEdit({
  edit,
  onEnd,
  onMove,
  onOp,
}: {
  edit: TableEdit
  onEnd: (typed: string, how: TextEditEnd) => void
  onMove: (typed: string, back: boolean) => void
  onOp: (typed: string, op: TableOpName) => void
}) {
  const { t } = useLingui()
  const field = useRef<HTMLTextAreaElement>(null)
  // 收场只一次：Enter、Tab 之后输入框被摘掉会再触发一次失焦。
  const ended = useRef(false)
  useEffect(() => {
    const el = field.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  const finish = (act: (typed: string) => void, refocus = true) => {
    if (ended.current) return
    ended.current = true
    const el = field.current
    const plot = el?.closest<HTMLElement>('.kc-chart-plot')
    act(el?.value ?? edit.before)
    if (refocus) plot?.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Tab') {
      event.preventDefault()
      // 换格后新的编辑框要拿焦点，不把焦点还给图。
      finish((typed) => onMove(typed, event.shiftKey), false)
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      finish((typed) => onEnd(typed, 'commit'))
    } else if (event.key === 'Escape') {
      event.preventDefault()
      finish((typed) => onEnd(typed, 'cancel'))
    }
  }
  const { box } = edit
  const above = box.top >= BAR + 4
  // 点小按钮不让输入框失焦：先把格子里的字存下再做行列操作。
  const keepFocus = (event: PointerEvent) => event.preventDefault()
  const op = (name: TableOpName) => finish((typed) => onOp(typed, name))
  return (
    <>
      <textarea
        ref={field}
        className="kc-table-cell-edit"
        aria-label={t`表格单元格`}
        spellCheck={false}
        defaultValue={edit.before}
        style={{
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
          padding: INSET,
          fontSize: edit.fontSize,
          color: edit.color,
          caretColor: edit.color,
          background: edit.background,
          textAlign: edit.align,
        }}
        onKeyDown={onKeyDown}
        onBlur={() => finish((typed) => onEnd(typed, 'commit'), false)}
        onPointerDown={(event) => event.stopPropagation()}
      />
      <div
        className="kc-table-ops"
        role="toolbar"
        aria-label={t`表格行列`}
        style={{ left: box.left, top: above ? box.top - BAR - 4 : box.top + box.height + 4 }}
        onPointerDown={keepFocus}
      >
        <Button size="sm" onClick={() => op('insert-column')}>{t`插入列`}</Button>
        <Button size="sm" onClick={() => op('insert-row')}>{t`插入行`}</Button>
        <Button size="sm" disabled={edit.cols <= 1} onClick={() => op('remove-column')}>{t`删除列`}</Button>
        <Button size="sm" disabled={edit.rows <= 1} onClick={() => op('remove-row')}>{t`删除行`}</Button>
      </div>
    </>
  )
}
