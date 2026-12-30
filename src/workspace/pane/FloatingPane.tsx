// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ExternalLink, Minimize2 } from 'lucide-react'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { addAppWindow } from '../../hotkeys/app-windows'
import { installWorkspaceScroll } from '../../styles/workspace-scroll'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'

const Floating = createContext<{ detached: boolean; toggle: () => void } | null>(null)

export function FloatButton() {
  const state = useContext(Floating)
  const { t } = useLingui()
  if (!state) return null
  return (
    <IconButton label={state.detached ? t`停靠回工作区` : t`移到浮窗`} onClick={state.toggle}>
      {state.detached ? <Minimize2 /> : <ExternalLink />}
    </IconButton>
  )
}

// 浮窗只接管既有 DOM。没有第二个工作区、行情客户端或执行网关，来回移动不卸载订单草稿。
function mountWindow(child: Window, host: HTMLElement, home: HTMLElement) {
  const doc = child.document
  // 空白窗口没有 doctype，会按怪异模式排版：行高算法跟主窗口不同，图例的数字和标签对不齐。先写一个再挂样式。
  doc.open()
  doc.write('<!doctype html><html><head></head><body></body></html>')
  doc.close()
  const source = home.ownerDocument
  const syncStyles = () => {
    const title = doc.title
    doc.head.replaceChildren(
      ...Array.from(source.querySelectorAll('head style,head link[rel="stylesheet"]'), (n) => n.cloneNode(true)),
    )
    doc.title = title
    doc.documentElement.className = source.documentElement.className
    doc.documentElement.lang = source.documentElement.lang
    for (const a of source.documentElement.attributes)
      if (a.name.startsWith('data-') || a.name === 'style') doc.documentElement.setAttribute(a.name, a.value)
  }
  syncStyles()
  const observer = new MutationObserver((records) => {
    if (
      records.some(
        (r) =>
          r.type === 'attributes' ||
          (r.target instanceof Element && r.target.matches('style')) ||
          [...r.addedNodes, ...r.removedNodes].some(
            (n) => n instanceof Element && n.matches('style,link[rel="stylesheet"]'),
          ),
      )
    )
      syncStyles()
  })
  observer.observe(source.head, { childList: true, subtree: true, characterData: true })
  observer.observe(source.documentElement, { attributes: true })
  doc.body.className = source.body.className
  const root = doc.createElement('div')
  root.className = 'kc-app kc-dock-board'
  root.style.cssText = 'width:100vw;height:100dvh;display:block'
  const slot = doc.createElement('div')
  slot.className = 'kc-pane-slot'
  slot.dataset.panelKind = home.parentElement?.dataset.panelKind ?? ''
  root.append(slot)
  doc.body.append(root)
  slot.append(host)
  return () => observer.disconnect()
}

function updateTitle(doc: Document, title: string) {
  doc.title = title
}

export function FloatingPane({
  paneId,
  onDetached,
  title,
  children,
}: {
  paneId: string
  /** 移进浮窗、停靠回来（含浮窗被关、格子没了）时告诉画布：浮窗里的面板一直看得见，选联动主面板要算上。 */
  onDetached: (paneId: string, detached: boolean) => void
  title: string
  children: ReactNode
}) {
  const { t } = useLingui()
  const home = useRef<HTMLDivElement>(null)
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const [popup, setPopup] = useState<Window | null>(null)
  const [blocked, setBlocked] = useState(false)
  useLayoutEffect(() => {
    const parent = home.current!
    const node = parent.ownerDocument.createElement('div')
    node.style.display = 'contents'
    parent.append(node)
    setHost(node)
    return () => node.remove()
  }, [])
  useLayoutEffect(() => {
    if (!popup) return
    onDetached(paneId, true)
    return () => onDetached(paneId, false)
  }, [popup, paneId, onDetached])
  useLayoutEffect(() => {
    if (!popup || !host) return
    const parent = home.current!
    const dock = () => {
      parent.append(host)
      setPopup(null)
    }
    const close = () => popup.close()
    const disconnect = mountWindow(popup, host, parent)
    const stopScroll = installWorkspaceScroll(popup.document)
    const forget = addAppWindow(popup)
    popup.addEventListener('pagehide', dock, { once: true })
    window.addEventListener('pagehide', close)
    return () => {
      popup.removeEventListener('pagehide', dock)
      window.removeEventListener('pagehide', close)
      forget()
      stopScroll()
      disconnect()
      parent.append(host)
      close()
    }
  }, [popup, host])
  useEffect(() => {
    if (popup && !popup.closed) updateTitle(popup.document, title)
  }, [title, popup])
  function toggle() {
    if (popup) {
      setPopup(null)
      return
    }
    const rect = home.current!.parentElement!.getBoundingClientRect()
    const next = window.open('', '_blank', `popup,width=${Math.round(rect.width)},height=${Math.round(rect.height)}`)
    setBlocked(!next || next.closed)
    if (next && !next.closed) setPopup(next)
  }
  return (
    <>
      <div ref={home} style={{ display: 'contents' }} />
      {host &&
        createPortal(<Floating.Provider value={{ detached: !!popup, toggle }}>{children}</Floating.Provider>, host)}
      {popup && (
        <div
          style={{
            display: 'grid',
            placeContent: 'center',
            textAlign: 'center',
            gap: 'var(--space-2)',
            height: '100%',
          }}
        >
          <strong>{title}</strong>
          <Button size="sm" onClick={() => popup.focus()}>{t`定位浮窗`}</Button>
          <Button size="sm" onClick={toggle}>{t`停靠回工作区`}</Button>
        </div>
      )}
      {blocked && (
        <div
          role="alert"
          style={{ position: 'absolute', insetInline: 0, top: 0, background: 'var(--bg-300)', zIndex: 1 }}
        >
          {t`浮窗被拦截，请允许此站点打开弹窗`}
          <Button size="sm" onClick={() => setBlocked(false)}>{t`知道了`}</Button>
        </div>
      )}
    </>
  )
}
