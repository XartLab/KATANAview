// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/external-widget.css'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { useThemeRevision } from '../../styles/appearance'
import { Button } from '../../ui/Button'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { DEFAULT_WIDGET, isWidgetId, scriptUrl, widgetConfig, widgetName, type WidgetId } from './external-widget-model'
import { WidgetSourceBar } from './WidgetSourceBar'

// 外部小组件（#727，决策记录 0040）：在格子里嵌一个 TradingView 官方小组件，只做参考。
// 嵌法照 TradingView 的 iframe 格式（tradingview.com/widget-docs/widget-formats/，2026-10-26 读）：容器里放一个 script，
// src 是 TradingView 的加载脚本、内容是 JSON 配置；脚本经 document.currentScript 找到自己，换成指向 tradingview-widget.com 的 iframe。
// 脚本运行时从 TradingView 加载，不进仓库。不参与联动、告警、纪律规则与 Agent 判断：不读面板的品种与联动组，也不往外发任何东西。
// 连不上（脚本加载失败、浏览器离线）显示空态「连不上 TradingView」，不白屏；恢复联网自动重试，也能手动重试。

const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

/** 面板底色：取 token（--bg-100，跟别的面板一样），交给能设底色的小组件。 */
const panelBackground = (element: Element) => getComputedStyle(element).getPropertyValue('--kc-surface').trim()

export function ExternalWidgetBody({ ctx, failed: initialFailed }: { ctx: PanelContext; failed?: boolean }) {
  const { t, i18n } = useLingui()
  // 小组件的语言、配色跟界面（#1298）：换了语言或主题就重新加载一次。
  const locale = i18n.locale
  const themeRevision = useThemeRevision()
  const host = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(() => initialFailed ?? browserOffline())
  const [attempt, setAttempt] = useState(0)
  const widget: WidgetId = isWidgetId(ctx.settings.widget) ? ctx.settings.widget : DEFAULT_WIDGET
  const symbol = typeof ctx.settings.tvSymbol === 'string' ? ctx.settings.tvSymbol : ''
  const market = ctx.market
  const name = widgetName(widget)
  // 换了小组件、代码或市场就是另一次加载：上一次的失败不带过来，在线就直接去取新的（照 React 文档「props 变了在渲染时调整状态」）。
  const load = `${widget}\n${symbol}\n${market}`
  const [shownLoad, setShownLoad] = useState(load)
  if (shownLoad !== load) {
    setShownLoad(load)
    setFailed(browserOffline())
  }

  // 断网 → 空态；恢复联网 → 再试一次。
  useEffect(() => {
    const offline = () => setFailed(true)
    const online = () => {
      setFailed(false)
      setAttempt((value) => value + 1)
    }
    window.addEventListener('offline', offline)
    window.addEventListener('online', online)
    return () => {
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', online)
    }
  }, [])

  // 插入 TradingView 的容器与加载脚本；换小组件、改代码、重试时整个换掉。
  useEffect(() => {
    const element = host.current
    if (!element || failed) return
    const config = widgetConfig({
      widget,
      symbol,
      market,
      palette: { background: panelBackground(element) },
      locale,
      theme: document.documentElement.dataset.theme,
    })
    const container = document.createElement('div')
    container.className = 'tradingview-widget-container'
    const slot = document.createElement('div')
    slot.className = 'tradingview-widget-container__widget'
    const script = document.createElement('script')
    script.type = 'text/javascript'
    script.src = scriptUrl(widget)
    script.async = true
    script.textContent = JSON.stringify(config)
    script.addEventListener('error', () => setFailed(true))
    container.append(slot, script)
    element.replaceChildren(container)
    return () => element.replaceChildren()
  }, [widget, symbol, market, failed, attempt, locale, themeRevision])

  const retry = () => {
    setFailed(false)
    setAttempt((value) => value + 1)
  }

  return (
    <div className="kc-xwidget" role="region" aria-label={t`外部小组件：${name}`}>
      <WidgetSourceBar name={name} />
      {failed ? (
        <PanelState
          title={t`连不上 TradingView`}
          actions={
            <Button size="sm" onClick={retry}>
              {t`重试`}
            </Button>
          }
        >
          <p>{t`外部小组件的数据和画面都来自 TradingView，要联网才能显示。`}</p>
        </PanelState>
      ) : (
        <div className="kc-xwidget-host" ref={host} data-widget={widget} />
      )}
    </div>
  )
}
