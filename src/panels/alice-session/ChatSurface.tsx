// SPDX-License-Identifier: AGPL-3.0-only
import { ThreadPrimitive } from '@assistant-ui/react'
import { useHoverIntent } from '@katana-ui/react'
import { useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

// 输入框里的链接由 CodeMirror 创建，消息里的链接由 React 创建。两处共用一份悬停预览。
const snapshotLink = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>('.kc-chat-ref[aria-description]') : null

export function ChatSurface({ children }: { children: ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const { active, set, hover } = useHoverIntent()
  const bubble = useRef<HTMLDivElement>(null)
  const close = useEffectEvent(() => set(false, 0))

  useLayoutEffect(() => {
    const el = bubble.current
    if (!active || !anchor || !el) return
    const rect = anchor.getBoundingClientRect()
    if (!rect.width) return close()
    const gap = 10
    const edge = 12
    const center = rect.left + rect.width / 2
    const width = el.offsetWidth
    const left = Math.max(edge, Math.min(center - width / 2, window.innerWidth - width - edge))
    // 尖角对着链接，竖向让开整段问题。长消息占满屏幕时才贴着链接展开。
    const paragraph = anchor.closest('.kc-chat-user p, .cm-line')!.getBoundingClientRect()
    const room = Math.max(paragraph.top, window.innerHeight - paragraph.bottom)
    const bounds = room >= el.offsetHeight + gap + edge ? paragraph : rect
    const above = bounds.top > window.innerHeight - bounds.bottom
    el.style.left = `${left}px`
    el.style.setProperty('--tip-x', `${center - left}px`)
    el.dataset.side = above ? 'top' : 'bottom'
    el.style.bottom = above ? `${window.innerHeight - bounds.top + gap}px` : 'auto'
    el.style.top = above ? 'auto' : `${bounds.bottom + gap}px`

    // 滚动原文、删掉链接、收起浮窗时不留下悬空的气泡。气泡自己可以滚动和选字。
    const observer = new ResizeObserver(() => {
      if (!anchor.getClientRects().length) close()
    })
    observer.observe(anchor)
    const dismiss = (event: Event) => {
      if (!(event.target instanceof Node && el.contains(event.target))) close()
    }
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('keydown', dismiss, true)
    window.addEventListener('pointerdown', dismiss, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('keydown', dismiss, true)
      window.removeEventListener('pointerdown', dismiss, true)
    }
  }, [active, anchor])

  return (
    <ThreadPrimitive.Root
      className="kc-chat"
      onPointerOver={(event) => {
        if (event.buttons || event.pointerType === 'touch') return
        const link = snapshotLink(event.target)
        if (!link) return
        setAnchor(link)
        hover.onPointerEnter(event)
      }}
      onPointerOut={(event) => {
        if (snapshotLink(event.target)) hover.onPointerLeave(event)
      }}
      onFocus={(event) => {
        const link = snapshotLink(event.target)
        if (!link?.matches(':focus-visible')) return
        setAnchor(link)
        set(true, 0)
      }}
      onBlur={(event) => {
        if (snapshotLink(event.target)) set(false, 0)
      }}
    >
      {children}
      {active &&
        anchor &&
        createPortal(
          <div className="kc-chat-snapshot" ref={bubble} role="tooltip" {...hover}>
            <div>{anchor.getAttribute('aria-description')}</div>
          </div>,
          document.body,
        )}
    </ThreadPrimitive.Root>
  )
}
