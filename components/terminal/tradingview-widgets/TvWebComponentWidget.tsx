'use client'

// TradingView 官方 Web Component 形态 widget 的通用宿主（CERE-357）。
// 自定义元素脚本按 src 全局去重加载一次（见 lib/tradingview-widgets/script-loader.ts），
// 元素实例本身随面板挂载/卸载正常创建/移除，不跨实例复用。

import { useEffect, useRef, useState } from 'react'
import { ensureWebComponentDefined } from '@/lib/tradingview-widgets/script-loader'
import type { TvWidgetLoadState } from '@/lib/tradingview-widgets/types'
import styles from './tv-widget-chrome.module.css'

export type TvLinkOpenContext = { symbol?: string; interval?: string }

export function TvWebComponentWidget({
  tagName,
  scriptSrc,
  attrs,
  height,
  label,
  /** 只有 custom-links 教程明确记录 tv-link-open 事件的 widget 才应传入；未文档化的事件不得假设存在。 */
  onLinkOpen,
}: {
  tagName: string
  scriptSrc: string
  attrs: Record<string, string>
  height: number | string
  label: string
  onLinkOpen?: (ctx: TvLinkOpenContext) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<TvWidgetLoadState>('loading')
  const [retryToken, setRetryToken] = useState(0)
  const attrsKey = JSON.stringify(attrs)

  useEffect(() => {
    let cancelled = false
    let cleanupListener: (() => void) | null = null
    const host = hostRef.current
    if (!host) return
    setState('loading')
    host.replaceChildren()

    ensureWebComponentDefined(tagName, scriptSrc)
      .then(() => {
        if (cancelled || !host) return
        const el = document.createElement(tagName)
        for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
        if (onLinkOpen) {
          const handler = (event: Event) => {
            const detail = (event as CustomEvent).detail as { context?: TvLinkOpenContext } | undefined
            if (!detail?.context) return
            event.preventDefault()
            onLinkOpen(detail.context)
          }
          el.addEventListener('tv-link-open', handler)
          cleanupListener = () => el.removeEventListener('tv-link-open', handler)
        }
        host.replaceChildren(el)
        setState('embedded')
      })
      .catch(() => {
        if (!cancelled) setState('error')
      })

    return () => {
      cancelled = true
      cleanupListener?.()
      host.replaceChildren()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagName, scriptSrc, attrsKey, retryToken])

  return (
    <div className={styles.frame} style={{ height }} data-testid="tv-wc-widget-frame">
      <div className={styles.widgetHost} ref={hostRef} data-testid="tv-widget-host" />
      <div className={`tradingview-widget-copyright ${styles.copyright}`}>
        <a href="https://www.tradingview.com/" rel="noopener nofollow" target="_blank">
          <span>{label} · 由 TradingView 提供</span>
        </a>
      </div>
      {state === 'loading' && (
        <div className={styles.overlay} data-testid="tv-widget-loading">
          <md-icon aria-hidden="true">progress_activity</md-icon>
          <span className="md-typescale-label-small">加载外部内容…</span>
        </div>
      )}
      {state === 'error' && (
        <div className={styles.overlay} data-testid="tv-widget-error">
          <md-icon aria-hidden="true">error</md-icon>
          <span className="md-typescale-label-small">
            外部内容加载失败（网络或拦截器阻断），非本终端行情连接问题
          </span>
          <button
            type="button"
            className={styles.retryBtn}
            onClick={() => setRetryToken((t) => t + 1)}
          >
            重试
          </button>
        </div>
      )}
    </div>
  )
}
