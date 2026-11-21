// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/extension-widget.css'
import { createWidgetRealm, type Realm } from '@katana/widget-sdk/host'
import { WIDGET_ID, type RealmStop, type WidgetContext, type WidgetListing } from '@katana/widget-sdk'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { openSourceIds } from '../../connections/connection'
import { serviceLink } from '../../connections/service-sources'
import { log } from '../../logging/log'
import { useThemeRevision } from '../../styles/appearance'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { createWidgetApi } from './widget-api'
import { HOST_GESTURE_EVENTS, userOperatingWidget } from './widget-gesture'
import { parseParams } from './widget-params'
import { locateWidget } from './widget-source'
import { readWidgetAppearance, readWidgetTokens } from './widget-tokens'

// 扩展部件（规格 #2056 第 10 条、决策记录 0053）：设置里存扩展 id、部件 id 与参数；部件页由本机服务在独立子域下出，放进一个沙箱 iframe（realm），
// 一格一个。部件抛错、心跳超时、消息洪水、握手失败时只停这一格，格子写原因并给「重载」，别的格子不受影响。
// 部件自己联网取的数不经数据集：清单声明了联网域名时，格子头常驻写「扩展自取，未经数据集」，这些数不进告警、纪律规则与 Agent 判断（同 0040）。

type Phase =
  | { kind: 'loading' }
  | { kind: 'running'; definition: WidgetListing }
  | { kind: 'failed'; message: string }
  | { kind: 'stopped'; stop: RealmStop }

const SOURCE = 'panel'

