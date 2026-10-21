import { useSelector } from '@tanstack/react-store'
import { venueById } from '@katanaview/market'
import { loadDirectory, useDirectory, useServiceSources } from '../connections/data-sources'
import { VenueLogo } from '../ui/VenueLogo'
import { PanelState } from '../panels/kit/PanelState'
import type { ShellDialog } from '../panels/kit/types'
import { resolveWatchlist, toggleSymbol, watchlistSymbols, type Watchlist } from '../panels/kit/watchlists'
import { Button } from '../ui/Button'
import { Toggle } from '../ui/Toggle'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import { Led } from '../ui/Led'
import type { ConsoleController } from '../workspace/store'
import { findWidget } from '../workspace/model'
import { specFor } from '../panels/registry'
import type { AgentPref } from '../connections/agents'
import { AgentConnections } from './AgentConnections'
import { AgentPermissions } from './AgentPermissions'
import { AboutDialog } from './AboutDialog'
import { AlertDialog } from './AlertDialog'
import { AppSettingsDialog } from './AppSettingsDialog'
import { LocalServiceConnections } from './LocalServiceConnections'
import { OkxAccountConnections } from './OkxAccountConnections'
import { SymbolSearch } from './SymbolSearch'

// 外壳级对话框：连接、设置、关于、品种搜索、建告警、未实装入口。只显示真实连接到的数据；没连接时如实空着。

export function ShellDialogs({
  dialog,
  controller,
  onClose,
  onOpen,
}: {
  dialog: ShellDialog | null
  controller: ConsoleController
  onClose: () => void
  onOpen: (dialog: ShellDialog) => void
}) {
  const close = (open: boolean) => {
    if (!open) onClose()
  }
  const connections = useSelector(controller.store, (state) => state.prefs.connections)
  const agent = useSelector(controller.store, (state) => state.prefs.agent)
  const directory = useDirectory(dialog?.type === 'instruments' ? connections : [])
  const instruments = dialog?.type === 'instruments' ? dialog : null
  const lists = useSelector(controller.store, (state) => state.prefs.watchlists)
  const favorites = useSelector(controller.store, (state) => state.prefs.symbolFavorites)
  const adding = instruments?.mode === 'watchlist' ? resolveWatchlist(lists, instruments.list) : null
  const picked = adding ? new Set(watchlistSymbols(adding)) : undefined
  // 打开品种搜索的面板：能对比的（图表）出「图表对比」那一栏，选了就按面板自己的做法加上去。
  const target = instruments?.widgetId
    ? (findWidget(controller.store.state.workspace, instruments.widgetId)?.widget ?? null)
    : null
  const compare = target ? specFor(target.kind).compare : undefined
  // 往自选里加：点一下加、再点一下去掉（照 OpenMarket 的勾选），窗口不关，说一句加上了没有。
  const toggle = (list: Watchlist, ref: string): string => {
    const { action, done } = toggleSymbol(list, ref)
    const result = controller.watchlistAction(action)
    return result.message ?? done
  }
  return (
    <>
      <ConnectionsDialog
        open={dialog?.type === 'connections'}
        onOpenChange={close}
        connections={connections}
        onToggle={(id, on) => controller.setConnection(id, on)}
        agent={agent}
        onAgent={(next) => controller.setAgent(next)}
        controller={controller}
      />
      <SymbolSearch
        dialog={instruments}
        directory={directory}
        picked={picked}
        favorites={favorites}
        onFavorite={(base) => controller.symbolFavoriteAction({ type: 'toggle', base })}
        canCompare={compare !== undefined}
        onOpenChange={close}
        onConnect={() => onOpen({ type: 'connections' })}
        onFormula={() =>
          onOpen({
            type: 'unbuilt',
            name: '公式品种',
            reference: 'OpenMarket 公式（÷ − + × 组合品种）· TradingView 价差图',
          })
        }
        onRetry={() => loadDirectory(connections, true)}
        onPick={(ref, scale) => {
          if (adding) return toggle(adding, ref)
          if (target && compare && scale) {
            for (const action of compare(ref, scale, target.config)) {
              const result = controller.panelAction(target.id, action)
              if (!result.ok) return result.message
            }
          } else if (instruments?.widgetId)
            controller.panelAction(instruments.widgetId, { type: 'symbol', symbol: ref })
          onClose()
        }}
      />
      {dialog?.type === 'settings' && (
        <AppSettingsDialog controller={controller} initialPage={dialog.page} onClose={onClose} />
      )}
      <AboutDialog open={dialog?.type === 'about'} onOpenChange={close} />
      <AlertDialog target={dialog?.type === 'alert' ? dialog : null} controller={controller} onClose={onClose} />
      <ConsoleDialog
        open={dialog?.type === 'unbuilt'}
        onOpenChange={close}
        title={dialog?.type === 'unbuilt' ? dialog.name : ''}
        description="这个功能的入口已就位，尚未实装。"
        width={420}
      >
        {dialog?.type === 'unbuilt' && (
          <div className="k-dlg-body">
            <PanelState tag="未实装" title={dialog.name}>
              <p>入口已经就位，功能还没做。</p>
              <dl className="kc-facts">
                <dt>参照</dt>
                <dd>{dialog.reference}</dd>
              </dl>
            </PanelState>
          </div>
        )}
      </ConsoleDialog>
    </>
  )
}

