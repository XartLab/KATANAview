// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { textOf } from '../../../i18n/text'
import { openSourceIds } from '../../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { loadDirectory, useServiceSources } from '../../../connections/sources/data-sources'
import { firstSymbol, quickConnectSource } from '../../../connections/connect/quick-connect'
import type { DataSource } from '../../../connections/sources/source-types'
import { Button } from '../../../ui/Button'
import { usePanelHost } from '../host'
import { PanelState } from '../PanelState'
import { useAnyConnected } from '../market/use-connected'
import type { ResolvedSymbol } from './resolve-symbol'
import type { PanelContext } from '../types'

// 看一个品种的面板在能取数据之前的空态（resolve-symbol.ts 的各种状态）。各面板只给自己的两句话：
// 没选品种时的标题（idle），没连接时这个面板不显示什么（offline）。

export function SymbolState({
  ctx,
  resolved,
  idle,
  hint,
  offline,
  quickConnect,
  idleTag,
}: {
  ctx: PanelContext
  resolved: Exclude<ResolvedSymbol, { state: 'ready' }>
  /** 没选品种时的标题，例：「选择一个品种看它的逐笔成交」。 */
  idle: string
  /** 没选品种时标题下的一句说明。 */
  hint?: string
  /** 没选品种时的眉标，缺省「未激活」；给 null 不画（图表的空态不要这个开发者语气的标签，#352）。 */
  idleTag?: string | null
  /** 没连接时这个面板不显示什么，例：「逐笔成交带不显示任何成交」。 */
  offline: string
  /** 没选品种、也没有任何数据源连着时，空态里放「连接 XX」的一键按钮（只有图表要，别的面板还是先去连接窗）。 */
  quickConnect?: boolean
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  // 缺省的眉标「未激活」；给 null 不画。
  const tag = idleTag === undefined ? t`未激活` : idleTag
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const sources = useServiceSources()
  const connected = useAnyConnected()
  const quick = quickConnect && resolved.state === 'idle' ? quickConnectSource(sources, connections) : null
  const connect = (source: DataSource) => {
    host.setConnection(source.id, true)
    // 连上就把图表（连同它的联动组）带到这个数据源的第一个品种，一次点击就有图；这段时间里用户自己选了品种就不覆盖。
    void firstSymbol(source).then((symbol) => {
      const current = host.store
        .get()
        .workspace.workspaces.flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets))
        .find((widget) => widget.id === ctx.instance.id)
      if (symbol && (current?.symbol ?? null) === null) ctx.dispatch({ type: 'symbol', symbol })
    })
  }
  const choose = <Button onClick={() => ctx.openDialog({ type: 'instruments' })}>{t`选择品种`}</Button>
  switch (resolved.state) {
    case 'idle':
      if (quick)
        return (
          <PanelState
            title={t`连接行情，开始看图`}
            actions={
              <>
                <Button variant="primary" onClick={() => connect(quick)}>
                  {t`连接${textOf(quick.name).replace(/（[^）]*）$/, '')}`}
                </Button>
                <Button variant="link" onClick={() => ctx.openDialog({ type: 'connections' })}>
                  {t`全部连接…`}
                </Button>
              </>
            }
          >
            <p>{t`连上后直接打开第一个品种。`}</p>
          </PanelState>
        )
      // 没有数据源连着：只写一句状态，不放按钮（首屏的主按钮只有图表里那一个）。没得一键连的图表留一个文字链接，免得无路可走。
      if (!connected)
        return (
          <PanelState
            title={t`连上行情后显示`}
            actions={
              quickConnect ? (
                <Button variant="link" onClick={() => ctx.openDialog({ type: 'connections' })}>
                  {t({ message: '连接…', context: 'button' })}
                </Button>
              ) : undefined
            }
          />
        )
      return (
        <PanelState tag={tag ?? undefined} title={idle} actions={choose}>
          {hint && <p>{hint}</p>}
        </PanelState>
      )
    case 'offline':
      return (
        <PanelState
          title={t`${resolved.symbol} · 没有行情`}
          actions={
            <>
              {connected && choose}
              <Button onClick={() => ctx.openDialog({ type: 'connections' })}>
                {t({ message: '连接…', context: 'button' })}
              </Button>
            </>
          }
        >
          <p>{t`这个品种的数据源还没连接，${offline}。`}</p>
        </PanelState>
      )
    case 'loading':
      return <PanelState tag={t`加载中`} title={t`正在取品种信息`} />
    case 'failed':
      return (
        <PanelState
          tag={t`出错`}
          title={t`品种目录没取到`}
          actions={
            <>
              {choose}
              <Button onClick={() => loadDirectory(connections, true, resolved.source)}>{t`重试`}</Button>
            </>
          }
        >
          <p>{resolved.message}</p>
        </PanelState>
      )
    case 'unknown':
      return (
        <PanelState tag={t`无此品种`} title={t`${resolved.symbol} · 数据源里没有这个品种`} actions={choose}>
          <p>{t`可能是代码写错了，或者这个品种已经下架。`}</p>
        </PanelState>
      )
  }
}
