import { log } from '../logging/log'
import { CATALOG_ITEMS, catalogFor, isPanelKind, type CatalogEntry, type MarketScope } from '../panels/catalog'
import { orderedTools, resolveColumns, resolveSettings } from '../panels/kit/config'
import { emptyBook, templateDirty } from '../panels/kit/templates'
import type { ActionResult, PanelAction, PanelInstance } from '../panels/kit/types'
import type { GatewayResult, OrderRequest } from '../execution'
import type { LedgerAction, LedgerResult } from '../ledger/actions'
import type { LedgerQuery } from '../ledger/ledger-store'
import type { AlertAction } from '../panels/kit/alerts'
import type { SymbolFavoriteAction } from '../panels/kit/symbol-favorites'
import type { WatchlistAction } from '../panels/kit/watchlists'
import { isBuilt, panelName, specFor } from '../panels/registry'
import { findWidget } from '../workspace/model'
import type { ConsoleController } from '../workspace/store'

// Agent 接口（window.katana）：读到的和人看到的是同一份状态，改动走界面用的同一个入口
// （面板走 panelAction，自选列表走 watchlistAction，品种收藏走 symbolFavoriteAction，价格告警走 alertAction）。每次 Agent 改动都记一条日志（来源 agent，进日志面板，#235），供人回看；history() 读回这一页里 Agent 的记录。

type AgentLogEntry = { at: string; source: 'agent'; result: ActionResult } & (
  | { widgetId: string; action: PanelAction }
  | { watchlists: true; action: WatchlistAction }
  | { symbolFavorites: true; action: SymbolFavoriteAction }
  | { alerts: true; action: AlertAction }
  | { ledger: true; action: { type: string } }
  | { execution: true; action: { type: string } }
)

/** 日志里一行的说法：动作类型、对象、结果。改成功是信息，被拒是警告。 */
function describeEntry(entry: AgentLogEntry): string {
  const target =
    'widgetId' in entry
      ? `面板 ${entry.widgetId}`
      : 'watchlists' in entry
        ? '自选列表'
        : 'symbolFavorites' in entry
          ? '品种收藏'
          : 'ledger' in entry
            ? '交易台账'
            : 'execution' in entry
              ? '交易'
              : '价格告警'
  const outcome = entry.result.ok ? '成功' : `被拒：${entry.result.message}`
  return `Agent ${target} ${entry.action.type}：${outcome}`
}

function describeWidget(controller: ConsoleController, widget: PanelInstance) {
  const spec = specFor(widget.kind)
  const book = controller.store.state.templates[widget.kind] ?? emptyBook()
  const tools = orderedTools(spec.tools ?? [], widget.config.toolbar)
  return {
    id: widget.id,
    kind: widget.kind,
    name: panelName(widget.kind),
    title: widget.title ?? null,
    built: isBuilt(widget.kind),
    status: isBuilt(widget.kind) ? (spec.status?.(widget) ?? 'disconnected') : 'unbuilt',
    symbol: widget.symbol,
    group: widget.group,
    settings: resolveSettings(spec, widget.config.settings),
    overrides: widget.config.settings,
    columns: resolveColumns(spec.columns, widget.config.columns),
    toolbar: {
      visible: tools.filter((entry) => !entry.hidden).map((entry) => entry.tool.id),
      hidden: tools.filter((entry) => entry.hidden).map((entry) => entry.tool.id),
    },
    layers: widget.config.layers.map((layer) => ({ ...layer, name: spec.layerName?.(layer) ?? layer.ref })),
    template: widget.config.template,
    templateDirty: templateDirty(spec, book, widget.config),
  }
}

const flattenCatalog = (
  entries: readonly CatalogEntry[],
  path: string[] = [],
): { kind: string; name: string; path: string[]; built: boolean }[] =>
  entries.flatMap((entry) =>
    entry.type === 'item'
      ? [{ kind: entry.item.kind, name: entry.item.name, path, built: isBuilt(entry.item.kind) }]
      : entry.type === 'group'
        ? flattenCatalog(entry.entries, [...path, entry.name])
        : [],
  )

