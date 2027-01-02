// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { runPaperCycle, paperCycleSummary, watchPendingPaperCycle } from './paper-cycle'
import { emptyFilter } from '@katanaview/market/catalog'
import { searchInstruments } from '@katanaview/market/instruments'
import { parseSymbolQuery } from '@katanaview/market/query'
import type { Account, Order } from '@katanaview/ledger'
import { openSourceIds } from '../connections/connect/connection'
import { connectedSources } from '../connections/sources/sources'
import { preferBoundMarkets, readCapabilities } from '../connections/connect/connection-capabilities'
import { decide, type Resource } from '../connections/agent/agent-permissions'
import type { DeniedFields } from '../connections/agent/agent-denials'
import type { ExecutionResult, OrderRequest } from '../execution/client'
import type { LedgerAction, LedgerQuery } from '@katanaview/ledger'
import { resolveAgentReplyLanguage } from '../i18n/agent-language'
import { catalogs, i18n } from '../i18n/i18n'
import { log } from '../logging/log'
import { packTools, parsePackToolKey } from '../analysis/pack-tools'
import { packsStore } from '../connections/service/packs'
import { withPackTools } from '../panels/pack-catalog'
import { CATALOG, CATALOG_ITEMS, catalogFor, isPanelKind, type CatalogEntry, type MarketScope } from '../panels/catalog'
import { orderedTools, resolveColumns, resolveSettings } from '../panels/kit/config'
import { sourceText } from '../panels/kit/table/label-text'
import type { AlertAction } from '@katanaview/alerts'
import type { SymbolFavoriteAction } from '../panels/kit/symbol/symbol-favorites'
import { emptyBook, templateDirty } from '../panels/kit/settings/templates'
import type { ActionResult, PanelAction, PanelInstance } from '../panels/kit/types'
import type { WatchlistAction } from '../panels/kit/symbol/watchlists'
import { workspaceName as displayName } from '../panels/kit/workspace-name'
import { EMPTY_BOARD, summarizeBoard } from '../panels/kit/whiteboard-model'
import { isBuilt, panelName, specFor } from '../panels/registry'
import type { FieldSpec } from '../panels/kit/types'
import { agentTime } from '../time/format'
import { marketBars, searchMarket } from './market'
import { zoneOffsetMs } from '@katanaview/chart'
import { findWidget } from '../workspace/model'
import { isLayoutPreset, LAYOUT_PRESETS } from '../workspace/pane/split-tree'
import { DROP_ZONES, isDropZone } from '../workspace/pane/pane-drop'
import type { ConsoleController } from '../workspace/store'
import { parseWorkspaceSpec } from '../workspace/workspace-spec'
import { ANALYSIS_DEFINITIONS, LAYER_SCRIPTS, datasetTrust } from '../connections/agent/agent-trust'
import { alertMirror } from '../connections/service/alerts-mirror'
import { datasetHealth, listDatasets, lookupSymbol, readDataset } from './datasets'
import { backupOutcome, type LedgerOutcome } from '../ledger/outcome'
import {
  describeScreenPress,
  pressScreen,
  viewScreen,
  type ScreenPressOptions,
  type ScreenPressResult,
  type ScreenViewOptions,
} from './screen-ops'

// window.katana 的全部调用都在这张表里（决策记录 0018）：每个调用声明它属于哪项资源、是读还是写、改的是哪个工作区，
// 以及真正执行的 run。句柄（bridge.ts）由这张表生成，每次调用经 gate.ts 的 guard 判权限；没有别的路。
// 读到的和人看到的是同一份状态，改动走界面用的同一个入口（面板走 panelAction，自选列表走 watchlistAction，品种收藏走
// symbolFavoriteAction，价格告警走 alertAction，台账走 ledgerAction，下单走 Gateway 的待确认订单）。
// 控制器的写入口只在这个文件的 run 里出现，只有 gate.ts 调 run（结构测试 single-gate.test.ts 钉死）。
// 面板的三个写入口带上授权键（{ agent }，取自 ctx，不取自 Agent 交的参数）：控制器据此给 Agent 做的东西打「Agent · 未核对」（#712）。
// 「标为已核对」不在这张表里，只给界面（结构测试 single-gate.test.ts 钉死这个目录里不出现它的名字）。

/** 每次 Agent 改动（和被拒、被排队）留一条日志（来源 agent，进日志面板，#235），history() 读回自己的那些。 */
export type AgentLogTarget =
  | { widgetId: string; action: PanelAction }
  | { addPanel: true; action: { type: string } }
  /** 面板本身的动作（关掉它），不是 PanelAction。 */
  | { panel: string; action: { type: string } }
  | { workspace: string; action: { type: string } }
  | { watchlists: true; action: WatchlistAction }
  | { symbolFavorites: true; action: SymbolFavoriteAction }
  | { alerts: true; action: AlertAction }
  | { ledger: true; action: { type: string } }
  | { execution: true; action: { type: string } }
  | { screen: true; action: { type: string } }
  /** 被拒（权限不够、超出范围）。 */
  | ({ denied: true; op: string; action: { type: string } } & DeniedFields)
  /** 进了待确认（权限是「先问」）。 */
  | { queued: true; op: string; id: string; action: { type: string } }

export type AgentLogEntry = {
  at: string
  source: 'agent'
  /** 授权键 kind:name。 */
  agent: string
  session?: string
  /** 人接受待确认以后才执行的。 */
  approved?: true
  /** 试穿（决策记录 0037）：画在工作台上，人接受了才存档。 */
  trial?: true
  result: ActionResult
} & AgentLogTarget

/** 日志里一行的说法：谁、动作类型、对象、结果。改成功是信息，被拒是警告。 */
/* oxlint-disable katana-i18n/no-cjk-literal -- 日志的一行，日志不翻 */
export function describeEntry(entry: AgentLogEntry, name: string): string {
  if ('denied' in entry) return `Agent ${name} 被拒 ${entry.op}：${entry.result.ok ? '' : entry.result.message}`
  if ('queued' in entry) return `Agent ${name} 提交待确认 ${entry.op}（${entry.id}）`
  const target =
    'widgetId' in entry
      ? `面板 ${entry.widgetId}`
      : 'panel' in entry
        ? `面板 ${entry.panel}`
        : 'addPanel' in entry
          ? '新面板'
          : 'workspace' in entry
            ? `工作区 ${entry.workspace}`
            : 'watchlists' in entry
              ? '自选列表'
              : 'symbolFavorites' in entry
                ? '品种收藏'
                : 'ledger' in entry
                  ? '交易台账'
                  : 'execution' in entry
                    ? '交易'
                    : 'screen' in entry
                      ? '屏幕'
                      : '价格提醒'
  const outcome = entry.result.ok ? '成功' : `被拒：${entry.result.message}`
  const how = entry.approved ? '（人已确认）' : entry.trial ? '（试穿）' : ''
  return `Agent ${name} ${target} ${entry.action.type}${how}：${outcome}`
}
/* oxlint-enable katana-i18n/no-cjk-literal */

export type OpContext = {
  controller: ConsoleController
  /** 授权键。 */
  agent: string
  /** 这个工作区在这个 Agent 的范围里吗（读界面状态时只给范围内的）。 */
  visible: (workspaceId: string) => boolean
  /** 这个句柄建好时日志的最后一条编号：history() 只读这之后的（日志是整个页面共用的一份）。 */
  since: number
  proposalId?: string
  /** 等待人工确认期间已失效，恢复连接或权限不会使这份计划重新生效。 */
  invalidated?: boolean
}

