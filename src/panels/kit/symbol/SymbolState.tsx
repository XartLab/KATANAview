// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import { textOf } from '../../../i18n/text'
import { openSourceIds } from '../../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { loadDirectory, useServiceSources } from '../../../connections/sources/data-sources'
import {
  chartSources,
  defaultTarget,
  hasChartSource,
  quickConnectSource,
  type DefaultTarget,
} from '../../../connections/connect/quick-connect'
import type { DataSource } from '../../../connections/sources/source-types'
import { Button } from '../../../ui/Button'
import { usePanelHost } from '../host'
import { PanelState } from '../PanelState'
import type { ResolvedSymbol } from './resolve-symbol'
import type { PanelContext } from '../types'

// 看一个品种的面板在能取数据之前的空态（resolve-symbol.ts 的各种状态）。各面板只给自己的两句话：
// 没选品种时的标题（idle），没连接时这个面板不显示什么（offline）。

/** 已经连着的数据源里，默认该打开哪个品种（BTC 永续等，见 quick-connect.ts）：给了数据源才去取；取不到是 null。 */
function useDefaultTarget(candidates: readonly DataSource[], ashare: boolean): DefaultTarget | null {
  const [found, setFound] = useState<{ candidates: readonly DataSource[]; target: DefaultTarget } | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      for (const source of candidates) {
        const target = await defaultTarget(source, ashare)
        if (!live) return
        if (target) return setFound({ candidates, target })
      }
      if (live) setFound(null)
    })()
    return () => {
      live = false
    }
  }, [candidates, ashare])
  // 同一连接重开时目录可能已变，只展示本次查询的结果。
  return found?.candidates === candidates ? found.target : null
}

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
  /** 没选品种、也没有适用的行情源连着时，图表空态里放「连接 XX」的一键按钮。 */
  quickConnect?: boolean
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  // 缺省的眉标「未激活」；给 null 不画。
  const tag = idleTag === undefined ? t`未激活` : idleTag
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const sources = useServiceSources()
  const ashare = ctx.market === 'cn'
  const connected = hasChartSource(connections, !!quickConnect && resolved.state === 'idle' && ashare)
  const opening = useSelector(host.store, (state) => state.openingSymbols?.get(ctx.instance.id))
  const quick = quickConnect && resolved.state === 'idle' ? quickConnectSource(sources, connections, ashare) : null
  const [notice, setNotice] = useState<string | null>(null)
  // 已连接的空图按工作区市场推荐品种。
  const suggest = quickConnect && resolved.state === 'idle' && connected && !opening
  const candidates = useMemo(
    () => (suggest ? chartSources(sources, connections, ashare, ctx.instance.id) : []),
    [suggest, sources, connections, ashare, ctx.instance.id],
  )
  const target = useDefaultTarget(candidates, ashare)
  const connect = (source: DataSource) => {
    host.setConnection(source.id, true)
    // 连上就把图表（连同它的联动组）带到这个数据源的第一个品种，一次点击就有图；这段时间里用户自己选了品种就不覆盖。
    setNotice(null)
    void defaultTarget(source, ashare).then((found) => {
      const symbol = found?.ref ?? null
      const current = host.store
        .get()
        .workspace.workspaces.flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets))
        .find((widget) => widget.id === ctx.instance.id)
      if (symbol && (current?.symbol ?? null) === null) ctx.dispatch({ type: 'symbol', symbol })
      else if (!symbol)
        setNotice(
          ashare
            ? t`已连上，但未找到上证指数。请点「选择品种」查看可用品种。`
            : t`已连上但没取到品种目录，网络不通或要走代理，点「选择品种」重试，或去「全部连接…」看它`,
        )
    })
  }
  const choose = <Button onClick={() => ctx.openDialog({ type: 'instruments' })}>{t`选择品种`}</Button>
  switch (resolved.state) {
    case 'idle':
      if (opening === 'pending') return <PanelState title={t`正在连接行情…`} />
      if (opening)
        return (
          <PanelState title={idle} actions={choose}>
            <p>{opening.error}</p>
          </PanelState>
        )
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
            <p>
              {notice ??
                (ashare ? t`如果行情源提供上证指数，连上后会直接打开。` : t`连上后直接打开成交最活跃的永续（BTC）。`)}
            </p>
          </PanelState>
        )
      // 没有适用的行情源时，图表保留连接入口，其他面板只显示状态。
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
        <PanelState
          tag={tag ?? undefined}
          title={idle}
          actions={
            <>
              {target && (
                <Button variant="primary" onClick={() => ctx.dispatch({ type: 'symbol', symbol: target.ref })}>
                  {target.perp ? t`打开 ${target.label} 永续` : t`打开 ${target.label}`}
                </Button>
              )}
              {choose}
            </>
          }
        >
          {hint && <p>{hint}</p>}
          {notice && <p>{notice}</p>}
        </PanelState>
      )
    case 'serviceDown':
      return (
        <PanelState title={t`本机服务断了`}>
          <p>{t`正在重连本机服务，连上后自动恢复。`}</p>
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