export function createAgentApi(controller: ConsoleController) {
  // 只读这个接口建好之后写进去的：日志是整个页面共用的一份，不带上之前别处的 Agent 记录。
  const since = log.lastId()
  const record = (entry: AgentLogEntry) => {
    log.write(entry.result.ok ? 'info' : 'warn', 'agent', describeEntry(entry), entry)
  }
  return {
    version: 1 as const,
    /** 全部工作区、格子与面板（含完整设置、列、工具条、模板状态）。 */
    describe: () => {
      const state = controller.store.state.workspace
      return {
        activeWorkspaceId: state.activeWorkspaceId,
        workspaces: state.workspaces.map((workspace) => ({
          id: workspace.id,
          name: workspace.name,
          market: workspace.market,
          sync: workspace.sync,
          focusedPaneId: workspace.layout.focusedPaneId,
          panes: workspace.layout.panes.map((pane) => ({
            id: pane.id,
            activeWidgetId: pane.widgets[pane.activeWidgetIndex]?.id ?? null,
            widgets: pane.widgets.map((widget) => describeWidget(controller, widget)),
          })),
        })),
      }
    },
    /** 新小部件目录（按市场裁剪后），path 是菜单路径。 */
    catalog: (market: MarketScope = 'all') => flattenCatalog(catalogFor(market)),
    /** 某类面板可改的东西：设置字段、列、工具条。 */
    schema: (kind: string) => {
      if (!isPanelKind(kind)) return null
      const spec = specFor(kind)
      return {
        kind,
        built: isBuilt(kind),
        tabs: spec.tabs,
        fields: spec.fields,
        columns: spec.columns ?? [],
        tools: (spec.tools ?? []).map((tool) => ({
          id: tool.id,
          label: tool.label,
          side: tool.side,
          keep: tool.keep ?? false,
        })),
      }
    },
    exec: (widgetId: string, action: PanelAction): ActionResult => {
      const result = controller.panelAction(widgetId, action)
      record({ at: new Date().toISOString(), source: 'agent', widgetId, action, result })
      return result
    },
    /** 自选列表（跟账户走，所有工作区共用一份）。 */
    watchlists: () => structuredClone(controller.store.state.prefs.watchlists),
    /** 改自选列表：新建、改名、复制、清空、删除、加减品种、挪到别的列表、排序；新建与复制的结果带新列表的 id。 */
    watchlist: (action: WatchlistAction): ActionResult => {
      const result = controller.watchlistAction(action)
      record({ at: new Date().toISOString(), source: 'agent', watchlists: true, action, result })
      return result
    },
    /** 收藏的资产（跟账户走，所有工作区共用一份）：资产代码，如 BTC。 */
    symbolFavorites: () => [...controller.store.state.prefs.symbolFavorites],
    /** 改品种收藏：`toggle`、`set`（带 on）、`clear`；最多 200 个。 */
    symbolFavorite: (action: SymbolFavoriteAction): ActionResult => {
      const result = controller.symbolFavoriteAction(action)
      record({ at: new Date().toISOString(), source: 'agent', symbolFavorites: true, action, result })
      return result
    },
    /** 价格告警（跟账户走）与触发记录。 */
    alerts: () => structuredClone(controller.store.state.prefs.alerts),
    /** 改价格告警：新建、编辑、停止、恢复、删除、清空记录；新建的结果带新告警的 id。判断只在页面开着时做。 */
    alert: (action: AlertAction): ActionResult => {
      const result = controller.alertAction(action)
      record({ at: new Date().toISOString(), source: 'agent', alerts: true, action, result })
      return result
    },
    /**
     * 交易台账（决策记录 0014）：读和界面看到的是同一份；写走 controller.ledgerAction，Agent 的补录进待确认批次，
     * 人工接受后才进持仓与统计。导入的整批成交不记进操作日志，只记动作类型与结果。
     */
    ledger: {
      status: () => {
        const { status, version, formatFound, exported } = controller.ledger.store.state
        return { status, version, formatFound, exported }
      },
      /** 整库导出成带版本的 JSON 文本。台账因格式对不上锁住时也能导。导入与重置不在这里：只给人（界面）。 */
      export: () => controller.ledger.exportAll(),
      read: (query: LedgerQuery) => controller.ledger.query(query),
      action: (action: LedgerAction): LedgerResult => {
        const result = controller.ledgerAction(action, 'agent')
        record({
          at: new Date().toISOString(),
          source: 'agent',
          ledger: true,
          action: { type: String(action?.type) },
          result,
        })
        return result
      },
    },
    /**
     * 交易（Execution Gateway，决策记录 0006、0016）：Agent 能读订单、持仓、交易锁的状态，能提交**待确认**的订单；
     * 下单要人接受（界面上「待确认订单」）才进 Gateway。Agent 不能直接下单、改单、撤单，也不能开关交易锁。
     */
    execution: {
      status: () => {
        const { locked, pending } = controller.execution.store.state
        return { locked, pending: pending.filter((item) => item.state === 'pending').length }
      },
      /** 订单（台账里的委托，含回放账户的挂单），和订单表看到的是同一份。 */
      orders: (query: { account?: string; instrument?: string; limit?: number } = {}) =>
        controller.ledger.query({ kind: 'orders', ...query }),
      /** 持仓与浮动盈亏（回放账户有最新价才有浮动盈亏）。 */
      positions: (account?: string) => controller.execution.positions(account),
      /** 提交一张待确认的订单（可带止盈 takeProfit、止损 stopLoss）；note 写理由，给人看。 */
      submit: (request: OrderRequest, note = ''): GatewayResult => {
        const result = controller.execution.submitPending(request, note)
        record({
          at: new Date().toISOString(),
          source: 'agent',
          execution: true,
          action: { type: 'order.submit' },
          result: result.ok ? { ok: true, message: result.message } : { ok: false, message: result.message },
        })
        return result
      },
      /** 待确认的订单（含最近处理过的）。 */
      pending: () => structuredClone(controller.execution.store.state.pending),
    },
    addPanel: (
      kind: string,
      target: { workspaceId?: string; paneId?: string } = {},
    ): ActionResult & { widgetId?: string } => {
      const workspace = target.workspaceId
        ? controller.store.state.workspace.workspaces.find((item) => item.id === target.workspaceId)
        : controller.activeWorkspace()
      if (!workspace) return { ok: false, message: '工作区不存在' }
      if (!isPanelKind(kind))
        // PanelKind 就是 string，否定分支里 kind 被收窄成 never，这里按原样写出来。
        return {
          ok: false,
          message: `没有面板 ${kind as string}；可用：${CATALOG_ITEMS.map((item) => item.kind).join(', ')}`,
        }
      const widgetId = controller.addWidget(workspace.id, target.paneId ?? workspace.layout.focusedPaneId, kind)
      return widgetId ? { ok: true, widgetId } : { ok: false, message: '格子不存在或已满' }
    },
    widget: (widgetId: string) => {
      const found = findWidget(controller.store.state.workspace, widgetId)
      return found ? describeWidget(controller, found.widget) : null
    },
    history: (): AgentLogEntry[] =>
      log
        .entries()
        .filter((entry) => entry.id > since && entry.source === 'agent')
        // 来源是 agent 的记录都是上面 record 写的，data 就是那条 AgentLogEntry。
        .map((entry) => entry.data as AgentLogEntry),
  }
}

export type KatanaAgentApi = ReturnType<typeof createAgentApi>

declare global {
  interface Window {
    katana?: KatanaAgentApi
  }
}

export function installAgentBridge(controller: ConsoleController) {
  window.katana = createAgentApi(controller)
}
