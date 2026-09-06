'use client'

// TradingView 官方 iframe 形态 widget 的通用宿主（CERE-357）。
// 见 lib/tradingview-widgets/script-loader.ts mountIframeWidgetScript 顶部注释：
// TV 的脚本会把 `.tradingview-widget-container__widget` 整个节点 outerHTML 替换掉，
// 所以这里的宿主 div 绝不能被 React 当成受管子树——JSX 里只放一个空 ref div，
// 其余结构全部交给 mountIframeWidgetScript 用纯 DOM API 搭建/清理。

import { useEffect, useRef, useState } from 'react'
import { mountIframeWidgetScript } from '@/lib/tradingview-widgets/script-loader'
import type { TvWidgetLoadState } from '@/lib/tradingview-widgets/types'
import styles from './tv-widget-chrome.module.css'

export function TvIframeWidget({
  scriptSrc,
  config,
  height,
  label,
}: {
  scriptSrc: string
  config: Record<string, unknown>
  /** 有界渲染：调用方必须给出固定高度，不做无界自增长。 */
  height: number | string
  /** 品牌链接文案前缀，如"公司概况"。 */
  label: string
}) {
  const outerRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<TvWidgetLoadState>('loading')
  const [retryToken, setRetryToken] = useState(0)
  const configKey = JSON.stringify(config)

  useEffect(() => {
    const outer = outerRef.current
    if (!outer) return
    setState('loading')
    return mountIframeWidgetScript(
      outer,
      scriptSrc,
      config,
      label,
      () => setState('embedded'),
      () => setState('error'),
    )
    // configKey 是 config 的稳定序列化形式，代替把整个对象放进依赖数组
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scriptSrc, configKey, label, retryToken])

  return (
    <div className={styles.frame} style={{ height }} data-testid="tv-iframe-widget-frame">
      <div ref={outerRef} style={{ height: '100%' }} data-testid="tv-widget-host" />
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
