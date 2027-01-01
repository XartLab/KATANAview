// SPDX-License-Identifier: AGPL-3.0-only
import { menuContainerClass, menuRowClass, menuSeparatorClass } from '@katana-ui/react'
import { msg } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { catalogs, i18n } from '../../i18n/i18n'
import { INSPECT_LOCALE } from '../../i18n/locale'
import type { ConsoleController } from '../../workspace/store'
import { pickLabel } from '../inspect-target'

// 检查模式下右键一条文案：菜单里有「编辑翻译…」，直接打开设置 › 翻译并定位到那条（#1513，规格 #1460 实现决定 5；参照 Blender 的右键菜单跳手册）。
// 只在界面语言选了「文案 id」时接管右键：此时每段文字都是 ⟦id⟧，从点中的文字认出是哪条（inspect-target.ts）。
// 菜单上的字取真语言的译文（catalogs.text），否则它自己也会变成 ⟦id⟧ 读不懂。

const EDIT = msg`编辑翻译…`

/** 点中的位置底下的文字和偏移：优先用浏览器的光标定位 API，没有就退到元素的整段文字。 */
function textAt(event: MouseEvent): { text: string; offset: number | null } | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  const caret = doc.caretPositionFromPoint?.(event.clientX, event.clientY)
  const node = caret?.offsetNode ?? doc.caretRangeFromPoint?.(event.clientX, event.clientY)?.startContainer
  const offset = caret?.offset ?? doc.caretRangeFromPoint?.(event.clientX, event.clientY)?.startOffset
  if (node?.nodeType === Node.TEXT_NODE && node.textContent && offset !== undefined)
    return { text: node.textContent, offset }
  const target = event.target instanceof Element ? event.target : null
  const label = target?.closest('[aria-label*="⟦"], [title*="⟦"]')
  const attribute = label?.getAttribute('aria-label') ?? label?.getAttribute('title')
  if (attribute) return { text: attribute, offset: null }
  return target?.textContent ? { text: target.textContent, offset: null } : null
}

export function InspectContextMenu({
  controller,
  onEdit,
}: {
  controller: ConsoleController
  onEdit: (id: string) => void
}) {
  const active = useSelector(
    controller.store,
    (state) => state.prefs.inspect && state.prefs.language === INSPECT_LOCALE,
  )
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; host: Element | null } | null>(null)
  const item = useRef<HTMLButtonElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!active) return
    const open = (event: MouseEvent) => {
      const found = textAt(event)
      const id = found ? pickLabel(found.text, found.offset) : null
      if (id === null) return
      event.preventDefault()
      event.stopPropagation()
      // 开着模态对话框时页面其余部分是惰性的（点不到、读屏读不到），菜单要放进最上面那个对话框里。
      const dialogs = document.querySelectorAll('[role="dialog"]')
      const host = dialogs.length > 0 ? dialogs[dialogs.length - 1] : null
      previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setMenu({ id, x: event.clientX, y: event.clientY, host })
    }
    // 捕获阶段：先于各处自己的右键菜单
    window.addEventListener('contextmenu', open, true)
    return () => window.removeEventListener('contextmenu', open, true)
  }, [active])

  useEffect(() => {
    if (!menu) return
    item.current?.focus()
    const close = (event: Event) => {
      const isEscape = event instanceof KeyboardEvent
      if (isEscape) {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
      }
      if (
        event.target instanceof Node &&
        event.type === 'pointerdown' &&
        item.current?.parentElement?.contains(event.target)
      )
        return
      setMenu(null)
      if (isEscape && previousFocus.current?.isConnected) previousFocus.current.focus()
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', close, true)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', close, true)
      window.removeEventListener('blur', close)
    }
  }, [menu])

  if (!active || !menu) return null
  const label = catalogs.text(EDIT.id ?? '') ?? i18n._(EDIT)
  const origin = menu.host?.getBoundingClientRect()
  const placed = createPortal(
    <div
      className="kc-inspect-menu"
      style={
        origin
          ? { position: 'absolute', left: menu.x - origin.left, top: menu.y - origin.top }
          : { position: 'fixed', left: menu.x, top: menu.y }
      }
    >
      <div className={menuContainerClass} role="menu" aria-label={label}>
        <button
          ref={item}
          type="button"
          role="menuitem"
          className={menuRowClass}
          onClick={() => {
            onEdit(menu.id)
            setMenu(null)
          }}
        >
          {label}
        </button>
        <div className={menuSeparatorClass} role="separator" />
        <div className={menuRowClass} role="presentation" aria-disabled="true">
          <code>{menu.id}</code>
        </div>
      </div>
    </div>,
    menu.host ?? document.body,
  )
  return placed
}