/**
 * 读到的东西可信吗（#713，connections/agent/agent-trust.ts）：platform，或 external 并列出读到的外部来源。
 * gate.ts 据此记「读过外部内容」。
 */
export type ReadTrust = { trust: 'platform' } | { trust: 'external'; sources: string[] }
export const PLATFORM: ReadTrust = { trust: 'platform' }

/** 读：返回数据，只有允许 / 拒绝；拒绝时抛 AgentDenied。每个读都要声明 trust（读数据集的按编号算）。 */
export type ReadSpec<A extends unknown[], R> = {
  kind: 'read'
  resource: Resource
  /** 读之前判：给了函数就按这次的上下文与参数算（读数据集按编号，读工作台按读到的面板，#1272）。 */
  trust: ReadTrust | ((ctx: OpContext, ...args: A) => ReadTrust)
  run: (ctx: OpContext, ...args: A) => R
  /** 给模型看的参数说明（英文，进自带助手与 MCP 的工具说明）：没写的只说「按顺序传位置参数」。 */
  hint?: string
}

/** 只和这个 Agent 自己有关的读（自己的记录、自己的待确认、自己的权限）：不归任何资源，永远允许。 */
export type OwnSpec<A extends unknown[], R> = {
  kind: 'own'
  run: (ctx: OpContext, ...args: A) => R
}

/** 目标工作区与是否跨工作区，给范围判定用。 */
export type WriteTarget = { workspaces?: string[]; crossWorkspace?: boolean }

export type WriteSpec<A extends unknown[], R> = {
  kind: 'write'
  hint?: string
  resource: Resource
  requires?: readonly Resource[]
  onQueued?: (ctx: OpContext, id: string) => void
  /** 这次调用碰到的工作区。 */
  target?: (controller: ConsoleController, ...args: A) => WriteTarget
  /**
   * 权限是「先问」时：返回一句话（和完整输入）就进通用待确认队列，等人接受才执行；返回 null 就直接执行
   * （订单、台账补录自己有待确认：Gateway 的待确认订单、待确认批次）。
   */
  queue?: (controller: ConsoleController, ...args: A) => { summary: string; note?: string } | null
  /** 异步 DOM 交互不可用试穿还原：权限为「先问」时走待确认队列（而非 tryOn）。 */
  noTrial?: true
  /** 试穿时这次改的是哪个面板（新加的面板从结果里的 widgetId 取），工作台上给它带标记。 */
  mark?: (...args: A) => string | undefined
  /** 日志里这条动作的样子。 */
  entry: (...args: A) => Exclude<AgentLogTarget, { denied: true } | { queued: true }>
  run: (ctx: OpContext, ...args: A) => R
}

export type Spec = ReadSpec<never[], unknown> | OwnSpec<never[], unknown> | WriteSpec<never[], unknown>
export type SpecTree = { [name: string]: Spec | SpecTree }

function isPaper(controller: ConsoleController, account: string) {
  return (controller.ledger.queryAll({ kind: 'accounts' }) as Account[]).some(
    (item) => item.id === account && item.source === 'paper',
  )
}

const read = <A extends unknown[], R>(
  resource: Resource,
  trust: ReadSpec<A, R>['trust'],
  run: ReadSpec<A, R>['run'],
  hint?: string,
): ReadSpec<A, R> => ({ kind: 'read', resource, trust, run, ...(hint === undefined ? {} : { hint }) })
const own = <A extends unknown[], R>(run: OwnSpec<A, R>['run']): OwnSpec<A, R> => ({ kind: 'own', run })
// 资源保留成字面量：句柄的类型据此知道哪些调用会回「试穿」（只有 panels）。显式写了类型参数的调用要把资源也写上。
const write = <A extends unknown[], R, Res extends Resource = Resource>(
  spec: Omit<WriteSpec<A, R>, 'kind' | 'resource'> & { resource: Res },
): WriteSpec<A, R> & { resource: Res } => ({
  kind: 'write',
  ...spec,
})

/**
 * 分析组件的定义是不是外部文字（#1272）：设置里 authored 的那几项（分析工具的定义）写了东西，而这个面板带着 Agent 的标记、
 * 人还没核对（#712）。人在本机写的、人核对过的算平台的。导入的定义也该算外部的，等有了导入路径（定义上能看出是导入的）再加在这里。
 */
function externalDefinition(widget: PanelInstance): boolean {
  if (!widget.origin || widget.verified !== false) return false
  return specFor(widget.kind).fields.some((field) => {
    const value = widget.config.settings[field.key]
    return field.authored === true && value !== undefined && value !== ''
  })
}