export function ExtensionWidgetBody({ ctx }: { ctx: PanelContext }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const theme = useThemeRevision()
  // 本机服务的地址（跟行情同一条链路用的那个）：部件清单、页面、脚本都从它那里来；没有服务就是空态，不放样本。
  const service = useSyncExternalStore(serviceLink.subscribe, serviceLink.endpoint)
  const serviceUrl = service?.url
  const serviceToken = service?.token
  const extension = typeof ctx.settings.extension === 'string' ? ctx.settings.extension : ''
  const widget = typeof ctx.settings.widget === 'string' ? ctx.settings.widget : ''
  const chosen = WIDGET_ID.test(extension) && WIDGET_ID.test(widget)
  const container = useRef<HTMLDivElement>(null)
  const realm = useRef<Realm | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  // 换了部件或点了重载就是另一次加载：上一次的结果不带过来（照 React 文档「props 变了在渲染时调整状态」）。
  const load = `${extension}\n${widget}\n${attempt}`
  const [shownLoad, setShownLoad] = useState(load)
  if (shownLoad !== load) {
    setShownLoad(load)
    setPhase({ kind: 'loading' })
  }
  const symbol = ctx.instance.symbol
  const group = ctx.instance.group
  const interval = String(ctx.settings.interval ?? '')
  const paramsText = String(ctx.settings.params ?? '')
  const locale = i18n.locale
  const tokens = useMemo(
    () => readWidgetTokens(),
    // 主题换了要重读 CSS 变量；规则看不见 theme 是隐含依赖，所以声明它。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [theme],
  )
  const appearance = useMemo(
    () => readWidgetAppearance(),
    // 同 tokens：主题、涨跌色、透明度换了要重读根节点的开关。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [theme],
  )
  const context = useMemo<WidgetContext>(
    () => ({ symbol, group, interval, locale, params: parseParams(paramsText), tokens, appearance }),
    [symbol, group, interval, locale, paramsText, tokens, appearance],
  )

  // 最新的 ctx、上下文、连接：不让它们的变化重建 iframe（重建会丢部件的状态）。
  const latest = useEffectEvent(() => ({ ctx, context, connections, choices }))
  const resize = useEffectEvent((height: number) => {
    const frame = container.current?.querySelector('iframe')
    if (frame) frame.style.height = `${height}px`
  })

  // 宿主页上最近一次用户手势的时间（所在窗口的 performance.now 时基）。跨源 iframe 里的点击与按键不会派发到宿主文档，
  // 所以捕获阶段收到的都是宿主页上的手势；只认 isTrusted（脚本造的事件不算）。弹出窗口里 window 不是全局那个，取容器自己的。
  const lastHostGesture = useRef(Number.NEGATIVE_INFINITY)
  useEffect(() => {
    const win = chosen && serviceUrl ? container.current?.ownerDocument.defaultView : null
    if (!win) return
    const record = (event: Event) => {
      if (event.isTrusted) lastHostGesture.current = event.timeStamp
    }
    for (const type of HOST_GESTURE_EVENTS) win.addEventListener(type, record, { capture: true })
    return () => {
      for (const type of HOST_GESTURE_EVENTS) win.removeEventListener(type, record, { capture: true })
    }
  }, [chosen, serviceUrl])

  // 用户正在这一格里操作（规则与理由在 widget-gesture.ts；2026-11-21 在 Chromium 里实测沙箱 iframe 自己调 window.focus() 就能抢到焦点，
  // 所以不看焦点，决策记录 0053 的 2026-11-21 修订）。用 iframe 自己的 ownerDocument：弹出窗口里 document 不是全局那个。
  const userActive = useEffectEvent(() => {
    const frame = container.current?.querySelector('iframe')
    const win = frame?.ownerDocument.defaultView
    if (!frame || !win) return false
    return userOperatingWidget({
      hovered: frame.matches(':hover'),
      activationActive: win.navigator.userActivation.isActive,
      sinceHostGestureMs: win.performance.now() - lastHostGesture.current,
    })
  })

  useEffect(() => {
    const element = container.current
    if (!chosen || !element || !serviceUrl || !serviceToken) return
    const abort = new AbortController()
    let mine: Realm | null = null
    locateWidget(extension, widget, { url: serviceUrl, token: serviceToken }, abort.signal).then(
      ({ listing: definition, src }) => {
        if (abort.signal.aborted) return
        mine = createWidgetRealm({
          container: element,
          src,
          context: latest().context,
          title: definition.name,
          api: createWidgetApi({
            host,
            ctx: () => latest().ctx,
            connections: () => latest().connections,
            choices: () => latest().choices,
            resize,
            userActive,
            name: () => definition.name,
          }),
          onEvent: (event) => {
            const where = `${extension}/${widget}`
            if (event.type === 'rejected')
              log.warn(
                SOURCE,
                `扩展部件 ${where} 调 ${event.method} 被拒（这一秒共 ${event.count} 次）：${event.reason}`,
              )
            else if (event.type === 'csp')
              log.warn(SOURCE, `扩展部件 ${where} 的请求被沙箱拦下：${event.directive} ${event.blocked}`)
            else if (event.type === 'error') log.error(SOURCE, `扩展部件 ${where} 抛错：${event.message}`)
            else log.error(SOURCE, `扩展部件 ${where} 已停止（${event.stop.reason}）：${event.stop.detail}`)
          },
          onStop: (stop) => setPhase({ kind: 'stopped', stop }),
        })
        realm.current = mine
        setPhase({ kind: 'running', definition })
      },
      (error: unknown) => {
        if (abort.signal.aborted) return
        const message = error instanceof Error ? error.message : String(error)
        log.error(SOURCE, `扩展部件 ${extension}/${widget} 装载失败：${message}`)
        setPhase({ kind: 'failed', message })
      },
    )
    return () => {
      abort.abort()
      mine?.destroy()
      if (realm.current === mine) realm.current = null
    }
  }, [chosen, extension, widget, attempt, host, serviceUrl, serviceToken])

  // 上下文变了（换品种、周期、参数、语言、主题）推给部件；部件还没连上时 realm 先记着。
  useEffect(() => {
    realm.current?.update(context)
  }, [context])

  const retry = () => setAttempt((value) => value + 1)
  const stopText = ({ reason, detail }: RealmStop): string => {
    switch (reason) {
      case 'error':
        return t`部件抛了错：${detail}`
      case 'timeout':
        return t`部件卡住了，没有回应心跳：${detail}`
      case 'flood':
        return t`部件发消息太快：${detail}`
      case 'handshake':
        return t`部件没有连上宿主：${detail}`
      case 'version':
        return t`部件用的协议版本跟宿主对不上：${detail}`
      case 'unavailable':
        return t`浏览器没有建出沙箱：${detail}`
      case 'navigated':
        return t`部件试图跳转，已停止`
      case 'subframe':
        return t`部件创建了子框架，已停止`
    }
  }

  if (!chosen) {
    return (
      <PanelState
        title={t`还没选扩展部件`}
        actions={
          <Button size="sm" onClick={() => ctx.openSettings()}>
            {t`设置`}
          </Button>
        }
      >
        <p>{t`在设置里写扩展 id 与部件 id。扩展部件在沙箱里运行，碰不到下单、账户和密钥。`}</p>
      </PanelState>
    )
  }
  if (!service) {
    return (
      <PanelState title={t`没有连上本机服务`}>
        <p>{t`扩展部件由本机服务提供；连上服务后才能加载。`}</p>
      </PanelState>
    )
  }
  const name = phase.kind === 'running' ? phase.definition.name : `${extension}/${widget}`
  const selfFetched = phase.kind === 'running' && phase.definition.network.length > 0
  return (
    <div className="kc-extwidget" role="region" aria-label={t`扩展部件：${name}`}>
      <div className="kc-extwidget-head">
        <span
          className="kc-extwidget-source"
          title={t`扩展部件能读到你允许它读的行情与分析数据；浏览器无法完全阻止它把这些数据带出本机。它碰不到下单、账户和密钥。`}
        >
          {selfFetched ? t`扩展自取，未经数据集` : t`扩展部件`}
        </span>
        <span className="kc-extwidget-name">{name}</span>
      </div>
      {phase.kind === 'failed' && (
        <PanelState
          title={t`装不上这个部件`}
          actions={
            <Button size="sm" onClick={retry}>
              {t`重载`}
            </Button>
          }
        >
          <p>{phase.message}</p>
        </PanelState>
      )}
      {phase.kind === 'stopped' && (
        <PanelState
          title={t`已停止`}
          actions={
            <Button size="sm" onClick={retry}>
              {t`重载`}
            </Button>
          }
        >
          <p>{stopText(phase.stop)}</p>
        </PanelState>
      )}
      {phase.kind === 'loading' && <PanelState title={t`加载中`} />}
      <div className="kc-extwidget-host" ref={container} hidden={phase.kind !== 'running'} />
    </div>
  )
}
