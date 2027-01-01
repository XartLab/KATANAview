// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'

// KatanaUI 的模态窗口用 popover 展示，开着时标有 aria-modal；原生 showModal 的命中 :modal。
const MODAL = 'dialog:modal, [aria-modal="true"][data-state="open"]'

const topModal = () => [...document.querySelectorAll<HTMLElement>(MODAL)].at(-1) ?? null

/** 当前最上面那个开着的模态弹窗，没有是 null。 */
export function useTopModal(): HTMLElement | null {
  const [modal, setModal] = useState<HTMLElement | null>(null)
  useEffect(() => {
    let frame = 0
    const check = () => {
      frame = 0
      setModal(topModal())
    }
    const observer = new MutationObserver(() => {
      frame ||= requestAnimationFrame(check)
    })
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributeFilter: ['data-state', 'aria-modal', 'open'],
    })
    check()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [])
  return modal
}

/** popover 挂上就升到顶层：不被弹窗裁切，也排在遮罩上面。 */
export function raise(element: HTMLElement | null) {
  // 对话框正好在这一刻关掉：元素已经不在页面上，没有可抬的。
  if (element?.isConnected && !element.matches(':popover-open')) element.showPopover()
}