/** 人建的图也能有 Agent 加的图层。describeWidget 返回所有图层的脚本文本，按图层自己的标记判（#2304）。 */
function widgetsTrust(widgets: readonly PanelInstance[]): ReadTrust {
  const sources: string[] = []
  if (widgets.some(externalDefinition)) sources.push(ANALYSIS_DEFINITIONS)
  const hasScript = widgets.some((widget) =>
    widget.config.layers.some((layer) => layer.origin?.kind === 'agent' && layer.verified === false && layer.script),
  )
  if (hasScript) sources.push(LAYER_SCRIPTS)
  return sources.length ? { trust: 'external', sources } : PLATFORM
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
    // Agent 做的面板（#712）：是谁、什么时候做或最后改的，人核对过没有；人做的两项都是 null。只读，Agent 改不了。
    origin: widget.origin ?? null,
    verified: widget.verified ?? null,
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

const packToolLabel = (tool: string | undefined): string | null => {
  const parsed = parsePackToolKey(tool)
  return parsed ? `${parsed.pack}/${parsed.id}` : null
}

export const flattenCatalog = (
  entries: readonly CatalogEntry[],
  path: string[] = [],
): { kind: string; name: string; path: string[]; built: boolean; tool?: string; source?: string }[] =>
  entries.flatMap((entry) =>
    entry.type === 'item'
      ? [
          {
            kind: entry.item.kind,
            // 扩展来源的工具名是包作者写的自由文字，不交给 Agent（提示注入口，#2087 审阅 4）：只给「包/工具 id」（有格式校验），
            // 来源写在 source 里。
            name: packToolLabel(entry.item.tool) ?? entry.item.name,
            path,
            built: isBuilt(entry.item.kind),
            // 内置分析工具的入口：kind 是 analysis，加完面板把设置 tool 设成它。
            ...(entry.item.tool ? { tool: entry.item.tool } : {}),
            ...(packToolLabel(entry.item.tool) ? { source: 'extension' } : {}),
          },
        ]
      : entry.type === 'group'
        ? flattenCatalog(entry.entries, [...path, entry.name])
        : [],
  )

const workspaceName = (controller: ConsoleController, id: string) => {
  const found = controller.store.state.workspace.workspaces.find((item) => item.id === id)
  return found ? displayName(found) : id
}

/** 一个面板动作的一句话，给「待确认」的卡片标题。 */
function panelActionText(action: PanelAction): string {
  switch (action.type) {
    case 'set': {
      const { key } = action
      const value = JSON.stringify(action.value)
      return t`设置 ${key} = ${value}`
    }
    case 'symbol': {
      const symbol = action.symbol ?? t`（无）`
      return t`换品种为 ${symbol}`
    }
    case 'group': {
      const group = action.group ?? t`（无）`
      return t`联动组改为 ${group}`
    }
    case 'showRange': {
      const { symbol } = action
      return t`把图表摆到 ${symbol} 的一段时间`
    }
    case 'drawingTool': {
      const { tool } = action
      return tool === null ? t`放下绘图工具` : t`拿起绘图工具 ${tool}`
    }
    case 'addLayer': {
      const { ref } = action
      return t`加图层 ${ref}`
    }
    case 'layer': {
      const { id } = action
      return action.remove ? t`删图层 ${id}` : t`改图层 ${id}`
    }
    case 'template': {
      const { op } = action
      const name = action.name ?? ''
      return name ? t`模板 ${op} ${name}` : t`模板 ${op}`
    }
    case 'whiteboard':
      return t`白板：提建议`
    case 'tool': {
      const { id } = action
      return action.hidden ? t`隐藏工具 ${id}` : t`显示工具 ${id}`
    }
    case 'column': {
      const { id } = action
      return t`改列 ${id}`
    }
    case 'rename': {
      const { title } = action
      return t`改名为 ${title}`
    }
    default:
      return action.type
  }
}

/**
 * 模板簿是整类面板共用的：这些操作改的不只是这一个面板（rename、delete 还会动所有工作区里同类面板的引用）。
 * 指标模板存在个人偏好里，存、删也一样：试穿还原只换回工作区、不换回偏好，「先问」时要进待确认；套用只改这张图，照常试穿。
 */
const SHARED_TEMPLATE_OPS = new Set(['save', 'add', 'delete', 'rename', 'default', 'import'])
const isSharedTemplateAction = (action: PanelAction) =>
  (action.type === 'template' && SHARED_TEMPLATE_OPS.has(action.op)) ||
  (action.type === 'indicatorTemplate' && action.op !== 'apply')

/** 开账户、改名、加品种、写备注：Agent 直接生效、不进批次的几种台账动作。权限是「先问」时它们也要人确认。 */
export const LEDGER_DIRECT_ACTIONS = new Set([
  'account.create',
  'account.update',
  'instrument.upsert',
  'trade.annotate',
])

const ledgerSummary = (action: LedgerAction): string => {
  switch (action.type) {
    case 'account.create': {
      const { name, currency } = action
      return t`开账户「${name}」（${currency}）`
    }
    case 'account.update': {
      const { account } = action
      const renamed = action.patch?.name
      return renamed ? t`改账户 ${account}：名字改为「${renamed}」` : t`改账户 ${account}`
    }
    case 'instrument.upsert': {
      const ref = JSON.stringify((action.spec as { ref?: unknown })?.ref ?? '')
      return t`加品种规格 ${ref}`
    }
    case 'trade.annotate': {
      const { id } = action
      return t`给成交 ${id} 写备注`
    }
    default:
      return action.type
  }
}

/** 字段给 Agent：名字与选项的文字用源文（中文），不随界面语言变。 */
const sourceField = (field: FieldSpec): FieldSpec => {
  const label = sourceText(field.label)
  const text = {
    label,
    ...(field.group === undefined ? {} : { group: sourceText(field.group) }),
    ...(field.hint === undefined ? {} : { hint: sourceText(field.hint) }),
    ...(field.tip === undefined ? {} : { tip: sourceText(field.tip) }),
  }
  return 'options' in field && field.options
    ? { ...field, ...text, options: field.options.map(([id, name]) => [id, sourceText(name)] as const) }
    : { ...field, ...text }
}

// 数据集两个工具的说明（英文，给模型看；进工具表的 description，自带助手与 MCP 共用）。引用的规矩写在这里是因为模型只看得到工具说明，
// 看不到我们的文档；系统提示里也有同一条（packages/service/src/chat/，只描述状态与依据，不给买卖指令）。
const DATASETS_LIST_HINT =
  'Takes no arguments. Lists the datasets KATANA can read (A-share limit-up pools, ladder, sentiment, boards, dragon-tiger list and so on): id, name, fields with units, params as JSON Schema, origin and trust. Call it before datasets_read when you do not know the exact dataset id or its params.'
const DATASETS_READ_HINT =
  'Arguments: [datasetId, params?]. Reads one dataset table, for example args ["cn.ladder", {"date":"2026-11-26"}]; params follow the schema from datasets_list. The result carries the dataset id, name, source (provider, fallback), origin, asOf and availableAt (UTC milliseconds, zone gives the display time zone) and the rows (rowCount of totalRows; when truncated it says how many rows are left out). Always name the dataset id, the source and the data time when you answer from it. Never make up a number that is not in the rows. If ok is false, say the data could not be read and why.'
const DATASETS_LOOKUP_HINT =
  'Arguments: [symbol]. Looks one A-share symbol up in every dataset that has a code column, for example args ["600519"]; 600519, sh600519, 600519.SH and 600519.XSHG all work. Returns, per dataset where the symbol appears, its rows (today\'s limit-up board, dragon-tiger seats, unusual moves, ladder tier and so on) with the dataset id, source and asOf; at most 30 rows per dataset, truncated says how many were left out. skipped lists the datasets not scanned and why (external content, needs params, no connection, read failed); never claim the symbol is absent from a skipped dataset. Cite each dataset id, source and data time you use.'
const DATASETS_HEALTH_HINT =
  'Takes no arguments. For every dataset: data time (asOf), how many A-share trading days it is behind (weekends and exchange holidays do not count; null for non-A-share datasets), row count, source and refresh, or why it could not be read. Problems come first. Use it when data looks stale or missing, and say which day the data is from.'

// 品种搜索与 K 线两个工具的说明（英文，给模型看；同上，自带助手与 MCP 共用，#3105）。
const MARKET_SEARCH_HINT =
  'Arguments: [text, options?]. Finds instruments in the directory of the open connections by code (600519, sh600519, 600519.SH, 600519.XSHG; Beijing 920/8/4 codes), name or pinyin initials, for example args ["gzmt"]. options: {limit} (default 8, at most 20). Each result: symbol (pass it to market_bars), code, name, venue, market, type (stock, index, etf, fund, future and so on) and the connection that serves it (null: no open connection). No results means no match among the open connections, not that the instrument does not exist.'
const MARKET_BARS_HINT =
  'Arguments: [symbol, options?]. Candlesticks of one instrument, stocks and indices alike, for example args ["600519", {"period":"1d","count":20}]. options: period 1m/5m/15m/30m/60m/1d/1w/1mo (default 1d); count (default 120, at most 500; truncated says when bars were left out); adjust none/forward/backward (A-shares default to forward; the result says which was used and why). Bars are oldest first; time is exchange local time (Beijing for A-shares). A-share daily bars also carry changePct and limit (up, down, or broken: touched limit-up but did not close there), judged on unadjusted prices; haltedDays lists suspended days, which have no bars. Name the connection and asOf when you answer, and never make up bars that are not in the result.'

export const OPS = {
  /** 全部工作区、格子与面板（含完整设置、列、工具条、模板状态）。范围外的工作区整个不出现。 */
  describe: read(
    'state',
    ({ controller, visible }) =>
      widgetsTrust(
        controller.store.state.workspace.workspaces
          .filter((workspace) => visible(workspace.id))
          .flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets)),
      ),
    ({ controller, visible }) => {
      const state = controller.store.state.workspace
      const active = visible(state.activeWorkspaceId) ? state.activeWorkspaceId : null
      return {
        activeWorkspaceId: active,
        workspaces: state.workspaces
          .filter((workspace) => visible(workspace.id))
          .map((workspace) => ({
            id: workspace.id,
            name: displayName(workspace),
            market: workspace.market,
            sync: workspace.sync,
            focusedPaneId: workspace.layout.focusedPaneId,
            maximizedPaneId: workspace.layout.maximizedPaneId,
            panes: workspace.layout.panes.map((pane) => ({
              id: pane.id,
              activeWidgetId: pane.widgets[pane.activeWidgetIndex]?.id ?? null,
              widgets: pane.widgets.map((widget) => describeWidget(controller, widget)),
            })),
          })),
      }
    },
  ),
  /** 2G 按键机：读取当前屏幕实况（在哪、标的、数字与状态、编号按键）并按编号操作真实控件返回变化（#4026）。 */
  screen: {
    view: read(
      'state',
      ({ controller, visible }) => {
        const ws = controller.activeWorkspace()
        return widgetsTrust(visible(ws.id) ? ws.layout.panes.flatMap((pane) => pane.widgets) : [])
      },
      ({ controller, visible }, options?: ScreenViewOptions) => viewScreen(controller, visible, options),
      'Arguments: [options?]. Read live rendered screen as a keypad snapshot: where (workspace/panes/overlays), subject (symbol/timeframe/tabs), live rendered numbers/alerts/errors, and numbered visible controls (keys) with rev token. Options: { scope?: "all"|"overlay"|"focused"|string, query?: string, limit?: number }.',
    ),
    press: write<[key: number, options?: ScreenPressOptions], Promise<ScreenPressResult>, 'panels'>({
      resource: 'panels',
      noTrial: true,
      hint: 'Arguments: [keyNumber, options?]. Interact with a numbered visible UI control from screen.view (or key=0 with action="keyboard" and keyName="Escape") and return only what changed plus the refreshed keypad snapshot. Options: { rev?: number, action?: "click"|"hover"|"focus"|"fill"|"select"|"keyboard", value?: string, keyName?: string, scope?: string, limit?: number }. Never bypasses human confirmation on orders, cancels, closes, trade lock, estop, pending/trial approvals, agent permissions, MCP tokens, or secrets.',
      target: (controller) => ({ workspaces: [controller.activeWorkspace().id] }),
      queue: (controller, key, options) => ({
        summary: t`在屏幕按键：${describeScreenPress(controller, key, options)}`,
      }),
      entry: (_key, options) => ({ screen: true, action: { type: `screen.${options?.action ?? 'click'}` } }),
      run: ({ controller, visible }, key, options) => pressScreen(controller, visible, key, options),
    }),
  },
  /** 新面板目录（按市场裁剪后），path 是菜单路径。 */
  catalog: read('state', PLATFORM, (_ctx, market: MarketScope = 'all') =>
    flattenCatalog(catalogFor(market, withPackTools(CATALOG, packTools()))),
  ),
  /** 某类面板可改的东西：设置字段、列、工具条。 */
  schema: read('state', PLATFORM, (_ctx, kind: string) => {
    if (!isPanelKind(kind)) return null
    const spec = specFor(kind)
    return {
      kind,
      built: isBuilt(kind),
      tabs: spec.tabs.map(([id, name]) => [id, sourceText(name)] as const),
      fields: spec.fields.map(sourceField),
      columns: (spec.columns ?? []).map((column) => ({ ...column, label: sourceText(column.label) })),
      tools: (spec.tools ?? []).map((tool) => ({
        id: tool.id,
        label: sourceText(tool.label),
        side: tool.side,
        keep: tool.keep ?? false,
      })),
    }
  }),
  widget: read(
    'state',
    ({ controller, visible }, widgetId: string) => {
      const found = findWidget(controller.store.state.workspace, widgetId)
      return widgetsTrust(found && visible(found.workspace.id) ? [found.widget] : [])
    },
    ({ controller, visible }, widgetId: string) => {
      const found = findWidget(controller.store.state.workspace, widgetId)
      return found && visible(found.workspace.id) ? describeWidget(controller, found.widget) : null
    },
  ),
  /**
   * 研究白板的内容（精简 JSON：元素类型、文字、位置、连线关系，加上还没人接受的建议）。不是白板面板或范围外返回 null。
   * 改白板只有一条路：exec(widgetId, { type: 'whiteboard', op: 'propose', mermaid | elements | remove })，人接受后才生效。
   * 结论节点：elements 里放 { type: 'embeddable', customData: { katana: { kind: 'conclusion', text, sources: ['kref:…'] } } }（#2402）。
   */
  whiteboard: read('state', PLATFORM, ({ controller, visible }, widgetId: string) => {
    const found = findWidget(controller.store.state.workspace, widgetId)
    return found && found.widget.kind === 'whiteboard' && visible(found.workspace.id)
      ? summarizeBoard(found.widget.board)
      : null
  }),
  /** 研究白板的截图（PNG 的 data URL，含建议态元素）；不是白板面板或范围外返回 null。 */
  whiteboardImage: read('state', PLATFORM, async ({ controller, visible }, widgetId: string) => {
    const found = findWidget(controller.store.state.workspace, widgetId)
    if (!found || found.widget.kind !== 'whiteboard' || !visible(found.workspace.id)) return null
    const { exportBoardImage } = await import('../panels/whiteboard/whiteboard-convert')
    return exportBoardImage(found.widget.board ?? EMPTY_BOARD)
  }),
  /** 自选列表（跟账户走，所有工作区共用一份）。 */
  watchlists: read('state', PLATFORM, ({ controller }) => structuredClone(controller.store.state.prefs.watchlists)),
  /** 收藏的资产（跟账户走，所有工作区共用一份）：资产代码，如 BTC。 */
  symbolFavorites: read('state', PLATFORM, ({ controller }) => [...controller.store.state.prefs.symbolFavorites]),
  /**
   * 界面的显示时区（用户在菜单 › 设置 › 时区里选的，只有界面能改）。Agent 读回的时刻一律是毫秒时间戳，不受它影响；
   * 要对上界面上写的字，按 zone（IANA 名，选了「本地」时是这台电脑的）和 offsetMinutes（现在的偏移）换算。
   * setting 是原始的选择：local、utc 或 IANA 名。图表的 timezone 设置另有「跟随全局」（global）和「交易所」（exchange）。
   */
  displayZone: read('state', PLATFORM, ({ controller }) => {
    const setting = controller.store.state.prefs.displayZone
    const now = Date.now()
    return {
      setting,
      zone: agentTime(now, setting).zone,
      offsetMinutes: Math.round(zoneOffsetMs(now, setting) / 60_000),
    }
  }),
  /**
   * Agent 回复语言（用户在设置 › 外观里选的，只有界面能改；#1506）：Agent 回复用户时用哪种语言。
   * setting 是原始的选择：follow（跟随界面，默认）、zh-CN 或 en；language 是现在实际该用的语言标签（跟随时就是当前界面语言）。
   */
  replyLanguage: read('state', PLATFORM, ({ controller }) => {
    const setting = controller.store.state.prefs.agentReplyLanguage
    return { setting, language: resolveAgentReplyLanguage(setting, i18n.locale) }
  }),
  /** 价格告警与触发记录：本机服务里的那一份（页面读到的镜像）；连不上时是空簿，不拿旧的冒充现在的。 */
  alerts: read('state', PLATFORM, () => {
    const { book, link } = alertMirror.get()
    return structuredClone(link === 'online' ? book : { alerts: [], log: [] })
  }),
  i18n: {
    /**
     * 查一条界面文案（#1469，检查模式的对外一半）：传 id 或 zh-CN 源文，返回 `{ id, source, translation, origin }`，找不到是 null。
     * origin 是当前语言下这条译文来自哪一层：user / pack / builtin / source。伪语言「文案 id」开着时查的也是真语言的译文。
     */
    lookup: read('state', PLATFORM, (_ctx, idOrText: string, context?: string) =>
      typeof idOrText === 'string' && idOrText !== ''
        ? catalogs.lookup(idOrText, typeof context === 'string' ? context : undefined)
        : Promise.resolve(null),
    ),
  },
  /**
   * 扩展包（#2058，决策记录 0055）：只读两个调用，装与卸载只有人能点（会动本机进程与网络权限）。
   * 只回有校验的结构字段（包名、版本、状态、权限、每类登记的项 id），不回包作者写的自由文字（出错原因、说明），
   * 所以按平台内容算，不触发「读过外部内容」的收紧。
   */
  packs: {
    /** 列扩展：每个包的名字、版本、来源（内置或装进来的）、状态、权限、每一类登记了几项。 */
    list: read('state', PLATFORM, () => {
      const view = packsStore.get().view
      if (!view) return []
      return view.packs.map((pack) => ({
        id: pack.id,
        version: pack.version,
        source: pack.builtin ? 'builtin' : 'installed',
        state: pack.state,
        permissions: structuredClone(pack.permissions),
        contributes: { ...pack.contributes },
      }))
    }),
    /** 看扩展：一个包登记的每一类项的 id；没有这个包是 null。 */
    get: read('state', PLATFORM, (_ctx, id: string) => {
      const view = packsStore.get().view
      const pack = view?.packs.find((entry) => entry.id === id)
      if (!view || !pack) return null
      const items: Record<string, string[]> = {}
      for (const [category, list] of Object.entries(view.items)) {
        const mine = list.filter((item) => item.pack === pack.id).map((item) => item.id)
        if (mine.length > 0) items[category] = mine
      }
      return {
        id: pack.id,
        version: pack.version,
        source: pack.builtin ? 'builtin' : 'installed',
        state: pack.state,
        markets: [...pack.markets],
        permissions: structuredClone(pack.permissions),
        items,
      }
    }),
  },
  /**
   * 本机服务的数据集（#713、#2378）：一个通用的列表与一个通用的读，不按数据集各写一个（A 股的涨停池、梯队、情绪、板块、龙虎榜都从这里读）。
   * 只读，资源归 state；自带助手与 MCP 的工具表由这张表生成，所以 datasets_list、datasets_read 两边自动都有（决策记录 0060）。
   */
  datasets: {
    /** 能读的数据集：编号、名字、字段（含单位）、参数的 JSON Schema、来源、可信度与形状。 */
    list: read('state', PLATFORM, () => listDatasets(), DATASETS_LIST_HINT),
    /**
     * 取一张数据集的表：返回带数据集编号、来源、数据时刻，行太多时截断并写明还有多少行；external 的整张表包在分隔里给（content），
     * platform 的给 rows。调用就算读过，不管取没取到。
     */
    read: read(
      'state',
      (_ctx, id: string): ReadTrust =>
        datasetTrust(String(id)) === 'external' ? { trust: 'external', sources: [String(id)] } : PLATFORM,
      ({ controller }, id: string, params?: Record<string, unknown>) => readDataset(controller, id, params),
      DATASETS_READ_HINT,
    ),
    /**
     * 按品种查遍带代码列的数据集（#2773，TSP H02）：返回这只票在每张表里的行，每张表带数据集编号、来源、数据时刻；没扫的表列出原因。
     * 外部内容（新闻、公告）不扫，所以 trust 恒为平台的；要读它们走 datasets.read（读过会让之后的改动先问）。
     */
    lookup: read(
      'state',
      PLATFORM,
      ({ controller }, symbol: string) => lookupSymbol(controller, symbol),
      DATASETS_LOOKUP_HINT,
    ),
    /** 每个数据集的健康（#2773，TSP H07）：数据时刻、落后几个 A 股交易日、行数、来源，取不到的原因。 */
    health: read('state', PLATFORM, ({ controller }) => datasetHealth(controller), DATASETS_HEALTH_HINT),
  },
  /**
   * 品种搜索与 K 线（#3105，TSP O06 / H02）：读的是面板用的同一份品种目录与 K 线（agent/market.ts），结果成形在市场包的 agent-market.ts。
   * 只读，资源归 state，平台内容；工具表由这张表生成，所以自带助手与 MCP 两边都有 market_search、market_bars（决策记录 0060）。
   */
  market: {
    /** 按代码、名称、拼音搜品种：每条带品种 id、名称、场所、类型、取数的连接。 */
    search: read(
      'state',
      PLATFORM,
      ({ controller }, text: string, options?: { limit?: number }) => searchMarket(controller, text, options),
      MARKET_SEARCH_HINT,
    ),
    /** 一只的 K 线：周期、根数、复权可选；A 股日线带涨跌幅与涨跌停标记、单列停牌日；结果头写连接、数据时刻、是否截断。 */
    bars: read(
      'state',
      PLATFORM,
      ({ controller }, symbol: string, options?: { period?: string; count?: number; adjust?: string }) =>
        marketBars(controller, symbol, options),
      MARKET_BARS_HINT,
    ),
  },

  /** 这个 Agent 自己的操作记录（含被拒的、进待确认的）；日志面板里看得到所有 Agent 的。 */
  history: own(({ agent, since }) =>
    log
      .entries()
      .filter(
        (entry) =>
          entry.id > since && entry.source === 'agent' && (entry.data as AgentLogEntry | undefined)?.agent === agent,
      )
      // 来源是 agent 的记录都是 gate.ts 写的，data 就是那条 AgentLogEntry。
      .map((entry) => entry.data as AgentLogEntry),
  ),
  /** 这个 Agent 自己的待确认（动作、订单、台账补录三种读成一个形状），含最近处理过的结果。 */
  pending: own(({ controller, agent }) =>
    structuredClone(controller.pendingItems().filter((item) => item.agent === agent)),
  ),
  /** 这个 Agent 现在有哪些权限：被拒了好知道缺哪项。 */
  permissions: own(({ controller, agent }) => {
    const grant = controller.agentGrant(agent)
    return grant ? structuredClone({ levels: grant.levels, scope: grant.scope }) : null
  }),

  /** 在工作区的格子里加一个面板。不写工作区就是当前工作区；它不在范围里就拒绝，不悄悄改去别处。 */
  addPanel: write<
    [kind: string, target?: { workspaceId?: string; paneId?: string }],
    ActionResult & { widgetId?: string },
    'panels'
  >({
    resource: 'panels',
    target: (controller, _kind, target = {}) => ({
      workspaces: [target.workspaceId ?? controller.activeWorkspace().id],
    }),
    queue: (controller, kind, target = {}) => {
      const workspace = workspaceName(controller, target.workspaceId ?? controller.activeWorkspace().id)
      return { summary: t`在工作区「${workspace}」加一个 ${kind}` }
    },
    entry: () => ({ addPanel: true, action: { type: 'addPanel' } }),
    run: ({ controller, agent }, kind, target = {}) => {
      const workspace = target.workspaceId
        ? controller.store.state.workspace.workspaces.find((item) => item.id === target.workspaceId)
        : controller.activeWorkspace()
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
      if (!workspace) return { ok: false, message: '工作区不存在' }
      if (!isPanelKind(kind))
        // PanelKind 就是 string，否定分支里 kind 被收窄成 never，这里按原样写出来。
        return {
          ok: false,
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
          message: `没有面板 ${kind as string}；可用：${[...new Set(CATALOG_ITEMS.map((item) => item.kind))].join(', ')}`,
        }
      const widgetId = controller.addWidget(
        workspace.id,
        target.paneId ?? workspace.layout.focusedPaneId,
        kind,
        {},
        {
          agent,
        },
      )
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
      return widgetId ? { ok: true, widgetId } : { ok: false, message: '格子不存在或已满' }
    },
  }),
  /**
   * 一次交出整个工作区（#659）：分割树、每格放什么面板、哪几格同一联动组，见 workspace/workspace-spec.ts。不写工作区就是当前工作区。
   * 整份先校验，有一处不对就什么都不改，返回 problems 列出每一处；对了就把那个工作区的格子整个换掉，返回新面板的 ids。
   */
  setWorkspace: write<
    [spec: unknown, target?: { workspaceId?: string }],
    ActionResult & { ids?: string[]; problems?: string[] },
    'panels'
  >({
    resource: 'panels',
    target: (controller, _spec, target = {}) => ({
      workspaces: [target.workspaceId ?? controller.activeWorkspace().id],
    }),
    // 规格不对时不进待确认：直接执行就是原样退回校验的结果，什么都不改。
    queue: (controller, spec, target = {}) => {
      const parsed = parseWorkspaceSpec(spec)
      if (!parsed.ok) return null
      const id = target.workspaceId ?? controller.activeWorkspace().id
      const name = workspaceName(controller, id)
      return { summary: t`把工作区「${name}」换成 Agent 交的布局` }
    },
    entry: (_spec, target = {}) => ({ workspace: target.workspaceId ?? 'active', action: { type: 'setWorkspace' } }),
    run: ({ controller, agent }, spec, target = {}) => {
      const parsed = parseWorkspaceSpec(spec)
      if (!parsed.ok)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
        return { ok: false, message: `工作区规格不对：${parsed.problems.join('；')}`, problems: parsed.problems }
      return controller.setWorkspaceLayout(target.workspaceId ?? controller.activeWorkspace().id, parsed.spec, {
        agent,
      })
    },
  }),
  /**
   * 把一个面板挪到别的格子（#1840，跟人在界面上拖标题是同一个动作）：target.paneId 是目标格子（describe 里的格子 id），
   * target.zone 是 `left` / `right` / `top` / `bottom`（把目标格子一分为二，面板放进那一半）或 `center`（并成目标格子的标签，排在末尾并选中）。
   * 原格子空了就收掉；没动（拖在原地、格子或标签满了）返回 { ok: false, message }。只在面板所在的工作区里挪。
   */
  movePanel: write<[widgetId: string, target: { paneId: string; zone: string }], ActionResult, 'panels'>({
    resource: 'panels',
    target: (controller, widgetId) => {
      const found = findWidget(controller.store.state.workspace, widgetId)
      return { workspaces: found ? [found.workspace.id] : [] }
    },
    queue: (controller, widgetId, target) => {
      const found = findWidget(controller.store.state.workspace, widgetId)
      const where = found ? t`${panelName(found.widget.kind)}（${displayName(found.workspace)}）` : t`面板 ${widgetId}`
      const zone = target?.zone
      return { summary: t`把${where}挪到另一格的 ${zone}` }
    },
    entry: () => ({ addPanel: true, action: { type: 'movePanel' } }),
    run: ({ controller }, widgetId, target) => {
      const zone = target?.zone
      if (!isDropZone(zone) || typeof target?.paneId !== 'string')
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
        return { ok: false, message: `movePanel 要 { paneId, zone }，zone 是 ${DROP_ZONES.join(' / ')}` }
      return controller.movePanel(widgetId, target.paneId, zone)
    },
  }),
  /**
   * 关掉一个面板（#2295，KatanaUI#107 差距表第 6 项，跟人点格子头部的「关闭」同一个动作）：格子里还有别的标签就只关它这个标签，
   * 它是格子里唯一的面板就整格关掉（最后一格只清空、不删格子）。不先问「有改动，要关吗」：试穿时人点「还原」就回来。
   */
  closePanel: write<[widgetId: string], ActionResult, 'panels'>({
    resource: 'panels',
    target: (controller, widgetId) => {
      const found = findWidget(controller.store.state.workspace, widgetId)
      return { workspaces: found ? [found.workspace.id] : [] }
    },
    queue: (controller, widgetId) => {
      const found = findWidget(controller.store.state.workspace, widgetId)
      if (!found) return null
      const where = t`${panelName(found.widget.kind)}（${displayName(found.workspace)}）`
      return { summary: t`关掉${where}` }
    },
    entry: (widgetId) => ({ panel: widgetId, action: { type: 'closePanel' } }),
    run: ({ controller }, widgetId) => {
      const found = findWidget(controller.store.state.workspace, widgetId)
      const pane = found?.workspace.layout.panes.find((item) => item.widgets.some((widget) => widget.id === widgetId))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
      if (!found || !pane) return { ok: false, message: '面板不存在' }
      const closed =
        pane.widgets.length > 1
          ? controller.closeWidgetTab(
              found.workspace.id,
              pane.id,
              pane.widgets.findIndex((widget) => widget.id === widgetId),
            )
          : controller.closePane(found.workspace.id, pane.id)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
      return closed ? { ok: true } : { ok: false, message: '没有关掉' }
    },
  }),
  /** 关掉一整格（连同格子里的全部标签；最后一格只清空）。paneId 是 describe() 里的格子 id，不写工作区就是当前工作区。 */
  closePane: write<[paneId: string, target?: { workspaceId?: string }], ActionResult, 'panels'>({
    resource: 'panels',
    target: (controller, _paneId, target = {}) => ({
      workspaces: [target.workspaceId ?? controller.activeWorkspace().id],
    }),
    queue: (controller, paneId, target = {}) => {
      const workspace = workspaceName(controller, target.workspaceId ?? controller.activeWorkspace().id)
      return { summary: t`关掉工作区「${workspace}」的格子 ${paneId}` }
    },
    entry: (_paneId, target = {}) => ({ workspace: target.workspaceId ?? 'active', action: { type: 'closePane' } }),
    run: ({ controller }, paneId, target = {}) => {
      const workspaceId = target.workspaceId ?? controller.activeWorkspace().id
      return controller.closePane(workspaceId, paneId)
        ? { ok: true }
        : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
          { ok: false, message: '格子不存在，或已经是空的' }
    },
  }),
  /**
   * 最大化一格（跟人按 Alt+Enter、双击格子头部同一个动作）：paneId 是要最大化的格子，null 是还原。已经是那个样子就原样返回 ok。
   * 不写工作区就是当前工作区。
   */
  maximizePane: write<[paneId: string | null, target?: { workspaceId?: string }], ActionResult, 'panels'>({
    resource: 'panels',
    target: (controller, _paneId, target = {}) => ({
      workspaces: [target.workspaceId ?? controller.activeWorkspace().id],
    }),
    queue: (controller, paneId, target = {}) => {
      const workspace = workspaceName(controller, target.workspaceId ?? controller.activeWorkspace().id)
      return {
        summary:
          paneId === null ? t`还原工作区「${workspace}」的最大化` : t`最大化工作区「${workspace}」的格子 ${paneId}`,
      }
    },
    entry: (_paneId, target = {}) => ({ workspace: target.workspaceId ?? 'active', action: { type: 'maximizePane' } }),
    run: ({ controller }, paneId, target = {}) => {
      const workspaceId = target.workspaceId ?? controller.activeWorkspace().id
      const layout = controller.store.state.workspace.workspaces.find((item) => item.id === workspaceId)?.layout
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
      if (!layout) return { ok: false, message: '工作区不存在' }
      if (layout.maximizedPaneId === paneId) return { ok: true }
      if (paneId !== null && !layout.panes.some((pane) => pane.id === paneId))
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
        return { ok: false, message: `格子 ${paneId} 不存在` }
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
      if (layout.panes.length < 2) return { ok: false, message: '只有一格，没有可最大化的' }
      // 控制器的是开关：还原就是对着现在最大化的那格再按一次。
      return controller.maximizePane(workspaceId, paneId ?? layout.maximizedPaneId ?? '')
        ? { ok: true }
        : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
          { ok: false, message: '没有改成' }
    },
  }),
  /**
   * 套用多图排列预设（跟顶栏「布局」菜单同一个动作）：图表那块按预设分格，已有的图按顺序填进去，多的格子放空图。
   * preset 是 `1`、`2-cols`、`4-grid` 这类 id（全部列在 docs/user/agent-interface.md，给错了回话里也列出来）。不写工作区就是当前工作区。
   */
  arrangeCharts: write<[preset: string, target?: { workspaceId?: string }], ActionResult, 'panels'>({
    resource: 'panels',
    target: (controller, _preset, target = {}) => ({
      workspaces: [target.workspaceId ?? controller.activeWorkspace().id],
    }),
    // 预设不认识时不进待确认：直接执行就是原样退回、什么都不改。
    queue: (controller, preset, target = {}) => {
      if (!isLayoutPreset(preset)) return null
      const workspace = workspaceName(controller, target.workspaceId ?? controller.activeWorkspace().id)
      return { summary: t`把工作区「${workspace}」的图表排成 ${preset}` }
    },
    entry: (_preset, target = {}) => ({
      workspace: target.workspaceId ?? 'active',
      action: { type: 'arrangeCharts' },
    }),
    run: ({ controller }, preset, target = {}) => {
      if (!isLayoutPreset(preset))
        return {
          ok: false,
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
          message: `没有预设 ${preset}；可用：${LAYOUT_PRESETS.map((item) => item.id).join(', ')}`,
        }
      const workspaceId = target.workspaceId ?? controller.activeWorkspace().id
      return controller.applyLayoutPreset(workspaceId, preset)
        ? { ok: true }
        : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
          { ok: false, message: '放不下：格子或标签超过上限，或工作区不存在' }
    },
  }),
  /**
   * 恢复默认布局（跟工作区菜单、命令搜索的「恢复默认布局」同一个动作，#2278）：只换这个工作区的格子与面板，回到新建时的样子；
   * 人在界面上点会先弹确认框，Agent 这边的确认就是「先问」的待确认或试穿（人点「还原」就回去）。不写工作区就是当前工作区。
   * 来源不知道（空白新建、旧存档）或模板没了返回 `{ ok: false, message }`。
   */
  restoreLayout: write<[target?: { workspaceId?: string }], ActionResult, 'panels'>({
    resource: 'panels',
    target: (controller, target = {}) => ({ workspaces: [target.workspaceId ?? controller.activeWorkspace().id] }),
    // 不能恢复时不进待确认：直接执行就是原样退回原因。
    queue: (controller, target = {}) => {
      const workspaceId = target.workspaceId ?? controller.activeWorkspace().id
      if (controller.resetLayoutBlocker(workspaceId) !== null) return null
      const workspace = workspaceName(controller, workspaceId)
      return { summary: t`把工作区「${workspace}」恢复成默认布局` }
    },
    entry: (target = {}) => ({ workspace: target.workspaceId ?? 'active', action: { type: 'restoreLayout' } }),
    run: ({ controller }, target = {}) => controller.resetLayout(target.workspaceId ?? controller.activeWorkspace().id),
  }),
  /**
   * 让这个窗口切到另一个工作区（跟人按 Ctrl+数字 同一条路：走路由，要拿到工作区的锁）。在另一个窗口里开着的不切。
   * 拿锁是异步的，所以要切的时候回 Promise，拿不到锁回失败（PR #2298 审查）；已经在这个工作区里同步回失败
   * （那时目标就是当前工作区，「先问」会走试穿，试穿要同步的结果）。
   * 「先问」时进待确认，人接受才切（切走会结束当前工作区上的试穿）。
   */
  switchWorkspace: write<[workspaceId: string], ActionResult | Promise<ActionResult>, 'panels'>({
    resource: 'panels',
    target: (_controller, workspaceId) => ({ workspaces: [workspaceId] }),
    // 工作区不存在时不进待确认：直接执行就是原样退回。
    queue: (controller, workspaceId) => {
      if (!controller.hasWorkspace(workspaceId)) return null
      const workspace = workspaceName(controller, workspaceId)
      return { summary: t`切到工作区「${workspace}」` }
    },
    entry: (workspaceId) => ({ workspace: workspaceId, action: { type: 'switchWorkspace' } }),
    run: ({ controller }, workspaceId) =>
      workspaceId === controller.activeWorkspace().id
        ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
          { ok: false, message: '已经在这个工作区里' }
        : controller.requestWorkspace(workspaceId),
  }),
  exec: write<[widgetId: string, action: PanelAction], ActionResult, 'panels'>({
    resource: 'panels',
    target: (controller, widgetId, action) => {
      const found = findWidget(controller.store.state.workspace, widgetId)
      return { workspaces: found ? [found.workspace.id] : [], crossWorkspace: isSharedTemplateAction(action) }
    },
    queue: (controller, widgetId, action) => {
      const found = findWidget(controller.store.state.workspace, widgetId)
      const where = found ? t`${panelName(found.widget.kind)}（${displayName(found.workspace)}）` : t`面板 ${widgetId}`
      const what = panelActionText(action)
      return { summary: t`${where}：${what}` }
    },
    mark: (widgetId) => widgetId,
    entry: (widgetId, action) => ({ widgetId, action }),
    run: ({ controller, agent }, widgetId, action) => controller.panelAction(widgetId, action, { agent }),
  }),
  /** 改自选列表：新建、改名、复制、清空、删除、加减品种、挪到别的列表、排序；新建与复制的结果带新列表的 id。 */
  watchlist: write<[action: WatchlistAction], ActionResult>({
    resource: 'watch',
    queue: (_controller, action) => {
      const { type } = action
      return { summary: t`自选列表：${type}` }
    },
    entry: (action) => ({ watchlists: true, action }),
    run: ({ controller }, action) => controller.watchlistAction(action),
  }),
  /** 改品种收藏：`toggle`、`set`（带 on）、`clear`；最多 200 个。 */
  symbolFavorite: write<[action: SymbolFavoriteAction], ActionResult>({
    resource: 'watch',
    queue: (_controller, action) => {
      const { type } = action
      return { summary: t`品种收藏：${type}` }
    },
    entry: (action) => ({ symbolFavorites: true, action }),
    run: ({ controller }, action) => controller.symbolFavoriteAction(action),
  }),
  /** 改价格告警：新建、编辑、停止、恢复、删除、清空记录；新建的结果带新告警的 id。告警在本机服务里判断，连不上本机服务时回失败。 */
  alert: write<[action: AlertAction], Promise<ActionResult>>({
    resource: 'watch',
    queue: (_controller, action) => {
      const { type } = action
      return { summary: t`价格提醒：${type}` }
    },
    entry: (action) => ({ alerts: true, action }),
    run: ({ controller }, action) => controller.alertAction(action),
  }),

  /**
   * 交易台账（决策记录 0014）：读和界面看到的是同一份；写走 controller.ledgerAction，Agent 的补录进待确认批次，
   * 人工接受后才进持仓与统计。导入的整批成交不记进操作日志，只记动作类型与结果。
   */
  ledger: {
    status: read('tradeRead', PLATFORM, ({ controller }) => {
      const { status, version, formatFound, exported } = controller.ledger.store.state
      return { status, version, formatFound, exported }
    }),
    /** 整库导出成带版本的 JSON 文本。台账因格式对不上锁住时也能导。导入与重置不在这里：只给人（界面）。 */
    export: read('tradeRead', PLATFORM, async ({ controller }) => {
      const exported = await controller.ledger.exportAll()
      return exported.ok ? exported : backupOutcome(exported)
    }),
    read: read('tradeRead', PLATFORM, ({ controller }, query: LedgerQuery) => controller.ledger.query(query)),
    action: write<[action: LedgerAction], LedgerOutcome>({
      resource: 'ledgerWrite',
      // 成交、委托、资金流水的补录自己进待确认批次；开账户、加品种、写备注是 Agent 直接生效的，「先问」档下改走通用待确认。
      queue: (_controller, action) =>
        LEDGER_DIRECT_ACTIONS.has(String(action?.type)) ? { summary: ledgerSummary(action) } : null,
      entry: (action) => ({ ledger: true, action: { type: String(action?.type) } }),
      run: ({ controller, agent }, action) => controller.ledgerAction(action, 'agent', agent),
    }),
  },
  /** 风险限额（决策记录 0021）：Agent 只读。设、改、删限额和确认放宽只在界面上由人做。 */
  risk: {
    status: read('tradeRead', PLATFORM, ({ controller }) => {
      const views = Object.values(controller.execution.store.state.risks)
      return {
        storage: controller.execution.risk.status(),
        limits: views.flatMap((view) => view.limits),
        locks: views.flatMap((view) => (view.lock ? [view.lock] : [])),
        pendingChanges: views.reduce((sum, view) => sum + view.pending.length, 0),
      }
    }),
  },
  /**
   * 交易（Execution Gateway，决策记录 0006、0016）：Agent 能读订单、持仓、交易锁的状态，能提交**待确认**的订单；
   * 下单要人接受（界面上「待确认」）才进 Gateway。Agent 不能直接下单、改单、撤单，也不能开关交易锁。
   */
  execution: {
    search: read(
      'state',
      PLATFORM,
      async ({ controller, agent }, query: string) => {
        const sources = connectedSources(openSourceIds(controller.store.state.prefs.connections))
        const parts = await Promise.all(
          sources.map(async (source) => {
            try {
              return await source.directory()
            } catch {
              return null
            }
          }),
        )
        const rows = searchInstruments(
          parts.flatMap((part) => part?.instruments ?? []),
          new Map(parts.flatMap((part) => (part ? [...part.quotes] : []))),
          parseSymbolQuery(query),
          emptyFilter(),
          undefined,
          'markets',
        )
        const ranked = decide(controller.agentGrant(agent), { resources: ['tradeRead'] }).level === 'allow'
        const venues = (ranked ? readCapabilities(controller) : [])
          .filter((item) => item.preferred)
          .flatMap((item) => item.venues)
        return {
          unavailable: parts.filter((part) => !part).length,
          matches: preferBoundMarkets(rows, venues.join(',')).flatMap((row) =>
            row.instruments.map(({ instrument }) => ({
              ref: instrument.ref,
              venue: instrument.venue,
              base: row.base,
              category: row.category,
            })),
          ),
        }
      },
      'Arguments: [query]. Search enabled market directories. Use the exact ref with exec(widgetId, {type:"symbol", symbol:ref}). Unavailable counts failed directories.',
    ),
    connections: read(
      'tradeRead',
      PLATFORM,
      ({ controller }) => ({
        locked: controller.execution.store.state.locked,
        connections: readCapabilities(controller),
      }),
      'Arguments: []. Active connections, venues, market, account and trading status, and global trade lock. Preferred marks connected accounts with healthy market data. Never grants permission to trade.',
    ),
    status: read('tradeRead', PLATFORM, ({ controller }) => {
      const { locked, pending } = controller.execution.store.state
      return { locked, pending: pending.filter((item) => item.state === 'pending').length }
    }),
    /** 订单（台账里的委托，含回放账户的挂单），和订单表看到的是同一份。 */
    orders: read(
      'tradeRead',
      PLATFORM,
      ({ controller }, query: { account?: string; instrument?: string; limit?: number } = {}) =>
        controller.ledger.query({ kind: 'orders', ...query }),
    ),
    /** 持仓与浮动盈亏（回放账户有最新价才有浮动盈亏）。 */
    positions: read('tradeRead', PLATFORM, ({ controller }, account?: string) =>
      controller.execution.positions(account),
    ),
    requestPaperCycle: write<
      [account: string, instrument: string, qty: string, price: string],
      Promise<{ ok: boolean; message: string }>
    >({
      resource: 'orders',
      hint: 'Arguments: [paper account ID, OKX USDT spot ref, quantity string, limit price string]. One approval for a single cycle: limit buy, cancel unfilled, market buy, reduce-only market sell. Never retry automatically.',
      requires: ['tradeRead'],
      queue: paperCycleSummary,
      onQueued: watchPendingPaperCycle,
      entry: () => ({ execution: true, action: { type: 'paper.cycle' } }),
      run: runPaperCycle,
    }),
    requestCancel: write<[account: string, order: string], Promise<{ ok: boolean; message?: string }>>({
      resource: 'orders',
      hint: 'Arguments: [account, orderId]. Request cancellation of one working paper order. Wait for human approval.',
      queue: (_controller, account, order) => ({ summary: t`模拟盘 ${account}：撤销委托 ${order}` }),
      entry: () => ({ execution: true, action: { type: 'order.cancel' } }),
      run: async ({ controller }, account, order) => {
        const orders = controller.ledger.queryAll({ kind: 'orders', account }) as Order[]
        if (
          !isPaper(controller, account) ||
          !orders.some(
            (item) =>
              item.id === order && item.accountId === account && (item.state === 'working' || item.state === 'partial'),
          )
        ) {
          return { ok: false, message: t`未找到可撤销的模拟盘委托` }
        }
        return controller.execution.cancel(order)
      },
    }),
    requestClose: write<[account: string, instrument: string, qty: string], Promise<{ ok: boolean; message?: string }>>(
      {
        resource: 'orders',
        hint: 'Arguments: [account, instrument, qty]. Request full paper close using the exact signed qty string returned by positions(account). Wait for human approval.',
        queue: (_controller, account, instrument, qty) => ({
          summary: t`模拟盘 ${account}：平仓 ${instrument}（持仓 ${qty}）`,
        }),
        entry: () => ({ execution: true, action: { type: 'position.close' } }),
        run: async ({ controller }, account, instrument, qty) => {
          if (
            !isPaper(controller, account) ||
            !controller.execution
              .positions(account)
              .some(
                (item) =>
                  item.accountId === account && item.instrument === instrument && item.qty === qty && Number(qty) !== 0,
              )
          ) {
            return { ok: false, message: t`模拟盘持仓已变化或不存在，请重新查询` }
          }
          return controller.execution.close(account, instrument)
        },
      },
    ),
    submit: write<[request: OrderRequest, note?: string], Promise<ExecutionResult>>({
      resource: 'orders',
      hint: 'Arguments: [request, note?]. Request a pending order. Provide account, instrument ref, side (buy or sell), type (market or limit), qty string, price string for limit. Wait for human approval.',
      entry: () => ({ execution: true, action: { type: 'order.submit' } }),
      run: ({ controller, agent }, request, note = '') => controller.execution.submitPending(request, note, agent),
    }),
  },
} satisfies SpecTree