/** 照 ATAS X「菜单 › 连接」：数据源与账户列表，每行一个开关。现在只有只读行情与对话里的 Agent；交易账户要经过 Execution Gateway，后续再接。 */
function ConnectionsDialog({
  open,
  onOpenChange,
  connections,
  onToggle,
  agent,
  onAgent,
  controller,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  connections: readonly string[]
  onToggle: (id: string, on: boolean) => void
  agent: AgentPref
  onAgent: (next: AgentPref) => void
  controller: ConsoleController
}) {
  const sources = useServiceSources()
  // 只数连接窗里列得出的：存下来的连接指向还没连上的服务（或服务里没有的数据源）时不算「已连接」。
  const count = sources.filter((source) => connections.includes(source.id)).length + (agent.connected ? 1 : 0)
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title="连接"
      meta={`${count} 个已连接`}
      description="管理行情数据源、对话里的 Agent 与交易账户连接。"
      width={720}
      footer={
        <Button disabled title="交易账户要先接 Execution Gateway 与全局交易锁">
          添加交易账户…
        </Button>
      }
    >
      <div className="k-dlg-body">
        <div className="kc-table kc-connections" role="table" aria-label="连接">
          <div role="row" className="kc-table-row is-head">
            <span role="columnheader">状态</span>
            <span role="columnheader">名称</span>
            <span role="columnheader">范围</span>
            <span role="columnheader">连接</span>
          </div>
          {sources.map((source) => {
            const on = connections.includes(source.id)
            const venue = venueById(source.venue)
            return (
              <div role="row" className="kc-table-row" key={source.id}>
                <span role="cell">
                  <Led state={on ? 'ok' : 'off'} label={on ? '已连接' : '未连接'} />
                </span>
                <span role="cell" className="kc-connection-name">
                  {venue && <VenueLogo venue={venue} size={20} />}
                  <b>{source.name}</b>
                  <small>{source.note}</small>
                </span>
                <span role="cell">{source.scope}</span>
                <span role="cell">
                  <Toggle
                    checked={on}
                    label={`${source.name}：${on ? '断开' : '连接'}`}
                    onChange={(next) => onToggle(source.id, next)}
                  />
                </span>
              </div>
            )
          })}
        </div>
        <LocalServiceConnections />
        <OkxAccountConnections />
        <AgentConnections agent={agent} open={open} onChange={onAgent} />
        <AgentPermissions controller={controller} />
        <p className="k-help">
          Agent 的话只是建议，不能下单。OKX 模拟盘账户目前只读；交易账户还没有接：下单必须先经过唯一的 Execution Gateway
          与全局交易锁。
        </p>
      </div>
    </ConsoleDialog>
  )
}
