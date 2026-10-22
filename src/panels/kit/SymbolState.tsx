import { useSelector } from '@tanstack/react-store'
import { loadDirectory } from '../../connections/data-sources'
import { Button } from '../../ui/Button'
import { usePanelHost } from './host'
import { PanelState } from './PanelState'
import type { ResolvedSymbol } from './resolve-symbol'
import type { PanelContext } from './types'

// 看一个品种的面板在能取数据之前的空态（resolve-symbol.ts 的各种状态）。各面板只给自己的两句话：
// 没选品种时的标题（idle），没连接时这个面板不显示什么（offline）。

export function SymbolState({
  ctx,
  resolved,
  idle,
  hint,
  offline,
  idleTag = '未激活',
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
}) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const choose = <Button onClick={() => ctx.openDialog({ type: 'instruments' })}>选择品种</Button>
  switch (resolved.state) {
    case 'idle':
      return (
        <PanelState tag={idleTag ?? undefined} title={idle} actions={choose}>
          {hint && <p>{hint}</p>}
        </PanelState>
      )
    case 'offline':
      return (
        <PanelState
          tag="未连接"
          title={`${resolved.symbol} · 没有行情`}
          actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>连接…</Button>}
        >
          <p>这个品种的数据源还没连接，{offline}。</p>
        </PanelState>
      )
    case 'loading':
      return <PanelState tag="加载中" title="正在取品种信息" />
    case 'failed':
      return (
        <PanelState
          tag="出错"
          title="品种目录没取到"
          actions={<Button onClick={() => loadDirectory(connections, true)}>重试</Button>}
        >
          <p>{resolved.message}</p>
        </PanelState>
      )
    case 'unknown':
      return (
        <PanelState tag="无此品种" title={`${resolved.symbol} · 数据源里没有这个品种`} actions={choose}>
          <p>可能是代码写错了，或者这个品种已经下架。</p>
        </PanelState>
      )
  }
}
